import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { CORE_VIEWS, type Flavor } from "../lib/results.ts";
import {
  type Folder,
  type RunRef,
  screenshotUrl,
  type Store,
  updateScreenshots,
  type Upload,
} from "../report/screenshot-host.ts";
import { PNG, tempDir } from "./fixtures.ts";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

const git = (remote: string, ...args: string[]) =>
  execFileSync("git", ["--git-dir", remote, ...args], { encoding: "utf8" }).trim();

/** A bare repository that behaves like GitHub: it serves partial clones and single objects. */
const newStore = (): Store => {
  const remote = path.join(tempDir(), "remote.git");
  execFileSync("git", ["init", "--bare", "--quiet", remote]);
  git(remote, "config", "uploadpack.allowFilter", "true");
  git(remote, "config", "uploadpack.allowAnySHA1InWant", "true");
  return { repository: "owner/repo", token: "unused", remote };
};

const upload = (flavor: Flavor, files: string[], content = "v1"): Upload => {
  const dir = tempDir();
  for (const file of files) writeFileSync(path.join(dir, file), Buffer.concat([PNG, Buffer.from(content)]));
  return { flavor, dir, files };
};

const stored = (store: Store) =>
  git(store.remote!, "ls-tree", "-r", "--name-only", "ci-screenshots").split("\n").sort();
const commitCount = (store: Store) => Number(git(store.remote!, "rev-list", "--count", "ci-screenshots"));
const content = (store: Store, file: string) => git(store.remote!, "show", `ci-screenshots:${file}`);

const RUN: RunRef = { id: 100, attempt: 1 };
const CORE = CORE_VIEWS.map(view => view.file);

/** The pull requests that are open, as the publisher asks for them: on every attempt. */
const open =
  (...numbers: number[]) =>
  () =>
    Promise.resolve(numbers);

const publish = (folder: Folder, uploads: Upload[], sha = SHA_A, run = RUN) => ({ folder, uploads, sha, run });

test("the first publish creates the branch with the baseline and its manifest", async () => {
  const store = newStore();
  const { baseline, stored: flavors } = await updateScreenshots(store, {
    publish: publish("main", [upload("hardhat", ["home.png", "debug.png"])]),
    openPullRequests: open(),
  });
  assert.deepEqual(stored(store), ["main/hardhat/debug.png", "main/hardhat/home.png", "main/manifest.json"]);
  assert.deepEqual(baseline, { hardhat: { sha: SHA_A, files: ["home.png", "debug.png"], run: RUN } });
  assert.deepEqual(flavors, ["hardhat"]);
  assert.deepEqual(JSON.parse(content(store, "main/manifest.json")), baseline);
});

test("a pull request's folder is replaced by its latest run, and the baseline is returned for the comment", async () => {
  const store = newStore();
  await updateScreenshots(store, {
    publish: publish("main", [upload("hardhat", ["home.png"])]),
    openPullRequests: open(),
  });
  await updateScreenshots(store, {
    publish: publish(7, [upload("hardhat", ["home.png", "old.png"]), upload("foundry", ["home.png"])], SHA_B),
    openPullRequests: open(7),
  });
  const { baseline } = await updateScreenshots(store, {
    publish: publish(7, [upload("hardhat", ["home.png"], "v2")], SHA_B),
    openPullRequests: open(7),
  });
  assert.deepEqual(stored(store), ["main/hardhat/home.png", "main/manifest.json", "pr-7/hardhat/home.png"]);
  assert.ok(content(store, "pr-7/hardhat/home.png").endsWith("v2"));
  assert.deepEqual(baseline, { hardhat: { sha: SHA_A, files: ["home.png"], run: RUN } });
});

test("a baseline update replaces only the flavors that were uploaded", async () => {
  const store = newStore();
  await updateScreenshots(store, {
    publish: publish("main", [upload("hardhat", ["home.png"]), upload("foundry", ["home.png"])]),
    openPullRequests: open(),
  });
  // On the next push only Hardhat passed, so Foundry keeps its last good baseline.
  const next = { id: 101, attempt: 1 };
  const { baseline } = await updateScreenshots(store, {
    publish: publish("main", [upload("hardhat", ["home.png", "new.png"], "v2")], SHA_B, next),
    openPullRequests: open(),
  });
  assert.deepEqual(baseline, {
    hardhat: { sha: SHA_B, files: ["home.png", "new.png"], run: next },
    foundry: { sha: SHA_A, files: ["home.png"], run: RUN },
  });
  assert.ok(content(store, "main/foundry/home.png").endsWith("v1"));
  assert.ok(content(store, "main/hardhat/home.png").endsWith("v2"));
});

