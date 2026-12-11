"use server";

import { cookies } from "next/headers";
import {
  findPalette,
  isThemeMode,
  modeCookie,
  paletteCookie,
} from "@/lib/theme";

type SaveState = { error?: string; saved?: boolean };

export async function saveAppearance(
  _previous: SaveState,
  formData: FormData,
): Promise<SaveState> {
  const palette = findPalette(formData.get("palette"));
  const mode = formData.get("mode");
  if (!palette || !isThemeMode(mode)) {
    return { error: "Choose a palette and display mode." };
  }

  const preferences = await cookies();
  const options = {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  } as const;
  preferences.set(paletteCookie, palette.id, options);
  preferences.set(modeCookie, mode, options);
  return { saved: true };
}
