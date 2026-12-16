import { configVariable } from "hardhat/config";
import type { ConfigurationVariableHooks } from "hardhat/types/hooks";
import { deployerKeyName, testnetDeployerKeyName } from "../../hardhat.config.js";
import { deployState, getSelectedNetworkTier, isKeyUnlocked } from "./shared.js";

export default async (): Promise<Partial<ConfigurationVariableHooks>> => ({
  fetchValue: async (context, variable, next) => {
    if (variable.name !== deployerKeyName) return next(context, variable);

    const selected = await getSelectedNetworkTier(context);
    deployState.networkName = selected?.networkName;
    deployState.tier = selected?.tier;

    if (selected?.tier === "testnet" && isKeyUnlocked(context.config, testnetDeployerKeyName)) {
      try {
        const value = await next(context, configVariable(testnetDeployerKeyName));
        console.log(
          `🔑 Testnet network (${selected.networkName}): using the testnet deployer key "${testnetDeployerKeyName}"`,
        );
        return value;
      } catch {
        // Not readable after all (e.g. hardhat-keystore skips its keystores when `CI` is set):
        // fall back to the password-protected key, as if there were no testnet key
      }
    }

    return next(context, variable);
  },
});
