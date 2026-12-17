import { spawnSync } from "child_process";
import { config } from "dotenv";
import { parseFlags, validateNetwork } from "./cliArgs.js";
import {
  LOCALHOST_KEYSTORE,
  TESTNET_KEYSTORE,
  TESTNET_KEYSTORE_PASSWORD,
  getNetworkTier,
  hasTerminal,
  isTestnetKeystore,
  keystoreExists,
  noTerminalMessage,
} from "./deployerKeys.js";
import { selectOrCreateKeystore } from "./selectOrCreateKeystore.js";

config();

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
  --keystore <name>     Specify the keystore account to use (bypasses selection prompt)
  --help, -h           Show this help message

On testnets (chain ID marked \`testnet\` in viem), deploys use the '${TESTNET_KEYSTORE}' keystore without
prompting if it exists (create it once with \`yarn generate --testnet\`). Mainnets never use it.

Examples:
  yarn deploy --file DeployYourContract.s.sol --network sepolia
  yarn deploy --network sepolia --keystore my-account
  yarn deploy --file DeployYourContract.s.sol
  yarn deploy
  `,
);

// Function to check if a keystore exists
function validateKeystore(keystoreName) {
  if (keystoreName === LOCALHOST_KEYSTORE) {
    return true; // Default keystore is always valid
  }
  return keystoreExists(keystoreName);
}

validateNetwork(network);

if (process.env.LOCALHOST_KEYSTORE_ACCOUNT !== LOCALHOST_KEYSTORE && network === "localhost") {
  console.log(`
⚠️ Warning: Using ${process.env.LOCALHOST_KEYSTORE_ACCOUNT} keystore account on localhost.

You can either:
1. Enter the password for ${process.env.LOCALHOST_KEYSTORE_ACCOUNT} account
   OR
2. Set the localhost keystore account in your .env and re-run the command to skip password prompt:
   LOCALHOST_KEYSTORE_ACCOUNT='scaffold-eth-default'
`);
}

if (keystoreArg && !validateKeystore(keystoreArg)) {
  console.log(`\n❌ Error: Keystore '${keystoreArg}' not found!`);
  console.log(`Please check that the keystore exists in ~/.foundry/keystores/`);
  process.exit(1);
}

let selectedKeystore = process.env.LOCALHOST_KEYSTORE_ACCOUNT;
// Known password passed to forge, only for the testnet keystore
let keystorePassword = "";

if (network !== "localhost") {
  // Network tier from the chain ID its RPC reports: unknown chains count as mainnet
  const { chainId, tier } = await getNetworkTier(network);
  const testnetKeystoreAvailable = tier === "testnet" && keystoreExists(TESTNET_KEYSTORE);
  const chainIdUnknownReason = `Couldn't read the chain ID of ${network} from its RPC (check its URL in foundry.toml, or your RPC API key)`;
  const noTerminalOptions = {
    testnet: tier === "testnet",
    // Only reached with --keystore when the testnet keystore exists: point to it instead of creating it
    testnetDeployCommand: testnetKeystoreAvailable
      ? `yarn deploy --network ${network}${fileName === "Deploy.s.sol" ? "" : ` --file ${fileName}`}`
      : undefined,
  };
  // Lowercased: case-insensitive file systems (macOS, Windows) would open the same keystore
  if (keystoreArg && isTestnetKeystore(keystoreArg) && tier !== "testnet") {
    const reason =
      chainId === undefined
        ? `${chainIdUnknownReason}.`
        : `${network} (chain ID ${chainId}) is not a known testnet (chain ID marked \`testnet\` in viem).`;
    console.log(`
❌ Error: The testnet keystore '${TESTNET_KEYSTORE}' can't deploy to ${network}.

${reason} '${TESTNET_KEYSTORE}' has a known password,
so it is only used on testnets. Deploy with a password-protected keystore instead:
  yarn deploy --network ${network} --keystore <name>
`);
    process.exit(1);
  }

  if (chainId === undefined) {
    console.log(`\n⚠️ ${chainIdUnknownReason}, so it is treated as a mainnet: the testnet keystore won't be used.`);
  }

  if (keystoreArg) {
    selectedKeystore = keystoreArg;
  } else if (testnetKeystoreAvailable) {
    selectedKeystore = TESTNET_KEYSTORE;
  } else if (!hasTerminal()) {
    // The keystore picker and forge's password prompt both need a terminal: fail now instead of hanging
    console.log(noTerminalMessage(noTerminalOptions));
    process.exit(1);
  } else {
    try {
      selectedKeystore = await selectOrCreateKeystore();
    } catch (error) {
      console.error("\n❌ Error selecting keystore:", error);
      process.exit(1);
    }
  }

  if (isTestnetKeystore(selectedKeystore)) {
    keystorePassword = TESTNET_KEYSTORE_PASSWORD;
    console.log(`\n🔑 Testnet network (${network}): using the testnet keystore '${TESTNET_KEYSTORE}'`);
  } else {
    console.log(`\n🔑 Using keystore: ${selectedKeystore}`);
    // forge prompts for the password unless ETH_PASSWORD (a password file) is set, e.g. in CI
    if (!hasTerminal() && !process.env.ETH_PASSWORD) {
      console.log(noTerminalMessage(noTerminalOptions));
      process.exit(1);
    }
  }
} else if (keystoreArg) {
  // Allow overriding the localhost keystore with --keystore flag
  selectedKeystore = keystoreArg;
  console.log(`\n🔑 Using keystore: ${selectedKeystore} for localhost deployment`);
}

// Check for default account on live network
if (selectedKeystore === LOCALHOST_KEYSTORE && network !== "localhost") {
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

// Set environment variables for the make command
process.env.DEPLOY_SCRIPT = `script/${fileName.replace(/^script\//, "")}`;
process.env.RPC_URL = network;
process.env.ETH_KEYSTORE_ACCOUNT = selectedKeystore;
process.env.DEPLOY_KEYSTORE_PASSWORD = keystorePassword;

const result = spawnSync("make", ["deploy-and-generate-abis"], {
  stdio: "inherit",
});

process.exit(result.status ?? 1);
