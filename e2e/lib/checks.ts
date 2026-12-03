// Turns the report of an e2e run into the checks and screenshots of results.json.
//
// Every test is a check, named by its journey and its title: the test `render` in the group `home`
// is `home.render`. Every journey gets one more check, `clean.<journey>`, from what e2e recorded
// the app logging while the journey's tests ran.

import type { Report } from "e2e";
import { KNOWN_FAILURES, knownFailure, readProblems } from "../known-failures.ts";
import {
  type CheckResult,
  type GroupId,
  groupOf,
  GROUPS,
  isCheckId,
  isScreenshotFile,
  MAX_ERROR_LENGTH,
} from "./results.ts";

type Run = Report["run"];
type Result = Run["results"][number];
type Group = Run["serialGroups"][number]["attempts"][number];
/** How a test ended: its own attempt, or its part of the attempt of the serial group it belongs to. */
type Outcome = Result["attempts"][number] | Group["members"][number];
type Test = { id: string; result: Result; outcome: Outcome | undefined; artifacts: Group["artifacts"] };

/** A screenshot to keep: `artifact` is where e2e stored it, relative to its results directory. */
export type Screenshot = { file: string; artifact: string };

const JOURNEYS: GroupId[] = GROUPS.map(group => group.id).filter(id => id !== "lifecycle" && id !== "clean");

/**
 * The label of the picture every test takes of the page it ends on (see `pageAtEnd` in
 * ../journeys/fixtures.ts). It is kept only for a journey that fails its cleanliness check.
 */
export const END_OF_TEST = "end-of-test";

/**
 * Console errors a test is known to cause, by the tag it carries. A tagged test may log one message
 * that matches. Any other error, and a second one of the same kind, is a problem as usual.
 */
export const EXPECTED_CONSOLE_ERRORS: Record<string, RegExp> = {
  // The block explorer's search bar first asks the chain for a transaction with the hash it was
  // given, and logs the failed lookup before it treats the input as an address.
  "address-search": /^Failed to fetch transaction: .*Invalid parameters were provided to the RPC method/,
};

/** e2e keeps this many errors and warnings of one test. A test that reaches it may have logged more. */
const APP_LOG_CAPACITY = 200;

/**
 * The mainnet RPCs the generated app reads ENS names and the ETH price from, on every page. Its
 * wagmi config (services/web3/wagmiConfig.tsx) lists three, and falls back from one to the next.
 * They throttle and fail on their own, and a run must not depend on them.
 */
const MAINNET_RPC_HOSTS = [
  /^mainnet\.rpc\.buidlguidl\.com$/,
  // viem's own default for mainnet, the `http()` without a URL. It is whatever the app's viem says.
  /^ethereum\.reth\.rs$/,
  // getAlchemyHttpUrl: `<network>.g.alchemy.com`.
  /^[a-z0-9-]+\.g\.alchemy\.com$/,
];

/**
 * A check is named by its journey, the outermost group, and the test's title. Groups in between
 * only say which tests share a page. The setup test has no group and carries its whole name.
 */
const checkId = ({ titlePath }: Result) =>
  (titlePath.length > 2 ? [titlePath[0], titlePath.at(-1)] : titlePath).join(".");

const tests = ({ results, serialGroups }: Run): Test[] =>
  results.map(result => {
    const group = serialGroups.find(({ id }) => id === result.serialGroupId)?.attempts.at(-1);
    const own = result.attempts.at(-1);
    return {
      id: checkId(result),
      result,
      outcome: group?.members.find(member => member.testId === result.testId) ?? own,
      artifacts: (group ?? own)?.artifacts ?? [],
    };
  });

/** Where e2e stored each picture a test took with `app.screenshot(label)`, in the order they were taken. */
const pictures = ({ outcome, artifacts }: Test): { label: string; artifact: string }[] =>
  (outcome?.steps ?? []).flatMap(step => {
    const artifact = artifacts.find(({ id }) => step.api === "app.screenshot" && step.artifacts.includes(id))?.path;
    return artifact === undefined ? [] : [{ label: step.label, artifact }];
  });

