import { ethers } from "ethers";
import {
  assertKeyCanBeWritten,
  getHre,
  parseKeystoreArgs,
  setKeystoreSecret,
  warnTestnetKeyIsUnlocked,
} from "./keystoreHelpers.js";

async function main() {
  const { force, key } = parseKeystoreArgs("yarn account:import [--testnet] [--force]", { write: true, testnet: true });
  const command = key.dev ? "yarn account:import --testnet" : "yarn account:import";
  if (!(await assertKeyCanBeWritten(key, force, command))) return;

  warnTestnetKeyIsUnlocked(key);
  console.log(`👛 Importing ${key.dev ? "testnet " : ""}Wallet\n`);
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

  if (!(await setKeystoreSecret(key, wallet.privateKey, force))) return;

  console.log(`\n🪄 Imported ${key.dev ? "testnet " : ""}wallet address:`, wallet.address);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
