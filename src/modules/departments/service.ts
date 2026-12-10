import { EmployeeStatus, Prisma, Role } from "@prisma/client";
import { writeAuditLog } from "@/lib/audit";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { serializableTransaction } from "@/lib/transaction";
import { canManageTargetRole } from "@/modules/auth/permissions";
import type { AuthUser } from "@/modules/auth/scope";
import type {
  CreateDepartmentInput,
  CreateDesignationInput,
  UpdateDepartmentInput,
  UpdateDesignationInput,
} from "@/modules/departments/schemas";

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

async function resolveAndPromoteDepartmentHead(
  actor: AuthUser,
  headEmployeeId: string,
  tx: Prisma.TransactionClient,
): Promise<string> {
  const emp = await tx.employee.findUnique({
    where: { id: headEmployeeId },
    select: {
      id: true,
      status: true,
      user: {
        select: { id: true, role: true, isActive: true },
      },
    },
  });

  if (!emp || emp.status !== EmployeeStatus.ACTIVE) {
    throw new ValidationError("Department head must be an active employee.");
  }

  if (!emp.user || !emp.user.isActive) {
    throw new ValidationError(
      "This employee does not have a user login. Please create a login account for them first.",
    );
  }

  if (emp.user.role === Role.EMPLOYEE) {
    if (!canManageTargetRole(actor.role, Role.MANAGER)) {
      throw new ForbiddenError(
        "You do not have permission to promote an employee to Manager.",
      );
    }

    await tx.user.update({
      where: { id: emp.user.id },
      data: { role: Role.MANAGER },
    });

    await writeAuditLog(
      {
        actorId: actor.id,
        action: "USER_ROLE_UPDATED",
        entityType: "User",
        entityId: emp.user.id,
        beforeJson: { role: Role.EMPLOYEE },
        afterJson: {
          role: Role.MANAGER,
          reason: "Assigned as Department Head",
        },
      },
      tx,
    );
  }

  return emp.id;
}

export async function listDepartments(
  options: { includeArchived?: boolean } = {},
  client = prisma,
) {
  const rows = await client.department.findMany({
    where: options.includeArchived ? undefined : { isActive: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      code: true,
      isActive: true,
      headEmployeeId: true,
      headEmployee: {
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
        },
      },
      _count: {
        select: {
          employees: {
            where: { status: EmployeeStatus.ACTIVE },
          },
        },
      },
    },
  });

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    code: row.code,
    isActive: row.isActive,
    headEmployeeId: row.headEmployeeId,
    headEmployee: row.headEmployee,
    activeEmployeeCount: row._count.employees,
  }));
}

export async function listEligibleDepartmentHeads(client = prisma) {
  return client.employee.findMany({
    where: {
      status: EmployeeStatus.ACTIVE,
      user: { isActive: true },
    },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { id: "asc" }],
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      user: {
        select: { role: true },
      },
    },
  });
}

export async function createDepartment(
  actor: AuthUser,
  input: CreateDepartmentInput,
  client = prisma,
) {
  const nameNormalized = input.name.trim().toLowerCase();
  const code = input.code.trim().toUpperCase();
  const headId = input.headEmployeeId?.trim() || null;

  try {
    return await serializableTransaction(client, async (tx) => {
      const resolvedHeadId = headId
        ? await resolveAndPromoteDepartmentHead(actor, headId, tx)
        : null;

      const created = await tx.department.create({
        data: {
          name: input.name.trim(),
          nameNormalized,
          code,
          headEmployeeId: resolvedHeadId,
          isActive: true,
        },
      });

      await writeAuditLog(
        {
          actorId: actor.id,
          action: "DEPARTMENT_CREATED",
          entityType: "Department",
          entityId: created.id,
          afterJson: {
            name: created.name,
            code: created.code,
            headEmployeeId: created.headEmployeeId,
          },
        },
        tx,
      );

      return created;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError(
        "A department with this name or code already exists.",
      );
    }
    throw error;
  }
}

export async function updateDepartment(
  actor: AuthUser,
  input: UpdateDepartmentInput,
  client = prisma,
) {
  const nameNormalized = input.name.trim().toLowerCase();
  const code = input.code.trim().toUpperCase();
  const headId = input.headEmployeeId?.trim() || null;

  try {
    return await serializableTransaction(client, async (tx) => {
      const existing = await tx.department.findUnique({
        where: { id: input.id },
      });
      if (!existing) {
        throw new NotFoundError("Department not found.");
      }

      const resolvedHeadId = headId
        ? await resolveAndPromoteDepartmentHead(actor, headId, tx)
        : null;

      const updated = await tx.department.update({
        where: { id: input.id },
        data: {
          name: input.name.trim(),
          nameNormalized,
          code,
          headEmployeeId: resolvedHeadId,
        },
      });

      await writeAuditLog(
        {
          actorId: actor.id,
          action: "DEPARTMENT_UPDATED",
          entityType: "Department",
          entityId: updated.id,
          beforeJson: {
            name: existing.name,
            code: existing.code,
            headEmployeeId: existing.headEmployeeId,
          },
          afterJson: {
            name: updated.name,
            code: updated.code,
            headEmployeeId: updated.headEmployeeId,
          },
        },
        tx,
      );

      return updated;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError(
        "A department with this name or code already exists.",
      );
    }
    throw error;
  }
}

export async function setDepartmentArchiveStatus(
  actor: AuthUser,
  input: { id: string; isActive: boolean },
  client = prisma,
) {
  return serializableTransaction(client, async (tx) => {
    const existing = await tx.department.findUnique({
      where: { id: input.id },
    });
    if (!existing) {
      throw new NotFoundError("Department not found.");
    }

    if (!input.isActive) {
      const activeCount = await tx.employee.count({
        where: {
          departmentId: input.id,
          status: EmployeeStatus.ACTIVE,
        },
      });
      if (activeCount > 0) {
        throw new ConflictError(
          `Cannot archive department while ${activeCount} active employee(s) remain assigned.`,
        );
      }
    }

    const updated = await tx.department.update({
      where: { id: input.id },
      data: { isActive: input.isActive },
    });

    await writeAuditLog(
      {
        actorId: actor.id,
        action: input.isActive
          ? "DEPARTMENT_UNARCHIVED"
          : "DEPARTMENT_ARCHIVED",
        entityType: "Department",
        entityId: updated.id,
        beforeJson: { isActive: existing.isActive },
        afterJson: { isActive: updated.isActive },
      },
      tx,
    );

    return updated;
  });
}

export async function listDesignations(
  options: { includeArchived?: boolean } = {},
  client = prisma,
) {
  const rows = await client.designation.findMany({
    where: options.includeArchived ? undefined : { isActive: true },
    orderBy: [{ title: "asc" }, { id: "asc" }],
    select: {
      id: true,
      title: true,
      grade: true,
      isActive: true,
      _count: {
        select: {
          employees: {
            where: { status: EmployeeStatus.ACTIVE },
          },
        },
      },
    },
  });

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    grade: row.grade,
    isActive: row.isActive,
    activeEmployeeCount: row._count.employees,
  }));
}

