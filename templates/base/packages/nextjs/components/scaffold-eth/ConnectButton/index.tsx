"use client";

// @refresh reset
import { AddressInfoDropdown } from "./AddressInfoDropdown";
import { AddressQRCodeModal } from "./AddressQRCodeModal";
import { ConnectModal } from "./ConnectModal";
import { RevealBurnerPKModal } from "./RevealBurnerPKModal";
import { WrongNetworkDropdown } from "./WrongNetworkDropdown";
import { useConnectDialog, useWallet } from "@cropskit/react";
import { Balance } from "@scaffold-ui/components";
import { useAddress } from "@scaffold-ui/hooks";
import { Address, Chain } from "viem";
import { useNetworkColor } from "~~/hooks/scaffold-eth";
import { useTargetNetwork } from "~~/hooks/scaffold-eth/useTargetNetwork";
import { mobileWallets } from "~~/services/web3/wagmiConnectors";

const ConnectedWallet = ({ address, chain }: { address: Address; chain: Chain }) => {
  const networkColor = useNetworkColor();
  const { targetNetwork } = useTargetNetwork();
  const { ens, ensAvatar, blockExplorerAddressLink } = useAddress({ address, chain: targetNetwork });

  if (chain.id !== targetNetwork.id) {
    return <WrongNetworkDropdown />;
  }

  return (
    <>
      <div className="flex flex-col items-center mr-2">
        <Balance
          address={address}
          style={{
            minHeight: "0",
            height: "auto",
            fontSize: "0.8em",
          }}
        />
        <span className="text-xs" style={{ color: networkColor }}>
          {chain.name}
        </span>
      </div>
      <AddressInfoDropdown
        address={address}
        ensName={ens}
        ensAvatar={ensAvatar}
        blockExplorerAddressLink={blockExplorerAddressLink}
      />
      <AddressQRCodeModal address={address} modalId="qrcode-modal" />
      <RevealBurnerPKModal />
    </>
  );
};

/**
 * Connect button, which becomes the account's balance and menu once a wallet is connected
 */
export const ConnectButton = () => {
  const wallet = useWallet();
  const connectDialog = useConnectDialog({ mobileWallets });

  return (
    <>
      {wallet.status === "loading" && <div className="skeleton h-8 w-32" />}
      {wallet.status === "disconnected" && (
        <button className="btn btn-primary btn-sm" onClick={() => connectDialog.setOpen(true)} type="button">
          Connect Wallet
        </button>
      )}
      {wallet.status === "unsupported-chain" && <WrongNetworkDropdown />}
      {wallet.status === "connected" && <ConnectedWallet address={wallet.address} chain={wallet.chain} />}
      <ConnectModal dialog={connectDialog} />
    </>
  );
};
