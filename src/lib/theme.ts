export const palettes = [
  {
    id: "warm-sand",
    name: "Warm Sand & Mocha",
    light: ["#F9F8F6", "#EFE9E3", "#D9CFC7", "#C9B59C"],
    dark: ["#161311", "#211C18", "#C9B59C"],
  },
  {
    id: "corporate-slate",
    name: "Corporate Slate",
    light: ["#F8FAFC", "#F1F5F9", "#E2E8F0", "#0284C7"],
    dark: ["#0B0F17", "#111827", "#38BDF8"],
  },
  {
    id: "emerald-forest-sage",
    name: "Emerald & Forest Sage",
    light: ["#F4FBF7", "#E5F5EC", "#C8E6D5", "#059669"],
    dark: ["#08150E", "#0F2419", "#10B981"],
  },
  {
    id: "nordic-steel",
    name: "Nordic Steel & Ice",
    light: ["#F6F8FB", "#EBF0F7", "#D5E0ED", "#2563EB"],
    dark: ["#0D1117", "#161B22", "#60A5FA"],
  },
  {
    id: "obsidian-amber",
    name: "Obsidian & Amber Gold",
    light: ["#FDFBF7", "#F6F1E8", "#E8DDCC", "#D97706"],
    dark: ["#12110F", "#1C1917", "#F59E0B"],
  },
  {
    id: "burgundy-rosewood",
    name: "Burgundy & Rosewood",
    light: ["#FDF8F9", "#F7EDF0", "#EAD5DC", "#BE123C"],
    dark: ["#170D10", "#241419", "#F43F5E"],
  },
] as const;

export type Palette = (typeof palettes)[number];
export type ThemeMode = "light" | "dark";

export const paletteCookie = "hrm_palette";
export const modeCookie = "hrm_mode";
export const defaultPalette = palettes[2];
export const defaultMode: ThemeMode = "dark";

export function findPalette(value: unknown) {
  return palettes.find(({ id }) => id === value);
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "light" || value === "dark";
}

function channels(hex: string) {
  return [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
}

function luminance(hex: string) {
  const [red = 0, green = 0, blue = 0] = channels(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrastRatio(first: string, second: string) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const white = "#FFFFFF";
const ink = "#0A0D10";

function mix(color: string, toward: string, fraction: number) {
  const target = channels(toward);
  return (
    "#" +
    channels(color)
      .map((value, index) =>
        Math.round(value + ((target[index] ?? value) - value) * fraction)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
      .toUpperCase()
  );
}

function accessibleTone(
  color: string,
  toward: string,
  minimum: number,
  backgrounds: string[],
  start = 0,
) {
  for (let step = start; step <= 100; step++) {
    const candidate = mix(color, toward, step / 100);
    if (
      backgrounds.every(
        (background) => contrastRatio(candidate, background) >= minimum,
      )
    ) {
      return candidate;
    }
  }
  return toward;
}

export const semanticColors = {
  light: {
    success: { foreground: "#12583A", background: "#DDF4E7" },
    warning: { foreground: "#704000", background: "#FFF0CD" },
    danger: { foreground: "#8F1C22", background: "#FCE3E3" },
    info: { foreground: "#164779", background: "#E2F0FD" },
  },
  dark: {
    success: { foreground: "#89E2B6", background: "#193C2D" },
    warning: { foreground: "#FFD179", background: "#46361D" },
    danger: { foreground: "#FFADB1", background: "#48282C" },
    info: { foreground: "#A9D3FF", background: "#20364F" },
  },
} as const;

export function themeTokens(palette: Palette, mode: ThemeMode) {
  const dark = mode === "dark";
  const [background, surface] = palette[mode];
  const primary = dark ? palette.dark[2] : palette.light[3];
  const neutral = dark ? white : "#000000";
  const accent = mix(surface, primary, dark ? 0.13 : 0.16);
  const fills = [background, surface, accent];
  const baseFills = [background, surface];
  const colors = semanticColors[mode];
  return {
    colorScheme: mode,
    "--background": background,
    "--surface": surface,
    "--foreground": accessibleTone(
      background,
      neutral,
      4.5,
      fills,
      dark ? 90 : 84,
    ),
    "--muted-foreground": accessibleTone(
      surface,
      neutral,
      4.5,
      fills,
      dark ? 65 : 62,
    ),
    "--primary": primary,
    "--primary-foreground": contrastRatio(primary, white) >= 4.5 ? white : ink,
    "--accent": accent,
    "--accent-text": accessibleTone(primary, neutral, 4.5, baseFills),
    "--accent-foreground": accessibleTone(primary, neutral, 4.5, fills),
    "--border": dark ? mix(surface, white, 0.18) : palette.light[2],
    "--input": accessibleTone(surface, neutral, 3.25, fills),
    "--ring": accessibleTone(primary, neutral, 3.25, fills),
    "--success": colors.success.foreground,
    "--success-surface": colors.success.background,
    "--warning": colors.warning.foreground,
    "--warning-surface": colors.warning.background,
    "--danger": colors.danger.foreground,
    "--danger-surface": colors.danger.background,
    "--info": colors.info.foreground,
    "--info-surface": colors.info.background,
  };
}
