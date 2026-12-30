import { useEffect, useRef } from "react";
import { BURNER_WALLET_ID } from "./wagmiConnectors";
import { useWallet } from "@cropskit/react";
import { useConfig } from "wagmi";
import { connect } from "wagmi/actions";

/**
 * Restores the last used wallet on page load. In a browser that never connected one, connects the burner wallet
 * (if it's enabled), so that a new app is ready to use without a click.
 */
export const WalletSession = () => {
  const config = useConfig();
  const { status } = useWallet(); // starts restoring the session
  const isRestored = useRef(false);

  useEffect(() => {
    if (status === "loading" || isRestored.current) return;
    isRestored.current = true;
    if (status !== "disconnected") return;

    const connectBurnerWallet = async () => {
      const burnerWallet = config.connectors.find(({ id }) => id === BURNER_WALLET_ID);
      if (!burnerWallet || (await config.storage?.getItem("recentConnectorId"))) return;
      await connect(config, { connector: burnerWallet });
    };
    connectBurnerWallet().catch(error => console.error("Could not connect the burner wallet", error));
  }, [config, status]);

  return null;
};
