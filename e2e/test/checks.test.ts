// `readReport` against reports in the shape e2e writes them: what a run's tests, their steps and
// the app's log become in results.json.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Report } from "e2e";
import { describeProblems, type KnownFailure } from "../known-failures.ts";
import { END_OF_TEST, readReport } from "../lib/checks.ts";
import type { Problem } from "../lib/layout.ts";
import { parseResults } from "../lib/results.ts";

type Run = Report["run"];
type Result = Run["results"][number];
type Attempt = Result["attempts"][number];
type Step = Attempt["steps"][number];
type SerialGroup = Run["serialGroups"][number];
type GroupAttempt = SerialGroup["attempts"][number];
type Member = GroupAttempt["members"][number];
type Failure = NonNullable<Attempt["error"]>;
type LogLine = NonNullable<Attempt["appLog"]>[number];

const AT = "2026-12-03T14:00:00.000Z";
const SOURCE = { file: "journeys.e2e.ts", line: 1, column: 1 };

/** A screenshot as e2e files it, and the step that took it with `app.screenshot(label)`. */
const shot = (label: string, file = label): { step: Step; artifact: Attempt["artifacts"][number] } => {
  const id = `artifact:${file}`;
  const step: Step = {
    id: `step:${file}`,
    index: 0,
    kind: "app",
    api: "app.screenshot",
    label,
    source: SOURCE,
    status: "passed",
    startedAt: AT,
    durationMs: 100,
    events: [],
    artifacts: [id],
  };
  const artifact = {
    id,
    kind: "screenshot" as const,
    mediaType: "image/png",
    path: `attempt-1/screenshots/${file}.png`,
    redaction: "complete" as const,
    producer: { kind: "step" as const, stepId: step.id },
  };
  return { step, artifact };
};

const logged = (source: LogLine["source"], level: LogLine["level"], text: string): LogLine => ({
  source,
  level,
  text,
  at: AT,
});

/** How one test went. `shots` are the screenshots it took, `failureShot` the one e2e took when it failed. */
type Outcome = Partial<Pick<Member, "status" | "durationMs" | "error" | "skip" | "appLog">> & {
  tags?: string[];
  shots?: ReturnType<typeof shot>[];
  failureShot?: boolean;
};

const result = (id: string, status: Result["status"], rest: Partial<Result> = {}): Result => ({
  id,
  testId: id,
  kind: "test",
  declarationIndex: 0,
  titlePath: id.split("."),
  file: SOURCE.file,
  source: SOURCE,
  targetId: "web",
  platform: "web",
  agent: "default",
  repeat: 0,
  tags: [],
  selected: true,
  status,
  attempts: [],
  ...rest,
});

const parts = (id: string, outcome: Outcome) => {
  const shots = outcome.shots ?? [];
  const failure = shot("failure", `${id}-failure`);
  const member: Member = {
    id: `member:${id}`,
    index: 0,
    testId: id,
    status: outcome.status ?? "passed",
    startedAt: AT,
    durationMs: outcome.durationMs ?? 1000,
    steps: shots.map(({ step }) => step),
    secondaryErrors: [],
    ...(outcome.appLog ? { appLog: outcome.appLog } : {}),
    ...(outcome.error ? { error: outcome.error } : {}),
    ...(outcome.skip ? { skip: outcome.skip } : {}),
    ...(outcome.failureShot ? { failure: { screenshot: failure.artifact.id } } : {}),
  };
  const artifacts = [...shots.map(({ artifact }) => artifact), ...(outcome.failureShot ? [failure.artifact] : [])];
  return { member, artifacts, tags: outcome.tags ?? [] };
};

/** How the browser session of a test or a group ended, when not cleanly. */
type Session = Partial<Pick<GroupAttempt, "status" | "error" | "cleanup" | "secondaryErrors">>;

