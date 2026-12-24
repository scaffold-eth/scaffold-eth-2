---
name: orchestration
description: "Use when a Scaffold-ETH 2 build leaves localhost: planning the launch order, deploying and verifying contracts on a live network, standing up a fork of a real chain to rehearse a deploy, or fixing a contract bug that is already onchain. Not for running the app or a demo against that fork (`/frontend-playbook`)."
---

# Shipping a dApp

Going live is three moves, never one: contracts local, then contracts live with the frontend still on localhost, then the frontend public. The middle move is the one that gets skipped and the one that catches everything — real chain, real gas, real decimals, a real wallet — while the UI is still yours alone to edit in seconds.

Name a go/no-go condition at each boundary, not just the commands. Three of them:

- **Before deploying to the live network:** contract tests pass, the deploy script runs clean against a local fork, and there is a funded deployer — `yarn generate` creates one (Foundry: an encrypted keystore in `~/.foundry/keystores`; Hardhat: Hardhat's encrypted keystore), `yarn account` prints its address and its balance on each chain, and it needs real ETH on the target chain before the deploy, not after it fails.
- **Before the frontend is reachable publicly:** you have walked the entire user journey against the live contracts with a real wallet and real money — $1-10 of your own — and every step worked.
- **After the frontend deploy:** you have loaded the public URL yourself and put one transaction through it.

A runbook that names the commands but not the conditions will keep going after something has already gone wrong.

## Verify in the same breath as deploy

`yarn verify --network base` (or your target chain) belongs immediately after `yarn deploy --network base`, not in a launch checklist weeks out. Until it runs, users and integrators are looking at opaque bytecode, and you are debugging a live contract without source on the explorer.

**Nobody has to go and get a block explorer API key first.** Both flavors ship a working shared `ETHERSCAN_API_KEY` (`packages/foundry/.env.example` in Foundry; `hardhat.config.ts` fallback in Hardhat), so `yarn verify` works on a fresh checkout. Never list "obtain an explorer key" as a launch blocker; swapping in your own is optional housekeeping afterwards. Where verification reads from depends on the flavor: Foundry's `yarn verify` replays `broadcast/<script>/<chainId>/run-latest.json` (run it from the deploying checkout), while Hardhat's runs `rocketh-verify` against `packages/hardhat/deployments/<network>/` (works from any checkout that has those records).

## A live contract bug goes back to the start

Deployed bytecode cannot be edited, and the contract is a public API — a guard added in the frontend binds nobody, because direct calls, integrators and other frontends reach the same function. Shipping the UI clamp to buy hours is fine; calling it the fix is not.

The fix is the whole loop, in order: reproduce locally, correct the source, add the regression test that fails without the correction, redeploy (or upgrade in place, if it is behind a proxy), repoint the frontend if the address moved, and handle the state and users already there — migration or comms, your call. The loop is the same whether the bug surfaces before launch or with the app already public.

## SE-2 specifics worth having right

- **Fork the chain you are targeting rather than `yarn chain`** — `yarn fork --network base` gives you Uniswap, USDC, Aave and funded whales already deployed, so you write no mocks of things that exist. In Foundry, pass `--network <name>` (space-separated; other forms exit with an error). In Hardhat, `yarn fork` takes no network argument and always forks `forking.url` in `hardhat.config.ts` (mainnet by default). Either way the fork answers chain id 31337, so check for state only the target chain has, such as code at one of its token addresses.
- **`scaffold.config.ts` is committed.** An RPC or API key pasted into `rpcOverrides` or `alchemyApiKey` is a published key; read it from `process.env` and keep the value in `.env.local`. `wallets/SKILL.md` covers the rest of key handling.
- **The frontend goes to the live chain only when you say so.** `scaffold.config.ts` `targetNetworks` still names the local chain after the contracts are live, and a frontend built before that switch reads a chain nobody is on. Change it in the same step that repoints the frontend at the deployed addresses, and not before — during fork work it belongs on the local chain (`chains.foundry`, or `chains.hardhat` in the Hardhat flavor), since the fork answers 31337 whatever it forked (`frontend-playbook` has the detail).
- **The burner wallet stays local.** `burnerWalletMode` in `scaffold.config.ts` defaults to `"localNetworksOnly"`. On a live chain `"allNetworks"` gives users a key stored in localStorage; keep the default for production.
- **A frontend-only ticket deploys nothing.** Do not stand up a chain and redeploy to regenerate `deployedContracts.ts` unless deploying was the ask.
