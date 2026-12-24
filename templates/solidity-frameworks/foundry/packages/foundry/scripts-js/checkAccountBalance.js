import { listKeystores } from "./listKeystores.js";
import { execSync } from "child_process";
import dotenv from "dotenv";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { toString } from "qrcode";
import { readFileSync } from "fs";
import { parse } from "toml";
import { createPublicClient, formatEther, http } from "viem";

// Load environment variables
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
dotenv.config({ path: join(__dirname, "..", ".env") });

const ALCHEMY_API_KEY = process.env.ALCHEMY_API_KEY || "alch_POFG1pxL3l8M1WB7WHNS-";

async function getBalanceForEachNetwork(address) {
  try {
    // Read the foundry.toml file
    const foundryTomlPath = join(__dirname, "..", "foundry.toml");
    const tomlString = readFileSync(foundryTomlPath, "utf-8");

    // Parse the tomlString to get the JS object representation
    const parsedToml = parse(tomlString);

    // Extract rpc_endpoints from parsedToml
    const rpcEndpoints = parsedToml.rpc_endpoints;

    // Replace placeholders in the rpc_endpoints section
    function replaceENVAlchemyKey(input) {
      return input.replace("${ALCHEMY_API_KEY}", ALCHEMY_API_KEY);
    }

    console.log(await toString(address, { type: "terminal", small: true }));
    console.log(`\n📊 Address: ${address}`);

    for (const networkName in rpcEndpoints) {
      const networkUrl = replaceENVAlchemyKey(rpcEndpoints[networkName]);
      console.log(`\n--${networkName}-- 📡`);

      try {
        const client = createPublicClient({ transport: http(networkUrl, { retryCount: 0 }) });

        // Get balance and format it
        const balance = await client.getBalance({ address });
        const formattedBalance = +formatEther(balance);

        console.log("   Balance:", formattedBalance);
        console.log("   Nonce:", await client.getTransactionCount({ address }));
      } catch (e) {
        // viem errors: HTTP failures carry a status, RPC/network errors carry a one-line reason in details
        const reason = e.status ? `HTTP ${e.status}` : (e.details || e.shortMessage || e.message).split("\n")[0];
        console.log(`   ❌ Can't connect to network ${networkName}: ${reason}`);
      }
    }
  } catch (error) {
    console.error("Error reading foundry.toml:", error);
  }
}

async function checkAccountBalance() {
  try {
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
    const addressCommand = `cast wallet address --account ${selectedKeystore}`;

    let address;
    try {
      address = execSync(addressCommand).toString().trim();
      console.log("\n💰 Checking balances across networks...");
      console.log("\n");
      await getBalanceForEachNetwork(address);
    } catch (error) {
      console.error(`❌ Error getting address: ${error.message}`);
      process.exit(1);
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
