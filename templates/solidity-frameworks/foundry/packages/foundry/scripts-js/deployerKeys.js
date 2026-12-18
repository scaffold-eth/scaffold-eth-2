import { spawn } from "child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from "fs";
import { homedir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { parse } from "toml";
import { createPublicClient, http } from "viem";
import * as chains from "viem/chains";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const KEYSTORES_DIR = join(homedir(), ".foundry", "keystores");

// Anvil's prefunded account, only for localhost (password "localhost", see Makefile)
export const LOCALHOST_KEYSTORE = "scaffold-eth-default";

// Optional testnet-only deployer (`yarn generate --testnet`). Its password is known on purpose, so testnet
// deploys don't ask for one: anything running as your user (coding agents included) can use this key.
// It is used only on testnets and must hold testnet funds only.
export const TESTNET_KEYSTORE = "scaffold-eth-testnet";
export const TESTNET_KEYSTORE_PASSWORD = "scaffold-eth-testnet";

const RESERVED_KEYSTORES = [LOCALHOST_KEYSTORE, TESTNET_KEYSTORE];

// Lowercased: macOS and Windows file systems ignore case, so "Scaffold-Eth-Testnet" is the same keystore
export const isReservedKeystore = name => RESERVED_KEYSTORES.includes(name.toLowerCase());

export const isTestnetKeystore = name => name.toLowerCase() === TESTNET_KEYSTORE;

/**
 * Wallets from `cast wallet new --json`: a plain array up to cast 1.5, then wrapped in an envelope
 * (`{ "schema_version": 1, "success": true, "data": [...] }`). Empty if the output can't be parsed.
 */
export const parseCastWallets = stdout => {
  try {
    const parsed = JSON.parse(stdout);
    const wallets = Array.isArray(parsed) ? parsed : parsed?.data;
    return Array.isArray(wallets) ? wallets : [];
  } catch {
    return [];
  }
};

/** `cast wallet new <dir>` needs the keystores directory to exist (it doesn't on a fresh machine). */
export const ensureKeystoresDir = () => mkdirSync(KEYSTORES_DIR, { recursive: true });

/**
 * Creates the testnet keystore in a temporary directory with `createKeystore(dir)` (returns true on success),
 * then moves it over the existing one. If it fails or is interrupted, the existing testnet keystore is untouched.
 */
export const writeTestnetKeystore = async createKeystore => {
  ensureKeystoresDir();
  // Outside KEYSTORES_DIR, so a leftover never shows up as a keystore
  const tempDir = mkdtempSync(join(KEYSTORES_DIR, "..", ".scaffold-eth-testnet-"));
  // Ctrl+C reaches cast too: keep node alive to clean up after it exits
  const ignoreInterrupt = () => {};
  process.on("SIGINT", ignoreInterrupt);
  try {
    const created = await createKeystore(tempDir);
    if (created) renameSync(join(tempDir, TESTNET_KEYSTORE), join(KEYSTORES_DIR, TESTNET_KEYSTORE));
    return created;
  } finally {
    process.off("SIGINT", ignoreInterrupt);
    rmSync(tempDir, { recursive: true, force: true });
  }
};

export const keystoreExists = name => existsSync(join(KEYSTORES_DIR, name));

/**
 * Creates a new password-protected keystore `name` with `cast wallet new <dir> <name>`: cast generates the key,
 * asks for the password and writes the keystore itself, so the private key never shows up in argv or our output.
 * Returns the name it was saved under, or exits with the reason.
 */
export const createPasswordKeystore = async rawName => {
  const name = rawName.trim();
  if (!name) {
    console.error("\n❌ The keystore name can't be empty");
    process.exit(1);
  }
  // scaffold-eth-default (localhost) and scaffold-eth-testnet (`--testnet`) are reserved
  if (isReservedKeystore(name)) {
    console.error(`\n❌ '${name}' is reserved. Use \`yarn generate --testnet\` for the testnet keystore.`);
    process.exit(1);
  }
  // Not a path, and not a flag: cast would read `--unsafe-password=x` or `--json` as options
  if (!/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(name)) {
    console.error(`\n❌ '${name}' is not a valid keystore name: use letters, numbers, - or _ (not starting with -)`);
    process.exit(1);
  }
  // cast < 1.8 would silently overwrite it, newer cast asks (case-insensitive file systems included)
  if (keystoreExists(name)) {
    console.error(`\n❌ Keystore '${name}' already exists in ~/.foundry/keystores. Pick another name.`);
    process.exit(1);
  }

  ensureKeystoresDir();
  console.log("\n🔑 Generating new wallet (choose a password for the keystore)...");
  const code = await new Promise(resolve => {
    const child = spawn("cast", ["wallet", "new", KEYSTORES_DIR, name], { stdio: "inherit" });
    // e.g. cast is not installed
    child.on("error", error => {
      console.error(`\n❌ Couldn't run cast: ${error.message}`);
      resolve(1);
    });
    child.on("close", resolve);
  });
  if (code !== 0) {
    console.error(code == null ? "\n❌ Cancelled." : `\n❌ Error creating keystore '${name}'`);
    process.exit(1);
  }
  return name;
};

/** Password-protected keystores the user created (everything but the localhost and testnet ones). */
export const listUserKeystores = () =>
  existsSync(KEYSTORES_DIR) ? readdirSync(KEYSTORES_DIR).filter(name => !isReservedKeystore(name)) : [];

/** The URL of an rpc_endpoints entry: a string, or a table like `{ endpoint = "...", retries = 3 }`. */
const endpointUrl = value => (typeof value === "string" ? value : (value?.endpoint ?? value?.url));

/** RPC endpoints from foundry.toml, with `${VAR}` replaced from the environment like forge does. */
export const getRpcEndpoints = () => {
  const parsed = parse(readFileSync(join(__dirname, "..", "foundry.toml"), "utf-8"));
  return Object.fromEntries(
    Object.entries(parsed.rpc_endpoints ?? {})
      .map(([name, value]) => [name, endpointUrl(value)])
      .filter(([, url]) => typeof url === "string")
      .map(([name, url]) => [name, url.replace(/\$\{(\w+)\}/g, (_, variable) => process.env[variable] ?? "")]),
  );
};

/**
 * A chain is a testnet only if viem knows its chain ID and every viem chain with that ID is marked `testnet`.
 * Unknown chains count as mainnet, so a password-protected key is never swapped for the testnet one by mistake.
 */
export const tierFromChainId = chainId => {
  const matches = Object.values(chains).filter(chain => chain?.id === chainId);
  return matches.length > 0 && matches.every(chain => chain.testnet === true) ? "testnet" : "mainnet";
};

export const getChainId = async url => {
  if (!url) return undefined;
  try {
    const client = createPublicClient({ transport: http(url, { retryCount: 0, timeout: 10_000 }) });
    return await client.getChainId();
  } catch {
    return undefined;
  }
};

/**
 * Tier of a foundry.toml network, from the chain ID its RPC reports. Mainnet if it can't be reached
 * (`chainId` is then undefined).
 */
export const getNetworkTier = async network => {
  const chainId = await getChainId(getRpcEndpoints()[network]);
  return { chainId, tier: chainId === undefined ? "mainnet" : tierFromChainId(chainId) };
};

export const hasTerminal = () => Boolean(process.stdin.isTTY);

/** The yarn command the user ran, rebuilt from the yarn script name and its arguments. */
export const userCommand = () => ["yarn", process.env.npm_lifecycle_event, ...process.argv.slice(2)].join(" ");

/**
 * `testnet`: the network is a testnet, so the message also offers the testnet keystore: how to create it, or,
 * when `testnetDeployCommand` is given (it already exists), the command that deploys with it.
 */
export const noTerminalMessage = ({ command = userCommand(), testnet = false, testnetDeployCommand } = {}) => {
  const lines = [
    "🔒 This command needs an interactive terminal (to pick a keystore or type its password), and there is none.",
    "",
    "Next steps:",
    `  - Ask the user to run this in their own terminal: ${command}`,
  ];
  if (testnet && testnetDeployCommand) {
    lines.push(
      `  - Or deploy with the testnet keystore "${TESTNET_KEYSTORE}", which needs no password: ${testnetDeployCommand}`,
    );
  } else if (testnet) {
    lines.push(
      "  - Or, to deploy to testnets without a password, the user can create a separate testnet key once: yarn generate --testnet",
      `    (keystore "${TESTNET_KEYSTORE}" with a known password, used only on testnets; fund it with testnet ETH only)`,
    );
  }
  return lines.join("\n");
};

export const warnTestnetKeyIsUnlocked = () => {
  console.warn(
    `⚠️ The "${TESTNET_KEYSTORE}" keystore uses a known password, so any program running as your user (coding agents\n` +
      "   included) can deploy with it. It is used only on testnets: fund it with testnet ETH only, and never reuse a\n" +
      "   key that holds real funds.\n",
  );
};

/** Parses boolean flags (e.g. `--testnet`, `--force`) and `--help`, leaving positional arguments. */
export const parseBooleanFlags = (flags, usage) => {
  const options = {};
  const positionals = [];
  for (const arg of process.argv.slice(2)) {
    if (arg === "--help" || arg === "-h") {
      console.log(usage);
      process.exit(0);
    }
    if (arg.startsWith("-")) {
      const name = arg.replace(/^--/, "");
      if (!flags.includes(name)) {
        console.error(`🚫️ Unknown argument \`${arg}\`\n${usage}`);
        process.exit(1);
      }
      options[name] = true;
    } else {
      positionals.push(arg);
    }
  }
  return { options, positionals };
};
