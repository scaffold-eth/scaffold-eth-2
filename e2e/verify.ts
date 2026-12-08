import { mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { debug } from "./journeys/debug.ts";
import { explorer } from "./journeys/explorer.ts";
import { home } from "./journeys/home.ts";
import { layout } from "./journeys/layout.ts";
import { mobile } from "./journeys/mobile.ts";
import { Session } from "./journeys/session.ts";
import { theme } from "./journeys/theme.ts";
import { wallet } from "./journeys/wallet.ts";
import {
  buildApp,
  buildCli,
  CHAIN_PORT,
  deploy,
  deployedAddress,
  prepareOutputDir,
  scaffold,
  startApp,
  startChain,
} from "./lib/app.ts";
import { Browser, DESKTOP } from "./lib/browser.ts";
import { expect, Recorder } from "./lib/checks.ts";
import {
  attemptedPorts,
  cancelAllProcesses,
  isPortOpen,
  killAllProcessesNow,
  stopAllProcesses,
  waitUntilReady,
} from "./lib/processes.ts";
import { type CheckStatus, type Flavor, FLAVORS, isFlavor, parseResults, type Results } from "./lib/results.ts";
import { Rpc } from "./lib/rpc.ts";
import { renderComment } from "./report/comment.ts";

const USAGE = `Usage: yarn verify:e2e --flavor <${FLAVORS.join("|")}> [options]

  --flavor <name>    Solidity framework of the app to verify (required)
  --app-dir <path>   Verify this already generated app instead of generating one
  --out <dir>        Where results go (default: e2e-out). Each flavor writes to <dir>/<flavor>/,
                     which is emptied first. A directory this tool did not create is never emptied.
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
let logDir: string;
try {
  logDir = prepareOutputDir(outDir);
} catch (error) {
  console.error((error as Error).message);
  process.exit(2);
}

const writeResults = () => {
  const results = parseResults(JSON.parse(JSON.stringify(recorder.results())));
  const target = path.join(outDir, "results.json");
  const temp = `${target}.tmp`;
  writeFileSync(temp, `${JSON.stringify(results, null, 2)}\n`);
  renameSync(temp, target);
  return results;
};
const checkpointResults = () => {
  try {
    writeResults();
  } catch (error) {
    console.error(`Warning: could not checkpoint results.json: ${(error as Error).message}`);
  }
};
// Written after every check, so a job that crashes or times out still leaves what it verified.
const recorder: Recorder = new Recorder(flavor, undefined, checkpointResults);
const rpc = new Rpc(`http://127.0.0.1:${CHAIN_PORT}`);
const browser = new Browser(path.join(logDir, "browser.log"));

let generatedIn: string | undefined;
let removingApp: Promise<void> | undefined;

const removeGeneratedApp = () => {
  if (generatedIn === undefined || options.keepApp) return Promise.resolve();
  if (!removingApp) {
    console.log("Removing generated app...");
    removingApp = rm(generatedIn, { recursive: true, force: true });
  }
  return removingApp;
};

let interruptedExit: Promise<unknown> | undefined;

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (interruptedExit) {
      console.error(`\nSecond ${signal} received, exiting now.`);
      killAllProcessesNow();
      process.exit(130);
    }
    console.error(`\n${signal} received, stopping everything this run started.`);
    interruptedExit = Promise.all([browser.close(), cancelAllProcesses()])
      .then(removeGeneratedApp)
      .finally(() => process.exit(130));
  });
}
process.on("exit", killAllProcessesNow);

const JOURNEYS = [
  ["home", home],
  ["debug", debug],
  ["explorer", explorer],
  ["wallet", wallet],
  ["theme", theme],
  ["mobile", mobile],
  ["layout", layout],
] as const;

const runJourneys = async (appDir: string) => {
  const session = new Session({
    flavor,
    appUrl: `http://localhost:${port}`,
    outDir,
    browser,
    rpc,
    recorder,
    contract: deployedAddress(appDir, "YourContract"),
  });
  const browserUp = await recorder.check("lifecycle.browser", async () => {
    await browser.open("about:blank");
    await browser.setViewport(DESKTOP);
    await browser.setColorScheme("light");
  });
  if (!browserUp) return skipJourneys("the browser did not start");
  for (const [name, run] of JOURNEYS) await session.journey(name, () => run(session));
};

const skipJourneys = (reason: string) => {
  for (const [name] of JOURNEYS) recorder.skip(`${name}.journey`, reason);
};

const verify = async () => {
  console.log("lifecycle");
  let appDir = options.appDir;
  if (appDir === undefined) {
    const built = await recorder.check("lifecycle.cli-build", () => buildCli(logDir));
    if (built) {
      await recorder.check("lifecycle.scaffold", async () => {
        generatedIn = mkdtempSync(path.join(os.tmpdir(), "se2-e2e-"));
        appDir = await scaffold(flavor, generatedIn, logDir);
      });
    }
  }
  if (appDir === undefined) return skipJourneys("no app was generated");
  console.log(`  app: ${appDir}`);
  const app = appDir;

  const chainUp = await recorder.check("lifecycle.chain", async () => {
    await startChain(app, rpc, logDir);
  });
  const deployed =
    chainUp &&
    (await recorder.check("lifecycle.deploy", async () => {
      await deploy(app, logDir);
      const contract = deployedAddress(app, "YourContract");
      expect(await rpc.hasCode(contract), `yarn deploy reported YourContract at ${contract}, which has no code`);
    }));
  if (!deployed) return skipJourneys("the contract was not deployed");

  // Next.js dev writes to .next/dev, so the production build can run alongside it.
  const building = options.skipBuild ? undefined : recorder.check("lifecycle.next-build", () => buildApp(app, logDir));

  const started = await recorder.check("lifecycle.start", async () => {
    await startApp(app, port, logDir);
  });
  if (started) await runJourneys(app);
  else skipJourneys("the app did not start");
  await building;
};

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
  await recorder.fail("lifecycle.unexpected-error", error);
} finally {
  await browser.close();
  await stopAllProcesses();
}

if (interruptedExit) await interruptedExit;

await recorder.check("lifecycle.teardown", async () => {
  for (const usedPort of attemptedPorts()) {
    await waitUntilReady(`port ${usedPort} was released`, async () => !(await isPortOpen(usedPort)), {
      timeoutMs: 10_000,
    });
  }
});

await removeGeneratedApp();

const results = writeResults();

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

const count = (status: CheckStatus) => results.checks.filter(check => check.status === status).length;
const failed = recorder.failed;
const pngs = readdirSync(outDir).filter(file => file.endsWith(".png")).length;
console.log(
  `\n${failed.length === 0 ? "PASS" : "FAIL"}  ${flavor}: ${count("pass")} passed, ${failed.length} failed, ` +
    `${count("known")} known, ${count("skip")} skipped in ${Math.round(results.durationMs / 1000)}s, ${pngs} screenshots`,
);
for (const check of failed) console.log(`  ${check.id}: ${check.error?.split("\n")[0] ?? ""}`);
console.log(`\n  results   ${path.join(outDir, "results.json")}\n  preview   ${commentFile}\n  logs      ${logDir}`);
process.exit(failed.length === 0 ? 0 : 1);