/** A test that ran on its own, such as a layout check. */
const alone = (id: string, outcome: Outcome = {}, session: Session = {}): Result => {
  const { member, artifacts, tags } = parts(id, outcome);
  const attempt: Attempt = { ...member, artifacts, cleanup: "complete", ...session, status: member.status };
  return result(id, member.status, { tags, attempts: [attempt] });
};

/** The tests of a serial group, in order. Their outcomes live on the group's attempt, as e2e reports them. */
const serial = (
  journey: string,
  tests: Record<string, Outcome>,
  session: Session = {},
): { results: Result[]; group: SerialGroup } => {
  const members = Object.entries(tests).map(([name, outcome]) => parts(`${journey}.${name}`, outcome));
  const groupId = `group:${journey}`;
  const group: SerialGroup = {
    id: groupId,
    serialId: `serial::${journey}`,
    declarationIndex: 0,
    file: SOURCE.file,
    source: SOURCE,
    titlePath: [journey],
    targetId: "web",
    platform: "web",
    agent: "default",
    repeat: 0,
    memberTestIds: members.map(({ member }) => member.testId),
    status: session.status ?? "passed",
    attempts: [
      {
        id: `attempt:${journey}`,
        index: 0,
        status: "passed",
        startedAt: AT,
        durationMs: 5000,
        artifacts: members.flatMap(({ artifacts }) => artifacts),
        secondaryErrors: [],
        cleanup: "complete",
        cutRetry: false,
        members: members.map(({ member }) => member),
        ...session,
      },
    ],
  };
  const results = members.map(({ member, tags }) =>
    result(member.testId, member.status, { tags, serialGroupId: groupId }),
  );
  return { results, group };
};

const report = (...items: (Result | ReturnType<typeof serial>)[]): Report => ({
  schemaVersion: "report-1",
  run: {
    results: items.flatMap(item => ("results" in item ? item.results : [item])),
    serialGroups: items.flatMap(item => ("group" in item ? [item.group] : [])),
    errors: [],
  } as unknown as Run,
});

const assertionFailed = { category: "test", code: "ASSERTION_FAILED", retryable: false } as const;
const engineFailure = (message: string, phase: Failure["phase"]): Failure => ({
  category: "infrastructure",
  code: "ENGINE_FAILURE",
  retryable: false,
  message,
  phase,
});
const checkOf = (id: string, ...items: Parameters<typeof report>) =>
  readReport(report(...items)).checks.find(check => check.id === id);

/** The picture every test takes of the page it ends on. */
const atEnd = (id: string) => shot(END_OF_TEST, `${id}-end`);

const KNOWN: KnownFailure[] = [{ check: "layout.debug-desktop", ceilings: { cls: 0.17 }, reason: "" }];
const shift = (cls: number): Problem => ({
  message: `Cumulative Layout Shift is ${cls.toFixed(4)}, above the limit of 0.1`,
  measure: { name: "cls", value: cls },
});
/** How a test ends itself over `problems` it takes for a known failure. */
const fixme = (problems: Problem[] | string) =>
  ({
    status: "skipped",
    skip: { cause: "fixme", reason: `fixme: ${typeof problems === "string" ? problems : describeProblems(problems)}` },
  }) as const;

const LOOKUP =
  "Failed to fetch transaction: InvalidParamsRpcError: Invalid parameters were provided to the RPC method. Double check";

test("a test becomes a check named by its group and title, whether it ran alone or in a serial group", () => {
  const { checks } = readReport(
    report(
      serial("home", { render: { durationMs: 400 }, "header-faucet": { durationMs: 4100 } }),
      alone("layout.home-desktop", { durationMs: 2600 }),
    ),
  );
  assert.deepEqual(checks, [
    { id: "home.render", status: "pass", durationMs: 400 },
    { id: "home.header-faucet", status: "pass", durationMs: 4100 },
    { id: "clean.home", status: "pass", durationMs: 0 },
    { id: "layout.home-desktop", status: "pass", durationMs: 2600 },
    { id: "clean.layout", status: "pass", durationMs: 0 },
  ]);
});

