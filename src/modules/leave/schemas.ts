import { LeaveDuration } from "@prisma/client";
import { z } from "zod";
import { selfServiceLeaveTypes } from "@/modules/leave/labels";

export const applyLeaveSchema = z
  .object({
    leaveType: z.enum(selfServiceLeaveTypes, { error: "Choose a leave type." }),
    duration: z.enum(LeaveDuration, { error: "Choose a duration." }),
    startDate: z.iso.date({ error: "Enter a valid start date." }),
    endDate: z.iso.date({ error: "Enter a valid end date." }),
    reason: z
      .string({ error: "Enter a reason for your request." })
      .trim()
      .min(1, "Enter a reason for your request.")
      .max(2000, "Keep your reason to 2,000 characters or fewer."),
  })
  .refine(
    ({ startDate, endDate }) =>
      startDate <= endDate &&
      Number(endDate.slice(0, 4)) - Number(startDate.slice(0, 4)) <= 1,
    { message: "Choose a date range within two adjacent leave years." },
  );

export const leaveReviewPermission = {
  hr: "leave:approve_hr",
  manager: "leave:approve_manager",
} as const;

export const reviewLeaveSchema = z
  .object({
    requestId: z.string().min(1).max(100),
    stage: z.enum(["hr", "manager"]),
    decision: z.enum(["approve", "reject"]),
    reason: z
      .string()
      .trim()
      .max(2000, "Keep the review reason to 2,000 characters or fewer.")
      .default(""),
    proofReviewed: z.boolean().default(false),
  })
  .refine(
    ({ decision, reason }) => decision !== "reject" || reason.length > 0,
    {
      message: "Enter a reason before rejecting this request.",
      path: ["reason"],
    },
  );

export const assignLeaveReviewerSchema = z.object({
  requestId: z.string().min(1).max(100),
  reviewerId: z.string().min(1, "Choose a reviewer.").max(100),
});

export const cancelLeaveSchema = z.object({
  requestId: z.string().min(1).max(100),
  reason: z.string().trim().max(2000).optional(),
  version: z.iso.datetime().optional(),
});

export const correctLeaveSchema = z.discriminatedUnion("decision", [
  z.object({
    ...cancelLeaveSchema.shape,
    reason: z
      .string()
      .trim()
      .min(1, "Enter a reason for the correction.")
      .max(2000),
    version: z.iso.datetime(),
    decision: z.literal("cancel"),
  }),
  z.object({
    ...cancelLeaveSchema.shape,
    reason: z
      .string()
      .trim()
      .min(1, "Enter a reason for the correction.")
      .max(2000),
    version: z.iso.datetime(),
    decision: z.literal("recalculate"),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    duration: z.enum(LeaveDuration),
    proofReviewed: z.boolean().default(false),
  }),
]);
