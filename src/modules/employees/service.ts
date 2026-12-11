import { randomBytes } from "node:crypto";
import { EmployeeStatus, EmploymentType, Prisma, Role } from "@prisma/client";
import { writeAuditLog } from "@/lib/audit";
import {
  emailSender,
  sendPasswordLink,
  trySendPasswordLink,
  type EmailSender,
} from "@/lib/email";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { serializableTransaction } from "@/lib/transaction";
import { hashPassword } from "@/modules/auth/password";
import { canManageTargetRole, hasPermission } from "@/modules/auth/permissions";
import {
  canAccessEmployeeRecord,
  canViewSensitiveEmployeeFields,
  DIRECTORY_EMPLOYEE_SELECT,
  type AccessScope,
  type AuthUser,
} from "@/modules/auth/scope";
import {
  generateSessionToken,
  hashToken,
  revokeAllUserSessions,
} from "@/modules/auth/session";
import {
  confirmEmployeeSchema,
  createEmployeeSchema,
  deactivateEmployeeSchema,
  employeeListQuerySchema,
  reactivateEmployeeSchema,
  updateEmployeeSchema,
  type ConfirmEmployeeInput,
  type CreateEmployeeInput,
  type DeactivateEmployeeInput,
  type EmployeeListQueryInput,
  type EmployeeSortField,
  type ReactivateEmployeeInput,
  type UpdateEmployeeInput,
} from "@/modules/employees/schemas";

import { refreshLeaveEntitlements } from "@/modules/leave/entitlements";
import {
  clearIneligibleLeaveAssignments,
  closeLeaveOnExit,
  closePreviousLeaveOnRehire,
} from "@/modules/leave/lifecycle";

const SETUP_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_CODE_RETRY_ATTEMPTS = 4;

const PII_AUDIT_FIELDS = [
  "nid",
  "personalPhone",
  "personalEmail",
  "homeAddress",
  "emergencyContactName",
  "emergencyContactPhone",
] as const;

export interface DirectoryEmployeeItem {
  scope: Exclude<AccessScope, "none">;
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
  workEmail: string;
  status: EmployeeStatus;
  department: { id: string; name: string };
  designation: { id: string; title: string; grade: string | null };
}

export interface WorkEmployeeItem extends DirectoryEmployeeItem {
  employmentType: EmploymentType;
  currentJoiningDate: Date;
  confirmationDate: Date | null;
  manager: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
  } | null;
  defaultShift: {
    id: string;
    name: string;
    code: string;
  };
}

export interface SensitiveEmployeeDetails {
  baseSalary: string;
  currency: string;
  nid: string | null;
  personalPhone: string | null;
  personalEmail: string | null;
  homeAddress: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
}

export interface EmploymentHistoryItem {
  id: string;
  joiningDate: Date;
  confirmationDate: Date | null;
  exitDate: Date | null;
  employmentTypeAtStart: EmploymentType;
  departmentSnapshot: string;
  designationSnapshot: string;
  exitReason: string | null;
}

export type EmployeeProfileResult =
  | {
      scope: "directory";
      employee: DirectoryEmployeeItem;
      sensitive: null;
      employmentHistory: null;
    }
  | {
      scope: "team";
      employee: WorkEmployeeItem & { inactiveAt: Date | null; updatedAt: Date };
      sensitive: null;
      employmentHistory: null;
    }
  | {
      scope: "all" | "own";
      employee: WorkEmployeeItem & {
        inactiveAt: Date | null;
        updatedAt: Date;
        userRole: Role | null;
        hasUserLogin: boolean;
      };
      sensitive: SensitiveEmployeeDetails;
      employmentHistory: EmploymentHistoryItem[];
    };

function isAdminRole(role: Role): boolean {
  return role === Role.SUPER_ADMIN || role === Role.HR_ADMIN;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

function getUniqueConstraintTarget(error: unknown): string {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return "";
  }
  return JSON.stringify(error.meta ?? {});
}

function buildOrderBy(
  sortBy: EmployeeSortField,
  sortDir: "asc" | "desc",
): Prisma.EmployeeOrderByWithRelationInput[] {
  switch (sortBy) {
    case "name":
      return [{ firstName: sortDir }, { lastName: sortDir }, { id: "asc" }];
    case "department":
      return [{ department: { name: sortDir } }, { id: "asc" }];
    case "currentJoiningDate":
      return [{ currentJoiningDate: sortDir }, { id: "asc" }];
    case "status":
      return [{ status: sortDir }, { id: "asc" }];
    case "employeeCode":
    default:
      return [{ employeeCode: sortDir }, { id: "asc" }];
  }
}

