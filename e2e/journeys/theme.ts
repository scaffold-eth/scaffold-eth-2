// Theme: the footer toggle repaints the page, and the choice survives a reload even when the
// operating system prefers the other theme.

import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";
import { paintedTheme } from "../lib/page.ts";
import { BURNER, test } from "./fixtures.ts";

const expectTheme = (browser: Browser, theme: "light" | "dark", when: string) =>
  expect
    .poll(() => browser.evaluate(paintedTheme), { message: `Expected a ${theme} page ${when}` })
    .toEqual({ theme, background: theme });

test.describe("theme", { serial: true, session: BURNER }, () => {
  test("dark", async ({ app, screen, browser, loaded, shot }) => {
    await browser.emulateMedia({ colorScheme: "light" });
    await app.open("/");
    await expectTheme(browser, "light", "for a visitor whose system is light");
    await loaded();
    await screen.getByRole("checkbox", "Dark mode").tap();
    await expectTheme(browser, "dark", "after switching the toggle on");
    await shot("home-dark");
  });

  test("dark-persists", async ({ browser }) => {
    await browser.reload();
    await expectTheme(browser, "dark", "after a reload");
  });

  test("light", async ({ screen, browser }) => {
    await screen.getByRole("checkbox", "Dark mode").tap();
    await expectTheme(browser, "light", "after switching the toggle off");
  });

  test("light-persists", async ({ browser }) => {
    // The stored choice wins over the system preference.
    await browser.emulateMedia({ colorScheme: "dark" });
    await browser.reload();
    await expectTheme(browser, "light", "after a reload on a system that prefers dark");
  });
});
