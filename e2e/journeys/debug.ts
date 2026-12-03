// Debug Contracts: read YourContract, write to it through the burner wallet, and confirm the new
// state in the UI and in the contract's storage.

import type { Screen } from "e2e";
import { expect } from "e2e";
import { shorten, shortStringSlot } from "../lib/rpc.ts";
import { BURNER, contract, GREETINGS, literal, rpc, test } from "./fixtures.ts";

const INITIAL_GREETING = "Building Unstoppable Apps!!!";

// YourContract's storage: `greeting` in slot 0, `premium` in slot 1, `totalCounter` in slot 2.
const GREETING_SLOT = 0;
const TOTAL_COUNTER_SLOT = 2;

/** Waits until the contract card shows `value` under the read-only variable `name`. */
const expectVariable = (screen: Screen, name: string, value: string) =>
  expect(screen.getByRole("main")).toContainText(new RegExp(`(^| )${name} ${literal(value)}( |$)`));

test.describe("debug", { serial: true, session: BURNER }, () => {
  test("render", async ({ app, screen, browser, loaded }) => {
    await app.open("/");
    await screen.getByRole("listitem").getByRole("link", "Debug Contracts").tap();
    await expect(browser).toHaveURL("/debug");
    await loaded();
    await expectVariable(screen, "greeting", `"${INITIAL_GREETING}"`);
    await expectVariable(screen, "totalCounter", "0");
    await expectVariable(screen, "premium", "false");
    await expect(screen.getByRole("main")).toContainText("YourContract");
    await expect(screen.getByRole("main")).toContainText(shorten(contract), { ignoreCase: true });
  });

  for (const [index, greeting] of GREETINGS.entries()) {
    test(`write-${index + 1}`, async ({ screen, transaction, shot }) => {
      await screen.getByPlaceholder("string _newGreeting").fill(greeting);
      // The first "Send" on the card belongs to setGreeting. The second one is withdraw.
      await transaction(() => screen.getByRole("button", "Send 💸").first().tap());
      await expectVariable(screen, "greeting", `"${greeting}"`);
      await expectVariable(screen, "totalCounter", String(index + 1));

      expect(await rpc.storageAt(contract, GREETING_SLOT), "the greeting in the contract's storage").toBe(
        shortStringSlot(greeting),
      );
      expect(BigInt(await rpc.storageAt(contract, TOTAL_COUNTER_SLOT)), "totalCounter in the contract's storage").toBe(
        BigInt(index + 1),
      );
      if (index === GREETINGS.length - 1) await shot("debug-after-write");
    });
  }

  test("read-with-args", async ({ screen, burner, shot }) => {
    await screen.getByPlaceholder("address").fill(await burner());
    await screen.getByRole("button", "Read 📡").tap();
    // userGreetingCounter(burner) is the number of greetings the burner has set.
    await expect(screen.getByRole("main")).toContainText(new RegExp(String.raw`Result:\s*${GREETINGS.length}( |$)`));
    await shot("debug-read-with-args");
  });
});
