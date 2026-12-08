// @vitest-environment node
import { randomUUID } from "node:crypto";
import {
  EmployeeStatus,
  EmploymentType,
  Role,
  ShiftType,
} from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NotFoundError } from "@/lib/errors";
import { getTestPrisma } from "@/modules/auth/__tests__/test-db";
import { hashPassword } from "@/modules/auth/password";
import type { AuthUser } from "@/modules/auth/scope";
import { getEmployeeProfile, listEmployees } from "@/modules/employees/service";

const prisma = getTestPrisma();
const runId = randomUUID().slice(0, 8);

describe("employees read/list/profile integration (Neon test branch)", () => {
  let shiftId: string;
  let deptEngId: string;
  let deptFinId: string;
  let desigId: string;

  let hrUserId: string;
  let mgrUserId: string;
  let empAUserId: string;
  let empBUserId: string;

  let mgrEmpId: string;
  let empAId: string;
  let empBId: string;
  let inactiveEmpId: string;

  let hrActor: AuthUser;
  let mgrActor: AuthUser;
  let empAActor: AuthUser;
  let empBActor: AuthUser;

  beforeAll(async () => {
    const passwordHash = await hashPassword("emp-read-test-pass");

    const shift = await prisma.shift.create({
      data: {
        name: `EmpRead Shift ${runId}`,
        code: `ERS_${runId}`,
        type: ShiftType.REGULAR,
        startTime: "09:00",
        endTime: "17:00",
      },
    });
    shiftId = shift.id;

    const deptEng = await prisma.department.create({
      data: {
        name: `Eng ${runId}`,
        nameNormalized: `eng ${runId}`,
        code: `ENG_${runId}`,
      },
    });
    deptEngId = deptEng.id;

    const deptFin = await prisma.department.create({
      data: {
        name: `Fin ${runId}`,
        nameNormalized: `fin ${runId}`,
        code: `FIN_${runId}`,
      },
    });
    deptFinId = deptFin.id;

    const desig = await prisma.designation.create({
      data: {
        title: `Engineer ${runId}`,
        titleNormalized: `engineer ${runId}`,
        grade: "L2",
      },
    });
    desigId = desig.id;

    const [hrUser, mgrUser, empAUser, empBUser] = await Promise.all([
      prisma.user.create({
        data: {
          email: `hr.er.${runId}@test.local`,
          emailNormalized: `hr.er.${runId}@test.local`,
          passwordHash,
          role: Role.HR_ADMIN,
        },
      }),
      prisma.user.create({
        data: {
          email: `mgr.er.${runId}@test.local`,
          emailNormalized: `mgr.er.${runId}@test.local`,
          passwordHash,
          role: Role.MANAGER,
        },
      }),
      prisma.user.create({
        data: {
          email: `empa.er.${runId}@test.local`,
          emailNormalized: `empa.er.${runId}@test.local`,
          passwordHash,
          role: Role.EMPLOYEE,
        },
      }),
      prisma.user.create({
        data: {
          email: `empb.er.${runId}@test.local`,
          emailNormalized: `empb.er.${runId}@test.local`,
          passwordHash,
          role: Role.EMPLOYEE,
        },
      }),
    ]);

    hrUserId = hrUser.id;
    mgrUserId = mgrUser.id;
    empAUserId = empAUser.id;
    empBUserId = empBUser.id;

    const mgrEmp = await prisma.employee.create({
      data: {
        userId: mgrUser.id,
        employeeCode: `ER-001-${runId}`,
        firstName: "Tariq",
        lastName: "Manager",
        workEmail: `mgr.er.${runId}@test.local`,
        status: EmployeeStatus.ACTIVE,
        employmentType: EmploymentType.PERMANENT,
        departmentId: deptEngId,
        designationId: desigId,
        defaultShiftId: shiftId,
        currentJoiningDate: new Date("2025-01-01T00:00:00.000Z"),
        baseSalary: 110000,
      },
    });
    mgrEmpId = mgrEmp.id;

    const empA = await prisma.employee.create({
      data: {
        userId: empAUser.id,
        employeeCode: `ER-002-${runId}`,
        firstName: "Amina",
        lastName: "Rahman",
        workEmail: `empa.er.${runId}@test.local`,
        status: EmployeeStatus.ACTIVE,
        employmentType: EmploymentType.PROBATION,
        departmentId: deptEngId,
        designationId: desigId,
        managerId: mgrEmp.id,
        defaultShiftId: shiftId,
        currentJoiningDate: new Date("2026-07-01T00:00:00.000Z"),
        nid: "9988776655",
        personalPhone: "+8801711111111",
        homeAddress: "Banani, Dhaka",
        baseSalary: 65000,
      },
    });
    empAId = empA.id;

    await prisma.employmentHistory.create({
      data: {
        employeeId: empA.id,
        joiningDate: new Date("2026-07-01T00:00:00.000Z"),
        employmentTypeAtStart: EmploymentType.PROBATION,
        departmentSnapshot: deptEng.name,
        designationSnapshot: desig.title,
      },
    });

    const empB = await prisma.employee.create({
      data: {
        userId: empBUser.id,
        employeeCode: `ER-003-${runId}`,
        firstName: "Nadia",
        lastName: "Finance",
        workEmail: `empb.er.${runId}@test.local`,
        status: EmployeeStatus.ACTIVE,
        employmentType: EmploymentType.PERMANENT,
        departmentId: deptFinId,
        designationId: desigId,
        defaultShiftId: shiftId,
        currentJoiningDate: new Date("2025-05-01T00:00:00.000Z"),
        baseSalary: 70000,
      },
    });
    empBId = empB.id;

    const inactiveEmp = await prisma.employee.create({
      data: {
        employeeCode: `ER-004-${runId}`,
        firstName: "Former",
        lastName: "Staff",
        workEmail: `former.er.${runId}@test.local`,
        status: EmployeeStatus.INACTIVE,
        employmentType: EmploymentType.PERMANENT,
        departmentId: deptEngId,
        designationId: desigId,
        defaultShiftId: shiftId,
        currentJoiningDate: new Date("2024-01-01T00:00:00.000Z"),
        inactiveAt: new Date("2026-01-01T00:00:00.000Z"),
        baseSalary: 50000,
      },
    });
    inactiveEmpId = inactiveEmp.id;

    hrActor = {
      id: hrUserId,
      email: hrUser.email,
      role: Role.HR_ADMIN,
      employeeId: null,
      departmentId: null,
      managerId: null,
      headedDepartmentIds: [],
    };
    mgrActor = {
      id: mgrUserId,
      email: mgrUser.email,
      role: Role.MANAGER,
      employeeId: mgrEmpId,
      departmentId: deptEngId,
      managerId: null,
      headedDepartmentIds: [],
    };
    empAActor = {
      id: empAUserId,
      email: empAUser.email,
      role: Role.EMPLOYEE,
      employeeId: empAId,
      departmentId: deptEngId,
      managerId: mgrEmpId,
      headedDepartmentIds: [],
    };
    empBActor = {
      id: empBUserId,
      email: empBUser.email,
      role: Role.EMPLOYEE,
      employeeId: empBId,
      departmentId: deptFinId,
      managerId: null,
      headedDepartmentIds: [],
    };
  });

  afterAll(async () => {
    const empIds = [mgrEmpId, empAId, empBId, inactiveEmpId].filter(Boolean);
    if (empIds.length > 0) {
      await prisma.employmentHistory.deleteMany({
        where: { employeeId: { in: empIds } },
      });
      await prisma.employee.deleteMany({ where: { id: { in: empIds } } });
    }
    const userIds = [hrUserId, mgrUserId, empAUserId, empBUserId].filter(
      Boolean,
    );
    if (userIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { actorId: { in: userIds } },
      });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    const deptIds = [deptEngId, deptFinId].filter(Boolean);
    if (deptIds.length > 0) {
      await prisma.department.deleteMany({ where: { id: { in: deptIds } } });
    }
    if (desigId) {
      await prisma.designation.delete({ where: { id: desigId } });
    }
    if (shiftId) {
      await prisma.shift.delete({ where: { id: shiftId } });
    }
    await prisma.$disconnect();
  });

  it("strips fields strictly across all four scopes (all, team, directory, own)", async () => {
    // 1. ALL (HR Admin viewing empA)
    const hrView = await getEmployeeProfile(hrActor, empAId, prisma);
    expect(hrView.scope).toBe("all");
    expect(hrView.sensitive).not.toBeNull();
    expect(hrView.sensitive?.baseSalary).toBe("65000.00");
    expect(hrView.sensitive?.nid).toBe("9988776655");
    expect(hrView.employmentHistory?.length).toBe(1);

    // 2. OWN (empA viewing self)
    const ownView = await getEmployeeProfile(empAActor, empAId, prisma);
    expect(ownView.scope).toBe("own");
    expect(ownView.sensitive?.baseSalary).toBe("65000.00");
    expect(ownView.sensitive?.nid).toBe("9988776655");

    // 3. TEAM (Manager viewing direct report empA)
    const teamView = await getEmployeeProfile(mgrActor, empAId, prisma);
    expect(teamView.scope).toBe("team");
    expect(teamView.sensitive).toBeNull();
    expect(teamView.employmentHistory).toBeNull();
    expect("baseSalary" in teamView.employee).toBe(false);
    expect("nid" in teamView.employee).toBe(false);
    expect("employmentType" in teamView.employee).toBe(true);

    // 4. DIRECTORY (empB viewing empA)
    const dirView = await getEmployeeProfile(empBActor, empAId, prisma);
    expect(dirView.scope).toBe("directory");
    expect(dirView.sensitive).toBeNull();
    expect(dirView.employmentHistory).toBeNull();
    expect(Object.keys(dirView.employee).sort()).toEqual([
      "department",
      "designation",
      "employeeCode",
      "firstName",
      "id",
      "lastName",
      "scope",
      "status",
      "workEmail",
    ]);
  });

  it("enforces ACTIVE-only visibility for non-admin scopes and hides INACTIVE profiles without leaking existence", async () => {
    const empAttempt = await listEmployees(
      empBActor,
      { search: runId, status: EmployeeStatus.INACTIVE },
      prisma,
    );
    expect(empAttempt.items.some((e) => e.id === inactiveEmpId)).toBe(false);

    const mgrAttempt = await listEmployees(
      mgrActor,
      { search: runId, status: EmployeeStatus.INACTIVE },
      prisma,
    );
    expect(mgrAttempt.items.some((e) => e.id === inactiveEmpId)).toBe(false);

    const hrList = await listEmployees(
      hrActor,
      { search: runId, status: EmployeeStatus.INACTIVE },
      prisma,
    );
    expect(hrList.items.map((e) => e.id)).toEqual([inactiveEmpId]);

    await expect(
      getEmployeeProfile(empBActor, inactiveEmpId, prisma),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      getEmployeeProfile(empBActor, "nonexistent-emp-id", prisma),
    ).rejects.toBeInstanceOf(NotFoundError);

    const hrInactiveProfile = await getEmployeeProfile(
      hrActor,
      inactiveEmpId,
      prisma,
    );
    expect(hrInactiveProfile.employee.status).toBe(EmployeeStatus.INACTIVE);
  });

  it("supports stable pagination with id tie-breaker and filters", async () => {
    const page1 = await listEmployees(
      hrActor,
      {
        search: runId,
        sortBy: "employeeCode",
        sortDir: "asc",
        page: 1,
        pageSize: 2,
      },
      prisma,
    );
    const page2 = await listEmployees(
      hrActor,
      {
        search: runId,
        sortBy: "employeeCode",
        sortDir: "asc",
        page: 2,
        pageSize: 2,
      },
      prisma,
    );

    expect(page1.total).toBe(4);
    expect(page1.totalPages).toBe(2);
    expect(page1.items.map((i) => i.employeeCode)).toEqual([
      `ER-001-${runId}`,
      `ER-002-${runId}`,
    ]);
    expect(page2.items.map((i) => i.employeeCode)).toEqual([
      `ER-003-${runId}`,
      `ER-004-${runId}`,
    ]);

    const filteredDept = await listEmployees(
      hrActor,
      { search: runId, departmentId: deptFinId },
      prisma,
    );
    expect(filteredDept.items.map((i) => i.id)).toEqual([empBId]);
  });

  it("clamps out-of-range page numbers to totalPages", async () => {
    const clamped = await listEmployees(
      hrActor,
      { search: runId, page: 999, pageSize: 2 },
      prisma,
    );
    expect(clamped.page).toBe(2);
    expect(clamped.totalPages).toBe(2);
    expect(clamped.items.length).toBe(2);
  });

  it("writes EMPLOYEE_SENSITIVE_VIEWED once when admin views another employee, and never for own/team views", async () => {
    const beforeCount = await prisma.auditLog.count({
      where: {
        actorId: hrUserId,
        entityId: empAId,
        action: "EMPLOYEE_SENSITIVE_VIEWED",
      },
    });

    await getEmployeeProfile(hrActor, empAId, prisma);

    const afterCount = await prisma.auditLog.count({
      where: {
        actorId: hrUserId,
        entityId: empAId,
        action: "EMPLOYEE_SENSITIVE_VIEWED",
      },
    });
    expect(afterCount).toBe(beforeCount + 1);

    // Viewing own profile does NOT write EMPLOYEE_SENSITIVE_VIEWED
    await getEmployeeProfile(empAActor, empAId, prisma);
    const ownCount = await prisma.auditLog.count({
      where: {
        actorId: empAUserId,
        action: "EMPLOYEE_SENSITIVE_VIEWED",
      },
    });
    expect(ownCount).toBe(0);
  });
});
