// End-to-end verification of a generated Scaffold-ETH 2 app. See README.md in this directory.
//
//   yarn verify:e2e --flavor hardhat
//   yarn verify:e2e --flavor foundry --app-dir ../my-existing-app

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { killManagedProcessGroups } from "@e2e-dev/core/lib/run/managed-process";
import { run } from "e2e/runner";
import { buildApp, buildCli, CHAIN_PORT, deploy, deployedAddress, REPO_ROOT, scaffold, startChain } from "./lib/app.ts";
import { readReport } from "./lib/checks.ts";
import { prepareOutputDir } from "./lib/output.ts";
import {
  cancelAllProcesses,
  claimedPorts,
  claimPort,
  isPortOpen,
  killAllProcessesNow,
  stopAllProcesses,
  waitUntilReady,
} from "./lib/processes.ts";
import {
  type CheckResult,
  type CheckStatus,
  type Flavor,
  FLAVORS,
  groupOf,
  isFlavor,
  MAX_ERROR_LENGTH,
  parseResults,
  type Results,
} from "./lib/results.ts";
import { Rpc } from "./lib/rpc.ts";
import { renderComment } from "./report/comment.ts";

const USAGE = `Usage: yarn verify:e2e --flavor <${FLAVORS.join("|")}> [options]

  --flavor <name>    Solidity framework of the app to verify (required)
  --app-dir <path>   Verify this already generated app instead of generating one
  --out <dir>        Where results go (default: e2e-out). Each flavor writes to <dir>/<flavor>/,
                     which is emptied first. A directory this tool did not create is never emptied.
                     e2e's own record of the run goes to e2e/.e2e/<flavor>/.
  --port <number>    Port for the app's dev server (default: 3000)
  --skip-build       Do not run the production build (yarn next:build)
  --keep-app         Keep the generated app after the run instead of deleting it
`;

const options = (() => {
  const { values } = parseArgs({
    options: {
      flavor: { type: "string" },
      "app-dir": { type: "string" },
      out: { type: "string", default: "e2e-out" },
      port: { type: "string", default: "3000" },
      "skip-build": { type: "boolean", default: false },
      "keep-app": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    process.exit(0);
  }
  const port = Number(values.port);
  if (!isFlavor(values.flavor) || !Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(USAGE);
    process.exit(2);
  }
  return {
    flavor: values.flavor,
    appDir: values["app-dir"] === undefined ? undefined : path.resolve(values["app-dir"]),
    outRoot: path.resolve(values.out),
    port,
    skipBuild: values["skip-build"],
    keepApp: values["keep-app"],
  };
})();

const { flavor, port } = options;
const outDir = path.join(options.outRoot, flavor);
const logDir = path.join(outDir, "logs");
/**
 * Where e2e keeps its own record of the run: its report, a trace of every failed test, the dev
 * server's log. Each flavor has its own, so a run never touches what a run of the other flavor
 * wrote or is still writing. See `output` in e2e.config.ts.
 */
const e2eDir = path.join(import.meta.dirname, ".e2e", flavor);
/** Where the layout journey notes what it measured, one JSON object per line. */
const metricsFile = path.join(logDir, "metrics.jsonl");
try {
  prepareOutputDir({ outDir, e2eDir, appDir: options.appDir, repoRoot: REPO_ROOT });
} catch (error) {
  console.error((error as Error).message);
  process.exit(2);
}
mkdirSync(logDir, { recursive: true });

const startedAt = Date.now();
const checks: CheckResult[] = [];
const screenshots: string[] = [];
const rpc = new Rpc(`http://127.0.0.1:${CHAIN_PORT}`);

const record = (check: CheckResult) => {
  checks.push(check);
  const mark = { pass: "ok  ", fail: "FAIL", skip: "skip", known: "know" }[check.status];
  const seconds = (check.durationMs / 1000).toFixed(1).padStart(6);
  console.log(`  ${mark} ${seconds}s  ${check.id}${check.error ? `\n         ${check.error.split("\n")[0]}` : ""}`);
};

/** Runs one step of the app's lifecycle and records it as the check `lifecycle.<name>`. Returns whether it passed. */
const step = async (name: string, run: () => Promise<unknown>): Promise<boolean> => {
  const began = Date.now();
  const error = await run().then(
    () => undefined,
    (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, MAX_ERROR_LENGTH),
  );
  const check = { id: `lifecycle.${name}`, durationMs: Date.now() - began };
  record(error === undefined ? { ...check, status: "pass" } : { ...check, status: "fail", error });
  return error === undefined;
};

/** The temporary directory the app was generated in, when this run generated one. */
let generatedIn: string | undefined;

const removeGeneratedApp = () => {
  if (generatedIn === undefined || options.keepApp) return;
  // What was just stopped can still be writing for a moment.
  rmSync(generatedIn, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  generatedIn = undefined;
};

/**
 * Aborted by Ctrl+C. Everything this run started is then stopped, the steps that were waiting on
 * it fail, and the run ends without a result: what it was doing was stopped, not found broken.
 */
const interrupt = new AbortController();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    // A second signal does not wait for the orderly stop the first one began. See `abandon`.
    if (interrupt.signal.aborted) process.exit(130);
    console.error(`\n${signal} received, stopping everything this run started.`);
    interrupt.abort();
    void cancelAllProcesses();
  });
}

