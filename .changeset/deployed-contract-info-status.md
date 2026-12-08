---
"create-eth": patch
---

`useDeployedContractInfo` checks the contract's code with wagmi's `useBytecode`. The status belongs to the current contract and network and reads as loading until that pair is checked. An address with no code now counts as not deployed, so Debug Contracts shows "No contract found" instead of blank reads. A missing contract is checked again every `pollingInterval`, so a `yarn deploy` to the same address is picked up without a reload. `useScaffoldWatchContractEvent` starts watching only after the contract is found. The unused `ContractCodeStatus` enum is removed from `utils/scaffold-eth/contract.ts`.