/** Every picture a test asked for by name, as `<label>.png`. */
const captured = (test: Test): Screenshot[] =>
  pictures(test).flatMap(({ label, artifact }) => {
    const file = `${label}.png`;
    return label !== END_OF_TEST && isScreenshotFile(file) ? [{ file, artifact }] : [];
  });

/** What the page looked like when the test failed, which e2e captures on its own. */
const failurePicture = ({ outcome, artifacts }: Test) =>
  artifacts.find(({ id }) => id === outcome?.failure?.screenshot)?.path;

const toCheck = (test: Test, shots: Screenshot[], known: typeof KNOWN_FAILURES): CheckResult => {
  const { id, result, outcome } = test;
  const slug = id.replaceAll(".", "-");
  const check = { id, durationMs: outcome?.durationMs ?? 0 };
  if (result.status === "passed") return { ...check, status: "pass" };

  if (result.status === "skipped") {
    const skip = outcome?.skip ?? result.skip;
    if (skip?.cause !== "fixme") return { ...check, status: "skip", error: skip?.reason ?? "skipped" };
    // A test that found only a known failure ends itself with `test.fixme`, hands over the problems
    // it found, and takes a picture. Whether they are a known failure is decided here, again.
    const reason = skip.reason.replace(/^fixme(: )?/, "");
    const problems = readProblems(reason);
    const screenshot = shots.find(shot => shot.file === `known-${slug}.png`)?.file;
    if (problems !== undefined && knownFailure(id, problems, known) && screenshot !== undefined) {
      const error = problems.map(problem => problem.message).join("\n");
      return { ...check, status: "known", error: error.slice(0, MAX_ERROR_LENGTH), screenshot };
    }
    const error =
      `The test ended itself with test.fixme, which is only for a failure listed in known-failures.ts ` +
      `that comes with its measurements and a known-${slug}.png picture: ${reason || "no reason given"}`;
    return { ...check, status: "fail", error: error.slice(0, MAX_ERROR_LENGTH) };
  }

  const artifact = failurePicture(test);
  const screenshot = `fail-${slug}.png`;
  if (artifact !== undefined) shots.push({ file: screenshot, artifact });
  const error = outcome?.error ? `${outcome.error.code}: ${outcome.error.message}` : `The test ${result.status}`;
  return {
    ...check,
    status: "fail",
    error: error.slice(0, MAX_ERROR_LENGTH),
    ...(artifact === undefined ? {} : { screenshot }),
  };
};

/**
 * Whether a failed request is the app's failure. One to this machine is: its own server, or its
 * chain. So is one to a host nobody listed, such as a script or a font that no longer loads. Only
 * the mainnet RPCs are not. `line` is `<method> <url> <what happened>`.
 */
const isAppsRequest = (line: string) => {
  const host = URL.parse(line.split(" ")[1] ?? "")?.hostname;
  return host === undefined || !MAINNET_RPC_HOSTS.some(pattern => pattern.test(host));
};

/**
 * The cleanliness check of a journey: while its tests ran, the app logged no console error, threw
 * no uncaught error, and no request failed or got an error status. It comes with a picture of the
 * page the first test with such a problem ended on.
 */
