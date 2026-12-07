import { writeFileSync } from "node:fs";
import path from "node:path";
import { CHAIN_PORT } from "../lib/app.ts";
import type { Browser } from "../lib/browser.ts";
import { expect, type Recorder } from "../lib/checks.ts";
import {
  HEADER_BEFORE_MAIN,
  isSettled,
  nextErrorOverlay,
  recordToasts,
  toastsAfter,
  visibleTexts,
} from "../lib/page.ts";
import type { Flavor } from "../lib/results.ts";
import { formatEth4, type Rpc, shorten } from "../lib/rpc.ts";

export const TX_DONE = "Transaction completed successfully!";

const modalCloseButton = (id: string) => `label[for="${id}"] label[for="${id}"]`;

type SessionOptions = {
  flavor: Flavor;
  appUrl: string;
  outDir: string;
  browser: Browser;
  rpc: Rpc;
  recorder: Recorder;
  contract: string;
};

type CleanState = {
  problems: string[];
  lines: string[];
  seenConsole: number;
  seenPageErrors: number;
  allowedOverlay?: { pathname: string; issue: RegExp };
};

const emptyClean = (): CleanState => ({ problems: [], lines: [], seenConsole: 0, seenPageErrors: 0 });

export class Session {
  readonly flavor: Flavor;
  readonly appUrl: string;
  readonly browser: Browser;
  readonly rpc: Rpc;
  readonly recorder: Recorder;
  readonly contract: string;
  private readonly outDir: string;
  readonly greetings: string[] = [];
  private burnerAddress: string | undefined;
  private clean: CleanState = emptyClean();

  constructor(options: SessionOptions) {
    this.flavor = options.flavor;
    this.appUrl = options.appUrl;
    this.outDir = options.outDir;
    this.browser = options.browser;
    this.rpc = options.rpc;
    this.recorder = options.recorder;
    this.contract = options.contract;
  }

  private noteProblem(problem: string) {
    if (!this.clean.problems.includes(problem)) this.clean.problems.push(problem);
  }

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

  private screenshot = (file: string) => this.browser.screenshot(path.join(this.outDir, file));

  async check(id: string, run: () => Promise<void>): Promise<boolean> {
    const passed = await this.recorder.check(id, run, this.screenshot);
    await this.checkOverlay();
    return passed;
  }

  async journey(name: string, run: () => Promise<void>) {
    console.log(`\n${name}`);
    await this.browser.clearLogs();
    this.clean = emptyClean();
    const failedBefore = this.recorder.failed.length;
    await run().catch((error: Error) => this.check(`${name}.journey`, () => Promise.reject(error)));
    await this.recorder.check(`clean.${name}`, () => this.expectClean(name), this.screenshot);
    if (this.recorder.failed.length > failedBefore) await this.resetPage();
  }

  private async resetPage() {
    await this.browser.open(await this.browser.url()).catch(() => undefined);
  }

  async shot(name: string) {
    const file = `${name}.png`;
    await this.waitForSettled();
    await this.screenshot(file);
    this.recorder.addScreenshot(file);
  }

  async waitForLoaded() {
    await this.waitForHeaderBalance(formatEth4(await this.rpc.balance(this.burner)));
  }

  async waitForSettled() {
    await this.browser.waitFor("the page to settle", isSettled, [], settled => settled, 6000).catch(() => undefined);
  }

  async waitForHeaderBalance(expected: string) {
    await this.browser.waitFor(
      `the header balance to be ${expected} ETH`,
      visibleTexts,
      [`${HEADER_BEFORE_MAIN} button`],
      texts => texts.find(text => /^\d+\.\d{4} ?ETH$/.test(text))?.replace(/ ?ETH$/, "") === expected,
    );
  }

  async closeModal(id: string, content: string) {
    await this.browser.click(modalCloseButton(id));
    await this.browser.waitFor(
      `the modal showing "${content}" to close`,
      visibleTexts,
      ["label"],
      texts => !texts.some(text => text.includes(content)),
    );
  }

  async closeTab() {
    await this.checkOverlay();
    await this.browser.closeTab();
  }

  async toasts() {
    const { browser } = this;
    const skip = await browser.evaluate(recordToasts);
    return {
      async expect(text: string) {
        await browser.waitFor(`a "${text}" toast`, toastsAfter, [skip], toasts =>
          toasts.some(toast => toast.includes(text)),
        );
      },
    };
  }

  async checkConsole(allowOnce: RegExp[] = []) {
    const { console: messages, pageErrors } = await this.browser.logs();
    // agent-browser keeps a bounded log. When it dropped old messages, everything it holds is new.
    const newMessages = messages.slice(messages.length >= this.clean.seenConsole ? this.clean.seenConsole : 0);
    const newPageErrors = pageErrors.slice(
      pageErrors.length >= this.clean.seenPageErrors ? this.clean.seenPageErrors : 0,
    );
    this.clean.seenConsole = messages.length;
    this.clean.seenPageErrors = pageErrors.length;

    const unused = [...allowOnce];
    for (const message of newMessages) {
      this.clean.lines.push(`[${message.type}] ${message.text}`);
      if (message.type !== "error") continue;
      const text = message.text.replace(/\s+/g, " ").slice(0, 300);
      const excusedBy = unused.findIndex(pattern => pattern.test(text));
      if (excusedBy >= 0) unused.splice(excusedBy, 1);
      else this.noteProblem(`console error: ${text}`);
    }
    for (const error of newPageErrors) {
      this.clean.lines.push(`[uncaught] ${error}`);
      this.noteProblem(`uncaught page error: ${error}`);
    }
  }

  allowOverlayOn(pathname: string, issue: RegExp) {
    this.clean.allowedOverlay = { pathname: pathname.toLowerCase(), issue };
  }

  async checkOverlay() {
    const overlay = await this.browser.evaluate(nextErrorOverlay).catch(() => null);
    if (!overlay) return;
    const pathname = await this.browser.url().then(
      url => new URL(url).pathname,
      () => "the page",
    );
    const allowed = this.clean.allowedOverlay;
    if (allowed?.pathname === pathname.toLowerCase() && overlay.issues === 1 && allowed.issue.test(overlay.text)) {
      return;
    }
    const count = overlay.issues === 1 ? "" : ` (${overlay.issues} issues)`;
    this.noteProblem(`Next.js error overlay on ${pathname}${count}: ${overlay.text}`);
  }

  async checkLocalNetwork() {
    const localOrigins = new Set([
      new URL(this.appUrl).origin,
      `http://127.0.0.1:${CHAIN_PORT}`,
      `http://localhost:${CHAIN_PORT}`,
    ]);
    const requests = await this.browser.networkRequests().catch(() => []);
    for (const request of requests) {
      if (typeof request.status !== "number" || request.status < 400) continue;
      if (!URL.canParse(request.url) || !localOrigins.has(new URL(request.url).origin)) continue;
      const method = request.method ?? "GET";
      this.clean.lines.push(`[http ${request.status}] ${method} ${request.url}`);
      this.noteProblem(`failed local request: ${method} ${request.url} (${request.status})`);
    }
  }

  async expectClean(journeyName: string) {
    await this.checkConsole();
    await this.checkLocalNetwork();
    await this.checkOverlay();
    writeFileSync(path.join(this.outDir, "logs", `console-${journeyName}.log`), `${this.clean.lines.join("\n")}\n`);
    expect(this.clean.problems.length === 0, this.clean.problems.join("\n"));
  }
}
