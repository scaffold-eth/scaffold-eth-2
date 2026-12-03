// The journeys, in the order they build on each other: home creates the burner wallet and funds
// it, debug writes to the contract with it, and the block explorer shows what both left on chain.
// The rest only needs the wallet. One file lists them because e2e runs a file's tests in order.

import "./journeys/home.ts";
import "./journeys/debug.ts";
import "./journeys/explorer.ts";
import "./journeys/wallet.ts";
import "./journeys/theme.ts";
import "./journeys/mobile.ts";
import "./journeys/layout.ts";