test("a failed test fails its check with e2e's error and the picture e2e took of the page", () => {
  const error = {
    ...assertionFailed,
    message: 'expect.toBeVisible failed\nlocator: getByRole("button", name: "1.0000 ETH")',
  };
  const { checks, screenshots } = readReport(
    report(
      serial("home", {
        render: {},
        "header-faucet": { status: "failed", durationMs: 20_000, error, failureShot: true },
        "footer-faucet": {
          status: "skipped",
          durationMs: 0,
          skip: { cause: "serial-predecessor-failed", reason: "member 1 failed in this group attempt" },
        },
      }),
    ),
  );
  assert.deepEqual(checks.slice(1, 3), [
    {
      id: "home.header-faucet",
      status: "fail",
      durationMs: 20_000,
      error: `ASSERTION_FAILED: ${error.message}`,
      screenshot: "fail-home-header-faucet.png",
    },
    // The rest of a serial journey does not run after a failure, and says why.
    { id: "home.footer-faucet", status: "skip", durationMs: 0, error: "member 1 failed in this group attempt" },
  ]);
  assert.deepEqual(screenshots, [
    { file: "fail-home-header-faucet.png", artifact: "attempt-1/screenshots/home.header-faucet-failure.png" },
  ]);
});

test("a failed test without a picture has no screenshot, and a timeout without an error still fails", () => {
  const timedOut = checkOf("debug.render", alone("debug.render", { status: "timed-out" }));
  assert.deepEqual(timedOut, { id: "debug.render", status: "fail", durationMs: 1000, error: "The test timed-out" });
});

test("a listed failure within its ceilings, handed over with its measurements and its picture, is a known failure", () => {
  const { checks, screenshots } = readReport(
    report(alone("layout.debug-desktop", { ...fixme([shift(0.1463)]), shots: [shot("known-layout-debug-desktop")] })),
    KNOWN,
  );
  assert.deepEqual(checks, [
    {
      id: "layout.debug-desktop",
      status: "known",
      durationMs: 1000,
      error: "Cumulative Layout Shift is 0.1463, above the limit of 0.1",
      screenshot: "known-layout-debug-desktop.png",
    },
    // A known failure ran, so what it logged still counts.
    { id: "clean.layout", status: "pass", durationMs: 0 },
  ]);
  assert.deepEqual(
    screenshots.map(({ file }) => file),
    ["known-layout-debug-desktop.png"],
  );
});

test("any other test.fixme fails its check: it is not a way around the list of known failures", () => {
  const pictured = (id: string) => ({ shots: [shot(`known-${id.replaceAll(".", "-")}`)] });
  const failed = (id: string, outcome: Outcome) => {
    const check = readReport(report(alone(id, outcome)), KNOWN).checks[0];
    assert.equal(check.status, "fail", id);
    assert.match(check.error ?? "", /^The test ended itself with test\.fixme, which is only for a failure listed/);
    return check;
  };

  // A check that is not on the list, though it says the same and brings a picture.
  failed("wallet.copy-address", { ...fixme([shift(0.1463)]), ...pictured("wallet.copy-address") });
  failed("layout.home-desktop", { ...fixme([shift(0.1463)]), ...pictured("layout.home-desktop") });
  // A listed check whose measurement is above its ceiling, or that found something else as well.
  failed("layout.debug-desktop", { ...fixme([shift(0.171)]), ...pictured("layout.debug-desktop") });
  failed("layout.debug-desktop", {
    ...fixme([shift(0.1463), { message: "the faucet button is not visible" }]),
    ...pictured("layout.debug-desktop"),
  });
  // A listed check that hands over no measurements, only words, or nothing at all.
  const words = failed("layout.debug-desktop", {
    ...fixme("Cumulative Layout Shift is 0.1463, above the limit of 0.1"),
    ...pictured("layout.debug-desktop"),
  });
  assert.match(words.error ?? "", /: Cumulative Layout Shift is 0\.1463, above the limit of 0\.1$/);
  failed("layout.debug-desktop", { ...fixme("[]"), ...pictured("layout.debug-desktop") });
  failed("layout.debug-desktop", {
    status: "skipped",
    skip: { cause: "fixme", reason: "fixme" },
    ...pictured("layout.debug-desktop"),
  });
  // A listed check within its ceiling that took no picture of the page.
  failed("layout.debug-desktop", fixme([shift(0.1463)]));
});

