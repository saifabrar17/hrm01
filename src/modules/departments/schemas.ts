import { z } from "zod";

export const createDepartmentSchema = z.object({
  name: z.string().trim().min(2, "Department name is required").max(100),
  code: z
    .string()
    .trim()
    .min(2, "Department code is required")
    .max(20)
    .regex(
      /^[A-Za-z0-9_-]+$/,
      "Code may only contain letters, numbers, hyphens, and underscores",
    )
    .transform((v) => v.toUpperCase()),
  headEmployeeId: z.string().trim().optional().nullable(),
});

export const updateDepartmentSchema = createDepartmentSchema.extend({
  id: z.string().min(1, "Department ID is required"),
});

export const archiveDepartmentSchema = z.object({
  id: z.string().min(1, "Department ID is required"),
  isActive: z.boolean(),
});

export const createDesignationSchema = z.object({
  title: z.string().trim().min(2, "Designation title is required").max(100),
  grade: z
    .string()
    .trim()
    .max(20)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export const updateDesignationSchema = createDesignationSchema.extend({
  id: z.string().min(1, "Designation ID is required"),
});

export const archiveDesignationSchema = z.object({
  id: z.string().min(1, "Designation ID is required"),
  isActive: z.boolean(),
});

export type CreateDepartmentInput = z.infer<typeof createDepartmentSchema>;
export type UpdateDepartmentInput = z.infer<typeof updateDepartmentSchema>;
export type CreateDesignationInput = z.infer<typeof createDesignationSchema>;
export type UpdateDesignationInput = z.infer<typeof updateDesignationSchema>;
