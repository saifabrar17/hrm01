import {
  AttendanceStatus,
  EmployeeStatus,
  LeaveRequestStatus,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { writeAuditLog } from "@/lib/audit";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { serializableTransaction } from "@/lib/transaction";
import { hasPermission } from "@/modules/auth/permissions";
import {
  getAccessScope,
  isInManagersTeam,
  type AuthUser,
} from "@/modules/auth/scope";
import {
  companyAttendanceQuerySchema,
  createPublicHolidaySchema,
  finalizeAttendanceSchema,
  myAttendanceQuerySchema,
  overrideAttendanceSchema,
  publicHolidayListQuerySchema,
  teamAttendanceQuerySchema,
  togglePublicHolidayArchiveSchema,
  updatePublicHolidaySchema,
  type CompanyAttendanceQuery,
  type CreatePublicHolidayInput,
  type FinalizeAttendanceInput,
  type MyAttendanceQuery,
  type OverrideAttendanceInput,
  type TeamAttendanceQuery,
  type UpdatePublicHolidayInput,
} from "@/modules/attendance/schemas";
import {
  addDaysToDateString,
  calculateLateStatusAndMinutes,
  calculateWorkedMinutes,
  countDaysInclusive,
  deriveCheckOutStatus,
  getDhakaDayOfWeek,
  getMonthDateRange,
  getShiftWindowUtc,
  MAX_COMPANY_RANGE_DAYS,
  MIN_CHECKOUT_MINUTES,
  MS_PER_HOUR,
  MS_PER_MINUTE,
  OPEN_RECORD_LOOKBACK_HOURS,
  parseDateOnlyToUtcMidnight,
  resolveCheckInAttendanceDate,
  toDhakaDateString,
  toDhakaTimeString,
  type ShiftTimingInput,
} from "@/modules/attendance/time";
import {
  addAttendanceStatusChange,
  classifyUnpunchedAttendance,
  getRemainingShiftWindow,
  getWorkingLeaveSlots,
  halvesBy,
  unpunchedSystemAttendance,
  updateSystemAttendanceStatuses,
} from "@/modules/attendance/leave-coverage";
import { derivePunchCardState } from "@/modules/attendance/punch-state";

export interface ClockOptions {
  now?: () => Date;
}

export interface AttendanceMonthlySummary {
  present: number;
  late: number;
  halfDay: number;
  absent: number;
  onLeave: number;
  weekend: number;
  holiday: number;
  incompleteCount: number;
  totalWorkedMinutes: number;
  totalWorkedHours: number;
}

const ATTENDANCE_EMPLOYEE_SELECT = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  departmentId: true,
  managerId: true,
  department: {
    select: {
      id: true,
      name: true,
    },
  },
  designation: {
    select: {
      id: true,
      title: true,
    },
  },
} as const;

const ATTENDANCE_SHIFT_SELECT = {
  id: true,
  name: true,
  code: true,
  startTime: true,
  endTime: true,
  isCrossMidnight: true,
  durationMinutes: true,
  graceMinutes: true,
  defaultOffDays: true,
} as const;

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

function emptyMonthlySummary(): AttendanceMonthlySummary {
  return {
    present: 0,
    late: 0,
    halfDay: 0,
    absent: 0,
    onLeave: 0,
    weekend: 0,
    holiday: 0,
    incompleteCount: 0,
    totalWorkedMinutes: 0,
    totalWorkedHours: 0,
  };
}

export function isIncompleteAttendanceRecord(
  record: {
    checkInAt: Date | null;
    checkOutAt: Date | null;
    attendanceDate: Date;
    shift: ShiftTimingInput;
  },
  nowUtc: Date,
): boolean {
  if (!record.checkInAt || record.checkOutAt) {
    return false;
  }
  const window = getShiftWindowUtc(
    toDhakaDateString(record.attendanceDate),
    record.shift,
  );
  return nowUtc.getTime() > window.endUtc.getTime();
}

export function computeMonthlySummary(
  records: Array<{
    status: AttendanceStatus;
    workedMinutes: number;
    checkInAt: Date | null;
    checkOutAt: Date | null;
    attendanceDate: Date;
    shift: ShiftTimingInput;
  }>,
  nowUtc: Date,
): AttendanceMonthlySummary {
  const summary = emptyMonthlySummary();

  for (const record of records) {
    switch (record.status) {
      case AttendanceStatus.PRESENT:
        summary.present += 1;
        break;
      case AttendanceStatus.LATE:
        summary.late += 1;
        break;
      case AttendanceStatus.HALF_DAY:
        summary.halfDay += 1;
        break;
      case AttendanceStatus.ABSENT:
        summary.absent += 1;
        break;
      case AttendanceStatus.ON_LEAVE:
        summary.onLeave += 1;
        break;
      case AttendanceStatus.WEEKEND:
        summary.weekend += 1;
        break;
      case AttendanceStatus.HOLIDAY:
        summary.holiday += 1;
        break;
    }

    if (isIncompleteAttendanceRecord(record, nowUtc)) {
      summary.incompleteCount += 1;
    }

    summary.totalWorkedMinutes += record.workedMinutes;
  }

  summary.totalWorkedHours =
    Math.round((summary.totalWorkedMinutes / 60) * 100) / 100;

  return summary;
}

/**
 * Records a web check-in for the authenticated active employee using server time.
 * Enforces EmploymentHistory tenure bounds, 3-hour earliest window, and P2002 uniqueness.
 */
