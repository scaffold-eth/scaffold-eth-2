import { TransactionHash } from "./TransactionHash";
import { Address } from "@scaffold-ui/components";
import { formatEther } from "viem";
import { useTargetNetwork } from "~~/hooks/scaffold-eth/useTargetNetwork";
import { TransactionWithFunction } from "~~/utils/scaffold-eth";
import { TransactionsTableProps } from "~~/utils/scaffold-eth/";

export const TransactionsTable = ({ blocks, transactionReceipts, isLoading }: TransactionsTableProps) => {
  const { targetNetwork } = useTargetNetwork();
  const hasTransactions = blocks.some(block => block.transactions.length > 0);

  if (isLoading) {
    return (
      // Fills the screen, so the footer doesn't jump when the transactions appear
      <div className="flex justify-center items-start min-h-screen pt-8">
        <span className="loading loading-spinner loading-lg"></span>
      </div>
    );
  }

  return (
    <div className="flex justify-center px-4 md:px-0">
      <div className="overflow-x-auto w-full border border-base-300">
        {!hasTransactions ? (
          <div className="bg-base-100 rounded-xl p-8 text-center text-base-content/70">
            No transactions found on this page.
          </div>
        ) : (
          <table className="table text-xl bg-base-100 table-zebra w-full md:table-md table-sm">
            <thead>
              <tr className="text-sm text-base-content">
                <th className="bg-primary">Transaction Hash</th>
                <th className="bg-primary">Function Called</th>
                <th className="bg-primary">Block Number</th>
                <th className="bg-primary">Time Mined</th>
                <th className="bg-primary">From</th>
                <th className="bg-primary">To</th>
                <th className="bg-primary text-end">Value ({targetNetwork.nativeCurrency.symbol})</th>
              </tr>
            </thead>
            <tbody>
              {blocks.map(block =>
                (block.transactions as TransactionWithFunction[]).map(tx => {
                  const receipt = transactionReceipts[tx.hash];
                  const timeMined = new Date(Number(block.timestamp) * 1000).toLocaleString();
                  const functionCalled = tx.input.substring(0, 10);

                  return (
                    <tr key={tx.hash} className="hover text-sm">
                      <td className="w-1/12 md:py-4">
                        <TransactionHash hash={tx.hash} />
                      </td>
                      <td className="w-2/12 md:py-4">
                        {tx.functionName === "0x" ? "" : <span className="mr-1">{tx.functionName}</span>}
                        {functionCalled !== "0x" && (
                          <span className="badge badge-primary font-bold text-xs">{functionCalled}</span>
                        )}
                      </td>
                      <td className="w-1/12 md:py-4">{block.number?.toString()}</td>
                      <td className="w-2/12 md:py-4">{timeMined}</td>
                      <td className="w-2/12 md:py-4">
                        <Address address={tx.from} size="sm" onlyEnsOrAddress chain={targetNetwork} />
                      </td>
                      <td className="w-2/12 md:py-4">
                        {!receipt?.contractAddress ? (
                          tx.to && <Address address={tx.to} size="sm" onlyEnsOrAddress chain={targetNetwork} />
                        ) : (
                          <div className="relative">
                            <Address
                              address={receipt.contractAddress}
                              size="sm"
                              onlyEnsOrAddress
                              chain={targetNetwork}
                            />
                            <small className="absolute top-4 left-4">(Contract Creation)</small>
                          </div>
                        )}
                      </td>
                      <td className="text-right md:py-4">
                        {formatEther(tx.value)} {targetNetwork.nativeCurrency.symbol}
                      </td>
                    </tr>
                  );
                }),
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
