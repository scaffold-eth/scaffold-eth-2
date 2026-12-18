---
"create-eth": minor
---

Deployer keys by network tier: localhost needs no password, live networks use the password-protected deployer key, and an optional passwordless testnet key (`yarn generate --testnet` or `yarn account:import --testnet`) is used instead on testnets, detected by chain ID through viem's `testnet` flag (unknown chains count as mainnet). Hardhat keeps it as `SCAFFOLD_ETH_TESTNET_DEPLOYER_PRIVATE_KEY` in its development keystore; Foundry as the `scaffold-eth-testnet` keystore with a known password. `yarn account` shows both accounts, `yarn account:reveal-pk --testnet` reveals the testnet one, and commands that need a password or keystore picker without an interactive terminal now fail right away with the command to run (Foundry deploys used to hang or exit 0 at the picker).
