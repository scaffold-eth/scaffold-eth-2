import { appendFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type BrowserContext, chromium, type Locator, type Page } from "playwright-core";

// Next.js dev compiles each route on its first visit, which is slow on CI runners.
const ACTION_TIMEOUT_MS = 30_000;
const WAIT_TIMEOUT_MS = 20_000;

// The page navigated, or its tab closed, while a wait read it. The next read goes to the page shown now.
const NAVIGATION_ERRORS =
  /Execution context was destroyed|Cannot find context with specified id|Frame was detached|Target page, context or browser has been closed/;

// `within` is a selector, CSS plus Playwright's pseudo-classes, that narrows the search to part of the page,
// for a name the page shows in more than one place.
export type Target =
  | string
  | { role: Parameters<Page["getByRole"]>[0]; name: string; within?: string }
  | { text: string; within?: string };

export type ConsoleMessage = { type: string; text: string };
export type NetworkRequest = { url: string; method: string; status: number };

export const DESKTOP = { width: 1280, height: 800 } as const;
export const MOBILE = { width: 390, height: 844 } as const;
export type Viewport = { width: number; height: number };
type ColorScheme = "light" | "dark";

const describe = (target: Target) => {
  if (typeof target === "string") return target;
  const what = "role" in target ? `${target.role} "${target.name}"` : `"${target.text}"`;
  return target.within === undefined ? what : `${what} within ${target.within}`;
};

// String and text targets match only visible elements; role targets match accessible elements.
// Any target matching more than one element fails instead of picking one.
const locate = (page: Page, target: Target): Locator => {
  if (typeof target === "string") return page.locator(target).visible();
  const scope = target.within === undefined ? page : page.locator(target.within);
  if ("role" in target) return scope.getByRole(target.role, { name: target.name, exact: true });
  return scope.getByText(target.text, { exact: true }).visible();
};

// `fn` is sent as source text: it sees only its arguments and the page's globals.
const evaluateIn = <Args extends unknown[], Result>(
  page: Page,
  fn: (...args: Args) => Result | Promise<Result>,
  args: Args,
) => page.evaluate<Result>(`(${fn.toString()})(...${JSON.stringify(args)})`);

export class Browser {
  private readonly logFile: string;
  private started: Promise<BrowserContext> | undefined;
  private closed: Promise<void> | undefined;
  private disconnected = false;
  private active: Page | undefined;
  private viewport: Viewport = DESKTOP;
  private colorScheme: ColorScheme = "light";
  private consoleMessages: ConsoleMessage[] = [];
  private pageErrors: string[] = [];
  private responses: NetworkRequest[] = [];

  constructor(logFile: string) {
    this.logFile = logFile;
  }

  private async launch(): Promise<BrowserContext> {
    // The "chromium" channel runs Chrome for Testing in Chrome's own headless mode, so pages render as in Chrome.
    // Without it, headless launches use Chrome Headless Shell, a separate and older implementation.
    // verify.ts stops the browser itself on Ctrl+C. Playwright starts Chromium without its sandbox unless asked,
    // which CI relies on: Ubuntu runners restrict the user namespaces the sandbox needs. The browser only loads localhost.
    const browser = await chromium
      .launch({ channel: "chromium", handleSIGINT: false, handleSIGTERM: false })
      .catch((error: Error) => {
        if (!error.message.includes("Executable doesn't exist")) throw error;
        throw new Error("Chromium is not installed. Run: yarn playwright-core install chromium --no-shell");
      });
    browser.on("disconnected", () => {
      this.disconnected = true;
    });
    const context = await browser
      .newContext({
        viewport: this.viewport,
        colorScheme: this.colorScheme,
        // Headless Chromium refuses navigator.clipboard.writeText without it, even after a click.
        permissions: ["clipboard-write"],
      })
      .catch(async (error: unknown) => {
        await browser.close().catch(() => undefined);
        throw error;
      });
    context.setDefaultTimeout(ACTION_TIMEOUT_MS);
    context.on("console", message => this.consoleMessages.push({ type: message.type(), text: message.text() }));
    context.on("weberror", webError => this.pageErrors.push(String(webError.error())));
    context.on("response", response =>
      this.responses.push({ url: response.url(), method: response.request().method(), status: response.status() }),
    );
    // A link with target="_blank" opens a tab, which becomes the page every later action goes to.
    context.on("page", page => {
      this.active = page;
      void page.setViewportSize(this.viewport).catch(() => undefined);
      void page.emulateMedia({ colorScheme: this.colorScheme }).catch(() => undefined);
    });
    return context;
  }

  private async context(): Promise<BrowserContext> {
    if (this.closed) throw new Error("The browser was closed");
    this.started ??= this.launch();
    const context = await this.started;
    if (this.closed) throw new Error("The browser was closed");
    return context;
  }

  private async page(): Promise<Page> {
    const context = await this.context();
    if (!this.active || this.active.isClosed()) {
      this.active = context.pages().findLast(page => !page.isClosed()) ?? (await context.newPage());
    }
    return this.active;
  }

