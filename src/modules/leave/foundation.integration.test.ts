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
  Role,
} from "@prisma/client";
import { afterAll, assert, beforeAll, describe, expect, it } from "vitest";
import { serializableTransaction } from "@/lib/transaction";
import {
  checkIn,
  checkOut,
  createPublicHoliday,
  finalizeAttendanceDay,
  togglePublicHolidayArchive,
  updatePublicHoliday,
} from "@/modules/attendance/service";
import { getTestPrisma } from "@/modules/auth/__tests__/test-db";
import {
  postRequestBalanceMovement,
  recordOpeningBalance,
} from "@/modules/leave/accounting";
import { cancelLeaveRequest } from "@/modules/leave/cancellation";
import { correctLeaveRequest } from "@/modules/leave/corrections";
import { applyLeave, getMyLeaveBalances } from "@/modules/leave/service";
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
