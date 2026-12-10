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
import { ConflictError, ForbiddenError } from "@/lib/errors";
import { getTestPrisma } from "@/modules/auth/__tests__/test-db";
import type { AuthUser } from "@/modules/auth/scope";
import {
  checkIn,
  createPublicHoliday,
  finalizeAttendanceDay,
  finalizeAttendanceRange,
  getCompanyAttendance,
  getMyAttendance,
  getTeamAttendance,
  overrideAttendance,
  togglePublicHolidayArchive,
  updatePublicHoliday,
} from "@/modules/attendance/service";
import { parseDateOnlyToUtcMidnight } from "@/modules/attendance/time";

const db = getTestPrisma();
const runTag = crypto.randomBytes(4).toString("hex");

let deptAId: string;
let deptBId: string;
let deptHeadedId: string;
let desigId: string;
let friSatShiftId: string;
let sunMonShiftId: string;

let hrActor: AuthUser;
let managerActor: AuthUser;
let empInTeamActor: AuthUser;
let empHeadedActor: AuthUser;
let empOutsideTeamActor: AuthUser;
let altShiftEmpActor: AuthUser;

let empInTeamId: string;
let empHeadedId: string;
let empOutsideTeamId: string;
let altShiftEmpId: string;
let managerEmpId: string;
let exitedEmpId: string;
let rehiredEmpId: string;
let futureJoinerEmpId: string;

const createdEmployeeIds: string[] = [];
const createdUserIds: string[] = [];
const createdHolidayIds: string[] = [];

async function seedEmployee(opts: {
  label: string;
  departmentId: string;
  shiftId?: string;
  managerId?: string | null;
  headedDepartmentIds?: string[];
  role?: Role;
  status?: EmployeeStatus;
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

  const latest = opts.tenures[opts.tenures.length - 1]!;
  const employee = await db.employee.create({
    data: {
      userId: user.id,
      employeeCode: `A3-${runTag}-${opts.label}`.slice(0, 20),
      firstName: opts.label,
      lastName: "AdminTest",
      workEmail: user.emailNormalized,
      status: opts.status ?? EmployeeStatus.ACTIVE,
      employmentType: EmploymentType.PERMANENT,
      departmentId: opts.departmentId,
      designationId: desigId,
      managerId: opts.managerId ?? null,
      defaultShiftId: opts.shiftId ?? friSatShiftId,
      currentJoiningDate: parseDateOnlyToUtcMidnight(latest.joiningDate),
      nid: "1234567890",
      personalPhone: "+8801700000000",
      homeAddress: "Secret Address",
      baseSalary: "80000.00",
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
        departmentSnapshot: "Dept",
        designationSnapshot: "Desig",
      },
    });
  }

  const actor: AuthUser = {
    id: user.id,
    email: user.emailNormalized,
    role: user.role,
    employeeId: employee.id,
    departmentId: opts.departmentId,
    managerId: opts.managerId ?? null,
    headedDepartmentIds: opts.headedDepartmentIds ?? [],
  };

  return { user, employee, actor };
}

