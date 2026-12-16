import "dotenv/config";
import { parseArgs } from "node:util";
import { configVariable } from "hardhat/config";
import { HardhatPluginError } from "hardhat/plugins";
import { deployerKeyName, testnetDeployerKeyName } from "../hardhat.config.js";
import { PLUGIN_ID, getKeystorePaths, readPlaintextKeyNames } from "../plugins/deployerKeys/shared.js";

export const DEPLOYER_KEY = deployerKeyName;
export const TESTNET_DEPLOYER_KEY = testnetDeployerKeyName;

/** The deployer key a command works on: the password-protected one, or the passwordless testnet one. */
export type DeployerKey = {
  name: string;
  /** Stored in Hardhat's development keystore (no password) instead of the production one. */
  dev: boolean;
  label: string;
};

export const MAIN_KEY: DeployerKey = { name: DEPLOYER_KEY, dev: false, label: "Deployer account" };
export const TESTNET_KEY: DeployerKey = { name: TESTNET_DEPLOYER_KEY, dev: true, label: "Testnet deployer account" };

/** Parses `--help`, `--testnet` and (for write commands) `--force`. */
export const parseKeystoreArgs = (
  usage: string,
  { write = false, testnet = false }: { write?: boolean; testnet?: boolean } = {},
) => {
  const options: Record<string, { type: "boolean"; default: boolean; short?: string }> = {
    help: { type: "boolean", short: "h", default: false },
  };
  if (write) options.force = { type: "boolean", default: false };
  if (testnet) options.testnet = { type: "boolean", default: false };

  let values: Record<string, boolean | undefined>;
  try {
    ({ values } = parseArgs({ options }));
  } catch (error) {
    console.error(`❌ ${(error as Error).message}\nUsage: ${usage}`);
    process.exit(1);
  }

  if (values.help) {
    const lines = [`Usage: ${usage}`, ""];
    if (testnet) {
      lines.push(
        `  --testnet Use the passwordless testnet key "${TESTNET_DEPLOYER_KEY}" (Hardhat development keystore).`,
        "            Testnet deploys use it instead of the password-protected key; mainnets never do.",
      );
    }
    if (write) {
      lines.push("  --force   Overwrite the key if it already exists (global across projects sharing this key)");
    }
    lines.push(
      "",
      `Deployer keys live in Hardhat's global keystore: "${DEPLOYER_KEY}" (password-protected, all live networks)`,
      `and, optionally, "${TESTNET_DEPLOYER_KEY}" (no password, testnets only).`,
    );
    console.log(lines.join("\n"));
    process.exit(0);
  }

  return { force: Boolean(values.force), key: values.testnet ? TESTNET_KEY : MAIN_KEY };
};

// Loaded lazily: hardhat.config.ts may be loaded by hardhat when this helper runs.
export const getHre = async () => (await import("hardhat")).default;

const getKeystoreConfig = async () => getKeystorePaths((await getHre()).config);

const listPlaintextKeyNames = (filePath: string): string[] => readPlaintextKeyNames(filePath) ?? [];

/**
 * Checks Hardhat's plaintext keystore indexes before prompting for a private key or password:
 * refuses if the password-protected key exists in the development keystore (would silently shadow prod),
 * or if the key already exists without `--force`.
 * Warns before prompting when `--force` will overwrite an existing key.
 */
export const assertKeyCanBeWritten = async (key: DeployerKey, force: boolean, command: string) => {
  const keystoreConfig = await getKeystoreConfig();
  if (!keystoreConfig) return true;

  if (!key.dev && listPlaintextKeyNames(keystoreConfig.devFilePath).includes(key.name)) {
    console.error(
      `❌ Key "${key.name}" already exists in Hardhat's development keystore.\n\n` +
        "Hardhat reads the development keystore before the production one, so it would override this key.\n" +
        `Remove it first:\n  npx hardhat keystore delete ${key.name} --dev`,
    );
    process.exitCode = 1;
    return false;
  }

  const exists = listPlaintextKeyNames(key.dev ? keystoreConfig.devFilePath : keystoreConfig.filePath).includes(
    key.name,
  );
  if (exists && !force) {
    console.error(
      `⚠️ ${key.label} already exists in Hardhat's keystore ("${key.name}").\n\n` +
        "Next steps:\n" +
        `  - Use it as-is: run \`yarn account\` to view its address and balances\n` +
        `  - Replace it (affects all projects using this key): run \`${command} --force\`\n` +
        "  - Use a separate key for this project: change its name in `packages/hardhat/hardhat.config.ts`",
    );
    process.exitCode = 1;
    return false;
  }

  if (exists && force) {
    const revealCommand = key.dev ? "yarn account:reveal-pk --testnet" : "yarn account:reveal-pk";
    console.warn(
      `⚠️ Overwriting existing key "${key.name}" in Hardhat's keystore (affects all projects using this key).\n` +
        `   Run \`${revealCommand}\` first if you need to back it up, or press Ctrl+C to cancel.\n`,
    );
  }

  return true;
};

