import { EmploymentType, Prisma } from "@prisma/client";
import { expect, it } from "vitest";
import {
  completedEarnedMonths,
  proRataLeaveQuota,
} from "@/modules/leave/entitlements";

it("pro-rates the joining month using the 15th cutoff and rounds to half-days", () => {
  const quota = new Prisma.Decimal(12);
  expect(
    proRataLeaveQuota(new Date("2026-07-15"), 2026, quota).toString(),
  ).toBe("6");
  expect(
    proRataLeaveQuota(new Date("2026-07-16"), 2026, quota).toString(),
  ).toBe("5.5");
  expect(
    proRataLeaveQuota(
      new Date("2026-07-16"),
      2026,
      new Prisma.Decimal(10),
    ).toString(),
  ).toBe("4.5");
  expect(
    proRataLeaveQuota(
      new Date("2026-07-16"),
      2026,
      new Prisma.Decimal(7),
    ).toString(),
  ).toBe("3");
  expect(
    proRataLeaveQuota(new Date("2026-07-16"), 2027, quota).toString(),
  ).toBe("12");
});

it("accrues only full confirmed months within the tenure at the Dhaka month boundary", () => {
  const tenure = {
    id: "tenure",
    employeeId: "employee",
    joiningDate: new Date("2026-01-01"),
    confirmationDate: new Date("2026-02-01"),
    exitDate: new Date("2026-03-30"),
    employmentTypeAtStart: EmploymentType.PROBATION,
  };
  const asOf = new Date("2026-02-28T18:00:00Z");
  expect(
    completedEarnedMonths(tenure, 2026, new Date(asOf.getTime() - 1)),
  ).toHaveLength(0);
  expect(
    completedEarnedMonths(tenure, 2026, asOf).map(({ start }) =>
      start.getUTCMonth(),
    ),
  ).toEqual([1]);
  expect(
    completedEarnedMonths(
      { ...tenure, confirmationDate: new Date("2026-02-02") },
      2026,
      new Date("2026-05-01"),
    ),
  ).toHaveLength(0);
  expect(
    completedEarnedMonths({ ...tenure, confirmationDate: null }, 2026, asOf),
  ).toHaveLength(0);
});
