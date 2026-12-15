import { withDefaults, stringify, deepMerge } from "../../../../utils.js";

const defaultConfig = {
  plugins: '$$[hardhatToolbox, HardhatDeploy, deployerKeys]$$',
  solidity: {
    compilers: [
      {
        version: "0.8.30",
        settings: {
          optimizer: {
            enabled: true,
            runs: 200,
          },
        },
      },
    ],
  },
  generateTypedArtifacts: {
    destinations: [
      {
        folder: "./generated",
        mode: "typescript",
      },
    ],
  },
  verify: {
    etherscan: {
      apiKey: "$$etherscanApiKey$$",
    },
  },
  networks: {
    default: {
      type: "http",
      url: "http://127.0.0.1:8545",
    },
    hardhat: {
      type: "edr-simulated",
      forking: {
        url: `https://eth-mainnet.g.alchemy.com/v2/\${providerApiKey}`,
        enabled: '$$process.env.MAINNET_FORKING_ENABLED === "true"$$',
      },
    },
    mainnet: {
      type: "http",
      url: "https://mainnet.rpc.buidlguidl.com",
      accounts: ["$$deployerPrivateKey$$"],
    },
    sepolia: {
      type: "http",
      url: `https://eth-sepolia.g.alchemy.com/v2/\${providerApiKey}`,
      accounts: ["$$deployerPrivateKey$$"],
    },
    optimism: {
      type: "http",
      url: `https://opt-mainnet.g.alchemy.com/v2/\${providerApiKey}`,
      accounts: ["$$deployerPrivateKey$$"],
    },
    optimismSepolia: {
      type: "http",
      url: `https://opt-sepolia.g.alchemy.com/v2/\${providerApiKey}`,
      accounts: ["$$deployerPrivateKey$$"],
    },
    base: {
      type: "http",
      url: "https://mainnet.base.org",
      accounts: ["$$deployerPrivateKey$$"],
    },
    baseSepolia: {
      type: "http",
      url: "https://sepolia.base.org",
      accounts: ["$$deployerPrivateKey$$"],
    },
    arbitrum: {
      type: "http",
      url: `https://arb-mainnet.g.alchemy.com/v2/\${providerApiKey}`,
      accounts: ["$$deployerPrivateKey$$"],
    },
    arbitrumSepolia: {
      type: "http",
      url: `https://arb-sepolia.g.alchemy.com/v2/\${providerApiKey}`,
      accounts: ["$$deployerPrivateKey$$"],
    },
    scroll: {
      type: "http",
      url: "https://rpc.scroll.io",
      accounts: ["$$deployerPrivateKey$$"],
    },
    celo: {
      type: "http",
      url: "https://forno.celo.org",
      accounts: ["$$deployerPrivateKey$$"],
    },
    celoSepolia: {
      type: "http",
      url: "https://forno.celo-sepolia.celo-testnet.org/",
      accounts: ["$$deployerPrivateKey$$"],
    },
    polygon: {
      type: "http",
      url: `https://polygon-mainnet.g.alchemy.com/v2/\${providerApiKey}`,
      accounts: ["$$deployerPrivateKey$$"],
    },
    polygonAmoy: {
      type: "http",
      url: `https://polygon-amoy.g.alchemy.com/v2/\${providerApiKey}`,
      accounts: ["$$deployerPrivateKey$$"],
    },
    gnosis: {
      type: "http",
      url: "https://rpc.gnosischain.com",
      accounts: ["$$deployerPrivateKey$$"],
    },
    chiado: {
      type: "http",
      url: "https://rpc.chiadochain.net",
      accounts: ["$$deployerPrivateKey$$"],
    },
  },
  tasks: '$$deployTasks$$',
};

const contents = ({ preContent, configOverrides }) => {
  // Merge the default config with any overrides
  const finalConfig = deepMerge(defaultConfig, configOverrides[0] || {});

  return `import "dotenv/config";
import { configVariable, defineConfig, overrideTask } from "hardhat/config";
import hardhatToolbox from "@nomicfoundation/hardhat-toolbox-mocha-ethers";
import HardhatDeploy from "hardhat-deploy";
import { HardhatPluginError } from "hardhat/plugins";
import deployerKeys from "./plugins/deployerKeys/index.js";
import { PLUGIN_ID as deployerKeysPluginId } from "./plugins/deployerKeys/shared.js";
import generateTsAbis from "./scripts/generateTsAbis.js";
${preContent[0] || ''}

// Live networks sign with this key from Hardhat's password-protected keystore
// (\`yarn generate\` or \`yarn account:import\`), or the same-named env var in CI.
// Change this name to use a separate deployer key for this project.
export const deployerKeyName = "SCAFFOLD_ETH_DEPLOYER_PRIVATE_KEY";
// Optional passwordless key for testnets only (\`yarn generate --testnet\`), kept in Hardhat's
// development keystore. When it exists, testnets (chain ID marked \`testnet\` in viem) use it
// instead of the key above, so testnet deploys don't ask for a password. Mainnets never use it.
export const testnetDeployerKeyName = "SCAFFOLD_ETH_TESTNET_DEPLOYER_PRIVATE_KEY";
const deployerPrivateKey = configVariable(deployerKeyName);

// If not set, it uses ours Alchemy's default API key.
// You can get your own at https://dashboard.alchemyapi.io
const providerApiKey = process.env.ALCHEMY_API_KEY || "IZYEU2cWBgnFmgiTAgpWD";

export const etherscanApiKey = process.env.ETHERSCAN_API_KEY || "DNXJA8RX2Q3VZ4URQIWP7Z68CJXQZSC6AW";

const deployTasks = [
  overrideTask("deploy")
    .setInlineAction(async (args, _hre, runSuper) => {
      try {
        // Run the original deploy task
        await runSuper(args);
      } catch (error) {
        const err = error as { number?: number; message?: string };
        // HHE7: Configuration Variable not found
        if (err?.number === 7 && err.message?.includes(deployerKeyName)) {
          console.error(
            \`\\n🚫 No deployer account found in Hardhat's keystore ("\${deployerKeyName}").\\n\\n\` +
              "Next steps:\\n" +
              "  - Generate a new account: yarn generate\\n" +
              "  - Import an existing private key: yarn account:import\\n",
          );
          process.exitCode = 1;
          return;
        }
        // Deployer key password needed without a terminal: print the next steps without a stack trace
        if (HardhatPluginError.isHardhatPluginError(error) && error.pluginId === deployerKeysPluginId) {
          console.error(\`\\n\${error.message}\\n\`);
          process.exitCode = 1;
          return;
        }
        throw error;
      }
      // Force run the generateTsAbis script
      await generateTsAbis();
    })
    .build(),
];

export default defineConfig(${stringify(finalConfig, {
    "solidity.compilers.0.settings.optimizer.runs":
      "https://docs.soliditylang.org/en/latest/using-the-compiler.html#optimizer-options",
    "networks.default":
      "View the networks that are pre-configured.\nIf the network you are looking for is not here you can add new network settings",
    verify: "Configuration for hardhat-verify and rocketh-verify",
  })});`;
};

export default withDefaults(contents, {
  preContent: "",
  configOverrides: {},
});
