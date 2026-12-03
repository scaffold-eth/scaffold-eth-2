// What every journey shares: the app, the browser, the chain, the recorder, and what earlier
// journeys learned (the burner wallet's address, the greetings written).

import { writeFileSync } from "node:fs";
import path from "node:path";
import { CHAIN_PORT } from "../lib/app.ts";
import type { Browser } from "../lib/browser.ts";
import { expect, type Recorder } from "../lib/checks.ts";
import { isSettled, nextErrorOverlay, recordToasts, toastsAfter, visibleTexts } from "../lib/page.ts";
import type { Flavor } from "../lib/results.ts";
import { formatEth4, type Rpc, shorten } from "../lib/rpc.ts";

export const TX_DONE = "Transaction completed successfully!";

type SessionOptions = {
  flavor: Flavor;
  appUrl: string;
  outDir: string;
  browser: Browser;
  rpc: Rpc;
  recorder: Recorder;
  /** Address of YourContract, as `yarn deploy` wrote it into the frontend. */
  contract: string;
};

export class Session {
  readonly flavor: Flavor;
  readonly appUrl: string;
  readonly browser: Browser;
  readonly rpc: Rpc;
  readonly recorder: Recorder;
  readonly contract: string;
  /** Greetings the debug journey wrote to the contract, oldest first. */
  readonly greetings: string[] = [];
  private readonly outDir: string;
  private burnerAddress: string | undefined;
  /** The cleanliness record of the journey that is running. See `expectClean`. */
  private clean = { problems: [] as string[], lines: [] as string[], seenConsole: 0, seenPageErrors: 0 };
  /** The one issue the error overlay is known to hold on one page. See `expectOverlay`. */
  private expectedOverlay: { pathname: string; issue: RegExp } | undefined;

  constructor(options: SessionOptions) {
    this.flavor = options.flavor;
    this.appUrl = options.appUrl;
    this.outDir = options.outDir;
    this.browser = options.browser;
    this.rpc = options.rpc;
    this.recorder = options.recorder;
    this.contract = options.contract;
  }

  /** The name the header shows for the local chain. */
  get chainName(): string {
    return this.flavor === "hardhat" ? "Hardhat" : "Foundry";
  }

  get burner(): string {
    expect(this.burnerAddress, "The burner wallet never connected, so there is no address to use");
    return this.burnerAddress;
  }

  set burner(address: string) {
    this.burnerAddress = address;
  }

  get shortBurner(): string {
    return shorten(this.burner);
  }

  url(pathname: string): string {
    return new URL(pathname, this.appUrl).href;
  }

  /** Saves a screenshot of the settled page as `<name>.png`. */
  async shot(name: string, options?: { settle?: boolean }) {
    const file = `${name}.png`;
    if (options?.settle ?? true) await this.waitForSettled();
    await this.browser.screenshot(path.join(this.outDir, file));
    this.recorder.addScreenshot(file);
  }

  /** Waits until the header shows the burner wallet's balance, which is the last thing a page loads. */
  async waitForLoaded() {
    await this.waitForHeaderBalance(formatEth4(await this.rpc.balance(this.burner)));
  }

  /** Waits, for a few seconds at most, until toasts are gone and nothing is loading or animating. */
  async waitForSettled() {
    await this.browser.waitFor("the page to settle", isSettled, [], settled => settled, 6000).catch(() => undefined);
  }

  /**
   * Waits until the header shows `expected` (such as `1.5000`) as the wallet's balance.
   * Scoped to the header before `<main>` so a contract balance button on Debug Contracts never matches.
   */
  async waitForHeaderBalance(expected: string) {
    await this.browser.waitFor(
      `the header balance to be ${expected} ETH`,
      visibleTexts,
      [":has(~ main) button"],
      texts => texts.find(text => /^\d+\.\d{4} ?ETH$/.test(text))?.replace(/ ?ETH$/, "") === expected,
    );
  }

  /** Closes one of the app's modals with its ✕ and waits until `content` is no longer on screen. */
  async closeModal(id: string, content: string) {
    // The ✕ is a label for the modal's checkbox, nested in the backdrop label for the same checkbox.
    await this.browser.click(`label[for="${id}"] label[for="${id}"]`);
    await this.browser.waitFor(
      `the modal showing "${content}" to close`,
      visibleTexts,
      ["label"],
      texts => !texts.some(text => text.includes(content)),
    );
  }

  /** Starts collecting toasts. Call before the action, then `expect` on the result after it. */
  async toasts() {
    const { browser } = this;
    const skip = await browser.evaluate(recordToasts);
    return {
      async expect(text: string) {
        await browser
          .waitFor(
            `a "${text}" toast`,
            toastsAfter,
            [skip],
            toasts => toasts === null || toasts.some(toast => toast.includes(text)),
          )
          .then(toasts => expect(toasts !== null, `The page reloaded before a "${text}" toast could be seen`));
      },
    };
  }

  /** Starts the cleanliness record of a new journey. */
  async startCleanRecord() {
    await this.browser.clearLogs();
    this.clean = { problems: [], lines: [], seenConsole: 0, seenPageErrors: 0 };
    this.expectedOverlay = undefined;
  }

  private note(problem: string) {
    if (!this.clean.problems.includes(problem)) this.clean.problems.push(problem);
  }

