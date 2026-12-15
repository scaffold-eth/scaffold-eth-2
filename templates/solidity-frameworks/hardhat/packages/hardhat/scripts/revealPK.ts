import { parseKeystoreArgs, readDeployerKey } from "./keystoreHelpers.js";

async function main() {
  const { key } = parseKeystoreArgs("yarn account:reveal-pk [--testnet]", { testnet: true });

  console.log("👀 This will reveal your private key on the console.\n");
  const { privateKey } = await readDeployerKey(key);

  console.log(`\n🔑 Private key (${key.name}):`, privateKey);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
