// The header's wallet dropdown: copy the address, show its QR code, open it in the block explorer,
// reveal the private key behind a warning, disconnect, and connect the burner wallet again.

import type { Screen } from "e2e";
import { expect } from "e2e";
import { formatEth4, shorten } from "../lib/rpc.ts";
import { BURNER, headerBalance, rpc, SHORT_ADDRESS, test } from "./fixtures.ts";

const DROPDOWN_ITEMS = ["Copy address", "View QR Code", "View on Block Explorer", "Reveal Private Key", "Disconnect"];

/** Opens the dropdown, a <details>: its items are on screen only while it is open. */
const openDropdown = async (screen: Screen) => {
  const dropdown = screen.getByRole("group");
  await dropdown.getByText(SHORT_ADDRESS).tap();
  await expect(dropdown.getByRole("listitem")).toHaveText(DROPDOWN_ITEMS);
};

test.describe("wallet", { session: BURNER }, () => {
  // What the dropdown offers. Each test starts on a page of its own with the dropdown open, so one
  // that fails leaves the others to run.
  test.describe("dropdown", () => {
    test.beforeEach(async ({ app, screen, loaded }) => {
      await app.open("/");
      await loaded();
      await openDropdown(screen);
    });

    test("dropdown", async ({ shot }) => {
      await shot("wallet-dropdown");
    });

    test("copy-address", async ({ screen, browser, burner }) => {
      await screen.getByRole("button", "Copy address").tap();
      await expect(screen.getByText("Copied!")).toBeVisible();
      const copied = await browser.evaluate(() => navigator.clipboard.readText());
      expect(copied.toLowerCase(), "the address on the clipboard").toBe((await burner()).toLowerCase());
    });

    test("qr-code", async ({ screen, browser, burner, shot, closeModal }) => {
      const address = await burner();
      await screen.getByText("View QR Code").tap();
      // The modal shows the address in full next to its QR code. The dropdown's own item is hidden by now.
      const modal = browser.locator('label[for="qrcode-modal"]:has(svg) >> visible=true');
      await expect(modal).toContainText(address, { ignoreCase: true });
      await shot("wallet-qr-code");
      await closeModal(address);
    });

    test("view-on-explorer", async ({ screen, browser, burner, noErrorOverlay }) => {
      const address = await burner();
      const tabsBefore = browser.tabs().length;
      // The link opens the burner's page in a new tab.
      const tab = await browser.waitForPopup(() => screen.getByRole("link", "View on Block Explorer").tap());
      await expect(browser).toHaveURL(`/blockexplorer/address/${address}`, { ignoreCase: true });
      expect(browser.tabs(), "the tabs after opening the link").toHaveLength(tabsBefore + 1);
      await expect(screen.getByText("Balance:")).toBeVisible();
      // The new tab's page goes away with it, so it is checked for an error overlay before it closes.
      // Nothing searched for the address here, so its overlay has to be empty.
      await noErrorOverlay();
      await tab.close();
      await expect(browser).toHaveURL("/");
    });

    test("reveal-private-key", async ({ screen, browser, shot, closeModal }) => {
      await screen.getByText("Reveal Private Key").tap();
      for (const text of [
        "Copy Burner Wallet Private Key",
        "not safe for storing real funds",
        "Copy Private Key To Clipboard",
      ]) {
        await expect(screen.getByText(text, { exact: false, visible: true })).toBeVisible();
      }
      // The key is offered for copying only. It must never be printed on the page.
      expect(await browser.locator("body").textContent(), "the text of the page").not.toMatch(/0x[0-9a-fA-F]{64}/);
      await shot("wallet-reveal-private-key");
      await closeModal("Copy Burner Wallet Private Key");
    });
  });

  // Disconnecting and connecting again is one story on one page: each test needs the one before it.
  test.describe("session", { serial: true }, () => {
    /** The burner the page starts with, which has to come back. */
    let address = "";

    test("disconnect", async ({ app, screen, burner, loaded }) => {
      await app.open("/");
      await loaded();
      address = await burner();
      await openDropdown(screen);
      await screen.getByRole("button", "Disconnect").tap();
      await expect(screen.getByRole("button", "Connect Wallet")).toBeVisible();
      await expect(screen.getByRole("group").getByText(shorten(address))).toBeHidden();
    });

    test("connect-modal", async ({ screen, shot }) => {
      await screen.getByRole("button", "Connect Wallet").tap();
      await expect(screen.getByText("Connect a Wallet")).toBeVisible();
      await expect(screen.getByRole("button", "Burner Wallet")).toBeVisible();
      await shot("wallet-connect-modal");
    });

    test("reconnect", async ({ screen, browser }) => {
      await screen.getByRole("button", "Burner Wallet").tap();
      // The same burner comes back, with the balance it has on chain.
      await expect(screen.getByRole("group").getByText(shorten(address))).toBeVisible();
      await expect(headerBalance(browser, formatEth4(await rpc.balance(address)))).toBeVisible();
      await expect(screen.getByRole("main").getByRole("link", SHORT_ADDRESS)).toHaveAttribute(
        "href",
        new RegExp(`/blockexplorer/address/${address}$`, "i"),
      );
    });
  });
});