/**
 * The last resort, for an exit that cannot wait: kills what is still running, both what this run
 * started itself and the dev server e2e started for it, and deletes the generated app. After an
 * orderly stop nothing is left for it to do.
 */
const abandon = () => {
  killAllProcessesNow();
  killManagedProcessGroups();
  removeGeneratedApp();
};
process.on("exit", abandon);

/**
 * Runs the journeys with e2e, which first starts the app's dev server, and stops it afterwards.
 * Every test of the run becomes a check. See e2e.config.ts and journeys.e2e.ts.
 */
const runJourneys = async (appDir: string) => {
  Object.assign(process.env, {
    SE2_FLAVOR: flavor,
    SE2_APP_DIR: appDir,
    SE2_PORT: String(port),
    SE2_METRICS_FILE: metricsFile,
    E2E_TELEMETRY_DISABLED: "1",
  });
  let journeys: ReturnType<typeof run> | undefined;
  const started = await step("start", async () => {
    await claimPort(port, "Stop what is running there, or pass another --port.");
    // Both ports were free, so no other run of this flavor is writing here. Only now is the
    // record of the previous run removed.
    rmSync(e2eDir, { recursive: true, force: true });
    const ready = Promise.withResolvers<"ready">();
    const ids = new Map<string, string>();
    let journey: string | undefined;
    journeys = run({
      cwd: import.meta.dirname,
      interruptSignal: interrupt.signal,
      onEvent(event) {
        if (event.type === "setup" && event.step.kind === "app" && event.state === "finished") ready.resolve("ready");
        if (event.type === "collected") for (const test of event.tests) ids.set(test.testId, test.titlePath.join("."));
        // The checks are listed once the run is over. Until then, the journey that is running is named.
        if (event.type === "test-started" && groupOf(ids.get(event.testId) ?? "") !== journey) {
          journey = groupOf(ids.get(event.testId) ?? "");
          console.log(`  ...          ${journey} journey`);
        }
      },
    });
    // e2e ends the run without starting a test when the dev server does not come up.
    if ((await Promise.race([ready.promise, journeys])) !== "ready") {
      throw new Error(readReport((await journeys).report).faults.join("\n") || "e2e did not start the app");
    }
  });
  if (!journeys) return;
  const { report, exitCode, status } = await journeys;
  if (interrupt.signal.aborted || !started) return;

  const { checks: found, screenshots: pictures, faults } = readReport(report);
  // e2e's exit code is its verdict on the run, and it counts more than the tests: a dev server
  // that died, say, or a browser that could not be cleaned up. A run never passes when e2e says
  // it failed, also when nothing it reported says why.
  if (exitCode !== 0 && faults.length === 0 && !found.some(check => check.status === "fail")) {
    faults.push(`e2e ended the run as ${status}, with exit code ${exitCode}, though no test failed`);
  }
  if (faults.length > 0) await step("e2e", () => Promise.reject(new Error(faults.join("\n"))));
  found.forEach(record);
  for (const { file, artifact } of pictures) {
    copyFileSync(path.join(e2eDir, "results", artifact), path.join(outDir, file));
    screenshots.push(file);
  }
};