export async function checkIn(
  actor: AuthUser,
  db: PrismaClient = prisma,
  options?: ClockOptions,
) {
  if (!hasPermission(actor.role, "attendance:checkin")) {
    throw new ForbiddenError();
  }

  const { employeeId } = actor;
  if (!employeeId) {
    throw new ValidationError(
      "Your account is not linked to an employee profile, so web check-in is unavailable.",
    );
  }

  const nowUtc = (options?.now ?? (() => new Date()))();

  return serializableTransaction(
    db,
    async (tx) => {
      const employee = await tx.employee.findUnique({
        where: { id: employeeId },
        include: { defaultShift: true },
      });

      if (!employee) {
        throw new ValidationError("Employee profile not found.");
      }

      if (employee.status !== EmployeeStatus.ACTIVE) {
        throw new ForbiddenError("Inactive employees cannot check in.");
      }

      const shift = employee.defaultShift;
      const attendanceDateStr = resolveCheckInAttendanceDate(nowUtc, shift);
      const attendanceDate = parseDateOnlyToUtcMidnight(attendanceDateStr);

      // Determine employment eligibility on attendanceDate from EmploymentHistory
      const activeTenure = await tx.employmentHistory.findFirst({
        where: {
          employeeId: employee.id,
          joiningDate: { lte: attendanceDate },
          OR: [{ exitDate: null }, { exitDate: { gte: attendanceDate } }],
        },
      });

      if (!activeTenure) {
        throw new ValidationError(
          "Cannot check in before your joining date or outside an active employment tenure.",
        );
      }

      const holiday = await tx.publicHoliday.findFirst({
        where: { date: attendanceDate, isActive: true },
        select: { id: true },
      });

      const isHoliday = Boolean(holiday);
      const isWeekend =
        !isHoliday &&
        shift.defaultOffDays.includes(getDhakaDayOfWeek(attendanceDateStr));

      const isOffDayOrHoliday = isHoliday || isWeekend;
      const slots = isOffDayOrHoliday
        ? []
        : await getWorkingLeaveSlots(tx, [attendanceDate], [employee.id]);
      const coverage = new Set(slots.map(({ half }) => half));
      if (coverage.size === 2)
        throw new ValidationError("You have approved leave for this shift.");
      const shiftWindow = getRemainingShiftWindow(
        attendanceDateStr,
        shift,
        coverage,
      );
      if (nowUtc.getTime() < shiftWindow.earliestCheckInUtc.getTime()) {
        throw new ValidationError(
          `Check-in opens at ${toDhakaTimeString(shiftWindow.earliestCheckInUtc)}`,
        );
      }
      if (
        coverage.size === 1 &&
        nowUtc.getTime() >= shiftWindow.endUtc.getTime()
      ) {
        throw new ValidationError("The working half of your shift has ended.");
      }

      const { isLate, lateMinutes } = calculateLateStatusAndMinutes(
        nowUtc,
        shiftWindow,
        isOffDayOrHoliday,
      );

      const status = isHoliday
        ? AttendanceStatus.HOLIDAY
        : isWeekend
          ? AttendanceStatus.WEEKEND
          : isLate
            ? AttendanceStatus.LATE
            : AttendanceStatus.PRESENT;

      const existing = await tx.attendanceRecord.findUnique({
        where: {
          employeeId_attendanceDate: {
            employeeId: employee.id,
            attendanceDate,
          },
        },
      });

      if (existing) {
        if (existing.isOverridden) {
          throw new ConflictError(
            "HR has already adjusted this attendance record.",
          );
        }
        if (existing.checkInAt !== null) {
          throw new ConflictError(
            "You have already checked in for this shift date.",
          );
        }

        const updated = await tx.attendanceRecord.updateMany({
          where: { id: existing.id, checkInAt: null, isOverridden: false },
          data: {
            shiftId: shift.id,
            checkInAt: nowUtc,
            status,
            lateMinutes,
          },
        });

        if (updated.count === 0) {
          throw new ConflictError(
            "You have already checked in for this shift date.",
          );
        }

        return tx.attendanceRecord.findUniqueOrThrow({
          where: { id: existing.id },
        });
      }

      try {
        return await tx.attendanceRecord.create({
          data: {
            employeeId: employee.id,
            shiftId: shift.id,
            attendanceDate,
            checkInAt: nowUtc,
            status,
            lateMinutes,
            workedMinutes: 0,
          },
        });
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new ConflictError(
            "You have already checked in for this shift date.",
          );
        }
        throw error;
      }
    },
    { timeout: 15_000 },
  );
}

/**
 * Records a web check-out by finding the employee's most recent open AttendanceRecord
 * (checkOutAt null, checkInAt within the last 16 hours) and applying a conditional update.
 */
