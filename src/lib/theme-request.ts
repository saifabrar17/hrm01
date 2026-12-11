import { cache } from "react";
import { cookies } from "next/headers";
import {
  defaultMode,
  defaultPalette,
  findPalette,
  isThemeMode,
  modeCookie,
  paletteCookie,
} from "./theme";

export const readTheme = cache(async () => {
  const preferences = await cookies();
  const mode = preferences.get(modeCookie)?.value;
  return {
    palette:
      findPalette(preferences.get(paletteCookie)?.value) ?? defaultPalette,
    mode: isThemeMode(mode) ? mode : defaultMode,
  };
});
