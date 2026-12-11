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

export interface LeaveFormState extends LeaveReviewFormState {
  formKey?: string;
  submittedDays?: string;
}

export interface LeaveReviewFormState {
  ok?: boolean;
  error?: string;
}

function handleActionError(error: unknown) {
  return {
    ok: false,
    error:
      error instanceof AppError
        ? error.message
        : "An unexpected error occurred.",
  };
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
  if (!parsed.success)
    return { ok: false, error: "Check the cancellation details." };
  try {
    const actor = await requireUser();
    await cancelLeaveRequest(actor, parsed.data);
    refreshLeaveViews();
    refreshAttendanceViews();
    return { ok: true };
  } catch (error) {
    return handleActionError(error);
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
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Check the correction details.",
    };
  try {
    const actor = await requirePermission("leave:approve_hr");
    await correctLeaveRequest(actor, parsed.data);
    refreshLeaveViews();
    refreshAttendanceViews();
    return { ok: true };
  } catch (error) {
    return handleActionError(error);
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
      ok: false,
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
    return { ok: true };
  } catch (error) {
    return handleActionError(error);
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
  if (!parsed.success) return { ok: false, error: "Choose a reviewer." };
  try {
    const actor = await requirePermission(leaveReviewPermission.hr);
    await assignLeaveReviewer(actor, parsed.data);
    refreshLeaveViews();
    return { ok: true };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function applyLeaveAction(
  _previous: LeaveFormState,
  formData: FormData,
): Promise<LeaveFormState> {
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
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Check your request details.",
      };
    }

    const request = await applyLeave(actor, parsed.data);
    refreshLeaveViews();
    return { ok: true, formKey: request.id, submittedDays: request.totalDays };
  } catch (error) {
    return handleActionError(error);
  }
}
