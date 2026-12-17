import { spawnSync } from "child_process";
import readline from "readline";
import { fileURLToPath } from "url";
import {
  TESTNET_KEYSTORE,
  TESTNET_KEYSTORE_PASSWORD,
  hasTerminal,
  keystoreExists,
  noTerminalMessage,
  parseCastWallets,
  parseBooleanFlags,
  warnTestnetKeyIsUnlocked,
  writeTestnetKeystore,
  createPasswordKeystore,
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
async function createTestnetKeystore(force) {
  if (keystoreExists(TESTNET_KEYSTORE) && !force) {
    console.error(
      `⚠️ Testnet keystore "${TESTNET_KEYSTORE}" already exists.\n\n` +
        "Next steps:\n" +
        "  - Use it as-is: run `yarn account` to view its address and balances\n" +
        "  - Replace it: run `yarn generate --testnet --force` (back it up first with `yarn account:reveal-pk --testnet`)",
    );
    process.exit(1);
  }

  warnTestnetKeyIsUnlocked();
  console.log("🔑 Generating new testnet wallet...");
  let result;
  let address;
  const created = await writeTestnetKeystore(dir => {
    result = spawnSync(
      "cast",
      ["wallet", "new", dir, TESTNET_KEYSTORE, "--unsafe-password", TESTNET_KEYSTORE_PASSWORD, "--json"],
      { encoding: "utf-8" },
    );
    if (result.error || result.status !== 0) return false;
    // JSON, because cast versions differ in which lines go to stdout and stderr.
    // If it can't be read, the keystore was still written: only the address is missing from the message.
    address = parseCastWallets(result.stdout)[0]?.address;
    return true;
  });
  if (!created) {
    console.error("\n❌ Error generating testnet wallet:", result.stderr || result.error);
    process.exit(1);
  }

  console.log(
    address
      ? `\n🪄 Generated testnet wallet address: ${address}`
      : "\n🪄 Generated the testnet wallet (run `yarn account` to see its address)",
  );
  console.log("\nTestnet deploys now use this keystore without asking for a password. Fund it with testnet ETH.");
}

async function createKeystore() {
  if (!hasTerminal()) {
    console.error(noTerminalMessage());
    process.exit(1);
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const keystoreName = await new Promise(resolve => rl.question("\nEnter name for new keystore: ", resolve));
  // Close readline before cast reads the password from the terminal
  rl.close();

  console.log("\n🔑 Generating new wallet (choose a password for the keystore)...");
  const name = await createPasswordKeystore(keystoreName);
  console.log("\n💰 Fund the address and re-run the deploy command to use this keystore.");
  console.log(`\nTIP: Use \`yarn account\` and select \`${name}\` keystore to check if the address is funded.`);
}

// Run the function if this script is called directly
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { options } = parseBooleanFlags(["testnet", "force"], USAGE);
  if (options.testnet) {
    await createTestnetKeystore(Boolean(options.force));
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
