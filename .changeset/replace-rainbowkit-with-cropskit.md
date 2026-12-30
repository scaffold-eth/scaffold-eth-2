---
"create-eth": patch
---

Replace RainbowKit and `burner-connector` with cropskit, and move the template to wagmi v3. The wallet selection modal is now a DaisyUI component in the app (`components/scaffold-eth/ConnectButton/ConnectModal.tsx`), so you can edit it. WalletConnect stays on 2.21.8, the last Apache-2.0 release.
