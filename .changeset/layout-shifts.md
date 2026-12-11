---
"create-eth": patch
---

Debug Contracts and the block explorer no longer jump while they load: the loading state fills the screen, so the banner and the footer stay in place when the contract or the transactions appear. The block explorer shows a spinner instead of "No transactions found on this page." until the first transactions load, and `useFetchBlocks` returns `isLoading`.
