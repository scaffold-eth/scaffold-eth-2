import { ethers } from "ethers";
import QRCode from "qrcode";
import { assertKeyCanBeWritten, parseKeystoreArgs, setKeystoreSecret } from "./keystoreHelpers.js";

async function main() {
  const { force } = parseKeystoreArgs("yarn generate [--force]", { write: true });
  if (!(await assertKeyCanBeWritten(force, "yarn generate"))) return;

  console.log("👛 Generating new Wallet\n");
  const wallet = ethers.Wallet.createRandom();

  if (!(await setKeystoreSecret(wallet.privateKey, force))) return;

  console.log("\n" + (await QRCode.toString(wallet.address, { type: "terminal", small: true })));
  console.log("🪄 Generated wallet address:", wallet.address);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
