# AGENTS.md

Context for agents that write or review code in this repository. See [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution process and the [Developer Guide](contributors/DEVELOPER-GUIDE.md) for development.

## What this repo is

The `create-eth` CLI (`src/`) and the templates it assembles into a Scaffold-ETH 2 app (`templates/`). The root is not a runnable app: `yarn chain`, `yarn deploy` and `yarn start` only exist in a generated project.

Agent files under `templates/` (`AGENTS.md.template.mjs`, `CLAUDE.md`, `.agents/`, ...) ship to users and describe the generated app. They are not instructions for working in this repo.

## Working on templates

- Some app files are generated from a `*.template.mjs` file plus optional `*.args.mjs` files. Read [TEMPLATING.md](contributors/TEMPLATING.md) before changing them.
- Template args are a public API: Speedrun Ethereum challenges and external extensions pass them. When you add, rename or remove a template or an arg, follow the [checklist](contributors/DEVELOPER-GUIDE.md#adding-changing-or-removing-a-template-file).
- Apps can be generated with Hardhat, Foundry or no Solidity framework. Changes to `templates/base/` have to work in all three. When you change something that Hardhat and Foundry both have, check the other one too.
- When a command, hook or file changes, search `templates/base/AGENTS.md.template.mjs` and `templates/base/.agents/skills/` for text that describes the old behavior.
- Our websites read files from `main`: scaffoldeth.io reads `src/extensions/create-eth-extensions.ts` and `organizations.ts`, and docs.scaffoldeth.io reads `templates/base/.agents/skills/` and `skills-lock.json`. Moving them or changing their format needs a matching change there.

## Dependencies

- `create-eth` ships no lockfile (`templates/base/yarn.lock` is empty on purpose), so each new project resolves versions at install time. CI can fail because of a new upstream release and not because of the PR.
- Exact pins in the templates and `npmMinimalAgeGate: 7d` are deliberate. Don't loosen the pins, lower the gate or bypass it only in CI. Before bumping a template dependency, read [Updating template dependencies](contributors/DEVELOPER-GUIDE.md#updating-template-dependencies): some packages move together, and versions newer than 7 days need a check first. The entries for our own packages in `npmPreapprovedPackages` are permanent, so don't flag them.

## Verifying

- The root `yarn lint` and `yarn type-check` **don't check `templates/`**. After a template change, generate an app and run the checks inside it, as described in [Verifying the Resulting Project](contributors/DEVELOPER-GUIDE.md#verifying-the-resulting-project).
- `yarn verify:e2e --flavor hardhat` (or `foundry`) tests a generated app in a browser. The failures in [`e2e/known-failures.ts`](e2e/known-failures.ts) already exist on `main`.

## Decisions already made

Don't flag these in a review or work against them in a PR.

- **Our own extensions are deprecated** ([plan](https://github.com/scaffold-eth/create-eth-extensions/issues/124)). These are the ones in `src/extensions/create-eth-extensions.ts`, which live in the `create-eth-extensions` repo. Don't add or update them, or ask to keep them in sync with the templates. The exception is the `example` branch, which CI uses.
- **The `-e` flag and the extension format stay** ([#1336](https://github.com/scaffold-eth/scaffold-eth-2/issues/1336)), because Speedrun Ethereum challenges depend on them.
- **No new skills that explain how to wire a library into SE-2** ([#1345](https://github.com/scaffold-eth/scaffold-eth-2/issues/1345)). `openzeppelin`, `erc-721`, `eip-5792`, `siwe`, `x402` and `ponder` will be removed after 3.0. Until then, keep them correct but don't expand them.
- **Fix the code before adding a rule for agents** ([#1351](https://github.com/scaffold-eth/scaffold-eth-2/issues/1351)). If agents trip over something in SE-2, prefer a better default or a clear error over a note in a skill or in the generated `AGENTS.md`.
- **Skills listed in `templates/base/skills-lock.json` are copies** of [ETHSkills](https://github.com/austintgriffith/ethskills) ([#1351](https://github.com/scaffold-eth/scaffold-eth-2/issues/1351)). Fix them upstream and re-pin them with `yarn dlx skills@^1.9.0 update` in `templates/base/`, which is what `yarn skills update` runs in a generated project. Local edits no longer match the lockfile, and `yarn skills update` can overwrite them.
- **We use Yarn, not pnpm** ([#1286](https://github.com/scaffold-eth/scaffold-eth-2/issues/1286)).
- **`wagmi` stays on v2** until RainbowKit supports v3 ([#1281](https://github.com/scaffold-eth/scaffold-eth-2/pull/1281)).

## Reviewing

- The templates are a starter kit, kept simple on purpose. `YourContract` is only a sample, so don't ask for more features or examples there.
- The block explorer only supports the local chain. Debug Contracts works on any target network, but it's a developer tool, so don't ask for production hardening there.
- The Alchemy, WalletConnect and Etherscan keys in the templates are shared defaults, and the `0xac09...` private key is Hardhat's public test account. They are not leaked secrets.
- Template changes only reach newly generated projects, so they don't break existing apps.
