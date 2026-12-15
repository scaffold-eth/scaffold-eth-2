---
"create-eth": patch
---

Fix stale Scaffold-ETH 2 instructions in the vendored `frontend-playbook`, `orchestration`, `qa`, and `noir` ETHSkills (`create-eth@latest`, Hardhat encrypted keystore, Hardhat and Foundry `yarn fork` / `yarn verify` facts, Phantom wallet list, Next 16 `--webpack` flag) and untrack those four entries in `skills-lock.json` until upstream merges.
