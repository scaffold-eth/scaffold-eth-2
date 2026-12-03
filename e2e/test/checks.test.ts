import assert from "node:assert/strict";
import { test } from "node:test";
import { KNOWN_FAILURES, knownFailure } from "../known-failures.ts";
import { type Problem, ProblemsError, Recorder } from "../lib/checks.ts";
import { groupOf, parseResults } from "../lib/results.ts";
import { formatEth4, shorten, shortStringSlot } from "../lib/rpc.ts";

const quiet = async <T>(run: () => Promise<T>): Promise<T> => {
  const log = console.log;
  console.log = () => undefined;
  try {
    return await run();
  } finally {
    console.log = log;
  }
};

const KNOWN = [{ check: "layout.debug-mobile", ceilings: { pageWidth: 405, cls: 0.55 }, reason: "" }];

const overflow = (width: number): Problem => ({
  message: `the page is ${width}px wide in a 390px viewport (horizontal overflow)`,
  measure: { name: "pageWidth", value: width },
});
const shift = (cls: number): Problem => ({
  message: `Cumulative Layout Shift is ${cls.toFixed(4)}, above the limit of 0.1`,
  measure: { name: "cls", value: cls },
});
const hidden: Problem = { message: "the faucet button is not visible" };

const record = (id: string, error?: string | Problem[], known = KNOWN) =>
  quiet(async () => {
    const recorder = new Recorder("hardhat", known);
    const thrown = typeof error === "string" ? new Error(error) : new ProblemsError(error ?? []);
    const passed = await recorder.check(id, () => (error ? Promise.reject(thrown) : Promise.resolve()));
    return { passed, check: recorder.checks[0], recorder };
  });

const statusOf = async (id: string, problems: Problem[]) => (await record(id, problems)).check.status;

test("a check that returns passes, one that throws fails with its message", async () => {
  assert.equal((await record("home.render")).check.status, "pass");
  const { passed, check } = await record("home.render", "Expected the page to show Welcome");
  assert.equal(passed, false);
  assert.deepEqual(
    { status: check.status, error: check.error },
    { status: "fail", error: "Expected the page to show Welcome" },
  );
});

test("a failure is known only when every one of its problems is a measurement within its ceiling", async () => {
  assert.equal(await statusOf("layout.debug-mobile", [overflow(400)]), "known");
  assert.equal(await statusOf("layout.debug-mobile", [overflow(400), shift(0.5016)]), "known");
  // A new problem next to the known one fails the check.
  assert.equal(await statusOf("layout.debug-mobile", [overflow(400), hidden]), "fail");
  // The same problem on another check is not excused.
  assert.equal(await statusOf("layout.home-mobile", [overflow(400)]), "fail");
  // An error that is not a measurement is never excused, whatever its text says.
  const { check } = await record("layout.debug-mobile", overflow(400).message);
  assert.equal(check.status, "fail");
});

test("a known measurement that improves stays excused, one that gets worse fails", async () => {
  // Overflow shrinking from 400px to 395px is still the known bug, not a new failure.
  assert.equal(await statusOf("layout.debug-mobile", [overflow(395)]), "known");
  assert.equal(await statusOf("layout.debug-mobile", [shift(0.12)]), "known");
  assert.equal(await statusOf("layout.debug-mobile", [overflow(405)]), "known");
  assert.equal(await statusOf("layout.debug-mobile", [overflow(406)]), "fail");
  assert.equal(await statusOf("layout.debug-mobile", [overflow(400), shift(0.56)]), "fail");
});

test("a known failure does not fail the run, and reports all its problems", async () => {
  const { passed, check, recorder } = await record("layout.debug-mobile", [overflow(400), shift(0.5016)]);
  assert.equal(passed, true);
  assert.deepEqual(recorder.failed, []);
  assert.equal(check.error, `${overflow(400).message}\n${shift(0.5016).message}`);
});

test("a failed check gets a screenshot of the page, except lifecycle steps", async () => {
  const shots: string[] = [];
  await quiet(async () => {
    const recorder = new Recorder("hardhat", []);
    recorder.failureScreenshot = file => Promise.resolve(void shots.push(file));
    await recorder.check("home.footer-faucet", () => Promise.reject(new Error("no")));
    await recorder.check("lifecycle.deploy", () => Promise.reject(new Error("no")));
    assert.equal(recorder.checks[0].screenshot, "fail-home-footer-faucet.png");
    assert.equal(recorder.checks[1].screenshot, undefined);
    assert.deepEqual(recorder.screenshots, ["fail-home-footer-faucet.png"]);
  });
  assert.deepEqual(shots, ["fail-home-footer-faucet.png"]);
});