test("an older run, or an older attempt of the same run, never replaces a newer baseline", async () => {
  const store = newStore();
  const newer = { id: 200, attempt: 2 };
  await updateScreenshots(store, {
    publish: publish("main", [upload("hardhat", ["home.png"], "newer")], SHA_B, newer),
    openPullRequests: open(),
  });
  const tip = git(store.remote!, "rev-parse", "ci-screenshots");

  // Someone reruns the run of an earlier commit: same id as back then, a new attempt.
  for (const older of [
    { id: 100, attempt: 3 },
    { id: 200, attempt: 1 },
  ]) {
    const { baseline, stored: flavors } = await updateScreenshots(store, {
      publish: publish("main", [upload("hardhat", ["home.png", "gone.png"], "older")], SHA_A, older),
      openPullRequests: open(),
    });
    assert.deepEqual(flavors, []);
    assert.deepEqual(baseline, { hardhat: { sha: SHA_B, files: ["home.png"], run: newer } });
  }
  assert.equal(git(store.remote!, "rev-parse", "ci-screenshots"), tip, "the branch did not move");
  assert.ok(content(store, "main/hardhat/home.png").endsWith("newer"));

  // The same older run may still give a flavor its first baseline, and a later attempt replaces its own.
  const { stored: first } = await updateScreenshots(store, {
    publish: publish("main", [upload("foundry", ["home.png"], "older")], SHA_A, { id: 100, attempt: 3 }),
    openPullRequests: open(),
  });
  assert.deepEqual(first, ["foundry"]);
  const { stored: rerun } = await updateScreenshots(store, {
    publish: publish("main", [upload("hardhat", ["home.png"], "rerun")], SHA_B, { id: 200, attempt: 3 }),
    openPullRequests: open(),
  });
  assert.deepEqual(rerun, ["hardhat"]);
  assert.ok(content(store, "main/hardhat/home.png").endsWith("rerun"));
});

test("a baseline stored before runs were recorded is replaced by any run", async () => {
  const store = newStore();
  const work = tempDir();
  execFileSync("git", ["clone", "--quiet", store.remote!, work], { stdio: "ignore" });
  mkdirSync(path.join(work, "main/hardhat"), { recursive: true });
  writeFileSync(path.join(work, "main/hardhat/home.png"), PNG);
  writeFileSync(
    path.join(work, "main/manifest.json"),
    JSON.stringify({ hardhat: { sha: SHA_A, files: ["home.png"] } }),
  );
  const run = (...args: string[]) => execFileSync("git", args, { cwd: work, stdio: "ignore" });
  run("checkout", "--quiet", "-b", "ci-screenshots");
  run("add", "-A");
  run("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--quiet", "-m", "old manifest");
  run("push", "--quiet", "origin", "ci-screenshots");

  const { baseline } = await updateScreenshots(store, {
    publish: publish("main", [upload("hardhat", ["home.png"], "v2")], SHA_B, { id: 1, attempt: 1 }),
    openPullRequests: open(),
  });
  assert.deepEqual(baseline.hardhat, { sha: SHA_B, files: ["home.png"], run: { id: 1, attempt: 1 } });
});

test("folders of pull requests that are no longer open are pruned, on publish and on its own", async () => {
  const store = newStore();
  for (const number of [1, 2, 3]) {
    await updateScreenshots(store, {
      publish: publish(number, [upload("hardhat", ["home.png"])]),
      openPullRequests: open(1, 2, 3),
    });
  }
  await updateScreenshots(store, {
    publish: publish("main", [upload("hardhat", ["home.png"])]),
    openPullRequests: open(2, 3),
  });
  assert.deepEqual(stored(store), [
    "main/hardhat/home.png",
    "main/manifest.json",
    "pr-2/hardhat/home.png",
    "pr-3/hardhat/home.png",
  ]);

  await updateScreenshots(store, { openPullRequests: open(3) });
  assert.deepEqual(stored(store), ["main/hardhat/home.png", "main/manifest.json", "pr-3/hardhat/home.png"]);
});

test("the branch always holds exactly one commit", async () => {
  const store = newStore();
  for (const number of [1, 2, 3, 4]) {
    await updateScreenshots(store, {
      publish: publish(number, [upload("hardhat", ["home.png"], `run ${number}`)]),
      openPullRequests: open(1, 2, 3, 4),
    });
    assert.equal(commitCount(store), 1);
  }
});

