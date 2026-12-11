import { waitUntilReady } from "./processes.ts";

export type Hex = `0x${string}`;

export type RpcTransaction = { hash: Hex; from: Hex; to: Hex | null; input: Hex };
export type RpcLog = { topics: Hex[] };

export const CHAIN_ID = 31337;
export const DEV_ACCOUNT: Hex = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const SECOND_DEV_ACCOUNT: Hex = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

export const ETHER = 10n ** 18n;

export const formatEth4 = (wei: bigint): string => {
  const rounded = (wei + 5n * 10n ** 13n) / 10n ** 14n;
  return `${rounded / 10_000n}.${(rounded % 10_000n).toString().padStart(4, "0")}`;
};

export const shorten = (value: string): string => `${value.slice(0, 6)}...${value.slice(-4)}`;

// Solidity stores a string of up to 31 bytes in one slot: the bytes, zero padding, then twice the length.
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

  async creationOf(address: string, transactions: RpcTransaction[]): Promise<RpcTransaction | undefined> {
    for (const transaction of transactions.filter(tx => tx.to === null)) {
      const receipt = await this.call<{ contractAddress: Hex | null }>("eth_getTransactionReceipt", [transaction.hash]);
      if (receipt.contractAddress?.toLowerCase() === address.toLowerCase()) return transaction;
    }
    return undefined;
  }

  async transactionsNewestFirst(): Promise<RpcTransaction[]> {
    const latest = await this.blockNumber();
    const blocks = await Promise.all(
      Array.from({ length: latest + 1 }, (_, number) =>
        this.call<{ transactions: RpcTransaction[] }>("eth_getBlockByNumber", [`0x${number.toString(16)}`, true]),
      ),
    );
    return blocks.reverse().flatMap(block => block.transactions);
  }

  async fillTransactionsTo(total: number) {
    const missing = total - (await this.transactionsNewestFirst()).length;
    for (let sent = 0; sent < missing; sent++) {
      await this.call("eth_sendTransaction", [{ from: DEV_ACCOUNT, to: SECOND_DEV_ACCOUNT, value: "0x1" }]);
    }
    // anvil answers eth_sendTransaction before it mines the transaction.
    await waitUntilReady(
      `${total} transactions were mined`,
      async () => (await this.transactionsNewestFirst()).length >= total,
      { timeoutMs: 10_000 },
    );
  }
}
