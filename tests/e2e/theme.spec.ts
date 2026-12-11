import { expect, test } from "@playwright/test";
import axe from "axe-core";
import {
  defaultPalette,
  modeCookie,
  paletteCookie,
  palettes,
} from "../../src/lib/theme";

test("a new browser gets Emerald dark in the server-rendered HTML", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    javaScriptEnabled: false,
    colorScheme: "light",
  });
  try {
    const page = await context.newPage();
    const response = await page.goto("/login");
    expect(await response?.text()).toMatch(
      /<html[^>]*data-palette="emerald-forest-sage"[^>]*data-mode="dark"/,
    );
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      "rgb(8, 21, 14)",
    );
  } finally {
    await context.close();
  }
});

test("invalid preferences fall back to the default", async ({
  context,
  baseURL,
  page,
}) => {
  if (!baseURL) throw new Error("Missing Playwright base URL");
  await context.addCookies([
    { name: paletteCookie, value: "invalid", url: baseURL },
    { name: modeCookie, value: "invalid", url: baseURL },
  ]);
  await page.goto("/login");
  await expect(page.locator("html")).toHaveAttribute(
    "data-palette",
    defaultPalette.id,
  );
  await expect(page.locator("html")).toHaveAttribute("data-mode", "dark");
});

for (const palette of palettes) {
  for (const mode of ["light", "dark"] as const) {
    test(`${palette.name} ${mode} renders and survives a reload`, async ({
      context,
      baseURL,
      page,
    }) => {
      if (!baseURL) throw new Error("Missing Playwright base URL");
      await context.addCookies([
        { name: paletteCookie, value: palette.id, url: baseURL },
        { name: modeCookie, value: mode, url: baseURL },
      ]);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      await page.goto("/login");
      await page.reload();
      await expect(
        page.getByRole("heading", { name: "Sign in to HRM" }),
      ).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute(
        "data-palette",
        palette.id,
      );
      await expect(page.locator("html")).toHaveAttribute("data-mode", mode);
      await expect(page.locator("html")).toHaveCSS("color-scheme", mode);
      await page.addScriptTag({ content: axe.source });
      const violations = await page.evaluate(async () => {
        const browser = window as Window & { axe?: typeof axe };
        if (!browser.axe) throw new Error("axe failed to load");
        const results = await browser.axe.run({
          runOnly: {
            type: "tag",
            values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
          },
        });
        return results.violations.map(({ id, impact, nodes }) => ({
          id,
          impact,
          targets: nodes.map(({ target }) => target),
        }));
      });
      expect(violations).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}
