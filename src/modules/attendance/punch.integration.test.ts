// @vitest-environment node
import crypto from "node:crypto";
import {
  AttendanceStatus,
  EmployeeStatus,
  EmploymentType,
  Role,
  ShiftType,
} from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestPrisma } from "@/modules/auth/__tests__/test-db";
import type { AuthUser } from "@/modules/auth/scope";
import { checkIn, checkOut } from "@/modules/attendance/service";
import { parseDateOnlyToUtcMidnight } from "@/modules/attendance/time";

const db = getTestPrisma();
const runTag = crypto.randomBytes(4).toString("hex");

let deptId: string;
let desigId: string;
let regShiftId: string;
let nightShiftId: string;

const createdEmployeeIds: string[] = [];
const createdUserIds: string[] = [];
const createdHolidayDates: Date[] = [];

async function makeEmployee(opts: {
  label: string;
  shiftId: string;
  status?: EmployeeStatus;
  role?: Role;
  tenures: Array<{ joiningDate: string; exitDate?: string | null }>;
}) {
  const user = await db.user.create({
    data: {
      email: `${opts.label}.${runTag}@test.local`,
      emailNormalized: `${opts.label}.${runTag}@test.local`,
      passwordHash: "hash",
      role: opts.role ?? Role.EMPLOYEE,
      isActive:
        (opts.status ?? EmployeeStatus.ACTIVE) === EmployeeStatus.ACTIVE,
    },
  });
  createdUserIds.push(user.id);

  const latestTenure = opts.tenures[opts.tenures.length - 1]!;
  const employee = await db.employee.create({
    data: {
      userId: user.id,
      employeeCode: `AT-${runTag}-${opts.label}`.slice(0, 20),
      firstName: opts.label,
      lastName: "Tester",
      workEmail: user.emailNormalized,
      status: opts.status ?? EmployeeStatus.ACTIVE,
      employmentType: EmploymentType.PERMANENT,
      departmentId: deptId,
      designationId: desigId,
      defaultShiftId: opts.shiftId,
      currentJoiningDate: parseDateOnlyToUtcMidnight(latestTenure.joiningDate),
      baseSalary: "50000.00",
    },
  });
  createdEmployeeIds.push(employee.id);

  for (const tenure of opts.tenures) {
    await db.employmentHistory.create({
      data: {
        employeeId: employee.id,
        joiningDate: parseDateOnlyToUtcMidnight(tenure.joiningDate),
        exitDate: tenure.exitDate
          ? parseDateOnlyToUtcMidnight(tenure.exitDate)
          : null,
        employmentTypeAtStart: EmploymentType.PERMANENT,
        departmentSnapshot: "Attendance Test Dept",
        designationSnapshot: "Attendance Tester",
      },
    });
  }

  const actor: AuthUser = {
    id: user.id,
    email: user.emailNormalized,
    role: user.role,
    employeeId: employee.id,
    departmentId: deptId,
    managerId: null,
    headedDepartmentIds: [],
  };

  return { user, employee, actor };
}

