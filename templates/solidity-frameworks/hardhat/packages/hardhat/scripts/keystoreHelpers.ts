import "dotenv/config";
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { configVariable } from "hardhat/config";

export const DEFAULT_DEPLOYER_KEY = "SCAFFOLD_ETH_DEPLOYER_PRIVATE_KEY";
export const DEV_DEPLOYER_KEY = "SCAFFOLD_ETH_DEPLOYER_PRIVATE_KEY_DEV";

const VALID_KEY_NAME = /^[a-zA-Z_]+[a-zA-Z0-9_]*$/;
const RESERVED_CUSTOM_NAMES = new Set(["dev", "DEPLOYER_ACCOUNT"]);

const validateKeyName = (keyName: string, source: string) => {
  if (!VALID_KEY_NAME.test(keyName)) {
    throw new Error(
      `Invalid key name "${keyName}" from ${source}. Use letters, digits, and underscores, not starting with a digit.`,
    );
  }
};

/**
 * Keystore key the deployer signs with: DEPLOYER_ACCOUNT unset -> DEFAULT_DEPLOYER_KEY,
 * "dev" -> DEV_DEPLOYER_KEY, anything else -> that key name.
 */
export const deployerKeyName = (account = process.env.DEPLOYER_ACCOUNT) => {
  if (!account) return DEFAULT_DEPLOYER_KEY;
  if (account === "dev") return DEV_DEPLOYER_KEY;
  if (account === "DEPLOYER_ACCOUNT") {
    throw new Error('Invalid DEPLOYER_ACCOUNT="DEPLOYER_ACCOUNT". Choose a different keystore key name.');
  }
  validateKeyName(account, "DEPLOYER_ACCOUNT");
  return account;
};

/**
 * Reads `--dev`, `--name <KEY_NAME>`, and (for write commands) `--force`.
 * Write commands ignore ambient DEPLOYER_ACCOUNT so a `.env` setting never redirects
 * `yarn generate` or `yarn account:import` into the dev keystore unexpectedly.
 */
export const parseKeystoreArgs = (usage: string, { write = false }: { write?: boolean } = {}) => {
  const options: Record<string, { type: "boolean" | "string"; default?: boolean; short?: string }> = {
    dev: { type: "boolean", default: false },
    name: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  };
  if (write) {
    options.force = { type: "boolean", default: false };
  }

  let values: Record<string, string | boolean | undefined>;
  try {
    ({ values } = parseArgs({ options }));
  } catch (error) {
    console.error(`❌ ${(error as Error).message}\nUsage: ${usage}`);
    process.exit(1);
  }

  const devFlag = Boolean(values.dev);
  const nameFlag = typeof values.name === "string" ? values.name : undefined;
  const forceFlag = Boolean(values.force);

  if (values.help) {
    const forceLine = write
      ? `\n  --force             Overwrite an existing key (global across projects sharing this key)`
      : "";
    const envNote = write
      ? `Without flags, saves "${DEFAULT_DEPLOYER_KEY}" in Hardhat's global production keystore.`
      : `Without flags, DEPLOYER_ACCOUNT picks the key ("dev" or a key name); the default is ${DEFAULT_DEPLOYER_KEY}.`;
    console.log(`Usage: ${usage}

  --dev               Use Hardhat's development keystore (no password) and the ${DEV_DEPLOYER_KEY} key
  --name <KEY_NAME>   Use a custom key name (combine with --dev to use the development keystore)${forceLine}

${envNote}`);
    process.exit(0);
  }

  if (nameFlag !== undefined && RESERVED_CUSTOM_NAMES.has(nameFlag)) {
    console.error(`❌ "${nameFlag}" is reserved. Pick another key name or use --dev.`);
    process.exit(1);
  }

  let keyName: string;
  try {
    if (nameFlag !== undefined) {
      validateKeyName(nameFlag, "--name");
      keyName = nameFlag;
    } else if (devFlag) {
      keyName = DEV_DEPLOYER_KEY;
    } else {
      keyName = write ? DEFAULT_DEPLOYER_KEY : deployerKeyName();
    }
  } catch (error) {
    console.error(`❌ ${(error as Error).message}`);
    process.exit(1);
  }

  if (devFlag && keyName === DEFAULT_DEPLOYER_KEY) {
    console.error(`❌ "${DEFAULT_DEPLOYER_KEY}" is reserved for the production keystore. Omit --dev or use --name.`);
    process.exit(1);
  }
  if (write && !devFlag && keyName === DEV_DEPLOYER_KEY) {
    console.error(`❌ "${DEV_DEPLOYER_KEY}" is reserved for the development keystore. Pass --dev.`);
    process.exit(1);
  }

  return { keyName, dev: devFlag || keyName === DEV_DEPLOYER_KEY, force: forceFlag };
};

