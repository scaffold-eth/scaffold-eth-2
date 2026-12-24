---
"create-eth": patch
---

Debug Contracts and the block explorer no longer jump while they load. Debug Contracts shows `<ContractSkeleton />` until the contract is ready, from `@scaffold-ui/debug-contracts@0.1.12` (with `@scaffold-ui/components@0.1.13`). The block explorer shows a spinner instead of "No transactions found on this page." until the first transactions load, and `useFetchBlocks` returns `isLoading`.
