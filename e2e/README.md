# End-to-end verification

Generates a Scaffold-ETH 2 app with the CLI from this checkout, runs it the way its README says (`yarn chain`, `yarn deploy`, `yarn start`), and drives it through a headless browser. It fails when the app does not work, logs a console error, does not build, or its layout breaks.

The browser tests run on [e2e](https://e2e.com) (`e2e` and `@e2e-dev/web`, which drives Chromium through Playwright). They use e2e's locators and assertions only: no test calls a model, and no API key is needed.

Runs on macOS and Linux with Node 24.8 or newer (or 22.22.3 or newer on Node 22), which is what e2e needs. It needs nothing besides `yarn install`, plus `anvil` and `forge` for the Foundry flavor.

## Run it

```sh
yarn install

yarn verify:e2e --flavor hardhat
yarn verify:e2e --flavor foundry
```

The first run downloads the headless Chromium that e2e's Playwright is pinned to. On Linux, install it together with the system libraries it needs: `npx --no-install playwright-core install --only-shell chromium --with-deps`.

To verify an app that already exists, without generating one:

```sh
yarn verify:e2e --flavor hardhat --app-dir ../my-app
```

| Option                        | Meaning                                                                     |
| :---------------------------- | :-------------------------------------------------------------------------- |
| `--flavor <hardhat\|foundry>` | Solidity framework of the app. Required.                                    |
| `--app-dir <path>`            | Verify this generated app instead of generating a new one.                  |
| `--out <dir>`                 | Output directory. Default `e2e-out`. See the note below.                    |
| `--port <number>`             | Port of the app's dev server. Default `3000`. The chain always uses `8545`. |
| `--skip-build`                | Skip the production build (`yarn next:build`).                              |
| `--keep-app`                  | Keep the generated app, in a temporary directory, after the run.            |

Ports `8545` and the app's port have to be free. The run stops everything it started when it ends, also on `Ctrl+C`: the chain, the app, the browser, and a scaffold or build that is still running. It then deletes the app it generated. A second `Ctrl+C` does not wait for that orderly stop: it kills what is still running, deletes the generated app, and exits.

The app's dev server and its production build both run with the `NEXT_PUBLIC_*` variables of the shell that starts the run, and with Next.js telemetry off.

Each run empties `<dir>/<flavor>/` before it writes there. To keep that from ever deleting something else, the run marks its output directory with a `.se2-e2e-output` file and refuses to start when the directory has content but no marker, when it overlaps `--app-dir`, or when it holds this repository.

e2e keeps its own record of a run in `e2e/.e2e/<flavor>/`, one directory per flavor, so a run never touches the other flavor's. It is emptied only after both ports were found free, which means no other run is writing there. A run refuses to start when `--out` or `--app-dir` overlaps it.

## What you get

```
e2e-out/
  comment.md            preview of the pull request comment, for every flavor run so far
  <flavor>/
    results.json        every check with status, duration and error
    *.png               screenshots. fail-<check>.png and known-<check>.png show a failed check's page
    logs/               output of every command
e2e/.e2e/<flavor>/      what e2e recorded of the flavor's latest run
  report.html           every test with its steps, errors and screenshots, as one page
  results/              a trace page (trace.md) for each failed test
  logs/start.log        output of the dev server
```

The exit code is `0` when no check failed, `1` otherwise. `results.json` is written only after the report's own parser has accepted it, so a result the report would drop fails the run instead.

## What it checks

Each check has an id of the form `<group>.<name>`.

| Group       | Checks                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| :---------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lifecycle` | The CLI builds, the app is generated, the chain starts, `yarn deploy` puts `YourContract` on chain, the app starts, `yarn next:build` passes, and nothing is left running. `lifecycle.e2e` appears only when e2e counts something against the run that no test shows: a dev server that died, a browser that could not be cleaned up, a group of tests that failed between two of them. When e2e ends a run as failed, the run fails.     |
| `home`      | A burner wallet connects without a click, the page renders, and both faucets fund the wallet. Balances are compared with `eth_getBalance`.                                                                                                                                                                                                                                                                                                |
| `debug`     | `YourContract` shows its initial values, two `setGreeting` writes complete with a success toast and change the UI and the contract's storage, and `userGreetingCounter(address)` returns the count.                                                                                                                                                                                                                                       |
| `explorer`  | The transaction list matches the chain, a transaction opens by search and by click, a contract's page shows its transactions, code, storage and logs, an account's page shows its balance and transactions, and the two pages of the list show every transaction once, in order. Rows are compared by transaction hash, and the bytecode with the input of the transaction that created the contract.                                     |
| `wallet`    | The dropdown copies the burner's address (the clipboard is read back and compared), shows the QR code, opens the block explorer in a new tab, hides the private key behind a warning, disconnects, and reconnects the same burner.                                                                                                                                                                                                        |
| `theme`     | The toggle repaints the page dark and light, and the choice survives a reload against the system preference.                                                                                                                                                                                                                                                                                                                              |
| `mobile`    | At 390 x 844 the header links fold into a burger menu that opens, navigates and closes.                                                                                                                                                                                                                                                                                                                                                   |
| `layout`    | Home, Debug Contracts and Block Explorer at 1280 x 800 and 390 x 844: no horizontal overflow, Cumulative Layout Shift of at most 0.1, and the header, footer and main controls are visible, uncovered, not clipped and do not overlap. A control further down the page is scrolled to the middle of the screen first, and must not end up under the header or footer there.                                                               |
| `clean`     | Per journey: no console error, no uncaught page error, and no request that failed or got an error status, on any page or tab the journey's tests had open. Only requests to the mainnet RPCs the app reads ENS names and the ETH price from do not count: a run must not fail because a third party throttles it. A failed check comes with `fail-clean-<journey>.png`, a picture of the page the first test with such an error ended on. |

Every test also fails when Next.js shows its error overlay on the page the test ends on, or on a tab the test is about to close. That includes the very first visit, on which the burner wallet is created.

A console error counts unless the test that causes it is tagged as expecting it. Today one is: searching the block explorer for an address logs `Failed to fetch transaction:` once, which Next.js then keeps in its overlay until the page is loaded again. The console error is excused once for a test tagged `address-search` (see `EXPECTED_CONSOLE_ERRORS` in `lib/checks.ts`). The overlay may hold that one issue only on the page that made the search, for as long as it shows that address: the test says so with `expectLookupIssue` (see `journeys/fixtures.ts`). The same address opened in any other way has to have an empty overlay.

## Known failures

[`known-failures.ts`](known-failures.ts) lists checks that fail on `main` because of a bug that is not fixed yet. A known failure is reported in every run and in the pull request comment, with its reason and a screenshot, but it does not fail the run. An entry excuses measurements, each up to a ceiling: a layout shift of at most 0.17, for example. A measurement that improves stays excused, one above its ceiling fails the check, and so does any other problem on the same check. Fix the bug, delete the entry, and the check gates again.

A test reports a known failure by ending itself with `test.fixme` and handing over what it measured. The report then decides for itself: the check has to be listed, every measurement within its ceiling, and a `known-<check>.png` picture taken. Any other `test.fixme` fails its check, so it is not a way to excuse a test.

## Layout of this directory

| Path                | What it holds                                                                                                          |
| :------------------ | :--------------------------------------------------------------------------------------------------------------------- |
| `verify.ts`         | The command: generates the app, starts its chain and deploys, runs the journeys with e2e, and writes `results.json`.   |
| `e2e.config.ts`     | How e2e runs the journeys: the browser, the timeouts, and the dev server it starts and stops.                          |
| `journeys.e2e.ts`   | The journeys in the order they run.                                                                                    |
| `journeys/`         | One file per journey, and `fixtures.ts`, which they share. Add checks here.                                            |
| `lib/`              | Process management, JSON-RPC, layout measurement, `checks.ts`, which turns e2e's report into checks, and `results.ts`. |
| `known-failures.ts` | See above.                                                                                                             |
| `report/`           | The pull request comment and where screenshots are stored.                                                             |
| `test/`             | Unit tests. Run them with `yarn test`.                                                                                 |

A journey is a `describe` group, and each of its tests is a check: the test `header-faucet` in the group `home` is the check `home.header-faucet`. A group inside a journey does not change the name: `copy-address` in the group `dropdown` of `wallet` is `wallet.copy-address`.

```ts
test("header-faucet", async ({ screen, browser, burner }) => {
  await screen.getByRole("button", "Grab funds from faucet").tap();
  await expect(headerBalance(browser, "1.0000")).toBeVisible();
  expect(await rpc.balance(await burner()), "the burner wallet's balance on chain").toBe(ETHER);
});
```

Assert what a user or the chain can observe: visible text, accessible names, URLs, JSON-RPC answers. Find elements by role, text, label or placeholder, not by styling classes.

How the tests depend on each other:

- `home.burner` is the only test that starts in an empty browser. It saves the browser once the burner wallet has connected, and every other test starts from that saved browser. When it fails, every other test is skipped.
- Tests that continue on one page form a serial group, and a failed test skips the rest of its group. `home`, `debug`, `theme` and `mobile` are one such group each. `explorer` and `wallet` have smaller ones for the steps that need each other (the list and its transactions, the contract's tabs, disconnect and reconnect), and their other tests each start on a page of their own, as every `layout` check does. So a failed test never keeps an independent one from running.
- The journeys share one chain. `debug` needs the funds `home` gave the wallet, and `explorer` shows the transactions both sent, so they run in that order.
- A failed test is never retried: the retry would start from the chain the first attempt left behind.
- `e2e.config.ts` reads which app to test from the environment that `verify.ts` sets, so `e2e run` on its own does not work.

`e2e`, `@e2e-dev/core` and `@e2e-dev/web` are pinned to exact versions and are updated together: the first two always carry the same version. The offline documentation of the installed version is in `node_modules/e2e/docs/`.

## In CI

[`e2e.yml`](../.github/workflows/e2e.yml), **E2E Verification**, runs this suite for both flavors on every pull request and on every push to `main`:

- `changes` checks whether app, template, CLI, or verification files changed. A renamed file counts under both of its names, a Changesets release is skipped only when it changes nothing but the version, the changelog and changesets, and a change too large for GitHub to list in full is always verified.
- `verify` runs with a read-only token and no secrets on all pull requests (including forks), uploading `results.json` and the screenshots as artifacts. When it fails, it also uploads the logs and `e2e/.e2e/<flavor>`.
- `E2E` is the job to require in branch protection: it is green when both flavors pass, and also when a change touches nothing that affects a generated app.
- `report` runs on pushes to `main` and same-repo pull requests with write permissions. It validates the artifacts, stores the screenshots on `ci-screenshots` (pruning closed PR folders automatically), and creates or updates one sticky comment on the pull request. Fork pull requests skip `report` because GitHub gives fork `pull_request` runs a read-only token, while still running `verify`, gating `E2E`, and uploading screenshot artifacts.

Whether a run passed is GitHub's to say, not the artifact's. The report asks GitHub how each `Verify` job ended. That decides the comment's headline and whether a flavor may become the baseline, and the comment says so when the uploaded results tell a different story or are missing. When both jobs were skipped because nothing needed verifying, a pull request that already has a report gets it replaced by a short notice for the new commit, and one without a report is left alone.

Screenshots live on the `ci-screenshots` branch, which always holds a single commit: `main/` is the baseline from the latest passing run on `main`, `pr-<number>/` holds each open pull request's latest run, and `pr-<number>/before/` holds the baseline as it was when that run was reported. Folders of closed pull requests are removed. Runs can finish out of order, so each stored baseline and each comment records the run it came from, and an older run never replaces a newer one. [`report/screenshot-host.ts`](report/screenshot-host.ts) is the only file that knows this, so moving the screenshots elsewhere means changing that file.

The comment shows main next to the pull request for four views. The Before images are the pull request's own copy, so they keep showing the commit of `main` the comment names after `main` has moved on. A pull request opened before `main` has its first baseline shows `No baseline yet`.
