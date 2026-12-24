import { KNOWN_FAILURES, type KnownFailure } from "../known-failures.ts";
import {
  type CheckResult,
  CLS_LIMIT,
  CORE_VIEWS,
  type Flavor,
  FLAVORS,
  groupOf,
  GROUPS_IN_TABLE_ORDER,
  type Results,
} from "../lib/results.ts";

export const MARKER = "<!-- se2-e2e-report -->";

const FLAVOR_NAMES: Record<Flavor, string> = { hardhat: "Hardhat", foundry: "Foundry" };
const MAX_FAILURES_SHOWN = 8;
const MAX_KNOWN_SHOWN = 10;
const MAX_GALLERY_IMAGES = 60;
const MAX_ERROR_SHOWN = 400;
// GitHub rejects a comment longer than 65,536 characters.
export const MAX_COMMENT_LENGTH = 65_000;
const INVISIBLE_OR_CONTROL_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;

export type CommentInput = {
  results: Partial<Record<Flavor, Results>>;
  screenshotUrl: (flavor: Flavor, file: string) => string;
  baseline: Partial<Record<Flavor, { sha: string; url: (file: string) => string | undefined }>>;
  sha: string;
  runUrl?: string;
  githubConclusions?: { run: string; jobs: Partial<Record<Flavor, string>> };
};

export const codeBlock = (text: string, maxLength = MAX_ERROR_SHOWN): string => {
  const oneLine = text
    .replace(/\n+/g, "; ")
    .replace(INVISIBLE_OR_CONTROL_CHARS, " ")
    .replace(/\s+/g, " ")
    .replaceAll("`", "'")
    .trim();
  const characters = [...oneLine];
  const cut = characters.length > maxLength ? `${characters.slice(0, maxLength).join("")}…` : oneLine;
  return `\`\`\`text\n${cut}\n\`\`\``;
};

const seconds = (ms: number) => {
  const total = Math.round(ms / 1000);
  return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s`;
};

const shortSha = (sha: string) => sha.slice(0, 7);

const titleOf = (file: string) => file.replace(/\.png$/, "").replaceAll("-", " ");

const image = (url: string, alt: string, width: number) =>
  `<a href="${url}"><img src="${url}" alt="${alt}" width="${width}"></a>`;

const summaryCell = (checks: CheckResult[] | undefined, durationMs?: number): string => {
  if (!checks) return "⚠️ no results";
  if (checks.length === 0) return "–";
  const count = (status: CheckResult["status"]) => checks.filter(check => check.status === status).length;
  const [passed, failed, known] = [count("pass"), count("fail"), count("known")];
  const time = seconds(durationMs ?? checks.reduce((sum, check) => sum + check.durationMs, 0));
  const knownNote = known > 0 ? ` · ⚠️ ${known} known` : "";
  if (failed > 0) return `❌ ${passed}/${checks.length}${knownNote} · ${time}`;
  if (passed + known === 0) return "⏭️ skipped";
  return `✅ ${passed}/${checks.length}${knownNote} · ${time}`;
};

const jobEnding = (conclusion: string): string =>
  ({ failure: "failed", cancelled: "was cancelled", timed_out: "timed out", skipped: "did not run" })[conclusion] ??
  "did not pass";

const totalCell = (run: Results | undefined, { githubConclusions }: CommentInput, flavor: Flavor): string => {
  const cell = run ? summaryCell(run.checks, run.durationMs) : summaryCell(undefined);
  const job = githubConclusions?.jobs[flavor];
  if (job === undefined || job === "success" || cell.startsWith("❌")) return cell;
  if (job === "skipped") return "⏭️ did not run";
  const passed = run?.checks.filter(check => check.status === "pass").length;
  return `❌ job ${jobEnding(job)} · ${run ? `results list ${passed}/${run.checks.length}` : "no results"}`;
};

const headline = ({ githubConclusions }: CommentInput): string[] => {
  if (!githubConclusions) return [];
  return [githubConclusions.run === "success" ? "### ✅ E2E verification passed" : "### ❌ E2E verification failed"];
};

const summaryTable = (input: CommentInput): string => {
  const { results } = input;
  // A CI comment shows every flavor, so a crashed one shows as failed. A local or per-job table shows what ran.
  const present = FLAVORS.filter(flavor => results[flavor]);
  const flavors = input.githubConclusions || present.length === 0 ? FLAVORS : present;
  const maxCls = flavors.map(flavor => {
    const values = Object.entries(results[flavor]?.metrics ?? {})
      .filter(([name]) => name.startsWith("cls."))
      .map(([, value]) => value);
    if (values.length === 0) return "–";
    const largest = Math.max(...values);
    return `${largest.toFixed(3)}${largest > CLS_LIMIT ? " ⚠️" : ""}`;
  });
  const row = (label: string, values: string[]) => `| ${label} | ${values.join(" | ")} |`;
  const groupCells = (groupId: string) =>
    flavors.map(flavor => summaryCell(results[flavor]?.checks.filter(check => groupOf(check.id) === groupId)));

  return [
    row(
      "",
      flavors.map(flavor => FLAVOR_NAMES[flavor]),
    ),
    row(
      ":--",
      flavors.map(() => ":--"),
    ),
    row(
      "**All checks**",
      flavors.map(flavor => totalCell(results[flavor], input, flavor)),
    ),
    ...GROUPS_IN_TABLE_ORDER.map(group => row(group.title, groupCells(group.id))),
    row(`Largest layout shift (limit ${CLS_LIMIT})`, maxCls),
  ].join("\n");
};

const checksWith = (results: CommentInput["results"], status: CheckResult["status"]) =>
  FLAVORS.flatMap(flavor =>
    (results[flavor]?.checks ?? []).filter(check => check.status === status).map(check => ({ flavor, check })),
  );

const failures = ({ results, screenshotUrl }: CommentInput): string[] => {
  const failed = checksWith(results, "fail");
  if (failed.length === 0) return [];
  const blocks = failed.slice(0, MAX_FAILURES_SHOWN).map(({ flavor, check }) => {
    const lines = [`**${FLAVOR_NAMES[flavor]} · \`${check.id}\`**`];
    if (check.error) lines.push("", codeBlock(check.error));
    if (check.screenshot && results[flavor]?.screenshots.includes(check.screenshot)) {
      lines.push("", image(screenshotUrl(flavor, check.screenshot), `${check.id} failure`, 720));
    }
    return lines.join("\n");
  });
  const more = failed.length - blocks.length;
  return ["#### Failures", ...blocks, ...(more > 0 ? [`…and ${more} more failed checks in the table above.`] : [])];
};

