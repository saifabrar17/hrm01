"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { AppError } from "@/lib/errors";
import { requirePermission } from "@/modules/auth/dal";
import {
  confirmEmployeeSchema,
  createEmployeeSchema,
  deactivateEmployeeSchema,
  reactivateEmployeeSchema,
  resendSetupLinkSchema,
  updateEmployeeSchema,
} from "@/modules/employees/schemas";
import {
  confirmEmployee,
  createEmployee,
  deactivateEmployee,
  reactivateEmployee,
  resendEmployeeSetupLink,
  updateEmployee,
} from "@/modules/employees/service";

export interface EmployeeActionResult {
  ok: boolean;
  id?: string;
  error?: string;
}

function handleActionError(error: unknown): EmployeeActionResult {
  if (error instanceof AppError) {
    return { ok: false, error: error.message };
  }
  return { ok: false, error: "An unexpected error occurred." };
}

async function getAppOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? "http";
  return `${proto}://${host}`;
}

export async function createEmployeeAction(
  formData: FormData,
): Promise<EmployeeActionResult> {
  try {
    const actor = await requirePermission("employees:write");
    const parsed = createEmployeeSchema.safeParse({
      firstName: formData.get("firstName"),
      lastName: formData.get("lastName"),
      workEmail: formData.get("workEmail"),
      departmentId: formData.get("departmentId"),
      designationId: formData.get("designationId"),
      defaultShiftId: formData.get("defaultShiftId"),
      managerId: formData.get("managerId") || null,
      employmentType: formData.get("employmentType") || undefined,
      currentJoiningDate: formData.get("currentJoiningDate"),
      confirmationDate: formData.get("confirmationDate") || null,
      baseSalary: formData.get("baseSalary"),
      currency: formData.get("currency") || undefined,
      nid: formData.get("nid") || null,
      personalPhone: formData.get("personalPhone") || null,
      personalEmail: formData.get("personalEmail") || null,
      homeAddress: formData.get("homeAddress") || null,
      emergencyContactName: formData.get("emergencyContactName") || null,
      emergencyContactPhone: formData.get("emergencyContactPhone") || null,
      createLogin: formData.get("createLogin") === "true",
      userRole: formData.get("userRole") || undefined,
    });

    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid employee input.",
      };
    }

    const appOrigin = await getAppOrigin();
    const created = await createEmployee(actor, parsed.data, undefined, {
      appOrigin,
    });

    revalidatePath("/employees");
    return { ok: true, id: created.id };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function updateEmployeeAction(
  formData: FormData,
): Promise<EmployeeActionResult> {
  try {
    const actor = await requirePermission("employees:write");
    const parsed = updateEmployeeSchema.safeParse({
      id: formData.get("id"),
      updatedAt: formData.get("updatedAt"),
      firstName: formData.get("firstName"),
      lastName: formData.get("lastName"),
      workEmail: formData.get("workEmail"),
      departmentId: formData.get("departmentId"),
      designationId: formData.get("designationId"),
      defaultShiftId: formData.get("defaultShiftId"),
      managerId: formData.get("managerId") || null,
      baseSalary: formData.get("baseSalary"),
      currency: formData.get("currency") || undefined,
      userRole: formData.get("userRole") || null,
      nid: formData.get("nid") || null,
      personalPhone: formData.get("personalPhone") || null,
      personalEmail: formData.get("personalEmail") || null,
      homeAddress: formData.get("homeAddress") || null,
      emergencyContactName: formData.get("emergencyContactName") || null,
      emergencyContactPhone: formData.get("emergencyContactPhone") || null,
    });

    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid employee update.",
      };
    }

    await updateEmployee(actor, parsed.data);
    revalidatePath("/employees");
    revalidatePath(`/employees/${parsed.data.id}`);
    return { ok: true, id: parsed.data.id };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function confirmEmployeeAction(
  formData: FormData,
): Promise<EmployeeActionResult> {
  try {
    const actor = await requirePermission("employees:write");
    const parsed = confirmEmployeeSchema.safeParse({
      employeeId: formData.get("employeeId"),
      confirmationDate: formData.get("confirmationDate"),
    });

    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid confirmation input.",
      };
    }

    await confirmEmployee(actor, parsed.data);
    revalidatePath("/employees");
    revalidatePath(`/employees/${parsed.data.employeeId}`);
    return { ok: true, id: parsed.data.employeeId };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function deactivateEmployeeAction(
  formData: FormData,
): Promise<EmployeeActionResult> {
  try {
    const actor = await requirePermission("employees:write");
    const parsed = deactivateEmployeeSchema.safeParse({
      employeeId: formData.get("employeeId"),
      exitDate: formData.get("exitDate"),
      exitReason: formData.get("exitReason"),
    });

    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid deactivation input.",
      };
    }

    await deactivateEmployee(actor, parsed.data);
    revalidatePath("/employees");
    revalidatePath(`/employees/${parsed.data.employeeId}`);
    return { ok: true, id: parsed.data.employeeId };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function reactivateEmployeeAction(
  formData: FormData,
): Promise<EmployeeActionResult> {
  try {
    const actor = await requirePermission("employees:write");
    const parsed = reactivateEmployeeSchema.safeParse({
      employeeId: formData.get("employeeId"),
      joiningDate: formData.get("joiningDate"),
      employmentType: formData.get("employmentType") || undefined,
      departmentId: formData.get("departmentId"),
      designationId: formData.get("designationId"),
      defaultShiftId: formData.get("defaultShiftId"),
      managerId: formData.get("managerId") || null,
      confirmationDate: formData.get("confirmationDate") || null,
    });

    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid reactivation input.",
      };
    }

    const appOrigin = await getAppOrigin();
    await reactivateEmployee(actor, parsed.data, undefined, { appOrigin });
    revalidatePath("/employees");
    revalidatePath(`/employees/${parsed.data.employeeId}`);
    return { ok: true, id: parsed.data.employeeId };
  } catch (error) {
    return handleActionError(error);
  }
}

export async function resendEmployeeSetupLinkAction(
  employeeId: string,
): Promise<EmployeeActionResult> {
  try {
    const actor = await requirePermission("users:reset_password");
    const parsed = resendSetupLinkSchema.safeParse({ employeeId });
    if (!parsed.success) {
      return { ok: false, error: "Invalid employee ID." };
    }

    const appOrigin = await getAppOrigin();
    await resendEmployeeSetupLink(actor, parsed.data.employeeId, undefined, {
      appOrigin,
    });
    return { ok: true, id: parsed.data.employeeId };
  } catch (error) {
    return handleActionError(error);
  }
}