  private log(action: string, error?: unknown) {
    appendFileSync(
      this.logFile,
      `$ ${action}\n${error === undefined ? "ok" : `FAILED: ${(error as Error).message}`}\n`,
    );
  }

  private async step<T>(action: string, run: (page: Page) => Promise<T>): Promise<T> {
    try {
      const result = await run(await this.page());
      this.log(action);
      return result;
    } catch (error) {
      this.log(action, error);
      throw error;
    }
  }

  async open(url: string) {
    await this.step(`open ${url}`, page => page.goto(url, { waitUntil: "domcontentloaded" }));
  }

  async reload() {
    await this.step("reload", page => page.reload({ waitUntil: "domcontentloaded" }));
  }

  async url(): Promise<string> {
    return (await this.page()).url();
  }

  async click(target: Target) {
    await this.step(`click ${describe(target)}`, page => locate(page, target).click()).catch((error: Error) => {
      throw new Error(`Could not click ${describe(target)}: ${error.message}`);
    });
  }

  async fill(target: Target, value: string) {
    await this.step(`fill ${describe(target)} ${JSON.stringify(value)}`, page =>
      locate(page, target).fill(value),
    ).catch((error: Error) => {
      throw new Error(`Could not fill ${describe(target)}: ${error.message}`);
    });
  }

  async evaluate<Args extends unknown[], Result>(
    fn: (...args: Args) => Result | Promise<Result>,
    ...args: Args
  ): Promise<Result> {
    const call = `${fn.name || "script"}(${JSON.stringify(args).slice(1, -1).slice(0, 200)})`;
    return this.step(`evaluate ${call}`, page => evaluateIn(page, fn, args));
  }

  async waitFor<Args extends unknown[], Result>(
    what: string,
    read: (...args: Args) => Result | Promise<Result>,
    args: Args,
    accept: (value: Result) => boolean,
    timeoutMs = WAIT_TIMEOUT_MS,
  ): Promise<Result> {
    return this.step(`wait for ${what}`, async () => {
      const deadline = Date.now() + timeoutMs;
      let last: Result | undefined;
      let lastError: string | undefined;
      do {
        try {
          last = await evaluateIn(await this.page(), read, args);
          lastError = undefined;
          if (accept(last)) return last;
        } catch (error) {
          if (this.closed || this.disconnected || !NAVIGATION_ERRORS.test((error as Error).message)) throw error;
          lastError = (error as Error).message.split("\n")[0];
        }
        await sleep(25);
      } while (Date.now() < deadline);
      const saw = lastError ?? JSON.stringify(last)?.slice(0, 300);
      throw new Error(`Expected ${what}, but after ${timeoutMs / 1000}s the page showed: ${saw}`);
    });
  }

  async waitForText(texts: string | string[], timeoutMs?: number) {
    const wanted = [texts].flat();
    await this.waitFor(
      `the page to show ${wanted.map(text => `"${text}"`).join(" and ")}`,
      (expected: string[]) => {
        const visible = document.body?.innerText ?? "";
        return expected.filter(text => !visible.includes(text));
      },
      [wanted],
      missing => missing.length === 0,
      timeoutMs,
    ).catch((error: Error) => {
      throw new Error(error.message.replace("the page showed:", "these were missing:"));
    });
  }

  async waitForUrl(what: string, accept: (url: URL) => boolean, timeoutMs = WAIT_TIMEOUT_MS) {
    await this.waitFor(
      `the URL to be ${what}`,
      () => location.href,
      [],
      href => accept(new URL(href)),
      timeoutMs,
    );
  }

  async setViewport(viewport: Viewport) {
    this.viewport = viewport;
    await this.step(`set viewport ${viewport.width}x${viewport.height}`, page => page.setViewportSize(viewport));
  }

  async setColorScheme(colorScheme: ColorScheme) {
    this.colorScheme = colorScheme;
    await this.step(`set color scheme ${colorScheme}`, page => page.emulateMedia({ colorScheme }));
  }

  async screenshot(file: string) {
    await this.step(`screenshot ${path.basename(file)}`, page => page.screenshot({ path: file }));
  }

  // Everything the browser's tabs logged since the last clearLogs().
  logs(): { console: ConsoleMessage[]; pageErrors: string[] } {
    return { console: [...this.consoleMessages], pageErrors: [...this.pageErrors] };
  }

  networkRequests(): NetworkRequest[] {
    return [...this.responses];
  }

  clearLogs() {
    this.consoleMessages = [];
    this.pageErrors = [];
    this.responses = [];
  }

  async tabCount(): Promise<number> {
    return (await this.context()).pages().length;
  }

  async closeTab() {
    await this.step("close tab", page => page.close());
  }

  close(): Promise<void> {
    this.closed ??= (async () => {
      const context = await this.started?.catch(() => undefined);
      await context
        ?.browser()
        ?.close()
        .catch(() => undefined);
      if (context) this.log("close");
    })();
    return this.closed;
  }
}
