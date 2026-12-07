import { spawnSync } from "child_process";
import { parseFlags, validateNetwork } from "./cliArgs.js";
import {
  LOCALHOST_DEFAULT_KEY,
  isSameKeyName,
  keystorePath,
  readDevPasswordFile,
  requireInteractiveTty,
  resolveDeployerAccount,
} from "./keystoreHelpers.js";

const {
  file: fileName = "Deploy.s.sol",
  network = "localhost",
  keystore: keystoreArg,
} = parseFlags(
  ["file", "network", "keystore"],
  `
Usage: yarn deploy [options]
Options:
  --file <filename>     Specify the deployment script file (default: Deploy.s.sol)
  --network <network>   Specify the network (default: localhost)
  --keystore <name>     Keystore to deploy with (overrides DEPLOYER_ACCOUNT; "dev" = scaffold-eth-deployer-dev)
  --help, -h            Show this help message
Live networks use DEPLOYER_ACCOUNT (env or packages/foundry/.env): unset = scaffold-eth-deployer,
"dev" = scaffold-eth-deployer-dev, any other value = that keystore name.
Examples:
  yarn deploy --file DeployYourContract.s.sol --network sepolia
  yarn deploy --network sepolia --keystore my-account
  DEPLOYER_ACCOUNT=dev yarn deploy --network sepolia
  yarn deploy --file DeployYourContract.s.sol
  yarn deploy
  `,
);

validateNetwork(network);

// Localhost signs with LOCALHOST_KEYSTORE_ACCOUNT unless --keystore is passed; live networks
// resolve --keystore / DEPLOYER_ACCOUNT and fail fast if that keystore doesn't exist.
const { keyName, dev } =
  network === "localhost" && !keystoreArg
    ? { keyName: process.env.LOCALHOST_KEYSTORE_ACCOUNT || LOCALHOST_DEFAULT_KEY, dev: false }
    : resolveDeployerAccount(keystoreArg ?? process.env.DEPLOYER_ACCOUNT, {
        source: keystoreArg ? "--keystore" : "DEPLOYER_ACCOUNT",
      });

if (network === "localhost" && !keystoreArg && !isSameKeyName(keyName, LOCALHOST_DEFAULT_KEY)) {
  console.log(`
⚠️ Warning: Using ${keyName} keystore account on localhost.

You can either:
1. Enter the password for ${keyName} account
   OR
2. Set the localhost keystore account in your .env and re-run the command to skip password prompt:
   LOCALHOST_KEYSTORE_ACCOUNT='scaffold-eth-default'
`);
}

if (isSameKeyName(keyName, LOCALHOST_DEFAULT_KEY) && network !== "localhost") {
  console.log(`
❌ Error: Cannot deploy to live network using default keystore account!

To deploy to ${network}, please follow these steps:

1. If you haven't generated a keystore account yet:
   $ yarn generate

2. Run the deployment command again.

The default account (scaffold-eth-default) can only be used for localhost deployments.
`);
  process.exit(1);
}

if (!dev && !isSameKeyName(keyName, LOCALHOST_DEFAULT_KEY)) {
  requireInteractiveTty(`Deploying with production keystore "${keyName}"`, ["ETH_PASSWORD"]);
}

if (keystoreArg || network !== "localhost") console.log(`\n🔑 Using keystore: ${keyName}`);

// Set environment variables for the make command
process.env.DEPLOY_SCRIPT = `script/${fileName.replace(/^script\//, "")}`;
process.env.RPC_URL = network;
// Foundry's own env vars: prod keystores by name (password prompt), dev keystores by path + password file.
if (dev) {
  delete process.env.ETH_KEYSTORE_ACCOUNT;
  process.env.ETH_KEYSTORE = keystorePath(keyName, true);
  process.env.ETH_PASSWORD = readDevPasswordFile();
} else {
  delete process.env.ETH_KEYSTORE;
  process.env.ETH_KEYSTORE_ACCOUNT = keyName;
}

const result = spawnSync("make", ["deploy-and-generate-abis"], {
  stdio: "inherit",
});

process.exit(result.status ?? 1);
