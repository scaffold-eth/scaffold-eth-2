// Home page: a new visitor gets a burner wallet without a click and funds it from both faucets.

import { expect, expectEqual } from "../lib/checks.ts";
import { visibleAttributes, visibleTexts } from "../lib/page.ts";
import { ETHER, shorten } from "../lib/rpc.ts";
import { type Session, TX_DONE } from "./session.ts";

const SHORT_ADDRESS = /^0x[0-9a-fA-F]{4}\.\.\.[0-9a-fA-F]{4}$/;

export const home = async (session: Session) => {
  const { browser, rpc, recorder } = session;

  await recorder.check("home.render", async () => {
    await browser.open(session.url("/"));
    await browser.waitForText([
      "Welcome to",
      "Scaffold-ETH 2",
      "Connected Address:",
      session.chainName,
      `packages/${session.flavor}/contracts`,
    ]);
  });

  await recorder.check("home.burner", async () => {
    // The header shows the connected wallet, and the page links the same address under "Connected Address:".
    const header = await browser.waitFor("a connected wallet address in the header", visibleTexts, ["summary"], texts =>
      texts.some(text => SHORT_ADDRESS.test(text)),
    );
    const links = await browser.waitFor(
      "the connected address as a link on the page",
      visibleAttributes,
      ['main a[href*="/blockexplorer/address/0x"]', "href"],
      hrefs => hrefs.length > 0,
    );
    const address = links[0].split("/").at(-1)!;
    expect(header.includes(shorten(address)), `The header shows ${header.join(", ")} but the page links ${address}`);
    session.burner = address;

    await session.waitForHeaderBalance("0.0000");
    expectEqual(await rpc.balance(address), 0n, "the new burner wallet's balance on chain");
  });

  await recorder.check("home.header-faucet", async () => {
    await browser.click('button[aria-label="Grab funds from faucet"]');
    await session.waitForHeaderBalance("1.0000");
    expectEqual(await rpc.balance(session.burner), ETHER, "the burner wallet's balance on chain");
  });

  await recorder.check("home.footer-faucet", async () => {
    await browser.click({ text: "Faucet" });
    await browser.waitForText("Local Faucet");
    await browser.fill('input[placeholder="Destination Address"]', session.burner);
    await browser.fill('input[placeholder="Amount to send"]', "0.5");
    await session.shot("faucet-modal");

    const toasts = await session.toasts();
    await browser.click({ role: "button", name: "Send" });
    await toasts.expect(TX_DONE);
    await session.waitForHeaderBalance("1.5000");
    expectEqual(await rpc.balance(session.burner), (3n * ETHER) / 2n, "the burner wallet's balance on chain");

    await session.closeModal("faucet-modal", "Local Faucet");
  });

  await session.shot("home-after-faucet");
};
