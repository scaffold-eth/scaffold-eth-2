import "dotenv/config";
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { configVariable } from "hardhat/config";
import { deployerKeyName } from "../hardhat.config.js";

export const DEPLOYER_KEY = deployerKeyName;

/** Parses `--help` and (for write commands) `--force`. */
export const parseKeystoreArgs = (usage: string, { write = false }: { write?: boolean } = {}) => {
  const options: Record<string, { type: "boolean"; default: boolean; short?: string }> = {
    help: { type: "boolean", short: "h", default: false },
  };
  if (write) {
    options.force = { type: "boolean", default: false };
  }

  let values: Record<string, boolean | undefined>;
  try {
    ({ values } = parseArgs({ options }));
  } catch (error) {
    console.error(`❌ ${(error as Error).message}\nUsage: ${usage}`);
    process.exit(1);
  }

  if (values.help) {
    const forceLine = write
      ? `\n  --force   Overwrite "${DEPLOYER_KEY}" if it already exists (global across projects sharing this key)\n`
      : "";
    console.log(`Usage: ${usage}${forceLine}
Stores and reads "${DEPLOYER_KEY}" in Hardhat's global encrypted keystore.`);
    process.exit(0);
  }

  return { force: Boolean(values.force) };
};

// Loaded lazily: hardhat.config.ts may be loaded by hardhat when this helper runs.
export const getHre = async () => (await import("hardhat")).default;

const readPlaintextKeyNames = (filePath: string): string[] | null => {
  if (!existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as { secrets?: Record<string, unknown> };
    return Object.keys(parsed.secrets ?? {});
  } catch {
    return null;
  }
};

const listPlaintextKeyNames = (filePath: string): string[] => readPlaintextKeyNames(filePath) ?? [];

/**
 * Checks Hardhat's plaintext keystore indexes before prompting for a private key or password:
 * refuses if `DEPLOYER_KEY` exists in the development keystore (would silently shadow prod),
 * or already exists in the production keystore without `--force`.
 * Warns before prompting when `--force` will overwrite an existing production key.
 */
export const assertKeyCanBeWritten = async (force: boolean, command: string) => {
  const hre = await getHre();
  const keystoreConfig = (hre.config as { keystore?: { filePath: string; devFilePath: string } }).keystore;
  if (!keystoreConfig) return true;

  if (listPlaintextKeyNames(keystoreConfig.devFilePath).includes(DEPLOYER_KEY)) {
    console.error(
      `❌ Key "${DEPLOYER_KEY}" already exists in Hardhat's development keystore.\n\n` +
        "Hardhat reads the development keystore before the production one, so it would override this key.\n" +
        `Remove it first:\n  npx hardhat keystore delete ${DEPLOYER_KEY} --dev`,
    );
    process.exitCode = 1;
    return false;
  }

  const existsInProd = listPlaintextKeyNames(keystoreConfig.filePath).includes(DEPLOYER_KEY);
  if (existsInProd && !force) {
    console.error(
      `⚠️ Deployer account already exists in Hardhat's keystore ("${DEPLOYER_KEY}").\n\n` +
        "Next steps:\n" +
        "  - Use it as-is: run `yarn account` to view its address and balances\n" +
        `  - Replace it (affects all projects using this key): run \`${command} --force\`\n` +
        "  - Use a separate key for this project: change `deployerKeyName` in `packages/hardhat/hardhat.config.ts`",
    );
    process.exitCode = 1;
    return false;
  }

  if (existsInProd && force) {
    console.warn(
      `⚠️ Overwriting existing key "${DEPLOYER_KEY}" in Hardhat's keystore (affects all projects using this key).\n` +
        "   Run `yarn account:reveal-pk` first if you need to back it up, or press Ctrl+C to cancel.\n",
    );
  }

  return true;
};

/**
 * Stores `secret` under `DEPLOYER_KEY` with Hardhat's `keystore set` task. Hardhat still asks for
 * the keystore password; the secret is answered in-process, so it never reaches argv, env or disk.
 * Returns false if the task failed or the secret hook did not fire.
 */
export const setKeystoreSecret = async (secret: string, force: boolean) => {
  const hre = await getHre();

  let answered = false;
  let active = true;
  hre.hooks.registerHandlers("userInterruptions", {
    requestSecretInput: async (context, interruptor, inputDescription, next) => {
      if (active && interruptor === "hardhat-keystore" && inputDescription.startsWith("Enter secret to store")) {
        answered = true;
        return secret;
      }
      return next(context, interruptor, inputDescription);
    },
  });

  try {
    await hre.tasks.getTask(["keystore", "set"]).run({ key: DEPLOYER_KEY, dev: false, force });
  } catch (error) {
    console.error(`\n❌ ${(error as Error).message}`);
    process.exitCode = 1;
    return false;
  } finally {
    active = false;
  }

  if (process.exitCode) return false;
  if (!answered) {
    console.error(
      `❌ Hardhat's keystore secret prompt was not intercepted as expected. Key "${DEPLOYER_KEY}" may contain unexpected input; remove it with \`npx hardhat keystore delete ${DEPLOYER_KEY}\`.`,
    );
    process.exitCode = 1;
    return false;
  }
  return true;
};

export type KeySource = "env" | "dev" | "prod";

export const formatKeySource = (source: KeySource) =>
  source === "env"
    ? `env var "${DEPLOYER_KEY}"`
    : `Hardhat ${source === "dev" ? "development" : "production"} keystore ("${DEPLOYER_KEY}")`;

/**
 * Resolves `DEPLOYER_KEY` with the same precedence as Hardhat's `configVariable`:
 * env var first, then the development keystore, then the production keystore (prompts once).
 * Announces which keystore is being used before prompting for a password.
 */
export const readDeployerKey = async (): Promise<{ privateKey: string; source: KeySource }> => {
  const envValue = process.env[DEPLOYER_KEY];
  if (envValue !== undefined) {
    console.log(`Keystore: ${formatKeySource("env")}`);
    return { privateKey: envValue, source: "env" };
  }

  const hre = await getHre();
  const keystoreConfig = (hre.config as { keystore?: { filePath: string; devFilePath: string } }).keystore;
  const devKeys = keystoreConfig ? readPlaintextKeyNames(keystoreConfig.devFilePath) : null;
  const prodKeys = keystoreConfig ? readPlaintextKeyNames(keystoreConfig.filePath) : null;
  const inDev = Boolean(devKeys?.includes(DEPLOYER_KEY));
  const inProd = Boolean(prodKeys?.includes(DEPLOYER_KEY));

  if (!inDev && !inProd && devKeys !== null && prodKeys !== null) {
    console.error(
      `🚫 No deployer account found in Hardhat's keystore ("${DEPLOYER_KEY}").\n\n` +
        "Next steps:\n" +
        "  - Generate a new account: yarn generate\n" +
        "  - Import an existing private key: yarn account:import",
    );
    process.exit(1);
  }

  const source: KeySource = inDev ? "dev" : "prod";
  console.log(`Keystore: ${formatKeySource(source)}${source === "prod" ? "\n" : ""}`);

  try {
    const privateKey = await hre.hooks.runHandlerChain(
      "configurationVariables",
      "fetchValue",
      [configVariable(DEPLOYER_KEY)],
      async (_context, variable) => {
        throw new Error(`Key "${variable.name}" not found`);
      },
    );
    return { privateKey, source };
  } catch (error) {
    console.error(`\n❌ Couldn't unlock "${DEPLOYER_KEY}": ${(error as Error).message}`);
    process.exit(1);
  }
};