/** Prints how to deploy with a key other than the default one. */
export const printDeployHint = (keyName: string) => {
  if (keyName === DEFAULT_DEPLOYER_KEY) return;
  const account = keyName === DEV_DEPLOYER_KEY ? "dev" : keyName;
  console.log(
    `👉 Deploy with it: DEPLOYER_ACCOUNT=${account} yarn deploy --network <network> (or set DEPLOYER_ACCOUNT=${account} in packages/hardhat/.env)`,
  );
};

// Loaded lazily: hardhat.config.ts imports this file, and importing "hardhat" loads the config.
export const getHre = async () => (await import("hardhat")).default;

const listPlaintextKeyNames = (filePath: string): string[] => {
  if (!existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as { secrets?: Record<string, unknown> };
    return Object.keys(parsed.secrets ?? {});
  } catch {
    return [];
  }
};

/**
 * Stores `secret` under `keyName` with Hardhat's `keystore set` task. Hardhat still asks for the
 * keystore password; the secret is answered in-process, so it never reaches argv, env or disk.
 * Refuses to store a key name that already exists in the opposite keystore (prevents --dev shadowing prod).
 * Returns false if the task failed or the secret hook did not fire.
 */
export const setKeystoreSecret = async (keyName: string, secret: string, dev: boolean, force: boolean) => {
  const hre = await getHre();
  const keystoreConfig = (hre.config as { keystore?: { filePath: string; devFilePath: string } }).keystore;
  if (keystoreConfig) {
    const otherPath = dev ? keystoreConfig.filePath : keystoreConfig.devFilePath;
    if (listPlaintextKeyNames(otherPath).includes(keyName)) {
      const otherLabel = dev ? "production" : "development";
      console.error(
        `❌ Key "${keyName}" already exists in the ${otherLabel} keystore. Delete it there first (npx hardhat keystore delete ${keyName}${dev ? "" : " --dev"}) or pick another --name so --dev never shadows prod.`,
      );
      process.exitCode = 1;
      return false;
    }
  }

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
    await hre.tasks.getTask(["keystore", "set"]).run({ key: keyName, dev, force });
  } finally {
    active = false;
  }

  if (process.exitCode) return false;
  if (!answered) {
    console.error(
      `❌ Hardhat's keystore secret prompt was not intercepted as expected. Key "${keyName}" may contain unexpected input; remove it with \`npx hardhat keystore delete ${keyName}${dev ? " --dev" : ""}\`.`,
    );
    process.exitCode = 1;
    return false;
  }
  return true;
};

/**
 * Resolves `keyName` with the same precedence as Hardhat's `configVariable(keyName)`:
 * env var first, then the development keystore, then the production keystore (prompts once).
 * When `dev` is true and no env var is set, checks the development keystore directly so a
 * missing dev key fails fast instead of prompting for the production keystore password.
 */
export const readDeployerKey = async (keyName: string, dev = false) => {
  const envValue = process.env[keyName];
  if (envValue !== undefined) return envValue;

  const hre = await getHre();
  if (dev) {
    const keystoreConfig = (hre.config as { keystore?: { devFilePath: string } }).keystore;
    if (keystoreConfig && !listPlaintextKeyNames(keystoreConfig.devFilePath).includes(keyName)) {
      const flag = keyName === DEV_DEPLOYER_KEY ? "--dev" : `--dev --name ${keyName}`;
      console.error(`❌ Key "${keyName}" was not found in Hardhat's development keystore.`);
      console.error(`   Run \`yarn generate ${flag}\` or \`yarn account:import ${flag}\` first.`);
      process.exit(1);
    }
  }

  try {
    return await hre.hooks.runHandlerChain(
      "configurationVariables",
      "fetchValue",
      [configVariable(keyName)],
      async (_context, variable) => {
        throw new Error(`Key "${variable.name}" not found`);
      },
    );
  } catch (error) {
    console.error(`❌ Couldn't read the deployer key "${keyName}": ${(error as Error).message}`);
    console.error("   Run `yarn generate` or `yarn account:import` first, or check your keystore password.");
    process.exit(1);
  }
};
