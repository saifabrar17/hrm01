import {
  AttendanceStatus,
  EmployeeStatus,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { ConflictError, ForbiddenError, ValidationError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/modules/auth/permissions";
import type { AuthUser } from "@/modules/auth/scope";
import {
  calculateLateStatusAndMinutes,
  calculateWorkedMinutes,
  deriveCheckOutStatus,
  getDhakaDayOfWeek,
  getShiftWindowUtc,
  MIN_CHECKOUT_MINUTES,
  MS_PER_HOUR,
  MS_PER_MINUTE,
  OPEN_RECORD_LOOKBACK_HOURS,
  parseDateOnlyToUtcMidnight,
  resolveCheckInAttendanceDate,
  toDhakaTimeString,
} from "@/modules/attendance/time";

export interface ClockOptions {
  now?: () => Date;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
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

  if (!actor.employeeId) {
    throw new ValidationError(
      "Your account is not linked to an employee profile, so web check-in is unavailable.",
    );
  }

  const nowUtc = (options?.now ?? (() => new Date()))();

  const employee = await db.employee.findUnique({
    where: { id: actor.employeeId },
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
  const activeTenure = await db.employmentHistory.findFirst({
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

  const shiftWindow = getShiftWindowUtc(attendanceDateStr, shift);
  if (nowUtc.getTime() < shiftWindow.earliestCheckInUtc.getTime()) {
    throw new ValidationError(
      `Check-in opens at ${toDhakaTimeString(shiftWindow.earliestCheckInUtc)}`,
    );
  }

  const holiday = await db.publicHoliday.findFirst({
    where: { date: attendanceDate, isActive: true },
    select: { id: true },
  });

  const isHoliday = Boolean(holiday);
  const isWeekend =
    !isHoliday &&
    shift.defaultOffDays.includes(getDhakaDayOfWeek(attendanceDateStr));

  // TODO(leave): check approved LeaveRequest for (employee.id, attendanceDate) -> ON_LEAVE

  const isOffDayOrHoliday = isHoliday || isWeekend;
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

  const existing = await db.attendanceRecord.findUnique({
    where: {
      employeeId_attendanceDate: {
        employeeId: employee.id,
        attendanceDate,
      },
    },
  });

  if (existing) {
    if (existing.checkInAt !== null) {
      throw new ConflictError(
        "You have already checked in for this shift date.",
      );
    }

    const updated = await db.attendanceRecord.updateMany({
      where: { id: existing.id, checkInAt: null },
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

    return db.attendanceRecord.findUniqueOrThrow({
      where: { id: existing.id },
    });
  }

  try {
    return await db.attendanceRecord.create({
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

  if (!actor.employeeId) {
    throw new ValidationError(
      "Your account is not linked to an employee profile, so web check-out is unavailable.",
    );
  }

  const nowUtc = (options?.now ?? (() => new Date()))();

  const employee = await db.employee.findUnique({
    where: { id: actor.employeeId },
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

  const openRecord = await db.attendanceRecord.findFirst({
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

  if (
    nowUtc.getTime() - openRecord.checkInAt.getTime() <
    MIN_CHECKOUT_MINUTES * MS_PER_MINUTE
  ) {
    throw new ValidationError(
      `You can check out at least ${MIN_CHECKOUT_MINUTES} minutes after checking in.`,
    );
  }

  const workedMinutes = calculateWorkedMinutes(openRecord.checkInAt, nowUtc);
  const isLate =
    openRecord.status === AttendanceStatus.LATE || openRecord.lateMinutes > 0;

  const nextStatus = deriveCheckOutStatus({
    currentStatus: openRecord.status,
    isLate,
    workedMinutes,
    shiftDurationMinutes: openRecord.shift.durationMinutes,
  });

  const updated = await db.attendanceRecord.updateMany({
    where: {
      id: openRecord.id,
      checkOutAt: null,
    },
    data: {
      checkOutAt: nowUtc,
      workedMinutes,
      status: nextStatus,
    },
  });

  if (updated.count === 0) {
    throw new ConflictError("You have already checked out for this shift.");
  }

  return db.attendanceRecord.findUniqueOrThrow({
    where: { id: openRecord.id },
  });
}
