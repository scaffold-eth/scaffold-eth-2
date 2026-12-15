import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Flavor } from "../lib/results.ts";
import { type Store, updateScreenshots, type Upload } from "../report/screenshot-host.ts";
import { PNG, tempDir } from "./fixtures.ts";

const SHA = "a".repeat(40);

const git = (remote: string, ...args: string[]) =>
  execFileSync("git", ["--git-dir", remote, ...args], { encoding: "utf8" }).trim();

const newStore = (): Store => {
  const remote = path.join(tempDir(), "remote.git");
  execFileSync("git", ["init", "--bare", "--quiet", remote]);
  git(remote, "config", "uploadpack.allowFilter", "true");
  git(remote, "config", "uploadpack.allowAnySHA1InWant", "true");
  return { repository: "owner/repo", token: "unused", remote };
};

const upload = (files: string[], content = "v1"): Upload => {
  const dir = tempDir();
  for (const file of files) writeFileSync(path.join(dir, file), Buffer.concat([PNG, Buffer.from(content)]));
  return { flavor: "hardhat", dir, files };
};

const stored = (store: Store) =>
  git(store.remote!, "ls-tree", "-r", "--name-only", "ci-screenshots").split("\n").sort();
const tip = (store: Store) => git(store.remote!, "rev-parse", "ci-screenshots");
const content = (store: Store, file: string) => git(store.remote!, "show", `ci-screenshots:${file}`);

const open =
  (...numbers: number[]) =>
  () =>
    Promise.resolve(numbers);

const publishPullRequest = (store: Store, number: number, openNow: () => Promise<number[]>, content?: string) =>
  updateScreenshots(store, {
    folder: number,
    uploads: [upload(["home.png"], content ?? `pr ${number}`)],
    sha: SHA,
    openPullRequests: openNow,
  });

test("the branch always holds exactly one commit", async () => {
  const store = newStore();
  for (const number of [1, 2, 3, 4]) {
    await publishPullRequest(store, number, open(1, 2, 3, 4));
    assert.equal(git(store.remote!, "rev-list", "--count", "ci-screenshots"), "1");
  }
});

test("publishing the same screenshots again leaves the branch untouched", async () => {
  const store = newStore();
  const change = { folder: 5, uploads: [upload(["home.png"])], sha: SHA, openPullRequests: open(5) };
  await updateScreenshots(store, change);
  const before = tip(store);
  await updateScreenshots(store, change);
  assert.equal(tip(store), before);
});

test("publishers that run at the same time all keep their folders", async () => {
  const store = newStore();
  const numbers = [11, 12, 13, 14, 15];
  await Promise.all(numbers.map(number => publishPullRequest(store, number, open(...numbers))));
  assert.deepEqual(
    stored(store),
    numbers.map(number => `pr-${number}/hardhat/home.png`),
  );
  for (const number of numbers) assert.ok(content(store, `pr-${number}/hardhat/home.png`).endsWith(`pr ${number}`));
});

test("a publisher whose push lost the race asks again which pull requests are open", async () => {
  const store = newStore();
  let asked = 0;
  await publishPullRequest(store, 1, async () => {
    asked++;
    if (asked > 1) return [1, 2];
    await publishPullRequest(store, 2, open(1, 2));
    return [1];
  });

  assert.equal(asked, 2);
  assert.deepEqual(stored(store), ["pr-1/hardhat/home.png", "pr-2/hardhat/home.png"]);
});

const withFailingCatFile = async <T>(run: () => Promise<T>): Promise<T> => {
  const dir = tempDir();
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const shim = `#!/bin/sh\n[ "$1" = cat-file ] && { echo "fatal: could not fetch from promisor remote" >&2; exit 128; }\nexec "${realGit}" "$@"\n`;
  writeFileSync(path.join(dir, "git"), shim, { mode: 0o755 });
  const { PATH } = process.env;
  process.env.PATH = `${dir}:${PATH}`;
  try {
    return await run();
  } finally {
    process.env.PATH = PATH;
  }
};

test("a baseline manifest that cannot be fetched stops the publish instead of dropping the other flavor", async () => {
  const store = newStore();
  const publishMain = (flavor: Flavor, content: string, sha = SHA) =>
    updateScreenshots(store, {
      folder: "main",
      uploads: [{ ...upload(["home.png"], content), flavor }],
      sha,
      openPullRequests: open(),
    });
  await publishMain("hardhat", "hardhat v1");
  await publishMain("foundry", "foundry v1");
  const before = tip(store);

  await assert.rejects(
    withFailingCatFile(() => publishMain("hardhat", "hardhat v2", "b".repeat(40))),
    /could not fetch/,
  );
  assert.equal(tip(store), before);
  assert.deepEqual(Object.keys(JSON.parse(content(store, "main/manifest.json")) as object), ["hardhat", "foundry"]);
});