export async function checkOut(
  actor: AuthUser,
  db: PrismaClient = prisma,
  options?: ClockOptions,
) {
  if (!hasPermission(actor.role, "attendance:checkin")) {
    throw new ForbiddenError();
  }

  const { employeeId } = actor;
  if (!employeeId) {
    throw new ValidationError(
      "Your account is not linked to an employee profile, so web check-out is unavailable.",
    );
  }

  const nowUtc = (options?.now ?? (() => new Date()))();

  return serializableTransaction(
    db,
    async (tx) => {
      const employee = await tx.employee.findUnique({
        where: { id: employeeId },
        select: { id: true, status: true },
      });

      if (!employee) {
        throw new ValidationError("Employee profile not found.");
      }

      if (employee.status !== EmployeeStatus.ACTIVE) {
        throw new ForbiddenError("Inactive employees cannot check out.");
      }

      const lookbackStart = new Date(
        nowUtc.getTime() - OPEN_RECORD_LOOKBACK_HOURS * MS_PER_HOUR,
      );

      const openRecord = await tx.attendanceRecord.findFirst({
        where: {
          employeeId: employee.id,
          checkOutAt: null,
          checkInAt: {
            not: null,
            gte: lookbackStart,
            lte: nowUtc,
          },
        },
        include: { shift: true },
        orderBy: { checkInAt: "desc" },
      });

      if (!openRecord || !openRecord.checkInAt) {
        throw new ValidationError("You must check in before checking out.");
      }
      if (openRecord.isOverridden) {
        throw new ConflictError(
          "HR has already adjusted this attendance record.",
        );
      }

      if (
        nowUtc.getTime() - openRecord.checkInAt.getTime() <
        MIN_CHECKOUT_MINUTES * MS_PER_MINUTE
      ) {
        throw new ValidationError(
          `You can check out at least ${MIN_CHECKOUT_MINUTES} minutes after checking in.`,
        );
      }

      const workedMinutes = calculateWorkedMinutes(
        openRecord.checkInAt,
        nowUtc,
      );
      const offDay =
        openRecord.status === AttendanceStatus.HOLIDAY ||
        openRecord.status === AttendanceStatus.WEEKEND;
      const slots = offDay
        ? []
        : await getWorkingLeaveSlots(
            tx,
            [openRecord.attendanceDate],
            [employee.id],
          );
      const coverage = new Set(slots.map(({ half }) => half));
      const halfDay = coverage.size === 1;
      const window = halfDay
        ? getRemainingShiftWindow(
            toDhakaDateString(openRecord.attendanceDate),
            openRecord.shift,
            coverage,
          )
        : null;
      const late = window
        ? calculateLateStatusAndMinutes(openRecord.checkInAt, window, false)
        : null;
      const isLate =
        late?.isLate ??
        (openRecord.status === AttendanceStatus.LATE ||
          openRecord.lateMinutes > 0);
      const workedForStatus = window
        ? calculateWorkedMinutes(
            new Date(
              Math.max(
                openRecord.checkInAt.getTime(),
                window.startUtc.getTime(),
              ),
            ),
            new Date(Math.min(nowUtc.getTime(), window.endUtc.getTime())),
          )
        : workedMinutes;

      const nextStatus = deriveCheckOutStatus({
        currentStatus: openRecord.status,
        isLate,
        workedMinutes: workedForStatus,
        shiftDurationMinutes:
          window?.durationMinutes ?? openRecord.shift.durationMinutes,
      });

      const updated = await tx.attendanceRecord.updateMany({
        where: {
          id: openRecord.id,
          checkInAt: openRecord.checkInAt,
          checkOutAt: null,
          isOverridden: false,
        },
        data: {
          checkOutAt: nowUtc,
          workedMinutes,
          ...(late ? { lateMinutes: late.lateMinutes } : {}),
          status: nextStatus,
        },
      });

      if (updated.count === 0) {
        throw new ConflictError("You have already checked out for this shift.");
      }

      return tx.attendanceRecord.findUniqueOrThrow({
        where: { id: openRecord.id },
      });
    },
    { timeout: 15_000 },
  );
}

async function finalizeSingleDayTx(
  tx: Prisma.TransactionClient,
  targetDateStr: string,
  actorId: string | null,
) {
  // TODO(payroll): reject if targetDateStr falls in a payroll-locked period.
  const targetDate = parseDateOnlyToUtcMidnight(targetDateStr);

  const tenures = await tx.employmentHistory.findMany({
    where: {
      joiningDate: { lte: targetDate },
      OR: [{ exitDate: null }, { exitDate: { gte: targetDate } }],
    },
    select: {
      employeeId: true,
      employee: {
        select: {
          defaultShiftId: true,
          defaultShift: {
            select: {
              defaultOffDays: true,
            },
          },
        },
      },
    },
  });

  const eligibleByEmployee = new Map<
    string,
    { defaultShiftId: string; defaultOffDays: number[] }
  >();
  for (const t of tenures) {
    eligibleByEmployee.set(t.employeeId, {
      defaultShiftId: t.employee.defaultShiftId,
      defaultOffDays: t.employee.defaultShift.defaultOffDays,
    });
  }

  if (eligibleByEmployee.size === 0) {
    await writeAuditLog(
      {
        actorId,
        action: "ATTENDANCE_DAY_FINALIZED",
        entityType: "AttendanceRecord",
        entityId: targetDateStr,
        afterJson: { date: targetDateStr, createdCount: 0, totalEligible: 0 },
      },
      tx,
    );
    return { date: targetDateStr, createdCount: 0 };
  }

  const employeeIds = [...eligibleByEmployee.keys()];
  const [existingRecords, holiday, slots] = await Promise.all([
    tx.attendanceRecord.findMany({
      where: { attendanceDate: targetDate, employeeId: { in: employeeIds } },
      select: {
        id: true,
        employeeId: true,
        status: true,
        checkInAt: true,
        checkOutAt: true,
        isOverridden: true,
        shift: { select: { defaultOffDays: true } },
      },
    }),
    tx.publicHoliday.findFirst({
      where: { date: targetDate, isActive: true },
      select: { id: true },
    }),
    getWorkingLeaveSlots(tx, [targetDate], employeeIds),
  ]);
  const existingByEmployee = new Map(
    existingRecords.map((row) => [row.employeeId, row]),
  );
  const coverage = halvesBy(slots, ({ employeeId }) => employeeId);
  const weekday = getDhakaDayOfWeek(targetDateStr);
  const changes = new Map<AttendanceStatus, string[]>();
  const rowsToCreate: Prisma.AttendanceRecordCreateManyInput[] = [];
  for (const [employeeId, info] of eligibleByEmployee) {
    const existing = existingByEmployee.get(employeeId);
    const status = classifyUnpunchedAttendance(
      Boolean(holiday),
      existing?.shift.defaultOffDays ?? info.defaultOffDays,
      weekday,
      coverage.get(employeeId),
    );
    if (!existing) {
      rowsToCreate.push({
        employeeId,
        shiftId: info.defaultShiftId,
        attendanceDate: targetDate,
        status,
      });
    } else if (
      !existing.checkInAt &&
      !existing.checkOutAt &&
      !existing.isOverridden &&
      status !== existing.status &&
      (status === AttendanceStatus.ON_LEAVE ||
        existing.status === AttendanceStatus.ON_LEAVE)
    ) {
      addAttendanceStatusChange(changes, status, existing.id);
    }
  }
  await updateSystemAttendanceStatuses(tx, changes);

  const created =
    rowsToCreate.length > 0
      ? await tx.attendanceRecord.createMany({
          data: rowsToCreate,
          skipDuplicates: true,
        })
      : { count: 0 };

  await writeAuditLog(
    {
      actorId,
      action: "ATTENDANCE_DAY_FINALIZED",
      entityType: "AttendanceRecord",
      entityId: targetDateStr,
      afterJson: {
        date: targetDateStr,
        createdCount: created.count,
        totalEligible: eligibleByEmployee.size,
      },
    },
    tx,
  );

  return { date: targetDateStr, createdCount: created.count };
}

