"use server";

import { revalidatePath } from "next/cache";
import { AppError } from "@/lib/errors";
import { requirePermission } from "@/modules/auth/dal";
import { checkIn, checkOut } from "@/modules/attendance/service";

export interface AttendanceActionResult {
  ok: boolean;
  id?: string;
  error?: string;
}

function handleActionError(error: unknown): AttendanceActionResult {
  if (error instanceof AppError) {
    return { ok: false, error: error.message };
  }
  return { ok: false, error: "An unexpected error occurred." };
}

export async function checkInAction(): Promise<AttendanceActionResult> {
  try {
    const actor = await requirePermission("attendance:checkin");
    const record = await checkIn(actor);
    revalidatePath("/attendance");
    return { ok: true, id: record.id };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function checkOutAction(): Promise<AttendanceActionResult> {
  try {
    const actor = await requirePermission("attendance:checkin");
    const record = await checkOut(actor);
    revalidatePath("/attendance");
    return { ok: true, id: record.id };
  } catch (error) {
    return handleActionError(error);
  }
}
