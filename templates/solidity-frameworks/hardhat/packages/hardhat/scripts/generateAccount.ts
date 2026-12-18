import { ethers } from "ethers";
import QRCode from "qrcode";
import {
  assertKeyCanBeWritten,
  parseKeystoreArgs,
  setKeystoreSecret,
  warnTestnetKeyIsUnlocked,
} from "./keystoreHelpers.js";

async function main() {
  const { force, key } = parseKeystoreArgs("yarn generate [--testnet] [--force]", { write: true, testnet: true });
  const command = key.dev ? "yarn generate --testnet" : "yarn generate";
  if (!(await assertKeyCanBeWritten(key, force, command))) return;

  warnTestnetKeyIsUnlocked(key);
  console.log(`👛 Generating new ${key.dev ? "testnet " : ""}Wallet\n`);
  const wallet = ethers.Wallet.createRandom();

  if (!(await setKeystoreSecret(key, wallet.privateKey, force))) return;

  console.log("\n" + (await QRCode.toString(wallet.address, { type: "terminal", small: true })));
  console.log(`🪄 Generated ${key.dev ? "testnet " : ""}wallet address:`, wallet.address);
  if (key.dev)
    console.log("\nTestnet deploys now use this account without asking for a password. Fund it with testnet ETH.");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
