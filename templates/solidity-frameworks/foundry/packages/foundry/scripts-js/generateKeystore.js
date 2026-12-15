import { spawnSync, spawn } from "child_process";
import { renameSync, rmSync } from "fs";
import { join } from "path";
import readline from "readline";
import { fileURLToPath } from "url";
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

const USAGE = `
Usage: yarn generate [--testnet] [--force]
Options:
  --testnet   Create the testnet-only deployer keystore "${TESTNET_KEYSTORE}" (known password, no prompts).
              Testnet deploys use it instead of asking for a keystore; mainnets never do.
  --force     With --testnet, replace an existing "${TESTNET_KEYSTORE}" keystore
  --help, -h  Show this help message
`;

/**
 * Creates the testnet keystore with its known password. No prompts, so it also works without a terminal.
 * The private key goes straight from `cast wallet new` into the keystore file, never through argv.
 */
function createTestnetKeystore(force) {
  const keystorePath = join(KEYSTORES_DIR, TESTNET_KEYSTORE);
  const backupPath = `${keystorePath}.backup`;
  if (keystoreExists(TESTNET_KEYSTORE)) {
    if (!force) {
      console.error(
        `⚠️ Testnet keystore "${TESTNET_KEYSTORE}" already exists.\n\n` +
          "Next steps:\n" +
          "  - Use it as-is: run `yarn account` to view its address and balances\n" +
          "  - Replace it: run `yarn generate --testnet --force` (back it up first with `yarn account:reveal-pk --testnet`)",
      );
      process.exit(1);
    }
    renameSync(keystorePath, backupPath);
  }

  warnTestnetKeyIsUnlocked();
  console.log("🔑 Generating new testnet wallet...");
  const result = spawnSync(
    "cast",
    ["wallet", "new", KEYSTORES_DIR, TESTNET_KEYSTORE, "--unsafe-password", TESTNET_KEYSTORE_PASSWORD],
    { encoding: "utf-8" },
  );
  if (result.error || result.status !== 0) {
    if (force) renameSync(backupPath, keystorePath);
    console.error("\n❌ Error generating testnet wallet:", result.stderr || result.error);
    process.exit(1);
  }
  if (force) rmSync(backupPath, { force: true });

  const address = result.stdout.match(/Address:\s*(0x[0-9a-fA-F]{40})/)?.[1];
  console.log(`\n🪄 Generated testnet wallet address: ${address}`);
  console.log("\nTestnet deploys now use this keystore without asking for a password. Fund it with testnet ETH.");
}

async function createKeystore() {
  if (!hasTerminal()) {
    console.error(noTerminalMessage());
    process.exit(1);
  }

  // Create readline interface
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    // Generate a new wallet
    console.log("\n🔑 Generating new wallet...");
    const newWalletResult = spawnSync("cast", ["wallet", "new"], {
      encoding: "utf-8",
    });

    if (newWalletResult.error || newWalletResult.status !== 0) {
      console.error("\n❌ Error generating new wallet:", newWalletResult.stderr || newWalletResult.error);
      process.exit(1);
    }

    const privateKey = newWalletResult.stdout
      .split("\n")
      .find(line => line.includes("Private key:"))
      ?.split(":")[1]
      ?.trim();

    if (!privateKey) {
      console.error("\n❌ Could not extract private key from output");
      process.exit(1);
    }

    const keystoreName = await new Promise(resolve => {
      rl.question("\nEnter name for new keystore: ", resolve);
    });

    if (isReservedKeystore(keystoreName.trim())) {
      console.error(
        `\n❌ '${keystoreName.trim()}' is reserved. Use \`yarn generate --testnet\` for the testnet keystore.`,
      );
      process.exit(1);
    }

    // Close readline before spawning process with inherited stdio
    rl.close();

    return new Promise((resolve, reject) => {
      const importProcess = spawn("cast", ["wallet", "import", keystoreName, "--private-key", privateKey], {
        stdio: "inherit",
      });

      importProcess.on("close", code => {
        if (code === 0) {
          console.log("\n💰 Fund the address and re-run the deploy command to use this keystore.");
          console.log(
            `\nTIP: Use \`yarn account\` and select \`${keystoreName}\` keystore to check if the address is funded.`,
          );
          process.exit(0);
        } else {
          console.error("\n❌ Error importing keystore");
          reject(new Error("Import failed"));
        }
      });
    });
  } catch (error) {
    console.error("\n❌ Error creating keystore:", error);
    process.exit(1);
  } finally {
    // Ensure readline is closed
    if (rl) rl.close();
  }
}

// Run the function if this script is called directly
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { options } = parseBooleanFlags(["testnet", "force"], USAGE);
  if (options.testnet) {
    createTestnetKeystore(Boolean(options.force));
    process.exit(0);
  }
  if (options.force) {
    console.error("🚫️ `--force` is only supported with `--testnet`");
    process.exit(1);
  }
  createKeystore()
    .then(() => {
      process.exit(0);
    })
    .catch(error => {
      console.error(error);
      process.exit(1);
    });
}

export { createKeystore };
