import { existsSync, readFileSync } from "node:fs";
import type { HookContext } from "hardhat/types/hooks";
import type { NetworkConfig } from "hardhat/types/config";
import * as chains from "viem/chains";

export type NetworkTier = "testnet" | "mainnet";

export const PLUGIN_ID = "scaffold-eth-deployer-keys";

type KeystorePaths = { filePath: string; devFilePath: string };

export const getKeystorePaths = (config: unknown): KeystorePaths | undefined =>
  (config as { keystore?: KeystorePaths }).keystore;

/** Key names stored in a Hardhat keystore file, read from its plaintext index (no password needed). Null if unreadable. */
export const readPlaintextKeyNames = (filePath: string): string[] | null => {
  if (!existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as { secrets?: Record<string, unknown> };
    return Object.keys(parsed.secrets ?? {});
  } catch {
    return null;
  }
};

/** Whether `keyName` can be read without a password: set as an env var or stored in the development keystore. */
export const isKeyUnlocked = (config: unknown, keyName: string) => {
  if (process.env[keyName] !== undefined) return true;
  const paths = getKeystorePaths(config);
  return Boolean(paths && readPlaintextKeyNames(paths.devFilePath)?.includes(keyName));
};

/**
 * A chain is a testnet only if viem knows its chain ID and every viem chain with that ID is marked `testnet`.
 * Unknown chains count as mainnet, so a password-protected key is never swapped for an unlocked one by mistake.
 */
export const tierFromChainId = (chainId: number): NetworkTier => {
  const matches = (Object.values(chains) as { id?: number; testnet?: boolean }[]).filter(chain => chain.id === chainId);
  return matches.length > 0 && matches.every(chain => chain.testnet === true) ? "testnet" : "mainnet";
};

const fetchChainId = async (url: string): Promise<number> => {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
    signal: AbortSignal.timeout(10_000),
  });
  const { result } = (await response.json()) as { result?: string };
  if (typeof result !== "string") throw new Error("eth_chainId returned no result");
  return Number.parseInt(result, 16);
};

/** Chain ID from the network config, or asked from its RPC. Undefined if it can't be found. */
export const getChainId = async (network: NetworkConfig): Promise<number | undefined> => {
  if (network.chainId !== undefined) return network.chainId;
  if (network.type !== "http") return undefined;
  try {
    return await fetchChainId(await network.url.getUrl());
  } catch {
    return undefined;
  }
};

/** The tier of the network passed with `--network`, or undefined when none was passed (localhost). */
export const getSelectedNetworkTier = async (context: HookContext) => {
  const networkName = context.globalOptions.network;
  if (networkName === undefined) return undefined;
  const network = context.config.networks[networkName];
  if (network === undefined) return undefined;
  const chainId = await getChainId(network);
  if (chainId === undefined) {
    console.warn(
      `⚠️ Couldn't read the chain ID of "${networkName}" from its RPC, so it is treated as a mainnet ` +
        "(password-protected deployer key). Set `chainId` on the network in hardhat.config.ts to skip this lookup.",
    );
  }
  return { networkName, chainId, tier: chainId === undefined ? ("mainnet" as const) : tierFromChainId(chainId) };
};

/** Tier of the deploy in progress, recorded by the fetchValue hook for the password prompt hook. */
export const deployState: { networkName?: string; tier?: NetworkTier } = {};

/** The yarn command the user ran, rebuilt from the yarn script name and its arguments. */
const userCommand = () => {
  const script = process.env.npm_lifecycle_event;
  if (!script) return undefined;
  let args = process.argv.slice(2);
  // `yarn deploy` runs `hardhat compile && hardhat deploy --no-compile <args>`
  if (args[0] === "deploy") args = args.slice(1).filter(arg => arg !== "--no-compile" && arg !== "--skip-prompts");
  return ["yarn", script, ...args].join(" ");
};

export const noTerminalMessage = (testnetKeyName: string) => {
  const command = userCommand();
  const lines = [
    "🔒 Hardhat's keystore needs its password, and there is no interactive terminal to ask for it.",
    "",
    "Next steps:",
    command
      ? `  - Ask the user to run this in their own terminal: ${command}`
      : "  - Ask the user to run this command in their own terminal",
  ];
  if (deployState.tier === "testnet") {
    lines.push(
      `  - Or, to deploy to testnets without a password, the user can create a separate testnet key once: yarn generate --testnet`,
      `    (stored unlocked as "${testnetKeyName}", used only on testnets; fund it with testnet ETH only)`,
    );
  }
  return lines.join("\n");
};