async function generateNextEmployeeCode(
  tx: Prisma.TransactionClient,
  offset = 0,
): Promise<string> {
  const rows = await tx.employee.findMany({
    where: { employeeCode: { startsWith: "EMP-" } },
    select: { employeeCode: true },
  });

  let maxNum = 0;
  for (const row of rows) {
    const match = /^EMP-(\d+)$/.exec(row.employeeCode);
    if (match?.[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }

  const nextNum = maxNum + 1 + offset;
  return `EMP-${String(nextNum).padStart(4, "0")}`;
}

async function validateAndPromoteManager(
  actor: AuthUser,
  managerId: string,
  targetEmployeeId: string | null,
  tx: Prisma.TransactionClient,
): Promise<string> {
  if (targetEmployeeId && managerId === targetEmployeeId) {
    throw new ValidationError("An employee cannot be their own manager.");
  }

  const manager = await tx.employee.findUnique({
    where: { id: managerId },
    select: {
      id: true,
      status: true,
      managerId: true,
      user: {
        select: { id: true, role: true, isActive: true },
      },
    },
  });

  if (!manager || manager.status !== EmployeeStatus.ACTIVE) {
    throw new ValidationError("Assigned manager must be an active employee.");
  }

  if (!manager.user || !manager.user.isActive) {
    throw new ValidationError(
      "This employee does not have a user login. Please create a login account for them first.",
    );
  }

  // Cycle prevention when updating an existing employee's manager
  if (targetEmployeeId) {
    const visited = new Set<string>([targetEmployeeId]);
    let cursorId: string | null = manager.id;

    while (cursorId) {
      if (visited.has(cursorId)) {
        throw new ValidationError(
          "Reporting hierarchy cycle detected. Choose a different manager.",
        );
      }
      visited.add(cursorId);

      const ancestor: { managerId: string | null } | null =
        await tx.employee.findUnique({
          where: { id: cursorId },
          select: { managerId: true },
        });
      cursorId = ancestor?.managerId ?? null;
    }
  }

  if (manager.user.role === Role.EMPLOYEE) {
    if (!canManageTargetRole(actor.role, Role.MANAGER)) {
      throw new ForbiddenError(
        "You do not have permission to promote an employee to Manager.",
      );
    }

    await tx.user.update({
      where: { id: manager.user.id },
      data: { role: Role.MANAGER },
    });

    await writeAuditLog(
      {
        actorId: actor.id,
        action: "USER_ROLE_UPDATED",
        entityType: "User",
        entityId: manager.user.id,
        beforeJson: { role: Role.EMPLOYEE },
        afterJson: { role: Role.MANAGER, reason: "Assigned as Manager" },
      },
      tx,
    );
  }

  return manager.id;
}

export async function listEmployees(
  actor: AuthUser,
  rawQuery: EmployeeListQueryInput = {},
  client = prisma,
) {
  if (!hasPermission(actor.role, "employees:read")) {
    throw new ForbiddenError();
  }

  const query = employeeListQuerySchema.parse(rawQuery);
  const admin = isAdminRole(actor.role);

  // Non-admin scopes (team, directory) see ACTIVE employees only and cannot filter to INACTIVE.
  const effectiveStatus = admin ? query.status : EmployeeStatus.ACTIVE;

  const where: Prisma.EmployeeWhereInput = {
    ...(effectiveStatus ? { status: effectiveStatus } : {}),
    ...(query.departmentId ? { departmentId: query.departmentId } : {}),
    ...(admin && query.employmentType
      ? { employmentType: query.employmentType }
      : {}),
    ...(admin && query.managerId ? { managerId: query.managerId } : {}),
    ...(query.search
      ? {
          OR: [
            { firstName: { contains: query.search, mode: "insensitive" } },
            { lastName: { contains: query.search, mode: "insensitive" } },
            { employeeCode: { contains: query.search, mode: "insensitive" } },
            { workEmail: { contains: query.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const total = await client.employee.count({ where });
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
  const effectivePage = Math.min(query.page, totalPages);
  const skip = (effectivePage - 1) * query.pageSize;

  const rows = await client.employee.findMany({
    where,
    orderBy: buildOrderBy(query.sortBy, query.sortDir),
    skip,
    take: query.pageSize,
    select: {
      ...DIRECTORY_EMPLOYEE_SELECT,
      departmentId: true,
      managerId: true,
      employmentType: true,
      currentJoiningDate: true,
      confirmationDate: true,
      manager: {
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
        },
      },
      defaultShift: {
        select: {
          id: true,
          name: true,
          code: true,
        },
      },
    },
  });

  const items: Array<DirectoryEmployeeItem | WorkEmployeeItem> = rows.map(
    (row) => {
      const scope = canAccessEmployeeRecord(actor, {
        id: row.id,
        departmentId: row.departmentId,
        managerId: row.managerId,
      });

      const directoryFields: DirectoryEmployeeItem = {
        scope,
        id: row.id,
        employeeCode: row.employeeCode,
        firstName: row.firstName,
        lastName: row.lastName,
        workEmail: row.workEmail,
        status: row.status,
        department: row.department,
        designation: row.designation,
      };

      if (scope === "directory") {
        return directoryFields;
      }

      return {
        ...directoryFields,
        employmentType: row.employmentType,
        currentJoiningDate: row.currentJoiningDate,
        confirmationDate: row.confirmationDate,
        manager: row.manager,
        defaultShift: row.defaultShift,
      };
    },
  );

  return {
    items,
    total,
    page: effectivePage,
    pageSize: query.pageSize,
    totalPages,
  };
}

export async function getEmployeeProfile(
  actor: AuthUser,
  employeeId: string,
  client = prisma,
): Promise<EmployeeProfileResult> {
  if (!hasPermission(actor.role, "employees:read")) {
    throw new ForbiddenError();
  }

  const row = await client.employee.findUnique({
    where: { id: employeeId },
    select: {
      ...DIRECTORY_EMPLOYEE_SELECT,
      departmentId: true,
      managerId: true,
      employmentType: true,
      currentJoiningDate: true,
      confirmationDate: true,
      inactiveAt: true,
      updatedAt: true,
      baseSalary: true,
      currency: true,
      nid: true,
      personalPhone: true,
      personalEmail: true,
      homeAddress: true,
      emergencyContactName: true,
      emergencyContactPhone: true,
      user: {
        select: { role: true },
      },
      manager: {
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
        },
      },
      defaultShift: {
        select: {
          id: true,
          name: true,
          code: true,
        },
      },
      employmentHistory: {
        orderBy: [{ joiningDate: "desc" }, { id: "desc" }],
        select: {
          id: true,
          joiningDate: true,
          confirmationDate: true,
          exitDate: true,
          employmentTypeAtStart: true,
          departmentSnapshot: true,
          designationSnapshot: true,
          exitReason: true,
        },
      },
    },
  });

  if (!row) {
    throw new NotFoundError("Employee not found.");
  }

  const admin = isAdminRole(actor.role);
  if (!admin && row.status === EmployeeStatus.INACTIVE) {
    throw new NotFoundError("Employee not found.");
  }

  const scope = canAccessEmployeeRecord(actor, {
    id: row.id,
    departmentId: row.departmentId,
    managerId: row.managerId,
  });

  const directoryBase: DirectoryEmployeeItem = {
    scope,
    id: row.id,
    employeeCode: row.employeeCode,
    firstName: row.firstName,
    lastName: row.lastName,
    workEmail: row.workEmail,
    status: row.status,
    department: row.department,
    designation: row.designation,
  };

  if (scope === "directory") {
    return {
      scope: "directory",
      employee: directoryBase,
      sensitive: null,
      employmentHistory: null,
    };
  }

  const workBase: WorkEmployeeItem & {
    inactiveAt: Date | null;
    updatedAt: Date;
  } = {
    ...directoryBase,
    employmentType: row.employmentType,
    currentJoiningDate: row.currentJoiningDate,
    confirmationDate: row.confirmationDate,
    manager: row.manager,
    defaultShift: row.defaultShift,
    inactiveAt: row.inactiveAt,
    updatedAt: row.updatedAt,
  };

  if (!canViewSensitiveEmployeeFields(actor, row.id)) {
    return {
      scope: "team",
      employee: workBase,
      sensitive: null,
      employmentHistory: null,
    };
  }

  if (admin && actor.employeeId !== row.id) {
    await writeAuditLog(
      {
        actorId: actor.id,
        action: "EMPLOYEE_SENSITIVE_VIEWED",
        entityType: "Employee",
        entityId: row.id,
      },
      client,
    );
  }

  return {
    scope: scope === "own" ? "own" : "all",
    employee: {
      ...workBase,
      userRole: row.user?.role ?? null,
      hasUserLogin: row.user !== null,
    },
    sensitive: {
      baseSalary: row.baseSalary.toFixed(2),
      currency: row.currency,
      nid: row.nid,
      personalPhone: row.personalPhone,
      personalEmail: row.personalEmail,
      homeAddress: row.homeAddress,
      emergencyContactName: row.emergencyContactName,
      emergencyContactPhone: row.emergencyContactPhone,
    },
    employmentHistory: row.employmentHistory,
  };
}

async function validateAssignments(
  tx: Prisma.TransactionClient,
  input: {
    departmentId: string;
    designationId: string;
    defaultShiftId: string;
  },
  inactiveEmployee?: {
    departmentId: string;
    designationId: string;
    defaultShiftId: string;
  },
) {
  const [dept, desig, shift] = await Promise.all([
    tx.department.findUnique({
      where: { id: input.departmentId },
      select: { id: true, name: true, isActive: true },
    }),
    tx.designation.findUnique({
      where: { id: input.designationId },
      select: { id: true, title: true, isActive: true },
    }),
    tx.shift.findUnique({
      where: { id: input.defaultShiftId },
      select: { id: true, isActive: true },
    }),
  ]);
  if (!dept || (!dept.isActive && inactiveEmployee?.departmentId !== dept.id)) {
    throw new ValidationError("Selected department is invalid or archived.");
  }
  if (
    !desig ||
    (!desig.isActive && inactiveEmployee?.designationId !== desig.id)
  ) {
    throw new ValidationError("Selected designation is invalid or archived.");
  }
  if (
    !shift ||
    (!shift.isActive && inactiveEmployee?.defaultShiftId !== shift.id)
  ) {
    throw new ValidationError("Selected shift is invalid or inactive.");
  }
  return { dept, desig, shift };
}

function validateConfirmationDate(
  joiningDate: Date,
  confirmationDate?: Date | null,
) {
  if (confirmationDate && confirmationDate < joiningDate) {
    throw new ValidationError(
      "Confirmation date cannot precede the joining date.",
    );
  }
}

export async function createEmployee(
  actor: AuthUser,
  rawInput: CreateEmployeeInput,
  client = prisma,
  options: {
    sender?: EmailSender;
    appOrigin?: string;
    codeOverrideForFirstAttempt?: string;
    beforeCommitHookForTest?: () => Promise<void>;
  } = {},
) {
  if (!hasPermission(actor.role, "employees:write")) {
    throw new ForbiddenError();
  }

  const input = createEmployeeSchema.parse(rawInput);
  validateConfirmationDate(input.currentJoiningDate, input.confirmationDate);
  const workEmail = input.workEmail.trim().toLowerCase();

  if (input.createLogin) {
    if (!hasPermission(actor.role, "users:create_for_employee")) {
      throw new ForbiddenError();
    }
    if (!canManageTargetRole(actor.role, input.userRole)) {
      throw new ForbiddenError(
        `You do not have permission to create a login with role ${input.userRole}.`,
      );
    }
  }

  const sender = options.sender ?? emailSender;
  const appOrigin = options.appOrigin ?? "http://localhost:3000";

  let lastError: unknown;

  for (let attempt = 0; attempt < MAX_CODE_RETRY_ATTEMPTS; attempt++) {
    let rawSetupToken: string | null = null;

    try {
      const created = await serializableTransaction(
        client,
        async (tx) => {
          const { dept, desig, shift } = await validateAssignments(tx, input);

          const existingEmail = await tx.employee.findUnique({
            where: { workEmail },
            select: { id: true },
          });
          if (existingEmail) {
            throw new ConflictError("This work email is already in use.");
          }

          if (input.createLogin) {
            const existingUser = await tx.user.findUnique({
              where: { emailNormalized: workEmail },
              select: { id: true },
            });
            if (existingUser) {
              throw new ConflictError("This work email is already in use.");
            }
          }

          const resolvedManagerId = input.managerId
            ? await validateAndPromoteManager(actor, input.managerId, null, tx)
            : null;

          const employeeCode =
            attempt === 0 && options.codeOverrideForFirstAttempt
              ? options.codeOverrideForFirstAttempt
              : await generateNextEmployeeCode(tx, attempt);

          let createdUserId: string | null = null;
          if (input.createLogin) {
            const randomSecret = randomBytes(32).toString("hex");
            const randomHash = await hashPassword(randomSecret);
            rawSetupToken = generateSessionToken();
            const tokenHash = hashToken(rawSetupToken);
            const expiresAt = new Date(Date.now() + SETUP_TOKEN_TTL_MS);

            const user = await tx.user.create({
              data: {
                email: workEmail,
                emailNormalized: workEmail,
                passwordHash: randomHash,
                role: input.userRole,
                isActive: true,
                passwordResetTokenHash: tokenHash,
                passwordResetExpiresAt: expiresAt,
              },
            });
            createdUserId = user.id;

            await writeAuditLog(
              {
                actorId: actor.id,
                action: "USER_CREATED",
                entityType: "User",
                entityId: user.id,
                afterJson: { email: workEmail, role: input.userRole },
              },
              tx,
            );
          }

          const employee = await tx.employee.create({
            data: {
              userId: createdUserId,
              employeeCode,
              firstName: input.firstName,
              lastName: input.lastName,
              workEmail,
              status: EmployeeStatus.ACTIVE,
              employmentType: input.employmentType,
              departmentId: dept.id,
              designationId: desig.id,
              managerId: resolvedManagerId,
              defaultShiftId: shift.id,
              currentJoiningDate: input.currentJoiningDate,
              confirmationDate: input.confirmationDate ?? null,
              nid: input.nid ?? null,
              personalPhone: input.personalPhone ?? null,
              personalEmail: input.personalEmail ?? null,
              homeAddress: input.homeAddress ?? null,
              emergencyContactName: input.emergencyContactName ?? null,
              emergencyContactPhone: input.emergencyContactPhone ?? null,
              baseSalary: input.baseSalary,
              currency: input.currency,
            },
          });

          const tenure = await tx.employmentHistory.create({
            data: {
              employeeId: employee.id,
              joiningDate: input.currentJoiningDate,
              confirmationDate: input.confirmationDate ?? null,
              employmentTypeAtStart: input.employmentType,
              departmentSnapshot: dept.name,
              designationSnapshot: desig.title,
            },
          });

          await writeAuditLog(
            {
              actorId: actor.id,
              action: "EMPLOYEE_CREATED",
              entityType: "Employee",
              entityId: employee.id,
              afterJson: {
                employeeCode: employee.employeeCode,
                workEmail: employee.workEmail,
                departmentId: employee.departmentId,
                designationId: employee.designationId,
                employmentType: employee.employmentType,
              },
            },
            tx,
          );

          await refreshLeaveEntitlements(
            tx,
            tenure,
            employee.employmentType,
            actor.id,
            new Date(),
          );

          if (options.beforeCommitHookForTest) {
            await options.beforeCommitHookForTest();
          }

          return employee;
        },
        { timeout: 15_000 },
      );

      if (rawSetupToken) {
        await trySendPasswordLink(sender, workEmail, rawSetupToken, appOrigin);
      }

      return created;
    } catch (error) {
      lastError = error;
      if (isUniqueConstraintError(error)) {
        const target = getUniqueConstraintTarget(error);
        if (
          target.includes("workEmail") ||
          target.includes("emailNormalized")
        ) {
          throw new ConflictError("This work email is already in use.");
        }
        // Retry on employeeCode collision
        continue;
      }
      throw error;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new ConflictError("Could not generate a unique employee code.");
}

async function requireAnotherActiveSuperAdmin(
  tx: Prisma.TransactionClient,
  userId: string,
) {
  const other = await tx.user.findFirst({
    where: {
      id: { not: userId },
      role: Role.SUPER_ADMIN,
      isActive: true,
      OR: [{ employee: null }, { employee: { status: EmployeeStatus.ACTIVE } }],
    },
    select: { id: true },
  });
  if (!other)
    throw new ConflictError("The last active Super Admin must remain active.");
}

export async function updateEmployee(
  actor: AuthUser,
  rawInput: UpdateEmployeeInput,
  client = prisma,
) {
  if (!hasPermission(actor.role, "employees:write")) {
    throw new ForbiddenError();
  }

  const input = updateEmployeeSchema.parse(rawInput);
  const workEmail = input.workEmail.trim().toLowerCase();

  try {
    return await serializableTransaction(client, async (tx) => {
      const existing = await tx.employee.findUnique({
        where: { id: input.id },
        include: {
          user: { select: { id: true, role: true, isActive: true } },
        },
      });

      if (!existing) {
        throw new NotFoundError("Employee not found.");
      }

      if (existing.updatedAt.getTime() !== input.updatedAt.getTime()) {
        throw new ConflictError(
          "This record was updated by another user. Please reload and try again.",
        );
      }

      const salaryChanged =
        Number(existing.baseSalary) !== input.baseSalary ||
        existing.currency !== input.currency;
      const roleRequested =
        input.userRole !== undefined &&
        input.userRole !== null &&
        existing.user !== null &&
        input.userRole !== existing.user.role;
      const loginEmailChanged =
        existing.user !== null && workEmail !== existing.workEmail;

      if (
        loginEmailChanged &&
        existing.user &&
        !canManageTargetRole(actor.role, existing.user.role)
      ) {
        throw new ForbiddenError(
          "You do not have permission to change the login email for this user role.",
        );
      }

      // Conflict of interest: nobody edits their own salary or role.
      if (
        actor.employeeId === existing.id &&
        (salaryChanged || roleRequested)
      ) {
        throw new ForbiddenError("You cannot edit your own salary or role.");
      }

      // Conflict of interest: HR_ADMIN cannot edit salary or role of HR_ADMIN or SUPER_ADMIN.
      if (
        actor.role === Role.HR_ADMIN &&
        existing.user &&
        (existing.user.role === Role.HR_ADMIN ||
          existing.user.role === Role.SUPER_ADMIN) &&
        (salaryChanged || roleRequested)
      ) {
        throw new ForbiddenError(
          "HR Admin cannot edit salary or role for HR Admin or Super Admin employees.",
        );
      }

      if (roleRequested && existing.user && input.userRole) {
        if (
          !canManageTargetRole(actor.role, existing.user.role) ||
          !canManageTargetRole(actor.role, input.userRole)
        ) {
          throw new ForbiddenError(
            "You do not have permission to change this user's role.",
          );
        }
        if (
          existing.user.role === Role.SUPER_ADMIN &&
          existing.user.isActive &&
          existing.status === EmployeeStatus.ACTIVE
        ) {
          await requireAnotherActiveSuperAdmin(tx, existing.user.id);
        }
      }

      await validateAssignments(
        tx,
        input,
        existing.status === EmployeeStatus.INACTIVE ? existing : undefined,
      );

      const resolvedManagerId = input.managerId
        ? await validateAndPromoteManager(
            actor,
            input.managerId,
            existing.id,
            tx,
          )
        : null;

      if (existing.managerId !== resolvedManagerId) {
        // TODO(leave): On manager change, existing LeaveRequest rows keep their assignedApproverId; HR can reassign them manually.
      }

      if (existing.user && loginEmailChanged) {
        await tx.user.update({
          where: { id: existing.user.id },
          data: {
            email: workEmail,
            emailNormalized: workEmail,
            passwordResetTokenHash: null,
            passwordResetExpiresAt: null,
          },
        });
        await revokeAllUserSessions(existing.user.id, undefined, tx);
      }

      if (roleRequested && existing.user && input.userRole) {
        await tx.user.update({
          where: { id: existing.user.id },
          data: {
            role: input.userRole,
            passwordResetTokenHash: null,
            passwordResetExpiresAt: null,
          },
        });
        if (
          hasPermission(existing.user.role, "leave:approve_manager") &&
          !hasPermission(input.userRole, "leave:approve_manager")
        ) {
          await clearIneligibleLeaveAssignments(tx, existing.id, actor.id);
        }
        await writeAuditLog(
          {
            actorId: actor.id,
            action: "USER_ROLE_UPDATED",
            entityType: "User",
            entityId: existing.user.id,
            beforeJson: { role: existing.user.role },
            afterJson: { role: input.userRole },
          },
          tx,
        );
      }

      const updatedResult = await tx.employee.updateMany({
        where: { id: existing.id, updatedAt: input.updatedAt },
        data: {
          firstName: input.firstName,
          lastName: input.lastName,
          workEmail,
          departmentId: input.departmentId,
          designationId: input.designationId,
          managerId: resolvedManagerId,
          defaultShiftId: input.defaultShiftId,
          baseSalary: input.baseSalary,
          currency: input.currency,
          nid: input.nid ?? null,
          personalPhone: input.personalPhone ?? null,
          personalEmail: input.personalEmail ?? null,
          homeAddress: input.homeAddress ?? null,
          emergencyContactName: input.emergencyContactName ?? null,
          emergencyContactPhone: input.emergencyContactPhone ?? null,
        },
      });

      if (updatedResult.count === 0) {
        throw new ConflictError(
          "This record was updated by another user. Please reload and try again.",
        );
      }

      const updated = await tx.employee.findUniqueOrThrow({
        where: { id: existing.id },
      });

      // Redact PII fields to { changed: true } in EMPLOYEE_UPDATED audit JSON
      const piiChanges: Record<string, { changed: true }> = {};
      for (const field of PII_AUDIT_FIELDS) {
        if ((existing[field] ?? null) !== (updated[field] ?? null)) {
          piiChanges[field] = { changed: true };
        }
      }

      await writeAuditLog(
        {
          actorId: actor.id,
          action: "EMPLOYEE_UPDATED",
          entityType: "Employee",
          entityId: existing.id,
          beforeJson: {
            firstName: existing.firstName,
            lastName: existing.lastName,
            workEmail: existing.workEmail,
            departmentId: existing.departmentId,
            designationId: existing.designationId,
            managerId: existing.managerId,
            defaultShiftId: existing.defaultShiftId,
          },
          afterJson: {
            firstName: updated.firstName,
            lastName: updated.lastName,
            workEmail: updated.workEmail,
            departmentId: updated.departmentId,
            designationId: updated.designationId,
            managerId: updated.managerId,
            defaultShiftId: updated.defaultShiftId,
            ...(Object.keys(piiChanges).length > 0 ? { pii: piiChanges } : {}),
          },
        },
        tx,
      );

      if (salaryChanged) {
        await writeAuditLog(
          {
            actorId: actor.id,
            action: "EMPLOYEE_SALARY_UPDATED",
            entityType: "Employee",
            entityId: existing.id,
            beforeJson: {
              baseSalary: existing.baseSalary.toFixed(2),
              currency: existing.currency,
            },
            afterJson: {
              baseSalary: updated.baseSalary.toFixed(2),
              currency: updated.currency,
            },
          },
          tx,
        );
      }

      return updated;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError("This work email is already in use.");
    }
    throw error;
  }
}

export async function confirmEmployee(
  actor: AuthUser,
  rawInput: ConfirmEmployeeInput,
  client = prisma,
) {
  if (!hasPermission(actor.role, "employees:write")) {
    throw new ForbiddenError();
  }

  const input = confirmEmployeeSchema.parse(rawInput);

  return serializableTransaction(
    client,
    async (tx) => {
      const existing = await tx.employee.findUnique({
        where: { id: input.employeeId },
        select: {
          id: true,
          status: true,
          employmentType: true,
          currentJoiningDate: true,
        },
      });

      if (!existing) {
        throw new NotFoundError("Employee not found.");
      }
      if (existing.status !== EmployeeStatus.ACTIVE) {
        throw new ValidationError("Only active employees can be confirmed.");
      }
      if (existing.employmentType === EmploymentType.PERMANENT) {
        throw new ConflictError("Employee is already permanent.");
      }

      validateConfirmationDate(
        existing.currentJoiningDate,
        input.confirmationDate,
      );

      const updated = await tx.employee.update({
        where: { id: existing.id },
        data: {
          employmentType: EmploymentType.PERMANENT,
          confirmationDate: input.confirmationDate,
        },
      });

      const openHistory = await tx.employmentHistory.findFirst({
        where: { employeeId: existing.id, exitDate: null },
        orderBy: [{ joiningDate: "desc" }, { id: "desc" }],
      });
      if (openHistory) {
        const tenure = await tx.employmentHistory.update({
          where: { id: openHistory.id },
          data: { confirmationDate: input.confirmationDate },
        });
        await refreshLeaveEntitlements(
          tx,
          tenure,
          updated.employmentType,
          actor.id,
          new Date(),
        );
      }

      await writeAuditLog(
        {
          actorId: actor.id,
          action: "EMPLOYEE_CONFIRMED",
          entityType: "Employee",
          entityId: existing.id,
          beforeJson: { employmentType: EmploymentType.PROBATION },
          afterJson: {
            employmentType: EmploymentType.PERMANENT,
            confirmationDate: input.confirmationDate.toISOString().slice(0, 10),
          },
        },
        tx,
      );

      return updated;
    },
    { timeout: 15_000 },
  );
}

export async function deactivateEmployee(
  actor: AuthUser,
  rawInput: DeactivateEmployeeInput,
  client = prisma,
) {
  if (!hasPermission(actor.role, "employees:write")) {
    throw new ForbiddenError();
  }

  const input = deactivateEmployeeSchema.parse(rawInput);

  return serializableTransaction(
    client,
    async (tx) => {
      const existing = await tx.employee.findUnique({
        where: { id: input.employeeId },
        select: {
          id: true,
          status: true,
          userId: true,
          currentJoiningDate: true,
          confirmationDate: true,
          user: { select: { id: true, role: true, isActive: true } },
        },
      });

      if (!existing) {
        throw new NotFoundError("Employee not found.");
      }
      if (
        existing.user &&
        !canManageTargetRole(actor.role, existing.user.role)
      ) {
        throw new ForbiddenError(
          "You do not have permission to deactivate this login.",
        );
      }
      if (existing.status === EmployeeStatus.INACTIVE) {
        throw new ConflictError("Employee is already inactive.");
      }
      if (existing.user?.role === Role.SUPER_ADMIN && existing.user.isActive) {
        await requireAnotherActiveSuperAdmin(tx, existing.user.id);
      }

      if (
        input.exitDate < existing.currentJoiningDate ||
        (existing.confirmationDate &&
          input.exitDate < existing.confirmationDate)
      ) {
        throw new ValidationError(
          "Exit date cannot precede the joining or confirmation date.",
        );
      }

      const [headedCount, activeSubordinatesCount] = await Promise.all([
        tx.department.count({
          where: { headEmployeeId: existing.id, isActive: true },
        }),
        tx.employee.count({
          where: { managerId: existing.id, status: EmployeeStatus.ACTIVE },
        }),
      ]);

      if (headedCount > 0) {
        throw new ConflictError(
          "Cannot deactivate an employee who is a department head. Reassign department head first.",
        );
      }

      if (activeSubordinatesCount > 0) {
        throw new ConflictError(
          `Cannot deactivate an employee who has ${activeSubordinatesCount} active direct report(s). Reassign them first.`,
        );
      }

      const now = new Date();
      const updated = await tx.employee.update({
        where: { id: existing.id },
        data: {
          status: EmployeeStatus.INACTIVE,
          inactiveAt: now,
        },
      });

      const openHistory = await tx.employmentHistory.findFirst({
        where: { employeeId: existing.id, exitDate: null },
        orderBy: [{ joiningDate: "desc" }, { id: "desc" }],
      });
      const endedTenure = openHistory
        ? await tx.employmentHistory.update({
            where: { id: openHistory.id },
            data: { exitDate: input.exitDate, exitReason: input.exitReason },
          })
        : null;

      if (existing.userId) {
        await tx.user.update({
          where: { id: existing.userId },
          data: {
            isActive: false,
            passwordResetTokenHash: null,
            passwordResetExpiresAt: null,
          },
        });

        await revokeAllUserSessions(existing.userId, undefined, tx, now);
      }

      await writeAuditLog(
        {
          actorId: actor.id,
          action: "EMPLOYEE_DEACTIVATED",
          entityType: "Employee",
          entityId: existing.id,
          beforeJson: { status: EmployeeStatus.ACTIVE },
          afterJson: {
            status: EmployeeStatus.INACTIVE,
            exitDate: input.exitDate.toISOString().slice(0, 10),
            exitReason: input.exitReason,
          },
        },
        tx,
      );

      await closeLeaveOnExit(
        tx,
        existing.id,
        endedTenure,
        updated.employmentType,
        input.exitDate,
        actor.id,
        now,
      );

      return updated;
    },
    { timeout: 30_000 },
  );
}

export async function reactivateEmployee(
  actor: AuthUser,
  rawInput: ReactivateEmployeeInput,
  client = prisma,
  options: { sender?: EmailSender; appOrigin?: string } = {},
) {
  if (!hasPermission(actor.role, "employees:write")) {
    throw new ForbiddenError();
  }

  const input = reactivateEmployeeSchema.parse(rawInput);
  validateConfirmationDate(input.joiningDate, input.confirmationDate);
  const sender = options.sender ?? emailSender;
  const appOrigin = options.appOrigin ?? "http://localhost:3000";

  let rawSetupToken: string | null = null;
  let targetEmail = "";

  const updated = await serializableTransaction(
    client,
    async (tx) => {
      const existing = await tx.employee.findUnique({
        where: { id: input.employeeId },
        select: {
          id: true,
          status: true,
          workEmail: true,
          userId: true,
          user: { select: { role: true } },
        },
      });

      if (!existing) {
        throw new NotFoundError("Employee not found.");
      }
      if (
        existing.user &&
        !canManageTargetRole(actor.role, existing.user.role)
      ) {
        throw new ForbiddenError(
          "You do not have permission to reactivate this login.",
        );
      }
      if (existing.status !== EmployeeStatus.INACTIVE) {
        throw new ConflictError("Only inactive employees can be reactivated.");
      }

      targetEmail = existing.workEmail;

      const overlappingTenure = await tx.employmentHistory.findFirst({
        where: {
          employeeId: existing.id,
          OR: [{ exitDate: null }, { exitDate: { gte: input.joiningDate } }],
        },
        select: { id: true },
      });
      if (overlappingTenure) {
        throw new ValidationError(
          "Rehire date must be after the previous employment tenure.",
        );
      }

      const { dept, desig, shift } = await validateAssignments(tx, input);

      const resolvedManagerId = input.managerId
        ? await validateAndPromoteManager(
            actor,
            input.managerId,
            existing.id,
            tx,
          )
        : null;

      const emp = await tx.employee.update({
        where: { id: existing.id },
        data: {
          status: EmployeeStatus.ACTIVE,
          inactiveAt: null,
          currentJoiningDate: input.joiningDate,
          employmentType: input.employmentType,
          confirmationDate: input.confirmationDate ?? null,
          departmentId: dept.id,
          designationId: desig.id,
          managerId: resolvedManagerId,
          defaultShiftId: shift.id,
        },
      });

      const tenure = await tx.employmentHistory.create({
        data: {
          employeeId: existing.id,
          joiningDate: input.joiningDate,
          confirmationDate: input.confirmationDate ?? null,
          employmentTypeAtStart: input.employmentType,
          departmentSnapshot: dept.name,
          designationSnapshot: desig.title,
        },
      });

      if (existing.userId) {
        const randomSecret = randomBytes(32).toString("hex");
        const freshHash = await hashPassword(randomSecret);
        rawSetupToken = generateSessionToken();
        const tokenHash = hashToken(rawSetupToken);
        const expiresAt = new Date(Date.now() + SETUP_TOKEN_TTL_MS);

        await tx.user.update({
          where: { id: existing.userId },
          data: {
            isActive: true,
            passwordHash: freshHash,
            passwordResetTokenHash: tokenHash,
            passwordResetExpiresAt: expiresAt,
          },
        });

        await revokeAllUserSessions(existing.userId, undefined, tx);
      }

      await writeAuditLog(
        {
          actorId: actor.id,
          action: "EMPLOYEE_REACTIVATED",
          entityType: "Employee",
          entityId: existing.id,
          beforeJson: { status: EmployeeStatus.INACTIVE },
          afterJson: {
            status: EmployeeStatus.ACTIVE,
            joiningDate: input.joiningDate.toISOString().slice(0, 10),
          },
        },
        tx,
      );

      await closePreviousLeaveOnRehire(tx, tenure, actor.id);
      await refreshLeaveEntitlements(
        tx,
        tenure,
        emp.employmentType,
        actor.id,
        new Date(),
        true,
      );

      return emp;
    },
    { timeout: 15_000 },
  );

  if (rawSetupToken && targetEmail) {
    await trySendPasswordLink(sender, targetEmail, rawSetupToken, appOrigin);
  }

  return updated;
}

export async function resendEmployeeSetupLink(
  actor: AuthUser,
  employeeId: string,
  client = prisma,
  options: { sender?: EmailSender; appOrigin?: string } = {},
) {
  if (!hasPermission(actor.role, "users:reset_password")) {
    throw new ForbiddenError();
  }

  const employee = await client.employee.findUnique({
    where: { id: employeeId },
    select: {
      id: true,
      status: true,
      workEmail: true,
      user: {
        select: { id: true, email: true, role: true, isActive: true },
      },
    },
  });

  if (!employee || employee.status !== EmployeeStatus.ACTIVE) {
    throw new NotFoundError("Active employee not found.");
  }

  if (!employee.user || !employee.user.isActive) {
    throw new ValidationError(
      "This employee does not have an active user login.",
    );
  }

  if (!canManageTargetRole(actor.role, employee.user.role)) {
    throw new ForbiddenError(
      "You do not have permission to send a reset link for this user role.",
    );
  }

  const rawToken = generateSessionToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + SETUP_TOKEN_TTL_MS);

  const user = employee.user;
  await client.$transaction(async (tx) => {
    const issued = await tx.user.updateMany({
      where: {
        id: user.id,
        email: user.email,
        role: user.role,
        isActive: true,
        employee: { id: employeeId, status: EmployeeStatus.ACTIVE },
      },
      data: {
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: expiresAt,
      },
    });
    if (issued.count === 0) {
      throw new ConflictError(
        "The employee login changed. Please reload and try again.",
      );
    }

    await writeAuditLog(
      {
        actorId: actor.id,
        action: "AUTH_PASSWORD_RESET_REQUESTED",
        entityType: "User",
        entityId: user.id,
      },
      tx,
    );
  });

  const sender = options.sender ?? emailSender;
  const appOrigin = options.appOrigin ?? "http://localhost:3000";
  await sendPasswordLink(sender, user.email, rawToken, appOrigin);
}

export async function listActiveShifts(client = prisma) {
  return client.shift.findMany({
    where: { isActive: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      code: true,
    },
  });
}

export async function listEligibleManagers(
  excludeEmployeeId?: string,
  client = prisma,
) {
  return client.employee.findMany({
    where: {
      status: EmployeeStatus.ACTIVE,
      user: { isActive: true },
      ...(excludeEmployeeId ? { id: { not: excludeEmployeeId } } : {}),
    },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { id: "asc" }],
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
    },
  });
}
