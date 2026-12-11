// @vitest-environment node
import { randomUUID } from "node:crypto";
import {
  EmployeeStatus,
  EmploymentType,
  LedgerEntryType,
  LeaveDuration,
  LeaveRequestStatus,
  LeaveType,
  Role,
  ShiftType,
} from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { EmailSender } from "@/lib/email";
import { ConflictError, ForbiddenError } from "@/lib/errors";
import { serializableTransaction } from "@/lib/transaction";
import {
  addDaysToDateString,
  getDhakaDayOfWeek,
  toDhakaDateString,
} from "@/modules/attendance/time";
import { getTestPrisma } from "@/modules/auth/__tests__/test-db";
import {
  createDepartment,
  setDepartmentArchiveStatus,
} from "@/modules/departments/service";
import { hashPassword } from "@/modules/auth/password";
import type { AuthUser } from "@/modules/auth/scope";
import { authenticateUser } from "@/modules/auth/service";
import { createSessionRecord, validateSession } from "@/modules/auth/session";
import {
  confirmEmployee,
  createEmployee,
  deactivateEmployee,
  reactivateEmployee,
  resendEmployeeSetupLink,
  updateEmployee,
} from "@/modules/employees/service";
import {
  availableLeaveDays,
  postRequestBalanceMovement,
} from "@/modules/leave/accounting";
import { applyLeave } from "@/modules/leave/service";

const prisma = getTestPrisma();
const runId = randomUUID().slice(0, 8);

