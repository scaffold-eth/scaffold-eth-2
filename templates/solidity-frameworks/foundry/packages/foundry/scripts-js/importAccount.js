import { spawn } from "child_process";
import { createInterface } from "readline";
import { config } from "dotenv";
import { stdin as input, stdout as output } from "process";
import {
  TESTNET_KEYSTORE,
  TESTNET_KEYSTORE_PASSWORD,
  ensureKeystoresDir,
  hasTerminal,
  isReservedKeystore,
  keystoreExists,
  noTerminalMessage,
  parseBooleanFlags,
  warnTestnetKeyIsUnlocked,
  writeTestnetKeystore,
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

    ensureKeystoresDir();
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
 * With --force the new keystore replaces the existing one only once the import succeeds.
 */
async function importTestnetAccount(force) {
  if (keystoreExists(TESTNET_KEYSTORE) && !force) {
    console.error(
      `⚠️ Testnet keystore "${TESTNET_KEYSTORE}" already exists.\n\n` +
        "Next steps:\n" +
        "  - Use it as-is: run `yarn account` to view its address and balances\n" +
        "  - Replace it: run `yarn account:import --testnet --force` (back it up first with `yarn account:reveal-pk --testnet`)",
    );
    process.exit(1);
  }

  warnTestnetKeyIsUnlocked();
  let exitCode;
  const imported = await writeTestnetKeystore(
    dir =>
      new Promise(resolve => {
        const importProcess = spawn(
          "cast",
          [
            "wallet",
            "import",
            TESTNET_KEYSTORE,
            "--interactive",
            "--unsafe-password",
            TESTNET_KEYSTORE_PASSWORD,
            "--keystore-dir",
            dir,
          ],
          { stdio: "inherit" },
        );
        importProcess.on("error", () => resolve(false));
        importProcess.on("close", code => {
          exitCode = code;
          resolve(code === 0);
        });
      }),
  );
  if (!imported) {
    console.error(
      exitCode == null ? "\n❌ Import cancelled." : `\n❌ Failed to import testnet account. Error code: ${exitCode}`,
    );
    process.exit(1);
  }
  console.log("\nTestnet deploys now use this keystore without asking for a password.");
  process.exit(0);
}

// Run the import function
importAccount().catch(error => {
  console.error("\n❌ Unexpected error:", error);
  process.exit(1);
});
