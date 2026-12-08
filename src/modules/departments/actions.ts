"use server";

import { revalidatePath } from "next/cache";
import { AppError } from "@/lib/errors";
import { requirePermission } from "@/modules/auth/dal";
import {
  archiveDepartmentSchema,
  archiveDesignationSchema,
  createDepartmentSchema,
  createDesignationSchema,
  updateDepartmentSchema,
  updateDesignationSchema,
} from "@/modules/departments/schemas";
import {
  createDepartment,
  createDesignation,
  setDepartmentArchiveStatus,
  setDesignationArchiveStatus,
  updateDepartment,
  updateDesignation,
} from "@/modules/departments/service";

export interface ActionResult {
  ok: boolean;
  error?: string;
}

function handleActionError(error: unknown): ActionResult {
  if (error instanceof AppError) {
    return { ok: false, error: error.message };
  }
  return { ok: false, error: "An unexpected error occurred." };
}

export async function createDepartmentAction(
  formData: FormData,
): Promise<ActionResult> {
  try {
    const actor = await requirePermission("departments:write");
    const parsed = createDepartmentSchema.safeParse({
      name: formData.get("name"),
      code: formData.get("code"),
      headEmployeeId: formData.get("headEmployeeId") || null,
    });
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid department input.",
      };
    }

    await createDepartment(actor, parsed.data);
    revalidatePath("/departments");
    return { ok: true };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function updateDepartmentAction(
  formData: FormData,
): Promise<ActionResult> {
  try {
    const actor = await requirePermission("departments:write");
    const parsed = updateDepartmentSchema.safeParse({
      id: formData.get("id"),
      name: formData.get("name"),
      code: formData.get("code"),
      headEmployeeId: formData.get("headEmployeeId") || null,
    });
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid department input.",
      };
    }

    await updateDepartment(actor, parsed.data);
    revalidatePath("/departments");
    return { ok: true };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function setDepartmentArchiveAction(
  id: string,
  isActive: boolean,
): Promise<ActionResult> {
  try {
    const actor = await requirePermission("departments:write");
    const parsed = archiveDepartmentSchema.safeParse({ id, isActive });
    if (!parsed.success) {
      return { ok: false, error: "Invalid archive request." };
    }

    await setDepartmentArchiveStatus(actor, parsed.data);
    revalidatePath("/departments");
    return { ok: true };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function createDesignationAction(
  formData: FormData,
): Promise<ActionResult> {
  try {
    const actor = await requirePermission("departments:write");
    const parsed = createDesignationSchema.safeParse({
      title: formData.get("title"),
      grade: formData.get("grade") || null,
    });
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid designation input.",
      };
    }

    await createDesignation(actor, parsed.data);
    revalidatePath("/designations");
    return { ok: true };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function updateDesignationAction(
  formData: FormData,
): Promise<ActionResult> {
  try {
    const actor = await requirePermission("departments:write");
    const parsed = updateDesignationSchema.safeParse({
      id: formData.get("id"),
      title: formData.get("title"),
      grade: formData.get("grade") || null,
    });
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid designation input.",
      };
    }

    await updateDesignation(actor, parsed.data);
    revalidatePath("/designations");
    return { ok: true };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function setDesignationArchiveAction(
  id: string,
  isActive: boolean,
): Promise<ActionResult> {
  try {
    const actor = await requirePermission("departments:write");
    const parsed = archiveDesignationSchema.safeParse({ id, isActive });
    if (!parsed.success) {
      return { ok: false, error: "Invalid archive request." };
    }

    await setDesignationArchiveStatus(actor, parsed.data);
    revalidatePath("/designations");
    return { ok: true };
  } catch (error) {
    return handleActionError(error);
  }
}
