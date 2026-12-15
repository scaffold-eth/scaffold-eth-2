import { spawn } from "child_process";
import { existsSync, renameSync, rmSync } from "fs";
import { join } from "path";
import { createInterface } from "readline";
import { config } from "dotenv";
import { stdin as input, stdout as output } from "process";
import {
  KEYSTORES_DIR,
  TESTNET_KEYSTORE,
  TESTNET_KEYSTORE_PASSWORD,
  hasTerminal,
  isReservedKeystore,
  keystoreExists,
  noTerminalMessage,
  parseBooleanFlags,
  warnTestnetKeyIsUnlocked,
} from "./deployerKeys.js";
config();

const USAGE = `
Usage: yarn account:import [account-name] [--testnet] [--force]
Options:
  --testnet   Import into the testnet-only deployer keystore "${TESTNET_KEYSTORE}" (known password).
              Testnet deploys use it instead of asking for a keystore; mainnets never do.
  --force     With --testnet, replace an existing "${TESTNET_KEYSTORE}" keystore
  --help, -h  Show this help message
`;

/**
 * Prompts the user for input with the given question
 * @param {string} question - The question to ask the user
 * @returns {Promise<string>} - The user's response
 */
function prompt(question) {
  const rl = createInterface({
    input,
    output,
  });

  return new Promise(resolve => {
    rl.question(question, answer => {
      rl.close();
      resolve(answer);
    });
  });
}

/**
 * Main function to import an account
 */
async function importAccount() {
  try {
    const { options, positionals } = parseBooleanFlags(["testnet", "force"], USAGE);
    // cast reads the private key from the terminal
    if (!hasTerminal()) {
      console.error(noTerminalMessage());
      process.exit(1);
    }
    if (options.force && !options.testnet) {
      console.error("🚫️ `--force` is only supported with `--testnet`");
      process.exit(1);
    }
    if (options.testnet) {
      if (positionals.length > 0) {
        console.error(`🚫️ \`--testnet\` always imports into "${TESTNET_KEYSTORE}": don't pass an account name`);
        process.exit(1);
      }
      return importTestnetAccount(Boolean(options.force));
    }

    // Get account name from command line args or prompt user
    let accountName = positionals[0];
    if (!accountName) {
      accountName = await prompt("\nEnter account name (e.g., my-keystore): ");

      if (!accountName.trim()) {
        console.error("\n❌ Account name cannot be empty");
        process.exit(1);
      }
    }

    // scaffold-eth-default (localhost) and scaffold-eth-testnet (`--testnet`) are reserved
    if (isReservedKeystore(accountName)) {
      console.error(
        `\n❌ Cannot use '${accountName}' as account name. It is reserved (use \`yarn account:import --testnet\` for the testnet keystore).`,
      );
      process.exit(1);
    }

    const importProcess = spawn("cast", ["wallet", "import", accountName, "--interactive"], {
      stdio: "inherit",
      shell: true,
      cwd: process.cwd(),
    });

    // Handle process completion
    importProcess.on("close", code => {
      if (code === 0) {
        process.exit(0);
      } else {
        console.error(`\n❌ Failed to import account. Error code: ${code}`);
        process.exit(1);
      }
    });
  } catch (error) {
    console.error("\n❌ Error importing account:", error);
    process.exit(1);
  }
}

/**
 * Imports a private key (typed into cast's hidden prompt) into the testnet keystore with its known password.
 * With --force an existing testnet keystore is set aside, and restored if the import fails.
 */
function importTestnetAccount(force) {
  const keystorePath = join(KEYSTORES_DIR, TESTNET_KEYSTORE);
  const backupPath = `${keystorePath}.backup`;
  if (keystoreExists(TESTNET_KEYSTORE)) {
    if (!force) {
      console.error(
        `⚠️ Testnet keystore "${TESTNET_KEYSTORE}" already exists.\n\n` +
          "Next steps:\n" +
          "  - Use it as-is: run `yarn account` to view its address and balances\n" +
          "  - Replace it: run `yarn account:import --testnet --force` (back it up first with `yarn account:reveal-pk --testnet`)",
      );
      process.exit(1);
    }
    renameSync(keystorePath, backupPath);
  }

  warnTestnetKeyIsUnlocked();
  const importProcess = spawn(
    "cast",
    ["wallet", "import", TESTNET_KEYSTORE, "--interactive", "--unsafe-password", TESTNET_KEYSTORE_PASSWORD],
    { stdio: "inherit" },
  );
  importProcess.on("close", code => {
    if (code === 0) {
      if (existsSync(backupPath)) rmSync(backupPath);
      console.log("\nTestnet deploys now use this keystore without asking for a password.");
      process.exit(0);
    }
    if (existsSync(backupPath)) renameSync(backupPath, keystorePath);
    console.error(`\n❌ Failed to import testnet account. Error code: ${code}`);
    process.exit(1);
  });
}

// Run the import function
importAccount().catch(error => {
  console.error("\n❌ Unexpected error:", error);
  process.exit(1);
});
