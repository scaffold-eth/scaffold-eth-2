import { parseKeystoreArgs, readDeployerKey } from "./keystoreHelpers.js";

async function main() {
  const { keyName, dev } = parseKeystoreArgs("yarn account:reveal-pk [--dev] [--name <KEY_NAME>]");

  console.log("👀 This will reveal your private key on the console.\n");
  const privateKey = await readDeployerKey(keyName, dev);

  console.log(`\n🔑 Private key (${keyName}):`, privateKey);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
