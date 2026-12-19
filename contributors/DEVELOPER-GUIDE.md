# Developer Guide

This project is aimed to be consumed via `npx create`. The code in this repo is the source used to generate the consumable script.

The steps you should follow to make changes to the code are the following:

1. Clone and `cd` into the repo
2. Start a development server watching changes with `yarn dev`. This process will build the script as you save changes.

Now there are two scenarios depending on if you want to change the CLI tool itself, or the project resulting from running the CLI.

To avoid confusion when talking about this project or resulting projects, we'll refer to projects created via the CLI tool as "instance projects".

## Changes to the CLI

The CLI tool source code can be found under `src/`. As you make changes in those files, the development server will compile the source and generate the script inside `dist/`.

To run the script you can simply run

```bash
yarn cli
```

This command runs `bin/create-dapp-se2.js`, which loads the compiled script from `dist/`.

You can send any option or flag to the CLI command. For example, a handy command is `yarn cli --skip` to tell the CLI to skip installing dependencies or `yarn cli [project_path]` example `yarn cli ../test-cli` this will skip the "Project Name" prompt and use the provided path where project instance will be created in.

## Changes to the Resulting Project

The source files for the instance projects can be found under `templates/`. You'll see there are two folders there: `base/` and `solidity-frameworks/`. The `base/` folder has the source files that will be present in all instances, whereas `solidity-frameworks/` hold the source files that will be added or not to the instances based on the user choices within the CLI tool.

It's highly recommended that you go through [TEMPLATING.md](TEMPLATING.md) to understand the template API to create extensions. We use a custom template API to allow extensions to modify any file inside the `templates/` folder. While flexible and powerful, it requires developers to understand how it works. It's JS based, so there's no new technology needed to understand and use it.

While you might be tempted to change files straight in the source, we've created a better way to do it with the dev mode. We feel this is worth a separate section in this document.

## Verifying the Resulting Project

The root `yarn lint` and `yarn type-check` don't check the files in `templates/`. To check a template change, generate an app outside this repo and run the checks inside it:

```bash
yarn build
yarn cli ../test-app -s hardhat # or foundry
cd ../test-app
yarn next:lint --max-warnings=0
yarn next:check-types

# Hardhat
yarn hardhat:lint --max-warnings=0
yarn compile # generates files that the type check needs
yarn hardhat:check-types

# Foundry
yarn foundry:lint
```

Use `--max-warnings=0` as CI does: plain `yarn lint` passes when there are only warnings.

`yarn verify:e2e --flavor hardhat` (or `--flavor foundry`) generates an app from your checkout, runs it, and drives it through a browser: faucets, Debug Contracts, Block Explorer, wallet, theme, mobile and layout. CI runs the same command on every pull request and posts the result with screenshots. See [`e2e/README.md`](../e2e/README.md).

## Dev Mode

The dev mode creates a special instance linked to the `templates/` folder. You can enable it by adding the `--dev` flag when using the CLI.

```bash
yarn cli --dev # or the alternative version using node proposed earlier
```

This is great because you can run your instance project as any other project, make changes there and see your instance project update in real time. Without this utility you'd need to change the source file, call the CLI, and run the instance project every time you changed something.

Because the files are linked, changes in your instance project will also modify the source files in this projects `template/` folder.

There's a caveat: special files.

### Special Files

There are some files that are not just copied, but generated from the CLI using multiple source files. With those files you can still make changes to the instance project and see how they affect it, but they won't automatically show up in this project's `template/` folder.

Once you're happy with the file contents, you'd need to reverse-engineer the changes needed in this project's `template/` folder. To make it easier to figure out what to change, we generate sibling files to any of these special ones, with the exact same name but adding `*.dev` to them.

For example, `generated.txt` would have a sibling `generated.txt.dev` file with information about the "template" and "args" files that contributed to the current result.

## Adding, changing or removing a template file

When you add or remove a `.template.mjs` file, or change the args it accepts, go through this checklist:

