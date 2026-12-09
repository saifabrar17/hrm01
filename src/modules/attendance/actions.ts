"use server";

import { AttendanceStatus } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { AppError } from "@/lib/errors";
import { requirePermission } from "@/modules/auth/dal";
import {
  createPublicHolidaySchema,
  finalizeAttendanceSchema,
  overrideAttendanceSchema,
  togglePublicHolidayArchiveSchema,
  updatePublicHolidaySchema,
} from "@/modules/attendance/schemas";
import {
  checkIn,
  checkOut,
  createPublicHoliday,
  finalizeAttendanceDay,
  finalizeAttendanceRange,
  overrideAttendance,
  togglePublicHolidayArchive,
  updatePublicHoliday,
} from "@/modules/attendance/service";

export interface AttendanceActionResult {
  ok: boolean;
  id?: string;
  createdCount?: number;
  recomputedCount?: number;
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

export async function finalizeAttendanceAction(
  formData: FormData,
): Promise<AttendanceActionResult> {
  try {
    const actor = await requirePermission("attendance:override");
    const parsed = finalizeAttendanceSchema.safeParse({
      date: formData.get("date") ?? undefined,
      fromDate: formData.get("fromDate") ?? undefined,
      toDate: formData.get("toDate") ?? undefined,
    });

    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid finalization input.",
      };
    }

    if (parsed.data.fromDate && parsed.data.toDate) {
      const res = await finalizeAttendanceRange(actor, parsed.data);
      revalidatePath("/attendance");
      revalidatePath("/attendance/company");
      revalidatePath("/attendance/team");
      return { ok: true, createdCount: res.totalCreatedCount };
    }

    const res = await finalizeAttendanceDay(actor, {
      date: parsed.data.date,
    });
    revalidatePath("/attendance");
    revalidatePath("/attendance/company");
    revalidatePath("/attendance/team");
    return { ok: true, createdCount: res.createdCount };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function overrideAttendanceAction(
  formData: FormData,
): Promise<AttendanceActionResult> {
  try {
    const actor = await requirePermission("attendance:override");
    const parsed = overrideAttendanceSchema.safeParse({
      employeeId: formData.get("employeeId"),
      attendanceDate: formData.get("attendanceDate"),
      status: formData.get("status") as AttendanceStatus,
      checkInAt: formData.get("checkInAt"),
      checkOutAt: formData.get("checkOutAt"),
      overrideReason: formData.get("overrideReason"),
    });

    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid override input.",
      };
    }

    const saved = await overrideAttendance(actor, parsed.data);
    revalidatePath("/attendance");
    revalidatePath("/attendance/company");
    revalidatePath("/attendance/team");
    return { ok: true, id: saved.id };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function createPublicHolidayAction(
  formData: FormData,
): Promise<AttendanceActionResult> {
  try {
    const actor = await requirePermission("holidays:manage");
    const parsed = createPublicHolidaySchema.safeParse({
      name: formData.get("name"),
      date: formData.get("date"),
      isLunar: formData.get("isLunar") === "true",
      notes: formData.get("notes"),
    });

    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid holiday input.",
      };
    }

    const res = await createPublicHoliday(actor, parsed.data);
    revalidatePath("/attendance/holidays");
    revalidatePath("/attendance/company");
    revalidatePath("/attendance");
    return {
      ok: true,
      id: res.holiday.id,
      recomputedCount: res.recomputedCount,
    };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function updatePublicHolidayAction(
  formData: FormData,
): Promise<AttendanceActionResult> {
  try {
    const actor = await requirePermission("holidays:manage");
    const parsed = updatePublicHolidaySchema.safeParse({
      id: formData.get("id"),
      name: formData.get("name"),
      date: formData.get("date"),
      isLunar: formData.get("isLunar") === "true",
      notes: formData.get("notes"),
    });

    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid holiday input.",
      };
    }

    const res = await updatePublicHoliday(actor, parsed.data);
    revalidatePath("/attendance/holidays");
    revalidatePath("/attendance/company");
    revalidatePath("/attendance");
    return {
      ok: true,
      id: res.holiday.id,
      recomputedCount: res.recomputedCount,
    };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function togglePublicHolidayArchiveAction(
  formData: FormData,
): Promise<AttendanceActionResult> {
  try {
    const actor = await requirePermission("holidays:manage");
    const parsed = togglePublicHolidayArchiveSchema.safeParse({
      id: formData.get("id"),
      isActive: formData.get("isActive") === "true",
    });

    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid holiday request.",
      };
    }

    const res = await togglePublicHolidayArchive(actor, parsed.data);
    revalidatePath("/attendance/holidays");
    revalidatePath("/attendance/company");
    revalidatePath("/attendance");
    return {
      ok: true,
      id: res.holiday.id,
      recomputedCount: res.recomputedCount,
    };
  } catch (error) {
    return handleActionError(error);
  }
}
