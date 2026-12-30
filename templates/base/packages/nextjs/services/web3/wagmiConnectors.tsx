import { baseAccountWallet } from "@cropskit/base-account";
import { devWallet } from "@cropskit/dev";
import { safeWallet } from "@cropskit/safe";
import { walletConnectWallet } from "@cropskit/walletconnect";
import { ledger, metaMask, rainbow } from "@cropskit/walletconnect/catalog";
import * as chains from "viem/chains";
import { type CreateConnectorFn, injected } from "wagmi";
import scaffoldConfig, { type ScaffoldConfig } from "~~/scaffold.config";

const { burnerWalletMode, targetNetworks } = scaffoldConfig as ScaffoldConfig;

const hasOnlyLocalTargetNetworks = targetNetworks.every(network => network.id === (chains.hardhat as chains.Chain).id);
const showBurnerWallet =
  burnerWalletMode !== "disabled" && (burnerWalletMode === "allNetworks" || hasOnlyLocalTargetNetworks);

export const BURNER_WALLET_ID = "devWallet";
// Keeps the burner's private key in localStorage, so the account survives closing the tab
export const BURNER_KEY_OPTIONS = { storage: "local" } as const;

const burnerWallet: CreateConnectorFn = config =>
  Object.assign(
    devWallet({
      ...BURNER_KEY_OPTIONS,
      name: "Burner Wallet",
      // Only for local apps: with it, the burner isn't restored on a live network after a reload
      autoConnect: burnerWalletMode !== "allNetworks",
      allowLiveNetworks: burnerWalletMode === "allNetworks",
    })(config),
    { icon: "/burner-wallet.svg" },
  );

/**
 * wagmi connectors for the wagmi context.
 * Browser extensions (MetaMask, Rabby, Phantom...) announce themselves and don't need to be listed.
 */
export const wagmiConnectors = () => [
  injected(), // older wallets that don't announce themselves
  walletConnectWallet({ projectId: scaffoldConfig.walletConnectProjectId }),
  baseAccountWallet({ appName: "scaffold-eth-2" }),
  safeWallet(), // connects by itself when the app is open in Safe, hidden everywhere else
  ...(showBurnerWallet ? [burnerWallet] : []),
];

/**
 * Wallet apps that a link can open directly, through WalletConnect. On a computer, only Ledger has one.
 */
export const mobileWallets = [metaMask, rainbow, ledger];
