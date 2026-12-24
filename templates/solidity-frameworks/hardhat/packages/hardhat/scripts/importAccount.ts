import { ethers } from "ethers";
import { assertKeyCanBeWritten, getHre, parseKeystoreArgs, setKeystoreSecret } from "./keystoreHelpers.js";

async function main() {
  const { force } = parseKeystoreArgs("yarn account:import [--force]", { write: true });
  if (!(await assertKeyCanBeWritten(force, "yarn account:import"))) return;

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

  if (!(await setKeystoreSecret(wallet.privateKey, force))) return;

  console.log("\n🪄 Imported wallet address:", wallet.address);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
