// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  AttendanceStatus,
  EmploymentType,
  LedgerEntryType,
  LeaveDuration,
  LeaveRequestStatus,
  LeaveType,
  Prisma,
  Role,
} from "@prisma/client";
import { afterAll, assert, beforeAll, describe, expect, it } from "vitest";
import { ForbiddenError } from "@/lib/errors";
import { serializableTransaction } from "@/lib/transaction";
import {
  checkIn,
  checkOut,
  createPublicHoliday,
  finalizeAttendanceDay,
  togglePublicHolidayArchive,
  updatePublicHoliday,
} from "@/modules/attendance/service";
import { getDhakaDayOfWeek } from "@/modules/attendance/time";
import { getTestPrisma } from "@/modules/auth/__tests__/test-db";
import {
  deactivateEmployee,
  updateEmployee,
} from "@/modules/employees/service";
import {
  postRequestBalanceMovement,
  recordOpeningBalance,
} from "@/modules/leave/accounting";
import { cancelLeaveRequest } from "@/modules/leave/cancellation";
import { correctLeaveRequest } from "@/modules/leave/corrections";
import { reconcileLeaveBalances } from "@/modules/leave/reconciliation";
import {
  previewLeaveRollover,
  runLeaveRollover,
} from "@/modules/leave/rollover";
import {
  applyLeave,
  getMyLeaveBalances,
  getMyLeaveRequests,
} from "@/modules/leave/service";
import {
  assignLeaveReviewer,
  getLeaveMaintenanceQueue,
  getLeaveReviewQueue,
  reviewLeaveRequest,
} from "@/modules/leave/review";

const db = getTestPrisma();
const tag = randomUUID().slice(0, 8);
const now = new Date("2098-12-22T04:00:00Z");
const years = [2098, 2099];
const userIds: string[] = [];
const employeeIds: string[] = [];
const policyIds: string[] = [];
const holidayIds: string[] = [];
const extraShiftIds: string[] = [];
let deptId: string;
let designationId: string;
let shiftId: string;
const crossYear = {
  startDate: "2098-12-31",
  endDate: "2099-01-04",
  duration: LeaveDuration.FULL_DAY,
  leaveType: LeaveType.CASUAL,
  reason: "Personal appointment",
};

async function createApplicant(
  label: string,
  fundedYears = years,
  role: Role = Role.EMPLOYEE,
) {
  const email = `leave.${label}.${tag}@test.local`;
  const user = await db.user.create({
    data: { email, emailNormalized: email, passwordHash: "unused", role },
  });
  userIds.push(user.id);
  const joiningDate = new Date("2098-01-01");
  const employee = await db.employee.create({
    data: {
      userId: user.id,
      employeeCode: `LV-${tag}-${label}`,
      firstName: "Leave",
      lastName: label,
      workEmail: email,
      departmentId: deptId,
      designationId,
      defaultShiftId: shiftId,
      currentJoiningDate: joiningDate,
      baseSalary: 0,
      employmentHistory: {
        create: {
          joiningDate,
          employmentTypeAtStart: "PROBATION",
          departmentSnapshot: tag,
          designationSnapshot: tag,
        },
      },
    },
  });
  employeeIds.push(employee.id);
  await db.$transaction(async (tx) => {
    for (const leaveYear of fundedYears) {
      for (const leaveType of [LeaveType.CASUAL, LeaveType.SICK]) {
        const balance = await tx.leaveBalance.create({
          data: { employeeId: employee.id, leaveYear, leaveType, entitled: 8 },
        });
        await recordOpeningBalance(tx, balance);
      }
    }
  });
  return {
    id: user.id,
    email,
    employeeId: employee.id,
    role,
    departmentId: deptId,
    managerId: null,
    headedDepartmentIds: [],
  };
}

async function casualBalances(employeeId: string) {
  const rows = await db.leaveBalance.findMany({
    where: { employeeId, leaveType: LeaveType.CASUAL },
    orderBy: { leaveYear: "asc" },
  });
  return rows.map((row) => [
    row.leaveYear,
    Number(row.pending),
    Number(row.used),
  ]);
}

