import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio, palettes, themeTokens } from "./theme";

it("matches the palette names, order and hex values in docs/THEME.md", () => {
  const rows = readFileSync(resolve("docs/THEME.md"), "utf8")
    .split(/\r?\n/)
    .filter((row) => row.startsWith("|") && row.includes("`#"))
    .map((row) => {
      const [, name, light, dark] = row.split("|");
      return {
        name: name?.trim(),
        light: light?.match(/#[A-F0-9]{6}/g),
        dark: dark?.match(/#[A-F0-9]{6}/g),
      };
    });

  expect(
    palettes.map(({ name, light, dark }) => ({ name, light, dark })),
  ).toEqual(rows);
});

it("calculates standard WCAG contrast ratios", () => {
  expect(contrastRatio("#FFFFFF", "#000000")).toBe(21);
  expect(contrastRatio("#123456", "#123456")).toBe(1);
  expect(contrastRatio("#FFFFFF", "#767676")).toBeGreaterThan(4.5);
  expect(contrastRatio("#777777", "#FFFFFF")).toBeLessThan(4.5);
});

describe.each(palettes)("$name", (palette) => {
  it.each(["light", "dark"] as const)(
    "meets contrast thresholds in %s mode",
    (mode) => {
      const tokens = themeTokens(palette, mode);
      type Token = Exclude<keyof typeof tokens, "colorScheme">;

      function check(foreground: Token, background: Token, minimum: number) {
        expect(
          contrastRatio(tokens[foreground], tokens[background]),
          `${foreground} against ${background}`,
        ).toBeGreaterThanOrEqual(minimum);
      }

      for (const fill of ["--background", "--surface", "--accent"] as const) {
        check("--foreground", fill, 4.5);
        check("--muted-foreground", fill, 4.5);
        check("--accent-foreground", fill, 4.5);
        check("--input", fill, 3);
        check("--ring", fill, 3);
      }

      check("--primary-foreground", "--primary", 4.5);
      check("--accent-text", "--background", 4.5);
      check("--accent-text", "--surface", 4.5);
      for (const color of ["success", "warning", "danger", "info"] as const) {
        check(`--${color}`, `--${color}-surface`, 4.5);
        check(`--${color}`, "--background", 4.5);
        check(`--${color}`, "--surface", 4.5);
      }
    },
  );
});
