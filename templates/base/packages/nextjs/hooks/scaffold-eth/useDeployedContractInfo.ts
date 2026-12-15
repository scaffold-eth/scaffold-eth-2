import { useBytecode } from "wagmi";
import { useSelectedNetwork } from "~~/hooks/scaffold-eth";
import scaffoldConfig from "~~/scaffold.config";
import { Contract, ContractName, UseDeployedContractConfig, contracts } from "~~/utils/scaffold-eth/contract";

type DeployedContractData<TContractName extends ContractName> = {
  data: Contract<TContractName> | undefined;
  isLoading: boolean;
};

/**
 * Gets the matching contract info for the provided contract name from the contracts present in deployedContracts.ts
 * and externalContracts.ts corresponding to targetNetworks configured in scaffold.config.ts
 */
export function useDeployedContractInfo<TContractName extends ContractName>({
  contractName,
  chainId,
}: UseDeployedContractConfig<TContractName>): DeployedContractData<TContractName> {
  const selectedNetwork = useSelectedNetwork(chainId);
  const deployedContract = contracts?.[selectedNetwork.id]?.[contractName as ContractName] as Contract<TContractName>;

  // The query is keyed by address and chain, so the result always belongs to the current contract and network.
  const { data: bytecode, isFetched } = useBytecode({
    address: deployedContract?.address,
    chainId: selectedNetwork.id,
    query: {
      // viem already retries a failed request, and `refetchInterval` repeats a failed check.
      retry: false,
      // Keep checking while the address has no code, so a later `yarn deploy` to the same address is picked up.
      refetchInterval: query => (query.state.data ? false : scaffoldConfig.pollingInterval),
    },
  });

  return {
    data: bytecode ? deployedContract : undefined,
    // `isFetched` turns true after the first check, failed or not, and stays true. TanStack's `isLoading` is not
    // enough: after a failed check (RPC down) there is no data, so it would turn true again on every re-check.
    isLoading: Boolean(deployedContract) && !isFetched,
  };
}
