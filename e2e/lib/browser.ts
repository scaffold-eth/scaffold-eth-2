// One headless browser session, driven through the `agent-browser` CLI pinned in package.json.
// Input goes through agent-browser's own actions, which refuse to click an element that is hidden
// or covered, as a user could not click it either. Reads go through `evaluate`.

import { execFile } from "node:child_process";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const AGENT_BROWSER = path.resolve(import.meta.dirname, "../../node_modules/.bin/agent-browser");

// Generous, because the dev server compiles each route on its first visit and CI runners are slow.
// Only a failing step ever waits this long.
const ACTION_TIMEOUT_MS = 30_000;
const WAIT_TIMEOUT_MS = 20_000;

/** A CSS selector, an ARIA role with its exact accessible name, or the exact visible text. */
export type Target = string | { role: string; name: string } | { text: string };

export type ConsoleMessage = { type: string; text: string };
export type NetworkRequest = { url: string; method?: string; status?: number };

export const DESKTOP = { width: 1280, height: 800 } as const;
export const MOBILE = { width: 390, height: 844 } as const;
export type Viewport = { width: number; height: number };

type Reply = { success: boolean; data: Record<string, unknown> | null; error: string | null };

const describe = (target: Target) =>
  typeof target === "string" ? target : "role" in target ? `${target.role} "${target.name}"` : `"${target.text}"`;

const actionArgs = (action: "click" | "fill", target: Target, value: string[] = []): string[] => {
  if (typeof target === "string") return [action, target, ...value];
  if ("role" in target) return ["find", "role", target.role, action, ...value, "--name", target.name, "--exact"];
  return ["find", "text", target.text, action, ...value, "--exact"];
};

export class Browser {
  private readonly session: string;
  private readonly logFile: string;

  constructor(session: string, logFile: string) {
    this.session = session;
    this.logFile = logFile;
  }

  private command(args: string[], stdin?: string): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const child = execFile(
        AGENT_BROWSER,
        ["--session", this.session, "--json", ...args],
        {
          env: { ...process.env, AGENT_BROWSER_DEFAULT_TIMEOUT: String(ACTION_TIMEOUT_MS) },
          maxBuffer: 32 * 1024 * 1024,
        },
        (_error, stdout, stderr) => {
          const line = stdout.trim().split("\n").at(-1) ?? "";
          let reply: Reply;
          try {
            reply = JSON.parse(line) as Reply;
          } catch {
            reply = { success: false, data: null, error: (stderr || stdout).trim().slice(-500) || "no output" };
          }
          const shown = stdin === undefined ? args.join(" ") : `${args.join(" ")} <script>`;
          appendFileSync(this.logFile, `$ ${shown}\n${reply.success ? "ok" : `FAILED: ${reply.error}`}\n`);
          if (reply.success) resolve(reply.data ?? {});
          else reject(new Error(reply.error ?? "agent-browser failed"));
        },
      );
      child.stdin?.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code !== "EPIPE") reject(err);
      });
      if (stdin !== undefined) child.stdin?.end(stdin);
      else child.stdin?.end();
    });
  }

  async open(url: string) {
    await this.command(["open", url]);
  }

  async reload() {
    await this.command(["reload"]);
  }

  async url(): Promise<string> {
    return (await this.command(["get", "url"])).url as string;
  }

  async click(target: Target) {
    await this.command(actionArgs("click", target)).catch((error: Error) => {
      throw new Error(`Could not click ${describe(target)}: ${error.message}`);
    });
  }

  /** Clears the field and types `value` into it. */
  async fill(target: Target, value: string) {
    await this.command(actionArgs("fill", target, [value])).catch((error: Error) => {
      throw new Error(`Could not fill ${describe(target)}: ${error.message}`);
    });
  }

  /**
   * Runs `fn` in the page and returns its result. `fn` is sent as source text, so it can use only
   * its arguments and the page's globals, never anything from this file's scope.
   */
  async evaluate<Args extends unknown[], Result>(
    fn: (...args: Args) => Result | Promise<Result>,
    ...args: Args
  ): Promise<Result> {
    const script = `(${fn.toString()})(...${JSON.stringify(args)})`;
    return (await this.command(["eval", "--stdin"], script)).result as Result;
  }

  /**
   * Reads the page with `read` until `accept` holds, and returns that reading. The error of a
   * timeout names `what` was awaited and the last reading, so a failure says what the page showed.
   */
  async waitFor<Args extends unknown[], Result>(
    what: string,
    read: (...args: Args) => Result | Promise<Result>,
    args: Args,
    accept: (value: Result) => boolean,
    timeoutMs = WAIT_TIMEOUT_MS,
  ): Promise<Result> {
    const deadline = Date.now() + timeoutMs;
    let last: Result | undefined;
    let lastError: string | undefined;
    do {
      try {
        last = await this.evaluate(read, ...args);
        lastError = undefined;
        if (accept(last)) return last;
      } catch (error) {
        // A navigation in progress destroys the page the script ran in. The next reading settles it.
        lastError = (error as Error).message;
      }
      await sleep(100);
    } while (Date.now() < deadline);
    const saw = lastError ?? JSON.stringify(last)?.slice(0, 300);
    throw new Error(`Expected ${what}, but after ${timeoutMs / 1000}s the page showed: ${saw}`);
  }

  /** Waits until the visible text of the page contains every one of `texts`. */
  async waitForText(texts: string | string[], timeoutMs?: number) {
    const wanted = [texts].flat();
    await this.waitFor(
      `the page to show ${wanted.map(text => `"${text}"`).join(" and ")}`,
      (expected: string[]) => {
        const visible = document.body.innerText;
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
    const deadline = Date.now() + timeoutMs;
    let url = await this.url();
    while (!accept(new URL(url))) {
      if (Date.now() > deadline) throw new Error(`Expected the URL to be ${what}, but it is ${url}`);
      await sleep(100);
      url = await this.url();
    }
  }

  async setViewport({ width, height }: Viewport) {
    await this.command(["set", "viewport", String(width), String(height)]);
  }

  /** Emulates the operating system's light or dark preference. */
  async setColorScheme(scheme: "light" | "dark") {
    await this.command(["set", "media", scheme]);
  }

  async screenshot(file: string) {
    await this.command(["screenshot", file]);
  }

  /** Console messages and uncaught page errors since the last `clearLogs`. */
  async logs(): Promise<{ console: ConsoleMessage[]; pageErrors: string[] }> {
    const { messages } = await this.command(["console"]);
    const { errors } = await this.command(["errors"]);
    return {
      console: messages as ConsoleMessage[],
      pageErrors: (errors as unknown[]).map(error =>
        typeof error === "string" ? error : JSON.stringify(error).slice(0, 500),
      ),
    };
  }

  /** Captured network requests since the last `clearLogs`. */
  async networkRequests(): Promise<NetworkRequest[]> {
    const { requests } = await this.command(["network", "requests"]);
    return Array.isArray(requests) ? (requests as NetworkRequest[]) : [];
  }

  async clearLogs() {
    await this.command(["console", "--clear"]);
    await this.command(["errors", "--clear"]);
    await this.command(["network", "requests", "--clear"]);
  }

  async tabCount(): Promise<number> {
    return ((await this.command(["tab", "list"])).tabs as unknown[]).length;
  }

  /** Closes the tab in front. The tab that was in front before it is in front again. */
  async closeTab() {
    await this.command(["tab", "close"]);
  }

  async close() {
    await this.command(["close"]).catch(() => undefined);
  }
}
