import { spawnSync } from "child_process";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { toString } from "qrcode";
import { readFileSync } from "fs";
import { parse } from "toml";
import { createPublicClient, formatEther, http } from "viem";
import {
  cleanFoundryEnv,
  keystorePath,
  parseKeystoreArgs,
  readDevPasswordFile,
  requireInteractiveTty,
} from "./keystoreHelpers.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

const ALCHEMY_API_KEY = process.env.ALCHEMY_API_KEY || "IZYEU2cWBgnFmgiTAgpWD";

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

const { keyName, dev } = parseKeystoreArgs("yarn account [--dev] [--name <NAME>]");
if (!dev) requireInteractiveTty(`Reading production keystore "${keyName}"`, ["ETH_PASSWORD"]);

// Prod keystores ask for their password in the terminal; dev keystores read the dev password file.
const walletArgs = dev
  ? ["--keystore", keystorePath(keyName, true), "--password-file", readDevPasswordFile()]
  : ["--account", keyName];
const result = spawnSync("cast", ["wallet", "address", ...walletArgs], {
  stdio: ["inherit", "pipe", "inherit"],
  encoding: "utf-8",
  env: cleanFoundryEnv(),
});
if (result.status !== 0) {
  console.error(`❌ Couldn't read keystore "${keyName}". Wrong password, or no terminal to type it in?`);
  process.exit(1);
}

console.log(`\n🔐 Keystore: ${keyName}`);
await getBalanceForEachNetwork(result.stdout.trim());
