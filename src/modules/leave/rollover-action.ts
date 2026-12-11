"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { requirePermission } from "@/modules/auth/dal";
import {
  leaveRolloverPermission,
  runLeaveRollover,
} from "@/modules/leave/rollover";

export async function runLeaveRolloverAction(
  _previous: { ok?: boolean; error?: string },
  formData: FormData,
): Promise<{ ok?: boolean; error?: string }> {
  const parsed = z
    .object({
      year: z
        .string()
        .regex(/^\d{4}$/)
        .transform(Number),
      version: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .safeParse({
      year: formData.get("year"),
      version: formData.get("version"),
    });
  if (!parsed.success)
    return { ok: false, error: "Load the rollover preview before running it." };
  try {
    const actor = await requirePermission(leaveRolloverPermission);
    await runLeaveRollover(actor, parsed.data.year, parsed.data.version);
    revalidatePath("/leave/rollover");
    revalidatePath("/leave");
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof AppError
          ? error.message
          : "An unexpected error occurred.",
    };
  }
}
