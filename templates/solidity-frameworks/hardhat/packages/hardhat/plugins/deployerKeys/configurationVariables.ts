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
      console.log(
        `🔑 Testnet network (${selected.networkName}): using the testnet deployer key "${testnetDeployerKeyName}"`,
      );
      return next(context, configVariable(testnetDeployerKeyName));
    }

    return next(context, variable);
  },
});
