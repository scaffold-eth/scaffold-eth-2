import { appendFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { exec } from "./processes.ts";

const AGENT_BROWSER = path.resolve(import.meta.dirname, "../../node_modules/.bin/agent-browser");

// Next.js dev compiles each route on its first visit, which is slow on CI runners.
const ACTION_TIMEOUT_MS = 30_000;
const WAIT_TIMEOUT_MS = 20_000;

const NAVIGATION_ERRORS =
  /Execution context was destroyed|Cannot find context with specified id|No frame for given id found|navigated or closed/;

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

  private async command(args: string[], stdin?: string): Promise<Record<string, unknown>> {
    const { stdout, stderr } = await exec(AGENT_BROWSER, ["--session", this.session, "--json", ...args], {
      env: { ...process.env, AGENT_BROWSER_DEFAULT_TIMEOUT: String(ACTION_TIMEOUT_MS) },
      stdin,
    });
    let reply: Reply;
    try {
      reply = JSON.parse(stdout.trim().split("\n").at(-1) ?? "") as Reply;
    } catch {
      reply = { success: false, data: null, error: (stderr || stdout).trim().slice(-500) || "no output" };
    }
    const shown = stdin === undefined ? args.join(" ") : `${args.join(" ")} <script>`;
    appendFileSync(this.logFile, `$ ${shown}\n${reply.success ? "ok" : `FAILED: ${reply.error}`}\n`);
    if (!reply.success) throw new Error(reply.error ?? "agent-browser failed");
    return reply.data ?? {};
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

  async fill(target: Target, value: string) {
    await this.command(actionArgs("fill", target, [value])).catch((error: Error) => {
      throw new Error(`Could not fill ${describe(target)}: ${error.message}`);
    });
  }

  // `fn` is sent as source text: it sees only its arguments and the page's globals.
  async evaluate<Args extends unknown[], Result>(
    fn: (...args: Args) => Result | Promise<Result>,
    ...args: Args
  ): Promise<Result> {
    const script = `(${fn.toString()})(...${JSON.stringify(args)})`;
    return (await this.command(["eval", "--stdin"], script)).result as Result;
  }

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
        if (!NAVIGATION_ERRORS.test((error as Error).message)) throw error;
        lastError = (error as Error).message;
      }
      await sleep(100);
    } while (Date.now() < deadline);
    const saw = lastError ?? JSON.stringify(last)?.slice(0, 300);
    throw new Error(`Expected ${what}, but after ${timeoutMs / 1000}s the page showed: ${saw}`);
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

  async setViewport({ width, height }: Viewport) {
    await this.command(["set", "viewport", String(width), String(height)]);
  }

  async setColorScheme(scheme: "light" | "dark") {
    await this.command(["set", "media", scheme]);
  }

  async screenshot(file: string) {
    await this.command(["screenshot", file]);
  }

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

  async closeTab() {
    await this.command(["tab", "close"]);
  }

  async close() {
    await this.command(["close"]).catch(() => undefined);
  }
}
