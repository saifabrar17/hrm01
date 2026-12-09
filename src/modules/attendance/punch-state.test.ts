import { EmployeeStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { derivePunchCardState } from "@/modules/attendance/punch-state";

const SHIFT = {
  startTime: "09:00",
  endTime: "17:00",
  isCrossMidnight: false,
  durationMinutes: 480,
  graceMinutes: 15,
  defaultOffDays: [5, 6],
};

describe("derivePunchCardState", () => {
  it("returns NO_EMPLOYEE when user has no linked employee", () => {
    expect(
      derivePunchCardState({
        hasEmployeeProfile: false,
        employeeStatus: null,
        shift: null,
        todayDateStr: "2026-12-08",
        todayRecord: null,
        openRecord: null,
        isHoliday: false,
        nowUtc: new Date("2026-12-08T03:00:00.000Z"),
      }),
    ).toEqual({ kind: "NO_EMPLOYEE" });
  });

  it("returns NO_EMPLOYEE when employee is INACTIVE", () => {
    expect(
      derivePunchCardState({
        hasEmployeeProfile: true,
        employeeStatus: EmployeeStatus.INACTIVE,
        shift: SHIFT,
        todayDateStr: "2026-12-08",
        todayRecord: null,
        openRecord: null,
        isHoliday: false,
        nowUtc: new Date("2026-12-08T03:00:00.000Z"),
      }),
    ).toEqual({ kind: "NO_EMPLOYEE" });
  });

  it("returns CAN_CHECK_OUT when an open record exists", () => {
    expect(
      derivePunchCardState({
        hasEmployeeProfile: true,
        employeeStatus: EmployeeStatus.ACTIVE,
        shift: SHIFT,
        todayDateStr: "2026-12-08",
        todayRecord: {
          checkInAt: new Date("2026-12-08T03:00:00.000Z"),
          checkOutAt: null,
        },
        openRecord: { id: "rec_1" },
        isHoliday: false,
        nowUtc: new Date("2026-12-08T05:00:00.000Z"),
      }),
    ).toEqual({ kind: "CAN_CHECK_OUT" });
  });

  it("returns COMPLETED when todayRecord already has checkInAt and no open record", () => {
    expect(
      derivePunchCardState({
        hasEmployeeProfile: true,
        employeeStatus: EmployeeStatus.ACTIVE,
        shift: SHIFT,
        todayDateStr: "2026-12-08",
        todayRecord: {
          checkInAt: new Date("2026-12-08T03:00:00.000Z"),
          checkOutAt: new Date("2026-12-08T11:00:00.000Z"),
        },
        openRecord: null,
        isHoliday: false,
        nowUtc: new Date("2026-12-08T12:00:00.000Z"),
      }),
    ).toEqual({ kind: "COMPLETED" });
  });

  it("returns HOLIDAY when today is an active public holiday and no punch exists", () => {
    expect(
      derivePunchCardState({
        hasEmployeeProfile: true,
        employeeStatus: EmployeeStatus.ACTIVE,
        shift: SHIFT,
        todayDateStr: "2026-12-16",
        todayRecord: null,
        openRecord: null,
        isHoliday: true,
        nowUtc: new Date("2026-12-16T03:00:00.000Z"),
      }),
    ).toEqual({ kind: "HOLIDAY" });
  });

  it("returns WEEKEND when today is in shift.defaultOffDays and no punch exists", () => {
    expect(
      derivePunchCardState({
        hasEmployeeProfile: true,
        employeeStatus: EmployeeStatus.ACTIVE,
        shift: SHIFT,
        todayDateStr: "2026-12-11", // Friday
        todayRecord: null,
        openRecord: null,
        isHoliday: false,
        nowUtc: new Date("2026-12-11T03:00:00.000Z"),
      }),
    ).toEqual({ kind: "WEEKEND" });
  });

  it("returns CHECK_IN_OPENS_AT with Dhaka HH:mm before the 3-hour earliest window", () => {
    expect(
      derivePunchCardState({
        hasEmployeeProfile: true,
        employeeStatus: EmployeeStatus.ACTIVE,
        shift: SHIFT,
        todayDateStr: "2026-12-08",
        todayRecord: null,
        openRecord: null,
        isHoliday: false,
        nowUtc: new Date("2026-12-07T23:30:00.000Z"), // 05:30 Dhaka (opens 06:00)
      }),
    ).toEqual({ kind: "CHECK_IN_OPENS_AT", opensAtLabel: "06:00" });
  });

  it("returns CAN_CHECK_IN when within the check-in window on a working day", () => {
    expect(
      derivePunchCardState({
        hasEmployeeProfile: true,
        employeeStatus: EmployeeStatus.ACTIVE,
        shift: SHIFT,
        todayDateStr: "2026-12-08",
        todayRecord: null,
        openRecord: null,
        isHoliday: false,
        nowUtc: new Date("2026-12-08T02:45:00.000Z"), // 08:45 Dhaka
      }),
    ).toEqual({ kind: "CAN_CHECK_IN" });
  });
});
