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
  return { root, repoRoot };
};

test("a new output directory is created and marked as this tool's", () => {
  const { repoRoot } = sandbox();
  const outDir = path.join(repoRoot, "e2e-out/hardhat");
  prepareOutputDir({ outDir, repoRoot });
  assert.deepEqual(readdirSync(outDir), [OUTPUT_MARKER]);
});

test("the output of an earlier run is replaced", () => {
  const { repoRoot } = sandbox();
  const outDir = path.join(repoRoot, "e2e-out/hardhat");
  prepareOutputDir({ outDir, repoRoot });
  mkdirSync(path.join(outDir, "logs"));
  writeFileSync(path.join(outDir, "results.json"), "{}");

  prepareOutputDir({ outDir, repoRoot });
  assert.deepEqual(readdirSync(outDir), [OUTPUT_MARKER]);
});

test("an existing empty directory is used", () => {
  const { root, repoRoot } = sandbox();
  const outDir = path.join(root, "empty");
  mkdirSync(outDir);
  prepareOutputDir({ outDir, repoRoot });
  assert.deepEqual(readdirSync(outDir), [OUTPUT_MARKER]);
});

test("a directory with content this tool did not write is refused and left as it is", () => {
  const { root, repoRoot } = sandbox();
  // Someone's project that happens to be called like a flavor: `--out ~/projects` would reach it.
  const outDir = path.join(root, "projects/hardhat");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "package.json"), "{}");

  assert.throws(() => prepareOutputDir({ outDir, repoRoot }), /not empty and was not created by this tool/);
  assert.deepEqual(readdirSync(outDir), ["package.json"]);
});

test("an output directory that is the app, inside the app, or around the app is refused", () => {
  const { root, repoRoot } = sandbox();
  // `--app-dir apps/hardhat --out apps` makes the output directory the app itself.
  const appDir = path.join(root, "apps/hardhat");
  mkdirSync(path.join(appDir, "packages"), { recursive: true });
  writeFileSync(path.join(appDir, "package.json"), "{}");

  for (const outDir of [appDir, path.join(appDir, "e2e-out/hardhat"), path.join(root, "apps"), root]) {
    assert.throws(() => prepareOutputDir({ outDir, appDir, repoRoot }), /overlaps the app/, outDir);
  }
  assert.deepEqual(readdirSync(appDir).sort(), ["package.json", "packages"]);
});

test("a collision with the app is seen through a symbolic link", () => {
  const { root, repoRoot } = sandbox();
  const appDir = path.join(root, "apps/hardhat");
  mkdirSync(appDir, { recursive: true });
  writeFileSync(path.join(appDir, "package.json"), "{}");
  symlinkSync(path.join(root, "apps"), path.join(root, "link"));

  assert.throws(() => prepareOutputDir({ outDir: path.join(root, "link/hardhat"), appDir, repoRoot }), /overlaps/);
  assert.ok(existsSync(path.join(appDir, "package.json")));
});

test("the repository, or a directory that holds it, is refused", () => {
  const { root, repoRoot } = sandbox();
  for (const outDir of [repoRoot, root]) {
    assert.throws(() => prepareOutputDir({ outDir, repoRoot }), /holds this repository/, outDir);
  }
  assert.ok(existsSync(path.join(repoRoot, "src/cli.ts")));
});

test("a source directory inside the repository is refused, because it was not created by this tool", () => {
  const { repoRoot } = sandbox();
  assert.throws(() => prepareOutputDir({ outDir: path.join(repoRoot, "src"), repoRoot }), /not empty/);
  assert.ok(existsSync(path.join(repoRoot, "src/cli.ts")));
});
