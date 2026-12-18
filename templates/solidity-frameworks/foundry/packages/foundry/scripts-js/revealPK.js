import { listKeystores } from "./listKeystores.js";
import { execFileSync } from "child_process";
import { TESTNET_KEYSTORE, TESTNET_KEYSTORE_PASSWORD, keystoreExists, parseBooleanFlags } from "./deployerKeys.js";

const USAGE = `
Usage: yarn account:reveal-pk [--testnet]
Options:
  --testnet   Reveal the private key of the testnet keystore "${TESTNET_KEYSTORE}" (no password needed)
  --help, -h  Show this help message
`;

async function revealPk() {
  try {
    const { options } = parseBooleanFlags(["testnet"], USAGE);
    console.log("👀 This will reveal your private key on the console.");

    if (options.testnet && !keystoreExists(TESTNET_KEYSTORE)) {
      console.error(`\n❌ No testnet keystore found ("${TESTNET_KEYSTORE}"). Create one with: yarn generate --testnet`);
      process.exit(1);
    }

    const selectedKeystore = options.testnet
      ? TESTNET_KEYSTORE
      : await listKeystores("Select a keystore to reveal its private key (enter the number, e.g., 1): ");

    if (!selectedKeystore) {
      console.error("❌ No keystore selected");
      process.exit(1);
    }

    try {
      const args = ["wallet", "decrypt-keystore", selectedKeystore];
      if (options.testnet) args.push("--unsafe-password", TESTNET_KEYSTORE_PASSWORD);

      const revealPKResult = execFileSync("cast", args).toString().trim();

      console.log(`\n🔑 ${revealPKResult}`);
    } catch (error) {
      console.error("\n❌ Failed to decrypt keystore. Wrong password?");
      process.exit(1);
    }
  } catch (error) {
    console.error("\n❌ Error revealing private key:");
    console.error(error.message);
    process.exit(1);
  }
}

revealPk().catch(error => {
  console.error("\n❌ Unexpected error:", error);
  process.exit(1);
});
