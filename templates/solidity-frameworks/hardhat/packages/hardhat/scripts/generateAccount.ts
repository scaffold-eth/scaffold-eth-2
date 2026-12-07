import { ethers } from "ethers";
import { parseKeystoreArgs, printDeployHint, setKeystoreSecret } from "./keystoreHelpers.js";

async function main() {
  const { keyName, dev, force } = parseKeystoreArgs("yarn generate [--dev] [--name <KEY_NAME>] [--force]", {
    write: true,
  });

  console.log("👛 Generating new Wallet\n");
  const wallet = ethers.Wallet.createRandom();

  if (!(await setKeystoreSecret(keyName, wallet.privateKey, dev, force))) return;

  console.log("\n🪄 Generated wallet address:", wallet.address);
  console.log(`🔐 Saved as "${keyName}" in Hardhat's ${dev ? "development" : "production"} keystore`);
  printDeployHint(keyName);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
