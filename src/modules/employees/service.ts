import { EmployeeStatus, EmploymentType, Prisma, Role } from "@prisma/client";
import { writeAuditLog } from "@/lib/audit";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/modules/auth/permissions";
import {
  canAccessEmployeeRecord,
  canViewSensitiveEmployeeFields,
  DIRECTORY_EMPLOYEE_SELECT,
  type AccessScope,
  type AuthUser,
} from "@/modules/auth/scope";
import {
  employeeListQuerySchema,
  type EmployeeListQueryInput,
  type EmployeeSortField,
} from "@/modules/employees/schemas";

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
      };
      sensitive: SensitiveEmployeeDetails;
      employmentHistory: EmploymentHistoryItem[];
    };

function isAdminRole(role: Role): boolean {
  return role === Role.SUPER_ADMIN || role === Role.HR_ADMIN;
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

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows] = await Promise.all([
    client.employee.count({ where }),
    client.employee.findMany({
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
    }),
  ]);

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
    page: query.page,
    pageSize: query.pageSize,
    totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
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
  // Non-admins cannot see INACTIVE employees; return generic NotFound without leaking existence.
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

  // Log EMPLOYEE_SENSITIVE_VIEWED when an admin views another person's sensitive section.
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
