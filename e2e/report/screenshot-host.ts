// Where screenshots are stored and what their URLs are. Nothing else knows, so moving them to a
// dedicated repository or to an object store means rewriting this one file.
//
// Today they live on `ci-screenshots`, an orphan branch of this repository that always holds
// exactly one commit:
//
//   main/manifest.json                which commit, run and files each flavor's baseline holds
//   main/<flavor>/<file>.png          the baseline: the latest passing run on `main`
//   pr-<number>/<flavor>/...          the latest run of every open pull request
//   pr-<number>/before/<flavor>/...   the baseline as it was when that run was published
//
// Publishing builds the next commit from the previous one's tree and pushes it only if the branch
// has not moved in between, then retries. Every attempt asks again which pull requests are open,
// after it has read the branch, so a decision is never based on a state older than the tree it
// changes. Concurrent publishers therefore never lose each other's folders, and a pull request
// that closed meanwhile is not brought back, with or without a workflow concurrency group.

import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { CORE_VIEWS, type Flavor, FLAVORS, isFlavor, isScreenshotFile } from "../lib/results.ts";

const BRANCH = "ci-screenshots";
const REF = `refs/heads/${BRANCH}`;
const LOCAL_TIP = "refs/e2e/tip";
const MANIFEST = "main/manifest.json";
const MAX_ATTEMPTS = 6;

export type Store = {
  /** `owner/name` of the repository that hosts the screenshots. */
  repository: string;
  token: string;
  /** Git URL to push to. Defaults to the repository on github.com. Tests point it at a local repository. */
  remote?: string;
};

/** `main`, or the number of a pull request. */
export type Folder = "main" | number;

/** One flavor's screenshots on disk: `files` are names inside `dir`. */
export type Upload = { flavor: Flavor; dir: string; files: string[] };

/** A run of the verification workflow: GitHub's id of the run, and which attempt of it. */
export type RunRef = { id: number; attempt: number };

/** Whether `a` is a later run than `b`, or a later attempt of the same run. */
export const isNewerRun = (a: RunRef, b: RunRef) => a.id > b.id || (a.id === b.id && a.attempt > b.attempt);

/** What the baseline holds per flavor: the commit of `main` it shows, the run that produced it, and its files. */
export type Baseline = Partial<Record<Flavor, { sha: string; files: string[]; run: RunRef }>>;

/** The baseline screenshots a pull request's report is compared with: the commit they show, and the files copied. */
export type Before = Partial<Record<Flavor, { sha: string; files: string[] }>>;

const folderName = (folder: Folder) => (folder === "main" ? "main" : `pr-${folder}`);

/** `before` is a pull request's own copy of the baseline, as opposed to the screenshots of its run. */
const flavorPath = (folder: Folder, flavor: Flavor, snapshot: "run" | "before") =>
  `${folderName(folder)}/${snapshot === "before" ? "before/" : ""}${flavor}`;

/**
 * URL of a stored screenshot. The path is the same for every run, so a version is added to make
 * the URL new whenever the image is: GitHub caches images by URL. The version names the commit the
 * image shows and the run that published it, so a rerun of the same commit gets new URLs as well.
 */
export const screenshotUrl = (
  repository: string,
  {
    folder,
    flavor,
    file,
    snapshot = "run",
  }: { folder: Folder; flavor: Flavor; file: string; snapshot?: "run" | "before" },
  { sha, run }: { sha: string; run: RunRef },
): string =>
  `https://raw.githubusercontent.com/${repository}/${BRANCH}/${flavorPath(folder, flavor, snapshot)}/${file}` +
  `?v=${sha.slice(0, 12)}-${run.id}-${run.attempt}`;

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
      // The token travels in the environment, so it never shows up in a process list or a log.
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
    };
  }

  run(args: string[], stdin?: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = execFile(
        "git",
        args,
        { env: this.env, cwd: this.dir, maxBuffer: 64 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error) reject(new Error(`git ${args[0]} failed: ${stderr.trim() || error.message}`));
          else resolve(stdout.trim());
        },
      );
      child.stdin?.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code !== "EPIPE") reject(err);
      });
      if (stdin !== undefined) child.stdin?.end(stdin);
      else child.stdin?.end();
    });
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
  try {
    const parsed = JSON.parse(await git.run(["cat-file", "blob", entry.sha])) as Record<string, unknown>;
    const baseline: Baseline = {};
    // A baseline stored before runs were recorded counts as older than any run.
    const count = (value: unknown) => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : 0);
    for (const flavor of FLAVORS) {
      const value = parsed[flavor] as
        | { sha?: unknown; files?: unknown; run?: { id?: unknown; attempt?: unknown } }
        | undefined;
      if (typeof value?.sha === "string" && /^[0-9a-f]{40}$/.test(value.sha) && Array.isArray(value.files)) {
        baseline[flavor] = {
          sha: value.sha,
          files: value.files.filter(isScreenshotFile),
          run: { id: count(value.run?.id), attempt: count(value.run?.attempt) },
        };
      }
    }
    return baseline;
  } catch {
    return {};
  }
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
  /** Replace this folder's screenshots with `uploads`. Omit to only prune. */
  publish?: {
    folder: Folder;
    uploads: Upload[];
    /** The commit the screenshots show. */
    sha: string;
    /** The run that took them. On `main`, a run never replaces the baseline of a newer one. */
    run: RunRef;
    /**
     * For a pull request: whether it is still open at the commit the run verified. Asked on every
     * attempt. When it is not, nothing is stored for it.
     */
    stillCurrent?: () => Promise<boolean>;
  };
  /**
   * Numbers of the pull requests that are open. Every other `pr-<number>` folder is removed. Asked
   * on every attempt, after the branch was read.
   */
  openPullRequests: () => Promise<number[]>;
};

