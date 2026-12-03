// The directory a run writes its results to. It is emptied at the start of every run, so it must
// be a directory this tool owns: `--out` is typed by a person and can point anywhere.

import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/** A file in every output directory. Only a directory that holds it is ever emptied. */
export const OUTPUT_MARKER = ".se2-e2e-output";

/** `dir` with symbolic links resolved, as far as it exists. */
const realPath = (dir: string): string => {
  const resolved = path.resolve(dir);
  if (existsSync(resolved)) return realpathSync(resolved);
  const parent = path.dirname(resolved);
  return parent === resolved ? resolved : path.join(realPath(parent), path.basename(resolved));
};

/** Whether `dir` is `parent` or lies inside it. */
const isWithin = (dir: string, parent: string) => {
  const relative = path.relative(parent, dir);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

const overlap = (first: string, second: string) => isWithin(first, second) || isWithin(second, first);

/**
 * Empties `outDir` and marks it as an output directory. `e2eDir`, where e2e keeps its own record
 * of a run, is emptied later, once the run knows no other run is using it. Throws, without
 * deleting anything, when either could hold something else: it overlaps the app under test or the
 * other directory, or `outDir` is the repository or one of its parents, or has content that no
 * earlier run put there.
 */
export const prepareOutputDir = ({
  outDir,
  e2eDir,
  appDir,
  repoRoot,
}: {
  outDir: string;
  e2eDir: string;
  appDir?: string;
  repoRoot: string;
}): void => {
  const out = realPath(outDir);
  const record = realPath(e2eDir);
  if (appDir !== undefined) {
    const app = realPath(appDir);
    if (overlap(out, app)) {
      throw new Error(
        `The output directory ${outDir} overlaps the app in ${appDir}, and it is emptied before a run. Pass another --out.`,
      );
    }
    if (overlap(record, app)) {
      throw new Error(
        `The app in ${appDir} overlaps ${e2eDir}, where e2e records a run, and that is emptied before a run. Pass another --app-dir.`,
      );
    }
  }
  if (isWithin(realPath(repoRoot), out)) {
    throw new Error(
      `The output directory ${outDir} holds this repository, and it is emptied before a run. Pass another --out.`,
    );
  }
  if (overlap(out, record)) {
    throw new Error(
      `The output directory ${outDir} overlaps ${e2eDir}, where e2e records a run. Both are emptied before a run. Pass another --out.`,
    );
  }
  if (existsSync(out)) {
    const ownedOrEmpty = readdirSync(out).length === 0 || existsSync(path.join(out, OUTPUT_MARKER));
    if (!ownedOrEmpty) {
      throw new Error(
        `The output directory ${outDir} is not empty and was not created by this tool (it has no ${OUTPUT_MARKER} file). ` +
          "It is emptied before a run, so pass another --out, or delete it yourself.",
      );
    }
    rmSync(out, { recursive: true, force: true });
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(
    path.join(out, OUTPUT_MARKER),
    "Output of `yarn verify:e2e`. This directory is emptied at the start of every run.\n",
  );
};
