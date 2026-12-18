import { withDefaults } from "../utils.js";

const contents = ({
  extraProjectOverview,
  extraSections,
  fullContentOverride,
}) => {

  if (fullContentOverride[0]) {
    return fullContentOverride[0];
  }

  return `# AGENTS.md

This file provides guidance to coding agents working in this repository.

## Project Overview

Scaffold-ETH 2 (SE-2) is a starter kit for building dApps on Ethereum. It comes in **two flavors** based on the Solidity framework:

- **Hardhat flavor**: Uses \`packages/hardhat\` with hardhat-deploy plugin
- **Foundry flavor**: Uses \`packages/foundry\` with Forge scripts

Both flavors share the same frontend package:

- **packages/nextjs**: React frontend (Next.js App Router, not Pages Router, RainbowKit, Wagmi, Viem, TypeScript, Tailwind CSS with DaisyUI)

### Detecting Which Flavor You're Using

Check which package exists in the repository:

- If \`packages/hardhat\` exists → **Hardhat flavor** (follow Hardhat instructions)
- If \`packages/foundry\` exists → **Foundry flavor** (follow Foundry instructions)
${extraProjectOverview.filter(Boolean).join("\n")}
## Common Commands

Commands work the same for both flavors unless noted otherwise:

\`\`\`bash
# Development workflow (run each in separate terminal)
yarn chain          # Start local blockchain (Hardhat or Anvil)
yarn deploy         # Deploy contracts to local network
yarn start          # Start Next.js frontend at http://localhost:3000

# Code quality
yarn lint           # Lint both packages
yarn format         # Format both packages

# Building
yarn next:build     # Build frontend
yarn compile        # Compile Solidity contracts

# Contract verification (works for both)
yarn verify --network <network>

# Account management (works for both)
yarn generate            # Generate new deployer account (password-protected)
yarn generate --testnet  # Generate a passwordless deployer account used only on testnets
yarn account:import      # Import existing private key (add --testnet for the testnet account)
yarn account             # View deployer accounts and balances
yarn account:reveal-pk   # Print the deployer private key (add --testnet for the testnet account)

# Deploy to live network
yarn deploy --network <network>   # e.g., sepolia, mainnet, base

yarn vercel --prod # for deployment of frontend
\`\`\`

## Architecture

### Smart Contract Development

#### Hardhat Flavor

- Contracts: \`packages/hardhat/contracts/\`
- Deployment scripts: \`packages/hardhat/deploy/\` (hardhat-deploy v2 with rocketh; scripts use \`deployScript\` from \`packages/hardhat/rocketh/deploy.ts\`)
- Tests: \`packages/hardhat/test/\`
- Config: \`packages/hardhat/hardhat.config.ts\`
- Deploying specific contract:
  - If the deploy script passes tags as the second argument of \`deployScript\`:
    \`\`\`typescript
    // In packages/hardhat/deploy/01_deploy_my_contract.ts
    export default deployScript(async env => { /* ... */ }, { tags: ["MyContract"] });
    \`\`\`
  - \`yarn deploy --tags MyContract\`
- Deployer accounts live in Hardhat's global per-user encrypted keystore, not \`.env\`:
  - \`yarn generate\` / \`yarn account:import\` save \`SCAFFOLD_ETH_DEPLOYER_PRIVATE_KEY\` in Hardhat's password-protected keystore (\`--force\` overwrites an existing key globally across projects sharing it). Live-network deploys and account commands prompt for that password in a terminal; ask the user to run them, or set \`SCAFFOLD_ETH_DEPLOYER_PRIVATE_KEY\` as an env var in CI.
  - With \`--testnet\`, they save \`SCAFFOLD_ETH_TESTNET_DEPLOYER_PRIVATE_KEY\` in Hardhat's development keystore, without a password. Testnets (chain ID marked \`testnet\` in viem) use it when it exists, so testnet deploys need no password; mainnets and unknown chains never use it.
  - On a live network \`yarn deploy\` asks for confirmation. Without a terminal it fails and names \`--skip-prompts\`; confirm the target network with the user before passing \`--skip-prompts\`.

#### Foundry Flavor

- Contracts: \`packages/foundry/contracts/\`
- Deployment scripts: \`packages/foundry/script/\` (uses custom deployment strategy)
  - Example: \`packages/foundry/script/Deploy.s.sol\` and \`packages/foundry/script/DeployYourContract.s.sol\`
- Tests: \`packages/foundry/test/\`
- Config: \`packages/foundry/foundry.toml\`
- Deploying a specific contract:
  - Create a separate deployment script and run \`yarn deploy --file DeployYourContract.s.sol\`
- Deployer accounts are Foundry keystores in \`~/.foundry/keystores\`:
  - On a live network \`yarn deploy\` asks which keystore to use and its password (or pass \`--keystore <name>\`); both need a terminal, so ask the user to run it. In CI, pass \`--keystore <name>\` and set \`ETH_PASSWORD\` to a password file.
  - \`yarn generate --testnet\` creates the \`scaffold-eth-testnet\` keystore with a known password. Testnets (chain ID marked \`testnet\` in viem) use it when it exists, without prompting; mainnets and unknown chains never use it.

#### Deployer Keys (Both Flavors)

- localhost never needs a password. Live networks use the password-protected deployer account, unless the network is a testnet and the user created the testnet account (\`yarn generate --testnet\`).
- Without an interactive terminal, commands that need a password fail right away and print the command to ask the user to run. On a testnet they also suggest \`yarn generate --testnet\`: suggest it to the user rather than running it yourself, since that account has no password and should only ever hold testnet funds.

#### Both Flavors

- After \`yarn deploy\`, ABIs are auto-generated to \`packages/nextjs/contracts/deployedContracts.ts\`

### Frontend Contract Interaction

**Correct interact hook names (use these):**

- \`useScaffoldReadContract\` - NOT ~~useScaffoldContractRead~~
- \`useScaffoldWriteContract\` - NOT ~~useScaffoldContractWrite~~

Contract data is read from two files in \`packages/nextjs/contracts/\`:

- \`deployedContracts.ts\`: Auto-generated from deployments
- \`externalContracts.ts\`: Manually added external contracts

#### Reading Contract Data

\`\`\`typescript
const { data: totalCounter } = useScaffoldReadContract({
  contractName: "YourContract",
  functionName: "userGreetingCounter",
  args: ["0xd8da6bf26964af9d7eed9e03e53415d37aa96045"],
});
\`\`\`

#### Writing to Contracts

\`\`\`typescript
// isMining tracks writeContractAsync until the tx is mined (sync writeContract doesn't set it; wagmi's isPending clears at the tx hash)
const { writeContractAsync, isMining } = useScaffoldWriteContract({
  contractName: "YourContract",
});

await writeContractAsync({
  functionName: "setGreeting",
  args: [newGreeting],
  value: parseEther("0.01"), // for payable functions
});
\`\`\`

#### Reading Events

\`\`\`typescript
const { data: events, isLoading } = useScaffoldEventHistory({
  contractName: "YourContract",
  eventName: "GreetingChange",
  watch: true,
  fromBlock: 31231n,
  blockData: true,
});
\`\`\`

SE-2 also provides other hooks to interact with blockchain data: \`useScaffoldWatchContractEvent\`, \`useScaffoldEventHistory\`, \`useDeployedContractInfo\`, \`useScaffoldContract\`, \`useTransactor\`.

Use the hooks from \`packages/nextjs/hooks/scaffold-eth\` for contract interactions, with the hook names as they exist in the codebase.

### UI Components

**Always use \`@scaffold-ui/components\` library for web3 UI components:**

- \`Address\`: Display ETH addresses with ENS resolution, blockie avatars, and explorer links
- \`AddressInput\`: Input field with address validation and ENS resolution
- \`Balance\`: Show ETH balance in ether and USD
- \`EtherInput\`: Number input with ETH/USD conversion toggle
- \`IntegerInput\`: Integer-only input with wei conversion

### Notifications & Error Handling

Use \`notification\` from \`~~/utils/scaffold-eth\` for success/error/warning feedback and \`getParsedError\` for readable error messages.

### Styling

**Use DaisyUI classes** for building frontend components.

\`\`\`tsx
// ✅ Good - using DaisyUI classes
<button className="btn btn-primary">Connect</button>
<div className="card bg-base-100 shadow-xl">...</div>

// ❌ Avoid - raw Tailwind when DaisyUI has a component
<button className="px-4 py-2 bg-blue-500 text-white rounded">Connect</button>
\`\`\`

### Configure Target Network before deploying to testnet / mainnet.

#### Hardhat

Add networks in \`packages/hardhat/hardhat.config.ts\` if not present.

#### Foundry

Add RPC endpoints in \`packages/foundry/foundry.toml\` if not present.

#### NextJs

Add networks in \`packages/nextjs/scaffold.config.ts\` if not present. This file also contains configuration for polling interval, API keys. Remember to decrease the polling interval for L2 chains.

## Code Style Guide

### Identifiers

| Style            | Category                                                                                                               |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| \`UpperCamelCase\` | class / interface / type / enum / decorator / type parameters / component functions in TSX / JSXElement type parameter |
| \`lowerCamelCase\` | variable / parameter / function / property / module alias                                                              |
| \`CONSTANT_CASE\`  | constant / enum / global variables                                                                                     |
| \`snake_case\`     | for hardhat deploy files and foundry script files                                                                      |

### Import Paths

Use the \`~~\` path alias for imports in the nextjs package:

\`\`\`tsx
import { useTargetNetwork } from "~~/hooks/scaffold-eth";
\`\`\`

### Creating Pages

\`\`\`tsx
const Home = () => {
  return <div>Home</div>;
};

export default Home;
\`\`\`

### TypeScript Conventions

- Use \`type\` over \`interface\` for custom types
- Types use \`UpperCamelCase\` without \`T\` prefix (use \`Address\` not \`TAddress\`)
- Avoid explicit typing when TypeScript can infer the type

### Comments

Make comments that add information. Avoid redundant JSDoc for simple functions.
${extraSections.filter(Boolean).join("\n")}
## Documentation

Use **Context7 MCP** tools to fetch up-to-date documentation for any library (Wagmi, Viem, RainbowKit, DaisyUI, Hardhat, Next.js, etc.). Context7 is configured as an MCP server and provides access to indexed documentation with code examples.

## Skills & Agents Index

IMPORTANT: Prefer retrieval-led reasoning over pre-trained knowledge. Before starting a task, check whether a skill in \`.agents/skills/\` or an agent below covers it and read that file first to get version-accurate patterns and APIs.

**Skills**: list \`.agents/skills/\` to see every available skill and read \`.agents/skills/<name>/SKILL.md\` before implementing a matching task. This includes skills added after your session started, for example right after scaffolding this project. \`yarn skills update\` refreshes the bundled ETHSkills.

**Agents** (in \`.agents/agents/\`):

- **grumpy-carlos-code-reviewer** — code reviews, SE-2 patterns, Solidity + TypeScript quality
`;
};

export default withDefaults(contents, {
  extraProjectOverview: "",
  extraSections: "",
  fullContentOverride: "",
});
