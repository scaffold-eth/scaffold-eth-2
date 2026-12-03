// End-to-end verification of a generated Scaffold-ETH 2 app. See README.md in this directory.
//
//   yarn verify:e2e --flavor hardhat
//   yarn verify:e2e --flavor foundry --app-dir ../my-existing-app

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { debug } from "./journeys/debug.ts";
import { explorer } from "./journeys/explorer.ts";
import { home } from "./journeys/home.ts";
import { layout } from "./journeys/layout.ts";
import { mobile } from "./journeys/mobile.ts";
import { journey, Session } from "./journeys/session.ts";
import { theme } from "./journeys/theme.ts";
import { wallet } from "./journeys/wallet.ts";
import {
  buildApp,
  buildCli,
  CHAIN_PORT,
  deploy,
  deployedAddress,
  REPO_ROOT,
  scaffold,
  startApp,
  startChain,
} from "./lib/app.ts";
import { Browser, DESKTOP } from "./lib/browser.ts";
import { expect, Recorder } from "./lib/checks.ts";
import { prepareOutputDir } from "./lib/output.ts";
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
const logDir = path.join(outDir, "logs");
try {
  prepareOutputDir({ outDir, appDir: options.appDir, repoRoot: REPO_ROOT });
} catch (error) {
  console.error((error as Error).message);
  process.exit(2);
}
mkdirSync(logDir, { recursive: true });

const recorder = new Recorder(flavor);
const rpc = new Rpc(`http://127.0.0.1:${CHAIN_PORT}`);
const browser = new Browser(`se2-e2e-${flavor}-${process.pid}`, path.join(logDir, "browser.log"));

/** The temporary directory the app was generated in, when this run generated one. */
let generatedIn: string | undefined;

const removeGeneratedApp = () => {
  if (generatedIn !== undefined && !options.keepApp) rmSync(generatedIn, { recursive: true, force: true });
};

/** Set by Ctrl+C. From then on the signal handler ends the run, and the run reports nothing. */
let interrupted = false;

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    interrupted = true;
    console.error(`\n${signal} received, stopping everything this run started.`);
    // Nothing new starts from here on, so the app's directory can go once its processes have.
    void Promise.all([browser.close(), cancelAllProcesses()])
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
  recorder.failureScreenshot = file => browser.screenshot(path.join(outDir, file));

  for (const [name, run] of JOURNEYS) {
    await journey(session, name, () => run(session));
  }
  recorder.failureScreenshot = undefined;
};

const skipJourneys = (reason: string) => {
  for (const [name] of JOURNEYS) recorder.skip(`${name}.journey`, reason);
};

/** The app's lifecycle, then the journeys. Each step runs only when the steps it needs have passed. */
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

  // The production build writes to its own directory, so it runs while the journeys use the dev server.
  const building = options.skipBuild ? undefined : recorder.check("lifecycle.next-build", () => buildApp(app, logDir));

  const started = await recorder.check("lifecycle.start", async () => {
    await startApp(app, port, logDir);
  });
  if (started) await runJourneys(app);
  else skipJourneys("the app did not start");
  await building;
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
  // Checks catch their own failures, so this is a fault of the run itself. It still has to end in a
  // results.json that says so.
  await recorder.fail("lifecycle.unexpected-error", error);
} finally {
  await browser.close();
  await stopAllProcesses();
}

// An interrupted run has no result: what it was doing was stopped, not found broken. The signal
// handler is cleaning up and exits the process when it is done.
if (interrupted) await new Promise(() => undefined);

// Every port a service was started on has to be free again, also when that service never came up.
await recorder.check("lifecycle.teardown", async () => {
  for (const usedPort of attemptedPorts()) {
    await waitUntilReady(`port ${usedPort} was released`, async () => !(await isPortOpen(usedPort)), {
      timeoutMs: 10_000,
    });
  }
});

removeGeneratedApp();

const results = parseResults(JSON.parse(JSON.stringify(recorder.results())));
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
