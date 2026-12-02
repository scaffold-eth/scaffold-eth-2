---
"create-eth": patch
---

Fix React Doctor findings in the Next.js template: Fast Refresh no longer reloads the page when `components/Header.tsx` changes, the block explorer no longer shows a wrong "not localhost" toast after switching back to Hardhat, and icon-only controls get accessible names. `useDeployedContractInfo` now reports a contract as not deployed when its address has no code. `<html>` gets `lang="en"`, and the `htmlClassNames` and `globalClassNames` args from several extensions are joined with a space. `menuLinks` (`components/Header.tsx`) and `queryClient` (`components/ScaffoldEthAppWithProviders.tsx`) are no longer exported.