const theRun = (runUrl: string | undefined) => (runUrl ? `the [workflow run](${runUrl})` : "the workflow run");

const knownFailures = ({ results, screenshotUrl, runUrl }: CommentInput, listed: KnownFailure[]): string[] => {
  const known = checksWith(results, "known");
  if (known.length === 0) return [];
  const summary = `⚠️ ${known.length} known ${known.length === 1 ? "failure" : "failures"} on <code>main</code>, not counted`;
  const blocks = known.slice(0, MAX_KNOWN_SHOWN).map(({ flavor, check }) => {
    const entry = listed.find(candidate => candidate.check === check.id);
    const reason = entry
      ? `${entry.reason} Measured when listed: ${entry.measured}`
      : "Not a known failure on `main`: the change under review adds this exception.";
    const lines = [`**${FLAVOR_NAMES[flavor]} · \`${check.id}\`**`, reason, codeBlock(check.error ?? "")];
    if (check.screenshot && results[flavor]?.screenshots.includes(check.screenshot)) {
      lines.push(image(screenshotUrl(flavor, check.screenshot), `${check.id} as measured`, 720));
    }
    return lines.join("\n\n");
  });
  const left = known.length - blocks.length;
  const note = left > 0 ? [`…and ${left} more known failures. Every check is in ${theRun(runUrl)}.`] : [];
  return [[`<details>\n<summary>${summary}</summary>`, ...blocks, ...note, "</details>"].join("\n\n")];
};

const beforeAndAfter = ({ results, screenshotUrl, baseline, sha }: CommentInput): string[] => {
  const flavor = FLAVORS.find(candidate => results[candidate]);
  if (!flavor) return [];
  const captured = results[flavor]!.screenshots;
  const before = baseline[flavor];

  const rows = CORE_VIEWS.map(({ file, title }) => {
    const beforeUrl = before?.url(file);
    const beforeCell = beforeUrl ? image(beforeUrl, `${title} on main`, 400) : "No baseline yet";
    const afterCell = captured.includes(file) ? image(screenshotUrl(flavor, file), title, 400) : "Not captured";
    return `| ${title} | ${beforeCell} | ${afterCell} |`;
  });
  const beforeLabel = before ? `Before (\`main\` @ \`${shortSha(before.sha)}\`)` : "Before (`main`)";

  return [
    `#### ${FLAVOR_NAMES[flavor]}: before and after`,
    [`| | ${beforeLabel} | After (\`${shortSha(sha)}\`) |`, "| :-- | :-: | :-: |", ...rows].join("\n"),
  ];
};

const COLUMNS = 3;

const gallery = ({ results, screenshotUrl, runUrl }: CommentInput): string[] => {
  const shots = FLAVORS.flatMap(flavor => (results[flavor]?.screenshots ?? []).map(file => ({ flavor, file })));
  if (shots.length === 0) return [];
  const shown = shots.slice(0, MAX_GALLERY_IMAGES);
  const sections = FLAVORS.flatMap(flavor => {
    const cells = shown
      .filter(shot => shot.flavor === flavor)
      .map(
        ({ file }) =>
          `<td>${image(screenshotUrl(flavor, file), titleOf(file), 260)}<br><sub>${titleOf(file)}</sub></td>`,
      );
    if (cells.length === 0) return [];
    const rows = [];
    for (let start = 0; start < cells.length; start += COLUMNS) {
      rows.push(`<tr>${cells.slice(start, start + COLUMNS).join("")}</tr>`);
    }
    const total = results[flavor]!.screenshots.length;
    return [`**${FLAVOR_NAMES[flavor]}** (${total})\n\n<table>\n${rows.join("\n")}\n</table>`];
  });
  const left = shots.length - shown.length;
  const note = left > 0 ? [`${left} more screenshots are in the artifacts of ${theRun(runUrl)}.`] : [];
  return [["<details>\n<summary>All screenshots</summary>", ...sections, ...note, "</details>"].join("\n\n")];
};

const footer = ({ sha, runUrl }: CommentInput) =>
  `<sub>\`${shortSha(sha)}\`${runUrl ? ` · [workflow run](${runUrl})` : ""}</sub>`;

const join = (sections: string[]) => `${sections.join("\n\n")}\n`;

export const renderComment = (input: CommentInput, listedFailures = KNOWN_FAILURES): string => {
  const top = [MARKER, ...headline(input), summaryTable(input)];
  const comment = join([
    ...top,
    ...failures(input),
    ...knownFailures(input, listedFailures),
    ...beforeAndAfter(input),
    ...gallery(input),
    footer(input),
  ]);
  return comment.length <= MAX_COMMENT_LENGTH ? comment : join([...top, footer(input)]);
};
