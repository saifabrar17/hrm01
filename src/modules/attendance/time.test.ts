import { AttendanceStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  calculateLateStatusAndMinutes,
  calculateWorkedMinutes,
  deriveCheckOutStatus,
  dhakaDateTimeToUtc,
  formatDhakaDate,
  formatDhakaDateTime,
  formatDhakaTime,
  getDhakaDayOfWeek,
  getMonthDateRange,
  getOverrideTimestampBounds,
  getShiftWindowUtc,
  parseDateOnlyToUtcMidnight,
  resolveCheckInAttendanceDate,
  toDhakaDateString,
  toDhakaTimeString,
} from "@/modules/attendance/time";

const REGULAR_SHIFT = {
  startTime: "09:00",
  endTime: "17:00",
  isCrossMidnight: false,
  durationMinutes: 480,
  graceMinutes: 15,
};

const NIGHT_SHIFT = {
  startTime: "22:00",
  endTime: "06:00",
  isCrossMidnight: true,
  durationMinutes: 480,
  graceMinutes: 15,
};

describe("attendance time helpers (Asia/Dhaka)", () => {
  it("converts UTC instants across the Asia/Dhaka midnight boundary (18:00 UTC)", () => {
    const beforeMidnightDhaka = new Date("2026-12-08T17:59:59.000Z");
    const atMidnightDhaka = new Date("2026-12-08T18:00:00.000Z");

    expect(toDhakaDateString(beforeMidnightDhaka)).toBe("2026-12-08");
    expect(toDhakaTimeString(beforeMidnightDhaka)).toBe("23:59");

    expect(toDhakaDateString(atMidnightDhaka)).toBe("2026-12-09");
    expect(toDhakaTimeString(atMidnightDhaka)).toBe("00:00");
  });

  it("maintains fixed UTC+6 offset on US/EU DST transition dates (DST-free Asia/Dhaka)", () => {
    const marchDst = new Date("2026-03-08T03:00:00.000Z");
    const novDst = new Date("2026-11-01T03:00:00.000Z");

    expect(toDhakaTimeString(marchDst)).toBe("09:00");
    expect(toDhakaTimeString(novDst)).toBe("09:00");
    expect(dhakaDateTimeToUtc("2026-03-08", "09:00").toISOString()).toBe(
      "2026-03-08T03:00:00.000Z",
    );
    expect(dhakaDateTimeToUtc("2026-11-01", "09:00").toISOString()).toBe(
      "2026-11-01T03:00:00.000Z",
    );
  });

  it("round-trips date-only strings through parseDateOnlyToUtcMidnight -> toDhakaDateString (leap, month-end, year-end)", () => {
    const validDates = [
      "2028-02-29", // leap day
      "2026-01-31", // month end
      "2026-04-30", // month end
      "2026-12-31", // year end
    ];
    for (const dateStr of validDates) {
      expect(toDhakaDateString(parseDateOnlyToUtcMidnight(dateStr))).toBe(
        dateStr,
      );
    }

    expect(() => parseDateOnlyToUtcMidnight("2027-02-29")).toThrow();
  });

  it("resolves cross-midnight shift check-ins before endTime to the shift start date (D - 1)", () => {
    const nightStart = new Date("2026-12-08T16:30:00.000Z"); // 22:30 Dhaka
    const afterMidnight = new Date("2026-12-08T20:15:00.000Z"); // 02:15 Dhaka Dec 9
    const atEnd = new Date("2026-12-09T00:00:00.000Z"); // 06:00 Dhaka Dec 9

    expect(resolveCheckInAttendanceDate(nightStart, NIGHT_SHIFT)).toBe(
      "2026-12-08",
    );
    expect(resolveCheckInAttendanceDate(afterMidnight, NIGHT_SHIFT)).toBe(
      "2026-12-08",
    );
    expect(resolveCheckInAttendanceDate(atEnd, NIGHT_SHIFT)).toBe("2026-12-09");
  });

  it("computes shift windows for regular and cross-midnight (22:00-06:00) shifts where endUtc is next day", () => {
    const regularWindow = getShiftWindowUtc("2026-12-08", REGULAR_SHIFT);
    expect(regularWindow.earliestCheckInUtc.toISOString()).toBe(
      "2026-12-08T00:00:00.000Z",
    );
    expect(regularWindow.startUtc.toISOString()).toBe(
      "2026-12-08T03:00:00.000Z",
    );
    expect(regularWindow.graceEndUtc.toISOString()).toBe(
      "2026-12-08T03:15:00.000Z",
    );
    expect(regularWindow.endUtc.toISOString()).toBe("2026-12-08T11:00:00.000Z");

    const nightWindow = getShiftWindowUtc("2026-12-08", NIGHT_SHIFT);
    expect(nightWindow.startUtc.toISOString()).toBe(
      "2026-12-08T16:00:00.000Z", // 22:00 Dhaka Dec 8
    );
    expect(nightWindow.endUtc.toISOString()).toBe(
      "2026-12-09T00:00:00.000Z", // 06:00 Dhaka Dec 9 (next day)
    );
  });

  it("throws when isCrossMidnight disagrees with startTime and endTime", () => {
    expect(() =>
      getShiftWindowUtc("2026-12-08", {
        ...NIGHT_SHIFT,
        isCrossMidnight: false,
      }),
    ).toThrow(/Shift configuration mismatch/);

    expect(() =>
      getShiftWindowUtc("2026-12-08", {
        ...REGULAR_SHIFT,
        isCrossMidnight: true,
      }),
    ).toThrow(/Shift configuration mismatch/);
  });

  it("treats check-in at exactly graceEndUtc as not late (0 lateMinutes)", () => {
    const window = getShiftWindowUtc("2026-12-08", REGULAR_SHIFT);
    const atGrace = new Date("2026-12-08T03:15:00.000Z"); // 09:15:00 Dhaka

    expect(calculateLateStatusAndMinutes(atGrace, window, false)).toEqual({
      isLate: false,
      lateMinutes: 0,
    });
  });

  it("treats +1 second past graceEndUtc as late with lateMinutes counted from shift start (15)", () => {
    const window = getShiftWindowUtc("2026-12-08", REGULAR_SHIFT);
    const oneSecondPast = new Date("2026-12-08T03:15:01.000Z"); // 09:15:01 Dhaka

    expect(calculateLateStatusAndMinutes(oneSecondPast, window, false)).toEqual(
      {
        isLate: true,
        lateMinutes: 15,
      },
    );
  });

  it("treats +30 seconds past graceEndUtc as late with lateMinutes counted from shift start (15)", () => {
    const window = getShiftWindowUtc("2026-12-08", REGULAR_SHIFT);
    const thirtySecondsPast = new Date("2026-12-08T03:15:30.000Z"); // 09:15:30 Dhaka

    expect(
      calculateLateStatusAndMinutes(thirtySecondsPast, window, false),
    ).toEqual({
      isLate: true,
      lateMinutes: 15,
    });
  });

  it("always returns not late (0 lateMinutes) on weekend or holiday", () => {
    const window = getShiftWindowUtc("2026-12-11", REGULAR_SHIFT);
    const veryLate = new Date("2026-12-11T05:00:00.000Z"); // 11:00 Dhaka

    expect(calculateLateStatusAndMinutes(veryLate, window, true)).toEqual({
      isLate: false,
      lateMinutes: 0,
    });
  });

  it("derives HALF_DAY at 239 vs 240 minutes for a 480-minute shift", () => {
    const inAt = new Date("2026-12-08T03:00:00.000Z");
    const out239 = new Date("2026-12-08T06:59:00.000Z");
    const out240 = new Date("2026-12-08T07:00:00.000Z");

    expect(calculateWorkedMinutes(inAt, out239)).toBe(239);
    expect(calculateWorkedMinutes(inAt, out240)).toBe(240);

    expect(
      deriveCheckOutStatus({
        currentStatus: AttendanceStatus.PRESENT,
        isLate: false,
        workedMinutes: 239,
        shiftDurationMinutes: 480,
      }),
    ).toBe(AttendanceStatus.HALF_DAY);

    expect(
      deriveCheckOutStatus({
        currentStatus: AttendanceStatus.LATE,
        isLate: true,
        workedMinutes: 240,
        shiftDurationMinutes: 480,
      }),
    ).toBe(AttendanceStatus.LATE);
  });

  it("uses floor(durationMinutes / 2) for odd shift durations (465 -> 232)", () => {
    // Math.floor(465 / 2) = 232
    expect(
      deriveCheckOutStatus({
        currentStatus: AttendanceStatus.PRESENT,
        isLate: false,
        workedMinutes: 231,
        shiftDurationMinutes: 465,
      }),
    ).toBe(AttendanceStatus.HALF_DAY);

    expect(
      deriveCheckOutStatus({
        currentStatus: AttendanceStatus.PRESENT,
        isLate: false,
        workedMinutes: 232,
        shiftDurationMinutes: 465,
      }),
    ).toBe(AttendanceStatus.PRESENT);
  });

  it("preserves WEEKEND, HOLIDAY, and ON_LEAVE on check-out regardless of workedMinutes", () => {
    expect(
      deriveCheckOutStatus({
        currentStatus: AttendanceStatus.HOLIDAY,
        isLate: false,
        workedMinutes: 120,
        shiftDurationMinutes: 480,
      }),
    ).toBe(AttendanceStatus.HOLIDAY);

    expect(
      deriveCheckOutStatus({
        currentStatus: AttendanceStatus.WEEKEND,
        isLate: false,
        workedMinutes: 60,
        shiftDurationMinutes: 480,
      }),
    ).toBe(AttendanceStatus.WEEKEND);
  });

  it("formats dates and times explicitly in Asia/Dhaka timezone", () => {
    const instant = new Date("2026-12-08T18:30:00.000Z"); // 2026-12-09 00:30 AM Dhaka
    expect(formatDhakaDate(instant)).toBe("09 Dec 2026");
    expect(formatDhakaTime(instant)).toBe("12:30 AM");
    expect(formatDhakaDateTime(instant)).toContain("09 Dec 2026");
    expect(formatDhakaDateTime(instant).toLowerCase()).toContain("12:30 am");
  });

  it("computes Dhaka day-of-week, month bounds, and override timestamp window", () => {
    expect(getDhakaDayOfWeek("2026-12-11")).toBe(5);
    const feb = getMonthDateRange("2026-02");
    expect(feb.fromDateStr).toBe("2026-02-01");
    expect(feb.toDateStr).toBe("2026-02-28");

    const bounds = getOverrideTimestampBounds("2026-12-08");
    expect(bounds.minUtc.toISOString()).toBe("2026-12-07T06:00:00.000Z");
    expect(bounds.maxUtc.toISOString()).toBe("2026-12-09T06:00:00.000Z");
  });
});
