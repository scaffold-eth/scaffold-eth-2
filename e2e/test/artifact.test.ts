import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { readArtifact } from "../report/artifact.ts";
import { PNG, pngHeader, results, tempDir, writeArtifact } from "./fixtures.ts";

test("a well-formed artifact is read with all its screenshots", () => {
  const dir = writeArtifact(tempDir(), results("hardhat"));
  const artifact = readArtifact(dir, "hardhat");
  assert.deepEqual(artifact?.results, results("hardhat"));
  assert.equal(artifact?.dir, dir);
});

test("an artifact that claims another flavor is ignored", () => {
  const root = tempDir();
  const dir = path.join(root, "e2e-hardhat");
  mkdirSync(dir);
  writeFileSync(path.join(dir, "results.json"), JSON.stringify(results("foundry")));
  assert.equal(readArtifact(dir, "hardhat"), undefined);
});

test("a missing, empty or malformed results.json yields no artifact", () => {
  const dir = tempDir();
  assert.equal(readArtifact(dir, "hardhat"), undefined);
  writeFileSync(path.join(dir, "results.json"), "");
  assert.equal(readArtifact(dir, "hardhat"), undefined);
  writeFileSync(path.join(dir, "results.json"), "{ not json");
  assert.equal(readArtifact(dir, "hardhat"), undefined);
  writeFileSync(path.join(dir, "results.json"), JSON.stringify({ ...results("hardhat"), screenshots: ["../x.png"] }));
  assert.equal(readArtifact(dir, "hardhat"), undefined);
});

test("a results.json that is a symlink is not followed", () => {
  const root = tempDir();
  const real = path.join(root, "real.json");
  writeFileSync(real, JSON.stringify(results("hardhat")));
  const dir = path.join(root, "e2e-hardhat");
  mkdirSync(dir);
  symlinkSync(real, path.join(dir, "results.json"));
  assert.equal(readArtifact(dir, "hardhat"), undefined);
});

test("only real PNG files are kept as screenshots", () => {
  const root = tempDir();
  const secret = path.join(root, "secret.png");
  writeFileSync(secret, PNG);
  const run = results("hardhat", {
    screenshots: ["home-after-faucet.png", "not-a-png.png", "missing.png", "linked.png", "empty.png", "huge.png"],
  });
  const dir = writeArtifact(
    root,
    { ...run, screenshots: ["home-after-faucet.png"] },
    {
      "not-a-png.png": Buffer.from("<svg onload=alert(1)>"),
      "empty.png": Buffer.alloc(0),
      "huge.png": Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]),
    },
  );
  symlinkSync(secret, path.join(dir, "linked.png"));
  writeFileSync(path.join(dir, "results.json"), JSON.stringify(run));

  assert.deepEqual(readArtifact(dir, "hardhat")?.results.screenshots, ["home-after-faucet.png"]);
});

test("a file that only starts like a PNG, or declares an absurd size, is not a screenshot", () => {
  const signature = PNG.subarray(0, 8);
  const candidates: Record<string, Buffer> = {
    "signature-only.png": Buffer.concat([signature, Buffer.alloc(40)]),
    "no-ihdr.png": Buffer.concat([signature, Buffer.from([0, 0, 0, 13]), Buffer.from("IDAT"), Buffer.alloc(20)]),
    "zero-wide.png": pngHeader(0, 800),
    "zero-high.png": pngHeader(1280, 0),
    "too-wide.png": pngHeader(8193, 800),
    "too-high.png": pngHeader(1280, 4_000_000_000),
    "truncated.png": pngHeader(1280, 800).subarray(0, 20),
    "largest.png": pngHeader(8192, 8192),
    "smallest.png": pngHeader(1, 1),
  };
  const run = results("hardhat", { screenshots: Object.keys(candidates) });
  const dir = writeArtifact(tempDir(), { ...run, screenshots: [] }, candidates);
  writeFileSync(path.join(dir, "results.json"), JSON.stringify(run));

  assert.deepEqual(readArtifact(dir, "hardhat")?.results.screenshots, ["largest.png", "smallest.png"]);
});

test("screenshots beyond 25 MB in total for one flavor are left out", () => {
  // Eight files of 3.5 MB each: the first seven are 24.5 MB, the eighth would pass 25 MB.
  const files = Array.from({ length: 8 }, (_, index) => `shot-${index}.png`);
  const big = Buffer.concat([PNG, Buffer.alloc(3.5 * 1024 * 1024 - PNG.length)]);
  const run = results("hardhat", { screenshots: [...files, "small.png"] });
  const dir = writeArtifact(
    tempDir(),
    { ...run, screenshots: [] },
    {
      ...Object.fromEntries(files.map(file => [file, big])),
      "small.png": PNG,
    },
  );
  writeFileSync(path.join(dir, "results.json"), JSON.stringify(run));

  // A file that still fits after a larger one was left out is kept.
  assert.deepEqual(readArtifact(dir, "hardhat")?.results.screenshots, [...files.slice(0, 7), "small.png"]);
});
