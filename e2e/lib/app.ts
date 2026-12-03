// The app under test: generate it with the CLI from this checkout, then run it the way its README
// tells a developer to (`yarn chain`, `yarn deploy`, `yarn start`), plus the production build.

import { readFileSync } from "node:fs";
import path from "node:path";
import { isPortOpen, runCommand, type Service, startService, waitUntilReady } from "./processes.ts";
import type { Flavor } from "./results.ts";
import { CHAIN_ID, type Rpc } from "./rpc.ts";

export const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
export const CHAIN_PORT = 8545;

const MINUTE = 60_000;

// What the scaffold command needs to work on a machine that is not a developer's, such as a CI runner.
const SCAFFOLD_ENV = {
  // The CLI refuses to start without `git config user.name` and `user.email`, and the generated app
  // makes its first commit while it is created. These set both for this one process, so nothing is
  // written to the machine's git config.
  GIT_AUTHOR_NAME: "SE-2 E2E",
  GIT_AUTHOR_EMAIL: "e2e@example.com",
  GIT_COMMITTER_NAME: "SE-2 E2E",
  GIT_COMMITTER_EMAIL: "e2e@example.com",
  GIT_CONFIG_COUNT: "2",
  GIT_CONFIG_KEY_0: "user.name",
  GIT_CONFIG_VALUE_0: "SE-2 E2E",
  GIT_CONFIG_KEY_1: "user.email",
  GIT_CONFIG_VALUE_1: "e2e@example.com",
  // The generated app starts with an empty lockfile that its first install has to fill. Under CI
  // Yarn treats lockfiles as immutable, which would fail that install.
  YARN_ENABLE_IMMUTABLE_INSTALLS: "false",
};

export const buildCli = (logDir: string) =>
  runCommand("yarn", ["build"], { cwd: REPO_ROOT, logFile: path.join(logDir, "cli-build.log"), timeoutMs: 5 * MINUTE });

/** Generates a new app in `workDir` with the CLI and returns its directory. */
export const scaffold = async (flavor: Flavor, workDir: string, logDir: string): Promise<string> => {
  const name = `se2-${flavor}`;
  await runCommand("node", [path.join(REPO_ROOT, "bin/create-dapp-se2.js"), name, "--solidity-framework", flavor], {
    cwd: workDir,
    env: SCAFFOLD_ENV,
    logFile: path.join(logDir, "scaffold.log"),
    timeoutMs: 15 * MINUTE,
  });
  return path.join(workDir, name);
};

export const startChain = async (appDir: string, rpc: Rpc, logDir: string): Promise<Service> => {
  if (await isPortOpen(CHAIN_PORT)) {
    throw new Error(`Port ${CHAIN_PORT} is already in use. Stop the chain that is running there and try again.`);
  }
  const chain = startService("yarn chain", "yarn", ["chain"], {
    cwd: appDir,
    logFile: path.join(logDir, "chain.log"),
    port: CHAIN_PORT,
  });
  await waitUntilReady(`the chain answered on port ${CHAIN_PORT}`, async () => (await rpc.chainId()) === CHAIN_ID, {
    timeoutMs: 2 * MINUTE,
    service: chain,
  });
  return chain;
};

export const deploy = (appDir: string, logDir: string) =>
  runCommand("yarn", ["deploy"], { cwd: appDir, logFile: path.join(logDir, "deploy.log"), timeoutMs: 5 * MINUTE });

/** The address `yarn deploy` wrote for `contractName` on the local chain into the frontend. */
export const deployedAddress = (appDir: string, contractName: string): string => {
  const file = path.join(appDir, "packages/nextjs/contracts/deployedContracts.ts");
  const source = readFileSync(file, "utf8");
  const match = new RegExp(`${CHAIN_ID}:\\s*{[^]*?${contractName}:\\s*{\\s*address:\\s*"(0x[0-9a-fA-F]{40})"`).exec(
    source,
  );
  if (!match) throw new Error(`${file} has no ${contractName} on chain ${CHAIN_ID}`);
  return match[1];
};

export const startApp = async (appDir: string, port: number, logDir: string): Promise<Service> => {
  if (await isPortOpen(port)) {
    throw new Error(`Port ${port} is already in use. Stop what is running there, or pass another --port.`);
  }
  const app = startService("yarn start", "yarn", ["start"], {
    cwd: appDir,
    env: { PORT: String(port), NEXT_TELEMETRY_DISABLED: "1" },
    logFile: path.join(logDir, "start.log"),
    port,
  });
  await waitUntilReady(
    `the app answered on port ${port}`,
    async () => (await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(60_000) })).ok,
    { timeoutMs: 3 * MINUTE, service: app },
  );
  return app;
};

export const buildApp = (appDir: string, logDir: string) =>
  runCommand("yarn", ["next:build"], {
    cwd: appDir,
    env: { NEXT_TELEMETRY_DISABLED: "1" },
    logFile: path.join(logDir, "next-build.log"),
    timeoutMs: 10 * MINUTE,
  });