  /**
   * Adds what the console said since the last call to the journey's cleanliness record: every
   * console error and uncaught page error is a problem. `expected` lists console errors the step
   * that just ran is known to cause. Each pattern excuses one message, so an allowance never
   * reaches past its own step or hides a second error of the same kind.
   */
  async checkConsole(expected: RegExp[] = []) {
    const { console: messages, pageErrors } = await this.browser.logs();
    // The browser keeps a bounded log. When it dropped old messages, everything it holds is new.
    const newMessages = messages.slice(messages.length >= this.clean.seenConsole ? this.clean.seenConsole : 0);
    const newPageErrors = pageErrors.slice(
      pageErrors.length >= this.clean.seenPageErrors ? this.clean.seenPageErrors : 0,
    );
    this.clean.seenConsole = messages.length;
    this.clean.seenPageErrors = pageErrors.length;

    const unused = [...expected];
    for (const message of newMessages) {
      this.clean.lines.push(`[${message.type}] ${message.text}`);
      if (message.type !== "error") continue;
      const text = message.text.replace(/\s+/g, " ").slice(0, 300);
      const excusedBy = unused.findIndex(pattern => pattern.test(text));
      if (excusedBy >= 0) unused.splice(excusedBy, 1);
      else this.note(`console error: ${text}`);
    }
    for (const error of newPageErrors) {
      this.clean.lines.push(`[uncaught] ${error}`);
      this.note(`uncaught page error: ${error}`);
    }
  }

  /**
   * Declares the one issue the error overlay is known to hold while the browser is on `pathname`,
   * because the step that led there logs an expected console error. Next.js shows every console
   * error in its overlay until the page is loaded again. Any other page, a second issue, or an
   * issue that does not match `issue` is a problem as usual.
   */
  expectOverlay(pathname: string, issue: RegExp) {
    this.expectedOverlay = { pathname: pathname.toLowerCase(), issue };
  }

  /**
   * Adds a Next.js error overlay on the page in front to the journey's cleanliness record. Called
   * after every check and before a tab closes, because the overlay goes away with its page.
   */
  async checkOverlay() {
    const overlay = await this.browser.evaluate(nextErrorOverlay).catch(() => null);
    if (!overlay) return;
    const pathname = await this.browser.url().then(
      url => new URL(url).pathname,
      () => "the page",
    );
    const expected = this.expectedOverlay;
    if (expected?.pathname === pathname.toLowerCase() && overlay.issues === 1 && expected.issue.test(overlay.text)) {
      return;
    }
    const count = overlay.issues === 1 ? "" : ` (${overlay.issues} issues)`;
    this.note(`Next.js error overlay on ${pathname}${count}: ${overlay.text}`);
  }

  /**
   * Adds failed HTTP responses (4xx/5xx) to the app server or local chain to the cleanliness record.
   * External hosts (such as mainnet RPCs or WalletConnect) are ignored so third-party throttling cannot flake CI.
   */
  async checkNetwork() {
    const localOrigins = new Set([
      new URL(this.appUrl).origin,
      `http://127.0.0.1:${CHAIN_PORT}`,
      `http://localhost:${CHAIN_PORT}`,
    ]);
    const requests = await this.browser.networkRequests().catch(() => []);
    for (const req of requests) {
      if (typeof req.status !== "number" || req.status < 400) continue;
      let origin = "";
      try {
        origin = new URL(req.url).origin;
      } catch {
        continue;
      }
      if (!localOrigins.has(origin)) continue;
      const line = `[http ${req.status}] ${req.method ?? "GET"} ${req.url}`;
      this.clean.lines.push(line);
      this.note(`failed local request: ${req.method ?? "GET"} ${req.url} (${req.status})`);
    }
  }

  /**
   * The cleanliness check of a journey: no console error, no uncaught page error, no failed local
   * HTTP/RPC response and no Next.js error overlay on any page since the journey began.
   * Everything collected is saved to `logs/console-<journey>.log`.
   */
  async expectClean(journeyName: string) {
    await this.checkConsole();
    await this.checkNetwork();
    await this.checkOverlay();
    writeFileSync(path.join(this.outDir, "logs", `console-${journeyName}.log`), `${this.clean.lines.join("\n")}\n`);
    expect(this.clean.problems.length === 0, this.clean.problems.join("\n"));
  }
}

/**
 * Runs a journey's checks, then its cleanliness check `clean.<name>`. A fault between checks, such
 * as a screenshot that cannot be taken, ends the journey and is recorded as `<name>.journey`.
 */
export const journey = async (session: Session, name: string, run: () => Promise<void>) => {
  const { browser, recorder } = session;
  console.log(`\n${name}`);
  await session.startCleanRecord();
  const failedBefore = recorder.failed.length;
  // A check usually ends on the page the next one navigates away from, so that is where to look.
  recorder.afterCheck = () => session.checkOverlay();
  try {
    await run();
  } catch (error) {
    await recorder.fail(`${name}.journey`, error);
  } finally {
    recorder.afterCheck = undefined;
  }
  await recorder.check(`clean.${name}`, () => session.expectClean(name));

  // A check that failed half-way can leave a modal or a menu open, which would then fail the next
  // journey for no reason of its own. Loading the page again closes whatever was left open.
  if (recorder.failed.length > failedBefore) await browser.open(await browser.url()).catch(() => undefined);
};