export type Outcome = {
  /** The baseline as it is afterwards. */
  baseline: Baseline;
  /** The flavors whose screenshots were stored. */
  stored: Flavor[];
  /** False when a pull request's screenshots were not stored because it closed or has newer commits. */
  current: boolean;
  /** For a pull request: the baseline that was copied into its folder for the Before column. */
  before: Before;
};

const CORE_VIEW_FILES: readonly string[] = CORE_VIEWS.map(view => view.file);

/** Whether `file` is something this module stores, given the folders of open pull requests in `keep`. */
const belongs = (file: string, keep: Set<string>): boolean => {
  if (file === MANIFEST) return true;
  const parts = file.split("/");
  const [top] = parts;
  if (top !== "main" && !keep.has(top)) return false;
  if (parts.length === 3) return isFlavor(parts[1]) && isScreenshotFile(parts[2]);
  return (
    parts.length === 4 &&
    top !== "main" &&
    parts[1] === "before" &&
    isFlavor(parts[2]) &&
    CORE_VIEW_FILES.includes(parts[3])
  );
};

const apply = async (
  git: Git,
  tree: Tree,
  { publish }: Change,
  { open, current }: { open: number[]; current: boolean },
): Promise<Outcome> => {
  const keep = new Set(open.map(number => `pr-${number}`));
  if (publish && publish.folder !== "main" && current) keep.add(folderName(publish.folder));
  for (const file of [...tree.keys()]) if (!belongs(file, keep)) tree.delete(file);

  const baseline = await readManifest(git, tree);
  const outcome: Outcome = { baseline, stored: [], current, before: {} };
  if (!publish || !current) return outcome;
  const { folder, uploads, sha, run } = publish;
  const store = async ({ flavor, dir, files }: Upload) => {
    removeFolder(tree, `${flavorPath(folder, flavor, "run")}/`);
    for (const file of files) {
      await addBlob(git, tree, `${flavorPath(folder, flavor, "run")}/${file}`, { path: path.join(dir, file) });
    }
    outcome.stored.push(flavor);
  };

  if (folder === "main") {
    // The baseline keeps a flavor that did not pass this time, and one that a newer run stored.
    for (const upload of uploads) {
      const stored = baseline[upload.flavor];
      if (stored && isNewerRun(stored.run, run)) continue;
      await store(upload);
      baseline[upload.flavor] = { sha, files: upload.files, run };
    }
    if (outcome.stored.length > 0) {
      await addBlob(git, tree, MANIFEST, { text: `${JSON.stringify(baseline, null, 2)}\n` });
    }
    return outcome;
  }

  // A pull request's folder shows its latest run only, next to the baseline as it is right now.
  // The copy keeps the Before column of its report showing this baseline when `main` moves on.
  removeFolder(tree, `${folderName(folder)}/`);
  for (const upload of uploads) {
    await store(upload);
    const stored = baseline[upload.flavor];
    if (!stored) continue;
    const copied: string[] = [];
    for (const file of CORE_VIEW_FILES) {
      const entry = stored.files.includes(file) && tree.get(`${flavorPath("main", upload.flavor, "run")}/${file}`);
      if (!entry) continue;
      tree.set(`${flavorPath(folder, upload.flavor, "before")}/${file}`, entry);
      copied.push(file);
    }
    outcome.before[upload.flavor] = { sha: stored.sha, files: copied };
  }
  return outcome;
};

const sameTree = (a: Tree, b: Tree) =>
  a.size === b.size && [...a].every(([file, entry]) => b.get(file)?.sha === entry.sha);

/**
 * Applies `change` to the screenshot branch and returns what it did. Safe to run concurrently
 * with other publishers.
 */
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
        // Only the tree is needed. Blobs that stay are never downloaded.
        await git.run(["fetch", "--quiet", "--depth", "1", "--filter=blob:none", "origin", `+${REF}:${LOCAL_TIP}`]);
        tip = await git.run(["rev-parse", LOCAL_TIP]);
        before = await readTree(git, tip);
      }
      // Asked only now that the branch has been read: a folder on it belongs to a pull request
      // that was open before this answer, so a pull request that is missing from it has closed.
      const open = await change.openPullRequests();
      const current = (await change.publish?.stillCurrent?.()) ?? true;
      const after: Tree = new Map(before);
      const outcome = await apply(git, after, change, { open, current });
      if (sameTree(before, after)) return outcome;

      await git.run(["read-tree", "--empty"]);
      const index = [...after].map(([file, { mode, sha }]) => `${mode} ${sha}\t${file}\0`).join("");
      await git.run(["update-index", "-z", "--index-info"], index);
      const tree = await git.run(["write-tree", "--missing-ok"]);
      const subject = change.publish
        ? `Screenshots of ${folderName(change.publish.folder)}`
        : "Prune closed pull requests";
      const commit = await git.run(["commit-tree", tree, "-m", subject]);

      try {
        // The lease makes the push fail when another publisher moved the branch since `ls-remote`.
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