export async function createDesignation(
  actor: AuthUser,
  input: CreateDesignationInput,
  client = prisma,
) {
  const titleNormalized = input.title.trim().toLowerCase();

  try {
    return await client.$transaction(async (tx) => {
      const created = await tx.designation.create({
        data: {
          title: input.title.trim(),
          titleNormalized,
          grade: input.grade ?? null,
          isActive: true,
        },
      });

      await writeAuditLog(
        {
          actorId: actor.id,
          action: "DESIGNATION_CREATED",
          entityType: "Designation",
          entityId: created.id,
          afterJson: { title: created.title, grade: created.grade },
        },
        tx,
      );

      return created;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError("A designation with this title already exists.");
    }
    throw error;
  }
}

export async function updateDesignation(
  actor: AuthUser,
  input: UpdateDesignationInput,
  client = prisma,
) {
  const existing = await client.designation.findUnique({
    where: { id: input.id },
  });
  if (!existing) {
    throw new NotFoundError("Designation not found.");
  }

  const titleNormalized = input.title.trim().toLowerCase();

  try {
    return await client.$transaction(async (tx) => {
      const updated = await tx.designation.update({
        where: { id: input.id },
        data: {
          title: input.title.trim(),
          titleNormalized,
          grade: input.grade ?? null,
        },
      });

      await writeAuditLog(
        {
          actorId: actor.id,
          action: "DESIGNATION_UPDATED",
          entityType: "Designation",
          entityId: updated.id,
          beforeJson: { title: existing.title, grade: existing.grade },
          afterJson: { title: updated.title, grade: updated.grade },
        },
        tx,
      );

      return updated;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError("A designation with this title already exists.");
    }
    throw error;
  }
}

export async function setDesignationArchiveStatus(
  actor: AuthUser,
  input: { id: string; isActive: boolean },
  client = prisma,
) {
  return serializableTransaction(client, async (tx) => {
    const existing = await tx.designation.findUnique({
      where: { id: input.id },
    });
    if (!existing) {
      throw new NotFoundError("Designation not found.");
    }

    if (!input.isActive) {
      const activeCount = await tx.employee.count({
        where: {
          designationId: input.id,
          status: EmployeeStatus.ACTIVE,
        },
      });
      if (activeCount > 0) {
        throw new ConflictError(
          `Cannot archive designation while ${activeCount} active employee(s) remain assigned.`,
        );
      }
    }

    const updated = await tx.designation.update({
      where: { id: input.id },
      data: { isActive: input.isActive },
    });

    await writeAuditLog(
      {
        actorId: actor.id,
        action: input.isActive
          ? "DESIGNATION_UNARCHIVED"
          : "DESIGNATION_ARCHIVED",
        entityType: "Designation",
        entityId: updated.id,
        beforeJson: { isActive: existing.isActive },
        afterJson: { isActive: updated.isActive },
      },
      tx,
    );

    return updated;
  });
}
