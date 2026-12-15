import { ethers } from "ethers";
import QRCode from "qrcode";
import { tierFromChainId, type NetworkTier } from "../plugins/deployerKeys/shared.js";
import {
  type DeployerKey,
  MAIN_KEY,
  TESTNET_KEY,
  findKeySource,
  getHre,
  parseKeystoreArgs,
  unlockKey,
} from "./keystoreHelpers.js";

type NetworkInfo = { name: string; provider?: ethers.JsonRpcProvider; tier?: NetworkTier };

/** Address of `key`, or undefined (with a note) if it isn't stored or can't be unlocked here. */
const getAddress = async (key: DeployerKey): Promise<string | undefined> => {
  const source = await findKeySource(key);
  if (source === undefined) {
    if (!key.dev)
      console.log(`No deployer account yet ("${key.name}"): run \`yarn generate\` or \`yarn account:import\`.`);
    return undefined;
  }
  if (source === "prod" && !process.stdin.isTTY) {
    console.log(
      `🔒 Skipping "${key.name}": it is password-protected and there is no interactive terminal. Run \`yarn account\` in a terminal to see it.`,
    );
    return undefined;
  }

  let privateKey: string;
  try {
    privateKey = await unlockKey(key, source);
  } catch (error) {
    console.error(`❌ Couldn't unlock "${key.name}": ${(error as Error).message}`);
    process.exit(1);
  }
  try {
    return new ethers.Wallet(privateKey.trim()).address;
  } catch {
    console.error(`❌ Invalid private key stored under "${key.name}". Expected a 32-byte hex private key.`);
    process.exit(1);
  }
};

const connectNetworks = async (): Promise<NetworkInfo[]> => {
  const availableNetworks = (await getHre()).config.networks;
  return Promise.all(
    Object.entries(availableNetworks)
      .filter(([, network]) => "url" in network)
      .map(async ([name, network]) => {
        try {
          if (!("url" in network)) return { name };
          const provider = new ethers.JsonRpcProvider(await network.url.getUrl(), undefined, { staticNetwork: true });
          const chainId = Number((await provider.getNetwork()).chainId);
          return { name, provider, tier: tierFromChainId(chainId) };
        } catch {
          return { name };
        }
      }),
  );
};

const printBalances = async (address: string, networks: NetworkInfo[]) => {
  for (const { name, provider, tier } of networks) {
    if (!provider) {
      console.log("Can't connect to network", name);
      continue;
    }
    try {
      const [balance, nonce] = await Promise.all([provider.getBalance(address), provider.getTransactionCount(address)]);
      console.log("--", name, tier === "testnet" ? "(testnet)" : "", "-- 📡");
      console.log("   balance:", +ethers.formatEther(balance));
      console.log("   nonce:", nonce);
    } catch {
      console.log("Can't connect to network", name);
    }
  }
};

async function main() {
  parseKeystoreArgs("yarn account");

  const mainAddress = await getAddress(MAIN_KEY);
  const testnetAddress = await getAddress(TESTNET_KEY);
  if (!mainAddress && !testnetAddress) {
    process.exitCode = 1;
    return;
  }

  const networks = await connectNetworks();

  if (mainAddress) {
    console.log("\n" + (await QRCode.toString(mainAddress, { type: "terminal", small: true })));
    console.log(`${MAIN_KEY.label} (password-protected, all live networks):`, mainAddress, "\n");
    await printBalances(mainAddress, networks);
  }

  if (testnetAddress) {
    console.log("\n" + (await QRCode.toString(testnetAddress, { type: "terminal", small: true })));
    console.log(`${TESTNET_KEY.label} (no password, testnets only):`, testnetAddress, "\n");
    await printBalances(
      testnetAddress,
      networks.filter(network => network.tier === "testnet"),
    );
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
