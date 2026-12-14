import { ethers } from "ethers";
import QRCode from "qrcode";
import { DEPLOYER_KEY, getHre, parseKeystoreArgs, readDeployerKey } from "./keystoreHelpers.js";

async function main() {
  parseKeystoreArgs("yarn account");

  const { privateKey } = await readDeployerKey();
  let address: string;
  try {
    address = new ethers.Wallet(privateKey.trim()).address;
  } catch {
    console.error(`❌ Invalid private key stored under "${DEPLOYER_KEY}". Expected a 32-byte hex private key.`);
    process.exit(1);
  }
  console.log("\n" + (await QRCode.toString(address, { type: "terminal", small: true })));
  console.log("Public address:", address, "\n");

  // Balance on each network
  const availableNetworks = (await getHre()).config.networks;
  for (const networkName in availableNetworks) {
    try {
      const network = availableNetworks[networkName];
      if (!("url" in network)) continue;
      const url = await network.url.getUrl();
      const provider = new ethers.JsonRpcProvider(url);
      await provider._detectNetwork();
      const balance = await provider.getBalance(address);
      console.log("--", networkName, "-- 📡");
      console.log("   balance:", +ethers.formatEther(balance));
      console.log("   nonce:", +(await provider.getTransactionCount(address)));
    } catch {
      console.log("Can't connect to network", networkName);
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
