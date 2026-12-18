import type { HardhatPlugin } from "hardhat/types/plugins";
import { PLUGIN_ID } from "./shared.js";

/**
 * Picks the deployer key for the network tier: on a testnet (chain ID marked `testnet` in viem),
 * the passwordless testnet key if it was created with `yarn generate --testnet`, else the
 * password-protected deployer key. Fails fast when that password is needed but there is no terminal.
 */
const deployerKeysPlugin: HardhatPlugin = {
  id: PLUGIN_ID,
  // Depending on the keystore plugin makes these handlers run before the keystore's own
  dependencies: () => [import("@nomicfoundation/hardhat-keystore")],
  hookHandlers: {
    configurationVariables: () => import("./configurationVariables.js"),
    userInterruptions: () => import("./userInterruptions.js"),
  },
};

export default deployerKeysPlugin;
