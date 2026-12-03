// Shared builders for the tests.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CheckResult, Flavor, Results } from "../lib/results.ts";

/** The start of a PNG file of `width` x `height` pixels: the signature and the IHDR chunk. */
export const pngHeader = (width: number, height: number): Buffer => {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write("IHDR", 4, "latin1");
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  // Bit depth 8, color type 6 (RGBA). The checksum that ends the chunk is left at zero.
  ihdr.writeUInt8(8, 16);
  ihdr.writeUInt8(6, 17);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr]);
};

export const PNG = pngHeader(1280, 800);

const tempDirs: string[] = [];
process.on("exit", () => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** A new empty directory that is removed when the test process ends. */
export const tempDir = (): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "se2-e2e-test-"));
  tempDirs.push(dir);
  return dir;
};

export const results = (flavor: Flavor, overrides: Partial<Results> = {}): Results => ({
  schema: 1,
  flavor,
  durationMs: 61_000,
  checks: [
    { id: "lifecycle.chain", status: "pass", durationMs: 2000 },
    { id: "home.render", status: "pass", durationMs: 1000 },
    { id: "home.header-faucet", status: "pass", durationMs: 1500 },
  ],
  screenshots: ["home-after-faucet.png", "faucet-modal.png", "debug-after-write.png", "explorer-list.png"],
  metrics: { "cls.home-desktop": 0.04 },
  ...overrides,
});

export const failedCheck = (overrides: Partial<CheckResult> = {}): CheckResult => ({
  id: "home.footer-faucet",
  status: "fail",
  durationMs: 15_000,
  error: "Expected the header balance to be 1.5000 ETH",
  screenshot: "fail-home-footer-faucet.png",
  ...overrides,
});

/** Writes an artifact directory the way the verification workflow uploads it. */
export const writeArtifact = (root: string, run: Results, extraFiles: Record<string, Buffer> = {}): string => {
  const dir = path.join(root, `e2e-${run.flavor}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "results.json"), JSON.stringify(run));
  for (const file of run.screenshots) writeFileSync(path.join(dir, file), PNG);
  for (const [file, content] of Object.entries(extraFiles)) writeFileSync(path.join(dir, file), content);
  return dir;
};
