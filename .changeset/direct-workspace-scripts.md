---
"create-eth": patch
---

Root scripts (`yarn deploy`, `yarn chain`, `yarn compile`, `yarn test`, `yarn format`, `yarn lint`, ...) now call their workspace directly instead of going through an extra `yarn hardhat:*` / `yarn foundry:*` / `yarn next:*` alias, saving one Yarn startup (~0.5s) per command. The prefixed aliases are kept.
