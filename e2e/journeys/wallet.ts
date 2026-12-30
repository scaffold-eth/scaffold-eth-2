import { expect, expectEqual } from "../lib/checks.ts";
import {
  copiedTexts,
  HEADER_BEFORE_MAIN,
  recordClipboard,
  textOf,
  visibleAttributes,
  visibleTexts,
} from "../lib/page.ts";
import { formatEth4 } from "../lib/rpc.ts";
import type { Session } from "./session.ts";

const DROPDOWN_ITEMS = ["Copy address", "View QR Code", "View on Block Explorer", "Reveal Private Key", "Disconnect"];

const openDropdown = async (session: Session) => {
  const items = await session.browser.evaluate(visibleTexts, "details[open] li");
  if (!items.includes("Disconnect")) {
    await session.browser.click({ text: session.shortBurner, within: HEADER_BEFORE_MAIN });
  }
  await session.browser.waitForText(DROPDOWN_ITEMS);
};

export const wallet = async (session: Session) => {
  const { browser, rpc } = session;

  await session.check("wallet.dropdown", async () => {
    await browser.open(session.url("/"));
    await session.waitForLoaded();
    await openDropdown(session);
  });
  await session.shot("wallet-dropdown");

  await session.check("wallet.copy-address", async () => {
    await openDropdown(session);
    await browser.evaluate(recordClipboard);
    await browser.click({ text: "Copy address" });
    await browser.waitForText("Copied!");
    const copied = await browser.evaluate(copiedTexts);
    expectEqual(copied.length, 1, "the number of texts copied to the clipboard");
    expectEqual(copied[0].toLowerCase(), session.burner.toLowerCase(), "the address copied to the clipboard");
  });

  await session.check("wallet.qr-code", async () => {
    await openDropdown(session);
    await browser.click({ text: "View QR Code" });
    await browser.waitFor(
      "a QR code with the full address",
      visibleTexts,
      ['label[for="qrcode-modal"]:has(svg)'],
      texts => texts.some(text => text.toLowerCase().includes(session.burner.toLowerCase())),
    );
    await session.shot("wallet-qr-code");
    await session.closeModal("qrcode-modal", session.burner);
  });

  await session.check("wallet.view-on-explorer", async () => {
    await openDropdown(session);
    const tabsBefore = await browser.tabCount();
    try {
      await browser.click({ role: "link", name: "View on Block Explorer" });
      await browser.waitForUrl("the burner's block explorer page", url =>
        url.pathname.toLowerCase().endsWith(`/blockexplorer/address/${session.burner.toLowerCase()}`),
      );
      expectEqual(await browser.tabCount(), tabsBefore + 1, "the number of tabs after opening the link");
      await browser.waitForText("Balance:");
      await session.closeTab();
      await browser.waitForUrl("the home page again", url => url.pathname === "/");
    } finally {
      // Otherwise a failure above leaves the later wallet checks running in the explorer tab.
      if ((await browser.tabCount().catch(() => tabsBefore)) > tabsBefore) {
        await session.closeTab().catch(() => undefined);
      }
    }
  });

  await session.check("wallet.reveal-private-key", async () => {
    await openDropdown(session);
    await browser.click({ text: "Reveal Private Key" });
    await browser.waitForText([
      "Copy Burner Wallet Private Key",
      "not safe for storing real funds",
      "Copy Private Key To Clipboard",
    ]);
    expect(!/0x[0-9a-fA-F]{64}/.test(await browser.evaluate(textOf)), "The page prints a private key");
    await session.shot("wallet-reveal-private-key");
    await session.closeModal("reveal-burner-pk-modal", "Copy Burner Wallet Private Key");
  });

  await session.check("wallet.disconnect", async () => {
    await openDropdown(session);
    await browser.click({ text: "Disconnect" });
    await browser.waitFor(
      "a Connect Wallet button in place of the wallet",
      visibleTexts,
      ["button, summary"],
      texts => texts.includes("Connect Wallet") && !texts.includes(session.shortBurner),
    );
  });

  await session.check("wallet.stay-disconnected", async () => {
    await browser.open(session.url("/"));
    await browser.waitFor("the Connect Wallet button", visibleTexts, ["button"], texts =>
      texts.includes("Connect Wallet"),
    );
  });

  await session.check("wallet.connect-modal", async () => {
    await browser.click({ role: "button", name: "Connect Wallet" });
    await browser.waitForText(["Connect a Wallet", "Burner Wallet"]);
    await session.shot("wallet-connect-modal");
  });

  await session.check("wallet.reconnect", async () => {
    await browser.click({ role: "button", name: "Burner Wallet Recent" });
    await browser.waitFor("the same burner address in the header", visibleTexts, ["summary"], texts =>
      texts.includes(session.shortBurner),
    );
    await session.waitForHeaderBalance(formatEth4(await rpc.balance(session.burner)));
    const links = await browser.evaluate(visibleAttributes, 'main a[href*="/blockexplorer/address/0x"]', "href");
    expect(
      links.some(href => href.toLowerCase().endsWith(session.burner.toLowerCase())),
      "The page does not show the reconnected burner under Connected Address",
    );
  });
};
