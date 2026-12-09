import { AttendanceStatus } from "@prisma/client";
import { z } from "zod";
import {
  countDaysInclusive,
  getOverrideTimestampBounds,
  MAX_COMPANY_RANGE_DAYS,
  MAX_OVERRIDE_DURATION_HOURS,
  MS_PER_HOUR,
  parseDateOnlyToUtcMidnight,
} from "@/modules/attendance/time";

const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const emptyToNull = (value: unknown) =>
  value === null ||
  value === undefined ||
  (typeof value === "string" && value.trim() === "")
    ? null
    : value;

const optionalTrimmedString = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v && v.length > 0 ? v : undefined));

const optionalNullableNotes = z.preprocess(
  emptyToNull,
  z.string().trim().max(500).nullable(),
);

export const dateStringSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format")
  .refine((val) => {
    try {
      parseDateOnlyToUtcMidnight(val);
      return true;
    } catch {
      return false;
    }
  }, "Invalid calendar date");

export const monthStringSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Month must be in YYYY-MM format")
  .refine((val) => {
    const year = Number(val.slice(0, 4));
    return year >= 2000 && year <= 2100;
  }, "Month year must be between 2000 and 2100");

export const myAttendanceQuerySchema = z.object({
  month: z.preprocess(emptyToUndefined, monthStringSchema.optional()),
});

export const teamAttendanceQuerySchema = z.object({
  month: z.preprocess(emptyToUndefined, monthStringSchema.optional()),
  employeeId: optionalTrimmedString,
});

export const companyAttendanceQuerySchema = z
  .object({
    from: z.preprocess(emptyToUndefined, dateStringSchema.optional()),
    to: z.preprocess(emptyToUndefined, dateStringSchema.optional()),
    departmentId: optionalTrimmedString,
    status: z.preprocess(
      emptyToUndefined,
      z.nativeEnum(AttendanceStatus).optional(),
    ),
    search: z
      .string()
      .trim()
      .max(100)
      .optional()
      .transform((v) => (v && v.length > 0 ? v : undefined)),
    page: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).default(1),
    ),
    pageSize: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(100).default(20),
    ),
  })
  .superRefine((data, ctx) => {
    if (data.from && data.to) {
      if (data.from > data.to) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["to"],
          message: "End date must be on or after start date",
        });
        return;
      }
      if (countDaysInclusive(data.from, data.to) > MAX_COMPANY_RANGE_DAYS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["to"],
          message: `Date range cannot exceed ${MAX_COMPANY_RANGE_DAYS} days`,
        });
      }
    }
  });

export const finalizeAttendanceSchema = z
  .object({
    date: z.preprocess(emptyToUndefined, dateStringSchema.optional()),
    fromDate: z.preprocess(emptyToUndefined, dateStringSchema.optional()),
    toDate: z.preprocess(emptyToUndefined, dateStringSchema.optional()),
  })
  .superRefine((data, ctx) => {
    if ((data.fromDate && !data.toDate) || (!data.fromDate && data.toDate)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [data.fromDate ? "toDate" : "fromDate"],
        message: "Both fromDate and toDate are required for a range",
      });
      return;
    }
    if (data.fromDate && data.toDate) {
      if (data.fromDate > data.toDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["toDate"],
          message: "End date must be on or after start date",
        });
        return;
      }
      if (countDaysInclusive(data.fromDate, data.toDate) > 31) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["toDate"],
          message: "Catch-up finalization range cannot exceed 31 days",
        });
      }
    }
  });

export const overrideAttendanceSchema = z
  .object({
    employeeId: z.string().trim().min(1, "Employee is required"),
    attendanceDate: dateStringSchema,
    status: z.nativeEnum(AttendanceStatus),
    checkInAt: z.preprocess(emptyToNull, z.coerce.date().nullable()).optional(),
    checkOutAt: z
      .preprocess(emptyToNull, z.coerce.date().nullable())
      .optional(),
    overrideReason: z
      .string()
      .trim()
      .min(10, "Override reason must be at least 10 characters")
      .max(500, "Override reason cannot exceed 500 characters"),
  })
  .superRefine((data, ctx) => {
    const checkIn = data.checkInAt ?? null;
    const checkOut = data.checkOutAt ?? null;

    if (checkOut && !checkIn) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["checkInAt"],
        message: "Check-in time is required when check-out time is provided",
      });
    }

    if (checkIn && checkOut) {
      if (checkOut.getTime() < checkIn.getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["checkOutAt"],
          message: "Check-out time must be on or after check-in time",
        });
      } else if (
        checkOut.getTime() - checkIn.getTime() >
        MAX_OVERRIDE_DURATION_HOURS * MS_PER_HOUR
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["checkOutAt"],
          message: `Shift duration cannot exceed ${MAX_OVERRIDE_DURATION_HOURS} hours`,
        });
      }
    }

    const { minUtc, maxUtc } = getOverrideTimestampBounds(data.attendanceDate);
    if (
      checkIn &&
      (checkIn.getTime() < minUtc.getTime() ||
        checkIn.getTime() > maxUtc.getTime())
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["checkInAt"],
        message: "Check-in time must fall within the attendance date window",
      });
    }
    if (
      checkOut &&
      (checkOut.getTime() < minUtc.getTime() ||
        checkOut.getTime() > maxUtc.getTime())
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["checkOutAt"],
        message: "Check-out time must fall within the attendance date window",
      });
    }
  });

export const publicHolidayListQuerySchema = z.object({
  year: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(2000).max(2100).optional(),
  ),
  includeArchived: z.preprocess(
    emptyToUndefined,
    z.coerce.boolean().default(false),
  ),
});

export const createPublicHolidaySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Holiday name must be at least 2 characters")
    .max(120, "Holiday name cannot exceed 120 characters"),
  date: dateStringSchema,
  isLunar: z.coerce.boolean().default(false),
  notes: optionalNullableNotes.optional(),
});

export const updatePublicHolidaySchema = z.object({
  id: z.string().trim().min(1, "Holiday ID is required"),
  name: z
    .string()
    .trim()
    .min(2, "Holiday name must be at least 2 characters")
    .max(120, "Holiday name cannot exceed 120 characters"),
  date: dateStringSchema,
  isLunar: z.coerce.boolean().default(false),
  notes: optionalNullableNotes.optional(),
});

export const togglePublicHolidayArchiveSchema = z.object({
  id: z.string().trim().min(1, "Holiday ID is required"),
  isActive: z.boolean(),
});

export type MyAttendanceQuery = z.infer<typeof myAttendanceQuerySchema>;
export type TeamAttendanceQuery = z.infer<typeof teamAttendanceQuerySchema>;
export type CompanyAttendanceQuery = z.infer<
  typeof companyAttendanceQuerySchema
>;
export type FinalizeAttendanceInput = z.infer<typeof finalizeAttendanceSchema>;
export type OverrideAttendanceInput = z.infer<typeof overrideAttendanceSchema>;
export type CreatePublicHolidayInput = z.infer<
  typeof createPublicHolidaySchema
>;
export type UpdatePublicHolidayInput = z.infer<
  typeof updatePublicHolidaySchema
>;
