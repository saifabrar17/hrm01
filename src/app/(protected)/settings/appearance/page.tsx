import type { Metadata } from "next";
import { readTheme } from "@/lib/theme-request";
import { AppearanceForm } from "./appearance-form";

export const metadata: Metadata = { title: "Theme / Appearance" };
export const instant = false;

export default async function AppearancePage() {
  const { palette, mode } = await readTheme();

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="space-y-2 border-b pb-5">
        <h1 className="text-foreground text-3xl font-semibold tracking-tight">
          Theme / Appearance
        </h1>
        <p className="text-muted-foreground text-sm">
          Choose the colors and display mode for HRM Portal on this browser.
        </p>
      </header>
      <AppearanceForm palette={palette.id} mode={mode} />
    </div>
  );
}
