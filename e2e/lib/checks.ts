import { KNOWN_FAILURES, type KnownFailure, knownFailure } from "../known-failures.ts";
import { type CheckResult, type Flavor, groupOf, isScreenshotFile, MAX_ERROR_LENGTH, type Results } from "./results.ts";

export type Screenshot = (file: string) => Promise<void>;

export function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export const expectEqual = <T>(actual: T, expected: T, what: string) =>
  expect(actual === expected, `Expected ${what} to be ${String(expected)}, but it is ${String(actual)}`);

export type Problem = { message: string; measure?: { name: string; value: number } };

export class ProblemsError extends Error {
  readonly problems: Problem[];

  constructor(problems: Problem[]) {
    super(problems.map(problem => problem.message).join("\n"));
    this.problems = problems;
  }
}

export const expectNoProblems = (problems: Problem[]) => {
  if (problems.length > 0) throw new ProblemsError(problems);
};

export class Recorder {
  readonly checks: CheckResult[] = [];
  readonly screenshots: string[] = [];
  readonly metrics: Record<string, number> = {};
  private readonly flavor: Flavor;
  private readonly knownFailures: KnownFailure[];
  private readonly onUpdate: () => void;
  private readonly startedAt = Date.now();

  constructor(flavor: Flavor, knownFailures = KNOWN_FAILURES, onUpdate: () => void = () => undefined) {
    this.flavor = flavor;
    this.knownFailures = knownFailures;
    this.onUpdate = onUpdate;
  }

  private add(result: CheckResult) {
    if (!groupOf(result.id)) throw new Error(`Check id ${result.id} does not start with a known group`);
    this.checks.push(result);
    const mark = { pass: "ok  ", fail: "FAIL", skip: "skip", known: "know" }[result.status];
    const seconds = (result.durationMs / 1000).toFixed(1).padStart(6);
    console.log(
      `  ${mark} ${seconds}s  ${result.id}${result.error ? `\n         ${result.error.split("\n")[0]}` : ""}`,
    );
    this.onUpdate();
  }

  async check(id: string, run: () => Promise<void>, screenshot?: Screenshot): Promise<boolean> {
    const startedAt = Date.now();
    let thrown: unknown;
    let failed = false;
    try {
      await run();
    } catch (error) {
      failed = true;
      thrown = error;
    }
    if (!failed) {
      this.add({ id, status: "pass", durationMs: Date.now() - startedAt });
      return true;
    }
    const message = (thrown instanceof Error ? thrown.message : String(thrown)).slice(0, MAX_ERROR_LENGTH);
    const durationMs = Date.now() - startedAt;
    const problems = thrown instanceof ProblemsError ? thrown.problems : [];
    const status = knownFailure(id, problems, this.knownFailures) ? "known" : "fail";
    this.add({ id, status, durationMs, error: message, ...(await this.capture(status, id, screenshot)) });
    return status === "known";
  }

  fail(id: string, error: unknown): Promise<boolean> {
    return this.check(id, () => Promise.reject(error instanceof Error ? error : new Error(String(error))));
  }

  skip(id: string, reason: string) {
    this.add({ id, status: "skip", durationMs: 0, error: reason });
  }

  private async capture(prefix: "fail" | "known", id: string, screenshot?: Screenshot) {
    if (!screenshot) return {};
    const file = `${prefix}-${id.replaceAll(".", "-")}.png`;
    try {
      await screenshot(file);
      this.addScreenshot(file);
      return { screenshot: file };
    } catch {
      return {};
    }
  }

  addScreenshot(file: string) {
    if (!isScreenshotFile(file)) throw new Error(`${String(file)} is not a valid screenshot file name`);
    if (!this.screenshots.includes(file)) this.screenshots.push(file);
    this.onUpdate();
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
