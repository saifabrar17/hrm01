"use server";

import { LeaveDuration, LeaveRequestStatus } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { AppError } from "@/lib/errors";
import { requirePermission, requireUser } from "@/modules/auth/dal";
import { cancelLeaveRequest } from "@/modules/leave/cancellation";
import { correctLeaveRequest } from "@/modules/leave/corrections";
import {
  assignLeaveReviewer,
  reviewLeaveRequest,
} from "@/modules/leave/review";
import {
  applyLeaveSchema,
  assignLeaveReviewerSchema,
  cancelLeaveSchema,
  correctLeaveSchema,
  leaveReviewPermission,
  reviewLeaveSchema,
} from "@/modules/leave/schemas";
import { applyLeave } from "@/modules/leave/service";

export interface LeaveFormState {
  formKey?: string;
  error?: string;
  submittedDays?: string;
}

export interface LeaveReviewFormState {
  error?: string;
}

function refreshLeaveViews() {
  revalidatePath("/leave");
  revalidatePath("/leave/approvals");
  revalidatePath("/leave/approvals/hr");
}

function refreshAttendanceViews() {
  revalidatePath("/attendance");
  revalidatePath("/attendance/team");
  revalidatePath("/attendance/company");
}

export async function cancelLeaveAction(
  _previous: LeaveReviewFormState,
  formData: FormData,
): Promise<LeaveReviewFormState> {
  const parsed = cancelLeaveSchema.safeParse({
    requestId: formData.get("requestId"),
    version: formData.get("version"),
    reason: formData.get("reason") ?? undefined,
  });
  if (!parsed.success) return { error: "Check the cancellation details." };
  try {
    const actor = await requireUser();
    await cancelLeaveRequest(actor, parsed.data);
    refreshLeaveViews();
    refreshAttendanceViews();
    return {};
  } catch (error) {
    return {
      error:
        error instanceof AppError
          ? error.message
          : "Could not cancel this request. Please try again.",
    };
  }
}

export async function correctLeaveAction(
  _previous: LeaveReviewFormState,
  formData: FormData,
): Promise<LeaveReviewFormState> {
  const startDate = formData.get("startDate");
  const duration = formData.get("duration");
  const parsed = correctLeaveSchema.safeParse({
    requestId: formData.get("requestId"),
    version: formData.get("version"),
    decision: formData.get("decision"),
    reason: formData.get("reason"),
    startDate,
    endDate:
      duration === LeaveDuration.FULL_DAY ? formData.get("endDate") : startDate,
    duration,
    proofReviewed: formData.get("proofReviewed") === "on",
  });
  if (!parsed.success)
    return {
      error: parsed.error.issues[0]?.message ?? "Check the correction details.",
    };
  try {
    const actor = await requirePermission("leave:approve_hr");
    await correctLeaveRequest(actor, parsed.data);
    refreshLeaveViews();
    refreshAttendanceViews();
    return {};
  } catch (error) {
    return {
      error:
        error instanceof AppError
          ? error.message
          : "Could not save the correction. Please try again.",
    };
  }
}

export async function reviewLeaveAction(
  _previous: LeaveReviewFormState,
  formData: FormData,
): Promise<LeaveReviewFormState> {
  const parsed = reviewLeaveSchema.safeParse({
    requestId: formData.get("requestId"),
    stage: formData.get("stage"),
    decision: formData.get("decision"),
    reason: formData.get("reason") ?? undefined,
    proofReviewed: formData.get("proofReviewed") === "on",
  });
  if (!parsed.success)
    return {
      error: parsed.error.issues[0]?.message ?? "Check the review details.",
    };
  try {
    const actor = await requirePermission(
      leaveReviewPermission[parsed.data.stage],
    );
    const review = await reviewLeaveRequest(actor, parsed.data);
    refreshLeaveViews();
    if (review.status === LeaveRequestStatus.APPROVED) {
      refreshAttendanceViews();
    }
    return {};
  } catch (error) {
    return {
      error:
        error instanceof AppError
          ? error.message
          : "Could not save this review. Please try again.",
    };
  }
}

export async function assignLeaveReviewerAction(
  _previous: LeaveReviewFormState,
  formData: FormData,
): Promise<LeaveReviewFormState> {
  const parsed = assignLeaveReviewerSchema.safeParse({
    requestId: formData.get("requestId"),
    reviewerId: formData.get("reviewerId"),
  });
  if (!parsed.success) return { error: "Choose a reviewer." };
  try {
    const actor = await requirePermission(leaveReviewPermission.hr);
    await assignLeaveReviewer(actor, parsed.data);
    refreshLeaveViews();
    return {};
  } catch (error) {
    return {
      error:
        error instanceof AppError
          ? error.message
          : "Could not assign this reviewer. Please try again.",
    };
  }
}

export async function applyLeaveAction(
  previous: LeaveFormState,
  formData: FormData,
): Promise<LeaveFormState> {
  const formKey =
    typeof previous?.formKey === "string" ? previous.formKey : undefined;
  try {
    const actor = await requirePermission("leave:apply");
    const duration = formData.get("duration");
    const startDate = formData.get("startDate");
    const halfDay =
      duration === LeaveDuration.FIRST_HALF ||
      duration === LeaveDuration.SECOND_HALF;
    const parsed = applyLeaveSchema.safeParse({
      leaveType: formData.get("leaveType"),
      duration,
      startDate,
      endDate: halfDay ? startDate : formData.get("endDate"),
      reason: formData.get("reason"),
    });
    if (!parsed.success) {
      return {
        formKey,
        error: parsed.error.issues[0]?.message ?? "Check your request details.",
      };
    }

    const request = await applyLeave(actor, parsed.data);
    refreshLeaveViews();
    return { formKey: request.id, submittedDays: request.totalDays };
  } catch (error) {
    return {
      formKey,
      error:
        error instanceof AppError
          ? error.message
          : "Could not submit your leave request. Please try again.",
    };
  }
}
