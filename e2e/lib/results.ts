export const FLAVORS = ["hardhat", "foundry"] as const;
export type Flavor = (typeof FLAVORS)[number];

export const GROUPS_IN_TABLE_ORDER = [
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
export type GroupId = (typeof GROUPS_IN_TABLE_ORDER)[number]["id"];

export const CORE_VIEWS = [
  { file: "home-after-faucet.png", title: "Home after faucet" },
  { file: "faucet-modal.png", title: "Local Faucet modal" },
  { file: "debug-after-write.png", title: "Debug Contracts after write" },
  { file: "explorer-list.png", title: "Block Explorer" },
] as const;

export const CLS_LIMIT = 0.1;

export const STATUSES = ["pass", "fail", "skip", "known"] as const;
export type CheckStatus = (typeof STATUSES)[number];

export type CheckResult = {
  id: string;
  status: CheckStatus;
  durationMs: number;
  error?: string;
  screenshot?: string;
};

export type Results = {
  schema: 1;
  flavor: Flavor;
  durationMs: number;
  checks: CheckResult[];
  screenshots: string[];
  metrics: Record<string, number>;
};

const CHECK_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const MAX_ID_LENGTH = 64;
const SCREENSHOT_FILE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.png$/;
export const MAX_ERROR_LENGTH = 2000;

export const isFlavor = (value: unknown): value is Flavor => FLAVORS.includes(value as Flavor);

export const isScreenshotFile = (value: unknown): value is string =>
  typeof value === "string" && SCREENSHOT_FILE.test(value);

export const groupOf = (checkId: string): GroupId | undefined =>
  GROUPS_IN_TABLE_ORDER.find(group => checkId.startsWith(`${group.id}.`))?.id;

const fail = (what: string): never => {
  throw new Error(`Invalid results.json: ${what}`);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

const duration = (value: unknown, where: string): number =>
  isNumber(value) && value >= 0 ? Math.round(value) : fail(`${where} is not a duration`);

const parseCheck = (value: unknown, index: number): CheckResult => {
  const where = `checks[${index}]`;
  if (!isRecord(value)) return fail(`${where} is not an object`);
  const { id, status, error, screenshot } = value;
  if (typeof id !== "string" || id.length > MAX_ID_LENGTH || !CHECK_ID.test(id) || !groupOf(id)) {
    return fail(`${where}.id is not a known check id`);
  }
  if (!STATUSES.includes(status as CheckStatus)) return fail(`${where}.status is not a status`);
  if (error !== undefined && typeof error !== "string") return fail(`${where}.error is not a string`);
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

export const parseResults = (input: unknown): Results => {
  if (!isRecord(input)) return fail("not an object");
  const { schema, flavor, checks, screenshots, metrics } = input;
  if (schema !== 1) return fail("unknown schema");
  if (!isFlavor(flavor)) return fail("unknown flavor");
  if (!Array.isArray(checks)) return fail("checks is not a list");
  if (!Array.isArray(screenshots)) return fail("screenshots is not a list");
  if (!isRecord(metrics)) return fail("metrics is not an object");

  const parsedMetrics: Record<string, number> = {};
  for (const [key, value] of Object.entries(metrics)) {
    if (key.length > MAX_ID_LENGTH || !CHECK_ID.test(key)) return fail("metric name is not an id");
    if (!isNumber(value)) return fail(`metric ${key} is not a number`);
    parsedMetrics[key] = value;
  }

  return {
    schema: 1,
    flavor,
    durationMs: duration(input.durationMs, "durationMs"),
    checks: checks.map(parseCheck),
    screenshots: screenshots.map((file, index) =>
      isScreenshotFile(file) ? file : fail(`screenshots[${index}] is not a screenshot file name`),
    ),
    metrics: parsedMetrics,
  };
};
