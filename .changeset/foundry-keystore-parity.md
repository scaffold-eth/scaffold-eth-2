---
"create-eth": patch
---

Foundry deployer keys follow the same contract as Hardhat: `yarn generate` / `yarn account:import` save `scaffold-eth-deployer` in `~/.foundry/keystores` (or `scaffold-eth-deployer-dev` in `~/.foundry/dev-keystores` with `--dev`, unlocked by a generated password file, or a custom `--name`), `--force` overwrites, `yarn account` / `yarn account:reveal-pk` take `--dev` / `--name`, and `DEPLOYER_ACCOUNT` (or `yarn deploy --keystore <NAME>`) picks the keystore for live networks. The interactive keystore picker is gone: a missing keystore fails with the command to run.
