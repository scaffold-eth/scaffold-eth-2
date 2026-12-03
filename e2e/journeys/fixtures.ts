// What every journey shares: the app and the chain under test, and the `test` they register with.
//
// A journey is a `describe` group named after it, and each of its tests is a check: the test
// `render` in the group `home` is the check `home.render`. Most journeys are serial groups: their
// tests continue on one page in order, and a failed test skips the rest of its group.

import { appendFileSync } from "node:fs";
import { type Browser, test as base } from "@e2e-dev/web";
import { expect } from "e2e";
import { CHAIN_PORT, deployedAddress } from "../lib/app.ts";
import { END_OF_TEST } from "../lib/checks.ts";
import { documentLoadedAt, isSettled, nextErrorOverlay } from "../lib/page.ts";
import type { Flavor } from "../lib/results.ts";
import { formatEth4, Rpc } from "../lib/rpc.ts";

const { SE2_FLAVOR, SE2_APP_DIR, SE2_METRICS_FILE } = process.env;

export const flavor = SE2_FLAVOR as Flavor;
/** The name the header shows for the local chain. */
export const chainName = flavor === "hardhat" ? "Hardhat" : "Foundry";
export const rpc = new Rpc(`http://127.0.0.1:${CHAIN_PORT}`);
/** Address of YourContract, as `yarn deploy` wrote it into the frontend. */
export const contract = deployedAddress(SE2_APP_DIR!, "YourContract");

/**
 * The session `home.burner` saves: a browser whose storage holds the burner wallet. Every journey
 * starts from it, so they all act as the same wallet.
 */
export const BURNER = "burner";
/** The greetings the debug journey writes to the contract, oldest first. The block explorer shows them. */
export const GREETINGS = ["Hello from the E2E run", "Second E2E greeting"];
export const SHORT_ADDRESS = /^0x[0-9a-fA-F]{4}\.\.\.[0-9a-fA-F]{4}$/;

/** The source of a regular expression that matches `text` and nothing else. */
export const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/**
 * The burner's balance in the header, showing `amount` (such as `1.5000`). A contract's balance on
 * the page is a button of the same kind, so only the header is searched. The app gives its header
 * no landmark: it is what stands before <main>.
 */
export const headerBalance = (browser: Browser, amount: string) =>
  browser.locator(":has(~ main)").getByRole("button", `${amount} ETH`);

/**
 * The document that searched the block explorer for an address. The search logs one console error
 * (see `EXPECTED_CONSOLE_ERRORS` in ../lib/checks.ts), and Next.js keeps it in its error overlay
 * until that document is gone. A test tells of its search with `expectLookupIssue`.
 */
let addressSearch: { address: string; loadedAt: number } | undefined;

/** Notes a number the run measured, such as `cls.home-desktop`, for results.json. */
export const noteMetric = (name: string, value: number) =>
  appendFileSync(SE2_METRICS_FILE!, `${JSON.stringify({ name, value })}\n`);

type Helpers = {
  /** Address of the burner wallet the page is connected with. */
  burner: () => Promise<string>;
  /** Waits until the header shows what the burner holds on chain, which is the last thing a page loads. */
  loaded: () => Promise<void>;
  /** Waits, for a few seconds at most, until toasts are gone and nothing is loading or animating. */
  settled: () => Promise<void>;
  /** Saves a screenshot of the settled page as `<name>.png`. */
  shot: (name: string) => Promise<void>;
  /** Runs `send`, which sends a transaction, and waits for the toast that says it completed. */
  transaction: (send: () => Promise<void>) => Promise<void>;
  /** Closes the open modal, which shows the text `content`, with its ✕ and waits until that text is gone. */
  closeModal: (content: string) => Promise<void>;
  /** Fails when Next.js shows its error overlay on the page in front. Runs after every test as well. */
  noErrorOverlay: () => Promise<void>;
  /** Says that the page in front got here by a search for `address`, which leaves one issue in its error overlay. */
  expectLookupIssue: (address: string) => Promise<void>;
  /** Takes a picture of the page every test ends on. */
  pageAtEnd: void;
};

export const test = base.extend<Helpers>({
  burner: async ({ browser }, use) => {
    // The wallet dropdown in the header links the connected address to the block explorer.
    const link = browser.locator('details a[href*="/blockexplorer/address/0x"]');
    await use(async () => (await link.getAttribute("href"))!.split("/").at(-1)!);
  },

  loaded: async ({ browser, burner }, use) => {
    await use(async () => {
      const balance = formatEth4(await rpc.balance(await burner()));
      await expect(headerBalance(browser, balance)).toBeVisible();
    });
  },

  settled: async ({ browser }, use) => {
    // A page that never settles is not a failure of its own: what the test checks next decides.
    const settled = () => expect.poll(() => browser.evaluate(isSettled), { timeout: 6000 }).toBe(true);
    await use(() => settled().catch(() => undefined));
  },

  shot: async ({ app, settled }, use) => {
    await use(async name => {
      await settled();
      await app.screenshot(name);
    });
  },

  transaction: async ({ browser }, use) => {
    const toasts = browser.locator("[data-rht-toaster] > *");
    await use(async send => {
      // The toast of an earlier transaction says the same, so it has to be gone first.
      await expect(toasts).toHaveCount(0);
      await send();
      await expect(toasts.filter({ hasText: "Transaction completed successfully!" })).toBeVisible();
    });
  },

  closeModal: async ({ screen }, use) => {
    await use(async content => {
      const shown = screen.getByText(content, { visible: true });
      await expect(shown).toBeVisible();
      await screen.getByText("✕", { visible: true }).tap();
      await expect(shown).toBeHidden();
    });
  },

  noErrorOverlay: [
    async ({ browser }, use) => {
      /**
       * The overlay holds what the page logged with `console.error` until the page is loaded again.
       * So the document that searched for an address may hold one issue while it shows that
       * address: the failed lookup. A page that cannot be read fails the check like an overlay.
       */
      const check = async () => {
        const overlay = await browser.evaluate(nextErrorOverlay);
        if (!overlay) return;
        const { pathname } = new URL(await browser.url());
        if (overlay.issues === 1 && addressSearch !== undefined) {
          const { address, loadedAt } = addressSearch;
          const lookup = new RegExp(
            `^Console InvalidParamsRpcError.*"method":"eth_getTransactionByHash","params":\\["${address}"\\]`,
            "i",
          );
          const searchedHere =
            pathname.toLowerCase() === `/blockexplorer/address/${address}`.toLowerCase() &&
            (await browser.evaluate(documentLoadedAt)) === loadedAt;
          if (searchedHere && lookup.test(overlay.text)) return;
        }
        const count = overlay.issues === 1 ? "" : ` (${overlay.issues} issues)`;
        throw new Error(`Next.js error overlay on ${pathname}${count}: ${overlay.text}`);
      };
      await use(check);
      await check();
    },
    { auto: true },
  ],

  expectLookupIssue: async ({ browser }, use) => {
    await use(async address => {
      addressSearch = { address, loadedAt: await browser.evaluate(documentLoadedAt) };
    });
  },

  // When what the app logged fails a journey's cleanliness check, this picture shows the page of
  // the test that logged it. See `cleanliness` in ../lib/checks.ts.
  pageAtEnd: [
    async ({ app }, use) => {
      await use();
      await app.screenshot(END_OF_TEST);
    },
    { auto: true },
  ],
});