test("a journey whose tests never ran has skips and no cleanliness check", () => {
  const skip = { cause: "setup-failed", reason: 'setup for session "burner" failed' } as const;
  const skipped = result("debug.render", "skipped", { skip });
  assert.deepEqual(readReport(report(skipped)).checks, [
    { id: "debug.render", status: "skip", durationMs: 0, error: 'setup for session "burner" failed' },
  ]);
});

test("every app.screenshot is kept under its label, in the order the pictures were taken", () => {
  const { screenshots } = readReport(
    report(
      serial("home", { "footer-faucet": { shots: [shot("faucet-modal"), shot("home-after-faucet")] } }),
      serial("debug", { "write-2": { shots: [shot("debug-after-write")] } }),
    ),
  );
  assert.deepEqual(screenshots, [
    { file: "faucet-modal.png", artifact: "attempt-1/screenshots/faucet-modal.png" },
    { file: "home-after-faucet.png", artifact: "attempt-1/screenshots/home-after-faucet.png" },
    { file: "debug-after-write.png", artifact: "attempt-1/screenshots/debug-after-write.png" },
  ]);
});

test("a label that is no file name is left out, and a label used twice names the later picture", () => {
  const { screenshots } = readReport(
    report(
      serial("home", {
        render: { shots: [shot("../escape"), shot("Home Page"), shot("home", "first")] },
        "footer-faucet": { shots: [shot("home", "second")] },
      }),
    ),
  );
  assert.deepEqual(screenshots, [{ file: "home.png", artifact: "attempt-1/screenshots/second.png" }]);
});

test("a console error, an uncaught error and a failed request each fail the journey's cleanliness", () => {
  const clean = checkOf(
    "clean.home",
    serial("home", {
      render: {
        appLog: [
          logged("console", "info", "[HMR] connected"),
          logged("console", "warning", "Lit is in dev mode."),
          logged("console", "error", "Warning: Each child in a list should have a unique key"),
        ],
      },
      "header-faucet": {
        appLog: [
          logged("error", "error", "TypeError: x is undefined at Home"),
          logged("network", "warning", "GET http://localhost:3000/api/nope 404 Not Found"),
          logged("network", "error", "POST http://127.0.0.1:8545/ net::ERR_CONNECTION_REFUSED"),
        ],
      },
    }),
  );
  assert.equal(clean?.status, "fail");
  assert.deepEqual(clean?.error?.split("\n"), [
    "console error in home.render: Warning: Each child in a list should have a unique key",
    "uncaught page error in home.header-faucet: TypeError: x is undefined at Home",
    "network error in home.header-faucet: GET http://localhost:3000/api/nope 404 Not Found",
    "network error in home.header-faucet: POST http://127.0.0.1:8545/ net::ERR_CONNECTION_REFUSED",
  ]);
});

