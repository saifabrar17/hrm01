// @vitest-environment node
import { randomUUID } from "node:crypto";
import { EmployeeStatus, Role, ShiftType } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ConflictError, ValidationError } from "@/lib/errors";
import { getTestPrisma } from "@/modules/auth/__tests__/test-db";
import { hashPassword } from "@/modules/auth/password";
import type { AuthUser } from "@/modules/auth/scope";
import {
  createDepartment,
  createDesignation,
  setDepartmentArchiveStatus,
  setDesignationArchiveStatus,
  updateDepartment,
  updateDesignation,
} from "@/modules/departments/service";

const prisma = getTestPrisma();
const runId = randomUUID().slice(0, 8);

describe("departments & designations integration (Neon test branch)", () => {
  let hrActor: AuthUser;
  let hrUserId: string;
  let shiftId: string;
  let empWithLoginUserId: string;
  let empWithLoginId: string;
  let empWithoutLoginId: string;
  const createdDeptIds: string[] = [];
  const createdDesigIds: string[] = [];

  beforeAll(async () => {
    const passwordHash = await hashPassword("dept-test-password-1");

    const hrUser = await prisma.user.create({
      data: {
        email: `hr.dept.${runId}@test.local`,
        emailNormalized: `hr.dept.${runId}@test.local`,
        passwordHash,
        role: Role.HR_ADMIN,
        isActive: true,
      },
    });
    hrUserId = hrUser.id;
    hrActor = {
      id: hrUser.id,
      email: hrUser.email,
      role: Role.HR_ADMIN,
      employeeId: null,
      departmentId: null,
      managerId: null,
      headedDepartmentIds: [],
    };

    const shift = await prisma.shift.create({
      data: {
        name: `Dept Shift ${runId}`,
        code: `DS_${runId}`,
        type: ShiftType.REGULAR,
        startTime: "09:00",
        endTime: "17:00",
      },
    });
    shiftId = shift.id;

    const baseDept = await createDepartment(
      hrActor,
      { name: `Base Dept ${runId}`, code: `BD_${runId}` },
      prisma,
    );
    createdDeptIds.push(baseDept.id);

    const baseDesig = await createDesignation(
      hrActor,
      { title: `Base Desig ${runId}`, grade: "L2" },
      prisma,
    );
    createdDesigIds.push(baseDesig.id);

    const empUser = await prisma.user.create({
      data: {
        email: `emp.dept.${runId}@test.local`,
        emailNormalized: `emp.dept.${runId}@test.local`,
        passwordHash,
        role: Role.EMPLOYEE,
        isActive: true,
      },
    });
    empWithLoginUserId = empUser.id;

    const empWithLogin = await prisma.employee.create({
      data: {
        userId: empUser.id,
        employeeCode: `DPT-L-${runId}`,
        firstName: "Login",
        lastName: "Holder",
        workEmail: `emp.dept.${runId}@test.local`,
        status: EmployeeStatus.ACTIVE,
        departmentId: baseDept.id,
        designationId: baseDesig.id,
        defaultShiftId: shift.id,
        currentJoiningDate: new Date("2026-01-01T00:00:00.000Z"),
        baseSalary: 50000,
      },
    });
    empWithLoginId = empWithLogin.id;

    const empNoLogin = await prisma.employee.create({
      data: {
        employeeCode: `DPT-N-${runId}`,
        firstName: "No",
        lastName: "Login",
        workEmail: `nologin.dept.${runId}@test.local`,
        status: EmployeeStatus.ACTIVE,
        departmentId: baseDept.id,
        designationId: baseDesig.id,
        defaultShiftId: shift.id,
        currentJoiningDate: new Date("2026-01-01T00:00:00.000Z"),
        baseSalary: 40000,
      },
    });
    empWithoutLoginId = empNoLogin.id;
  });

  afterAll(async () => {
    for (const id of createdDeptIds) {
      await prisma.department.updateMany({
        where: { id },
        data: { headEmployeeId: null },
      });
    }
    const empIds = [empWithLoginId, empWithoutLoginId].filter(Boolean);
    if (empIds.length > 0) {
      await prisma.employee.deleteMany({ where: { id: { in: empIds } } });
    }
    if (createdDeptIds.length > 0) {
      await prisma.department.deleteMany({
        where: { id: { in: createdDeptIds } },
      });
    }
    if (createdDesigIds.length > 0) {
      await prisma.designation.deleteMany({
        where: { id: { in: createdDesigIds } },
      });
    }
    const userIds = [hrUserId, empWithLoginUserId].filter(Boolean);
    if (userIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { actorId: { in: userIds } },
      });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    if (shiftId) {
      await prisma.shift.delete({ where: { id: shiftId } });
    }
    await prisma.$disconnect();
  });

  it("enforces case-insensitive unique department names, unique uppercase codes, and unique designation titles", async () => {
    await expect(
      createDepartment(
        hrActor,
        { name: `base dept ${runId}`, code: `OTHER_${runId}` },
        prisma,
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    await expect(
      createDepartment(
        hrActor,
        { name: `Different Name ${runId}`, code: `bd_${runId}` },
        prisma,
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    await expect(
      createDesignation(
        hrActor,
        { title: `base desig ${runId}`, grade: "L3" },
        prisma,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("blocks archiving department or designation while active employees remain", async () => {
    const deptId = createdDeptIds[0]!;
    const desigId = createdDesigIds[0]!;

    await expect(
      setDepartmentArchiveStatus(
        hrActor,
        { id: deptId, isActive: false },
        prisma,
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    await expect(
      setDesignationArchiveStatus(
        hrActor,
        { id: desigId, isActive: false },
        prisma,
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    const emptyDept = await createDepartment(
      hrActor,
      { name: `Empty Dept ${runId}`, code: `ED_${runId}` },
      prisma,
    );
    createdDeptIds.push(emptyDept.id);

    const archived = await setDepartmentArchiveStatus(
      hrActor,
      { id: emptyDept.id, isActive: false },
      prisma,
    );
    expect(archived.isActive).toBe(false);

    const emptyDesig = await createDesignation(
      hrActor,
      { title: `Empty Desig ${runId}`, grade: "L1" },
      prisma,
    );
    createdDesigIds.push(emptyDesig.id);

    await updateDesignation(
      hrActor,
      { id: emptyDesig.id, title: `Empty Desig ${runId}`, grade: "L2" },
      prisma,
    );

    const archivedDesig = await setDesignationArchiveStatus(
      hrActor,
      { id: emptyDesig.id, isActive: false },
      prisma,
    );
    expect(archivedDesig.isActive).toBe(false);
  });

  it("rejects assigning head without a user login and promotes EMPLOYEE to MANAGER", async () => {
    const deptId = createdDeptIds[0]!;

    await expect(
      updateDepartment(
        hrActor,
        {
          id: deptId,
          name: `Base Dept ${runId}`,
          code: `BD_${runId}`,
          headEmployeeId: empWithoutLoginId,
        },
        prisma,
      ),
    ).rejects.toThrow(/create a login account/i);

    const updated = await updateDepartment(
      hrActor,
      {
        id: deptId,
        name: `Base Dept ${runId}`,
        code: `BD_${runId}`,
        headEmployeeId: empWithLoginId,
      },
      prisma,
    );
    expect(updated.headEmployeeId).toBe(empWithLoginId);

    const promotedUser = await prisma.user.findUnique({
      where: { id: empWithLoginUserId },
      select: { role: true },
    });
    expect(promotedUser?.role).toBe(Role.MANAGER);

    const roleAudit = await prisma.auditLog.findFirst({
      where: {
        actorId: hrUserId,
        entityId: empWithLoginUserId,
        action: "USER_ROLE_UPDATED",
      },
    });
    expect(roleAudit).not.toBeNull();
  });

  it("rejects assigning inactive employee as department head", async () => {
    const deptId = createdDeptIds[0]!;
    await prisma.employee.update({
      where: { id: empWithLoginId },
      data: { status: EmployeeStatus.INACTIVE },
    });

    await expect(
      updateDepartment(
        hrActor,
        {
          id: deptId,
          name: `Base Dept ${runId}`,
          code: `BD_${runId}`,
          headEmployeeId: empWithLoginId,
        },
        prisma,
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    await prisma.employee.update({
      where: { id: empWithLoginId },
      data: { status: EmployeeStatus.ACTIVE },
    });
  });

  it("writes DEPARTMENT_* and DESIGNATION_* audit entries for all mutations", async () => {
    const logs = await prisma.auditLog.findMany({
      where: { actorId: hrUserId },
      select: { action: true },
    });
    const actions = new Set(logs.map((l) => l.action));
    expect(actions.has("DEPARTMENT_CREATED")).toBe(true);
    expect(actions.has("DEPARTMENT_UPDATED")).toBe(true);
    expect(actions.has("DEPARTMENT_ARCHIVED")).toBe(true);
    expect(actions.has("DESIGNATION_CREATED")).toBe(true);
    expect(actions.has("DESIGNATION_UPDATED")).toBe(true);
    expect(actions.has("DESIGNATION_ARCHIVED")).toBe(true);
  });
});
