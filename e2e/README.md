# End-to-end verification

Generates a Scaffold-ETH 2 app with the CLI from this checkout, runs it the way its README says (`yarn chain`, `yarn deploy`, `yarn start`), and drives it through a headless browser. It fails when the app does not work, logs a console error, does not build, or its layout breaks.

Runs on macOS and Linux with Node 22.18 or newer. It needs nothing besides `yarn install`, plus `anvil` and `forge` for the Foundry flavor.

## Run it

```sh
yarn install
yarn agent-browser install     # once, downloads Chrome for Testing
                               # on Linux: yarn agent-browser install --with-deps
                               # which also installs the system libraries Chrome needs

yarn verify:e2e --flavor hardhat
yarn verify:e2e --flavor foundry
```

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

Ports `8545` and the app's port have to be free. The run stops everything it started when it ends, also on `Ctrl+C`: the chain, the app, and a scaffold or build that is still running. It then deletes the app it generated.

Each run empties `<dir>/<flavor>/` before it writes there. To keep that from ever deleting something else, the run marks its output directory with a `.se2-e2e-output` file and refuses to start when the directory has content but no marker, when it overlaps `--app-dir`, or when it holds this repository.

## What you get

```
e2e-out/
  comment.md            preview of the pull request comment, for every flavor run so far
  <flavor>/
    results.json        every check with status, duration and error
    *.png               screenshots. fail-<check>.png and known-<check>.png show a failed check's page
    logs/               output of every command, and every browser action
```

The exit code is `0` when no check failed, `1` otherwise.

## What it checks

Each check has an id of the form `<group>.<name>`. A failed check never stops the run.

| Group       | Checks                                                                                                                                                                                                                                                                                                                                                                                                |
| :---------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lifecycle` | The CLI builds, the app is generated, the chain starts, `yarn deploy` puts `YourContract` on chain, the app and the browser start, `yarn next:build` passes, and nothing is left running.                                                                                                                                                                                                             |
| `home`      | The page renders, a burner wallet connects without a click, and both faucets fund it. Balances are compared with `eth_getBalance`.                                                                                                                                                                                                                                                                    |
| `debug`     | `YourContract` shows its initial values, two `setGreeting` writes complete with a success toast and change the UI and the contract's storage, and `userGreetingCounter(address)` returns the count.                                                                                                                                                                                                   |
| `explorer`  | The transaction list matches the chain, a transaction opens by search and by click, a contract's page shows its transactions, code, storage and logs, an account's page shows its balance and transactions, and the two pages of the list show every transaction once, in order. Rows are compared by transaction hash, and the bytecode with the input of the transaction that created the contract. |
| `wallet`    | The dropdown copies the burner's address (the text handed to the clipboard is compared), shows the QR code, opens the block explorer in a new tab, hides the private key behind a warning, disconnects, and reconnects the same burner.                                                                                                                                                               |
| `theme`     | The toggle repaints the page dark and light, and the choice survives a reload against the system preference.                                                                                                                                                                                                                                                                                          |
| `mobile`    | At 390 x 844 the header links fold into a burger menu that opens, navigates and closes.                                                                                                                                                                                                                                                                                                               |
| `layout`    | Home, Debug Contracts and Block Explorer at 1280 x 800 and 390 x 844: no horizontal overflow, Cumulative Layout Shift of at most 0.1, and the header, footer and main controls are visible, uncovered, not clipped and do not overlap. A control further down the page is scrolled to the middle of the screen first, and must not end up under the header or footer there.                           |
| `clean`     | Per journey: no console error, no uncaught page error, and no Next.js error overlay on any page the journey visited. The overlay is looked at after every check and before a tab closes.                                                                                                                                                                                                              |

A console error counts unless the step that causes it lists it as expected. Today one is: searching the block explorer for an address logs `Failed to fetch transaction:` once, which Next.js also shows in its overlay on that address page. Both are excused for that search and that page only: the console is checked right before and right after the search (see `searchAddress` in `journeys/explorer.ts`).

## Known failures

[`known-failures.ts`](known-failures.ts) lists checks that fail on `main` because of a bug that is not fixed yet. A known failure is reported in every run and in the pull request comment, with its reason and a screenshot, but it does not fail the run. An entry excuses measurements, each up to a ceiling: a layout shift of at most 0.17, for example. A measurement that improves stays excused, one above its ceiling fails the check, and so does any other problem on the same check. Fix the bug, delete the entry, and the check gates again.

## Layout of this directory

| Path                | What it holds                                                                                                 |
| :------------------ | :------------------------------------------------------------------------------------------------------------ |
| `verify.ts`         | The command: the app's lifecycle, then the journeys.                                                          |
| `journeys/`         | One file per journey. Add checks here.                                                                        |
| `lib/`              | Process management, the browser, JSON-RPC, layout measurement, and `results.ts`, the format both sides share. |
| `known-failures.ts` | See above.                                                                                                    |
| `report/`           | The pull request comment and where screenshots are stored.                                                    |
| `test/`             | Unit tests. Run them with `yarn test`.                                                                        |

A check is a function that throws when the app misbehaves:

```ts
await recorder.check("home.header-faucet", async () => {
  await browser.click('button[aria-label="Grab funds from faucet"]');
  await session.waitForHeaderBalance("1.0000");
  expectEqual(await rpc.balance(session.burner), ETHER, "the burner wallet's balance on chain");
});
```

Assert what a user or the chain can observe: visible text, accessible names, URLs, JSON-RPC answers. Find elements by role, text, label or placeholder, not by styling classes.

## In CI

[`e2e.yml`](../.github/workflows/e2e.yml), **E2E Verification**, runs this suite for both flavors on every pull request and on every push to `main`:

- `changes` checks whether app, template, CLI, or verification files changed. A renamed file counts under both of its names, a Changesets release is skipped only when it changes nothing but the version, the changelog and changesets, and a change too large for GitHub to list in full is always verified.
- `verify` runs with a read-only token and no secrets on all pull requests (including forks), uploading `results.json` and the screenshots as artifacts.
- `E2E` is the job to require in branch protection: it is green when both flavors pass, and also when a change touches nothing that affects a generated app.
- `report` runs on pushes to `main` and same-repo pull requests with write permissions. It validates the artifacts, stores the screenshots on `ci-screenshots` (pruning closed PR folders automatically), and creates or updates one sticky comment on the pull request. Fork pull requests skip `report` because GitHub gives fork `pull_request` runs a read-only token, while still running `verify`, gating `E2E`, and uploading screenshot artifacts.

Whether a run passed is GitHub's to say, not the artifact's. The report asks GitHub how each `Verify` job ended. That decides the comment's headline and whether a flavor may become the baseline, and the comment says so when the uploaded results tell a different story or are missing. When both jobs were skipped because nothing needed verifying, a pull request that already has a report gets it replaced by a short notice for the new commit, and one without a report is left alone.

Screenshots live on the `ci-screenshots` branch, which always holds a single commit: `main/` is the baseline from the latest passing run on `main`, `pr-<number>/` holds each open pull request's latest run, and `pr-<number>/before/` holds the baseline as it was when that run was reported. Folders of closed pull requests are removed. Runs can finish out of order, so each stored baseline and each comment records the run it came from, and an older run never replaces a newer one. [`report/screenshot-host.ts`](report/screenshot-host.ts) is the only file that knows this, so moving the screenshots elsewhere means changing that file.

The comment shows main next to the pull request for four views. The Before images are the pull request's own copy, so they keep showing the commit of `main` the comment names after `main` has moved on. A pull request opened before `main` has its first baseline shows `No baseline yet`.
