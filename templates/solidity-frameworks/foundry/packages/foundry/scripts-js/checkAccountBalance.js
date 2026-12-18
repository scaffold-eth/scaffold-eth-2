import { listKeystores } from "./listKeystores.js";
import { spawnSync } from "child_process";
import dotenv from "dotenv";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { toString } from "qrcode";
import { createPublicClient, formatEther, http } from "viem";
import {
  TESTNET_KEYSTORE,
  TESTNET_KEYSTORE_PASSWORD,
  getRpcEndpoints,
  hasTerminal,
  keystoreExists,
  listUserKeystores,
  tierFromChainId,
} from "./deployerKeys.js";

// Load environment variables
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
dotenv.config({ path: join(__dirname, "..", ".env") });

// Default Alchemy key for the ${ALCHEMY_API_KEY} placeholders in foundry.toml
process.env.ALCHEMY_API_KEY ||= "IZYEU2cWBgnFmgiTAgpWD";

/** Prints the QR code, address and balances, on testnets only when `testnetsOnly` is set. */
async function getBalanceForEachNetwork(address, label, { testnetsOnly = false } = {}) {
  try {
    const rpcEndpoints = getRpcEndpoints();

    console.log(await toString(address, { type: "terminal", small: true }));
    console.log(`\n📊 ${label}: ${address}`);

    for (const networkName in rpcEndpoints) {
      try {
        const client = createPublicClient({ transport: http(rpcEndpoints[networkName], { retryCount: 0 }) });
        const tier = tierFromChainId(await client.getChainId());
        if (testnetsOnly && tier !== "testnet") continue;

        console.log(`\n--${networkName}--${tier === "testnet" ? " (testnet)" : ""} 📡`);

        // Get balance and format it
        const balance = await client.getBalance({ address });
        const formattedBalance = +formatEther(balance);

        console.log("   Balance:", formattedBalance);
        console.log("   Nonce:", await client.getTransactionCount({ address }));
      } catch (e) {
        // Unreachable networks have no known tier: only list them for the password-protected keystore
        if (testnetsOnly) continue;
        // viem errors: HTTP failures carry a status, RPC/network errors carry a one-line reason in details
        const reason = e.status ? `HTTP ${e.status}` : (e.details || e.shortMessage || e.message).split("\n")[0];
        console.log(`\n--${networkName}-- 📡\n   ❌ Can't connect to network ${networkName}: ${reason}`);
      }
    }
  } catch (error) {
    console.error("Error reading foundry.toml:", error);
  }
}

/** Address of a keystore, via cast (prompts for the password unless one is given). */
function getKeystoreAddress(keystore, password) {
  const args = ["wallet", "address", "--account", keystore];
  if (password) args.push("--password", password);
  const result = spawnSync("cast", args, { encoding: "utf-8", stdio: ["inherit", "pipe", "pipe"] });
  if (result.error || result.status !== 0) {
    console.error(`❌ Error getting address: ${(result.stderr || result.error?.message || "").trim()}`);
    process.exit(1);
  }
  return result.stdout.trim();
}

async function checkAccountBalance() {
  try {
    const userKeystores = listUserKeystores();
    const hasTestnetKeystore = keystoreExists(TESTNET_KEYSTORE);

    if (userKeystores.length === 0 && !hasTestnetKeystore) {
      console.error("\n❌ No keystores found in ~/.foundry/keystores, please create a new keystore by running:");
      console.log("\n\tyarn generate\n");
      process.exit(1);
    }

    if (userKeystores.length > 0 && !hasTerminal()) {
      console.log(
        "🔒 Skipping password-protected keystores: there is no interactive terminal. Run `yarn account` in a terminal to see them.",
      );
    } else if (userKeystores.length > 0) {
      // Step 1: List accounts and let user select one
      console.log("📋 Listing available accounts...");
      const selectedKeystore = await listKeystores(
        "Select a keystore to display its balance (enter the number, e.g., 1): ",
      );

      if (!selectedKeystore) {
        console.error("❌ No keystore selected");
        process.exit(1);
      }

      // Step 2: Get the address of the selected account
      console.log(`\n🔍 Getting address for keystore: ${selectedKeystore}`);
      const address = getKeystoreAddress(selectedKeystore);
      console.log("\n💰 Checking balances across networks...");
      console.log("\n");
      await getBalanceForEachNetwork(address, `Address (${selectedKeystore}, all live networks)`);
    }

    if (hasTestnetKeystore) {
      const address = getKeystoreAddress(TESTNET_KEYSTORE, TESTNET_KEYSTORE_PASSWORD);
      console.log(`\n💰 Checking testnet balances of the testnet keystore (${TESTNET_KEYSTORE})...\n`);
      await getBalanceForEachNetwork(address, `Testnet address (${TESTNET_KEYSTORE}, no password, testnets only)`, {
        testnetsOnly: true,
      });
    }
  } catch (error) {
    console.error(`\n❌ Error: ${error.message}`);
    process.exit(1);
  }
}

// Run the function if this script is called directly
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  checkAccountBalance().catch(error => {
    console.error(error);
    process.exit(1);
  });
}

export { checkAccountBalance };
