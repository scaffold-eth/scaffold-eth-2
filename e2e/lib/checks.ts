// Records the outcome of every check. A check is a function that throws when the app does not
// behave as it should. A failed check never stops the run, so one report shows everything that broke.

import { type KnownFailure, knownFailure } from "../known-failures.ts";
import { type CheckResult, type Flavor, groupOf, isScreenshotFile, MAX_ERROR_LENGTH, type Results } from "./results.ts";

type FailureScreenshot = (file: string) => Promise<void>;

/** Throws `message` unless `condition` holds. */
export function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export const expectEqual = <T>(actual: T, expected: T, what: string) =>
  expect(actual === expected, `Expected ${what} to be ${String(expected)}, but it is ${String(actual)}`);

/** One thing that is wrong, as a sentence. `measure` is the number behind it, when it was measured. */
export type Problem = { message: string; measure?: { name: string; value: number } };

/** What a check throws when it found several problems at once. A known failure can excuse measured ones. */
export class ProblemsError extends Error {
  readonly problems: Problem[];

  constructor(problems: Problem[]) {
    super(problems.map(problem => problem.message).join("\n"));
    this.problems = problems;
  }
}

/** Throws every one of `problems` together, unless there are none. */
export const expectNoProblems = (problems: Problem[]) => {
  if (problems.length > 0) throw new ProblemsError(problems);
};

export class Recorder {
  readonly checks: CheckResult[] = [];
  readonly screenshots: string[] = [];
  readonly metrics: Record<string, number> = {};
  /** Set while a browser is open, so a failed check can show what the page looked like. */
  failureScreenshot: FailureScreenshot | undefined;
  /** Set while a journey runs. Called after each of its checks, whatever the outcome. */
  afterCheck: ((id: string) => Promise<void>) | undefined;
  private readonly flavor: Flavor;
  private readonly known: KnownFailure[] | undefined;
  private readonly startedAt = Date.now();

  /** `known` replaces the list in ../known-failures.ts. */
  constructor(flavor: Flavor, known?: KnownFailure[]) {
    this.flavor = flavor;
    this.known = known;
  }

  private add(result: CheckResult) {
    if (!groupOf(result.id)) throw new Error(`Check id ${result.id} does not start with a known group`);
    this.checks.push(result);
    const mark = { pass: "ok  ", fail: "FAIL", skip: "skip", known: "know" }[result.status];
    const seconds = (result.durationMs / 1000).toFixed(1).padStart(6);
    console.log(
      `  ${mark} ${seconds}s  ${result.id}${result.error ? `\n         ${result.error.split("\n")[0]}` : ""}`,
    );
  }

  /** Runs one check and records its outcome. Returns false when it failed for a reason that is not a known failure. */
  async check(id: string, run: () => Promise<void>): Promise<boolean> {
    const startedAt = Date.now();
    try {
      await run();
      this.add({ id, status: "pass", durationMs: Date.now() - startedAt });
      return true;
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, MAX_ERROR_LENGTH);
      const durationMs = Date.now() - startedAt;
      const problems = error instanceof ProblemsError ? error.problems : [];
      if (knownFailure(id, problems, this.known)) {
        this.add({ id, status: "known", durationMs, error: message, ...(await this.capture("known", id)) });
        return true;
      }
      this.add({ id, status: "fail", durationMs, error: message, ...(await this.capture("fail", id)) });
      return false;
    } finally {
      if (groupOf(id) !== "lifecycle") await this.afterCheck?.(id).catch(() => undefined);
    }
  }

  /** Records a failure that happened outside of a check, such as a fault of the run itself. */
  fail(id: string, error: unknown): Promise<boolean> {
    return this.check(id, () => Promise.reject(error instanceof Error ? error : new Error(String(error))));
  }

  skip(id: string, reason: string) {
    this.add({ id, status: "skip", durationMs: 0, error: reason });
  }

  /** A screenshot of the page as the check left it: `fail-<id>.png`, or `known-<id>.png` for a known failure. */
  private async capture(prefix: "fail" | "known", id: string): Promise<{ screenshot?: string }> {
    const file = `${prefix}-${id.replaceAll(".", "-")}.png`;
    // A lifecycle step fails in a terminal, not in the page, so the page would show nothing about it.
    if (!this.failureScreenshot || groupOf(id) === "lifecycle") return {};
    try {
      await this.failureScreenshot(file);
      this.addScreenshot(file);
      return { screenshot: file };
    } catch {
      return {};
    }
  }

  addScreenshot(file: string) {
    const valid: boolean = isScreenshotFile(file);
    if (!valid) throw new Error(`${file} is not a valid screenshot file name`);
    if (!this.screenshots.includes(file)) this.screenshots.push(file);
  }

  get failed(): CheckResult[] {
    return this.checks.filter(check => check.status === "fail");
  }

  results(): Results {
    return {
      schema: 1,
      flavor: this.flavor,
      durationMs: Date.now() - this.startedAt,
      checks: this.checks,
      screenshots: this.screenshots,
      metrics: this.metrics,
    };
  }
}