describe("attendance finalize, override, holidays, scope & summary integration (Neon test branch)", () => {
  beforeAll(async () => {
    const deptA = await db.department.create({
      data: {
        name: `A3 Dept A ${runTag}`,
        nameNormalized: `a3 dept a ${runTag}`,
        code: `A3A${runTag}`.toUpperCase().slice(0, 10),
      },
    });
    deptAId = deptA.id;

    const deptB = await db.department.create({
      data: {
        name: `A3 Dept B ${runTag}`,
        nameNormalized: `a3 dept b ${runTag}`,
        code: `A3B${runTag}`.toUpperCase().slice(0, 10),
      },
    });
    deptBId = deptB.id;

    const deptHeaded = await db.department.create({
      data: {
        name: `A3 Dept Headed ${runTag}`,
        nameNormalized: `a3 dept headed ${runTag}`,
        code: `A3H${runTag}`.toUpperCase().slice(0, 10),
      },
    });
    deptHeadedId = deptHeaded.id;

    const desig = await db.designation.create({
      data: {
        title: `A3 Desig ${runTag}`,
        titleNormalized: `a3 desig ${runTag}`,
      },
    });
    desigId = desig.id;

    const friSatShift = await db.shift.create({
      data: {
        name: `A3 Shift FriSat ${runTag}`,
        code: `A3FS_${runTag}`,
        type: ShiftType.REGULAR,
        startTime: "09:00",
        endTime: "17:00",
        isCrossMidnight: false,
        durationMinutes: 480,
        graceMinutes: 15,
        defaultOffDays: [5, 6],
      },
    });
    friSatShiftId = friSatShift.id;

    const sunMonShift = await db.shift.create({
      data: {
        name: `A3 Shift SunMon ${runTag}`,
        code: `A3SM_${runTag}`,
        type: ShiftType.ROSTER,
        startTime: "09:00",
        endTime: "17:00",
        isCrossMidnight: false,
        durationMinutes: 480,
        graceMinutes: 15,
        defaultOffDays: [0, 1],
      },
    });
    sunMonShiftId = sunMonShift.id;

    const hr = await seedEmployee({
      label: "hr",
      departmentId: deptAId,
      role: Role.HR_ADMIN,
      tenures: [{ joiningDate: "2026-01-01" }],
    });
    hrActor = hr.actor;

    const mgr = await seedEmployee({
      label: "mgr",
      departmentId: deptAId,
      role: Role.MANAGER,
      headedDepartmentIds: [deptHeadedId],
      tenures: [{ joiningDate: "2026-01-01" }],
    });
    managerActor = mgr.actor;
    managerEmpId = mgr.employee.id;

    await db.department.update({
      where: { id: deptHeadedId },
      data: { headEmployeeId: managerEmpId },
    });

    const teamEmp = await seedEmployee({
      label: "team",
      departmentId: deptAId,
      managerId: managerEmpId,
      tenures: [{ joiningDate: "2026-01-01" }],
    });
    empInTeamActor = teamEmp.actor;
    empInTeamId = teamEmp.employee.id;

    // Member of headed department (no direct managerId = managerEmpId)
    const headedEmp = await seedEmployee({
      label: "headed",
      departmentId: deptHeadedId,
      managerId: null,
      tenures: [{ joiningDate: "2026-01-01" }],
    });
    empHeadedActor = headedEmp.actor;
    empHeadedId = headedEmp.employee.id;

    const outEmp = await seedEmployee({
      label: "outsider",
      departmentId: deptBId,
      tenures: [{ joiningDate: "2026-01-01" }],
    });
    empOutsideTeamActor = outEmp.actor;
    empOutsideTeamId = outEmp.employee.id;

    // Employee on Sun/Mon off-days shift
    const altEmp = await seedEmployee({
      label: "altshift",
      departmentId: deptBId,
      shiftId: sunMonShiftId,
      tenures: [{ joiningDate: "2026-01-01" }],
    });
    altShiftEmpActor = altEmp.actor;
    altShiftEmpId = altEmp.employee.id;

    // Exited on 2026-12-07
    const exited = await seedEmployee({
      label: "exited",
      departmentId: deptAId,
      status: EmployeeStatus.INACTIVE,
      tenures: [{ joiningDate: "2026-01-01", exitDate: "2026-12-07" }],
    });
    exitedEmpId = exited.employee.id;

    // Rehired: tenure 1 ended 2026-06-30, tenure 2 starts 2026-12-10 (gap Dec 7-9)
    const rehired = await seedEmployee({
      label: "rehired",
      departmentId: deptAId,
      tenures: [
        { joiningDate: "2026-01-01", exitDate: "2026-06-30" },
        { joiningDate: "2026-12-10", exitDate: null },
      ],
    });
    rehiredEmpId = rehired.employee.id;

    // Future joiner starting 2026-12-15
    const joiner = await seedEmployee({
      label: "joiner",
      departmentId: deptAId,
      tenures: [{ joiningDate: "2026-12-15" }],
    });
    futureJoinerEmpId = joiner.employee.id;
  });

  afterAll(async () => {
    if (deptHeadedId) {
      await db.department.updateMany({
        where: { id: deptHeadedId },
        data: { headEmployeeId: null },
      });
    }
    if (createdHolidayIds.length > 0) {
      await db.publicHoliday.deleteMany({
        where: { id: { in: createdHolidayIds } },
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
    await db.department.deleteMany({
      where: { id: { in: [deptAId, deptBId, deptHeadedId].filter(Boolean) } },
    });
    if (desigId) {
      await db.designation.deleteMany({ where: { id: desigId } });
    }
    await db.shift.deleteMany({
      where: { id: { in: [friSatShiftId, sunMonShiftId].filter(Boolean) } },
    });
  });

  // --- Finalize Day & Range ---

  it(
    "finalizeAttendanceDay is idempotent (second run creates 0 rows)",
    {
      timeout: 15000,
    },
    async () => {
      const now = () => new Date("2026-12-08T04:00:00.000Z");
      const first = await finalizeAttendanceDay(
        hrActor,
        { date: "2026-12-07" },
        db,
        { now },
      );
      expect(first.createdCount).toBeGreaterThanOrEqual(6);

      const second = await finalizeAttendanceDay(
        hrActor,
        { date: "2026-12-07" },
        db,
        { now },
      );
      expect(second.createdCount).toBe(0);
    },
  );

  it(
    "finalizeAttendanceDay writes ATTENDANCE_DAY_FINALIZED audit entry with counts",
    {
      timeout: 15000,
    },
    async () => {
      const now = () => new Date("2026-12-09T04:00:00.000Z");
      await finalizeAttendanceDay(hrActor, { date: "2026-12-08" }, db, { now });

      const audit = await db.auditLog.findFirst({
        where: {
          actorId: hrActor.id,
          action: "ATTENDANCE_DAY_FINALIZED",
          entityId: "2026-12-08",
        },
        orderBy: { createdAt: "desc" },
      });
      expect(audit).not.toBeNull();
      expect(audit?.afterJson).toMatchObject({ date: "2026-12-08" });
    },
  );

  it(
    "finalizeAttendanceDay creates a row for an employee who exited on the target date and excludes post-exit dates",
    {
      timeout: 15000,
    },
    async () => {
      const onExitDate = await db.attendanceRecord.findUnique({
        where: {
          employeeId_attendanceDate: {
            employeeId: exitedEmpId,
            attendanceDate: parseDateOnlyToUtcMidnight("2026-12-07"),
          },
        },
      });
      expect(onExitDate?.status).toBe(AttendanceStatus.ABSENT);

      const postExitDate = await db.attendanceRecord.findUnique({
        where: {
          employeeId_attendanceDate: {
            employeeId: exitedEmpId,
            attendanceDate: parseDateOnlyToUtcMidnight("2026-12-08"),
          },
        },
      });
      expect(postExitDate).toBeNull();
    },
  );

  it(
    "finalizeAttendanceDay creates no rows during the gap between rehire tenures",
    {
      timeout: 15000,
    },
    async () => {
      const gapRecord = await db.attendanceRecord.findUnique({
        where: {
          employeeId_attendanceDate: {
            employeeId: rehiredEmpId,
            attendanceDate: parseDateOnlyToUtcMidnight("2026-12-07"),
          },
        },
      });
      expect(gapRecord).toBeNull();
    },
  );

  it(
    "finalizeAttendanceDay does not create rows before an employee's joiningDate",
    {
      timeout: 15000,
    },
    async () => {
      const preJoinRecord = await db.attendanceRecord.findUnique({
        where: {
          employeeId_attendanceDate: {
            employeeId: futureJoinerEmpId,
            attendanceDate: parseDateOnlyToUtcMidnight("2026-12-07"),
          },
        },
      });
      expect(preJoinRecord).toBeNull();
    },
  );

  it(
    "finalizeAttendanceDay never overwrites existing punched, overridden, or already finalized rows",
    {
      timeout: 15000,
    },
    async () => {
      const dateStr = "2026-12-09";
      const dateUtc = parseDateOnlyToUtcMidnight(dateStr);

      // 1) Punched row
      await checkIn(empInTeamActor, db, {
        now: () => new Date("2026-12-09T03:00:00.000Z"),
      });
      // 2) Overridden row
      await overrideAttendance(
        hrActor,
        {
          employeeId: empHeadedId,
          attendanceDate: dateStr,
          status: AttendanceStatus.HALF_DAY,
          checkInAt: new Date("2026-12-09T03:00:00.000Z"),
          checkOutAt: new Date("2026-12-09T06:00:00.000Z"),
          overrideReason: "Verified half day medical leave",
        },
        db,
        { now: () => new Date("2026-12-10T04:00:00.000Z") },
      );

      // Finalize once, then re-finalize
      await finalizeAttendanceDay(hrActor, { date: dateStr }, db, {
        now: () => new Date("2026-12-10T04:00:00.000Z"),
      });
      await finalizeAttendanceDay(hrActor, { date: dateStr }, db, {
        now: () => new Date("2026-12-10T04:00:00.000Z"),
      });

      const punched = await db.attendanceRecord.findUniqueOrThrow({
        where: {
          employeeId_attendanceDate: {
            employeeId: empInTeamId,
            attendanceDate: dateUtc,
          },
        },
      });
      expect(punched.status).toBe(AttendanceStatus.PRESENT);

      const overridden = await db.attendanceRecord.findUniqueOrThrow({
        where: {
          employeeId_attendanceDate: {
            employeeId: empHeadedId,
            attendanceDate: dateUtc,
          },
        },
      });
      expect(overridden.status).toBe(AttendanceStatus.HALF_DAY);
      expect(overridden.isOverridden).toBe(true);
    },
  );

  it(
    "finalizeAttendanceDay rejects today and future dates",
    {
      timeout: 15000,
    },
    async () => {
      const now = () => new Date("2026-12-08T04:00:00.000Z");

      await expect(
        finalizeAttendanceDay(hrActor, { date: "2026-12-08" }, db, { now }),
      ).rejects.toThrow(/today or a future date/i);

      await expect(
        finalizeAttendanceDay(hrActor, { date: "2026-12-09" }, db, { now }),
      ).rejects.toThrow(/today or a future date/i);
    },
  );

  it(
    "finalizeAttendanceRange fills missed days and enforces the 31-day limit in the service",
    {
      timeout: 15000,
    },
    async () => {
      const now = () => new Date("2026-12-08T04:00:00.000Z");

      await expect(
        finalizeAttendanceRange(
          hrActor,
          { fromDate: "2026-11-01", toDate: "2026-12-05" }, // 35 days
          db,
          { now },
        ),
      ).rejects.toThrow(/31 days/i);

      const rangeRes = await finalizeAttendanceRange(
        hrActor,
        { fromDate: "2026-12-05", toDate: "2026-12-06" },
        db,
        { now },
      );
      expect(rangeRes.days).toHaveLength(2);
    },
  );

  // --- Public Holidays & Recompute ---

  it(
    "createPublicHoliday enforces unique date and writes PUBLIC_HOLIDAY_CREATED audit entry",
    {
      timeout: 15000,
    },
    async () => {
      const dateStr = "2026-12-26";
      const created = await createPublicHoliday(
        hrActor,
        { name: `Unique Holiday ${runTag}`, date: dateStr, isLunar: false },
        db,
      );
      createdHolidayIds.push(created.holiday.id);

      await expect(
        createPublicHoliday(
          hrActor,
          { name: `Dup Holiday ${runTag}`, date: dateStr, isLunar: false },
          db,
        ),
      ).rejects.toBeInstanceOf(ConflictError);

      const audit = await db.auditLog.findFirst({
        where: {
          actorId: hrActor.id,
          action: "PUBLIC_HOLIDAY_CREATED",
          entityId: created.holiday.id,
        },
      });
      expect(audit).not.toBeNull();
    },
  );

  it(
    "createPublicHoliday converts un-punched ABSENT rows to HOLIDAY and logs recomputedCount",
    {
      timeout: 15000,
    },
    async () => {
      const dateStr = "2026-12-02";
      const dateUtc = parseDateOnlyToUtcMidnight(dateStr);
      const nowAfter = () => new Date("2026-12-08T04:00:00.000Z");

      await finalizeAttendanceDay(hrActor, { date: dateStr }, db, {
        now: nowAfter,
      });

      const before = await db.attendanceRecord.findUniqueOrThrow({
        where: {
          employeeId_attendanceDate: {
            employeeId: managerEmpId,
            attendanceDate: dateUtc,
          },
        },
      });
      expect(before.status).toBe(AttendanceStatus.ABSENT);

      const res = await createPublicHoliday(
        hrActor,
        { name: `Retro Dec 2 ${runTag}`, date: dateStr, isLunar: true },
        db,
      );
      createdHolidayIds.push(res.holiday.id);
      expect(res.recomputedCount).toBeGreaterThanOrEqual(1);

      const after = await db.attendanceRecord.findUniqueOrThrow({
        where: { id: before.id },
      });
      expect(after.status).toBe(AttendanceStatus.HOLIDAY);

      const audit = await db.auditLog.findFirst({
        where: {
          actorId: hrActor.id,
          action: "PUBLIC_HOLIDAY_CREATED",
          entityId: res.holiday.id,
        },
      });
      expect(
        (audit?.afterJson as Record<string, unknown>)?.recomputedCount,
      ).toBeGreaterThanOrEqual(1);
    },
  );

  it(
    "createPublicHoliday leaves punched and overridden rows untouched",
    {
      timeout: 15000,
    },
    async () => {
      const dateStr = "2026-12-04";
      const dateUtc = parseDateOnlyToUtcMidnight(dateStr);

      await checkIn(empInTeamActor, db, {
        now: () => new Date("2026-12-04T04:00:00.000Z"), // Fri weekend punch
      });
      await overrideAttendance(
        hrActor,
        {
          employeeId: empOutsideTeamId,
          attendanceDate: dateStr,
          status: AttendanceStatus.PRESENT,
          checkInAt: new Date("2026-12-04T03:00:00.000Z"),
          checkOutAt: new Date("2026-12-04T11:00:00.000Z"),
          overrideReason: "Special project deployment Friday work",
        },
        db,
        { now: () => new Date("2026-12-08T04:00:00.000Z") },
      );

      const hol = await createPublicHoliday(
        hrActor,
        { name: `Untouched Test ${runTag}`, date: dateStr, isLunar: false },
        db,
      );
      createdHolidayIds.push(hol.holiday.id);

      const punched = await db.attendanceRecord.findUniqueOrThrow({
        where: {
          employeeId_attendanceDate: {
            employeeId: empInTeamId,
            attendanceDate: dateUtc,
          },
        },
      });
      expect(punched.status).toBe(AttendanceStatus.WEEKEND);

      const overridden = await db.attendanceRecord.findUniqueOrThrow({
        where: {
          employeeId_attendanceDate: {
            employeeId: empOutsideTeamId,
            attendanceDate: dateUtc,
          },
        },
      });
      expect(overridden.status).toBe(AttendanceStatus.PRESENT);
      expect(overridden.isOverridden).toBe(true);
    },
  );

  it(
    "togglePublicHolidayArchive reverses un-punched HOLIDAY rows and writes PUBLIC_HOLIDAY_ARCHIVED audit entry",
    {
      timeout: 15000,
    },
    async () => {
      const dateStr = "2026-12-02";
      const hol = await db.publicHoliday.findUniqueOrThrow({
        where: { date: parseDateOnlyToUtcMidnight(dateStr) },
      });

      const archived = await togglePublicHolidayArchive(
        hrActor,
        { id: hol.id, isActive: false },
        db,
      );
      expect(archived.recomputedCount).toBeGreaterThanOrEqual(1);

      const mgrRow = await db.attendanceRecord.findUniqueOrThrow({
        where: {
          employeeId_attendanceDate: {
            employeeId: managerEmpId,
            attendanceDate: parseDateOnlyToUtcMidnight(dateStr),
          },
        },
      });
      expect(mgrRow.status).toBe(AttendanceStatus.ABSENT);

      const audit = await db.auditLog.findFirst({
        where: {
          actorId: hrActor.id,
          action: "PUBLIC_HOLIDAY_ARCHIVED",
          entityId: hol.id,
        },
      });
      expect(audit).not.toBeNull();
    },
  );

  it(
    "updatePublicHoliday date change recomputes both old and new dates and writes PUBLIC_HOLIDAY_UPDATED audit entry",
    {
      timeout: 15000,
    },
    async () => {
      const oldDateStr = "2026-12-22"; // Tue
      const newDateStr = "2026-12-23"; // Wed
      const nowAfter = () => new Date("2026-12-25T04:00:00.000Z");

      await finalizeAttendanceDay(hrActor, { date: oldDateStr }, db, {
        now: nowAfter,
      });
      await finalizeAttendanceDay(hrActor, { date: newDateStr }, db, {
        now: nowAfter,
      });

      const created = await createPublicHoliday(
        hrActor,
        { name: `Movable Eid ${runTag}`, date: oldDateStr, isLunar: true },
        db,
      );
      createdHolidayIds.push(created.holiday.id);

      const mgrOldBefore = await db.attendanceRecord.findUniqueOrThrow({
        where: {
          employeeId_attendanceDate: {
            employeeId: managerEmpId,
            attendanceDate: parseDateOnlyToUtcMidnight(oldDateStr),
          },
        },
      });
      expect(mgrOldBefore.status).toBe(AttendanceStatus.HOLIDAY);

      const updated = await updatePublicHoliday(
        hrActor,
        {
          id: created.holiday.id,
          name: `Movable Eid Shifted ${runTag}`,
          date: newDateStr,
          isLunar: true,
          notes: "Shifted by moon sighting",
        },
        db,
      );
      expect(updated.recomputedCount).toBeGreaterThanOrEqual(2);

      const mgrOldAfter = await db.attendanceRecord.findUniqueOrThrow({
        where: { id: mgrOldBefore.id },
      });
      expect(mgrOldAfter.status).toBe(AttendanceStatus.ABSENT);

      const mgrNewAfter = await db.attendanceRecord.findUniqueOrThrow({
        where: {
          employeeId_attendanceDate: {
            employeeId: managerEmpId,
            attendanceDate: parseDateOnlyToUtcMidnight(newDateStr),
          },
        },
      });
      expect(mgrNewAfter.status).toBe(AttendanceStatus.HOLIDAY);

      const audit = await db.auditLog.findFirst({
        where: {
          actorId: hrActor.id,
          action: "PUBLIC_HOLIDAY_UPDATED",
          entityId: created.holiday.id,
        },
      });
      expect(audit).not.toBeNull();
    },
  );

  it(
    "recompute respects each employee's own shift off-days (HOLIDAY -> WEEKEND vs ABSENT on reversal)",
    {
      timeout: 15000,
    },
    async () => {
      // 2026-12-14 is Monday: off-day for altShiftEmp (Sun/Mon), working day for managerEmp (Fri/Sat)
      const monStr = "2026-12-14";
      const monUtc = parseDateOnlyToUtcMidnight(monStr);

      await finalizeAttendanceDay(hrActor, { date: monStr }, db, {
        now: () => new Date("2026-12-20T04:00:00.000Z"),
      });

      const hol = await createPublicHoliday(
        hrActor,
        { name: `Monday Holiday ${runTag}`, date: monStr, isLunar: false },
        db,
      );
      createdHolidayIds.push(hol.holiday.id);

      // Both become HOLIDAY while active
      const altDuring = await db.attendanceRecord.findUniqueOrThrow({
        where: {
          employeeId_attendanceDate: {
            employeeId: altShiftEmpId,
            attendanceDate: monUtc,
          },
        },
      });
      expect(altDuring.status).toBe(AttendanceStatus.HOLIDAY);

      // Archive holiday -> altShiftEmp reverts to WEEKEND, managerEmp reverts to ABSENT
      await togglePublicHolidayArchive(
        hrActor,
        { id: hol.holiday.id, isActive: false },
        db,
      );

      const altAfter = await db.attendanceRecord.findUniqueOrThrow({
        where: { id: altDuring.id },
      });
      expect(altAfter.status).toBe(AttendanceStatus.WEEKEND);

      const mgrAfter = await db.attendanceRecord.findUniqueOrThrow({
        where: {
          employeeId_attendanceDate: {
            employeeId: managerEmpId,
            attendanceDate: monUtc,
          },
        },
      });
      expect(mgrAfter.status).toBe(AttendanceStatus.ABSENT);
    },
  );

  it(
    "rolls back holiday creation and recomputed rows atomically when a failure occurs before commit",
    {
      timeout: 15000,
    },
    async () => {
      const dateStr = "2026-12-15"; // Tuesday
      const dateUtc = parseDateOnlyToUtcMidnight(dateStr);
      await finalizeAttendanceDay(hrActor, { date: dateStr }, db, {
        now: () => new Date("2026-12-20T04:00:00.000Z"),
      });

      await expect(
        createPublicHoliday(
          hrActor,
          { name: `Rollback Holiday ${runTag}`, date: dateStr, isLunar: false },
          db,
          {
            beforeCommitHookForTest: () => {
              throw new Error("Simulated mid-transaction recompute failure");
            },
          },
        ),
      ).rejects.toThrow(/Simulated mid-transaction/);

      const persistedHol = await db.publicHoliday.findUnique({
        where: { date: dateUtc },
      });
      expect(persistedHol).toBeNull();

      const mgrRow = await db.attendanceRecord.findUniqueOrThrow({
        where: {
          employeeId_attendanceDate: {
            employeeId: managerEmpId,
            attendanceDate: dateUtc,
          },
        },
      });
      expect(mgrRow.status).toBe(AttendanceStatus.ABSENT);
    },
  );

  // --- Override Validations & Mutations ---

  it("overrideAttendance rejects self-override with ForbiddenError", async () => {
    await expect(
      overrideAttendance(
        hrActor,
        {
          employeeId: hrActor.employeeId!,
          attendanceDate: "2026-12-08",
          status: AttendanceStatus.PRESENT,
          checkInAt: new Date("2026-12-08T03:00:00.000Z"),
          checkOutAt: new Date("2026-12-08T11:00:00.000Z"),
          overrideReason: "Trying to override my own attendance",
        },
        db,
        { now: () => new Date("2026-12-08T12:00:00.000Z") },
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("overrideAttendance rejects future timestamps", async () => {
    await expect(
      overrideAttendance(
        hrActor,
        {
          employeeId: empInTeamId,
          attendanceDate: "2026-12-08",
          status: AttendanceStatus.PRESENT,
          checkInAt: new Date("2026-12-08T03:00:00.000Z"),
          checkOutAt: new Date("2026-12-08T13:00:00.000Z"),
          overrideReason: "Future timestamp should fail validation",
        },
        db,
        { now: () => new Date("2026-12-08T12:00:00.000Z") },
      ),
    ).rejects.toThrow(/future/i);
  });

  it("overrideAttendance rejects duration > 24 hours", async () => {
    await expect(
      overrideAttendance(
        hrActor,
        {
          employeeId: empInTeamId,
          attendanceDate: "2026-12-08",
          status: AttendanceStatus.PRESENT,
          checkInAt: new Date("2026-12-08T03:00:00.000Z"),
          checkOutAt: new Date("2026-12-09T03:01:00.000Z"),
          overrideReason: "Exceeding twenty four hours duration",
        },
        db,
        { now: () => new Date("2026-12-10T12:00:00.000Z") },
      ),
    ).rejects.toThrow(/24 hours/i);
  });

  it("overrideAttendance rejects reason shorter than 10 characters", async () => {
    await expect(
      overrideAttendance(
        hrActor,
        {
          employeeId: empInTeamId,
          attendanceDate: "2026-12-08",
          status: AttendanceStatus.PRESENT,
          overrideReason: "Too short",
        },
        db,
        { now: () => new Date("2026-12-10T12:00:00.000Z") },
      ),
    ).rejects.toThrow(/at least 10 characters/i);
  });

  it("overrideAttendance rejects timestamps outside the attendanceDate window", async () => {
    await expect(
      overrideAttendance(
        hrActor,
        {
          employeeId: empInTeamId,
          attendanceDate: "2026-12-08",
          status: AttendanceStatus.PRESENT,
          checkInAt: new Date("2026-12-06T03:00:00.000Z"),
          checkOutAt: new Date("2026-12-06T11:00:00.000Z"),
          overrideReason: "Out of window timestamp check",
        },
        db,
        { now: () => new Date("2026-12-10T12:00:00.000Z") },
      ),
    ).rejects.toThrow(/attendance date window/i);
  });

  it("overrideAttendance rejects dates before the employee's joining date (tenure-based)", async () => {
    await expect(
      overrideAttendance(
        hrActor,
        {
          employeeId: futureJoinerEmpId,
          attendanceDate: "2026-12-10",
          status: AttendanceStatus.PRESENT,
          checkInAt: new Date("2026-12-10T03:00:00.000Z"),
          checkOutAt: new Date("2026-12-10T11:00:00.000Z"),
          overrideReason: "Before joining date should fail",
        },
        db,
        { now: () => new Date("2026-12-20T12:00:00.000Z") },
      ),
    ).rejects.toThrow(/before joining date|active employment tenure/i);
  });

  it(
    "overrideAttendance creates a new record when none exists and writes ATTENDANCE_OVERRIDDEN before/after audit",
    {
      timeout: 15000,
    },
    async () => {
      const overridden = await overrideAttendance(
        hrActor,
        {
          employeeId: empInTeamId,
          attendanceDate: "2026-12-03",
          status: AttendanceStatus.LATE,
          checkInAt: new Date("2026-12-03T03:25:00.000Z"),
          checkOutAt: new Date("2026-12-03T11:25:00.000Z"),
          overrideReason: "Biometric terminal sync failure confirmed",
        },
        db,
        { now: () => new Date("2026-12-08T12:00:00.000Z") },
      );

      expect(overridden.isOverridden).toBe(true);
      expect(overridden.overriddenById).toBe(hrActor.id);
      expect(overridden.lateMinutes).toBe(25);
      expect(overridden.workedMinutes).toBe(480);

      const audit = await db.auditLog.findFirst({
        where: {
          actorId: hrActor.id,
          action: "ATTENDANCE_OVERRIDDEN",
          entityId: overridden.id,
        },
      });
      expect(audit?.beforeJson).toEqual({ nonexistent: true });
      expect(audit?.afterJson).toMatchObject({
        status: AttendanceStatus.LATE,
        lateMinutes: 25,
        workedMinutes: 480,
      });
    },
  );

  it(
    "overrideAttendance adds missing check-out to an incomplete record and recomputes workedMinutes and status",
    {
      timeout: 15000,
    },
    async () => {
      // Employee checks in at 03:00Z (09:00 Dhaka) on 2026-12-01 and forgets check-out
      const punched = await checkIn(empOutsideTeamActor, db, {
        now: () => new Date("2026-12-01T03:00:00.000Z"),
      });
      expect(punched.checkOutAt).toBeNull();

      const fixed = await overrideAttendance(
        hrActor,
        {
          employeeId: empOutsideTeamId,
          attendanceDate: "2026-12-01",
          status: AttendanceStatus.PRESENT,
          checkInAt: punched.checkInAt,
          checkOutAt: new Date("2026-12-01T11:30:00.000Z"), // 510 minutes
          overrideReason: "Added verified exit time from security log",
        },
        db,
        { now: () => new Date("2026-12-08T12:00:00.000Z") },
      );

      expect(fixed.id).toBe(punched.id);
      expect(fixed.workedMinutes).toBe(510);
      expect(fixed.status).toBe(AttendanceStatus.PRESENT);
      expect(fixed.isOverridden).toBe(true);
    },
  );

  // --- Scope, Pagination, Sensitive Fields & Summary ---

  it(
    "employee cannot read team attendance, company attendance, or another employee's attendance",
    {
      timeout: 15000,
    },
    async () => {
      const now = () => new Date("2026-12-08T12:00:00.000Z");

      await expect(
        getTeamAttendance(empInTeamActor, { month: "2026-12" }, db, { now }),
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        getTeamAttendance(
          empInTeamActor,
          { month: "2026-12", employeeId: empOutsideTeamId },
          db,
          { now },
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        getCompanyAttendance(empInTeamActor, {}, db, { now }),
      ).rejects.toBeInstanceOf(ForbiddenError);

      // getMyAttendance strictly returns only actor's own records
      const ownView = await getMyAttendance(
        empHeadedActor,
        { month: "2026-12" },
        db,
        { now },
      );
      expect(ownView.records.every((r) => r.employeeId === empHeadedId)).toBe(
        true,
      );
    },
  );

  it(
    "manager scope sees direct reports and headed-department members, excludes others, and is rejected from company view",
    {
      timeout: 15000,
    },
    async () => {
      const now = () => new Date("2026-12-08T12:00:00.000Z");

      const teamView = await getTeamAttendance(
        managerActor,
        { month: "2026-12" },
        db,
        { now },
      );
      const memberIds = teamView.members.map((m) => m.employee.id);
      expect(memberIds).toContain(empInTeamId);
      expect(memberIds).toContain(empHeadedId);
      expect(memberIds).not.toContain(empOutsideTeamId);

      await expect(
        getTeamAttendance(
          managerActor,
          { month: "2026-12", employeeId: empOutsideTeamId },
          db,
          { now },
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        getCompanyAttendance(managerActor, {}, db, { now }),
      ).rejects.toBeInstanceOf(ForbiddenError);
    },
  );

  it("getCompanyAttendance enforces the 92-day date range cap", async () => {
    await expect(
      getCompanyAttendance(
        hrActor,
        { from: "2026-01-01", to: "2026-04-03" },
        db,
        { now: () => new Date("2026-12-08T12:00:00.000Z") },
      ),
    ).rejects.toThrow(/92 days/);
  });

  it(
    "getCompanyAttendance returns deterministic pagination across pages (attendanceDate desc, id asc)",
    {
      timeout: 15000,
    },
    async () => {
      const now = () => new Date("2026-12-08T12:00:00.000Z");
      const page1 = await getCompanyAttendance(
        hrActor,
        { from: "2026-12-01", to: "2026-12-08", page: 1, pageSize: 2 },
        db,
        { now },
      );
      const page2 = await getCompanyAttendance(
        hrActor,
        { from: "2026-12-01", to: "2026-12-08", page: 2, pageSize: 2 },
        db,
        { now },
      );

      expect(page1.items).toHaveLength(2);
      expect(page2.items.length).toBeGreaterThanOrEqual(1);
      const page1Ids = new Set(page1.items.map((i) => i.id));
      for (const item of page2.items) {
        expect(page1Ids.has(item.id)).toBe(false);
      }
    },
  );

  it(
    "attendance read queries strip all sensitive employee PII and salary fields",
    {
      timeout: 15000,
    },
    async () => {
      const company = await getCompanyAttendance(
        hrActor,
        { from: "2026-12-01", to: "2026-12-08", page: 1, pageSize: 5 },
        db,
        { now: () => new Date("2026-12-08T12:00:00.000Z") },
      );
      const emp = company.items[0]?.employee as Record<string, unknown>;
      expect(emp).toBeDefined();
      expect(emp).not.toHaveProperty("nid");
      expect(emp).not.toHaveProperty("baseSalary");
      expect(emp).not.toHaveProperty("currency");
      expect(emp).not.toHaveProperty("personalPhone");
      expect(emp).not.toHaveProperty("personalEmail");
      expect(emp).not.toHaveProperty("homeAddress");
      expect(emp).not.toHaveProperty("emergencyContactName");
      expect(emp).not.toHaveProperty("emergencyContactPhone");
    },
  );

  it(
    "getMyAttendance computes monthly summary counts (including incompleteCount and totalWorkedHours) against hand-counted fixtures",
    {
      timeout: 15000,
    },
    async () => {
      // altShiftEmpActor has:
      // - 2026-12-01: check-in without check-out (incomplete, 0m) -> PRESENT
      // - 2026-12-02: finalized ABSENT -> HOLIDAY (via Dec 2 holiday) -> archived back to ABSENT
      // - 2026-12-05: finalized Saturday (working day on Sun/Mon shift) -> ABSENT
      // - 2026-12-06: finalized Sunday (off-day on Sun/Mon shift) -> WEEKEND
      // - 2026-12-07: finalized Monday (off-day on Sun/Mon shift) -> WEEKEND
      // - 2026-12-08: finalized Tuesday -> ABSENT
      // - 2026-12-09: finalized Wednesday -> ABSENT
      // - 2026-12-10: overridden PRESENT (480m = 8h)
      // - 2026-12-14: finalized Monday (off-day) -> WEEKEND
      // - 2026-12-15: finalized Tuesday -> ABSENT
      // - 2026-12-22: finalized Tuesday -> ABSENT
      // - 2026-12-23: HOLIDAY (from shifted holiday)
      await checkIn(altShiftEmpActor, db, {
        now: () => new Date("2026-12-01T03:00:00.000Z"),
      });
      await overrideAttendance(
        hrActor,
        {
          employeeId: altShiftEmpId,
          attendanceDate: "2026-12-10",
          status: AttendanceStatus.PRESENT,
          checkInAt: new Date("2026-12-10T03:00:00.000Z"),
          checkOutAt: new Date("2026-12-10T11:00:00.000Z"),
          overrideReason: "Verified manual entry for summary fixture",
        },
        db,
        { now: () => new Date("2026-12-25T04:00:00.000Z") },
      );

      const myView = await getMyAttendance(
        altShiftEmpActor,
        { month: "2026-12" },
        db,
        { now: () => new Date("2026-12-25T04:00:00.000Z") },
      );

      expect(myView.summary.present).toBe(2);
      expect(myView.summary.weekend).toBe(3);
      expect(myView.summary.absent).toBe(6);
      expect(myView.summary.holiday).toBe(1);
      expect(myView.summary.incompleteCount).toBe(1);
      expect(myView.summary.totalWorkedMinutes).toBe(480);
      expect(myView.summary.totalWorkedHours).toBe(8);
    },
  );

  it("getMyAttendance server payload contains no sensitive employee fields", async () => {
    const myView = await getMyAttendance(
      empInTeamActor,
      { month: "2026-12" },
      db,
      { now: () => new Date("2026-12-08T12:00:00.000Z") },
    );

    const serialized = JSON.stringify(myView);
    expect(serialized).not.toContain("1234567890");
    expect(serialized).not.toContain("+8801700000000");
    expect(serialized).not.toContain("Secret Address");
    expect(serialized).not.toContain("80000");
    expect(myView).not.toHaveProperty("nid");
    expect(myView).not.toHaveProperty("baseSalary");
  });

  // --- RBAC 403 ---

  it("throws ForbiddenError (403) for EMPLOYEE on finalize, override, and holiday write services", async () => {
    await expect(
      finalizeAttendanceDay(empInTeamActor, { date: "2026-12-07" }, db),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await expect(
      overrideAttendance(
        empInTeamActor,
        {
          employeeId: empOutsideTeamId,
          attendanceDate: "2026-12-07",
          status: AttendanceStatus.PRESENT,
          overrideReason: "Unauthorized employee attempt",
        },
        db,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await expect(
      createPublicHoliday(
        empInTeamActor,
        { name: "Unauthorized Holiday", date: "2026-12-28", isLunar: false },
        db,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("throws ForbiddenError (403) for MANAGER on finalize, override, and holiday write services", async () => {
    await expect(
      finalizeAttendanceDay(managerActor, { date: "2026-12-07" }, db),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await expect(
      overrideAttendance(
        managerActor,
        {
          employeeId: empOutsideTeamId,
          attendanceDate: "2026-12-07",
          status: AttendanceStatus.PRESENT,
          overrideReason: "Unauthorized manager attempt",
        },
        db,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await expect(
      createPublicHoliday(
        managerActor,
        { name: "Unauthorized Holiday", date: "2026-12-28", isLunar: false },
        db,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
