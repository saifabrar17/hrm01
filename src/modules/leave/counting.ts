import { LeaveDuration, LeaveHalfDay, LeaveType } from "@prisma/client";
import { ValidationError } from "@/lib/errors";
import {
  addDaysToDateString,
  countDaysInclusive,
  getDhakaDayOfWeek,
  parseDateOnlyToUtcMidnight,
} from "@/modules/attendance/time";

export function countLeaveSlots(input: {
  startDate: string;
  endDate: string;
  duration: LeaveDuration;
  leaveType: LeaveType;
  offDays: readonly number[];
  holidays: ReadonlySet<string>;
}) {
  const { startDate, endDate, duration, leaveType, offDays, holidays } = input;
  const dateCount = countDaysInclusive(startDate, endDate);
  if (
    dateCount < 1 ||
    Number(endDate.slice(0, 4)) - Number(startDate.slice(0, 4)) > 1
  ) {
    throw new ValidationError(
      "Choose a date range within two adjacent leave years.",
    );
  }
  if (duration !== LeaveDuration.FULL_DAY && dateCount !== 1) {
    throw new ValidationError(
      "Half-day leave must be on a single working date.",
    );
  }

  const dates = Array.from({ length: dateCount }, (_, offset) => {
    const day = addDaysToDateString(startDate, offset);
    return {
      date: parseDateOnlyToUtcMidnight(day),
      isWorkingDay:
        !offDays.includes(getDhakaDayOfWeek(day)) && !holidays.has(day),
    };
  });

  const firstWorking = dates.findIndex((day) => day.isWorkingDay);
  if (firstWorking === -1) {
    throw new ValidationError("This request must include a working day.");
  }
  const lastWorking = dates.findLastIndex((day) => day.isWorkingDay);

  if (duration !== LeaveDuration.FULL_DAY) {
    return [
      {
        date: parseDateOnlyToUtcMidnight(startDate),
        half: LeaveHalfDay[duration],
        isWorkingDay: true,
      },
    ];
  }

  return dates
    .filter(
      (day, index) =>
        day.isWorkingDay ||
        (leaveType === LeaveType.SICK &&
          index > firstWorking &&
          index < lastWorking),
    )
    .flatMap((day) => [
      { ...day, half: LeaveHalfDay.FIRST_HALF },
      { ...day, half: LeaveHalfDay.SECOND_HALF },
    ]);
}
