// A second view of the chain, independent of the app: what the UI shows is compared with what
// JSON-RPC reports.

export type Hex = `0x${string}`;

export type RpcTransaction = { hash: Hex; from: Hex; to: Hex | null; input: Hex };
export type RpcLog = { topics: Hex[] };

export const CHAIN_ID = 31337;
/** First dev account of both Hardhat and Anvil. It is unlocked, and it is the account the app's faucets send from. */
export const DEV_ACCOUNT: Hex = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const SECOND_DEV_ACCOUNT: Hex = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

export const ETHER = 10n ** 18n;

/** Wei as the 4-decimal string the app's `Balance` component shows. */
export const formatEth4 = (wei: bigint): string => {
  const rounded = (wei + 5n * 10n ** 13n) / 10n ** 14n;
  return `${rounded / 10_000n}.${(rounded % 10_000n).toString().padStart(4, "0")}`;
};

/** `0x1234...abcd`, the way the app shortens addresses and hashes. */
export const shorten = (value: string): string => `${value.slice(0, 6)}...${value.slice(-4)}`;

/** The slot Solidity stores a string of up to 31 bytes in: the bytes, zero padding, then twice the length. */
export const shortStringSlot = (text: string): Hex => {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length > 31) throw new Error("shortStringSlot only encodes strings of up to 31 bytes");
  const lengthByte = (bytes.length * 2).toString(16).padStart(2, "0");
  return `0x${bytes.toString("hex").padEnd(62, "0")}${lengthByte}`;
};

export class Rpc {
  private nextId = 1;
  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  async call<T>(method: string, params: unknown[] = []): Promise<T> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await response.json()) as { result?: T; error?: { message: string } };
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
    return body.result as T;
  }

  chainId = async () => Number(await this.call<Hex>("eth_chainId"));
  blockNumber = async () => Number(await this.call<Hex>("eth_blockNumber"));
  balance = async (address: string) => BigInt(await this.call<Hex>("eth_getBalance", [address, "latest"]));
  storageAt = (address: string, slot: number) =>
    this.call<Hex>("eth_getStorageAt", [address, `0x${slot.toString(16)}`, "latest"]);
  code = (address: string) => this.call<Hex>("eth_getCode", [address, "latest"]);
  hasCode = async (address: string) => (await this.code(address)) !== "0x";
  logs = (address: string) => this.call<RpcLog[]>("eth_getLogs", [{ address, fromBlock: "0x0", toBlock: "latest" }]);

  /** The transaction among `transactions` that created the contract at `address`, according to its receipt. */
  async creationOf(address: string, transactions: RpcTransaction[]): Promise<RpcTransaction | undefined> {
    for (const transaction of transactions.filter(tx => tx.to === null)) {
      const receipt = await this.call<{ contractAddress: Hex | null }>("eth_getTransactionReceipt", [transaction.hash]);
      if (receipt.contractAddress?.toLowerCase() === address.toLowerCase()) return transaction;
    }
    return undefined;
  }

  /** Every transaction on the chain, newest first, which is the order the block explorer lists them in. */
  async transactions(): Promise<RpcTransaction[]> {
    const latest = await this.blockNumber();
    const blocks = await Promise.all(
      Array.from({ length: latest + 1 }, (_, number) =>
        this.call<{ transactions: RpcTransaction[] }>("eth_getBlockByNumber", [`0x${number.toString(16)}`, true]),
      ),
    );
    return blocks.reverse().flatMap(block => block.transactions);
  }

  /** Sends plain 1 wei transfers between dev accounts until the chain holds `total` transactions. */
  async fillTransactionsTo(total: number) {
    const missing = total - (await this.transactions()).length;
    for (let sent = 0; sent < missing; sent++) {
      await this.call("eth_sendTransaction", [{ from: DEV_ACCOUNT, to: SECOND_DEV_ACCOUNT, value: "0x1" }]);
    }
  }
}