test("a mainnet RPC the app reads from that fails or throttles is not the app's failure, any other host is", () => {
  const cleanAfter = (line: LogLine) => checkOf("clean.home", serial("home", { render: { appLog: [line] } }))?.status;

  for (const url of [
    "https://mainnet.rpc.buidlguidl.com/",
    "https://eth-mainnet.g.alchemy.com/v2/key",
    "https://ethereum.reth.rs/rpc",
  ]) {
    assert.equal(cleanAfter(logged("network", "warning", `POST ${url} 429 Too Many Requests`)), "pass", url);
    assert.equal(cleanAfter(logged("network", "error", `POST ${url} net::ERR_TIMED_OUT`)), "pass", url);
  }
  // The chain and the app's own server are on this machine, under any of its names.
  for (const url of ["http://127.0.0.1:8545/", "http://localhost:3000/debug", "http://[::1]:3000/"]) {
    assert.equal(cleanAfter(logged("network", "error", `POST ${url} 500 Internal Server Error`)), "fail", url);
  }
  // A script, a font or an API on a host nobody listed, and a host that only looks like a listed one.
  for (const url of [
    "https://fonts.example.com/inter.woff2",
    "https://cdn.example.com/widget.js",
    "https://mainnet.rpc.buidlguidl.com.example.com/",
    "https://alchemy.com/",
  ]) {
    assert.equal(cleanAfter(logged("network", "error", `GET ${url} net::ERR_NAME_NOT_RESOLVED`)), "fail", url);
    assert.equal(cleanAfter(logged("network", "warning", `GET ${url} 404 Not Found`)), "fail", url);
  }
  assert.equal(cleanAfter(logged("network", "error", "GET not-a-url failed")), "fail");
});

test("a journey that fails only its cleanliness check comes with a picture of the page that logged the error", () => {
  const error = logged("console", "error", "Warning: Each child in a list should have a unique key");
  // Every test passed and took its end-of-test picture. The second one logged the error.
  const { checks, screenshots } = readReport(
    report(
      serial("home", {
        render: { shots: [atEnd("render")] },
        "header-faucet": { appLog: [error], shots: [shot("faucet-modal"), atEnd("header-faucet")] },
        "footer-faucet": { appLog: [error], shots: [atEnd("footer-faucet")] },
      }),
      serial("debug", { render: { shots: [atEnd("debug-render")] } }),
    ),
  );
  assert.deepEqual(checks.at(3), {
    id: "clean.home",
    status: "fail",
    durationMs: 0,
    error: `console error in home.header-faucet: ${error.text}\nconsole error in home.footer-faucet: ${error.text}`,
    screenshot: "fail-clean-home.png",
  });
  // Only that one end-of-test picture is kept, and a clean journey keeps none.
  assert.deepEqual(screenshots, [
    { file: "faucet-modal.png", artifact: "attempt-1/screenshots/faucet-modal.png" },
    { file: "fail-clean-home.png", artifact: "attempt-1/screenshots/header-faucet-end.png" },
  ]);
  assert.deepEqual(checks.at(-1), { id: "clean.debug", status: "pass", durationMs: 0 });
});

test("a failed request alone, and a test that failed before its end, still give the cleanliness check a picture", () => {
  const refused = logged("network", "error", "POST http://127.0.0.1:8545/ net::ERR_CONNECTION_REFUSED");
  const network = readReport(report(alone("layout.home-mobile", { appLog: [refused], shots: [atEnd("home-mobile")] })));
  assert.equal(network.checks.at(-1)?.screenshot, "fail-clean-layout.png");

  // e2e's own picture of the failure stands in for the end-of-test picture that was never taken.
  const failed = readReport(
    report(serial("debug", { render: { status: "failed", appLog: [refused], failureShot: true } })),
  );
  assert.equal(failed.checks.at(-1)?.screenshot, "fail-clean-debug.png");
  assert.deepEqual(failed.screenshots, [
    { file: "fail-debug-render.png", artifact: "attempt-1/screenshots/debug.render-failure.png" },
    { file: "fail-clean-debug.png", artifact: "attempt-1/screenshots/debug.render-failure.png" },
  ]);
});

test("what a failed test logged counts, and a message is reported once for each check that logged it", () => {
  const error = logged("console", "error", "hydration failed");
  const clean = checkOf(
    "clean.wallet",
    serial("wallet", { dropdown: { appLog: [error, error] }, "qr-code": { status: "failed", appLog: [error] } }),
  );
  assert.deepEqual(clean?.error?.split("\n"), [
    "console error in wallet.dropdown: hydration failed",
    "console error in wallet.qr-code: hydration failed",
  ]);
});

