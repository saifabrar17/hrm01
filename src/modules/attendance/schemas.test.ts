import { AttendanceStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  companyAttendanceQuerySchema,
  createPublicHolidaySchema,
  dateStringSchema,
  finalizeAttendanceSchema,
  myAttendanceQuerySchema,
  overrideAttendanceSchema,
} from "@/modules/attendance/schemas";

describe("attendance Zod schemas", () => {
  it("validates calendar date strings and rejects impossible dates", () => {
    expect(dateStringSchema.parse("2026-12-08")).toBe("2026-12-08");
    expect(() => dateStringSchema.parse("2026-02-30")).toThrow();
    expect(() => dateStringSchema.parse("12-08-2026")).toThrow();
  });

  it("caps company attendance date range at 92 days and requires valid pagination", () => {
    const valid92 = companyAttendanceQuerySchema.parse({
      from: "2026-01-01",
      to: "2026-04-02", // 31 + 28 + 31 + 2 = 92 days
      departmentId: "",
      status: "",
      page: "",
      pageSize: "",
    });
    expect(valid92.page).toBe(1);
    expect(valid92.pageSize).toBe(20);
    expect(valid92.departmentId).toBeUndefined();
    expect(valid92.status).toBeUndefined();

    expect(() =>
      companyAttendanceQuerySchema.parse({
        from: "2026-01-01",
        to: "2026-04-03", // 93 days
      }),
    ).toThrow(/92 days/);

    expect(() =>
      companyAttendanceQuerySchema.parse({
        from: "2026-05-10",
        to: "2026-05-01",
      }),
    ).toThrow(/on or after/);

    expect(() =>
      companyAttendanceQuerySchema.parse({ page: 0, pageSize: 101 }),
    ).toThrow();
  });

  it("enforces overrideReason >= 10 chars, timestamp pairing, <= 24h duration, and date window", () => {
    const base = {
      employeeId: "emp_1",
      attendanceDate: "2026-12-08",
      status: AttendanceStatus.PRESENT,
      checkInAt: "2026-12-08T03:00:00.000Z",
      checkOutAt: "2026-12-08T11:00:00.000Z",
      overrideReason: "Verified manual correction by HR",
    };
    expect(overrideAttendanceSchema.parse(base).overrideReason).toBe(
      "Verified manual correction by HR",
    );

    expect(() =>
      overrideAttendanceSchema.parse({ ...base, overrideReason: "Too short" }),
    ).toThrow(/at least 10 characters/);

    expect(() =>
      overrideAttendanceSchema.parse({ ...base, checkInAt: null }),
    ).toThrow(/Check-in time is required/);

    expect(() =>
      overrideAttendanceSchema.parse({
        ...base,
        checkOutAt: "2026-12-08T02:00:00.000Z",
      }),
    ).toThrow(/on or after check-in/);

    expect(() =>
      overrideAttendanceSchema.parse({
        ...base,
        checkOutAt: "2026-12-09T03:01:00.000Z", // 24h 1m
      }),
    ).toThrow(/cannot exceed 24 hours/);

    expect(() =>
      overrideAttendanceSchema.parse({
        ...base,
        checkInAt: "2026-12-05T03:00:00.000Z",
        checkOutAt: "2026-12-05T11:00:00.000Z",
      }),
    ).toThrow(/attendance date window/);
  });

  it("validates finalizeAttendanceSchema ranges up to 31 days", () => {
    expect(finalizeAttendanceSchema.parse({ date: "2026-12-07" })).toEqual({
      date: "2026-12-07",
      fromDate: undefined,
      toDate: undefined,
    });

    expect(() =>
      finalizeAttendanceSchema.parse({ fromDate: "2026-12-01" }),
    ).toThrow(/Both fromDate and toDate/);

    expect(() =>
      finalizeAttendanceSchema.parse({
        fromDate: "2026-11-01",
        toDate: "2026-12-05",
      }),
    ).toThrow(/cannot exceed 31 days/);
  });

  it("trims and length-limits public holiday name, validates date format, and normalizes empty notes to null", () => {
    const parsed = createPublicHolidaySchema.parse({
      name: "  Victory Day  ",
      date: "2026-12-16",
      isLunar: false,
      notes: "   ",
    });
    expect(parsed.name).toBe("Victory Day");
    expect(parsed.notes).toBeNull();

    expect(() =>
      createPublicHolidaySchema.parse({
        name: "A",
        date: "2026-12-16",
      }),
    ).toThrow(/at least 2 characters/);

    expect(() =>
      createPublicHolidaySchema.parse({
        name: "X".repeat(121),
        date: "2026-12-16",
      }),
    ).toThrow(/cannot exceed 120 characters/);

    expect(() =>
      createPublicHolidaySchema.parse({
        name: "Invalid Date Holiday",
        date: "2026-02-29",
      }),
    ).toThrow(/Invalid calendar date/);

    expect(() =>
      createPublicHolidaySchema.parse({
        name: "Bad Format Holiday",
        date: "16-12-2026",
      }),
    ).toThrow(/YYYY-MM-DD/);
  });

  it("validates ?month= in YYYY-MM (2000-2100) and rejects invalid/out-of-range months", () => {
    expect(myAttendanceQuerySchema.parse({ month: "2026-12" })).toEqual({
      month: "2026-12",
    });
    expect(myAttendanceQuerySchema.parse({ month: "" })).toEqual({
      month: undefined,
    });
    expect(() => myAttendanceQuerySchema.parse({ month: "2027-13" })).toThrow();
    expect(() => myAttendanceQuerySchema.parse({ month: "abc" })).toThrow();
    expect(() => myAttendanceQuerySchema.parse({ month: "1900-01" })).toThrow();
    expect(() => myAttendanceQuerySchema.parse({ month: "2101-01" })).toThrow();
  });
});
