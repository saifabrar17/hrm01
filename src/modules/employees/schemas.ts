import { EmployeeStatus, EmploymentType } from "@prisma/client";
import { z } from "zod";

export const EMPLOYEE_SORT_FIELDS = [
  "employeeCode",
  "name",
  "currentJoiningDate",
  "status",
  "department",
] as const;

export type EmployeeSortField = (typeof EMPLOYEE_SORT_FIELDS)[number];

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
  status: z.nativeEnum(EmployeeStatus).optional(),
  employmentType: z.nativeEnum(EmploymentType).optional(),
  managerId: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  sortBy: z.enum(EMPLOYEE_SORT_FIELDS).default("employeeCode"),
  sortDir: z.enum(["asc", "desc"]).default("asc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type EmployeeListQuery = z.infer<typeof employeeListQuerySchema>;
export type EmployeeListQueryInput = z.input<typeof employeeListQuerySchema>;
