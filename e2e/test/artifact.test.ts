import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { readArtifact } from "../report/artifact.ts";
import { PNG, results, tempDir, writeArtifact } from "./fixtures.ts";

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

test("screenshots beyond the total size for one flavor are left out, smaller ones that still fit are kept", () => {
  const files = Array.from({ length: 8 }, (_, index) => `shot-${index}.png`);
  const big = Buffer.concat([PNG, Buffer.alloc(3_500_000 - PNG.length)]);
  const run = results("hardhat", { screenshots: [...files, files[0], "small.png"] });
  const dir = writeArtifact(
    tempDir(),
    { ...run, screenshots: [] },
    {
      ...Object.fromEntries(files.map(file => [file, big])),
      "small.png": PNG,
    },
  );
  writeFileSync(path.join(dir, "results.json"), JSON.stringify(run));

  assert.deepEqual(readArtifact(dir, "hardhat")?.results.screenshots, [...files.slice(0, 7), "small.png"]);
});
