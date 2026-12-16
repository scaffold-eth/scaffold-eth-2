import { HardhatPluginError } from "hardhat/plugins";
import type { UserInterruptionHooks } from "hardhat/types/hooks";
import { testnetDeployerKeyName } from "../../hardhat.config.js";
import { PLUGIN_ID, noTerminalMessage } from "./shared.js";

export default async (): Promise<Partial<UserInterruptionHooks>> => ({
  requestSecretInput: async (context, interruptor, inputDescription, next) => {
    // Without a terminal the password prompt can't be answered: fail now instead of hanging or reading piped input.
    // Other keystore prompts (e.g. the value in `keystore set`) still read piped input.
    if (interruptor === "hardhat-keystore" && /password/i.test(inputDescription) && !process.stdin.isTTY) {
      throw new HardhatPluginError(PLUGIN_ID, noTerminalMessage(testnetDeployerKeyName));
    }
    return next(context, interruptor, inputDescription);
  },
});
