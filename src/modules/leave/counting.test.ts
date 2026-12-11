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

it("counts sandwiched off-days only for Sick Leave and keeps the original dates", () => {
  const sick = countLeaveSlots({ ...calendar, leaveType: LeaveType.SICK });
  const casual = countLeaveSlots({ ...calendar, leaveType: LeaveType.CASUAL });
  expect(sick).toHaveLength(10);
  expect(sick.filter((slot) => !slot.isWorkingDay)).toHaveLength(6);
  expect(casual.map((slot) => slot.date.toISOString().slice(0, 10))).toEqual([
    "2026-12-31",
    "2026-12-31",
    "2027-01-04",
    "2027-01-04",
  ]);
});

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