test("publishing the same screenshots again leaves the branch untouched", async () => {
  const store = newStore();
  const change = { publish: publish(5, [upload("hardhat", ["home.png"])]), openPullRequests: open(5) };
  await updateScreenshots(store, change);
  const tip = git(store.remote!, "rev-parse", "ci-screenshots");
  await updateScreenshots(store, change);
  assert.equal(git(store.remote!, "rev-parse", "ci-screenshots"), tip);
});

test("publishers that run at the same time all keep their folders", async () => {
  const store = newStore();
  const numbers = [11, 12, 13, 14, 15];
  await Promise.all(
    numbers.map(number =>
      updateScreenshots(store, {
        publish: publish(number, [upload("hardhat", ["home.png"], `pr ${number}`)]),
        openPullRequests: open(...numbers),
      }),
    ),
  );
  assert.deepEqual(
    stored(store),
    numbers.map(number => `pr-${number}/hardhat/home.png`),
  );
  assert.equal(commitCount(store), 1);
});

test("a publisher that started with an old list of open pull requests does not delete one that published meanwhile", async () => {
  const store = newStore();
  await updateScreenshots(store, {
    publish: publish("main", [upload("hardhat", ["home.png"])]),
    openPullRequests: open(),
  });

  // Pull request 1's report starts while only it is open. Before it pushes, pull request 2 opens
  // and publishes with [1, 2]. Publishing 1 with its earlier answer [1] would delete pr-2.
  let asked = 0;
  await updateScreenshots(store, {
    publish: publish(1, [upload("hardhat", ["home.png"], "pr 1")]),
    openPullRequests: async () => {
      asked++;
      if (asked > 1) return [1, 2];
      await updateScreenshots(store, {
        publish: publish(2, [upload("hardhat", ["home.png"], "pr 2")]),
        openPullRequests: open(1, 2),
      });
      return [1];
    },
  });

  assert.equal(asked, 2, "the open pull requests were asked for again after the branch had moved");
  assert.deepEqual(
    stored(store).filter(file => /^pr-\d+\/hardhat\//.test(file)),
    ["pr-1/hardhat/home.png", "pr-2/hardhat/home.png"],
  );
  assert.ok(content(store, "pr-1/hardhat/home.png").endsWith("pr 1"));
  assert.ok(content(store, "pr-2/hardhat/home.png").endsWith("pr 2"));
});

test("a pull request that closed while its report was being published is not brought back", async () => {
  const store = newStore();
  await updateScreenshots(store, { publish: publish(7, [upload("hardhat", ["home.png"])]), openPullRequests: open(7) });

  // The report of a later push to pull request 7 is being published when the pull request closes.
  // The first attempt still sees it open. Then the close event prunes its folder, which moves the
  // branch, so the push is refused, and the second attempt asks again.
  let attempts = 0;
  const outcome = await updateScreenshots(store, {
    publish: {
      ...publish(7, [upload("hardhat", ["home.png"], "late")], SHA_B),
      stillCurrent: () => Promise.resolve(attempts === 1),
    },
    openPullRequests: async () => {
      attempts++;
      if (attempts > 1) return [];
      await updateScreenshots(store, { openPullRequests: open() });
      return [7];
    },
  });
  assert.equal(attempts, 2);
  assert.deepEqual([outcome.current, outcome.stored], [false, []]);
  assert.ok(
    stored(store).every(file => !file.startsWith("pr-7/")),
    stored(store).join(),
  );

  // And one that had already closed, or moved to a newer commit, before the publisher started.
  const late = await updateScreenshots(store, {
    publish: {
      ...publish(7, [upload("hardhat", ["home.png"], "late")], SHA_B),
      stillCurrent: () => Promise.resolve(false),
    },
    openPullRequests: open(7, 8),
  });
  assert.equal(late.current, false);
  assert.ok(stored(store).every(file => !file.startsWith("pr-7/")));
});

test("a pull request keeps its own copy of the baseline's core views, which a new baseline does not change", async () => {
  const store = newStore();
  await updateScreenshots(store, {
    publish: publish("main", [upload("hardhat", [...CORE, "mobile-menu.png"], "baseline A")]),
    openPullRequests: open(),
  });
  const { before } = await updateScreenshots(store, {
    publish: publish(
      7,
      [upload("hardhat", ["home-after-faucet.png"], "pr"), upload("foundry", ["home-after-faucet.png"], "pr")],
      SHA_B,
    ),
    openPullRequests: open(7),
  });
  // Hardhat has a baseline, of which the four core views are copied. Foundry has none yet.
  assert.deepEqual(before, { hardhat: { sha: SHA_A, files: CORE } });
  assert.deepEqual(
    stored(store).filter(file => file.startsWith("pr-7/")),
    [
      ...CORE.map(file => `pr-7/before/hardhat/${file}`),
      "pr-7/foundry/home-after-faucet.png",
      "pr-7/hardhat/home-after-faucet.png",
    ].sort(),
  );

  // `main` moves on. The pull request's report still says "main @ A", and its images still show A.
  await updateScreenshots(store, {
    publish: publish("main", [upload("hardhat", CORE, "baseline B")], SHA_B, { id: 101, attempt: 1 }),
    openPullRequests: open(7),
  });
  for (const file of CORE) {
    assert.ok(content(store, `main/hardhat/${file}`).endsWith("baseline B"), file);
    assert.ok(content(store, `pr-7/before/hardhat/${file}`).endsWith("baseline A"), file);
  }

  // The pull request's next run is compared with the baseline of that moment.
  const next = await updateScreenshots(store, {
    publish: publish(7, [upload("hardhat", ["home-after-faucet.png"], "pr again")], SHA_B, { id: 102, attempt: 1 }),
    openPullRequests: open(7),
  });
  assert.deepEqual(next.before, { hardhat: { sha: SHA_B, files: CORE } });
  assert.ok(content(store, "pr-7/before/hardhat/explorer-list.png").endsWith("baseline B"));
  assert.ok(
    stored(store).every(file => !file.startsWith("pr-7/foundry/")),
    "the folder shows the latest run only",
  );
});

test("files that do not belong on the branch are dropped at the next update", async () => {
  const store = newStore();
  const work = tempDir();
  execFileSync("git", ["clone", "--quiet", store.remote!, work], { stdio: "ignore" });
  const strays = [
    "pr-9/hardhat/run.sh",
    "README.md",
    "pr-9/before/hardhat/mobile-menu.png",
    "pr-9/before/elsewhere/home-after-faucet.png",
    "main/before/hardhat/home-after-faucet.png",
    "pr-9/before/hardhat/deeper/home-after-faucet.png",
  ];
  const kept = ["pr-9/before/hardhat/home-after-faucet.png", "pr-9/hardhat/home.png"];
  for (const file of [...strays, ...kept]) {
    mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
    writeFileSync(path.join(work, file), PNG);
  }
  const run = (...args: string[]) => execFileSync("git", args, { cwd: work, stdio: "ignore" });
  run("checkout", "--quiet", "-b", "ci-screenshots");
  run("add", "-A");
  run("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--quiet", "-m", "stray files");
  run("push", "--quiet", "origin", "ci-screenshots");

  await updateScreenshots(store, { openPullRequests: open(9) });
  assert.deepEqual(stored(store), kept);
});

test("a screenshot URL names the folder, flavor and file, and changes with the commit and with the run", () => {
  const at = (sha: string, run: RunRef = RUN) => ({ sha, run });
  assert.equal(
    screenshotUrl(
      "scaffold-eth/scaffold-eth-2",
      { folder: 42, flavor: "foundry", file: "home-after-faucet.png" },
      at(SHA_A),
    ),
    "https://raw.githubusercontent.com/scaffold-eth/scaffold-eth-2/ci-screenshots/pr-42/foundry/home-after-faucet.png?v=aaaaaaaaaaaa-100-1",
  );
  assert.equal(
    screenshotUrl(
      "o/r",
      { folder: 42, flavor: "foundry", file: "home-after-faucet.png", snapshot: "before" },
      at(SHA_B),
    ),
    "https://raw.githubusercontent.com/o/r/ci-screenshots/pr-42/before/foundry/home-after-faucet.png?v=bbbbbbbbbbbb-100-1",
  );
  const home = { folder: "main", flavor: "hardhat", file: "home.png" } as const;
  assert.notEqual(screenshotUrl("o/r", home, at(SHA_A)), screenshotUrl("o/r", home, at(SHA_B)));
  // A rerun shows the same commit with new images, so its URLs have to be new as well.
  assert.notEqual(
    screenshotUrl("o/r", home, at(SHA_A)),
    screenshotUrl("o/r", home, at(SHA_A, { id: 100, attempt: 2 })),
  );
  assert.notEqual(
    screenshotUrl("o/r", home, at(SHA_A)),
    screenshotUrl("o/r", home, at(SHA_A, { id: 101, attempt: 1 })),
  );
  assert.ok(screenshotUrl("o/r", home, at(SHA_A)).includes("/ci-screenshots/main/hardhat/home.png"));
});
