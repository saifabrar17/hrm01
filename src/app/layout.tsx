import type { Metadata } from "next";
import { readTheme } from "@/lib/theme-request";
import { themeTokens } from "@/lib/theme";
import "./globals.css";

export const instant = false;

export const metadata: Metadata = {
  title: { default: "HRM Portal", template: "%s | HRM Portal" },
  description: "Employee records, attendance, and leave in one workspace.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const { palette, mode } = await readTheme();
  return (
    <html
      lang="en"
      data-palette={palette.id}
      data-mode={mode}
      style={themeTokens(palette, mode)}
      className="h-full antialiased"
    >
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
