---
"create-eth": minor
---

Hardhat deployer keys move to Hardhat's built-in encrypted keystore (`configVariable(deployerKeyName)`, defaulting to `SCAFFOLD_ETH_DEPLOYER_PRIVATE_KEY`). `yarn generate` and `yarn account:import` store the key in Hardhat's password-protected keystore (`--force` to overwrite), live deploys no longer fall back to Hardhat account #0, and `yarn deploy` runs `hardhat compile && hardhat deploy --no-compile` (hardhat-deploy 2.7.1, rocketh 0.29.2) so live deploys ask for confirmation unless `--skip-prompts` is passed.
