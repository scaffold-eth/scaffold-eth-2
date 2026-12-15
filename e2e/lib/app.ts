import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isPortOpen, runCommand, type Service, startService, waitUntilReady } from "./processes.ts";
import type { Flavor } from "./results.ts";
import { CHAIN_ID, type Rpc } from "./rpc.ts";

export const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
export const CHAIN_PORT = 8545;

const MINUTE = 60_000;

const SCAFFOLD_ENV = {
  // The CLI and git need an identity. Set per process, so the machine's git config is untouched.
  GIT_CONFIG_COUNT: "2",
  GIT_CONFIG_KEY_0: "user.name",
  GIT_CONFIG_VALUE_0: "SE-2 E2E",
  GIT_CONFIG_KEY_1: "user.email",
  GIT_CONFIG_VALUE_1: "e2e@example.com",
  // Yarn makes installs immutable under CI, but the generated app's lockfile starts empty.
  YARN_ENABLE_IMMUTABLE_INSTALLS: "false",
};

export const OUTPUT_MARKER = ".se2-e2e-output";

export const prepareOutputDir = (outDir: string): string => {
  let stat;
  try {
    stat = lstatSync(outDir);
  } catch {
    stat = undefined;
  }
  if (stat) {
    if (!stat.isDirectory()) {
      throw new Error(`${outDir} is not a directory. Pass another --out, or delete it yourself.`);
    }
    if (readdirSync(outDir).length > 0 && !existsSync(path.join(outDir, OUTPUT_MARKER))) {
      throw new Error(
        `${outDir} is not empty and has no ${OUTPUT_MARKER} file, so it was not created by this tool. ` +
          "It is emptied before a run, so pass another --out, or delete it yourself.",
      );
    }
    rmSync(outDir, { recursive: true, force: true });
  }
  const logDir = path.join(outDir, "logs");
  mkdirSync(logDir, { recursive: true });
  writeFileSync(path.join(outDir, OUTPUT_MARKER), "Output of `yarn verify:e2e`. Emptied at the start of every run.\n");
  return logDir;
};

export const buildCli = (logDir: string) =>
  runCommand("yarn", ["build"], { cwd: REPO_ROOT, logFile: path.join(logDir, "cli-build.log"), timeoutMs: 5 * MINUTE });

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