test("the failed lookup of an address search is excused once, in a test tagged for it, and nowhere else", () => {
  const lookup = logged("console", "error", LOOKUP);
  const tagged = { tags: ["address-search"] };
  const cleanOf = (tests: Record<string, Outcome>) => checkOf("clean.explorer", serial("explorer", tests));

  assert.equal(cleanOf({ "contract-page": { ...tagged, appLog: [lookup] } })?.status, "pass");
  // Each tagged test has an allowance of its own.
  assert.equal(
    cleanOf({ "contract-page": { ...tagged, appLog: [lookup] }, "account-page": { ...tagged, appLog: [lookup] } })
      ?.status,
    "pass",
  );
  // A second lookup error in the same test is a problem.
  assert.equal(
    cleanOf({ "contract-page": { ...tagged, appLog: [lookup, lookup] } })?.error,
    `console error in explorer.contract-page: ${LOOKUP}`,
  );
  // So is one in a test that searches for no address,
  assert.equal(cleanOf({ list: { appLog: [lookup] } })?.status, "fail");
  // any other console error in a tagged test,
  const other = logged("console", "error", "Failed to fetch balance");
  assert.equal(
    cleanOf({ "contract-page": { ...tagged, appLog: [lookup, other] } })?.error,
    "console error in explorer.contract-page: Failed to fetch balance",
  );
  // and the same text when it was not logged to the console but thrown.
  assert.equal(cleanOf({ "contract-page": { ...tagged, appLog: [logged("error", "error", LOOKUP)] } })?.status, "fail");
});

test("a test that logged as many errors and warnings as e2e keeps fails cleanliness, as more may be missing", () => {
  const warnings = (count: number) => Array.from({ length: count }, () => logged("console", "warning", "deprecated"));
  assert.equal(checkOf("clean.debug", alone("debug.render", { appLog: warnings(199) }))?.status, "pass");
  const full = checkOf("clean.debug", alone("debug.render", { appLog: warnings(200) }));
  assert.equal(full?.status, "fail");
  assert.match(full?.error ?? "", /^debug\.render logged 200 errors and warnings/);
});

test("a test outside the journey groups is refused instead of dropped", () => {
  assert.throws(() => readReport(report(alone("settings.render"))), /"settings\.render" is not in a group/);
  assert.throws(() => readReport(report(alone("lifecycle.chain"))), /not in a group/);
});

test("a test whose title is no check id is refused by name, because the report would drop the whole flavor", () => {
  const titled = (...titlePath: string[]) => result(titlePath.join("."), "passed", { titlePath });
  // The report's parser accepts what `readReport` accepts, and refuses what it refuses.
  const written = (checks: unknown) =>
    parseResults({ schema: 1, flavor: "hardhat", durationMs: 1, checks, screenshots: [], metrics: {} });

  for (const title of ["opens the faucet", "Render", "render_twice", "x".repeat(70)]) {
    assert.throws(
      () => readReport(report(titled("home", title))),
      /^Error: The test "home\..*" has a name that is no check id/,
    );
    assert.throws(() => written([{ id: `home.${title}`, status: "pass", durationMs: 1 }]), /not a known check id/);
  }
  assert.doesNotThrow(() => written(readReport(report(titled("home", "header-faucet"))).checks));
});

test("a group inside a journey only says which tests share a page: the check keeps the journey and the title", () => {
  const nested = (...titlePath: string[]) => result(titlePath.join("."), "passed", { titlePath });
  const { checks } = readReport(
    report(
      nested("wallet", "dropdown", "copy-address"),
      nested("wallet", "session", "disconnect"),
      alone("home.burner"),
    ),
  );
  assert.deepEqual(
    checks.map(check => check.id),
    ["home.burner", "clean.home", "wallet.copy-address", "wallet.disconnect", "clean.wallet"],
  );
});

