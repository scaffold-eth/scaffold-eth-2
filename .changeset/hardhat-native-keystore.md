---
"create-eth": patch
---

Hardhat deployer keys move to Hardhat's built-in encrypted keystore (`configVariable`). `yarn generate` / `yarn account:import` save `SCAFFOLD_ETH_DEPLOYER_PRIVATE_KEY` (or `SCAFFOLD_ETH_DEPLOYER_PRIVATE_KEY_DEV` with `--dev`, or a custom `--name`), `DEPLOYER_ACCOUNT` picks the key for live networks, and live deploys no longer fall back to Hardhat account #0. `yarn deploy` runs `hardhat deploy` directly (hardhat-deploy 2.7.1, rocketh 0.29.2), so live deploys ask for confirmation unless `--skip-prompts` is passed.