describe("attendance check-in & check-out integration (Neon test branch)", () => {
  beforeAll(async () => {
    const dept = await db.department.create({
      data: {
        name: `Att Dept ${runTag}`,
        nameNormalized: `att dept ${runTag}`,
        code: `AD${runTag}`.toUpperCase().slice(0, 10),
      },
    });
    deptId = dept.id;

    const desig = await db.designation.create({
      data: {
        title: `Att Desig ${runTag}`,
        titleNormalized: `att desig ${runTag}`,
      },
    });
    desigId = desig.id;

    const regShift = await db.shift.create({
      data: {
        name: `Att Regular ${runTag}`,
        code: `AR_${runTag}`,
        type: ShiftType.REGULAR,
        startTime: "09:00",
        endTime: "17:00",
        isCrossMidnight: false,
        durationMinutes: 480,
        graceMinutes: 15,
        defaultOffDays: [5, 6],
      },
    });
    regShiftId = regShift.id;

    const nightShift = await db.shift.create({
      data: {
        name: `Att Night ${runTag}`,
        code: `AN_${runTag}`,
        type: ShiftType.ROSTER,
        startTime: "22:00",
        endTime: "06:00",
        isCrossMidnight: true,
        durationMinutes: 480,
        graceMinutes: 15,
        defaultOffDays: [5, 6],
      },
    });
    nightShiftId = nightShift.id;
  });

  afterAll(async () => {
    if (createdHolidayDates.length > 0) {
      await db.publicHoliday.deleteMany({
        where: { date: { in: createdHolidayDates } },
      });
    }
    if (createdEmployeeIds.length > 0) {
      await db.attendanceRecord.deleteMany({
        where: { employeeId: { in: createdEmployeeIds } },
      });
      await db.employmentHistory.deleteMany({
        where: { employeeId: { in: createdEmployeeIds } },
      });
      await db.employee.deleteMany({
        where: { id: { in: createdEmployeeIds } },
      });
    }
    if (createdUserIds.length > 0) {
      await db.auditLog.deleteMany({
        where: { actorId: { in: createdUserIds } },
      });
      await db.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    if (deptId) {
      await db.department.deleteMany({ where: { id: deptId } });
    }
    if (desigId) {
      await db.designation.deleteMany({ where: { id: desigId } });
    }
    await db.shift.deleteMany({
      where: { id: { in: [regShiftId, nightShiftId].filter(Boolean) } },
    });
  });

  it("preserves an HR override when the employee tries to check in or out", async () => {
    const { actor, employee, user } = await makeEmployee({
      label: "override",
      shiftId: regShiftId,
      tenures: [{ joiningDate: "2026-01-01" }],
    });
    const row = await db.attendanceRecord.create({
      data: {
        employeeId: employee.id,
        attendanceDate: parseDateOnlyToUtcMidnight("2026-12-08"),
        shiftId: regShiftId,
        status: AttendanceStatus.ABSENT,
        isOverridden: true,
        overriddenById: user.id,
        overrideReason: "Fixture for a manual attendance correction",
      },
    });
    const now = () => new Date("2026-12-08T04:00:00.000Z");

    await expect(checkIn(actor, db, { now })).rejects.toThrow(
      "HR has already adjusted",
    );
    const corrected = await db.attendanceRecord.update({
      where: { id: row.id },
      data: {
        checkInAt: new Date("2026-12-08T03:00:00.000Z"),
        status: AttendanceStatus.PRESENT,
      },
    });
    await expect(checkOut(actor, db, { now })).rejects.toThrow(
      "HR has already adjusted",
    );
    await expect(
      db.attendanceRecord.findUnique({ where: { id: row.id } }),
    ).resolves.toEqual(corrected);
  });

  it(
    "rejects sequential double check-in and writes zero AuditLog rows",
    {
      timeout: 15000,
    },
    async () => {
      const { actor, user, employee } = await makeEmployee({
        label: "seqdup",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });
      // 2026-12-08 (Tue) 09:05 Dhaka = 03:05 UTC
      const now = () => new Date("2026-12-08T03:05:00.000Z");

      const first = await checkIn(actor, db, { now });
      expect(first.status).toBe(AttendanceStatus.PRESENT);

      await expect(checkIn(actor, db, { now })).rejects.toThrow(
        /already checked in/i,
      );

      const audits = await db.auditLog.findMany({
        where: {
          OR: [{ actorId: user.id }, { entityId: employee.id }],
        },
      });
      expect(audits).toHaveLength(0);
    },
  );

  it(
    "handles two simultaneous check-in calls via P2002 so exactly one succeeds",
    {
      timeout: 15000,
    },
    async () => {
      const { actor } = await makeEmployee({
        label: "racedup",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });
      const now = () => new Date("2026-12-08T03:05:00.000Z");

      const results = await Promise.allSettled([
        checkIn(actor, db, { now }),
        checkIn(actor, db, { now }),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      if (rejected[0]?.status === "rejected") {
        expect((rejected[0].reason as Error).message).toMatch(
          /already checked in/i,
        );
      }
    },
  );

  it(
    "rejects check-out without an open check-in",
    {
      timeout: 15000,
    },
    async () => {
      const { actor } = await makeEmployee({
        label: "noin",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });
      const now = () => new Date("2026-12-08T11:00:00.000Z");

      await expect(checkOut(actor, db, { now })).rejects.toThrow(
        /must check in before checking out/i,
      );
    },
  );

  it(
    "rejects check-out within 5 minutes of check-in and succeeds at >= 5 minutes",
    {
      timeout: 15000,
    },
    async () => {
      const { actor } = await makeEmployee({
        label: "min5",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });

      await checkIn(actor, db, {
        now: () => new Date("2026-12-08T03:00:00.000Z"),
      });

      await expect(
        checkOut(actor, db, {
          now: () => new Date("2026-12-08T03:04:59.000Z"),
        }),
      ).rejects.toThrow(/at least 5 minutes/i);

      const out = await checkOut(actor, db, {
        now: () => new Date("2026-12-08T03:05:00.000Z"),
      });
      expect(out.workedMinutes).toBe(5);
      expect(out.status).toBe(AttendanceStatus.HALF_DAY);
    },
  );

  it(
    "allows check-out after midnight on a regular shift via 16-hour open-record lookup",
    {
      timeout: 15000,
    },
    async () => {
      const { actor } = await makeEmployee({
        label: "latereg",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });

      // Check in 2026-12-08 09:00 Dhaka = 03:00 UTC
      const punchedIn = await checkIn(actor, db, {
        now: () => new Date("2026-12-08T03:00:00.000Z"),
      });
      expect(punchedIn.attendanceDate.toISOString()).toBe(
        "2026-12-08T00:00:00.000Z",
      );

      // Check out 2026-12-09 00:30 Dhaka = 2026-12-08T18:30:00Z (15.5h later, within 16h)
      const punchedOut = await checkOut(actor, db, {
        now: () => new Date("2026-12-08T18:30:00.000Z"),
      });
      expect(punchedOut.id).toBe(punchedIn.id);
      expect(punchedOut.workedMinutes).toBe(930);
      expect(punchedOut.status).toBe(AttendanceStatus.PRESENT);
    },
  );

  it(
    "supports cross-midnight shift check-in and post-midnight check-out anchored to shift start date",
    {
      timeout: 15000,
    },
    async () => {
      const { actor } = await makeEmployee({
        label: "night",
        shiftId: nightShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });

      // Check in 2026-12-09 01:00 Dhaka (post-midnight of Dec 8 22:00 shift) = 2026-12-08T19:00:00Z
      const punchedIn = await checkIn(actor, db, {
        now: () => new Date("2026-12-08T19:00:00.000Z"),
      });
      expect(punchedIn.attendanceDate.toISOString()).toBe(
        "2026-12-08T00:00:00.000Z",
      );
      expect(punchedIn.status).toBe(AttendanceStatus.LATE);
      expect(punchedIn.lateMinutes).toBe(180); // 22:00 -> 01:00 = 180 min

      // Check out 2026-12-09 06:10 Dhaka = 2026-12-09T00:10:00Z
      const punchedOut = await checkOut(actor, db, {
        now: () => new Date("2026-12-09T00:10:00.000Z"),
      });
      expect(punchedOut.id).toBe(punchedIn.id);
      expect(punchedOut.workedMinutes).toBe(310);
      expect(punchedOut.status).toBe(AttendanceStatus.LATE);
    },
  );

  it(
    "rejects check-in earlier than 3 hours before shift start with 'Check-in opens at HH:mm'",
    {
      timeout: 15000,
    },
    async () => {
      const { actor } = await makeEmployee({
        label: "early",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });

      // 05:59 Dhaka = 2026-12-07T23:59:00Z (shift opens at 06:00)
      await expect(
        checkIn(actor, db, {
          now: () => new Date("2026-12-07T23:59:00.000Z"),
        }),
      ).rejects.toThrow("Check-in opens at 06:00");
    },
  );

  it(
    "evaluates grace boundary: graceEnd -> PRESENT (0), +1s -> LATE (lateMinutes from shift start)",
    {
      timeout: 15000,
    },
    async () => {
      const { actor: onTimeActor } = await makeEmployee({
        label: "ontime",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });
      const { actor: lateActor } = await makeEmployee({
        label: "late1s",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });

      const onTime = await checkIn(onTimeActor, db, {
        now: () => new Date("2026-12-08T03:15:00.000Z"), // 09:15:00 Dhaka
      });
      expect(onTime.status).toBe(AttendanceStatus.PRESENT);
      expect(onTime.lateMinutes).toBe(0);

      const late = await checkIn(lateActor, db, {
        now: () => new Date("2026-12-08T03:15:01.000Z"), // 09:15:01 Dhaka
      });
      expect(late.status).toBe(AttendanceStatus.LATE);
      expect(late.lateMinutes).toBe(15);
    },
  );

  it(
    "marks working day as HALF_DAY when workedMinutes < half of shift duration",
    {
      timeout: 15000,
    },
    async () => {
      const { actor } = await makeEmployee({
        label: "halfday",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });

      await checkIn(actor, db, {
        now: () => new Date("2026-12-08T03:00:00.000Z"),
      });
      const out = await checkOut(actor, db, {
        now: () => new Date("2026-12-08T06:59:00.000Z"), // 239m < 240m
      });
      expect(out.workedMinutes).toBe(239);
      expect(out.status).toBe(AttendanceStatus.HALF_DAY);
    },
  );

  it(
    "records WEEKEND and HOLIDAY punches with 0 lateMinutes and preserves status on check-out",
    {
      timeout: 15000,
    },
    async () => {
      const holidayDate = parseDateOnlyToUtcMidnight("2026-12-16");
      createdHolidayDates.push(holidayDate);
      await db.publicHoliday.upsert({
        where: { date: holidayDate },
        update: { name: "Victory Day Test", isActive: true, year: 2026 },
        create: {
          name: "Victory Day Test",
          date: holidayDate,
          year: 2026,
          isActive: true,
        },
      });

      const { actor } = await makeEmployee({
        label: "wkndhol",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });

      // Friday 2026-12-11 10:00 Dhaka = 04:00 UTC -> WEEKEND
      const wkndIn = await checkIn(actor, db, {
        now: () => new Date("2026-12-11T04:00:00.000Z"),
      });
      expect(wkndIn.status).toBe(AttendanceStatus.WEEKEND);
      expect(wkndIn.lateMinutes).toBe(0);

      const wkndOut = await checkOut(actor, db, {
        now: () => new Date("2026-12-11T05:00:00.000Z"),
      });
      expect(wkndOut.status).toBe(AttendanceStatus.WEEKEND);
      expect(wkndOut.workedMinutes).toBe(60);

      // Wednesday 2026-12-16 10:00 Dhaka = 04:00 UTC -> HOLIDAY
      const holIn = await checkIn(actor, db, {
        now: () => new Date("2026-12-16T04:00:00.000Z"),
      });
      expect(holIn.status).toBe(AttendanceStatus.HOLIDAY);
      expect(holIn.lateMinutes).toBe(0);

      const holOut = await checkOut(actor, db, {
        now: () => new Date("2026-12-16T05:00:00.000Z"),
      });
      expect(holOut.status).toBe(AttendanceStatus.HOLIDAY);
    },
  );

  it(
    "rejects check-in for INACTIVE employees",
    { timeout: 15000 },
    async () => {
      const { actor } = await makeEmployee({
        label: "inactive",
        shiftId: regShiftId,
        status: EmployeeStatus.INACTIVE,
        tenures: [{ joiningDate: "2026-01-01", exitDate: "2026-11-30" }],
      });

      await expect(
        checkIn(actor, db, {
          now: () => new Date("2026-12-08T03:00:00.000Z"),
        }),
      ).rejects.toThrow(/Inactive employees/i);
    },
  );

  it(
    "rejects pre-joining check-in and checks EmploymentHistory tenure for rehired employees",
    {
      timeout: 15000,
    },
    async () => {
      const { actor } = await makeEmployee({
        label: "rehire",
        shiftId: regShiftId,
        tenures: [
          { joiningDate: "2026-01-01", exitDate: "2026-06-30" },
          { joiningDate: "2026-12-10", exitDate: null },
        ],
      });

      // Dec 8 is in the gap between tenures (before new joiningDate 2026-12-10)
      await expect(
        checkIn(actor, db, {
          now: () => new Date("2026-12-08T03:00:00.000Z"),
        }),
      ).rejects.toThrow(/before your joining date|active employment tenure/i);

      // Dec 10 is within the new tenure
      const ok = await checkIn(actor, db, {
        now: () => new Date("2026-12-10T03:00:00.000Z"),
      });
      expect(ok.status).toBe(AttendanceStatus.PRESENT);
    },
  );

  it("returns a clear error when a user without a linked Employee attempts check-in or check-out", async () => {
    const noEmpActor: AuthUser = {
      id: "user_no_emp",
      email: "sa@test.local",
      role: Role.SUPER_ADMIN,
      employeeId: null,
      departmentId: null,
      managerId: null,
      headedDepartmentIds: [],
    };

    await expect(
      checkIn(noEmpActor, db, {
        now: () => new Date("2026-12-08T03:00:00.000Z"),
      }),
    ).rejects.toThrow(/not linked to an employee profile/i);

    await expect(
      checkOut(noEmpActor, db, {
        now: () => new Date("2026-12-08T11:00:00.000Z"),
      }),
    ).rejects.toThrow(/not linked to an employee profile/i);
  });

  it("throws ForbiddenError (403) when actor lacks attendance:checkin permission", async () => {
    const { ForbiddenError } = await import("@/lib/errors");
    const invalidActor: AuthUser = {
      id: "user_bad",
      email: "bad@test.local",
      role: "NO_SUCH_ROLE" as Role,
      employeeId: "emp_x",
      departmentId: deptId,
      managerId: null,
      headedDepartmentIds: [],
    };

    await expect(
      checkIn(invalidActor, db, {
        now: () => new Date("2026-12-08T03:00:00.000Z"),
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await expect(
      checkOut(invalidActor, db, {
        now: () => new Date("2026-12-08T11:00:00.000Z"),
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it(
    "handles two simultaneous check-out calls on the same open record so exactly one succeeds",
    {
      timeout: 15000,
    },
    async () => {
      const { actor, employee } = await makeEmployee({
        label: "raceout",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });

      await checkIn(actor, db, {
        now: () => new Date("2026-12-08T03:00:00.000Z"),
      });

      const results = await Promise.allSettled([
        checkOut(actor, db, {
          now: () => new Date("2026-12-08T11:00:00.000Z"),
        }),
        checkOut(actor, db, {
          now: () => new Date("2026-12-08T11:05:00.000Z"),
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      if (rejected[0]?.status === "rejected") {
        expect((rejected[0].reason as Error).message).toMatch(
          /already checked out|must check in before checking out/i,
        );
      }

      const winner =
        fulfilled[0]?.status === "fulfilled" ? fulfilled[0].value : null;
      expect(winner).not.toBeNull();
      const persisted = await db.attendanceRecord.findUniqueOrThrow({
        where: {
          employeeId_attendanceDate: {
            employeeId: employee.id,
            attendanceDate: parseDateOnlyToUtcMidnight("2026-12-08"),
          },
        },
      });
      expect(persisted.checkOutAt?.toISOString()).toBe(
        winner!.checkOutAt?.toISOString(),
      );
      expect(persisted.workedMinutes).toBe(winner!.workedMinutes);
    },
  );

  it(
    "enforces 16-hour open-record boundary: 15h59m succeeds, 16h01m returns 'You must check in before checking out'",
    {
      timeout: 15000,
    },
    async () => {
      const { actor: withinActor } = await makeEmployee({
        label: "win1559",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });
      const { actor: expiredActor } = await makeEmployee({
        label: "win1601",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });

      await checkIn(withinActor, db, {
        now: () => new Date("2026-12-08T03:00:00.000Z"),
      });
      const okOut = await checkOut(withinActor, db, {
        now: () => new Date("2026-12-08T18:59:00.000Z"), // 15h 59m
      });
      expect(okOut.workedMinutes).toBe(959);

      await checkIn(expiredActor, db, {
        now: () => new Date("2026-12-08T03:00:00.000Z"),
      });
      await expect(
        checkOut(expiredActor, db, {
          now: () => new Date("2026-12-08T19:01:00.000Z"), // 16h 01m
        }),
      ).rejects.toThrow("You must check in before checking out.");
    },
  );

  it(
    "closes today's open record when yesterday's check-out was forgotten, leaving yesterday incomplete",
    {
      timeout: 15000,
    },
    async () => {
      const { actor, employee } = await makeEmployee({
        label: "mostrec",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });

      // Yesterday (Dec 7) check-in without check-out
      const yesterdayRec = await checkIn(actor, db, {
        now: () => new Date("2026-12-07T03:00:00.000Z"),
      });

      // Today (Dec 8) check-in + check-out
      const todayIn = await checkIn(actor, db, {
        now: () => new Date("2026-12-08T03:00:00.000Z"),
      });
      const todayOut = await checkOut(actor, db, {
        now: () => new Date("2026-12-08T11:00:00.000Z"),
      });

      expect(todayOut.id).toBe(todayIn.id);
      expect(todayOut.workedMinutes).toBe(480);

      const yesterdayAfter = await db.attendanceRecord.findUniqueOrThrow({
        where: { id: yesterdayRec.id },
      });
      expect(yesterdayAfter.checkOutAt).toBeNull();
      expect(yesterdayAfter.workedMinutes).toBe(0);
      expect(yesterdayAfter.employeeId).toBe(employee.id);
    },
  );

  it(
    "updates existing un-punched system rows (WEEKEND, HOLIDAY, ABSENT) on check-in instead of failing",
    {
      timeout: 15000,
    },
    async () => {
      const holidayDate = parseDateOnlyToUtcMidnight("2026-12-16");
      createdHolidayDates.push(holidayDate);
      await db.publicHoliday.upsert({
        where: { date: holidayDate },
        update: { name: "Victory Day Test", isActive: true, year: 2026 },
        create: {
          name: "Victory Day Test",
          date: holidayDate,
          year: 2026,
          isActive: true,
        },
      });

      const { actor, employee } = await makeEmployee({
        label: "sysrow",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });

      await db.attendanceRecord.createMany({
        data: [
          {
            employeeId: employee.id,
            shiftId: regShiftId,
            attendanceDate: parseDateOnlyToUtcMidnight("2026-12-08"),
            status: AttendanceStatus.ABSENT,
          },
          {
            employeeId: employee.id,
            shiftId: regShiftId,
            attendanceDate: parseDateOnlyToUtcMidnight("2026-12-11"),
            status: AttendanceStatus.WEEKEND,
          },
          {
            employeeId: employee.id,
            shiftId: regShiftId,
            attendanceDate: holidayDate,
            status: AttendanceStatus.HOLIDAY,
          },
        ],
      });

      // Late check-in over ABSENT system row -> LATE (20 min)
      const absentToLate = await checkIn(actor, db, {
        now: () => new Date("2026-12-08T03:20:00.000Z"),
      });
      expect(absentToLate.status).toBe(AttendanceStatus.LATE);
      expect(absentToLate.lateMinutes).toBe(20);

      // Check-in over WEEKEND system row -> WEEKEND (0 lateMinutes)
      const wknd = await checkIn(actor, db, {
        now: () => new Date("2026-12-11T04:00:00.000Z"),
      });
      expect(wknd.status).toBe(AttendanceStatus.WEEKEND);
      expect(wknd.lateMinutes).toBe(0);

      // Check-in over HOLIDAY system row -> HOLIDAY (0 lateMinutes)
      const hol = await checkIn(actor, db, {
        now: () => new Date("2026-12-16T04:00:00.000Z"),
      });
      expect(hol.status).toBe(AttendanceStatus.HOLIDAY);
      expect(hol.lateMinutes).toBe(0);
    },
  );

  it(
    "keeps LATE status after check-out when a late arrival works a full day",
    {
      timeout: 15000,
    },
    async () => {
      const { actor } = await makeEmployee({
        label: "latefull",
        shiftId: regShiftId,
        tenures: [{ joiningDate: "2026-01-01" }],
      });

      const inRec = await checkIn(actor, db, {
        now: () => new Date("2026-12-08T03:20:00.000Z"), // 09:20 Dhaka -> 20m late
      });
      expect(inRec.status).toBe(AttendanceStatus.LATE);

      const outRec = await checkOut(actor, db, {
        now: () => new Date("2026-12-08T11:30:00.000Z"), // 490m worked >= 240m
      });
      expect(outRec.status).toBe(AttendanceStatus.LATE);
      expect(outRec.lateMinutes).toBe(20);
      expect(outRec.workedMinutes).toBe(490);
    },
  );

  it(
    "allows check-in after a rehire even when previous tenure has attendance records",
    {
      timeout: 15000,
    },
    async () => {
      const { actor, employee } = await makeEmployee({
        label: "prevten",
        shiftId: regShiftId,
        tenures: [
          { joiningDate: "2026-01-01", exitDate: "2026-06-30" },
          { joiningDate: "2026-12-10", exitDate: null },
        ],
      });

      await db.attendanceRecord.create({
        data: {
          employeeId: employee.id,
          shiftId: regShiftId,
          attendanceDate: parseDateOnlyToUtcMidnight("2026-06-15"),
          status: AttendanceStatus.PRESENT,
          checkInAt: new Date("2026-06-15T03:00:00.000Z"),
          checkOutAt: new Date("2026-06-15T11:00:00.000Z"),
          workedMinutes: 480,
        },
      });

      const newTenurePunch = await checkIn(actor, db, {
        now: () => new Date("2026-12-10T03:00:00.000Z"),
      });
      expect(newTenurePunch.status).toBe(AttendanceStatus.PRESENT);
    },
  );
});
