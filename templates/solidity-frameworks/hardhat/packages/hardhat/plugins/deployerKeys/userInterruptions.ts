import { HardhatPluginError } from "hardhat/plugins";
import type { UserInterruptionHooks } from "hardhat/types/hooks";
import { testnetDeployerKeyName } from "../../hardhat.config.js";
import { PLUGIN_ID, noTerminalMessage } from "./shared.js";

export default async (): Promise<Partial<UserInterruptionHooks>> => ({
  requestSecretInput: async (context, interruptor, inputDescription, next) => {
    // Without a terminal the prompt can't be answered: fail now instead of hanging or reading piped input
    if (interruptor === "hardhat-keystore" && !process.stdin.isTTY) {
      throw new HardhatPluginError(PLUGIN_ID, noTerminalMessage(testnetDeployerKeyName));
    }
    return next(context, interruptor, inputDescription);
  },
});
