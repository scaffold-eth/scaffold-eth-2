// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "./DeployHelpers.s.sol";
import "../contracts/YourContract.sol";

/**
 * @notice Deploy script for YourContract contract
 * @dev Inherits ScaffoldETHDeploy which:
 *      - Includes forge-std/Script.sol for deployment
 *      - Includes ScaffoldEthDeployerRunner modifier
 *      - Provides `deployer` variable
 * Example:
 * yarn deploy --file DeployYourContract.s.sol  # local anvil chain
 * yarn deploy --file DeployYourContract.s.sol --network optimism # live network (requires keystore)
 */
contract DeployYourContract is ScaffoldETHDeploy {
    /**
     * @dev Deployer keystore (see `.env`):
     *      - localhost: `LOCALHOST_KEYSTORE_ACCOUNT` ("scaffold-eth-default" = Anvil's account #9
     *        0xa0Ee7A142d267C1f36714E4a8F75612F20a79720, no password prompt)
     *      - live networks: `DEPLOYER_ACCOUNT` (unset = "scaffold-eth-deployer", password prompt;
     *        "dev" = "scaffold-eth-deployer-dev", no password prompt)
     *
     * Note: Must use ScaffoldEthDeployerRunner modifier to:
     *      - Setup correct `deployer` account and fund it
     *      - Export contract addresses & ABIs to `nextjs` packages
     */
    function run() external ScaffoldEthDeployerRunner {
        new YourContract(deployer);
    }
}
