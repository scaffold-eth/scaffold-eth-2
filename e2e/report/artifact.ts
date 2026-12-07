import { closeSync, lstatSync, openSync, readFileSync, readSync } from "node:fs";
import path from "node:path";
import { type Flavor, parseResults, type Results } from "../lib/results.ts";

const MAX_RESULTS_BYTES = 1024 * 1024;
const MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_SCREENSHOT_BYTES = 25 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type Artifact = { dir: string; results: Results };

const regularFileSize = (file: string, maxBytes: number): number | undefined => {
  try {
    const stat = lstatSync(file);
    return stat.isFile() && stat.size > 0 && stat.size <= maxBytes ? stat.size : undefined;
  } catch {
    return undefined;
  }
};

const pngSize = (file: string): number | undefined => {
  const size = regularFileSize(file, MAX_SCREENSHOT_BYTES);
  if (size === undefined || size < PNG_SIGNATURE.length) return undefined;
  const signature = Buffer.alloc(PNG_SIGNATURE.length);
  const handle = openSync(file, "r");
  try {
    readSync(handle, signature, 0, signature.length, 0);
  } finally {
    closeSync(handle);
  }
  return signature.equals(PNG_SIGNATURE) ? size : undefined;
};

export const readArtifact = (dir: string, flavor: Flavor): Artifact | undefined => {
  const resultsFile = path.join(dir, "results.json");
  if (regularFileSize(resultsFile, MAX_RESULTS_BYTES) === undefined) return undefined;
  try {
    const results = parseResults(JSON.parse(readFileSync(resultsFile, "utf8")));
    if (results.flavor !== flavor) return undefined;
    let total = 0;
    const screenshots = [...new Set(results.screenshots)].filter(file => {
      const size = pngSize(path.join(dir, file));
      if (size === undefined || total + size > MAX_TOTAL_SCREENSHOT_BYTES) return false;
      total += size;
      return true;
    });
    return { dir, results: { ...results, screenshots } };
  } catch (error) {
    console.warn(`Ignoring the ${flavor} artifact: ${(error as Error).message}`);
    return undefined;
  }
};