describe("employees write lifecycle integration (Neon test branch)", () => {
  let shiftId: string;
  let deptId: string;
  let desigId: string;

  let hrAdminUserId: string;
  let hrEmpId: string;
  let superAdminActor: AuthUser;
  let hrActor: AuthUser;

  const createdEmployeeIds: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    const passwordHash = await hashPassword("emp-write-test-pass");

    const shift = await prisma.shift.create({
      data: {
        name: `EmpWrite Shift ${runId}`,
        code: `EWS_${runId}`,
        type: ShiftType.REGULAR,
        startTime: "09:00",
        endTime: "17:00",
      },
    });
    shiftId = shift.id;

    const dept = await prisma.department.create({
      data: {
        name: `EmpWrite Dept ${runId}`,
        nameNormalized: `empwrite dept ${runId}`,
        code: `EWD_${runId}`,
      },
    });
    deptId = dept.id;

    const desig = await prisma.designation.create({
      data: {
        title: `EmpWrite Desig ${runId}`,
        titleNormalized: `empwrite desig ${runId}`,
      },
    });
    desigId = desig.id;

    const saUser = await prisma.user.create({
      data: {
        email: `sa.ew.${runId}@test.local`,
        emailNormalized: `sa.ew.${runId}@test.local`,
        passwordHash,
        role: Role.SUPER_ADMIN,
      },
    });
    createdUserIds.push(saUser.id);

    const hrUser = await prisma.user.create({
      data: {
        email: `hr.ew.${runId}@test.local`,
        emailNormalized: `hr.ew.${runId}@test.local`,
        passwordHash,
        role: Role.HR_ADMIN,
      },
    });
    hrAdminUserId = hrUser.id;
    createdUserIds.push(hrUser.id);

    const hrEmp = await prisma.employee.create({
      data: {
        userId: hrUser.id,
        employeeCode: `EW-HR-${runId}`,
        firstName: "HR",
        lastName: "Owner",
        workEmail: `hr.ew.${runId}@test.local`,
        status: EmployeeStatus.ACTIVE,
        employmentType: EmploymentType.PERMANENT,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
        currentJoiningDate: new Date("2025-01-01T00:00:00.000Z"),
        baseSalary: 90000,
      },
    });
    hrEmpId = hrEmp.id;
    createdEmployeeIds.push(hrEmp.id);

    superAdminActor = {
      id: saUser.id,
      email: saUser.email,
      role: Role.SUPER_ADMIN,
      employeeId: null,
      departmentId: null,
      managerId: null,
      headedDepartmentIds: [],
    };

    hrActor = {
      id: hrUser.id,
      email: hrUser.email,
      role: Role.HR_ADMIN,
      employeeId: hrEmpId,
      departmentId: deptId,
      managerId: null,
      headedDepartmentIds: [],
    };
  });

  afterAll(async () => {
    if (deptId) {
      await prisma.department.updateMany({
        where: { id: deptId },
        data: { headEmployeeId: null },
      });
    }
    const allEmps = await prisma.employee.findMany({
      where: {
        OR: [
          { id: { in: createdEmployeeIds } },
          { workEmail: { endsWith: `${runId}@test.local` } },
        ],
      },
      select: { id: true },
    });
    const empIds = allEmps.map((e) => e.id);
    if (empIds.length > 0) {
      const employeeId = { in: empIds };
      await prisma.leaveLedgerEntry.deleteMany({ where: { employeeId } });
      await prisma.leaveRequestSlot.deleteMany({ where: { employeeId } });
      await prisma.leaveRequest.deleteMany({ where: { employeeId } });
      await prisma.leaveBalance.deleteMany({ where: { employeeId } });
      await prisma.employee.updateMany({
        where: { id: { in: empIds } },
        data: { managerId: null },
      });
      await prisma.employmentHistory.deleteMany({
        where: { employeeId: { in: empIds } },
      });
      await prisma.employee.deleteMany({
        where: { id: { in: empIds } },
      });
    }
    const allUsers = await prisma.user.findMany({
      where: {
        OR: [
          { id: { in: createdUserIds } },
          { emailNormalized: { endsWith: `${runId}@test.local` } },
        ],
      },
      select: { id: true },
    });
    const uIds = allUsers.map((u) => u.id);
    if (uIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: {
          OR: [
            { actorId: { in: uIds } },
            { entityId: { in: [...empIds, ...uIds] } },
          ],
        },
      });
      await prisma.user.deleteMany({ where: { id: { in: uIds } } });
    }
    if (deptId) await prisma.department.delete({ where: { id: deptId } });
    if (desigId) await prisma.designation.delete({ where: { id: desigId } });
    if (shiftId) await prisma.shift.delete({ where: { id: shiftId } });
    await prisma.$disconnect();
  });

  it("rolls back entire create transaction on forced mid-create failure and leaves zero rows", async () => {
    const email = `rollback.${runId}@test.local`;
    const sendSpy = vi.fn(async () => {});
    const mockSender: EmailSender = { sendPasswordResetEmail: sendSpy };
    const beforeAuditCount = await prisma.auditLog.count({
      where: { actorId: hrAdminUserId },
    });

    await expect(
      createEmployee(
        hrActor,
        {
          firstName: "Rollback",
          lastName: "Case",
          workEmail: email,
          departmentId: deptId,
          designationId: desigId,
          defaultShiftId: shiftId,
          employmentType: EmploymentType.PROBATION,
          currentJoiningDate: new Date("2026-08-01T00:00:00.000Z"),
          baseSalary: 50000,
          currency: "BDT",
          createLogin: true,
          userRole: Role.EMPLOYEE,
        },
        prisma,
        {
          sender: mockSender,
          beforeCommitHookForTest: async () => {
            throw new Error("Simulated mid-transaction failure");
          },
        },
      ),
    ).rejects.toThrow("Simulated mid-transaction failure");

    expect(
      await prisma.employee.findUnique({ where: { workEmail: email } }),
    ).toBeNull();
    expect(
      await prisma.user.findUnique({ where: { emailNormalized: email } }),
    ).toBeNull();
    expect(
      await prisma.employmentHistory.count({
        where: { employee: { workEmail: email } },
      }),
    ).toBe(0);
    expect(
      await prisma.auditLog.count({ where: { actorId: hrAdminUserId } }),
    ).toBe(beforeAuditCount);
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it(
    "retries employeeCode on P2002 collision and rejects duplicate workEmail cleanly",
    { timeout: 15000 },
    async () => {
      const sendSpy = vi.fn(async () => {});
      const mockSender: EmailSender = { sendPasswordResetEmail: sendSpy };

      const first = await createEmployee(
        hrActor,
        {
          firstName: "First",
          lastName: "Hire",
          workEmail: `First.${runId}@test.local`,
          departmentId: deptId,
          designationId: desigId,
          defaultShiftId: shiftId,
          employmentType: EmploymentType.PROBATION,
          currentJoiningDate: new Date("2026-08-01T00:00:00.000Z"),
          baseSalary: 45000,
          currency: "BDT",
          createLogin: true,
          userRole: Role.EMPLOYEE,
        },
        prisma,
        { sender: mockSender },
      );
      createdEmployeeIds.push(first.id);
      if (first.userId) createdUserIds.push(first.userId);
      expect(first.workEmail).toBe(`first.${runId}@test.local`);
      expect(sendSpy).toHaveBeenCalledTimes(1);

      const second = await createEmployee(
        hrActor,
        {
          firstName: "Second",
          lastName: "Hire",
          workEmail: `second.${runId}@test.local`,
          departmentId: deptId,
          designationId: desigId,
          defaultShiftId: shiftId,
          employmentType: EmploymentType.PROBATION,
          currentJoiningDate: new Date("2026-08-01T00:00:00.000Z"),
          baseSalary: 46000,
          currency: "BDT",
          createLogin: false,
          userRole: Role.EMPLOYEE,
        },
        prisma,
        { codeOverrideForFirstAttempt: first.employeeCode },
      );
      createdEmployeeIds.push(second.id);
      expect(second.employeeCode).not.toBe(first.employeeCode);

      await expect(
        createEmployee(
          hrActor,
          {
            firstName: "Dup",
            lastName: "Email",
            workEmail: `SECOND.${runId}@test.local`,
            departmentId: deptId,
            designationId: desigId,
            defaultShiftId: shiftId,
            employmentType: EmploymentType.PROBATION,
            currentJoiningDate: new Date("2026-08-01T00:00:00.000Z"),
            baseSalary: 46000,
            currency: "BDT",
            createLogin: false,
            userRole: Role.EMPLOYEE,
          },
          prisma,
        ),
      ).rejects.toBeInstanceOf(ConflictError);
    },
  );

  it("prevents reporting cycles (A->B->C->A), promotes manager, and rejects manager without login", async () => {
    const empA = await createEmployee(
      hrActor,
      {
        firstName: "NodeA",
        lastName: "Mgr",
        workEmail: `nodea.${runId}@test.local`,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
        employmentType: EmploymentType.PERMANENT,
        currentJoiningDate: new Date("2025-01-01T00:00:00.000Z"),
        baseSalary: 80000,
        currency: "BDT",
        createLogin: true,
        userRole: Role.EMPLOYEE,
      },
      prisma,
    );
    createdEmployeeIds.push(empA.id);
    if (empA.userId) createdUserIds.push(empA.userId);

    const empB = await createEmployee(
      hrActor,
      {
        firstName: "NodeB",
        lastName: "Lead",
        workEmail: `nodeb.${runId}@test.local`,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
        managerId: empA.id,
        employmentType: EmploymentType.PERMANENT,
        currentJoiningDate: new Date("2025-02-01T00:00:00.000Z"),
        baseSalary: 70000,
        currency: "BDT",
        createLogin: true,
        userRole: Role.EMPLOYEE,
      },
      prisma,
    );
    createdEmployeeIds.push(empB.id);
    if (empB.userId) createdUserIds.push(empB.userId);

    const aUser = await prisma.user.findUnique({ where: { id: empA.userId! } });
    expect(aUser?.role).toBe(Role.MANAGER);

    const empC = await createEmployee(
      hrActor,
      {
        firstName: "NodeC",
        lastName: "Staff",
        workEmail: `nodec.${runId}@test.local`,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
        managerId: empB.id,
        employmentType: EmploymentType.PERMANENT,
        currentJoiningDate: new Date("2025-03-01T00:00:00.000Z"),
        baseSalary: 60000,
        currency: "BDT",
        createLogin: true,
        userRole: Role.EMPLOYEE,
      },
      prisma,
    );
    createdEmployeeIds.push(empC.id);
    if (empC.userId) createdUserIds.push(empC.userId);

    await expect(
      updateEmployee(
        hrActor,
        {
          id: empA.id,
          updatedAt: empA.updatedAt,
          firstName: empA.firstName,
          lastName: empA.lastName,
          workEmail: empA.workEmail,
          departmentId: deptId,
          designationId: desigId,
          defaultShiftId: shiftId,
          managerId: empC.id,
          baseSalary: 80000,
          currency: "BDT",
        },
        prisma,
      ),
    ).rejects.toThrow(/cycle/i);

    const noLoginEmp = await createEmployee(
      hrActor,
      {
        firstName: "NoLogin",
        lastName: "Staff",
        workEmail: `nologin.ew.${runId}@test.local`,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
        employmentType: EmploymentType.PERMANENT,
        currentJoiningDate: new Date("2025-03-01T00:00:00.000Z"),
        baseSalary: 50000,
        currency: "BDT",
        createLogin: false,
        userRole: Role.EMPLOYEE,
      },
      prisma,
    );
    createdEmployeeIds.push(noLoginEmp.id);

    await expect(
      createEmployee(
        hrActor,
        {
          firstName: "Sub",
          lastName: "Fail",
          workEmail: `subfail.${runId}@test.local`,
          departmentId: deptId,
          designationId: desigId,
          defaultShiftId: shiftId,
          managerId: noLoginEmp.id,
          employmentType: EmploymentType.PROBATION,
          currentJoiningDate: new Date("2026-01-01T00:00:00.000Z"),
          baseSalary: 40000,
          currency: "BDT",
          createLogin: false,
          userRole: Role.EMPLOYEE,
        },
        prisma,
      ),
    ).rejects.toThrow(/create a login account/i);
  }, 15000);

  it("keeps active assignments consistent when hire races department archival", async () => {
    const department = await createDepartment(
      hrActor,
      {
        name: `Race department ${runId}`,
        code: `R${runId}`,
      },
      prisma,
    );
    try {
      const outcomes = await Promise.allSettled([
        createEmployee(
          hrActor,
          {
            firstName: "Archive",
            lastName: "Race",
            workEmail: `archiverace.${runId}@test.local`,
            departmentId: department.id,
            designationId: desigId,
            defaultShiftId: shiftId,
            currentJoiningDate: new Date("2026-01-01"),
            baseSalary: 50000,
          },
          prisma,
        ),
        setDepartmentArchiveStatus(
          hrActor,
          { id: department.id, isActive: false },
          prisma,
        ),
      ]);
      expect(
        outcomes.filter((outcome) => outcome.status === "fulfilled"),
      ).toHaveLength(1);
      const saved = await prisma.department.findUniqueOrThrow({
        where: { id: department.id },
        select: { isActive: true, _count: { select: { employees: true } } },
      });
      expect(saved._count.employees).toBe(saved.isActive ? 1 : 0);
    } finally {
      await prisma.leaveLedgerEntry.deleteMany({
        where: { employee: { departmentId: department.id } },
      });
      await prisma.leaveBalance.deleteMany({
        where: { employee: { departmentId: department.id } },
      });
      await prisma.employmentHistory.deleteMany({
        where: { employee: { departmentId: department.id } },
      });
      await prisma.employee.deleteMany({
        where: { departmentId: department.id },
      });
      await prisma.department.delete({ where: { id: department.id } });
    }
  });

  it("rejects stale edits via optimistic concurrency (updatedAt)", async () => {
    const target = await createEmployee(
      hrActor,
      {
        firstName: "Stale",
        lastName: "Check",
        workEmail: `stale.${runId}@test.local`,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
        employmentType: EmploymentType.PROBATION,
        currentJoiningDate: new Date("2026-01-01T00:00:00.000Z"),
        baseSalary: 50000,
        currency: "BDT",
        createLogin: false,
        userRole: Role.EMPLOYEE,
      },
      prisma,
    );
    createdEmployeeIds.push(target.id);

    const updated = await updateEmployee(
      hrActor,
      {
        id: target.id,
        updatedAt: target.updatedAt,
        firstName: "Fresh",
        lastName: "Check",
        workEmail: target.workEmail,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
        baseSalary: 50000,
        currency: "BDT",
      },
      prisma,
    );
    expect(updated.firstName).toBe("Fresh");

    await expect(
      updateEmployee(
        hrActor,
        {
          id: target.id,
          updatedAt: target.updatedAt,
          firstName: "StaleWrite",
          lastName: "Check",
          workEmail: target.workEmail,
          departmentId: deptId,
          designationId: desigId,
          defaultShiftId: shiftId,
          baseSalary: 50000,
          currency: "BDT",
        },
        prisma,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  }, 15000);

  it("syncs workEmail to User, masks PII as {changed:true} in EMPLOYEE_UPDATED, and logs exact EMPLOYEE_SALARY_UPDATED", async () => {
    const target = await createEmployee(
      hrActor,
      {
        firstName: "Audit",
        lastName: "Target",
        workEmail: `audit.${runId}@test.local`,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
        employmentType: EmploymentType.PROBATION,
        currentJoiningDate: new Date("2026-01-01T00:00:00.000Z"),
        baseSalary: 50000,
        currency: "BDT",
        nid: "1112223334",
        createLogin: true,
        userRole: Role.EMPLOYEE,
      },
      prisma,
    );
    createdEmployeeIds.push(target.id);
    if (target.userId) createdUserIds.push(target.userId);

    const oldSession = await createSessionRecord(target.userId!, {}, prisma);
    await updateEmployee(
      hrActor,
      {
        id: target.id,
        updatedAt: target.updatedAt,
        firstName: "Audit",
        lastName: "Target",
        workEmail: `audit.new.${runId}@test.local`,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
        baseSalary: 60000,
        currency: "BDT",
        nid: "9998887776",
        personalPhone: "+8801799999999",
      },
      prisma,
    );

    const syncedUser = await prisma.user.findUnique({
      where: { id: target.userId! },
    });
    expect(syncedUser?.emailNormalized).toBe(`audit.new.${runId}@test.local`);
    expect(syncedUser?.passwordResetTokenHash).toBeNull();
    expect(syncedUser?.passwordResetExpiresAt).toBeNull();
    await expect(
      validateSession(oldSession.rawToken, prisma),
    ).resolves.toBeNull();

    const empUpdatedLog = await prisma.auditLog.findFirst({
      where: { entityId: target.id, action: "EMPLOYEE_UPDATED" },
      orderBy: { createdAt: "desc" },
    });
    const empLogStr = JSON.stringify(empUpdatedLog?.afterJson ?? {});
    expect(empLogStr).toContain('"changed":true');
    expect(empLogStr).not.toContain("9998887776");
    expect(empLogStr).not.toContain("+8801799999999");

    const salaryLog = await prisma.auditLog.findFirst({
      where: { entityId: target.id, action: "EMPLOYEE_SALARY_UPDATED" },
      orderBy: { createdAt: "desc" },
    });
    expect(salaryLog?.beforeJson).toEqual({
      baseSalary: "50000.00",
      currency: "BDT",
    });
    expect(salaryLog?.afterJson).toEqual({
      baseSalary: "60000.00",
      currency: "BDT",
    });
  });

  it("blocks self-salary/role edits and blocks HR_ADMIN from editing HR_ADMIN/SUPER_ADMIN salary/role", async () => {
    const hrRecord = await prisma.employee.findUniqueOrThrow({
      where: { id: hrEmpId },
    });
    await expect(
      updateEmployee(
        hrActor,
        {
          id: hrEmpId,
          updatedAt: hrRecord.updatedAt,
          firstName: hrRecord.firstName,
          lastName: hrRecord.lastName,
          workEmail: hrRecord.workEmail,
          departmentId: hrRecord.departmentId,
          designationId: hrRecord.designationId,
          defaultShiftId: hrRecord.defaultShiftId,
          baseSalary: 999999,
          currency: "BDT",
        },
        prisma,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const otherHr = await createEmployee(
      superAdminActor,
      {
        firstName: "Other",
        lastName: "HR",
        workEmail: `otherhr.${runId}@test.local`,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
        employmentType: EmploymentType.PERMANENT,
        currentJoiningDate: new Date("2025-01-01T00:00:00.000Z"),
        baseSalary: 95000,
        currency: "BDT",
        createLogin: true,
        userRole: Role.HR_ADMIN,
      },
      prisma,
    );
    createdEmployeeIds.push(otherHr.id);
    if (otherHr.userId) createdUserIds.push(otherHr.userId);

    await expect(
      updateEmployee(
        hrActor,
        {
          id: otherHr.id,
          updatedAt: otherHr.updatedAt,
          firstName: otherHr.firstName,
          lastName: otherHr.lastName,
          workEmail: otherHr.workEmail,
          departmentId: deptId,
          designationId: desigId,
          defaultShiftId: shiftId,
          baseSalary: 120000,
          currency: "BDT",
        },
        prisma,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await expect(
      updateEmployee(
        hrActor,
        {
          ...otherHr,
          workEmail: `changed.hr.${runId}@test.local`,
          baseSalary: Number(otherHr.baseSalary),
        },
        prisma,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const unchangedUser = await prisma.user.findUniqueOrThrow({
      where: { id: otherHr.userId! },
    });
    expect(unchangedUser.email).toBe(otherHr.workEmail);
  });

  it("confirms probation employee, updates EmploymentHistory, and logs EMPLOYEE_CONFIRMED", async () => {
    const emp = await createEmployee(
      hrActor,
      {
        firstName: "Probation",
        lastName: "Staff",
        workEmail: `confirm.${runId}@test.local`,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
        employmentType: EmploymentType.PROBATION,
        currentJoiningDate: new Date("2026-01-01T00:00:00.000Z"),
        baseSalary: 50000,
        currency: "BDT",
        createLogin: false,
        userRole: Role.EMPLOYEE,
      },
      prisma,
    );
    createdEmployeeIds.push(emp.id);

    const confirmed = await confirmEmployee(
      hrActor,
      {
        employeeId: emp.id,
        confirmationDate: new Date("2026-07-01T00:00:00.000Z"),
      },
      prisma,
    );
    expect(confirmed.employmentType).toBe(EmploymentType.PERMANENT);

    const history = await prisma.employmentHistory.findFirst({
      where: { employeeId: emp.id },
    });
    expect(history?.confirmationDate?.toISOString().slice(0, 10)).toBe(
      "2026-07-01",
    );

    const confirmAudit = await prisma.auditLog.findFirst({
      where: { entityId: emp.id, action: "EMPLOYEE_CONFIRMED" },
    });
    expect(confirmAudit).not.toBeNull();
  });

  it("blocks deactivation for department heads and managers with active subordinates", async () => {
    const boss = await createEmployee(
      hrActor,
      {
        firstName: "Block",
        lastName: "Boss",
        workEmail: `blockboss.${runId}@test.local`,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
        employmentType: EmploymentType.PERMANENT,
        currentJoiningDate: new Date("2026-01-01T00:00:00.000Z"),
        baseSalary: 85000,
        currency: "BDT",
        createLogin: true,
        userRole: Role.MANAGER,
      },
      prisma,
    );
    createdEmployeeIds.push(boss.id);
    if (boss.userId) createdUserIds.push(boss.userId);

    const sub = await createEmployee(
      hrActor,
      {
        firstName: "Block",
        lastName: "Sub",
        workEmail: `blocksub.${runId}@test.local`,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
        managerId: boss.id,
        employmentType: EmploymentType.PROBATION,
        currentJoiningDate: new Date("2026-02-01T00:00:00.000Z"),
        baseSalary: 45000,
        currency: "BDT",
        createLogin: false,
        userRole: Role.EMPLOYEE,
      },
      prisma,
    );
    createdEmployeeIds.push(sub.id);

    await expect(
      deactivateEmployee(
        hrActor,
        {
          employeeId: boss.id,
          exitDate: new Date("2026-09-01T00:00:00.000Z"),
          exitReason: "Resigned",
        },
        prisma,
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    await updateEmployee(
      hrActor,
      {
        id: sub.id,
        updatedAt: sub.updatedAt,
        firstName: sub.firstName,
        lastName: sub.lastName,
        workEmail: sub.workEmail,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
        managerId: null,
        baseSalary: 45000,
        currency: "BDT",
      },
      prisma,
    );

    await prisma.department.update({
      where: { id: deptId },
      data: { headEmployeeId: boss.id },
    });
    await expect(
      deactivateEmployee(
        hrActor,
        {
          employeeId: boss.id,
          exitDate: new Date("2026-09-01T00:00:00.000Z"),
          exitReason: "Resigned",
        },
        prisma,
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    await prisma.department.update({
      where: { id: deptId },
      data: { headEmployeeId: null },
    });
  }, 15000);

  it("grants pro-rata leave, settles requests and balances at exit, and starts the rehire with fresh entitlement", async () => {
    const year = Number(toDhakaDateString(new Date()).slice(0, 4));
    const date = (monthDay: string) => new Date(`${year}-${monthDay}`);
    const job = {
      departmentId: deptId,
      designationId: desigId,
      defaultShiftId: shiftId,
    };
    const employee = await createEmployee(
      hrActor,
      {
        ...job,
        firstName: "Leave",
        lastName: "Lifecycle",
        workEmail: `leave.lifecycle.${runId}@test.local`,
        baseSalary: 50000,
        currentJoiningDate: date("07-16"),
        createLogin: true,
      },
      prisma,
      { sender: { sendPasswordResetEmail: vi.fn() } },
    );
    const actor: AuthUser = {
      id: employee.userId!,
      email: employee.workEmail,
      employeeId: employee.id,
      role: Role.EMPLOYEE,
      departmentId: deptId,
      managerId: null,
      headedDepartmentIds: [],
    };
    const balances = async () =>
      new Map(
        (
          await prisma.leaveBalance.findMany({
            where: { employeeId: employee.id, leaveYear: year },
          })
        ).map((row) => [row.leaveType, availableLeaveDays(row).toNumber()]),
      );
    expect(await balances()).toEqual(
      new Map([
        [LeaveType.SICK, 4.5],
        [LeaveType.CASUAL, 3],
        [LeaveType.EARNED, 0],
      ]),
    );

    async function requestOn(monthDay: string) {
      let day = `${year}-${monthDay}`;
      while ([5, 6].includes(getDhakaDayOfWeek(day)))
        day = addDaysToDateString(day, 1);
      return applyLeave(
        actor,
        {
          startDate: day,
          endDate: day,
          leaveType: LeaveType.SICK,
          duration: LeaveDuration.FULL_DAY,
          reason: "Test leave",
        },
        prisma,
        date("08-01"),
      );
    }
    const pending = await requestOn("08-10");
    const approved = await requestOn("09-10");
    await serializableTransaction(prisma, async (tx) => {
      await tx.leaveRequest.update({
        where: { id: approved.id },
        data: { status: LeaveRequestStatus.APPROVED },
      });
      await postRequestBalanceMovement(
        tx,
        approved.id,
        LedgerEntryType.LEAVE_DEDUCTION,
        hrActor.id,
      );
    });
    await deactivateEmployee(
      hrActor,
      {
        employeeId: employee.id,
        exitDate: date("08-25"),
        exitReason: "Resigned",
      },
      prisma,
    );
    expect(await balances()).toEqual(
      new Map([
        [LeaveType.SICK, 0],
        [LeaveType.CASUAL, 0],
        [LeaveType.EARNED, 0],
      ]),
    );
    await expect(
      prisma.leaveRequest.findUnique({ where: { id: pending.id } }),
    ).resolves.toMatchObject({ status: LeaveRequestStatus.CANCELLED });
    await expect(
      prisma.leaveRequest.findUnique({ where: { id: approved.id } }),
    ).resolves.toMatchObject({
      status: LeaveRequestStatus.APPROVED,
      recalculationRequired: true,
    });
    expect(
      await prisma.leaveRequestSlot.count({
        where: { requestId: pending.id, releasedAt: null },
      }),
    ).toBe(0);

    await reactivateEmployee(
      hrActor,
      { ...job, employeeId: employee.id, joiningDate: date("10-16") },
      prisma,
      {
        sender: { sendPasswordResetEmail: vi.fn() },
      },
    );
    expect(await balances()).toEqual(
      new Map([
        [LeaveType.SICK, 2],
        [LeaveType.CASUAL, 1.5],
        [LeaveType.EARNED, 0],
      ]),
    );
  }, 40000);

  it("deactivates employee (revoking sessions & clearing reset tokens), rehires with fresh hash, and resends setup link", async () => {
    const emp = await createEmployee(
      hrActor,
      {
        firstName: "Rehire",
        lastName: "Staff",
        workEmail: `rehire.${runId}@test.local`,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
        employmentType: EmploymentType.PERMANENT,
        currentJoiningDate: new Date("2026-01-01T00:00:00.000Z"),
        baseSalary: 75000,
        currency: "BDT",
        createLogin: true,
        userRole: Role.EMPLOYEE,
      },
      prisma,
    );
    createdEmployeeIds.push(emp.id);
    if (emp.userId) createdUserIds.push(emp.userId);

    const oldPassword = "old-rehire-password-123";
    await prisma.user.update({
      where: { id: emp.userId! },
      data: { passwordHash: await hashPassword(oldPassword) },
    });
    const activeSession = await createSessionRecord(emp.userId!, {}, prisma);

    const deactivated = await deactivateEmployee(
      hrActor,
      {
        employeeId: emp.id,
        exitDate: new Date("2026-09-01T00:00:00.000Z"),
        exitReason: "Resigned",
      },
      prisma,
    );
    expect(deactivated.status).toBe(EmployeeStatus.INACTIVE);
    await expect(
      validateSession(activeSession.rawToken, prisma),
    ).resolves.toBeNull();

    const userAfterDeactivate = await prisma.user.findUnique({
      where: { id: emp.userId! },
    });
    expect(userAfterDeactivate?.isActive).toBe(false);
    expect(userAfterDeactivate?.passwordResetTokenHash).toBeNull();
    expect(userAfterDeactivate?.passwordResetExpiresAt).toBeNull();

    const rehireSendSpy = vi.fn(async () => {});
    await expect(
      reactivateEmployee(
        hrActor,
        {
          employeeId: emp.id,
          joiningDate: new Date("2026-09-01T00:00:00.000Z"),
          departmentId: deptId,
          designationId: desigId,
          defaultShiftId: shiftId,
        },
        prisma,
        { sender: { sendPasswordResetEmail: rehireSendSpy } },
      ),
    ).rejects.toThrow(
      "Rehire date must be after the previous employment tenure.",
    );

    const reactivated = await reactivateEmployee(
      hrActor,
      {
        employeeId: emp.id,
        joiningDate: new Date("2026-11-01T00:00:00.000Z"),
        employmentType: EmploymentType.PERMANENT,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: shiftId,
      },
      prisma,
      { sender: { sendPasswordResetEmail: rehireSendSpy } },
    );
    expect(reactivated.status).toBe(EmployeeStatus.ACTIVE);
    expect(rehireSendSpy).toHaveBeenCalledTimes(1);

    const histories = await prisma.employmentHistory.findMany({
      where: { employeeId: emp.id },
    });
    expect(histories.length).toBe(2);

    const oldAuth = await authenticateUser(
      { email: emp.workEmail, password: oldPassword },
      prisma,
    );
    expect(oldAuth).toEqual({
      ok: false,
      error: "Invalid email or password",
    });

    const resendSpy = vi.fn(async () => {});
    await resendEmployeeSetupLink(hrActor, emp.id, prisma, {
      sender: { sendPasswordResetEmail: resendSpy },
    });
    expect(resendSpy).toHaveBeenCalledTimes(1);

    const resetAudit = await prisma.auditLog.findFirst({
      where: {
        actorId: hrAdminUserId,
        entityId: emp.userId!,
        action: "AUTH_PASSWORD_RESET_REQUESTED",
      },
    });
    expect(resetAudit).not.toBeNull();
  }, 15000);
});
