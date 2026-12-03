// The contract between the verifier (which writes results.json) and the report (which reads it).
// The report runs with write access to the repository and reads results.json from pull requests it
// does not trust, so `parseResults` accepts nothing beyond what is declared here.

export const FLAVORS = ["hardhat", "foundry"] as const;
export type Flavor = (typeof FLAVORS)[number];

/** Check ids are `<group>.<name>`. The order here is the row order of the summary table. */
export const GROUPS = [
  { id: "lifecycle", title: "Scaffold, chain, deploy, build" },
  { id: "home", title: "Home and faucets" },
  { id: "debug", title: "Debug Contracts" },
  { id: "explorer", title: "Block Explorer" },
  { id: "wallet", title: "Wallet dropdown" },
  { id: "theme", title: "Theme" },
  { id: "mobile", title: "Mobile" },
  { id: "layout", title: "Layout" },
  { id: "clean", title: "Console and page errors" },
] as const;
export type GroupId = (typeof GROUPS)[number]["id"];

/** The four views every report shows first, Before (`main`) next to After (PR). */
export const CORE_VIEWS = [
  { file: "home-after-faucet.png", title: "Home after faucet" },
  { file: "faucet-modal.png", title: "Local Faucet modal" },
  { file: "debug-after-write.png", title: "Debug Contracts after write" },
  { file: "explorer-list.png", title: "Block Explorer" },
] as const;

export const CLS_LIMIT = 0.1;

/** `known` is a failure listed in ../known-failures.ts: reported, but it does not fail the run. */
export const STATUSES = ["pass", "fail", "skip", "known"] as const;
export type CheckStatus = (typeof STATUSES)[number];

export type CheckResult = {
  id: string;
  status: CheckStatus;
  durationMs: number;
  /** Why it failed, is a known failure, or was skipped. The only free text in the file. */
  error?: string;
  /** File name of the screenshot that shows the failure. */
  screenshot?: string;
};

export type Results = {
  schema: 1;
  flavor: Flavor;
  durationMs: number;
  checks: CheckResult[];
  /** File names of every screenshot, in capture order. */
  screenshots: string[];
  /** Measured numbers, such as `cls.home-desktop`. */
  metrics: Record<string, number>;
};

const CHECK_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const METRIC_ID = CHECK_ID;
const SCREENSHOT_FILE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.png$/;
const MAX_ID_LENGTH = 64;
const MAX_CHECKS = 200;
const MAX_SCREENSHOTS = 80;
const MAX_METRICS = 50;
export const MAX_ERROR_LENGTH = 2000;
const MAX_DURATION_MS = 6 * 60 * 60 * 1000;

export const isFlavor = (value: unknown): value is Flavor => FLAVORS.includes(value as Flavor);

export const isScreenshotFile = (value: unknown): value is string =>
  typeof value === "string" && value.length <= MAX_ID_LENGTH && SCREENSHOT_FILE.test(value);

export const groupOf = (checkId: string): GroupId | undefined =>
  GROUPS.find(group => checkId.startsWith(`${group.id}.`))?.id;

export const isCheckId = (value: unknown): value is string =>
  typeof value === "string" && value.length <= MAX_ID_LENGTH && CHECK_ID.test(value) && groupOf(value) !== undefined;

const fail = (what: string): never => {
  throw new Error(`Invalid results.json: ${what}`);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const onlyKeys = (value: Record<string, unknown>, allowed: readonly string[], where: string) => {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(`unexpected key "${key.slice(0, 40)}" in ${where}`);
  }
};

const duration = (value: unknown, where: string): number => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_DURATION_MS) {
    fail(`${where} is not a duration`);
  }
  return Math.round(value as number);
};

const parseCheck = (value: unknown, index: number): CheckResult => {
  const where = `checks[${index}]`;
  if (!isRecord(value)) return fail(`${where} is not an object`);
  onlyKeys(value, ["id", "status", "durationMs", "error", "screenshot"], where);

  const { id, status, error, screenshot } = value;
  if (!isCheckId(id)) return fail(`${where}.id is not a known check id`);
  if (!STATUSES.includes(status as CheckStatus)) return fail(`${where}.status is not a status`);
  if (error !== undefined && (typeof error !== "string" || error.length > MAX_ERROR_LENGTH)) {
    return fail(`${where}.error is not a short string`);
  }
  if (screenshot !== undefined && !isScreenshotFile(screenshot)) {
    return fail(`${where}.screenshot is not a screenshot file name`);
  }

  return {
    id,
    status: status as CheckStatus,
    durationMs: duration(value.durationMs, `${where}.durationMs`),
    ...(error === undefined ? {} : { error }),
    ...(screenshot === undefined ? {} : { screenshot }),
  };
};

/** Parses results.json from an untrusted source. Throws on anything that is not exactly the declared shape. */
export const parseResults = (input: unknown): Results => {
  if (!isRecord(input)) return fail("not an object");
  onlyKeys(input, ["schema", "flavor", "durationMs", "checks", "screenshots", "metrics"], "the top level");

  const { schema, flavor, checks, screenshots, metrics } = input;
  if (schema !== 1) return fail("unknown schema");
  if (!isFlavor(flavor)) return fail("unknown flavor");
  if (!Array.isArray(checks) || checks.length > MAX_CHECKS) return fail("checks is not a short list");
  if (!Array.isArray(screenshots) || screenshots.length > MAX_SCREENSHOTS) {
    return fail("screenshots is not a short list");
  }
  if (!isRecord(metrics) || Object.keys(metrics).length > MAX_METRICS) return fail("metrics is not a small object");

  const parsedChecks = checks.map(parseCheck);
  if (new Set(parsedChecks.map(check => check.id)).size !== parsedChecks.length) return fail("duplicate check id");

  const parsedScreenshots = screenshots.map((file, index) =>
    isScreenshotFile(file) ? file : fail(`screenshots[${index}] is not a screenshot file name`),
  );
  if (new Set(parsedScreenshots).size !== parsedScreenshots.length) return fail("duplicate screenshot");

  const parsedMetrics: Record<string, number> = {};
  for (const [key, value] of Object.entries(metrics)) {
    if (key.length > MAX_ID_LENGTH || !METRIC_ID.test(key)) return fail("metric name is not an id");
    if (typeof value !== "number" || !Number.isFinite(value)) return fail(`metric ${key} is not a number`);
    parsedMetrics[key] = value;
  }

  return {
    schema: 1,
    flavor,
    durationMs: duration(input.durationMs, "durationMs"),
    checks: parsedChecks,
    screenshots: parsedScreenshots,
    metrics: parsedMetrics,
  };
};
