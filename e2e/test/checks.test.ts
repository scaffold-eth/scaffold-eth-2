import assert from "node:assert/strict";
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { KNOWN_FAILURES, knownFailure } from "../known-failures.ts";
import { OUTPUT_MARKER, prepareOutputDir } from "../lib/app.ts";
import { type Problem, ProblemsError, Recorder, type Screenshot } from "../lib/checks.ts";
import { groupOf, parseResults } from "../lib/results.ts";
import { formatEth4, shorten, shortStringSlot } from "../lib/rpc.ts";
import { tempDir } from "./fixtures.ts";

const quiet = async <T>(run: () => Promise<T>): Promise<T> => {
  const log = console.log;
  console.log = () => undefined;
  try {
    return await run();
  } finally {
    console.log = log;
  }
};

const KNOWN = [{ check: "layout.debug-mobile", ceilings: { pageWidth: 405, cls: 0.55 }, measured: "", reason: "" }];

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
  assert.equal(await statusOf("layout.debug-mobile", [overflow(400), hidden]), "fail");
  assert.equal(await statusOf("layout.home-mobile", [overflow(400)]), "fail");
  const { check } = await record("layout.debug-mobile", overflow(400).message);
  assert.equal(check.status, "fail");
});

test("a known measurement that improves stays excused, one that gets worse fails", async () => {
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

test("a failed or known check gets a screenshot when it is given a way to take one", async () => {
  const shots: string[] = [];
  const screenshot: Screenshot = file => Promise.resolve(void shots.push(file));
  const recorder = new Recorder("hardhat", KNOWN);
  await quiet(async () => {
    await recorder.check("home.footer-faucet", () => Promise.reject(new Error("no")), screenshot);
    await recorder.check("layout.debug-mobile", () => Promise.reject(new ProblemsError([overflow(400)])), screenshot);
    await recorder.check("lifecycle.deploy", () => Promise.reject(new Error("no")));
    await recorder.check("home.render", () => Promise.resolve(), screenshot);
  });
  assert.deepEqual(
    recorder.checks.map(check => [check.status, check.screenshot]),
    [
      ["fail", "fail-home-footer-faucet.png"],
      ["known", "known-layout-debug-mobile.png"],
      ["fail", undefined],
      ["pass", undefined],
    ],
  );
  assert.deepEqual(shots, ["fail-home-footer-faucet.png", "known-layout-debug-mobile.png"]);
  assert.deepEqual(recorder.screenshots, shots);
});

test("a screenshot that cannot be taken does not hide the failure", async () => {
  const recorder = new Recorder("hardhat", []);
  const broken: Screenshot = () => Promise.reject(new Error("browser gone"));
  await quiet(() => recorder.check("home.render", () => Promise.reject(new Error("no")), broken));
  assert.deepEqual(
    [recorder.checks[0].status, recorder.checks[0].screenshot, recorder.screenshots],
    ["fail", undefined, []],
  );
});

test("what the recorder writes is accepted by the report's parser", async () => {
  const { recorder } = await record("home.render", "x".repeat(5000));
  recorder.skip("debug.journey", "the app did not start");
  recorder.addScreenshot("home-after-faucet.png");
  recorder.metrics["cls.home-desktop"] = 0.0437;
  const written = JSON.parse(JSON.stringify(recorder.results())) as unknown;
  assert.deepEqual(parseResults(written), written);
});

test("the recorder hands over every check and screenshot as soon as it is recorded", async () => {
  const seen: string[][] = [];
  const recorder: Recorder = new Recorder("hardhat", [], () => {
    const { checks, screenshots } = recorder.results();
    seen.push([...checks.map(check => check.id), ...screenshots]);
  });
  await quiet(async () => {
    await recorder.check("home.render", () => Promise.resolve());
    recorder.addScreenshot("home.png");
    recorder.skip("debug.journey", "the app did not start");
  });
  assert.deepEqual(seen, [["home.render"], ["home.render", "home.png"], ["home.render", "debug.journey", "home.png"]]);
});

test("an update callback error does not record a passing check a second time as failed", async () => {
  const recorder = new Recorder("hardhat", [], () => {
    throw new Error("disk full");
  });
  await quiet(() =>
    assert.rejects(
      recorder.check("home.render", () => Promise.resolve()),
      /disk full/,
    ),
  );
  assert.deepEqual(
    recorder.checks.map(check => [check.id, check.status]),
    [["home.render", "pass"]],
  );
});

test("the recorder refuses ids and file names the report would reject", async () => {
  await assert.rejects(record("unknown.check"), /known group/);
  assert.throws(() => new Recorder("hardhat").addScreenshot("../escape.png"), /not a valid screenshot/);
});

test("every known failure names a real layout check and explains what was measured on main", () => {
  for (const entry of KNOWN_FAILURES) {
    assert.equal(groupOf(entry.check), "layout", entry.check);
    assert.ok(entry.reason.length > 20, entry.check);
    assert.ok(entry.measured.length > 0, entry.check);
    assert.ok(Object.keys(entry.ceilings).length > 0, entry.check);
  }
  assert.equal(knownFailure("layout.debug-desktop", []), undefined);
});

test("prepareOutputDir creates a missing folder, empties a marked one, and refuses anything else", () => {
  const root = tempDir();
  const out = path.join(root, "hardhat");
  const logDir = prepareOutputDir(out);
  assert.equal(logDir, path.join(out, "logs"));
  assert.ok(existsSync(path.join(out, OUTPUT_MARKER)));

  writeFileSync(path.join(out, "stale.png"), "old");
  prepareOutputDir(out);
  assert.ok(!existsSync(path.join(out, "stale.png")));
  assert.ok(existsSync(path.join(out, OUTPUT_MARKER)));

  const foreign = path.join(root, "foreign");
  mkdirSync(foreign);
  writeFileSync(path.join(foreign, "keep.txt"), "important");
  assert.throws(() => prepareOutputDir(foreign), /not empty/);
  assert.ok(existsSync(path.join(foreign, "keep.txt")));

  const link = path.join(root, "linked");
  symlinkSync(out, link);
  assert.throws(() => prepareOutputDir(link), /not a directory/);
  assert.ok(existsSync(path.join(out, OUTPUT_MARKER)));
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
  assert.equal(
    shortStringSlot("Building Unstoppable Apps!!!"),
    "0x4275696c64696e6720556e73746f707061626c65204170707321212100000038",
  );
  assert.equal(shortStringSlot(""), `0x${"0".repeat(64)}`);
  assert.throws(() => shortStringSlot("x".repeat(32)), /31 bytes/);
});