test("a known failure keeps a screenshot of the page too", async () => {
  const shots: string[] = [];
  await quiet(async () => {
    const recorder = new Recorder("hardhat", KNOWN);
    recorder.failureScreenshot = file => Promise.resolve(void shots.push(file));
    await recorder.check("layout.debug-mobile", () => Promise.reject(new ProblemsError([overflow(400)])));
    assert.deepEqual(
      { status: recorder.checks[0].status, screenshot: recorder.checks[0].screenshot },
      { status: "known", screenshot: "known-layout-debug-mobile.png" },
    );
    assert.deepEqual(recorder.screenshots, ["known-layout-debug-mobile.png"]);
  });
  assert.deepEqual(shots, ["known-layout-debug-mobile.png"]);
});

test("the hook that runs after every check sees passed and failed checks, and cannot fail one", async () => {
  const seen: string[] = [];
  await quiet(async () => {
    const recorder = new Recorder("hardhat", []);
    recorder.afterCheck = id => {
      seen.push(id);
      return Promise.reject(new Error("the hook broke"));
    };
    assert.equal(await recorder.check("home.render", () => Promise.resolve()), true);
    assert.equal(await recorder.check("home.footer-faucet", () => Promise.reject(new Error("no"))), false);
    assert.equal(await recorder.check("lifecycle.next-build", () => Promise.resolve()), true);
  });
  assert.deepEqual(seen, ["home.render", "home.footer-faucet"]);
});

test("what the recorder writes is accepted by the report's parser", async () => {
  const { recorder } = await record("home.render", "x".repeat(5000));
  recorder.skip("debug.journey", "the app did not start");
  recorder.addScreenshot("home-after-faucet.png");
  recorder.metrics["cls.home-desktop"] = 0.0437;
  const written = JSON.parse(JSON.stringify(recorder.results())) as unknown;
  assert.deepEqual(parseResults(written), written);
});

test("the recorder refuses ids and file names the report would reject", async () => {
  await assert.rejects(record("unknown.check"), /known group/);
  assert.throws(() => new Recorder("hardhat").addScreenshot("../escape.png"), /not a valid screenshot/);
});

test("every known failure names a real layout check and explains what was measured on main", () => {
  for (const entry of KNOWN_FAILURES) {
    assert.equal(groupOf(entry.check), "layout", entry.check);
    assert.ok(entry.reason.length > 20, entry.check);
    assert.ok(Object.keys(entry.ceilings).length > 0, entry.check);
  }
  // What main measured on macOS and Ubuntu 26.04 when the entries were written.
  assert.ok(knownFailure("layout.debug-desktop", [shift(0.1466)]));
  assert.ok(knownFailure("layout.debug-mobile", [overflow(406), shift(0.5016)]));
  assert.ok(knownFailure("layout.explorer-mobile", [shift(0.1044)]));
  // The agreed ceilings: 0.17 on desktop, 0.55 and 415px on debug mobile, 0.13 on explorer mobile.
  assert.ok(knownFailure("layout.debug-desktop", [shift(0.17)]));
  assert.equal(knownFailure("layout.debug-desktop", [shift(0.171)]), undefined);
  assert.ok(knownFailure("layout.debug-mobile", [shift(0.55), overflow(415)]));
  assert.equal(knownFailure("layout.debug-mobile", [shift(0.551)]), undefined);
  assert.equal(knownFailure("layout.debug-mobile", [overflow(416)]), undefined);
  assert.ok(knownFailure("layout.explorer-mobile", [shift(0.13)]));
  assert.equal(knownFailure("layout.explorer-mobile", [shift(0.131)]), undefined);
  // Desktop has no excuse for overflow at all, and nothing excuses a check without problems.
  assert.equal(knownFailure("layout.debug-desktop", [overflow(1290)]), undefined);
  assert.equal(knownFailure("layout.debug-desktop", []), undefined);
});

test("balances are formatted the way the app shows them", () => {
  assert.equal(formatEth4(0n), "0.0000");
  assert.equal(formatEth4(1_500_000_000_000_000_000n), "1.5000");
  assert.equal(formatEth4(1_499_812_345_678_901_234n), "1.4998");
  assert.equal(formatEth4(999_950_000_000_000_000n), "1.0000");
  assert.equal(formatEth4(9_998_999_400_000_000_000_000n), "9998.9994");
});

test("addresses and hashes are shortened the way the app shows them", () => {
  assert.equal(shorten("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"), "0xf39F...2266");
});

test("a short string's storage slot holds its bytes and twice its length", () => {
  // "Building Unstoppable Apps!!!" is 28 bytes, so the last byte is 56 = 0x38.
  assert.equal(
    shortStringSlot("Building Unstoppable Apps!!!"),
    "0x4275696c64696e6720556e73746f707061626c65204170707321212100000038",
  );
  assert.equal(shortStringSlot(""), `0x${"0".repeat(64)}`);
  assert.throws(() => shortStringSlot("x".repeat(32)), /31 bytes/);
});
