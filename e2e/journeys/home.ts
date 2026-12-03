// Home page: a new visitor gets a burner wallet without a click and funds it from both faucets.

import { expect } from "e2e";
import { ETHER, shorten } from "../lib/rpc.ts";
import { BURNER, chainName, flavor, headerBalance, rpc, SHORT_ADDRESS, test } from "./fixtures.ts";

// The only test that starts in a browser with nothing stored. It saves the browser once a burner
// wallet has connected, and every other test starts from what it saved. A failure here skips all
// of them, so it asserts nothing but what only a first visit can show: the wallet connects, and
// creating it raises no error overlay.
test.setup("home.burner", { sessions: [BURNER] }, async ({ app, screen, session, noErrorOverlay }) => {
  await app.open("/");
  // The header shows the connected wallet, and the page links the same address under "Connected Address:".
  const link = screen.getByRole("main").getByRole("link", SHORT_ADDRESS);
  const address = (await link.getAttribute("href"))!.split("/").at(-1)!;
  await expect(screen.getByRole("group").getByText(shorten(address))).toBeVisible();
  await noErrorOverlay();
  await session.save(BURNER);
});

test.describe("home", { serial: true, session: BURNER }, () => {
  test("render", async ({ app, screen, browser, burner }) => {
    await app.open("/");
    await expect(screen.getByRole("heading", "Welcome to Scaffold-ETH 2")).toBeVisible();
    await expect(screen.getByText("Connected Address:")).toBeVisible();
    await expect(screen.getByText(chainName)).toBeVisible();
    await expect(screen.getByText(`packages/${flavor}/contracts`)).toBeVisible();

    // The wallet is new: it holds nothing, in the header and on chain.
    await expect(headerBalance(browser, "0.0000")).toBeVisible();
    expect(await rpc.balance(await burner()), "the new burner wallet's balance on chain").toBe(0n);
  });

  test("header-faucet", async ({ screen, browser, burner }) => {
    await screen.getByRole("button", "Grab funds from faucet").tap();
    await expect(headerBalance(browser, "1.0000")).toBeVisible();
    expect(await rpc.balance(await burner()), "the burner wallet's balance on chain").toBe(ETHER);
  });

  test("footer-faucet", async ({ screen, browser, burner, shot, transaction, closeModal }) => {
    const address = await burner();
    await screen.getByText("Faucet").tap();
    await expect(screen.getByText("Local Faucet")).toBeVisible();
    await screen.getByPlaceholder("Destination Address").fill(address);
    await screen.getByPlaceholder("Amount to send").fill("0.5");
    await shot("faucet-modal");

    await transaction(() => screen.getByRole("button", "Send").tap());
    await expect(headerBalance(browser, "1.5000")).toBeVisible();
    expect(await rpc.balance(address), "the burner wallet's balance on chain").toBe((3n * ETHER) / 2n);

    await closeModal("Local Faucet");
    await shot("home-after-faucet");
  });
});
