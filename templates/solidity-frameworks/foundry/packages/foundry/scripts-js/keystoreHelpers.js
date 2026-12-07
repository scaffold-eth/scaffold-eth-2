import { randomBytes } from "crypto";
import { config } from "dotenv";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { parseArgs } from "util";

config({ path: join(dirname(fileURLToPath(import.meta.url)), "..", ".env"), quiet: true });

export const DEFAULT_DEPLOYER_KEY = "scaffold-eth-deployer";
export const DEV_DEPLOYER_KEY = "scaffold-eth-deployer-dev";
export const LOCALHOST_DEFAULT_KEY = "scaffold-eth-default";

// Prod keys live in Foundry's default keystore dir (password-protected, `--account <name>`).
// Dev keys live next to it and unlock with a generated password file, so no prompt is needed.
const FOUNDRY_DIR = join(homedir(), ".foundry");
export const KEYSTORES_DIR = join(FOUNDRY_DIR, "keystores");
export const DEV_KEYSTORES_DIR = join(FOUNDRY_DIR, "dev-keystores");
export const DEV_PASSWORD_FILE = join(FOUNDRY_DIR, "scaffold-eth-dev.password");

// Must not start with "-" so cast never interprets a keystore name as a CLI flag.
const VALID_KEY_NAME = /^[a-zA-Z0-9_][a-zA-Z0-9_-]*$/;
const RESERVED_CUSTOM_NAMES_LOWER = new Set(["dev", "deployer_account", LOCALHOST_DEFAULT_KEY]);

export const isSameKeyName = (a, b) => a.toLowerCase() === b.toLowerCase();

const fail = message => {
  console.error(`❌ ${message}`);
  process.exit(1);
};

const validateKeyName = (keyName, source) => {
  if (!VALID_KEY_NAME.test(keyName)) {
    fail(
      `Invalid key name "${keyName}" from ${source}. Start with a letter, digit, or "_", and use only letters, digits, "-" and "_".`,
    );
  }
};

export const keystorePath = (keyName, dev) => join(dev ? DEV_KEYSTORES_DIR : KEYSTORES_DIR, keyName);

const listValidKeystores = dir => (existsSync(dir) ? readdirSync(dir).filter(name => VALID_KEY_NAME.test(name)) : []);

/**
 * Returns the dev password file path for write operations, creating it (random, mode 0600) only
 * when no dev keystores exist yet. Refuses to generate a new password if existing dev keystores
 * would become unreadable.
 */
