// Reads what a verification run uploaded. The run may belong to a pull request from a fork, so
// nothing here is trusted: results.json has to parse as exactly the declared shape, and a screenshot
// is used only if it is a regular file whose header says it is a PNG of a sane size, within a
// total size per flavor. Nothing is executed and no image is decoded.

import { closeSync, lstatSync, openSync, readFileSync, readSync } from "node:fs";
import path from "node:path";
import { type Flavor, parseResults, type Results } from "../lib/results.ts";

const MAX_RESULTS_BYTES = 1024 * 1024;
const MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024;
/** All screenshots of one flavor together. A real run stores about 3 MB. */
const MAX_TOTAL_SCREENSHOT_BYTES = 25 * 1024 * 1024;
const MAX_DIMENSION = 8192;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** The signature, then the first chunk's length, its type `IHDR`, and the image's width and height. */
const PNG_HEADER_BYTES = PNG_SIGNATURE.length + 16;
const IHDR_LENGTH = 13;

export type Artifact = {
  /** Directory the screenshots are in. */
  dir: string;
  /** The run's results. `screenshots` lists only the files that are present and valid. */
  results: Results;
};

/** Size in bytes of a regular file of at most `maxBytes` that is not empty, or undefined. Never follows a link. */
const regularFileSize = (file: string, maxBytes: number): number | undefined => {
  try {
    const stat = lstatSync(file);
    return stat.isFile() && stat.size > 0 && stat.size <= maxBytes ? stat.size : undefined;
  } catch {
    return undefined;
  }
};

/** Size in bytes of `file` when it is a PNG whose header declares a width and height from 1 to 8192, or undefined. */
const pngSize = (file: string): number | undefined => {
  const size = regularFileSize(file, MAX_SCREENSHOT_BYTES);
  if (size === undefined || size < PNG_HEADER_BYTES) return undefined;
  const header = Buffer.alloc(PNG_HEADER_BYTES);
  const handle = openSync(file, "r");
  try {
    if (readSync(handle, header, 0, header.length, 0) !== header.length) return undefined;
  } finally {
    closeSync(handle);
  }
  const isPng =
    header.subarray(0, 8).equals(PNG_SIGNATURE) &&
    header.readUInt32BE(8) === IHDR_LENGTH &&
    header.toString("latin1", 12, 16) === "IHDR";
  const [width, height] = [header.readUInt32BE(16), header.readUInt32BE(20)];
  const sane = (pixels: number) => pixels >= 1 && pixels <= MAX_DIMENSION;
  return isPng && sane(width) && sane(height) ? size : undefined;
};

/** The artifact of `flavor` in `dir`, or undefined when there is none or it is not valid. */
export const readArtifact = (dir: string, flavor: Flavor): Artifact | undefined => {
  const resultsFile = path.join(dir, "results.json");
  if (regularFileSize(resultsFile, MAX_RESULTS_BYTES) === undefined) return undefined;
  try {
    const results = parseResults(JSON.parse(readFileSync(resultsFile, "utf8")));
    if (results.flavor !== flavor) return undefined;
    let total = 0;
    // File names passed `parseResults`, so they cannot leave `dir`.
    const screenshots = results.screenshots.filter(file => {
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
