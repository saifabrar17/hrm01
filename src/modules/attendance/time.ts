import { AttendanceStatus } from "@prisma/client";

export const DHAKA_TIMEZONE = "Asia/Dhaka";
export const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
export const MS_PER_MINUTE = 60_000;
export const MS_PER_HOUR = 3_600_000;
export const MS_PER_DAY = 86_400_000;

export const EARLIEST_CHECKIN_WINDOW_HOURS = 3;
export const OPEN_RECORD_LOOKBACK_HOURS = 16;
export const MIN_CHECKOUT_MINUTES = 5;
export const MAX_OVERRIDE_DURATION_HOURS = 24;
export const MAX_COMPANY_RANGE_DAYS = 92;

export interface ShiftTimingInput {
  startTime: string;
  endTime: string;
  isCrossMidnight: boolean;
  durationMinutes: number;
  graceMinutes: number;
}

export interface ShiftWindowUtc {
  earliestCheckInUtc: Date;
  startUtc: Date;
  graceEndUtc: Date;
  endUtc: Date;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Converts a UTC Date into a calendar date string ("YYYY-MM-DD") in Asia/Dhaka (UTC+6, no DST).
 */
export function toDhakaDateString(utcDate: Date): string {
  const shifted = new Date(utcDate.getTime() + DHAKA_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = pad2(shifted.getUTCMonth() + 1);
  const day = pad2(shifted.getUTCDate());
  return `${year}-${month}-${day}`;
}

/**
 * Converts a UTC Date into a 24-hour "HH:mm" string in Asia/Dhaka (UTC+6).
 */
export function toDhakaTimeString(utcDate: Date): string {
  const shifted = new Date(utcDate.getTime() + DHAKA_OFFSET_MS);
  return `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`;
}

/**
 * Parses a strict "YYYY-MM-DD" string into a UTC midnight Date (matching PostgreSQL @db.Date).
 */
export function parseDateOnlyToUtcMidnight(dateStr: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) {
    throw new Error(`Invalid date string: ${dateStr}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date: ${dateStr}`);
  }
  return utc;
}

/**
 * Adds a signed integer number of calendar days to a "YYYY-MM-DD" date string.
 */
export function addDaysToDateString(dateStr: string, days: number): string {
  const utc = parseDateOnlyToUtcMidnight(dateStr);
  const next = new Date(utc.getTime() + days * MS_PER_DAY);
  return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
}

/**
 * Returns the day-of-week (0 = Sunday .. 6 = Saturday) for a "YYYY-MM-DD" date in Asia/Dhaka.
 */
export function getDhakaDayOfWeek(dateStr: string): number {
  return parseDateOnlyToUtcMidnight(dateStr).getUTCDay();
}

/**
 * Computes inclusive calendar day count between two "YYYY-MM-DD" dates.
 */
export function countDaysInclusive(
  fromDateStr: string,
  toDateStr: string,
): number {
  const fromUtc = parseDateOnlyToUtcMidnight(fromDateStr);
  const toUtc = parseDateOnlyToUtcMidnight(toDateStr);
  return Math.floor((toUtc.getTime() - fromUtc.getTime()) / MS_PER_DAY) + 1;
}

/**
 * Parses "HH:mm" (00:00..23:59) into minutes since midnight.
 */
export function parseTimeOfDayMinutes(hhmm: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!match) {
    throw new Error(`Invalid HH:mm time string: ${hhmm}`);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Converts a Dhaka calendar date ("YYYY-MM-DD") and time ("HH:mm") to a UTC Date.
 */
export function dhakaDateTimeToUtc(dateStr: string, hhmm: string): Date {
  const dateUtc = parseDateOnlyToUtcMidnight(dateStr);
  const minutes = parseTimeOfDayMinutes(hhmm);
  return new Date(
    dateUtc.getTime() + minutes * MS_PER_MINUTE - DHAKA_OFFSET_MS,
  );
}

/**
 * Ensures isCrossMidnight agrees with startTime and endTime.
 * Throws if startTime/endTime contradict isCrossMidnight.
 */
export function assertShiftCrossMidnightMatchesTimes(
  shift: Pick<ShiftTimingInput, "startTime" | "endTime" | "isCrossMidnight">,
): { startMinutes: number; endMinutes: number } {
  const startMinutes = parseTimeOfDayMinutes(shift.startTime);
  const endMinutes = parseTimeOfDayMinutes(shift.endTime);

  if (shift.isCrossMidnight && endMinutes >= startMinutes) {
    throw new Error(
      `Shift configuration mismatch: isCrossMidnight is true, so endTime (${shift.endTime}) must be earlier than startTime (${shift.startTime})`,
    );
  }
  if (!shift.isCrossMidnight && endMinutes <= startMinutes) {
    throw new Error(
      `Shift configuration mismatch: isCrossMidnight is false, so endTime (${shift.endTime}) must be later than startTime (${shift.startTime})`,
    );
  }

  return { startMinutes, endMinutes };
}

/**
 * Computes the UTC timestamps for a shift on the given Dhaka shift-start date.
 */
export function getShiftWindowUtc(
  attendanceDateStr: string,
  shift: ShiftTimingInput,
): ShiftWindowUtc {
  assertShiftCrossMidnightMatchesTimes(shift);
  const startUtc = dhakaDateTimeToUtc(attendanceDateStr, shift.startTime);
  const earliestCheckInUtc = new Date(
    startUtc.getTime() - EARLIEST_CHECKIN_WINDOW_HOURS * MS_PER_HOUR,
  );
  const graceEndUtc = new Date(
    startUtc.getTime() + shift.graceMinutes * MS_PER_MINUTE,
  );
  const endUtc = new Date(
    startUtc.getTime() + shift.durationMinutes * MS_PER_MINUTE,
  );

  return {
    earliestCheckInUtc,
    startUtc,
    graceEndUtc,
    endUtc,
  };
}

/**
 * Resolves the shift-start attendanceDate ("YYYY-MM-DD" in Asia/Dhaka) for a check-in.
 * Cross-midnight shifts occurring before endTime belong to the previous calendar day (D - 1).
 */
export function resolveCheckInAttendanceDate(
  nowUtc: Date,
  shift: ShiftTimingInput,
): string {
  const { endMinutes } = assertShiftCrossMidnightMatchesTimes(shift);
  const todayDhaka = toDhakaDateString(nowUtc);
  if (!shift.isCrossMidnight) {
    return todayDhaka;
  }

  const nowMinutes = parseTimeOfDayMinutes(toDhakaTimeString(nowUtc));
  if (nowMinutes < endMinutes) {
    return addDaysToDateString(todayDhaka, -1);
  }
  return todayDhaka;
}

/**
 * Evaluates lateness by exact timestamp comparison (checkInAt > graceEndUtc)
 * and counts lateMinutes from shift start (not grace end).
 */
export function calculateLateStatusAndMinutes(
  checkInAt: Date,
  shiftWindow: ShiftWindowUtc,
  isOffDayOrHoliday: boolean,
): { isLate: boolean; lateMinutes: number } {
  if (isOffDayOrHoliday) {
    return { isLate: false, lateMinutes: 0 };
  }

  const isLate = checkInAt.getTime() > shiftWindow.graceEndUtc.getTime();
  if (!isLate) {
    return { isLate: false, lateMinutes: 0 };
  }

  const lateMinutes = Math.max(
    0,
    Math.floor(
      (checkInAt.getTime() - shiftWindow.startUtc.getTime()) / MS_PER_MINUTE,
    ),
  );

  return { isLate: true, lateMinutes };
}

/**
 * Computes floored non-negative worked minutes between check-in and check-out.
 */
export function calculateWorkedMinutes(
  checkInAt: Date,
  checkOutAt: Date,
): number {
  return Math.max(
    0,
    Math.floor((checkOutAt.getTime() - checkInAt.getTime()) / MS_PER_MINUTE),
  );
}

/**
 * Derives final day status on check-out.
 * Working days with workedMinutes < half of shift duration become HALF_DAY.
 */
export function deriveCheckOutStatus(options: {
  currentStatus: AttendanceStatus;
  isLate: boolean;
  workedMinutes: number;
  shiftDurationMinutes: number;
}): AttendanceStatus {
  const { currentStatus, isLate, workedMinutes, shiftDurationMinutes } =
    options;

  if (
    currentStatus === AttendanceStatus.WEEKEND ||
    currentStatus === AttendanceStatus.HOLIDAY ||
    currentStatus === AttendanceStatus.ON_LEAVE
  ) {
    return currentStatus;
  }

  const halfDayThreshold = Math.floor(shiftDurationMinutes / 2);
  if (workedMinutes < halfDayThreshold) {
    return AttendanceStatus.HALF_DAY;
  }

  return isLate ? AttendanceStatus.LATE : AttendanceStatus.PRESENT;
}

/**
 * Returns the allowed UTC timestamp window [-12h, +36h] around an attendanceDate's Dhaka midnight
 * for HR manual overrides.
 */
export function getOverrideTimestampBounds(attendanceDateStr: string): {
  minUtc: Date;
  maxUtc: Date;
} {
  const dhakaMidnightUtc = dhakaDateTimeToUtc(attendanceDateStr, "00:00");
  return {
    minUtc: new Date(dhakaMidnightUtc.getTime() - 12 * MS_PER_HOUR),
    maxUtc: new Date(dhakaMidnightUtc.getTime() + 36 * MS_PER_HOUR),
  };
}

/**
 * Returns the first and last "YYYY-MM-DD" dates (and UTC midnight Dates) for a "YYYY-MM" month.
 */
export function getMonthDateRange(monthStr: string): {
  fromDateStr: string;
  toDateStr: string;
  fromUtc: Date;
  toUtc: Date;
} {
  const match = /^(\d{4})-(\d{2})$/.exec(monthStr);
  if (!match) {
    throw new Error(`Invalid month string: ${monthStr}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    throw new Error(`Invalid month string: ${monthStr}`);
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const fromDateStr = `${year}-${pad2(month)}-01`;
  const toDateStr = `${year}-${pad2(month)}-${pad2(lastDay)}`;

  return {
    fromDateStr,
    toDateStr,
    fromUtc: parseDateOnlyToUtcMidnight(fromDateStr),
    toUtc: parseDateOnlyToUtcMidnight(toDateStr),
  };
}

const dhakaTimeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: DHAKA_TIMEZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

const dhakaDateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: DHAKA_TIMEZONE,
  day: "2-digit",
  month: "short",
  year: "numeric",
});

const dhakaDateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: DHAKA_TIMEZONE,
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

export function formatDhakaTime(date: Date): string {
  return dhakaTimeFormatter.format(date);
}

export function formatDhakaDate(date: Date): string {
  return dhakaDateFormatter.format(date);
}

export function formatDhakaDateTime(date: Date): string {
  return dhakaDateTimeFormatter.format(date);
}
