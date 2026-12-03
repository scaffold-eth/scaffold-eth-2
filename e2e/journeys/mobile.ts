// Phone-sized viewport: the header links fold into a burger menu that opens, navigates and closes.

import { expect } from "e2e";
import { MOBILE } from "../lib/layout.ts";
import { BURNER, test } from "./fixtures.ts";

const NAV_LINKS = ["Home", "Debug Contracts"];

test.describe("mobile", { serial: true, session: BURNER }, () => {
  test("header", async ({ app, screen, browser, loaded, shot }) => {
    await browser.setViewport(MOBILE);
    await app.open("/");
    await expect(screen.getByRole("heading", "Welcome to Scaffold-ETH 2")).toBeVisible();
    await loaded();
    await expect(browser.locator('summary[aria-label="Menu"]')).toBeVisible();
    // The header's navigation links are list items. The home page's own links live in <main>.
    await expect(screen.getByRole("listitem").getByRole("link"), "the header links next to the burger").toHaveCount(0);
    await shot("mobile-home");
  });

  test("burger-open", async ({ screen, browser, shot }) => {
    await browser.locator('summary[aria-label="Menu"]').tap();
    await expect(screen.getByRole("listitem").getByRole("link")).toHaveText(NAV_LINKS);
    await shot("mobile-menu");
  });

  test("burger-navigate", async ({ screen, browser, loaded, shot }) => {
    await screen.getByRole("listitem").getByRole("link", "Debug Contracts").tap();
    await expect(browser).toHaveURL("/debug");
    await expect(screen.getByRole("main")).toContainText("YourContract");
    await expect(screen.getByRole("main")).toContainText("totalCounter");
    await loaded();
    await expect(screen.getByRole("listitem").getByRole("link"), "the menu's links after navigating").toHaveCount(0);
    await shot("mobile-debug");
  });
});