/** The app's lifecycle, then the journeys. Each step runs only when the steps it needs have passed. */
const verify = async () => {
  console.log("lifecycle");
  let appDir = options.appDir;
  if (appDir === undefined && (await step("cli-build", () => buildCli(logDir)))) {
    await step("scaffold", async () => {
      generatedIn = mkdtempSync(path.join(os.tmpdir(), "se2-e2e-"));
      appDir = await scaffold(flavor, generatedIn, logDir);
    });
  }
  if (appDir === undefined) return;
  console.log(`  app: ${appDir}`);
  const app = appDir;

  const deployed =
    (await step("chain", () => startChain(app, rpc, logDir))) &&
    (await step("deploy", async () => {
      await deploy(app, logDir);
      const contract = deployedAddress(app, "YourContract");
      if (!(await rpc.hasCode(contract))) {
        throw new Error(`yarn deploy reported YourContract at ${contract}, which has no code`);
      }
    }));
  if (!deployed) return;

  // The production build writes to its own directory, so it runs while the journeys use the dev server.
  const building = options.skipBuild ? undefined : step("next-build", () => buildApp(app, logDir));
  try {
    await runJourneys(app);
  } finally {
    await building;
  }
};

/** Every flavor's results under the output directory, so the preview shows both when both were run. */
const allResults = (): Partial<Record<Flavor, Results>> =>
  Object.fromEntries(
    FLAVORS.flatMap(name => {
      try {
        const file = path.join(options.outRoot, name, "results.json");
        return [[name, parseResults(JSON.parse(readFileSync(file, "utf8")))]];
      } catch {
        return [];
      }
    }),
  );

try {
  await verify();
} catch (error) {
  // Steps catch their own failures, so this is a fault of the run itself. It still has to end in a
  // results.json that says so.
  await step("unexpected-error", () => Promise.reject(error instanceof Error ? error : new Error(String(error))));
} finally {
  await stopAllProcesses();
}

// Stopped by Ctrl+C: `abandon` deletes the generated app on the way out.
if (interrupt.signal.aborted) process.exit(130);

// Every port this run claimed has to be free again, also when nothing ever came up there.
await step("teardown", async () => {
  for (const usedPort of claimedPorts()) {
    await waitUntilReady(`port ${usedPort} was released`, async () => !(await isPortOpen(usedPort)), {
      timeoutMs: 10_000,
    });
  }
});

removeGeneratedApp();

const metrics: Record<string, number> = {};
for (const line of existsSync(metricsFile) ? readFileSync(metricsFile, "utf8").trim().split("\n") : []) {
  const { name, value } = JSON.parse(line) as { name: string; value: number };
  metrics[name] = value;
}

// The report reads results.json with `parseResults`, and leaves out a flavor whose file it refuses.
// What it would refuse must fail the run here instead, so nothing is written that has not parsed.
const results: Results = parseResults({
  schema: 1,
  flavor,
  durationMs: Date.now() - startedAt,
  checks,
  screenshots,
  metrics,
});
writeFileSync(path.join(outDir, "results.json"), `${JSON.stringify(results, null, 2)}\n`);

const commentFile = path.join(options.outRoot, "comment.md");
writeFileSync(
  commentFile,
  renderComment({
    results: allResults(),
    screenshotUrl: (name, file) => `${name}/${file}`,
    baseline: {},
    sha: "local",
  }),
);

const count = (status: CheckStatus) => checks.filter(check => check.status === status).length;
const failed = checks.filter(check => check.status === "fail");
console.log(
  `\n${failed.length === 0 ? "PASS" : "FAIL"}  ${flavor}: ${count("pass")} passed, ${failed.length} failed, ` +
    `${count("known")} known, ${count("skip")} skipped in ${Math.round(results.durationMs / 1000)}s, ` +
    `${screenshots.length} screenshots`,
);
for (const check of failed) console.log(`  ${check.id}: ${(check.error ?? "").replaceAll("\n", "\n    ")}`);
console.log(
  `\n  results   ${path.join(outDir, "results.json")}\n  preview   ${commentFile}\n  logs      ${logDir}` +
    `\n  traces    ${path.join(e2eDir, "results")}`,
);
process.exit(failed.length === 0 ? 0 : 1);
