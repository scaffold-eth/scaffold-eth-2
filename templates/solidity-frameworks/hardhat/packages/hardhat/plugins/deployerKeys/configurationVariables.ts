import { configVariable } from "hardhat/config";
import type { ConfigurationVariableHooks, HookContext } from "hardhat/types/hooks";
import { deployerKeyName, testnetDeployerKeyName } from "../../hardhat.config.js";
import { deployState, getSelectedNetworkTier, isKeyUnlocked } from "./shared.js";

/**
 * Reads the testnet key through its own run of the handler chain (hardhat-keystore included), so `next`
 * is still unused if it fails: Hardhat keeps one position per chain, and a second `next` call would skip
 * the keystore. Like Hardhat's own lookup, the chain ends with the env var.
 */
const readTestnetKey = (context: HookContext) =>
  context.hooks.runHandlerChain(
    "configurationVariables",
    "fetchValue",
    [configVariable(testnetDeployerKeyName)],
    async (_context, variable) => {
      const value = process.env[variable.name];
      if (value === undefined) throw new Error(`"${variable.name}" not found`);
      return value;
    },
  );

export default async (): Promise<Partial<ConfigurationVariableHooks>> => ({
  fetchValue: async (context, variable, next) => {
    if (variable.name !== deployerKeyName) return next(context, variable);

    const selected = await getSelectedNetworkTier(context);
    deployState.networkName = selected?.networkName;
    deployState.tier = selected?.tier;

    if (selected?.tier === "testnet" && isKeyUnlocked(context.config, testnetDeployerKeyName)) {
      try {
        const value = await readTestnetKey(context);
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