describe("Leave slot and balance foundation", () => {
  beforeAll(async () => {
    const dept = await db.department.create({
      data: {
        name: `LV ${tag}`,
        nameNormalized: `lv ${tag}`,
        code: `LV${tag}`,
      },
    });
    deptId = dept.id;
    const designation = await db.designation.create({
      data: { title: `LV ${tag}`, titleNormalized: `lv ${tag}` },
    });
    designationId = designation.id;
    const shift = await db.shift.create({
      data: {
        name: `Leave ${tag}`,
        code: `LV${tag}`,
        startTime: "09:00",
        endTime: "17:00",
        defaultOffDays: [],
      },
    });
    shiftId = shift.id;
    for (const leaveYear of years) {
      const policy = await db.leavePolicyConfig.findUnique({
        where: { leaveYear },
      });
      if (!policy) {
        policyIds.push(
          (await db.leavePolicyConfig.create({ data: { leaveYear } })).id,
        );
      }
    }
  });

  afterAll(async () => {
    const employeeId = { in: employeeIds };
    await db.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
    await db.leaveLedgerEntry.deleteMany({ where: { employeeId } });
    await db.leaveRequestSlot.deleteMany({ where: { employeeId } });
    await db.leaveRequest.deleteMany({ where: { employeeId } });
    await db.leaveBalance.deleteMany({ where: { employeeId } });
    await db.attendanceRecord.deleteMany({ where: { employeeId } });
    await db.employmentHistory.deleteMany({ where: { employeeId } });
    await db.employee.updateMany({
      where: { id: employeeId },
      data: { managerId: null },
    });
    await db.employee.deleteMany({ where: { id: employeeId } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.leavePolicyConfig.deleteMany({ where: { id: { in: policyIds } } });
    await db.publicHoliday.deleteMany({ where: { id: { in: holidayIds } } });
    await db.shift.deleteMany({ where: { id: { in: extraShiftIds } } });
    if (deptId) await db.department.delete({ where: { id: deptId } });
    if (designationId)
      await db.designation.delete({ where: { id: designationId } });
    if (shiftId) await db.shift.delete({ where: { id: shiftId } });
    await db.$disconnect();
  });

  it.each([
    "submit",
    "HR review",
    "manager review",
    "assignment",
    "withdrawal",
    "correction",
    "rollover",
  ] as const)(
    "denies an unauthorized %s without changing stored leave rows",
    async (operation) => {
      const employee = await createApplicant(
        `permission-${operation.replaceAll(" ", "-")}`,
      );
      const outsider = await createApplicant(
        `outsider-${operation.replaceAll(" ", "-")}`,
        [],
      );
      const { id } = await applyLeave(employee, crossYear, db, now);
      const version = (
        await db.leaveRequest.findUniqueOrThrow({ where: { id } })
      ).updatedAt.toISOString();
      const snapshot = () =>
        db.leaveRequest.findUnique({
          where: { id },
          include: {
            slots: true,
            employee: {
              select: {
                leaveBalances: true,
                leaveLedger: true,
                attendanceRecords: true,
              },
            },
          },
        });
      const before = await snapshot();
      const auditCount = await db.auditLog.count({
        where: { actorId: outsider.id },
      });
      const write = {
        submit: () =>
          applyLeave({ ...outsider, employeeId: null }, crossYear, db, now),
        "HR review": () =>
          reviewLeaveRequest(
            outsider,
            { requestId: id, stage: "hr", decision: "approve" },
            db,
            now,
          ),
        "manager review": () =>
          reviewLeaveRequest(
            outsider,
            { requestId: id, stage: "manager", decision: "approve" },
            db,
            now,
          ),
        assignment: () =>
          assignLeaveReviewer(
            outsider,
            { requestId: id, reviewerId: outsider.employeeId },
            db,
          ),
        withdrawal: () =>
          cancelLeaveRequest(outsider, { requestId: id }, db, now),
        correction: () =>
          correctLeaveRequest(
            outsider,
            {
              requestId: id,
              version,
              decision: "cancel",
              reason: "Unauthorized",
            },
            db,
            now,
          ),
        rollover: () => runLeaveRollover(outsider, 2097, "unused", db, now),
      }[operation];
      await expect(
        Promise.resolve().then(async () => {
          await write();
        }),
      ).rejects.toBeInstanceOf(ForbiddenError);
      expect(await snapshot()).toEqual(before);
      expect(await db.auditLog.count({ where: { actorId: outsider.id } })).toBe(
        auditCount,
      );
      expect(
        await db.leaveRequest.count({
          where: { employeeId: outsider.employeeId },
        }),
      ).toBe(0);
    },
    45000,
  );

  it.each(["other HR admin", "Super Admin"] as const)(
    "allows %s to perform HR review on an HR Admin's request",
    async (role) => {
      const applicant = await createApplicant(
        `hr-applicant-${role.replaceAll(" ", "-")}`,
        years,
        Role.HR_ADMIN,
      );
      const reviewer = await createApplicant(
        `hr-reviewer-${role.replaceAll(" ", "-")}`,
        [],
        role === "Super Admin" ? Role.SUPER_ADMIN : Role.HR_ADMIN,
      );
      const { id } = await applyLeave(applicant, crossYear, db, now);
      await reviewLeaveRequest(
        reviewer,
        { requestId: id, stage: "hr", decision: "approve" },
        db,
        now,
      );
      await expect(
        db.leaveRequest.findUnique({ where: { id } }),
      ).resolves.toMatchObject({
        status: LeaveRequestStatus.PENDING_MANAGER,
        hrReviewerId: reviewer.id,
      });
      await expect(
        db.auditLog.findFirst({
          where: {
            entityId: id,
            actorId: reviewer.id,
            action: "LEAVE_HR_APPROVED",
          },
        }),
      ).resolves.not.toBeNull();
    },
    45000,
  );

  it("blocks an HR Admin from approving their own leave", async () => {
    const applicant = await createApplicant("hr-self", years, Role.HR_ADMIN);
    const { id } = await applyLeave(applicant, crossYear, db, now);
    await expect(
      reviewLeaveRequest(
        applicant,
        { requestId: id, stage: "hr", decision: "approve" },
        db,
        now,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      await db.auditLog.count({
        where: { entityId: id, action: "LEAVE_HR_APPROVED" },
      }),
    ).toBe(0);
  }, 45000);

  it("keeps an unstaffed HR request pending and allows the requester to withdraw it", async () => {
    const applicant = await createApplicant(
      "hr-unstaffed",
      years,
      Role.HR_ADMIN,
    );
    const manager = await createApplicant("cannot-stage-one", [], Role.MANAGER);
    const { id } = await applyLeave(applicant, crossYear, db, now);
    await expect(
      reviewLeaveRequest(
        manager,
        { requestId: id, stage: "hr", decision: "approve" },
        db,
        now,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const queue = await getLeaveReviewQueue(applicant, "hr", db);
    expect(queue.requests.some((request) => request.id === id)).toBe(false);
    expect(queue.assignments.some((request) => request.id === id)).toBe(false);
    await expect(
      db.leaveRequest.findUnique({ where: { id } }),
    ).resolves.toMatchObject({ status: LeaveRequestStatus.PENDING_HR });
    await expect(
      cancelLeaveRequest(applicant, { requestId: id }, db, now),
    ).resolves.toMatchObject({ status: LeaveRequestStatus.CANCELLED });
  }, 45000);

  it("reports injected available balance drift from the opening baseline without repairing it", async () => {
    const employee = await createApplicant("drift");
    const hr = await createApplicant("drift-hr", [], Role.HR_ADMIN);
    const where = {
      employeeId_leaveYear_leaveType: {
        employeeId: employee.employeeId,
        leaveYear: 2098,
        leaveType: LeaveType.CASUAL,
      },
    };
    await db.leaveBalance.update({ where, data: { entitled: 9 } });
    const report = await reconcileLeaveBalances(hr, 2098, db);
    expect(Object.keys(report).sort()).toEqual([
      "balancesChecked",
      "discrepancies",
      "leaveYear",
      "missingBalances",
    ]);
    expect(report).toMatchObject({
      discrepancies: expect.arrayContaining([
        {
          employeeId: employee.employeeId,
          leaveType: LeaveType.CASUAL,
          actual: "9",
          expected: "8",
        },
      ]),
    });
    await expect(
      Promise.resolve().then(() => reconcileLeaveBalances(employee, 2098, db)),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      (await db.leaveBalance.findUniqueOrThrow({ where })).entitled.toString(),
    ).toBe("9");
  }, 45000);

  it("rejects a negative balance column and keeps the row unchanged", async () => {
    const applicant = await createApplicant("negative");
    const where = {
      employeeId_leaveYear_leaveType: {
        employeeId: applicant.employeeId,
        leaveYear: 2098,
        leaveType: LeaveType.CASUAL,
      },
    };
    await expect(
      db.leaveBalance.update({ where, data: { used: -0.5 } }),
    ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect(
      (await db.leaveBalance.findUniqueOrThrow({ where })).used.toString(),
    ).toBe("0");
  }, 45000);

  it("requires a current rollover preview and transfers capped Earned Leave only once", async () => {
    const year = 1997;
    const cutover = new Date("1997-12-31T18:00:00Z");
    const employee = await createApplicant("rollover", []);
    const hr = await createApplicant("rollover-hr", [], Role.HR_ADMIN);
    const joiningDate = new Date("1997-12-01");
    await db.employee.update({
      where: { id: employee.employeeId },
      data: {
        employmentType: EmploymentType.PERMANENT,
        currentJoiningDate: joiningDate,
      },
    });
    await db.employmentHistory.updateMany({
      where: { employeeId: employee.employeeId },
      data: { joiningDate, employmentTypeAtStart: EmploymentType.PERMANENT },
    });
    await db.leaveBalance.create({
      data: {
        employeeId: employee.employeeId,
        leaveYear: year,
        leaveType: LeaveType.EARNED,
        carriedForward: 45,
      },
    });
    const beforeCutover = await previewLeaveRollover(
      hr,
      year,
      db,
      new Date(cutover.getTime() - 1),
    );
    expect(beforeCutover.blockers).toContain(
      "Rollover opens on 1 January 1998 in Dhaka.",
    );
    const preview = await previewLeaveRollover(hr, year, db, cutover);
    expect(preview.blockers).toEqual([]);
    expect(Object.keys(preview).sort()).toEqual([
      "blockers",
      "completedAt",
      "nextYear",
      "rows",
      "totals",
      "version",
      "year",
    ]);
    expect(Object.keys(preview.rows[0] ?? {}).sort()).toEqual([
      "accrual",
      "carry",
      "close",
      "employeeCode",
      "employeeName",
      "expire",
      "grant",
      "leaveType",
      "pending",
    ]);
    expect(preview.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          leaveType: LeaveType.EARNED,
          accrual: "1",
          close: "46",
          carry: "40",
          expire: "6",
        }),
      ]),
    );
    expect(
      await db.leaveLedgerEntry.count({
        where: { employeeId: employee.employeeId },
      }),
    ).toBe(0);
    await expect(
      runLeaveRollover(hr, year, beforeCutover.version, db, cutover),
    ).rejects.toThrow("Refresh the preview");
    await runLeaveRollover(hr, year, preview.version, db, cutover);
    const policy = await db.leavePolicyConfig.findUniqueOrThrow({
      where: { leaveYear: 1998 },
    });
    policyIds.push(policy.id);
    await runLeaveRollover(hr, year, preview.version, db, cutover);
    const rows = await db.leaveBalance.findMany({
      where: { employeeId: employee.employeeId, leaveType: LeaveType.EARNED },
      orderBy: { leaveYear: "asc" },
    });
    expect(
      rows.map((row) => [
        row.expired.toString(),
        row.carriedForward.toString(),
      ]),
    ).toEqual([
      ["46", "45"],
      ["0", "40"],
    ]);
    expect(
      await db.leaveLedgerEntry.count({
        where: {
          employeeId: employee.employeeId,
          entryType: LedgerEntryType.YEAR_END_CARRY_FORWARD,
        },
      }),
    ).toBe(1);
  }, 45000);

  it("prevents concurrent submissions for different dates from overspending", async () => {
    const employee = await createApplicant("overspend");
    await db.leaveBalance.update({
      where: {
        employeeId_leaveYear_leaveType: {
          employeeId: employee.employeeId,
          leaveYear: 2098,
          leaveType: LeaveType.CASUAL,
        },
      },
      data: { entitled: 1 },
    });
    const attempts = await Promise.allSettled(
      ["2098-12-23", "2098-12-24"].map((date) =>
        applyLeave(
          employee,
          { ...crossYear, startDate: date, endDate: date },
          db,
          now,
        ),
      ),
    );
    expect(
      attempts.filter(({ status }) => status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      await db.leaveRequest.count({
        where: { employeeId: employee.employeeId },
      }),
    ).toBe(1);
    expect(await casualBalances(employee.employeeId)).toContainEqual([
      2098, 1, 0,
    ]);
  }, 45000);

  it("rolls back the entire rollover if its ledger write fails", async () => {
    const year = 1991;
    const cutover = new Date("1991-12-31T18:00:00Z");
    const employee = await createApplicant("rollover-atomic", [year]);
    const hr = await createApplicant("rollover-atomic-hr", [], Role.HR_ADMIN);
    const preview = await previewLeaveRollover(hr, year, db, cutover);
    expect(preview.blockers).toEqual([]);
    const failingClient = {
      $transaction: (
        work: (tx: Prisma.TransactionClient) => Promise<unknown>,
        options: { timeout?: number },
      ) =>
        db.$transaction(
          (tx) =>
            work(
              new Proxy(tx, {
                get(target, key, receiver) {
                  if (key === "leaveLedgerEntry") {
                    return new Proxy(target.leaveLedgerEntry, {
                      get(ledger, method, delegate) {
                        if (method === "createMany")
                          return () => {
                            throw new Error("Injected rollover ledger failure");
                          };
                        return Reflect.get(ledger, method, delegate);
                      },
                    });
                  }
                  return Reflect.get(target, key, receiver);
                },
              }),
            ),
          options,
        ),
    } as unknown as typeof db;
    await expect(
      runLeaveRollover(hr, year, preview.version, failingClient, cutover),
    ).rejects.toThrow("Injected rollover ledger failure");
    const after = await previewLeaveRollover(hr, year, db, cutover);
    expect(after.version).toBe(preview.version);
    expect(after.completedAt).toBeNull();
    expect(
      await db.leaveLedgerEntry.count({
        where: {
          employeeId: employee.employeeId,
          entryType: LedgerEntryType.YEAR_END_RESET,
        },
      }),
    ).toBe(0);
  }, 45000);

  it("rejects a date outside the configured backdating window", async () => {
    const employee = await createApplicant("backdating");
    await expect(
      applyLeave(
        employee,
        { ...crossYear, startDate: "2098-10-22", endDate: "2098-10-22" },
        db,
        now,
      ),
    ).rejects.toThrow("backdating window");
    expect(
      await db.leaveRequest.count({
        where: { employeeId: employee.employeeId },
      }),
    ).toBe(0);
  });

  it("rejects submission outside the current employment tenure", async () => {
    const employee = await createApplicant("outside-tenure");
    await expect(
      applyLeave(
        employee,
        { ...crossYear, startDate: "2097-12-31", endDate: "2097-12-31" },
        db,
        now,
      ),
    ).rejects.toThrow("current tenure");
    expect(
      await db.leaveRequest.count({
        where: { employeeId: employee.employeeId },
      }),
    ).toBe(0);
  });

  it("blocks rollover while an earlier year has unsettled balances", async () => {
    const employee = await createApplicant("rollover-older", [1988]);
    const hr = await createApplicant("rollover-older-hr", [], Role.HR_ADMIN);
    const preview = await previewLeaveRollover(
      hr,
      1989,
      db,
      new Date("1990-01-01"),
    );
    expect(preview.blockers).toContain("Close leave year 1988 first.");
    await expect(
      runLeaveRollover(hr, 1989, preview.version, db, new Date("1990-01-01")),
    ).rejects.toThrow("Close leave year 1988 first");
    expect(
      await db.leaveLedgerEntry.count({
        where: {
          employeeId: employee.employeeId,
          entryType: LedgerEntryType.YEAR_END_RESET,
        },
      }),
    ).toBe(0);
  }, 45000);

  it("limits My Leave to the requester and returns only request summary fields", async () => {
    const employee = await createApplicant("own-summary");
    const other = await createApplicant("other-summary");
    const own = await applyLeave(employee, crossYear, db, now);
    await applyLeave(
      other,
      { ...crossYear, reason: "Other employee private reason" },
      db,
      now,
    );
    const { rows } = await getMyLeaveRequests(employee, 1, db);
    expect(rows.map(({ id }) => id)).toEqual([own.id]);
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual([
      "cancellationReason",
      "durationType",
      "endDate",
      "hrComment",
      "id",
      "leaveType",
      "managerComment",
      "startDate",
      "status",
      "totalDays",
      "updatedAt",
    ]);
    const balances = await getMyLeaveBalances(employee, db, now);
    expect(Object.keys(balances[0] ?? {}).sort()).toEqual([
      "available",
      "leaveType",
      "leaveYear",
      "pending",
    ]);
  }, 45000);

  it("scopes approval reads and returns no sensitive employee fields", async () => {
    const employee = await createApplicant("review-summary");
    const manager = await createApplicant(
      "review-summary-mgr",
      [],
      Role.MANAGER,
    );
    const outsider = await createApplicant(
      "review-summary-other-mgr",
      [],
      Role.MANAGER,
    );
    const hr = await createApplicant("review-summary-hr", [], Role.HR_ADMIN);
    await db.employee.update({
      where: { id: employee.employeeId },
      data: { managerId: manager.employeeId },
    });
    const { id } = await applyLeave(employee, crossYear, db, now);
    const hrItem = (await getLeaveReviewQueue(hr, "hr", db)).requests.find(
      (request) => request.id === id,
    );
    expect(Object.keys(hrItem?.employee ?? {}).sort()).toEqual([
      "department",
      "employeeCode",
      "firstName",
      "lastName",
    ]);
    await expect(getLeaveReviewQueue(manager, "hr", db)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await reviewLeaveRequest(
      hr,
      { requestId: id, stage: "hr", decision: "approve" },
      db,
      now,
    );
    const item = (
      await getLeaveReviewQueue(manager, "manager", db)
    ).requests.find((request) => request.id === id);
    expect(Object.keys(item ?? {}).sort()).toEqual([
      "assignedApprover",
      "assignedApproverId",
      "durationType",
      "employee",
      "employeeId",
      "endDate",
      "hrReviewerId",
      "id",
      "leaveType",
      "recalculationRequired",
      "startDate",
      "status",
      "totalDays",
    ]);
    expect(Object.keys(item?.employee ?? {}).sort()).toEqual([
      "department",
      "employeeCode",
      "firstName",
      "lastName",
    ]);
    await reviewLeaveRequest(
      manager,
      { requestId: id, stage: "manager", decision: "approve" },
      db,
      now,
    );
    const maintenance = (
      await getLeaveMaintenanceQueue(manager, "manager", 1, db, now)
    ).requests.find((request) => request.id === id);
    expect(Object.keys(maintenance ?? {}).sort()).toEqual(
      [...Object.keys(item ?? {}), "version"].sort(),
    );
    expect(
      (
        await getLeaveMaintenanceQueue(outsider, "manager", 1, db, now)
      ).requests.some((request) => request.id === id),
    ).toBe(false);
    await expect(
      getLeaveMaintenanceQueue(employee, "hr", 1, db, now),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      previewLeaveRollover(manager, 2097, db, now),
    ).rejects.toBeInstanceOf(ForbiddenError);
  }, 45000);

  it("keeps raw leave reasons out of audit JSON", async () => {
    const employee = await createApplicant("audit-privacy");
    const hr = await createApplicant("audit-privacy-hr", [], Role.HR_ADMIN);
    const submissionReason = "Private audit submission fixture";
    const reviewReason = "Private audit review fixture";
    const request = await applyLeave(
      employee,
      { ...crossYear, reason: submissionReason },
      db,
      now,
    );
    await reviewLeaveRequest(
      hr,
      {
        requestId: request.id,
        stage: "hr",
        decision: "reject",
        reason: reviewReason,
      },
      db,
      now,
    );
    const audit = await db.auditLog.findMany({
      where: { entityId: request.id },
      select: { beforeJson: true, afterJson: true },
    });
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit)).not.toContain(submissionReason);
    expect(JSON.stringify(audit)).not.toContain(reviewReason);
  }, 45000);

  it("rolls back the whole request when December is unfunded", async () => {
    const employee = await createApplicant("unfunded-december", [2099]);
    await db.leaveBalance.create({
      data: {
        employeeId: employee.employeeId,
        leaveYear: 2098,
        leaveType: LeaveType.CASUAL,
      },
    });
    await expect(applyLeave(employee, crossYear, db, now)).rejects.toThrow(
      "Insufficient funded leave balance for 2098",
    );
    expect(await casualBalances(employee.employeeId)).toEqual([
      [2098, 0, 0],
      [2099, 0, 0],
    ]);
    expect(
      await db.leaveRequest.count({
        where: { employeeId: employee.employeeId },
      }),
    ).toBe(0);
    expect(
      await db.leaveRequestSlot.count({
        where: { employeeId: employee.employeeId },
      }),
    ).toBe(0);
  }, 45000);

  it("limits withdrawal to the requester and releases pending slots once", async () => {
    const employee = await createApplicant("withdraw");
    const other = await createApplicant("withdraw-other", []);
    const { id } = await applyLeave(employee, crossYear, db, now);
    await expect(
      cancelLeaveRequest(other, { requestId: id }, db, now),
    ).rejects.toThrow("permission");
    const attempts = await Promise.allSettled([
      cancelLeaveRequest(employee, { requestId: id }, db, now),
      cancelLeaveRequest(employee, { requestId: id }, db, now),
    ]);
    expect(
      attempts.filter((attempt) => attempt.status === "fulfilled"),
    ).toHaveLength(1);
    expect(await casualBalances(employee.employeeId)).toEqual([
      [2098, 0, 0],
      [2099, 0, 0],
    ]);
    expect(
      await db.leaveRequestSlot.count({
        where: { requestId: id, releasedAt: null },
      }),
    ).toBe(0);
    expect(
      await db.leaveLedgerEntry.count({
        where: { referenceId: id, entryType: LedgerEntryType.LEAVE_RELEASE },
      }),
    ).toBe(2);
  }, 45000);

  it("enforces the current policy's minimum notice days", async () => {
    const actor = await createApplicant("notice");
    const policy = await db.leavePolicyConfig.findUniqueOrThrow({
      where: { leaveYear: 2098 },
    });
    await db.leavePolicyConfig.update({
      where: { id: policy.id },
      data: { minNoticeDays: 2 },
    });
    try {
      await expect(
        applyLeave(
          actor,
          { ...crossYear, startDate: "2098-12-23", endDate: "2098-12-23" },
          db,
          now,
        ),
      ).rejects.toThrow("notice or backdating window");
      expect(
        await db.leaveRequest.count({
          where: { employeeId: actor.employeeId },
        }),
      ).toBe(0);
    } finally {
      await db.leavePolicyConfig.update({
        where: { id: policy.id },
        data: { minNoticeDays: policy.minNoticeDays },
      });
    }
  }, 45000);

  it("falls back to the department head when the direct manager has no login", async () => {
    const employee = await createApplicant("fallback");
    const manager = await createApplicant(
      "fallback-no-login",
      [],
      Role.MANAGER,
    );
    const head = await createApplicant("fallback-head", [], Role.MANAGER);
    await db.employee.update({
      where: { id: manager.employeeId },
      data: { userId: null },
    });
    await db.employee.update({
      where: { id: employee.employeeId },
      data: { managerId: manager.employeeId },
    });
    await db.department.update({
      where: { id: deptId },
      data: { headEmployeeId: head.employeeId },
    });
    try {
      const { id } = await applyLeave(employee, crossYear, db, now);
      await expect(
        db.leaveRequest.findUnique({ where: { id } }),
      ).resolves.toMatchObject({ assignedApproverId: head.employeeId });
    } finally {
      await db.department.update({
        where: { id: deptId },
        data: { headEmployeeId: null },
      });
    }
  }, 45000);

  it("preserves an eligible reviewer when an employee changes reporting line", async () => {
    const employee = await createApplicant("keep-assignment");
    const first = await createApplicant(
      "keep-assignment-first",
      [],
      Role.MANAGER,
    );
    const second = await createApplicant(
      "keep-assignment-second",
      [],
      Role.MANAGER,
    );
    const hr = await createApplicant("keep-assignment-hr", [], Role.HR_ADMIN);
    const row = await db.employee.update({
      where: { id: employee.employeeId },
      data: { managerId: first.employeeId },
    });
    const { id } = await applyLeave(employee, crossYear, db, now);
    await updateEmployee(
      hr,
      {
        ...row,
        managerId: second.employeeId,
        baseSalary: Number(row.baseSalary),
      },
      db,
    );
    await expect(
      db.leaveRequest.findUnique({ where: { id } }),
    ).resolves.toMatchObject({ assignedApproverId: first.employeeId });
  }, 45000);

  it("clears an assigned pending review when its former manager exits", async () => {
    const employee = await createApplicant("exit-approval-applicant");
    const manager = await createApplicant(
      "exit-approval-manager",
      [],
      Role.MANAGER,
    );
    const hr = await createApplicant("exit-approval-hr", [], Role.HR_ADMIN);
    await db.employee.update({
      where: { id: employee.employeeId },
      data: { managerId: manager.employeeId },
    });
    const { id } = await applyLeave(employee, crossYear, db, now);
    await reviewLeaveRequest(
      hr,
      { requestId: id, stage: "hr", decision: "approve" },
      db,
      now,
    );
    await db.employee.update({
      where: { id: employee.employeeId },
      data: { managerId: null },
    });
    await deactivateEmployee(
      hr,
      {
        employeeId: manager.employeeId,
        exitDate: new Date("2098-12-29"),
        exitReason: "End of tenure",
      },
      db,
    );
    await expect(
      db.leaveRequest.findUnique({ where: { id } }),
    ).resolves.toMatchObject({
      status: LeaveRequestStatus.PENDING_MANAGER,
      assignedApproverId: null,
    });
    expect(
      (await getLeaveReviewQueue(hr, "hr", db)).assignments.some(
        (request) => request.id === id,
      ),
    ).toBe(true);
  }, 45000);

  it("finalizes a missing attendance row as On Leave from approved full coverage", async () => {
    const employee = await createApplicant("finalize-leave");
    const hr = await createApplicant("finalize-leave-hr", [], Role.HR_ADMIN);
    const manager = await createApplicant(
      "finalize-leave-manager",
      [],
      Role.MANAGER,
    );
    await db.employee.update({
      where: { id: employee.employeeId },
      data: { managerId: manager.employeeId },
    });
    const date = "2098-12-26";
    const { id } = await applyLeave(
      employee,
      { ...crossYear, startDate: date, endDate: date },
      db,
      now,
    );
    await reviewLeaveRequest(
      hr,
      { requestId: id, stage: "hr", decision: "approve" },
      db,
      now,
    );
    await reviewLeaveRequest(
      manager,
      { requestId: id, stage: "manager", decision: "approve" },
      db,
      now,
    );
    const where = {
      employeeId: employee.employeeId,
      attendanceDate: new Date(date),
    };
    expect(await db.attendanceRecord.deleteMany({ where })).toMatchObject({
      count: 1,
    });
    await finalizeAttendanceDay(hr, { date }, db, {
      now: () => new Date("2098-12-27T06:00:00Z"),
    });
    await expect(
      db.attendanceRecord.findFirst({ where }),
    ).resolves.toMatchObject({
      status: AttendanceStatus.ON_LEAVE,
      checkInAt: null,
      checkOutAt: null,
    });
  }, 45000);

  it.each([AttendanceStatus.WEEKEND, AttendanceStatus.HOLIDAY] as const)(
    "reverts cancelled system leave to %s when the calendar changes",
    async (status) => {
      const applicant = await createApplicant(`cancel-${status}`);
      const hr = await createApplicant(
        `cancel-${status}-hr`,
        [],
        Role.HR_ADMIN,
      );
      const manager = await createApplicant(
        `cancel-${status}-manager`,
        [],
        Role.MANAGER,
      );
      await db.employee.update({
        where: { id: applicant.employeeId },
        data: { managerId: manager.employeeId },
      });
      const date =
        status === AttendanceStatus.WEEKEND ? "2098-12-27" : "2098-12-28";
      const { id } = await applyLeave(
        applicant,
        { ...crossYear, startDate: date, endDate: date },
        db,
        now,
      );
      await reviewLeaveRequest(
        hr,
        { requestId: id, stage: "hr", decision: "approve" },
        db,
        now,
      );
      await reviewLeaveRequest(
        manager,
        { requestId: id, stage: "manager", decision: "approve" },
        db,
        now,
      );
      const where = {
        employeeId: applicant.employeeId,
        attendanceDate: new Date(date),
      };
      await expect(
        db.attendanceRecord.findFirst({ where }),
      ).resolves.toMatchObject({ status: AttendanceStatus.ON_LEAVE });
      const shift = await db.shift.findUniqueOrThrow({
        where: { id: shiftId },
      });
      if (status === AttendanceStatus.WEEKEND) {
        await db.shift.update({
          where: { id: shiftId },
          data: { defaultOffDays: [getDhakaDayOfWeek(date)] },
        });
      } else {
        const holiday = await db.publicHoliday.create({
          data: {
            name: `Cancellation ${tag}`,
            date: new Date(date),
            year: 2098,
          },
        });
        holidayIds.push(holiday.id);
      }
      try {
        await cancelLeaveRequest(
          hr,
          { requestId: id, reason: "Schedule changed" },
          db,
          now,
        );
        await expect(
          db.attendanceRecord.findFirst({ where }),
        ).resolves.toMatchObject({ status, checkInAt: null, checkOutAt: null });
      } finally {
        if (status === AttendanceStatus.WEEKEND)
          await db.shift.update({
            where: { id: shiftId },
            data: { defaultOffDays: shift.defaultOffDays },
          });
      }
    },
    45000,
  );

  it("reopens holiday slots, repeats HR review and posts the revised reservation on approval", async () => {
    const employee = await createApplicant("recalculate");
    const hr = await createApplicant("recalculate-hr", [], Role.HR_ADMIN);
    const manager = await createApplicant("recalculate-mgr", [], Role.MANAGER);
    await db.employee.update({
      where: { id: employee.employeeId },
      data: { managerId: manager.employeeId },
    });
    const startDate = "2099-01-11";
    const endDate = "2099-01-12";
    const { id } = await applyLeave(
      employee,
      { ...crossYear, startDate, endDate },
      db,
      now,
    );
    const approveHr = () =>
      reviewLeaveRequest(
        hr,
        { requestId: id, stage: "hr", decision: "approve" },
        db,
        now,
      );
    const row = () => db.leaveRequest.findUniqueOrThrow({ where: { id } });
    const recalculate = async () =>
      correctLeaveRequest(
        hr,
        {
          requestId: id,
          version: (await row()).updatedAt.toISOString(),
          decision: "recalculate",
          startDate,
          endDate,
          duration: LeaveDuration.FULL_DAY,
          reason: "Recalculate for the official holiday calendar",
        },
        db,
        now,
      );
    await approveHr();
    const { holiday } = await createPublicHoliday(
      hr,
      { name: `Correction ${tag}`, date: startDate, isLunar: false },
      db,
    );
    holidayIds.push(holiday.id);
    await recalculate();
    await expect(row()).resolves.toMatchObject({
      status: LeaveRequestStatus.PENDING_HR,
      hrReviewerId: null,
      recalculationRequired: false,
    });
    expect(await casualBalances(employee.employeeId)).toEqual([
      [2098, 0, 0],
      [2099, 1, 0],
    ]);
    await togglePublicHolidayArchive(
      hr,
      { id: holiday.id, isActive: false },
      db,
    );
    await recalculate();
    expect(
      await db.leaveRequestSlot.count({
        where: { requestId: id, date: new Date(startDate) },
      }),
    ).toBe(4);
    expect(
      await db.leaveRequestSlot.count({
        where: { requestId: id, date: new Date(startDate), releasedAt: null },
      }),
    ).toBe(2);
    await approveHr();
    await reviewLeaveRequest(
      manager,
      { requestId: id, stage: "manager", decision: "approve" },
      db,
      now,
    );
    expect(await casualBalances(employee.employeeId)).toEqual([
      [2098, 0, 0],
      [2099, 0, 2],
    ]);
    const managerQueue = await getLeaveMaintenanceQueue(
      manager,
      "manager",
      1,
      db,
      now,
    );
    expect(
      managerQueue.requests.find((request) => request.id === id),
    ).toMatchObject({ status: LeaveRequestStatus.APPROVED });
    expect(
      managerQueue.requests.find((request) => request.id === id),
    ).not.toHaveProperty("reason");
    await cancelLeaveRequest(
      manager,
      { requestId: id, reason: "Plans changed" },
      db,
      now,
    );
    expect(await casualBalances(employee.employeeId)).toEqual([
      [2098, 0, 0],
      [2099, 0, 0],
    ]);
  }, 60000);

  it("corrects and then voids started leave without reopening expired tenure balances", async () => {
    const employee = await createApplicant("historic");
    const hr = await createApplicant("historic-hr", [], Role.HR_ADMIN);
    const manager = await createApplicant("historic-mgr", [], Role.MANAGER);
    await db.employee.update({
      where: { id: employee.employeeId },
      data: { managerId: manager.employeeId },
    });
    const { id } = await applyLeave(employee, crossYear, db, now);
    await reviewLeaveRequest(
      hr,
      { requestId: id, stage: "hr", decision: "approve" },
      db,
      now,
    );
    await reviewLeaveRequest(
      manager,
      { requestId: id, stage: "manager", decision: "approve" },
      db,
      now,
    );
    const correctionTime = new Date("2099-01-06T04:00:00Z");
    await expect(
      cancelLeaveRequest(
        manager,
        { requestId: id, reason: "Plans changed" },
        db,
        correctionTime,
      ),
    ).rejects.toThrow("HR correction");
    await db.employmentHistory.updateMany({
      where: { employeeId: employee.employeeId },
      data: { exitDate: new Date("2099-01-02") },
    });
    const row = () => db.leaveRequest.findUniqueOrThrow({ where: { id } });
    const version = (await row()).updatedAt.toISOString();
    const correction = {
      requestId: id,
      version,
      decision: "recalculate" as const,
      startDate: crossYear.startDate,
      endDate: "2099-01-02",
      duration: LeaveDuration.FULL_DAY,
      reason: "Remove approved days after the effective exit date",
    };
    await expect(
      correctLeaveRequest(manager, correction, db, correctionTime),
    ).rejects.toThrow("permission");
    await correctLeaveRequest(hr, correction, db, correctionTime);
    await expect(
      correctLeaveRequest(hr, correction, db, correctionTime),
    ).rejects.toThrow("Reload");
    expect(await casualBalances(employee.employeeId)).toEqual([
      [2098, 0, 1],
      [2099, 0, 2],
    ]);
    const attendance = (date: string) =>
      db.attendanceRecord.findFirst({
        where: {
          employeeId: employee.employeeId,
          attendanceDate: new Date(date),
        },
      });
    await expect(attendance("2099-01-04")).resolves.toBeNull();
    await expect(attendance("2099-01-02")).resolves.toMatchObject({
      status: AttendanceStatus.ON_LEAVE,
    });
    await correctLeaveRequest(
      hr,
      {
        requestId: id,
        version: (await row()).updatedAt.toISOString(),
        decision: "cancel",
        reason: "The absence was entered in error",
      },
      db,
      correctionTime,
    );
    await expect(row()).resolves.toMatchObject({
      status: LeaveRequestStatus.CANCELLED,
      cancellationReason: "The absence was entered in error",
    });
    expect(await casualBalances(employee.employeeId)).toEqual([
      [2098, 0, 0],
      [2099, 0, 0],
    ]);
    const balances = await db.leaveBalance.findMany({
      where: { employeeId: employee.employeeId, leaveType: LeaveType.CASUAL },
      orderBy: { leaveYear: "asc" },
    });
    expect(balances.map(({ expired }) => expired.toNumber())).toEqual([1, 4]);
    await expect(attendance("2099-01-02")).resolves.toMatchObject({
      status: AttendanceStatus.ABSENT,
    });
    expect(
      await db.auditLog.count({
        where: {
          entityId: id,
          action: {
            in: ["LEAVE_REQUEST_CORRECTED", "LEAVE_REQUEST_VOIDED_BY_HR"],
          },
        },
      }),
    ).toBe(2);
  }, 60000);

  it("combines separately approved halves and reopens the working half after cancellation", async () => {
    const employee = await createApplicant("coverage");
    const hr = await createApplicant("coverage-hr", [], Role.HR_ADMIN);
    const manager = await createApplicant("coverage-mgr", [], Role.MANAGER);
    await db.employee.update({
      where: { id: employee.employeeId },
      data: { managerId: manager.employeeId },
    });
    const date = "2098-12-29";
    const where = {
      employeeId: employee.employeeId,
      attendanceDate: new Date(date),
    };
    const apply = (duration: LeaveDuration) =>
      applyLeave(
        employee,
        {
          ...crossYear,
          startDate: date,
          endDate: date,
          duration,
        },
        db,
        now,
      );
    const first = await apply(LeaveDuration.FIRST_HALF);
    const second = await apply(LeaveDuration.SECOND_HALF);
    for (const request of [first, second]) {
      await reviewLeaveRequest(
        hr,
        { requestId: request.id, stage: "hr", decision: "approve" },
        db,
        now,
      );
      expect(await db.attendanceRecord.count({ where })).toBe(0);
      await reviewLeaveRequest(
        manager,
        { requestId: request.id, stage: "manager", decision: "approve" },
        db,
        now,
      );
    }
    await expect(
      db.attendanceRecord.findFirst({ where }),
    ).resolves.toMatchObject({
      status: AttendanceStatus.ON_LEAVE,
      checkInAt: null,
    });
    const clock = (time: string) => ({
      now: () => new Date(`${date}T${time}:00Z`),
    });
    await expect(checkIn(employee, db, clock("03:00"))).rejects.toThrow(
      "approved leave",
    );
    await cancelLeaveRequest(
      manager,
      { requestId: first.id, reason: "Employee requested a correction" },
      db,
      now,
    );
    expect(await db.attendanceRecord.count({ where })).toBe(0);
    expect(await casualBalances(employee.employeeId)).toEqual([
      [2098, 0, 0.5],
      [2099, 0, 0],
    ]);
    await expect(checkIn(employee, db, clock("07:00"))).rejects.toThrow(
      "working half",
    );
    await checkIn(employee, db, clock("03:00"));
    await expect(checkOut(employee, db, clock("07:00"))).resolves.toMatchObject(
      { status: AttendanceStatus.PRESENT, workedMinutes: 240 },
    );
    await finalizeAttendanceDay(hr, { date }, db, {
      now: () => new Date("2098-12-30T04:00:00Z"),
    });
    await expect(
      db.attendanceRecord.findFirst({ where }),
    ).resolves.toMatchObject({
      status: AttendanceStatus.PRESENT,
      workedMinutes: 240,
    });
  }, 45000);

  it("uses the overnight shift-start date and its remaining-half grace and duration", async () => {
    const employee = await createApplicant("overnight");
    const hr = await createApplicant("overnight-hr", [], Role.HR_ADMIN);
    const manager = await createApplicant("overnight-mgr", [], Role.MANAGER);
    const shift = await db.shift.create({
      data: {
        name: `Leave overnight ${tag}`,
        code: `LVN${tag}`,
        startTime: "22:00",
        endTime: "06:00",
        isCrossMidnight: true,
        durationMinutes: 480,
        defaultOffDays: [],
      },
    });
    extraShiftIds.push(shift.id);
    await db.employee.update({
      where: { id: employee.employeeId },
      data: { managerId: manager.employeeId, defaultShiftId: shift.id },
    });
    const date = "2098-12-30";
    const request = await applyLeave(
      employee,
      {
        ...crossYear,
        startDate: date,
        endDate: date,
        duration: LeaveDuration.FIRST_HALF,
      },
      db,
      now,
    );
    await reviewLeaveRequest(
      hr,
      { requestId: request.id, stage: "hr", decision: "approve" },
      db,
      now,
    );
    await reviewLeaveRequest(
      manager,
      { requestId: request.id, stage: "manager", decision: "approve" },
      db,
      now,
    );
    await expect(
      checkIn(employee, db, { now: () => new Date(`${date}T19:55:00Z`) }),
    ).rejects.toThrow("02:00");
    await expect(
      checkIn(employee, db, { now: () => new Date(`${date}T20:10:00Z`) }),
    ).resolves.toMatchObject({
      attendanceDate: new Date(date),
      status: AttendanceStatus.PRESENT,
      lateMinutes: 0,
    });
    await expect(
      checkOut(employee, db, { now: () => new Date("2098-12-31T00:00:00Z") }),
    ).resolves.toMatchObject({
      status: AttendanceStatus.PRESENT,
      workedMinutes: 230,
    });
  }, 45000);

  it("recomputes unpunched attendance and flags approved and excluded dates when a holiday moves", async () => {
    const employee = await createApplicant("calendar");
    const hr = await createApplicant("calendar-hr", [], Role.HR_ADMIN);
    const manager = await createApplicant("calendar-mgr", [], Role.MANAGER);
    await db.employee.update({
      where: { id: employee.employeeId },
      data: { managerId: manager.employeeId },
    });
    const oldDate = "2099-01-07";
    const newDate = "2099-01-09";
    const { holiday } = await createPublicHoliday(
      hr,
      { name: `Holiday ${tag}`, date: oldDate, isLunar: false },
      db,
    );
    holidayIds.push(holiday.id);
    const pending = await applyLeave(
      employee,
      { ...crossYear, startDate: "2099-01-06", endDate: "2099-01-08" },
      db,
      now,
    );
    expect(
      await db.leaveRequestSlot.count({
        where: { requestId: pending.id, date: new Date(oldDate) },
      }),
    ).toBe(0);
    const approved = await applyLeave(
      employee,
      { ...crossYear, startDate: newDate, endDate: newDate },
      db,
      now,
    );
    const where = {
      employeeId: employee.employeeId,
      attendanceDate: new Date(newDate),
    };
    await db.attendanceRecord.create({
      data: { ...where, shiftId, status: AttendanceStatus.ABSENT },
    });
    await reviewLeaveRequest(
      hr,
      { requestId: approved.id, stage: "hr", decision: "approve" },
      db,
      now,
    );
    await reviewLeaveRequest(
      manager,
      { requestId: approved.id, stage: "manager", decision: "approve" },
      db,
      now,
    );
    await expect(
      db.attendanceRecord.findFirst({ where }),
    ).resolves.toMatchObject({ status: AttendanceStatus.ON_LEAVE });
    await updatePublicHoliday(
      hr,
      { id: holiday.id, name: holiday.name, date: newDate, isLunar: false },
      db,
    );
    expect(
      await db.leaveRequest.count({
        where: {
          id: { in: [pending.id, approved.id] },
          recalculationRequired: true,
        },
      }),
    ).toBe(2);
    await expect(
      db.attendanceRecord.findFirst({ where }),
    ).resolves.toMatchObject({ status: AttendanceStatus.HOLIDAY });
    await updatePublicHoliday(
      hr,
      { id: holiday.id, name: holiday.name, date: oldDate, isLunar: false },
      db,
    );
    await expect(
      db.attendanceRecord.findFirst({ where }),
    ).resolves.toMatchObject({ status: AttendanceStatus.ON_LEAVE });
  }, 45000);

  it("initializes a missing balance and credits each eligible month once across concurrent reads", async () => {
    const actor = await createApplicant("accrual", []);
    await db.employee.update({
      where: { id: actor.employeeId },
      data: { employmentType: EmploymentType.PERMANENT },
    });
    await db.employmentHistory.updateMany({
      where: { employeeId: actor.employeeId },
      data: { confirmationDate: new Date("2098-02-02") },
    });
    const asOf = new Date("2098-06-30T18:00:00Z");
    const reads = await Promise.all([
      getMyLeaveBalances(actor, db, asOf),
      getMyLeaveBalances(actor, db, asOf),
    ]);
    for (const balances of reads) {
      expect(balances).toEqual(
        expect.arrayContaining([
          {
            leaveType: LeaveType.EARNED,
            leaveYear: 2098,
            available: "4",
            pending: "0",
          },
          {
            leaveType: LeaveType.SICK,
            leaveYear: 2098,
            available: "10",
            pending: "0",
          },
        ]),
      );
    }
    expect(
      await db.leaveLedgerEntry.count({
        where: {
          employeeId: actor.employeeId,
          entryType: LedgerEntryType.MONTHLY_ACCRUAL,
        },
      }),
    ).toBe(4);
    const nextYear = await getMyLeaveBalances(
      actor,
      db,
      new Date("2098-12-31T18:00:00Z"),
    );
    expect(
      nextYear.find(({ leaveType }) => leaveType === LeaveType.EARNED)
        ?.available,
    ).toBe("0");
    const priorYear = await db.leaveBalance.findUniqueOrThrow({
      where: {
        employeeId_leaveYear_leaveType: {
          employeeId: actor.employeeId,
          leaveYear: 2098,
          leaveType: LeaveType.EARNED,
        },
      },
    });
    expect(priorYear.accrued.toString()).toBe("10");
    await expect(
      db.leaveLedgerEntry.findFirst({
        where: {
          employeeId: actor.employeeId,
          referenceId: `${actor.employeeId}:2098-12`,
          leaveYear: 2098,
        },
      }),
    ).resolves.not.toBeNull();
  }, 25000);

  it("posts reservations, deductions and restoration to each date's own year", async () => {
    const actor = await createApplicant("split");
    const request = await applyLeave(actor, crossYear, db, now);
    expect(request.totalDays).toBe("5");
    expect(await casualBalances(actor.employeeId)).toEqual([
      [2098, 1, 0],
      [2099, 4, 0],
    ]);

    await serializableTransaction(db, async (tx) => {
      await tx.leaveRequest.update({
        where: { id: request.id },
        data: { status: LeaveRequestStatus.APPROVED },
      });
      await postRequestBalanceMovement(
        tx,
        request.id,
        LedgerEntryType.LEAVE_DEDUCTION,
        actor.id,
      );
      await postRequestBalanceMovement(
        tx,
        request.id,
        LedgerEntryType.LEAVE_DEDUCTION,
        actor.id,
      );
    });
    expect(await casualBalances(actor.employeeId)).toEqual([
      [2098, 0, 1],
      [2099, 0, 4],
    ]);

    await serializableTransaction(db, async (tx) => {
      await tx.leaveRequest.update({
        where: { id: request.id },
        data: { status: LeaveRequestStatus.CANCELLED },
      });
      await postRequestBalanceMovement(
        tx,
        request.id,
        LedgerEntryType.LEAVE_RESTORE,
        actor.id,
      );
    });
    expect(await casualBalances(actor.employeeId)).toEqual([
      [2098, 0, 0],
      [2099, 0, 0],
    ]);
    expect(
      await db.leaveRequestSlot.count({
        where: { requestId: request.id, releasedAt: { not: null } },
      }),
    ).toBe(10);
    expect(
      await db.leaveLedgerEntry.count({ where: { referenceId: request.id } }),
    ).toBe(6);
    const deductions = await db.leaveLedgerEntry.findMany({
      where: {
        referenceId: request.id,
        entryType: LedgerEntryType.LEAVE_DEDUCTION,
      },
      orderBy: { leaveYear: "asc" },
    });
    expect(
      deductions.map((entry) => [
        entry.leaveYear,
        Number(entry.requestDays),
        Number(entry.delta),
      ]),
    ).toEqual([
      [2098, 1, 0],
      [2099, 4, 0],
    ]);
  });

  it("advances through HR and the assigned manager, with only one deduction under a race", async () => {
    const employee = await createApplicant("workflow");
    const hr = await createApplicant("workflow-hr", [], Role.HR_ADMIN);
    const manager = await createApplicant("workflow-mgr", [], Role.MANAGER);
    const outsider = await createApplicant("workflow-out", [], Role.MANAGER);
    await db.employee.update({
      where: { id: employee.employeeId },
      data: { managerId: manager.employeeId },
    });
    const request = await applyLeave(employee, crossYear, db, now);
    const id = request.id;
    await expect(
      reviewLeaveRequest(
        manager,
        { requestId: id, stage: "manager", decision: "approve" },
        db,
      ),
    ).rejects.toThrow("no longer waiting");
    expect((await getLeaveReviewQueue(hr, "hr", db)).requests).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id, reason: crossYear.reason }),
      ]),
    );

    await reviewLeaveRequest(
      hr,
      { requestId: id, stage: "hr", decision: "approve" },
      db,
    );
    expect(await casualBalances(employee.employeeId)).toEqual([
      [2098, 1, 0],
      [2099, 4, 0],
    ]);
    const queued = (
      await getLeaveReviewQueue(manager, "manager", db)
    ).requests.find((row) => row.id === id);
    expect(queued?.status).toBe(LeaveRequestStatus.PENDING_MANAGER);
    expect(queued).not.toHaveProperty("reason");
    expect(
      (await getLeaveReviewQueue(outsider, "manager", db)).requests.some(
        (row) => row.id === id,
      ),
    ).toBe(false);
    await expect(
      reviewLeaveRequest(
        outsider,
        { requestId: id, stage: "manager", decision: "approve" },
        db,
      ),
    ).rejects.toThrow("permission");

    const decisions = await Promise.allSettled([
      reviewLeaveRequest(
        manager,
        { requestId: id, stage: "manager", decision: "approve" },
        db,
      ),
      reviewLeaveRequest(
        manager,
        { requestId: id, stage: "manager", decision: "approve" },
        db,
      ),
    ]);
    expect(
      decisions.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(await casualBalances(employee.employeeId)).toEqual([
      [2098, 0, 1],
      [2099, 0, 4],
    ]);
    await expect(
      db.leaveRequest.findUnique({ where: { id } }),
    ).resolves.toMatchObject({
      status: LeaveRequestStatus.APPROVED,
      hrReviewerId: hr.id,
      managerReviewerId: manager.id,
    });
    expect(
      await db.leaveLedgerEntry.count({
        where: { referenceId: id, entryType: LedgerEntryType.LEAVE_DEDUCTION },
      }),
    ).toBe(2);
    const attendanceWhere = { employeeId: employee.employeeId };
    const rows = await db.attendanceRecord.findMany({
      where: attendanceWhere,
      orderBy: { attendanceDate: "asc" },
    });
    expect(rows.map(({ status }) => status)).toEqual(
      Array(5).fill(AttendanceStatus.ON_LEAVE),
    );
    const [missing, absent, overridden, punched] = rows;
    assert(missing && absent && overridden && punched);
    await db.attendanceRecord.delete({ where: { id: missing.id } });
    await db.attendanceRecord.update({
      where: { id: absent.id },
      data: { status: AttendanceStatus.ABSENT },
    });
    await db.attendanceRecord.update({
      where: { id: overridden.id },
      data: { status: AttendanceStatus.ABSENT, isOverridden: true },
    });
    await db.attendanceRecord.update({
      where: { id: punched.id },
      data: {
        status: AttendanceStatus.PRESENT,
        checkInAt: new Date("2099-01-03T03:00:00Z"),
      },
    });
    await db.$executeRawUnsafe(
      readFileSync(
        "prisma/migrations/20261210100300_sync_approved_leave_attendance/migration.sql",
        "utf8",
      ),
    );
    const backfilled = await db.attendanceRecord.findMany({
      where: attendanceWhere,
      orderBy: { attendanceDate: "asc" },
    });
    expect(backfilled.map(({ status }) => status)).toEqual([
      AttendanceStatus.ON_LEAVE,
      AttendanceStatus.ON_LEAVE,
      AttendanceStatus.ABSENT,
      AttendanceStatus.PRESENT,
      AttendanceStatus.ON_LEAVE,
    ]);
    expect(backfilled[2]?.isOverridden).toBe(true);
    expect(backfilled[3]?.checkInAt).toEqual(new Date("2099-01-03T03:00:00Z"));
  }, 45000);

  it("requires offline proof for long Sick Leave and releases slots on rejection at either stage", async () => {
    const employee = await createApplicant("proof");
    const hr = await createApplicant("proof-hr", [], Role.HR_ADMIN);
    const manager = await createApplicant("proof-mgr", [], Role.MANAGER);
    await db.employee.update({
      where: { id: employee.employeeId },
      data: { managerId: manager.employeeId },
    });
    const sickLeave = {
      ...crossYear,
      leaveType: LeaveType.SICK,
      reason: "Private employee reason",
    };
    const { id } = await applyLeave(employee, sickLeave, db, now);
    await expect(
      reviewLeaveRequest(
        hr,
        { requestId: id, stage: "hr", decision: "approve" },
        db,
      ),
    ).rejects.toThrow("Confirm the offline Sick Leave proof review");
    await expect(
      reviewLeaveRequest(
        hr,
        { requestId: id, stage: "hr", decision: "reject", reason: "   " },
        db,
      ),
    ).rejects.toThrow("Enter a reason");
    await reviewLeaveRequest(
      hr,
      { requestId: id, stage: "hr", decision: "approve", proofReviewed: true },
      db,
    );
    const audit = await db.auditLog.findFirst({
      where: { entityId: id, action: "LEAVE_HR_APPROVED" },
    });
    expect(audit?.afterJson).toMatchObject({ proofReviewed: true });
    await reviewLeaveRequest(
      manager,
      {
        requestId: id,
        stage: "manager",
        decision: "reject",
        reason: "Coverage unavailable",
      },
      db,
    );
    await expect(
      db.leaveRequest.findUnique({ where: { id } }),
    ).resolves.toMatchObject({
      status: LeaveRequestStatus.REJECTED,
      managerComment: "Coverage unavailable",
    });
    expect(
      await db.leaveRequestSlot.count({
        where: { requestId: id, releasedAt: null },
      }),
    ).toBe(0);

    const retry = await applyLeave(employee, sickLeave, db, now);
    await reviewLeaveRequest(
      hr,
      {
        requestId: retry.id,
        stage: "hr",
        decision: "reject",
        reason: "Dates need correction",
      },
      db,
    );
    const balance = await db.leaveBalance.findMany({
      where: { employeeId: employee.employeeId, leaveType: LeaveType.SICK },
    });
    expect(
      balance.every((row) => row.pending.isZero() && row.used.isZero()),
    ).toBe(true);
  }, 45000);

  it("requires a different reviewer and lets HR reassign a request when stage two is unstaffed", async () => {
    const employee = await createApplicant("reassign");
    const admin = await createApplicant("reassign-admin", [], Role.SUPER_ADMIN);
    const manager = await createApplicant("reassign-mgr", [], Role.MANAGER);
    await db.employee.update({
      where: { id: employee.employeeId },
      data: { managerId: admin.employeeId },
    });
    const { id } = await applyLeave(employee, crossYear, db, now);
    await reviewLeaveRequest(
      admin,
      { requestId: id, stage: "hr", decision: "approve" },
      db,
    );
    await expect(
      db.leaveRequest.findUnique({ where: { id } }),
    ).resolves.toMatchObject({ assignedApproverId: null });
    expect(
      (await getLeaveReviewQueue(admin, "hr", db)).assignments.some(
        (row) => row.id === id,
      ),
    ).toBe(true);
    await expect(
      reviewLeaveRequest(
        admin,
        { requestId: id, stage: "manager", decision: "approve" },
        db,
      ),
    ).rejects.toThrow("permission");
    await expect(
      assignLeaveReviewer(
        admin,
        { requestId: id, reviewerId: admin.employeeId },
        db,
      ),
    ).rejects.toThrow("did not submit or complete the HR review");
    await assignLeaveReviewer(
      admin,
      { requestId: id, reviewerId: manager.employeeId },
      db,
    );
    await expect(
      reviewLeaveRequest(
        manager,
        { requestId: id, stage: "manager", decision: "approve" },
        db,
      ),
    ).resolves.toEqual({ status: LeaveRequestStatus.APPROVED });
  }, 45000);

  it("rolls back the whole request when January is unfunded", async () => {
    const actor = await createApplicant("unfunded", [2098]);
    await expect(applyLeave(actor, crossYear, db, now)).rejects.toThrow(
      "Insufficient funded leave balance for 2099.",
    );
    expect(await casualBalances(actor.employeeId)).toEqual([[2098, 0, 0]]);
    expect(
      await db.leaveRequest.count({ where: { employeeId: actor.employeeId } }),
    ).toBe(0);
    expect(
      await db.leaveRequestSlot.count({
        where: { employeeId: actor.employeeId },
      }),
    ).toBe(0);
    expect(
      await db.leaveLedgerEntry.count({
        where: {
          employeeId: actor.employeeId,
          entryType: LedgerEntryType.LEAVE_RESERVE,
        },
      }),
    ).toBe(0);
  });

  it("accepts opposite halves, rejects a racing same-slot request across leave types, and frees rejected slots", async () => {
    const actor = await createApplicant("slots");
    const half = {
      ...crossYear,
      endDate: crossYear.startDate,
      duration: LeaveDuration.FIRST_HALF,
    };
    const results = await Promise.allSettled([
      applyLeave(actor, half, db, now),
      applyLeave(actor, { ...half, leaveType: LeaveType.SICK }, db, now),
    ]);
    const [accepted] = results.filter(
      (result) => result.status === "fulfilled",
    );
    expect(
      results.filter((result) => result.status === "rejected"),
    ).toMatchObject([
      { reason: { message: "This request overlaps an occupied leave slot." } },
    ]);
    expect(accepted).toBeDefined();
    await expect(
      applyLeave(
        actor,
        { ...half, duration: LeaveDuration.SECOND_HALF },
        db,
        now,
      ),
    ).resolves.toMatchObject({ totalDays: "0.5" });
    await expect(
      applyLeave(actor, { ...half, duration: LeaveDuration.FULL_DAY }, db, now),
    ).rejects.toThrow("overlaps");
    await serializableTransaction(db, async (tx) => {
      const { id } = accepted!.value;
      await tx.leaveRequest.update({
        where: { id },
        data: { status: LeaveRequestStatus.REJECTED },
      });
      await postRequestBalanceMovement(
        tx,
        id,
        LedgerEntryType.LEAVE_RELEASE,
        actor.id,
      );
    });
    await expect(applyLeave(actor, half, db, now)).resolves.toMatchObject({
      totalDays: "0.5",
    });
  });
});