/** Warns that the testnet key has no password, before creating or importing one. */
export const warnTestnetKeyIsUnlocked = (key: DeployerKey) => {
  if (!key.dev) return;
  console.warn(
    `⚠️ "${key.name}" is stored WITHOUT a password in Hardhat's development keystore, so any program running as your\n` +
      "   user (coding agents included) can read it and deploy with it. It is used only on testnets: fund it with\n" +
      "   testnet ETH only, and never reuse a key that holds real funds.\n",
  );
};

/**
 * Stores `secret` under `key` with Hardhat's `keystore set` task. For the production keystore Hardhat
 * still asks for the keystore password; the secret is answered in-process, so it never reaches argv, env or disk.
 * Returns false if the task failed or the secret hook did not fire.
 */
export const setKeystoreSecret = async (key: DeployerKey, secret: string, force: boolean) => {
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
    await hre.tasks.getTask(["keystore", "set"]).run({ key: key.name, dev: key.dev, force });
  } catch (error) {
    printError(error);
    process.exitCode = 1;
    return false;
  } finally {
    active = false;
  }

  if (process.exitCode) return false;
  if (!answered) {
    console.error(
      `❌ Hardhat's keystore secret prompt was not intercepted as expected. Key "${key.name}" may contain unexpected input; remove it with \`npx hardhat keystore delete ${key.name}${key.dev ? " --dev" : ""}\`.`,
    );
    process.exitCode = 1;
    return false;
  }
  return true;
};

/** Prints the plugin's no-terminal guidance as-is, other errors with a ❌ prefix. */
export const printError = (error: unknown) => {
  if (HardhatPluginError.isHardhatPluginError(error) && error.pluginId === PLUGIN_ID) {
    console.error(`\n${error.message}`);
  } else {
    console.error(`\n❌ ${(error as Error).message}`);
  }
};

export type KeySource = "env" | "dev" | "prod";

export const formatKeySource = (key: DeployerKey, source: KeySource) =>
  source === "env"
    ? `env var "${key.name}"`
    : `Hardhat ${source === "dev" ? "development" : "production"} keystore ("${key.name}")`;

const noDeployerAccountMessage = () =>
  `🚫 No deployer account found in Hardhat's keystore ("${DEPLOYER_KEY}").\n\n` +
  "Next steps:\n" +
  "  - Generate a new account: yarn generate\n" +
  "  - Import an existing private key: yarn account:import";

/**
 * Finds where `key` is stored, with the same precedence as Hardhat's `configVariable`:
 * env var first, then the development keystore, then the production keystore.
 * The testnet key is only read from the env var or the development keystore (never prompts).
 * Returns undefined if it isn't stored (or the keystore files can't be read).
 */
export const findKeySource = async (key: DeployerKey): Promise<KeySource | undefined> => {
  if (process.env[key.name] !== undefined) return "env";

  const keystoreConfig = await getKeystoreConfig();
  const devKeys = keystoreConfig ? readPlaintextKeyNames(keystoreConfig.devFilePath) : null;
  if (devKeys?.includes(key.name)) return "dev";
  if (key.dev) return undefined;

  const prodKeys = keystoreConfig ? readPlaintextKeyNames(keystoreConfig.filePath) : null;
  if (prodKeys?.includes(key.name)) return "prod";
  // Unreadable keystore index: let Hardhat try (and report) instead of claiming the key is missing
  return devKeys === null || prodKeys === null ? "prod" : undefined;
};

/** Reads `key` from `source` (prompts for the production keystore password). Throws if it can't be unlocked. */
export const unlockKey = async (key: DeployerKey, source: KeySource) => {
  console.log(`Keystore: ${formatKeySource(key, source)}${source === "prod" ? "\n" : ""}`);
  // hardhat-keystore hands env-set keys on to the next handler, so read them directly
  const envValue = process.env[key.name];
  if (source === "env" && envValue !== undefined) return envValue;
  const hre = await getHre();
  return hre.hooks.runHandlerChain(
    "configurationVariables",
    "fetchValue",
    [configVariable(key.name)],
    async (_context, variable) => {
      throw new Error(`Key "${variable.name}" not found`);
    },
  );
};

/**
 * Resolves `key` (the password-protected deployer key by default) and returns its private key, or exits with next steps if it isn't stored or can't be unlocked.
 * Announces which keystore is being used before prompting for a password.
 */
export const readDeployerKey = async (
  key: DeployerKey = MAIN_KEY,
): Promise<{ privateKey: string; source: KeySource }> => {
  const source = await findKeySource(key);
  if (source === undefined) {
    console.error(
      key.dev
        ? `🚫 No testnet deployer account found ("${key.name}").\n\nCreate one with: yarn generate --testnet`
        : noDeployerAccountMessage(),
    );
    process.exit(1);
  }

  try {
    return { privateKey: await unlockKey(key, source), source };
  } catch (error) {
    if (HardhatPluginError.isHardhatPluginError(error) && error.pluginId === PLUGIN_ID) {
      printError(error);
    } else {
      console.error(`\n❌ Couldn't unlock "${key.name}": ${(error as Error).message}`);
    }
    process.exit(1);
  }
};
