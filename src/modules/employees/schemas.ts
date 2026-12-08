import { EmployeeStatus, EmploymentType, Role } from "@prisma/client";
import { z } from "zod";

export const EMPLOYEE_SORT_FIELDS = [
  "employeeCode",
  "name",
  "currentJoiningDate",
  "status",
  "department",
] as const;

export type EmployeeSortField = (typeof EMPLOYEE_SORT_FIELDS)[number];

const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optionalTrimmedString = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => (v && v.length > 0 ? v : null));

export const employeeListQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  departmentId: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  status: z.preprocess(
    emptyToUndefined,
    z.nativeEnum(EmployeeStatus).optional(),
  ),
  employmentType: z.preprocess(
    emptyToUndefined,
    z.nativeEnum(EmploymentType).optional(),
  ),
  managerId: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  sortBy: z.preprocess(
    emptyToUndefined,
    z.enum(EMPLOYEE_SORT_FIELDS).default("employeeCode"),
  ),
  sortDir: z.preprocess(
    emptyToUndefined,
    z.enum(["asc", "desc"]).default("asc"),
  ),
  page: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).default(1),
  ),
  pageSize: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(100).default(20),
  ),
});

export const createEmployeeSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(100),
  lastName: z.string().trim().min(1, "Last name is required").max(100),
  workEmail: z
    .string()
    .trim()
    .toLowerCase()
    .email("Valid work email is required"),
  departmentId: z.string().min(1, "Department is required"),
  designationId: z.string().min(1, "Designation is required"),
  defaultShiftId: z.string().min(1, "Default shift is required"),
  managerId: optionalTrimmedString,
  employmentType: z
    .nativeEnum(EmploymentType)
    .default(EmploymentType.PROBATION),
  currentJoiningDate: z.coerce.date(),
  confirmationDate: z.coerce.date().optional().nullable(),
  baseSalary: z.coerce
    .number()
    .min(0, "Base salary cannot be negative")
    .max(999999999.99),
  currency: z.string().trim().min(3).max(10).default("BDT"),
  nid: optionalTrimmedString,
  personalPhone: optionalTrimmedString,
  personalEmail: optionalTrimmedString,
  homeAddress: optionalTrimmedString,
  emergencyContactName: optionalTrimmedString,
  emergencyContactPhone: optionalTrimmedString,
  createLogin: z.boolean().default(false),
  userRole: z.nativeEnum(Role).default(Role.EMPLOYEE),
});

export const updateEmployeeSchema = z.object({
  id: z.string().min(1, "Employee ID is required"),
  updatedAt: z.coerce.date(),
  firstName: z.string().trim().min(1, "First name is required").max(100),
  lastName: z.string().trim().min(1, "Last name is required").max(100),
  workEmail: z
    .string()
    .trim()
    .toLowerCase()
    .email("Valid work email is required"),
  departmentId: z.string().min(1, "Department is required"),
  designationId: z.string().min(1, "Designation is required"),
  defaultShiftId: z.string().min(1, "Default shift is required"),
  managerId: optionalTrimmedString,
  baseSalary: z.coerce
    .number()
    .min(0, "Base salary cannot be negative")
    .max(999999999.99),
  currency: z.string().trim().min(3).max(10).default("BDT"),
  userRole: z.nativeEnum(Role).optional().nullable(),
  nid: optionalTrimmedString,
  personalPhone: optionalTrimmedString,
  personalEmail: optionalTrimmedString,
  homeAddress: optionalTrimmedString,
  emergencyContactName: optionalTrimmedString,
  emergencyContactPhone: optionalTrimmedString,
});

export const confirmEmployeeSchema = z.object({
  employeeId: z.string().min(1, "Employee ID is required"),
  confirmationDate: z.coerce.date(),
});

export const deactivateEmployeeSchema = z.object({
  employeeId: z.string().min(1, "Employee ID is required"),
  exitDate: z.coerce.date(),
  exitReason: z.string().trim().min(2, "Exit reason is required").max(500),
});

export const reactivateEmployeeSchema = z.object({
  employeeId: z.string().min(1, "Employee ID is required"),
  joiningDate: z.coerce.date(),
  employmentType: z
    .nativeEnum(EmploymentType)
    .default(EmploymentType.PROBATION),
  departmentId: z.string().min(1, "Department is required"),
  designationId: z.string().min(1, "Designation is required"),
  defaultShiftId: z.string().min(1, "Default shift is required"),
  managerId: optionalTrimmedString,
  confirmationDate: z.coerce.date().optional().nullable(),
});

export const resendSetupLinkSchema = z.object({
  employeeId: z.string().min(1, "Employee ID is required"),
});

export type EmployeeListQuery = z.infer<typeof employeeListQuerySchema>;
export type EmployeeListQueryInput = z.input<typeof employeeListQuerySchema>;
export type CreateEmployeeInput = z.input<typeof createEmployeeSchema>;
export type UpdateEmployeeInput = z.input<typeof updateEmployeeSchema>;
export type ConfirmEmployeeInput = z.input<typeof confirmEmployeeSchema>;
export type DeactivateEmployeeInput = z.input<typeof deactivateEmployeeSchema>;
export type ReactivateEmployeeInput = z.input<typeof reactivateEmployeeSchema>;
