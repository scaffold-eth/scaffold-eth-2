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

# Account management (works for both; see "Deployer keys" below)
yarn generate [--dev] [--name <NAME>] [--force]         # Generate new deployer key
yarn account:import [--dev] [--name <NAME>] [--force]   # Import existing private key
yarn account [--dev] [--name <NAME>]                    # View deployer address and balances
yarn account:reveal-pk [--dev] [--name <NAME>]          # Print the deployer private key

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
- Deployer keys live in Hardhat's encrypted keystore: the default key is \`SCAFFOLD_ETH_DEPLOYER_PRIVATE_KEY\`, the \`--dev\` key is \`SCAFFOLD_ETH_DEPLOYER_PRIVATE_KEY_DEV\`, and custom names use letters, digits, and underscores. An env var named like the key overrides the keystore; with \`CI\` set, Hardhat skips keystores entirely.
- On a live network \`yarn deploy\` asks for confirmation. Without a terminal it fails and names \`--skip-prompts\`; confirm the target network with the user before passing \`--skip-prompts\`.

#### Foundry Flavor

- Contracts: \`packages/foundry/contracts/\`
- Deployment scripts: \`packages/foundry/script/\` (uses custom deployment strategy)
  - Example: \`packages/foundry/script/Deploy.s.sol\` and \`packages/foundry/script/DeployYourContract.s.sol\`
- Tests: \`packages/foundry/test/\`
- Config: \`packages/foundry/foundry.toml\`
- Deploying a specific contract:
  - Create a separate deployment script and run \`yarn deploy --file DeployYourContract.s.sol\`
- Deployer keys are Foundry keystores: the default is \`scaffold-eth-deployer\` in \`~/.foundry/keystores/\` (password prompt), the \`--dev\` key is \`scaffold-eth-deployer-dev\` in \`~/.foundry/dev-keystores/\` (unlocked by \`~/.foundry/scaffold-eth-dev.password\`), and custom names start with a letter, digit, or \`_\` and use letters, digits, \`-\`, and \`_\`. \`yarn deploy --keystore <NAME>\` overrides \`DEPLOYER_ACCOUNT\` for one deploy. Localhost signs with \`LOCALHOST_KEYSTORE_ACCOUNT\` (\`scaffold-eth-default\`) unless \`--keystore\` is passed. Note: \`yarn account:import\` requires an interactive terminal for the private key prompt (\`cast wallet import --interactive\`); headless agents should use \`yarn generate --dev\`.

#### Both Flavors

- Deployer keys are global per user, not stored in \`.env\`:
  - \`yarn generate\` / \`yarn account:import\` save the default key in the password-protected production keystore. \`--dev\` saves the dev key with no password prompt (use \`yarn generate --dev\` when no one can type a password, e.g. agents), \`--name <NAME>\` picks another key name (use this for a separate per-project key), \`--force\` overwrites an existing key globally across every project using that key. \`yarn account\` and \`yarn account:reveal-pk\` take \`--dev\` / \`--name <NAME>\` too.
  - \`DEPLOYER_ACCOUNT\` (env or the contracts package \`.env\`) picks the key live networks sign with: unset = default key, \`dev\` = dev key, any other value = that key name. Write commands ignore it.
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
import type { NextPage } from "next";

const Home: NextPage = () => {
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
