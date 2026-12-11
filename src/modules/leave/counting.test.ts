import { LeaveDuration, LeaveType } from "@prisma/client";
import { expect, it } from "vitest";
import { countLeaveSlots } from "@/modules/leave/counting";

const calendar = {
  startDate: "2026-12-31",
  endDate: "2027-01-04",
  duration: LeaveDuration.FULL_DAY,
  offDays: [5, 6],
  holidays: new Set(["2027-01-03"]),
};

it("counts both halves of off-days inside one Sick Leave request", () => {
  const sick = countLeaveSlots({ ...calendar, leaveType: LeaveType.SICK });
  expect(sick).toHaveLength(10);
  expect(sick.filter((slot) => !slot.isWorkingDay)).toHaveLength(6);
});

it.each([LeaveType.CASUAL, LeaveType.EARNED])(
  "skips holidays and weekends for %s",
  (leaveType) => {
    const casual = countLeaveSlots({ ...calendar, leaveType });
    expect(casual.map((slot) => slot.date.toISOString().slice(0, 10))).toEqual([
      "2026-12-31",
      "2026-12-31",
      "2027-01-04",
      "2027-01-04",
    ]);
  },
);

it("excludes leading and trailing off-days from Sick Leave", () => {
  const slots = countLeaveSlots({
    ...calendar,
    startDate: "2027-01-02",
    endDate: "2027-01-08",
    leaveType: LeaveType.SICK,
  });
  expect(slots).toHaveLength(8);
  expect(slots.every((slot) => slot.isWorkingDay)).toBe(true);
});

it("does not sandwich off-days across separate Sick Leave requests", () => {
  for (const date of [calendar.startDate, calendar.endDate]) {
    expect(
      countLeaveSlots({
        ...calendar,
        startDate: date,
        endDate: date,
        leaveType: LeaveType.SICK,
      }),
    ).toHaveLength(2);
  }
});

it.each([LeaveDuration.FIRST_HALF, LeaveDuration.SECOND_HALF])(
  "creates only the requested %s slot",
  (duration) => {
    const slots = countLeaveSlots({
      ...calendar,
      endDate: calendar.startDate,
      duration,
      leaveType: LeaveType.CASUAL,
    });
    expect(slots.map(({ half, isWorkingDay }) => [half, isWorkingDay])).toEqual(
      [[duration, true]],
    );
  },
);

it("rejects a half-day on a holiday", () => {
  expect(() =>
    countLeaveSlots({
      ...calendar,
      startDate: "2027-01-03",
      endDate: "2027-01-03",
      leaveType: LeaveType.SICK,
      duration: LeaveDuration.FIRST_HALF,
    }),
  ).toThrow("working day");
});

it("rejects a multi-date half-day request", () => {
  expect(() =>
    countLeaveSlots({
      ...calendar,
      duration: LeaveDuration.FIRST_HALF,
      leaveType: LeaveType.SICK,
    }),
  ).toThrow("single working date");
});

it("rejects leave spanning more than two adjacent years", () => {
  expect(() =>
    countLeaveSlots({
      ...calendar,
      endDate: "2028-01-01",
      leaveType: LeaveType.CASUAL,
    }),
  ).toThrow("two adjacent leave years");
});
