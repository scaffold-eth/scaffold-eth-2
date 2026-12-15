import { DEPLOYER_KEY, parseKeystoreArgs, readDeployerKey } from "./keystoreHelpers.js";

async function main() {
  parseKeystoreArgs("yarn account:reveal-pk");

  console.log("👀 This will reveal your private key on the console.\n");
  const { privateKey } = await readDeployerKey();

  console.log(`\n🔑 Private key (${DEPLOYER_KEY}):`, privateKey);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
