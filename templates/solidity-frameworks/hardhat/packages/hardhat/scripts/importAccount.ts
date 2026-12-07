import { ethers } from "ethers";
import { getHre, parseKeystoreArgs, printDeployHint, setKeystoreSecret } from "./keystoreHelpers.js";

async function main() {
  const { keyName, dev, force } = parseKeystoreArgs("yarn account:import [--dev] [--name <KEY_NAME>] [--force]", {
    write: true,
  });

  console.log("👛 Importing Wallet\n");
  const hre = await getHre();
  // A closed prompt (e.g. no interactive terminal) counts as an empty key
  const privateKey = await hre.interruptions
    .requestSecretInput("scaffold-eth", "Paste your private key")
    .catch(() => "");

  let wallet: ethers.Wallet;
  try {
    wallet = new ethers.Wallet(privateKey.trim());
  } catch {
    console.error("\n❌ Invalid or missing private key.");
    process.exitCode = 1;
    return;
  }

  if (!(await setKeystoreSecret(keyName, wallet.privateKey, dev, force))) return;

  console.log("\n🪄 Imported wallet address:", wallet.address);
  console.log(`🔐 Saved as "${keyName}" in Hardhat's ${dev ? "development" : "production"} keystore`);
  printDeployHint(keyName);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