test("a browser session that could not be cleaned up is a fault of the run, though every test passed", () => {
  const cleanup = engineFailure("browser context did not close", "cleanup");
  const failedCleanup = { cleanup: "failed", secondaryErrors: [cleanup] } as const;

  const afterGroup = readReport(report(serial("home", { render: {}, "header-faucet": {} }, failedCleanup)));
  assert.deepEqual(
    afterGroup.checks.map(check => check.status),
    ["pass", "pass", "pass"],
  );
  assert.deepEqual(afterGroup.faults, [
    "Cleaning up after home failed with ENGINE_FAILURE: browser context did not close",
  ]);

  const afterTest = readReport(report(alone("layout.home-desktop", {}, failedCleanup)));
  assert.deepEqual(afterTest.faults, [
    "Cleaning up after layout.home-desktop failed with ENGINE_FAILURE: browser context did not close",
  ]);

  // What e2e does not count: a cleanup that was completed, and an error from another phase.
  const hook = engineFailure("the overlay check threw", "afterEach");
  assert.deepEqual(readReport(report(alone("layout.home-desktop", {}, { secondaryErrors: [cleanup] }))).faults, []);
  assert.deepEqual(
    readReport(report(alone("layout.home-desktop", {}, { cleanup: "failed", secondaryErrors: [hook] }))).faults,
    [],
  );
});

test("a serial group that failed though none of its tests did is a fault of the run", () => {
  const skipped = {
    status: "skipped",
    skip: { cause: "serial-predecessor-failed", reason: "the group failed" },
  } as const;
  const between = engineFailure("the page crashed between two tests", "afterEach");
  const { checks, faults } = readReport(
    report(serial("debug", { render: {}, "write-1": skipped }, { status: "failed", error: between })),
  );
  assert.deepEqual(
    checks.map(check => check.status),
    ["pass", "skip", "pass"],
  );
  assert.deepEqual(faults, [
    "The group debug failed though none of its tests did: ENGINE_FAILURE: the page crashed between two tests",
  ]);

  // A group that failed because one of its tests did has that test's check to show for it.
  const member = serial("debug", { render: { status: "failed" } }, { status: "failed" });
  assert.deepEqual(readReport(report(member)).faults, []);
  // A run without such trouble has no faults, and an error of the run itself is one.
  assert.deepEqual(readReport(report(serial("debug", { render: {} }))).faults, []);
  const { run } = report(serial("debug", { render: {} }));
  const died = { ...engineFailure("the dev server exited", undefined), code: "APP_UNREACHABLE" };
  const broken = { schemaVersion: "report-1", run: { ...run, errors: [died] } } as Report;
  assert.deepEqual(readReport(broken).faults, ["APP_UNREACHABLE: the dev server exited"]);
});

test("what a report becomes is accepted by the report's parser, however long an error is", () => {
  const error = { ...assertionFailed, message: "x".repeat(5000) };
  const { checks, screenshots } = readReport(
    report(
      serial("home", {
        render: { shots: [shot("home-after-faucet")] },
        "header-faucet": {
          status: "failed",
          error,
          failureShot: true,
          appLog: [logged("console", "error", "y".repeat(300))],
        },
      }),
      // One known failure with a long description, and one fixme that is refused with a long reason.
      alone("layout.debug-desktop", {
        ...fixme([{ ...shift(0.1463), message: "z".repeat(5000) }]),
        shots: [shot("known-layout-debug-desktop")],
      }),
      alone("layout.debug-mobile", fixme("z".repeat(5000))),
    ),
    KNOWN,
  );
  assert.deepEqual(
    checks.map(check => check.status),
    ["pass", "fail", "fail", "known", "fail", "pass"],
  );
  const written = {
    schema: 1,
    flavor: "hardhat",
    durationMs: 61_000,
    checks,
    screenshots: screenshots.map(({ file }) => file),
    metrics: { "cls.debug-desktop": 0.1463 },
  };
  assert.deepEqual(parseResults(JSON.parse(JSON.stringify(written))), written);
});
