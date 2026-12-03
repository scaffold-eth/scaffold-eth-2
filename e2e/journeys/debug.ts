// Debug Contracts: read YourContract, write to it through the burner wallet, and confirm the new
// state in the UI and in the contract's storage.

import { expect, expectEqual } from "../lib/checks.ts";
import { textOf } from "../lib/page.ts";
import { shorten, shortStringSlot } from "../lib/rpc.ts";
import { type Session, TX_DONE } from "./session.ts";

const INITIAL_GREETING = "Building Unstoppable Apps!!!";
const NEW_GREETINGS = ["Hello from the E2E run", "Second E2E greeting"];

// YourContract's storage: `greeting` in slot 0, `premium` in slot 1, `totalCounter` in slot 2.
const GREETING_SLOT = 0;
const TOTAL_COUNTER_SLOT = 2;

/** The value shown under a read-only variable's name on the contract card. */
const shownValue = (pageText: string, variable: string): string | undefined =>
  new RegExp(`(?:^|\\n)${variable}\\s*\\n\\s*([^\\n]+)`).exec(pageText)?.[1].trim();

const waitForContractState = (session: Session, greeting: string, totalCounter: number) =>
  session.browser.waitFor(
    `greeting "${greeting}" and totalCounter ${totalCounter} on the contract card`,
    textOf,
    ["main"],
    text =>
      shownValue(text, "greeting") === `"${greeting}"` && shownValue(text, "totalCounter") === String(totalCounter),
  );

export const debug = async (session: Session) => {
  const { browser, rpc, recorder, contract } = session;

  await recorder.check("debug.render", async () => {
    await browser.click({ role: "link", name: "Debug Contracts" });
    await browser.waitForUrl("/debug", url => url.pathname === "/debug");
    const text = await waitForContractState(session, INITIAL_GREETING, 0);
    expect(text.includes("YourContract"), "The contract card does not name YourContract");
    expect(
      text.toLowerCase().includes(shorten(contract).toLowerCase()),
      `The contract card does not show the deployed address ${shorten(contract)}`,
    );
    expectEqual(shownValue(text, "premium"), "false", "premium on the contract card");
  });

  for (const [index, greeting] of NEW_GREETINGS.entries()) {
    await recorder.check(`debug.write-${index + 1}`, async () => {
      await browser.fill('input[placeholder="string _newGreeting"]', greeting);
      const toasts = await session.toasts();
      // The first "Send" on the card belongs to setGreeting. The second one is withdraw.
      await browser.click({ role: "button", name: "Send 💸" });
      await toasts.expect(TX_DONE);
      await waitForContractState(session, greeting, index + 1);
      session.greetings.push(greeting);

      expectEqual(
        await rpc.storageAt(contract, GREETING_SLOT),
        shortStringSlot(greeting),
        "the greeting in the contract's storage",
      );
      expectEqual(
        BigInt(await rpc.storageAt(contract, TOTAL_COUNTER_SLOT)),
        BigInt(index + 1),
        "totalCounter in the contract's storage",
      );
    });
  }
  await session.shot("debug-after-write");

  await recorder.check("debug.read-with-args", async () => {
    await browser.fill('input[placeholder="address"]', session.burner);
    await browser.click({ role: "button", name: "Read 📡" });
    await browser.waitFor(
      `userGreetingCounter(${session.shortBurner}) to return ${session.greetings.length}`,
      textOf,
      ["main"],
      text => /Result:\s*(\d+)/.exec(text)?.[1] === String(session.greetings.length),
    );
  });
  await session.shot("debug-read-with-args");
};