export const ensureDevPasswordFile = () => {
  mkdirSync(FOUNDRY_DIR, { recursive: true });
  if (!existsSync(DEV_PASSWORD_FILE)) {
    const existingDevKeys = listValidKeystores(DEV_KEYSTORES_DIR);
    if (existingDevKeys.length > 0) {
      fail(
        `Dev password file "${DEV_PASSWORD_FILE}" is missing, but dev keystores exist in ${DEV_KEYSTORES_DIR} (${existingDevKeys.join(", ")}). Restore the password file before creating new dev keys, or remove the old dev keystores.`,
      );
    }
    try {
      writeFileSync(DEV_PASSWORD_FILE, randomBytes(16).toString("hex"), { mode: 0o600, flag: "wx" });
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
  }
  chmodSync(DEV_PASSWORD_FILE, 0o600);
  return DEV_PASSWORD_FILE;
};

/** Returns the existing dev password file path for read/deploy operations; never creates a new one. */
export const readDevPasswordFile = () => {
  if (!existsSync(DEV_PASSWORD_FILE)) {
    fail(
      `Dev password file "${DEV_PASSWORD_FILE}" is missing. Existing dev keystores in ${DEV_KEYSTORES_DIR} cannot be decrypted without it.`,
    );
  }
  return DEV_PASSWORD_FILE;
};

/** Child env with competing Foundry keystore selectors cleared so explicit args always win. */
export const cleanFoundryEnv = (extra = {}) => {
  const env = { ...process.env };
  delete env.ETH_KEYSTORE;
  delete env.ETH_KEYSTORE_ACCOUNT;
  return { ...env, ...extra };
};

/** Child env for `cast` commands that unlock a dev keystore via env var (no password on argv). */
export const devPasswordEnv = (variable, { write = false } = {}) => {
  const pwFile = write ? ensureDevPasswordFile() : readDevPasswordFile();
  return cleanFoundryEnv({ [variable]: readFileSync(pwFile, "utf8").trim() });
};

/** Fails fast with exit 1 when stdin is not interactive and no non-interactive password env is set. */
export const requireInteractiveTty = (action, bypassEnvVars = []) => {
  if (process.stdin.isTTY) return;
  if (bypassEnvVars.some(name => process.env[name] !== undefined)) return;
  fail(`${action} requires an interactive terminal. For non-interactive runs, use --dev or DEPLOYER_ACCOUNT=dev.`);
};

/**
 * Keystore a read or deploy command uses. DEPLOYER_ACCOUNT (or `--name` / `--keystore`) picks it:
 * unset -> scaffold-eth-deployer, "dev" -> scaffold-eth-deployer-dev, any other value -> that name.
 * Refuses ambiguous names that exist in both dev and prod dirs so `--dev` never shadows prod.
 */
export const resolveDeployerAccount = (account, { dev = false, source } = {}) => {
  let keyName = DEFAULT_DEPLOYER_KEY;
  if (account && isSameKeyName(account, "dev")) {
    keyName = DEV_DEPLOYER_KEY;
  } else if (account) {
    if (isSameKeyName(account, "DEPLOYER_ACCOUNT")) {
      fail(`"DEPLOYER_ACCOUNT" is reserved. Choose a different keystore name.`);
    }
    validateKeyName(account, source ?? "DEPLOYER_ACCOUNT");
    keyName = account;
  }

  if (dev && isSameKeyName(keyName, DEFAULT_DEPLOYER_KEY)) {
    fail(`"${DEFAULT_DEPLOYER_KEY}" is reserved for the production keystore. Omit --dev or use --name.`);
  }

  const inDev = existsSync(keystorePath(keyName, true));
  const inProd = existsSync(keystorePath(keyName, false));
  if (!dev && !isSameKeyName(keyName, DEV_DEPLOYER_KEY) && inDev && inProd) {
    fail(
      `Keystore "${keyName}" exists in both ${DEV_KEYSTORES_DIR} and ${KEYSTORES_DIR}. Remove one so --dev never shadows prod.`,
    );
  }

  const isDev = dev || isSameKeyName(keyName, DEV_DEPLOYER_KEY) || (!inProd && inDev);
  if (isDev ? inDev : inProd) return { keyName, dev: isDev };

  const flag = isDev ? (isSameKeyName(keyName, DEV_DEPLOYER_KEY) ? " --dev" : ` --dev --name ${keyName}`) : "";
  const named = !isDev && !isSameKeyName(keyName, DEFAULT_DEPLOYER_KEY) ? ` --name ${keyName}` : "";
  console.error(`❌ Keystore "${keyName}" not found in ${isDev ? DEV_KEYSTORES_DIR : KEYSTORES_DIR}.`);
  console.error(`   Run \`yarn generate${flag}${named}\` or \`yarn account:import${flag}${named}\` first.`);
  const existing = listValidKeystores(KEYSTORES_DIR).filter(name => !isSameKeyName(name, LOCALHOST_DEFAULT_KEY));
  if (!isDev && existing.length > 0) {
    console.error(`   Existing keystores: ${existing.join(", ")}`);
    console.error("   Use one with DEPLOYER_ACCOUNT=<name> (env or packages/foundry/.env) or --keystore <name>.");
  }
  process.exit(1);
};

/**
 * Reads `--dev`, `--name <NAME>`, and (for write commands) `--force`.
 * Write commands ignore ambient DEPLOYER_ACCOUNT so a `.env` setting never redirects
 * `yarn generate` or `yarn account:import` into the dev keystore unexpectedly.
 */
export const parseKeystoreArgs = (usage, { write = false } = {}) => {
  const options = {
    dev: { type: "boolean", default: false },
    name: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  };
  if (write) options.force = { type: "boolean", default: false };

  let values;
  try {
    ({ values } = parseArgs({ options }));
  } catch (error) {
    fail(`${error.message}\nUsage: ${usage}`);
  }

  if (values.help) {
    const forceLine = write
      ? `\n  --force         Overwrite an existing keystore (global: shared by every project using this name)`
      : "";
    const envNote = write
      ? `Without flags, saves "${DEFAULT_DEPLOYER_KEY}" in ${KEYSTORES_DIR} (password-protected).`
      : `Without flags, DEPLOYER_ACCOUNT picks the keystore ("dev" or a keystore name); the default is ${DEFAULT_DEPLOYER_KEY}.`;
    console.log(`Usage: ${usage}

  --dev           Use the development keystore (${DEV_DEPLOYER_KEY} in ${DEV_KEYSTORES_DIR}, no password prompt)
  --name <NAME>   Use a custom keystore name (combine with --dev for the development keystore)${forceLine}

${envNote}`);
    process.exit(0);
  }

  const { dev, name, force = false } = values;
  if (name !== undefined) {
    if (RESERVED_CUSTOM_NAMES_LOWER.has(name.toLowerCase())) {
      fail(`"${name}" is reserved. Pick another keystore name or use --dev.`);
    }
    validateKeyName(name, "--name");
  }
  if (!write) {
    return resolveDeployerAccount(name ?? (dev ? "dev" : process.env.DEPLOYER_ACCOUNT), { dev, source: "--name" });
  }

  const keyName = name ?? (dev ? DEV_DEPLOYER_KEY : DEFAULT_DEPLOYER_KEY);
  if (dev && isSameKeyName(keyName, DEFAULT_DEPLOYER_KEY)) {
    fail(`"${DEFAULT_DEPLOYER_KEY}" is reserved for the production keystore. Omit --dev or use --name.`);
  }
  if (!dev && isSameKeyName(keyName, DEV_DEPLOYER_KEY)) {
    fail(`"${DEV_DEPLOYER_KEY}" is reserved for the development keystore. Pass --dev.`);
  }
  if (existsSync(keystorePath(keyName, !dev))) {
    fail(
      `Keystore "${keyName}" already exists in ${dev ? KEYSTORES_DIR : DEV_KEYSTORES_DIR}. Pick another --name so --dev never shadows prod.`,
    );
  }
  if (existsSync(keystorePath(keyName, dev)) && !force) {
    fail(
      `Keystore "${keyName}" already exists in ${dev ? DEV_KEYSTORES_DIR : KEYSTORES_DIR}. Pass --force to overwrite it (every project using it is affected).`,
    );
  }
  mkdirSync(dev ? DEV_KEYSTORES_DIR : KEYSTORES_DIR, { recursive: true });
  return { keyName, dev, force };
};

/** Prints how to deploy with a keystore other than the default one. */
export const printDeployHint = keyName => {
  if (isSameKeyName(keyName, DEFAULT_DEPLOYER_KEY)) return;
  const account = isSameKeyName(keyName, DEV_DEPLOYER_KEY) ? "dev" : keyName;
  console.log(
    `👉 Deploy with it: DEPLOYER_ACCOUNT=${account} yarn deploy --network <network> (or set DEPLOYER_ACCOUNT=${account} in packages/foundry/.env)`,
  );
};