const cleanliness = (journey: string, ran: Test[], shots: Screenshot[]): CheckResult => {
  const problems = new Set<string>();
  let offender: Test | undefined;
  for (const test of ran) {
    const { id, result, outcome } = test;
    const before = problems.size;
    const log = outcome?.appLog ?? [];
    const expected = result.tags.flatMap(tag => EXPECTED_CONSOLE_ERRORS[tag] ?? []);
    for (const { source, level, text } of log) {
      if (source === "network" ? !isAppsRequest(text) : level !== "error") continue;
      const excusedBy = source === "console" ? expected.findIndex(pattern => pattern.test(text)) : -1;
      if (excusedBy >= 0) expected.splice(excusedBy, 1);
      else problems.add(`${source === "error" ? "uncaught page" : source} error in ${id}: ${text}`);
    }
    if (log.filter(line => line.level !== "info").length >= APP_LOG_CAPACITY) {
      problems.add(
        `${id} logged ${APP_LOG_CAPACITY} errors and warnings, all that is kept, so later errors may be missing`,
      );
    }
    if (problems.size > before) offender ??= test;
  }
  const check = { id: `clean.${journey}`, durationMs: 0 };
  if (offender === undefined) return { ...check, status: "pass" };

  // A test that failed may not have reached its end. e2e's picture of its failure shows the page then.
  const artifact =
    pictures(offender).findLast(({ label }) => label === END_OF_TEST)?.artifact ?? failurePicture(offender);
  const screenshot = `fail-clean-${journey}.png`;
  if (artifact !== undefined) shots.push({ file: screenshot, artifact });
  return {
    ...check,
    status: "fail",
    error: [...problems].join("\n").slice(0, MAX_ERROR_LENGTH),
    ...(artifact === undefined ? {} : { screenshot }),
  };
};

const described = ({ code, message }: { code: string; message: string }) => `${code}: ${message}`;

/**
 * What e2e counts against a run besides the verdicts of its tests: an error of the run itself, a
 * browser session that could not be cleaned up after tests that passed, and a serial group that
 * failed between its tests. No check of a test shows these.
 */
const faults = ({ results, serialGroups, errors }: Run): string[] => [
  ...errors.map(described),
  ...[...results, ...serialGroups].flatMap(({ titlePath, attempts }) =>
    attempts
      .filter(attempt => attempt.cleanup === "failed")
      .flatMap(attempt => attempt.secondaryErrors.filter(error => error.phase === "cleanup"))
      .map(error => `Cleaning up after ${titlePath.join(".")} failed with ${described(error)}`),
  ),
  ...serialGroups
    .filter(({ id, status }) => {
      const members = results.filter(result => result.serialGroupId === id);
      return isFailure(status) && !members.some(member => isFailure(member.status));
    })
    .map(({ titlePath, status, attempts }) => {
      const error = attempts.at(-1)?.error;
      return `The group ${titlePath.join(".")} ${status} though none of its tests did${error ? `: ${described(error)}` : ""}`;
    }),
];

const isFailure = (status: string) => status === "failed" || status === "timed-out";

/**
 * The checks of a run and the screenshots to keep from it, in the order tests ran and pictures were
 * taken, and the `faults` of the run that none of those checks shows.
 */
export const readReport = (
  report: Report,
  known = KNOWN_FAILURES,
): { checks: CheckResult[]; screenshots: Screenshot[]; faults: string[] } => {
  const screenshots: Screenshot[] = [];
  const checks: CheckResult[] = [];
  const all = tests(report.run);
  // A check the report cannot read would cost the whole flavor its place in the report.
  const stray = all.find(({ id }) => !JOURNEYS.some(journey => groupOf(id) === journey));
  if (stray) throw new Error(`The test "${stray.id}" is not in a group named after a journey`);
  const misnamed = all.find(({ id }) => !isCheckId(id));
  if (misnamed) {
    throw new Error(
      `The test "${misnamed.id}" has a name that is no check id: short, and only lowercase letters, digits, "-" and "."`,
    );
  }
  for (const journey of JOURNEYS) {
    const ran: Test[] = [];
    for (const test of all.filter(({ id }) => groupOf(id) === journey)) {
      screenshots.push(...captured(test));
      const check = toCheck(test, screenshots, known);
      checks.push(check);
      if (check.status !== "skip") ran.push(test);
    }
    if (ran.length > 0) checks.push(cleanliness(journey, ran, screenshots));
  }
  return {
    checks,
    // A label used twice names one file, which holds the later picture.
    screenshots: [...new Map(screenshots.map(shot => [shot.file, shot])).values()],
    faults: faults(report.run),
  };
};