/**
 * Idempotently generates ABSENT / WEEKEND / HOLIDAY records for a completed past day
 * using EmploymentHistory to determine employment on that date.
 */
export async function finalizeAttendanceDay(
  actor: AuthUser,
  rawInput?: { date?: string },
  db: PrismaClient = prisma,
  options?: ClockOptions,
) {
  if (!hasPermission(actor.role, "attendance:override")) {
    throw new ForbiddenError();
  }

  const parsed = finalizeAttendanceSchema.parse(rawInput ?? {});
  const nowUtc = (options?.now ?? (() => new Date()))();
  const todayDhaka = toDhakaDateString(nowUtc);
  const targetDateStr = parsed.date ?? addDaysToDateString(todayDhaka, -1);

  if (targetDateStr >= todayDhaka) {
    throw new ValidationError("Cannot finalize today or a future date.");
  }

  return serializableTransaction(
    db,
    (tx) => finalizeSingleDayTx(tx, targetDateStr, actor.id),
    { timeout: 15_000 },
  );
}

/**
 * Self-healing range finalization (up to 31 days per run) for missed days.
 */
export async function finalizeAttendanceRange(
  actor: AuthUser,
  rawInput: FinalizeAttendanceInput,
  db: PrismaClient = prisma,
  options?: ClockOptions,
) {
  if (!hasPermission(actor.role, "attendance:override")) {
    throw new ForbiddenError();
  }

  const parsed = finalizeAttendanceSchema.parse(rawInput);
  if (!parsed.fromDate || !parsed.toDate) {
    throw new ValidationError("Both fromDate and toDate are required.");
  }

  const nowUtc = (options?.now ?? (() => new Date()))();
  const todayDhaka = toDhakaDateString(nowUtc);

  if (parsed.toDate >= todayDhaka) {
    throw new ValidationError("Cannot finalize today or a future date.");
  }

  const fromDate = parsed.fromDate;
  const toDate = parsed.toDate;
  const totalDays = countDaysInclusive(fromDate, toDate);
  if (totalDays > 31) {
    throw new ValidationError(
      "Catch-up finalization range cannot exceed 31 days",
    );
  }

  return serializableTransaction(
    db,
    async (tx) => {
      const days: Array<{ date: string; createdCount: number }> = [];
      let totalCreatedCount = 0;

      for (let offset = 0; offset < totalDays; offset += 1) {
        const dateStr = addDaysToDateString(fromDate, offset);
        const res = await finalizeSingleDayTx(tx, dateStr, actor.id);
        days.push(res);
        totalCreatedCount += res.createdCount;
      }

      return {
        fromDate,
        toDate,
        totalCreatedCount,
        days,
      };
    },
    { timeout: 60_000 },
  );
}

/**
 * HR manual override for an employee's attendance record on a given date.
 */
