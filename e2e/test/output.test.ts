import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { OUTPUT_MARKER, prepareOutputDir } from "../lib/output.ts";
import { tempDir } from "./fixtures.ts";

/** A stand-in for this repository, so the tests never point the real one at a delete. */
const sandbox = () => {
  const root = tempDir();
  const repoRoot = path.join(root, "repo");
  mkdirSync(path.join(repoRoot, "src"), { recursive: true });
  writeFileSync(path.join(repoRoot, "src/cli.ts"), "source");
  return { root, repoRoot, e2eDir: path.join(repoRoot, "e2e/.e2e/hardhat") };
};

test("a new output directory is created and marked as this tool's", () => {
  const { repoRoot, e2eDir } = sandbox();
  const outDir = path.join(repoRoot, "e2e-out/hardhat");
  prepareOutputDir({ outDir, repoRoot, e2eDir });
  assert.deepEqual(readdirSync(outDir), [OUTPUT_MARKER]);
});

test("the output of an earlier run is replaced", () => {
  const { repoRoot, e2eDir } = sandbox();
  const outDir = path.join(repoRoot, "e2e-out/hardhat");
  prepareOutputDir({ outDir, repoRoot, e2eDir });
  mkdirSync(path.join(outDir, "logs"));
  writeFileSync(path.join(outDir, "results.json"), "{}");

  prepareOutputDir({ outDir, repoRoot, e2eDir });
  assert.deepEqual(readdirSync(outDir), [OUTPUT_MARKER]);
});

test("an existing empty directory is used", () => {
  const { root, repoRoot, e2eDir } = sandbox();
  const outDir = path.join(root, "empty");
  mkdirSync(outDir);
  prepareOutputDir({ outDir, repoRoot, e2eDir });
  assert.deepEqual(readdirSync(outDir), [OUTPUT_MARKER]);
});

test("a directory with content this tool did not write is refused and left as it is", () => {
  const { root, repoRoot, e2eDir } = sandbox();
  // Someone's project that happens to be called like a flavor: `--out ~/projects` would reach it.
  const outDir = path.join(root, "projects/hardhat");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "package.json"), "{}");

  assert.throws(() => prepareOutputDir({ outDir, repoRoot, e2eDir }), /not empty and was not created by this tool/);
  assert.deepEqual(readdirSync(outDir), ["package.json"]);
});

test("an output directory that is the app, inside the app, or around the app is refused", () => {
  const { root, repoRoot, e2eDir } = sandbox();
  // `--app-dir apps/hardhat --out apps` makes the output directory the app itself.
  const appDir = path.join(root, "apps/hardhat");
  mkdirSync(path.join(appDir, "packages"), { recursive: true });
  writeFileSync(path.join(appDir, "package.json"), "{}");

  for (const outDir of [appDir, path.join(appDir, "e2e-out/hardhat"), path.join(root, "apps"), root]) {
    assert.throws(() => prepareOutputDir({ outDir, appDir, repoRoot, e2eDir }), /overlaps the app/, outDir);
  }
  assert.deepEqual(readdirSync(appDir).sort(), ["package.json", "packages"]);
});

test("a collision with the app is seen through a symbolic link", () => {
  const { root, repoRoot, e2eDir } = sandbox();
  const appDir = path.join(root, "apps/hardhat");
  mkdirSync(appDir, { recursive: true });
  writeFileSync(path.join(appDir, "package.json"), "{}");
  symlinkSync(path.join(root, "apps"), path.join(root, "link"));

  assert.throws(
    () => prepareOutputDir({ outDir: path.join(root, "link/hardhat"), appDir, repoRoot, e2eDir }),
    /overlaps/,
  );
  assert.ok(existsSync(path.join(appDir, "package.json")));
});

test("the repository, or a directory that holds it, is refused", () => {
  const { root, repoRoot, e2eDir } = sandbox();
  for (const outDir of [repoRoot, root]) {
    assert.throws(() => prepareOutputDir({ outDir, repoRoot, e2eDir }), /holds this repository/, outDir);
  }
  assert.ok(existsSync(path.join(repoRoot, "src/cli.ts")));
});

test("a source directory inside the repository is refused, because it was not created by this tool", () => {
  const { repoRoot, e2eDir } = sandbox();
  assert.throws(() => prepareOutputDir({ outDir: path.join(repoRoot, "src"), repoRoot, e2eDir }), /not empty/);
  assert.ok(existsSync(path.join(repoRoot, "src/cli.ts")));
});

test("an output directory or an app that overlaps e2e's own record of a run is refused before anything is deleted", () => {
  const { root, repoRoot, e2eDir } = sandbox();
  mkdirSync(path.join(e2eDir, "results"), { recursive: true });
  writeFileSync(path.join(e2eDir, "report.json"), "{}");

  // `--out e2e/.e2e` puts a flavor's results where e2e records that flavor's run.
  for (const outDir of [e2eDir, path.join(e2eDir, "results"), path.dirname(e2eDir)]) {
    assert.throws(() => prepareOutputDir({ outDir, repoRoot, e2eDir }), /where e2e records a run/, outDir);
  }
  // An app kept under e2e's directory would be deleted with it.
  const outDir = path.join(root, "e2e-out/hardhat");
  for (const appDir of [path.join(e2eDir, "my-app"), e2eDir, path.dirname(e2eDir)]) {
    assert.throws(() => prepareOutputDir({ outDir, appDir, repoRoot, e2eDir }), /Pass another --app-dir/, appDir);
  }
  assert.deepEqual(readdirSync(e2eDir).sort(), ["report.json", "results"]);
  assert.equal(existsSync(outDir), false);
});
