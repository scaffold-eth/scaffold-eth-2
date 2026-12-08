import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { exec } from "../lib/processes.ts";
import { type Flavor, FLAVORS, isFlavor, isScreenshotFile } from "../lib/results.ts";

const BRANCH = "ci-screenshots";
const REF = `refs/heads/${BRANCH}`;
const LOCAL_TIP = "refs/e2e/tip";
const MANIFEST = "main/manifest.json";
const MAX_ATTEMPTS = 6;

export type Store = {
  repository: string;
  token: string;
  remote?: string;
};

export type Folder = "main" | number;

export type Upload = { flavor: Flavor; dir: string; files: string[] };

export type Baseline = Partial<Record<Flavor, { sha: string; files: string[] }>>;

const folderName = (folder: Folder) => (folder === "main" ? "main" : `pr-${folder}`);

// GitHub's image proxy caches by URL, so `version` has to change whenever the image does.
export const screenshotUrl = (
  repository: string,
  { folder, flavor, file }: { folder: Folder; flavor: Flavor; file: string },
  version: string,
): string =>
  `https://raw.githubusercontent.com/${repository}/${BRANCH}/${folderName(folder)}/${flavor}/${file}?v=${version}`;

type Entry = { mode: string; sha: string };
type Tree = Map<string, Entry>;

class Git {
  private readonly dir: string;
  private readonly env: NodeJS.ProcessEnv;

  constructor(dir: string, token: string) {
    this.dir = dir;
    const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
    this.env = {
      ...process.env,
      GIT_DIR: dir,
      GIT_INDEX_FILE: path.join(dir, "next-index"),
      GIT_TERMINAL_PROMPT: "0",
      GIT_AUTHOR_NAME: "github-actions[bot]",
      GIT_AUTHOR_EMAIL: "41898282+github-actions[bot]@users.noreply.github.com",
      GIT_COMMITTER_NAME: "github-actions[bot]",
      GIT_COMMITTER_EMAIL: "41898282+github-actions[bot]@users.noreply.github.com",
      // Passed through the environment, the token never shows up in a process list or a log.
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
    };
  }

  async run(args: string[], stdin?: string): Promise<string> {
    const { error, stdout, stderr } = await exec("git", args, {
      env: this.env,
      cwd: this.dir,
      stdin,
      timeoutMs: 60_000,
    });
    if (error) throw new Error(`git ${args[0]} failed: ${stderr.trim() || error.message}`);
    return stdout.trim();
  }
}

const readTree = async (git: Git, commit: string): Promise<Tree> => {
  const tree: Tree = new Map();
  for (const line of (await git.run(["ls-tree", "-r", "-z", commit])).split("\0")) {
    const match = /^(\d+) blob ([0-9a-f]+)\t(.+)$/.exec(line);
    if (match) tree.set(match[3], { mode: match[1], sha: match[2] });
  }
  return tree;
};

const readManifest = async (git: Git, tree: Tree): Promise<Baseline> => {
  const entry = tree.get(MANIFEST);
  if (!entry) return {};
  // A failed fetch must throw: an empty baseline here would drop the other flavor's from the manifest.
  const raw = await git.run(["cat-file", "blob", entry.sha]);
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
  const baseline: Baseline = {};
  for (const flavor of FLAVORS) {
    const value = parsed?.[flavor] as { sha?: unknown; files?: unknown } | undefined;
    if (typeof value?.sha === "string" && /^[0-9a-f]{40}$/.test(value.sha) && Array.isArray(value.files)) {
      baseline[flavor] = { sha: value.sha, files: value.files.filter(isScreenshotFile) };
    }
  }
  return baseline;
};

const addBlob = async (git: Git, tree: Tree, file: string, content: { path: string } | { text: string }) => {
  const sha =
    "path" in content
      ? await git.run(["hash-object", "-w", "--", content.path])
      : await git.run(["hash-object", "-w", "--stdin"], content.text);
  tree.set(file, { mode: "100644", sha });
};

const removeFolder = (tree: Tree, prefix: string) => {
  for (const file of tree.keys()) if (file.startsWith(prefix)) tree.delete(file);
};

export type Change = {
  folder: Folder;
  uploads: Upload[];
  sha: string;
  openPullRequests: () => Promise<number[]>;
};

export type Outcome = { stored: Flavor[]; baseline: Baseline };

const belongs = (file: string, keep: Set<string>): boolean => {
  if (file === MANIFEST) return true;
  const [top, flavor, name, ...rest] = file.split("/");
  return rest.length === 0 && (top === "main" || keep.has(top)) && isFlavor(flavor) && isScreenshotFile(name);
};

const apply = async (git: Git, tree: Tree, { folder, uploads, sha }: Change, open: number[]): Promise<Outcome> => {
  const keep = new Set(open.map(folderName));
  for (const file of [...tree.keys()]) if (!belongs(file, keep)) tree.delete(file);

  const baseline = await readManifest(git, tree);
  const outcome: Outcome = { stored: [], baseline };
  if (folder !== "main" && !open.includes(folder)) return outcome;
  if (folder !== "main") removeFolder(tree, `${folderName(folder)}/`);
  for (const { flavor, dir, files } of uploads) {
    const prefix = `${folderName(folder)}/${flavor}/`;
    removeFolder(tree, prefix);
    for (const file of files) await addBlob(git, tree, `${prefix}${file}`, { path: path.join(dir, file) });
    outcome.stored.push(flavor);
    if (folder === "main") baseline[flavor] = { sha, files };
  }
  if (folder === "main" && outcome.stored.length > 0) {
    await addBlob(git, tree, MANIFEST, { text: `${JSON.stringify(baseline, null, 2)}\n` });
  }
  return outcome;
};

const sameTree = (a: Tree, b: Tree) =>
  a.size === b.size && [...a].every(([file, entry]) => b.get(file)?.sha === entry.sha);

export const updateScreenshots = async (store: Store, change: Change): Promise<Outcome> => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "se2-screenshots-"));
  const git = new Git(dir, store.token);
  const remote = store.remote ?? `https://github.com/${store.repository}.git`;
  try {
    await git.run(["init", "--bare", "--quiet", "."]);
    await git.run(["remote", "add", "origin", remote]);

    for (let attempt = 1; ; attempt++) {
      let tip = "";
      let before: Tree = new Map();
      if (await git.run(["ls-remote", "origin", REF])) {
        await git.run(["fetch", "--quiet", "--depth", "1", "--filter=blob:none", "origin", `+${REF}:${LOCAL_TIP}`]);
        tip = await git.run(["rev-parse", LOCAL_TIP]);
        before = await readTree(git, tip);
      }
      const open = await change.openPullRequests();
      const after: Tree = new Map(before);
      const outcome = await apply(git, after, change, open);
      if (sameTree(before, after)) return outcome;

      await git.run(["read-tree", "--empty"]);
      const index = [...after].map(([file, { mode, sha }]) => `${mode} ${sha}\t${file}\0`).join("");
      await git.run(["update-index", "-z", "--index-info"], index);
      const tree = await git.run(["write-tree", "--missing-ok"]);
      const commit = await git.run(["commit-tree", tree, "-m", `Screenshots of ${folderName(change.folder)}`]);

      try {
        await git.run(["push", "--quiet", "origin", `${commit}:${REF}`, `--force-with-lease=${REF}:${tip}`]);
        return outcome;
      } catch (error) {
        if (attempt >= MAX_ATTEMPTS) throw error;
        await sleep(200 + Math.random() * 800);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