export async function overrideAttendance(
  actor: AuthUser,
  rawInput: OverrideAttendanceInput,
  db: PrismaClient = prisma,
  options?: ClockOptions,
) {
  if (!hasPermission(actor.role, "attendance:override")) {
    throw new ForbiddenError();
  }

  const input = overrideAttendanceSchema.parse(rawInput);
  const nowUtc = (options?.now ?? (() => new Date()))();

  if (actor.employeeId && actor.employeeId === input.employeeId) {
    throw new ForbiddenError("You cannot override your own attendance record.");
  }

  // TODO(payroll): reject if input.attendanceDate falls in a payroll-locked period.

  const checkInAt = input.checkInAt ?? null;
  const checkOutAt = input.checkOutAt ?? null;

  if (
    (checkInAt && checkInAt.getTime() > nowUtc.getTime()) ||
    (checkOutAt && checkOutAt.getTime() > nowUtc.getTime())
  ) {
    throw new ValidationError("Override timestamps cannot be in the future.");
  }

  const attendanceDate = parseDateOnlyToUtcMidnight(input.attendanceDate);

  const employee = await db.employee.findUnique({
    where: { id: input.employeeId },
    include: { defaultShift: true },
  });

  if (!employee) {
    throw new NotFoundError("Employee not found.");
  }

  const activeTenure = await db.employmentHistory.findFirst({
    where: {
      employeeId: employee.id,
      joiningDate: { lte: attendanceDate },
      OR: [{ exitDate: null }, { exitDate: { gte: attendanceDate } }],
    },
  });

  if (!activeTenure) {
    throw new ValidationError(
      "Cannot override attendance before joining date or outside an active employment tenure.",
    );
  }

  const isOffDayOrHoliday =
    input.status === AttendanceStatus.WEEKEND ||
    input.status === AttendanceStatus.HOLIDAY ||
    input.status === AttendanceStatus.ON_LEAVE;

  const workedMinutes =
    checkInAt && checkOutAt ? calculateWorkedMinutes(checkInAt, checkOutAt) : 0;

  return serializableTransaction(db, async (tx) => {
    const existing = await tx.attendanceRecord.findUnique({
      where: {
        employeeId_attendanceDate: {
          employeeId: employee.id,
          attendanceDate,
        },
      },
      include: { shift: true },
    });
    const shift = existing?.shift ?? employee.defaultShift;
    const lateMinutes = checkInAt
      ? calculateLateStatusAndMinutes(
          checkInAt,
          getShiftWindowUtc(input.attendanceDate, shift),
          isOffDayOrHoliday,
        ).lateMinutes
      : 0;

    const beforeJson: Prisma.InputJsonValue = existing
      ? {
          status: existing.status,
          checkInAt: existing.checkInAt?.toISOString() ?? null,
          checkOutAt: existing.checkOutAt?.toISOString() ?? null,
          lateMinutes: existing.lateMinutes,
          workedMinutes: existing.workedMinutes,
          isOverridden: existing.isOverridden,
          overrideReason: existing.overrideReason,
        }
      : { nonexistent: true };

    const saved = await tx.attendanceRecord.upsert({
      where: {
        employeeId_attendanceDate: {
          employeeId: employee.id,
          attendanceDate,
        },
      },
      update: {
        checkInAt,
        checkOutAt,
        status: input.status,
        lateMinutes,
        workedMinutes,
        isOverridden: true,
        overrideReason: input.overrideReason,
        overriddenById: actor.id,
        overriddenAt: nowUtc,
      },
      create: {
        employeeId: employee.id,
        shiftId: employee.defaultShiftId,
        attendanceDate,
        checkInAt,
        checkOutAt,
        status: input.status,
        lateMinutes,
        workedMinutes,
        isOverridden: true,
        overrideReason: input.overrideReason,
        overriddenById: actor.id,
        overriddenAt: nowUtc,
      },
    });

    const afterJson: Prisma.InputJsonValue = {
      status: saved.status,
      checkInAt: saved.checkInAt?.toISOString() ?? null,
      checkOutAt: saved.checkOutAt?.toISOString() ?? null,
      lateMinutes: saved.lateMinutes,
      workedMinutes: saved.workedMinutes,
      isOverridden: saved.isOverridden,
      overrideReason: saved.overrideReason,
    };

    await writeAuditLog(
      {
        actorId: actor.id,
        action: "ATTENDANCE_OVERRIDDEN",
        entityType: "AttendanceRecord",
        entityId: saved.id,
        beforeJson,
        afterJson,
      },
      tx,
    );

    return saved;
  });
}

/**
 * Recomputes un-punched, non-overridden system rows for a date after holiday changes.
 */
async function recomputeSystemRowsForDate(
  tx: Prisma.TransactionClient,
  targetDateStr: string,
): Promise<number> {
  const targetDate = parseDateOnlyToUtcMidnight(targetDateStr);
  const holiday = await tx.publicHoliday.findFirst({
    where: { date: targetDate, isActive: true },
    select: { id: true },
  });
  const hasActiveHoliday = Boolean(holiday);
  const dayOfWeek = getDhakaDayOfWeek(targetDateStr);

  const systemRows = await tx.attendanceRecord.findMany({
    where: {
      attendanceDate: targetDate,
      ...unpunchedSystemAttendance,
    },
    select: {
      id: true,
      employeeId: true,
      status: true,
      shift: {
        select: {
          defaultOffDays: true,
        },
      },
    },
  });

  if (!systemRows.length) return 0;
  const slots = await getWorkingLeaveSlots(
    tx,
    [targetDate],
    systemRows.map(({ employeeId }) => employeeId),
  );
  const coverage = halvesBy(slots, ({ employeeId }) => employeeId);
  const changes = new Map<AttendanceStatus, string[]>();
  for (const row of systemRows) {
    const status = classifyUnpunchedAttendance(
      hasActiveHoliday,
      row.shift.defaultOffDays,
      dayOfWeek,
      coverage.get(row.employeeId),
    );
    if (row.status !== status)
      addAttendanceStatusChange(changes, status, row.id);
  }
  return updateSystemAttendanceStatuses(tx, changes);
}

async function flagLeaveForHolidayDates(
  tx: Prisma.TransactionClient,
  dates: Date[],
) {
  const flagged = await tx.leaveRequest.updateMany({
    where: {
      status: {
        in: [
          LeaveRequestStatus.PENDING_HR,
          LeaveRequestStatus.PENDING_MANAGER,
          LeaveRequestStatus.APPROVED,
        ],
      },
      recalculationRequired: false,
      OR: dates.map((date) => ({
        startDate: { lte: date },
        endDate: { gte: date },
      })),
    },
    data: { recalculationRequired: true },
  });
  return flagged.count;
}