- [ ] Add or remove the `.template.mjs` file in the respective directory (check the [`TEMPLATING.md`](./TEMPLATING.md#recommended-way-to-handle-complex-arguments-in-templates))
- [ ] Add, update or remove the corresponding `.args.mjs` file in the [`example` branch](https://github.com/scaffold-eth/create-eth-extensions/tree/example) of the `create-eth-extensions` repo. CI installs it, and a template throws on an arg it no longer accepts. This step goes away if the example extension moves into this repo ([#1336](https://github.com/scaffold-eth/scaffold-eth-2/issues/1336)).
- [ ] Update the [`TEMPLATE-FILES.md`](./TEMPLATE-FILES.md) file to include or remove the template file.
- [ ] (optional) If you removed a template file, or removed or renamed an arg, make the changeset a `minor` update: it can break extensions and challenges.

## Updating template dependencies

`create-eth` ships no lockfile, so each new project resolves versions at install time. That is why some versions in the template `package.json` files are exact:

- `hardhat-deploy`, `rocketh` and `@rocketh/*` are a tested set. Bump them together ([#1352](https://github.com/scaffold-eth/scaffold-eth-2/pull/1352)).
- `burner-connector` depends on exact versions of `viem`, `wagmi` and RainbowKit. Bump them together, so the app doesn't end up with two copies.
- `wagmi` stays on v2 until RainbowKit supports v3 ([#1281](https://github.com/scaffold-eth/scaffold-eth-2/pull/1281)).

### Versions newer than 7 days

`npmMinimalAgeGate: 7d` in `templates/base/.yarnrc.yml` blocks npm releases newer than 7 days. It applies to CI and to everyone who runs `npx create-eth`, so bypassing it only in CI would hide a broken install. By default, wait until the version is old enough.

#### Our own packages

`@scaffold-ui/*` and `burner-connector` are pinned to exact versions in `packages/nextjs/package.json` and listed with the same versions in `npmPreapprovedPackages`, so a version published from a hijacked account doesn't reach new projects until a PR bumps it. These entries are permanent ([#1387](https://github.com/scaffold-eth/scaffold-eth-2/pull/1387)):

- A bump changes both files. If `.yarnrc.yml` is forgotten and the version is newer than 7 days, the install fails with `YN0016`.
- Before a bump, confirm the version is ours: it has a matching GitHub tag or release, and `npm view <pkg>@<version> _npmUser dist.attestations` matches earlier releases.
- There is no 24-hour wait for our own packages.

#### Other packages

If a bump can't wait ([#1382](https://github.com/scaffold-eth/scaffold-eth-2/issues/1382)):

1. Wait at least 24 hours after the release, and check OSV and Socket for advisories.
2. Compare the package metadata of the new version with the one we use now. These commands don't install anything:

   ```bash
   npm view <pkg>@<current> scripts dependencies _npmUser dist.attestations
   npm view <pkg>@<new> scripts dependencies _npmUser dist.attestations
   ```

   The new version should have provenance that matches a GitHub release or tag, and no unexpected install scripts or new dependencies. If anything looks off, wait out the 7 days.

3. Add the exact version to `npmPreapprovedPackages` in `templates/base/.yarnrc.yml`, with a comment. Don't add a package without a version, because all its future releases would skip the gate:

   ```yaml
   npmPreapprovedPackages:
     # temporary, published YYYY-MM-DD
     - "<pkg>@<new>"
   ```

   An entry doesn't cover the package's own dependencies. If one of them has no version older than 7 days that fits (for example `@next/env`, which `next` pins to its own version), check it and add it the same way.

4. Record the check in the PR description.

Temporary entries older than 7 days no longer have any effect and can be removed.

## Publishing to NPM

Once a PR containing a `changeset` is merged to `main` branch, github bot will automatically create a new PR against `main` branch containing version increment in `package.json` based on `changeset` and will also update `CHANGELOG.md` with respective `changesets` present.

After this GH bot PR is merged to `main`. It will auto publish a new release to NPM.

> TIP: If the published CLI doesn't work and exits unexpectedly, use `npm create eth@latest`. This command provides more verbose output, making it easier to identify the error and reason for failure.