export async function listPublicHolidays(
  actor: AuthUser,
  rawQuery?: { year?: number; includeArchived?: boolean },
  db: PrismaClient = prisma,
) {
  if (
    !hasPermission(actor.role, "attendance:read") &&
    !hasPermission(actor.role, "holidays:manage")
  ) {
    throw new ForbiddenError();
  }

  const query = publicHolidayListQuerySchema.parse(rawQuery ?? {});

  return db.publicHoliday.findMany({
    where: {
      ...(query.year ? { year: query.year } : {}),
      ...(query.includeArchived ? {} : { isActive: true }),
    },
    orderBy: [{ date: "asc" }, { id: "asc" }],
  });
}

export async function createPublicHoliday(
  actor: AuthUser,
  rawInput: CreatePublicHolidayInput,
  db: PrismaClient = prisma,
  options?: { beforeCommitHookForTest?: () => Promise<void> | void },
) {
  if (!hasPermission(actor.role, "holidays:manage")) {
    throw new ForbiddenError();
  }

  const input = createPublicHolidaySchema.parse(rawInput);
  const dateUtc = parseDateOnlyToUtcMidnight(input.date);
  const year = dateUtc.getUTCFullYear();

  try {
    return await serializableTransaction(db, async (tx) => {
      const created = await tx.publicHoliday.create({
        data: {
          name: input.name,
          date: dateUtc,
          year,
          isLunar: input.isLunar,
          notes: input.notes ?? null,
          isActive: true,
        },
      });

      const recomputedCount = await recomputeSystemRowsForDate(tx, input.date);
      const flaggedLeaveRequests = await flagLeaveForHolidayDates(tx, [
        dateUtc,
      ]);
      if (options?.beforeCommitHookForTest) {
        await options.beforeCommitHookForTest();
      }

      await writeAuditLog(
        {
          actorId: actor.id,
          action: "PUBLIC_HOLIDAY_CREATED",
          entityType: "PublicHoliday",
          entityId: created.id,
          afterJson: {
            name: created.name,
            date: input.date,
            isLunar: created.isLunar,
            recomputedCount,
            flaggedLeaveRequests,
          },
        },
        tx,
      );

      return { holiday: created, recomputedCount };
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError("A public holiday already exists on this date.");
    }
    throw error;
  }
}

export async function updatePublicHoliday(
  actor: AuthUser,
  rawInput: UpdatePublicHolidayInput,
  db: PrismaClient = prisma,
) {
  if (!hasPermission(actor.role, "holidays:manage")) {
    throw new ForbiddenError();
  }

  const input = updatePublicHolidaySchema.parse(rawInput);
  const newDateUtc = parseDateOnlyToUtcMidnight(input.date);
  const year = newDateUtc.getUTCFullYear();

  try {
    return await serializableTransaction(db, async (tx) => {
      const existing = await tx.publicHoliday.findUnique({
        where: { id: input.id },
      });
      if (!existing) {
        throw new NotFoundError("Public holiday not found.");
      }

      const oldDateStr = toDhakaDateString(existing.date);

      const updated = await tx.publicHoliday.update({
        where: { id: input.id },
        data: {
          name: input.name,
          date: newDateUtc,
          year,
          isLunar: input.isLunar,
          notes: input.notes ?? null,
        },
      });

      let recomputedCount = await recomputeSystemRowsForDate(tx, input.date);
      if (oldDateStr !== input.date) {
        recomputedCount += await recomputeSystemRowsForDate(tx, oldDateStr);
      }

      const flaggedLeaveRequests =
        existing.isActive && oldDateStr !== input.date
          ? await flagLeaveForHolidayDates(tx, [existing.date, newDateUtc])
          : 0;

      await writeAuditLog(
        {
          actorId: actor.id,
          action: "PUBLIC_HOLIDAY_UPDATED",
          entityType: "PublicHoliday",
          entityId: updated.id,
          beforeJson: {
            name: existing.name,
            date: oldDateStr,
            isLunar: existing.isLunar,
          },
          afterJson: {
            name: updated.name,
            date: input.date,
            isLunar: updated.isLunar,
            recomputedCount,
            flaggedLeaveRequests,
          },
        },
        tx,
      );

      return { holiday: updated, recomputedCount };
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError("A public holiday already exists on this date.");
    }
    throw error;
  }
}

export async function togglePublicHolidayArchive(
  actor: AuthUser,
  rawInput: { id: string; isActive: boolean },
  db: PrismaClient = prisma,
) {
  if (!hasPermission(actor.role, "holidays:manage")) {
    throw new ForbiddenError();
  }

  const input = togglePublicHolidayArchiveSchema.parse(rawInput);

  return serializableTransaction(db, async (tx) => {
    const existing = await tx.publicHoliday.findUnique({
      where: { id: input.id },
    });
    if (!existing) {
      throw new NotFoundError("Public holiday not found.");
    }

    const updated = await tx.publicHoliday.update({
      where: { id: input.id },
      data: { isActive: input.isActive },
    });

    const dateStr = toDhakaDateString(updated.date);
    const recomputedCount = await recomputeSystemRowsForDate(tx, dateStr);

    const flaggedLeaveRequests =
      existing.isActive !== updated.isActive
        ? await flagLeaveForHolidayDates(tx, [updated.date])
        : 0;

    await writeAuditLog(
      {
        actorId: actor.id,
        action: input.isActive
          ? "PUBLIC_HOLIDAY_UNARCHIVED"
          : "PUBLIC_HOLIDAY_ARCHIVED",
        entityType: "PublicHoliday",
        entityId: updated.id,
        beforeJson: { isActive: existing.isActive },
        afterJson: {
          isActive: updated.isActive,
          recomputedCount,
          flaggedLeaveRequests,
        },
      },
      tx,
    );

    return { holiday: updated, recomputedCount };
  });
}

export async function getMyAttendance(
  actor: AuthUser,
  rawQuery?: MyAttendanceQuery,
  db: PrismaClient = prisma,
  options?: ClockOptions,
) {
  if (!hasPermission(actor.role, "attendance:read")) {
    throw new ForbiddenError();
  }

  const parsed = myAttendanceQuerySchema.parse(rawQuery ?? {});
  const nowUtc = (options?.now ?? (() => new Date()))();
  const todayDateStr = toDhakaDateString(nowUtc);
  const month = parsed.month ?? todayDateStr.slice(0, 7);

  if (!actor.employeeId) {
    return {
      hasEmployeeProfile: false as const,
      month,
      todayDateStr,
      punchState: derivePunchCardState({
        hasEmployeeProfile: false,
        employeeStatus: null,
        shift: null,
        todayDateStr,
        todayRecord: null,
        openRecord: null,
        isHoliday: false,
        nowUtc,
      }),
      todayRecord: null,
      openRecord: null,
      records: [],
      summary: emptyMonthlySummary(),
    };
  }

  const { fromUtc, toUtc } = getMonthDateRange(month);
  const employee = await db.employee.findUnique({
    where: { id: actor.employeeId },
    select: {
      id: true,
      status: true,
      defaultShift: { select: ATTENDANCE_SHIFT_SELECT },
    },
  });

  if (!employee) {
    return {
      hasEmployeeProfile: false as const,
      month,
      todayDateStr,
      punchState: derivePunchCardState({
        hasEmployeeProfile: false,
        employeeStatus: null,
        shift: null,
        todayDateStr,
        todayRecord: null,
        openRecord: null,
        isHoliday: false,
        nowUtc,
      }),
      todayRecord: null,
      openRecord: null,
      records: [],
      summary: emptyMonthlySummary(),
    };
  }

  const records = await db.attendanceRecord.findMany({
    where: {
      employeeId: employee.id,
      attendanceDate: { gte: fromUtc, lte: toUtc },
    },
    include: {
      shift: { select: ATTENDANCE_SHIFT_SELECT },
    },
    orderBy: [{ attendanceDate: "asc" }, { id: "asc" }],
  });

  const lookbackStart = new Date(
    nowUtc.getTime() - OPEN_RECORD_LOOKBACK_HOURS * MS_PER_HOUR,
  );
  const openRecord = await db.attendanceRecord.findFirst({
    where: {
      employeeId: employee.id,
      checkOutAt: null,
      checkInAt: { not: null, gte: lookbackStart, lte: nowUtc },
    },
    include: { shift: { select: ATTENDANCE_SHIFT_SELECT } },
    orderBy: { checkInAt: "desc" },
  });

  const shiftTodayDateStr = resolveCheckInAttendanceDate(
    nowUtc,
    employee.defaultShift,
  );
  const shiftTodayDate = parseDateOnlyToUtcMidnight(shiftTodayDateStr);
  const [todayRecord, todayHoliday] = await Promise.all([
    db.attendanceRecord.findUnique({
      where: {
        employeeId_attendanceDate: {
          employeeId: employee.id,
          attendanceDate: shiftTodayDate,
        },
      },
      include: { shift: { select: ATTENDANCE_SHIFT_SELECT } },
    }),
    db.publicHoliday.findFirst({
      where: { date: shiftTodayDate, isActive: true },
      select: { id: true },
    }),
  ]);

  const punchState = derivePunchCardState({
    hasEmployeeProfile: true,
    employeeStatus: employee.status,
    shift: employee.defaultShift,
    todayDateStr: shiftTodayDateStr,
    todayRecord,
    openRecord,
    isHoliday: Boolean(todayHoliday),
    nowUtc,
  });

  return {
    hasEmployeeProfile: true as const,
    month,
    todayDateStr: shiftTodayDateStr,
    punchState,
    shift: employee.defaultShift,
    todayRecord,
    openRecord,
    records: records.map((r) => ({
      ...r,
      isIncomplete: isIncompleteAttendanceRecord(r, nowUtc),
    })),
    summary: computeMonthlySummary(records, nowUtc),
  };
}

export async function getTeamAttendance(
  actor: AuthUser,
  rawQuery?: Partial<TeamAttendanceQuery>,
  db: PrismaClient = prisma,
  options?: ClockOptions,
) {
  if (!hasPermission(actor.role, "attendance:read")) {
    throw new ForbiddenError();
  }

  const scope = getAccessScope(actor, "attendance");
  if (scope !== "team" && scope !== "all") {
    throw new ForbiddenError("Only managers and HR can view team attendance.");
  }

  const parsed = teamAttendanceQuerySchema.parse(rawQuery ?? {});
  const nowUtc = (options?.now ?? (() => new Date()))();
  const month = parsed.month ?? toDhakaDateString(nowUtc).slice(0, 7);
  const { fromUtc, toUtc } = getMonthDateRange(month);

  if (parsed.employeeId) {
    const target = await db.employee.findUnique({
      where: { id: parsed.employeeId },
      select: { id: true, departmentId: true, managerId: true },
    });
    if (!target) {
      throw new NotFoundError("Employee not found.");
    }
    if (scope === "team" && !isInManagersTeam(actor, target)) {
      throw new ForbiddenError(
        "You do not have permission to view this employee's attendance.",
      );
    }
  }

  const teamWhere: Prisma.EmployeeWhereInput =
    scope === "all"
      ? {
          status: EmployeeStatus.ACTIVE,
          ...(parsed.employeeId ? { id: parsed.employeeId } : {}),
        }
      : {
          status: EmployeeStatus.ACTIVE,
          ...(parsed.employeeId ? { id: parsed.employeeId } : {}),
          OR: [
            ...(actor.employeeId ? [{ managerId: actor.employeeId }] : []),
            ...(actor.headedDepartmentIds.length > 0
              ? [{ departmentId: { in: actor.headedDepartmentIds } }]
              : []),
          ],
        };

  if (
    scope === "team" &&
    !actor.employeeId &&
    actor.headedDepartmentIds.length === 0
  ) {
    return { month, members: [], records: [] };
  }

  const members = await db.employee.findMany({
    where: teamWhere,
    select: ATTENDANCE_EMPLOYEE_SELECT,
    orderBy: [{ employeeCode: "asc" }, { id: "asc" }],
  });

  const memberIds = members.map((m) => m.id);
  const records =
    memberIds.length > 0
      ? await db.attendanceRecord.findMany({
          where: {
            employeeId: { in: memberIds },
            attendanceDate: { gte: fromUtc, lte: toUtc },
          },
          include: {
            employee: { select: ATTENDANCE_EMPLOYEE_SELECT },
            shift: { select: ATTENDANCE_SHIFT_SELECT },
          },
          orderBy: [{ attendanceDate: "desc" }, { id: "asc" }],
        })
      : [];

  const recordsByEmployee = new Map<string, typeof records>();
  for (const r of records) {
    const list = recordsByEmployee.get(r.employeeId) ?? [];
    list.push(r);
    recordsByEmployee.set(r.employeeId, list);
  }

  return {
    month,
    members: members.map((m) => ({
      employee: m,
      summary: computeMonthlySummary(recordsByEmployee.get(m.id) ?? [], nowUtc),
    })),
    records: records.map((r) => ({
      ...r,
      isIncomplete: isIncompleteAttendanceRecord(r, nowUtc),
    })),
  };
}

export async function getCompanyAttendance(
  actor: AuthUser,
  rawQuery?: Partial<CompanyAttendanceQuery>,
  db: PrismaClient = prisma,
  options?: ClockOptions,
) {
  if (!hasPermission(actor.role, "attendance:read")) {
    throw new ForbiddenError();
  }

  const scope = getAccessScope(actor, "attendance");
  if (scope !== "all") {
    throw new ForbiddenError(
      "Only HR Admin and Super Admin can view company attendance.",
    );
  }

  const parsed = companyAttendanceQuerySchema.parse(rawQuery ?? {});
  const nowUtc = (options?.now ?? (() => new Date()))();
  const defaultMonth = getMonthDateRange(toDhakaDateString(nowUtc).slice(0, 7));

  const fromDateStr = parsed.from ?? defaultMonth.fromDateStr;
  const toDateStr = parsed.to ?? defaultMonth.toDateStr;

  if (fromDateStr > toDateStr) {
    throw new ValidationError("End date must be on or after start date");
  }
  if (countDaysInclusive(fromDateStr, toDateStr) > MAX_COMPANY_RANGE_DAYS) {
    throw new ValidationError(
      `Date range cannot exceed ${MAX_COMPANY_RANGE_DAYS} days`,
    );
  }

  const fromUtc = parseDateOnlyToUtcMidnight(fromDateStr);
  const toUtc = parseDateOnlyToUtcMidnight(toDateStr);

  const employeeFilter: Prisma.EmployeeWhereInput = {
    ...(parsed.departmentId ? { departmentId: parsed.departmentId } : {}),
    ...(parsed.search
      ? {
          OR: [
            { firstName: { contains: parsed.search, mode: "insensitive" } },
            { lastName: { contains: parsed.search, mode: "insensitive" } },
            { employeeCode: { contains: parsed.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const where: Prisma.AttendanceRecordWhereInput = {
    attendanceDate: { gte: fromUtc, lte: toUtc },
    ...(parsed.status ? { status: parsed.status } : {}),
    ...(Object.keys(employeeFilter).length > 0
      ? { employee: employeeFilter }
      : {}),
  };

  const total = await db.attendanceRecord.count({ where });
  const totalPages = Math.max(1, Math.ceil(total / parsed.pageSize));
  const page = Math.min(parsed.page, totalPages);

  const items = await db.attendanceRecord.findMany({
    where,
    include: {
      employee: { select: ATTENDANCE_EMPLOYEE_SELECT },
      shift: { select: ATTENDANCE_SHIFT_SELECT },
    },
    orderBy: [{ attendanceDate: "desc" }, { id: "asc" }],
    skip: (page - 1) * parsed.pageSize,
    take: parsed.pageSize,
  });

  const allMatchingForSummary = await db.attendanceRecord.findMany({
    where,
    select: {
      status: true,
      workedMinutes: true,
      checkInAt: true,
      checkOutAt: true,
      attendanceDate: true,
      shift: { select: ATTENDANCE_SHIFT_SELECT },
    },
  });

  return {
    from: fromDateStr,
    to: toDateStr,
    items: items.map((r) => ({
      ...r,
      isIncomplete: isIncompleteAttendanceRecord(r, nowUtc),
    })),
    total,
    page,
    pageSize: parsed.pageSize,
    totalPages,
    summary: computeMonthlySummary(allMatchingForSummary, nowUtc),
  };
}
