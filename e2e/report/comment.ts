// Renders the sticky pull request comment. A pure function of its input: no network, no files.
//
// Every string that comes from a pull request's artifact is untrusted. Check ids, metric names and
// file names passed `parseResults`, whose patterns leave nothing to escape. Error text is the one
// free-form string, and it is only ever shown through `codeBlock`.
//
// Whether the run passed is not the artifact's to say. When the caller knows what GitHub recorded
// for the run and its jobs (`trusted`), that decides the headline, and the comment says so
// wherever the artifact tells a different story.

import { KNOWN_FAILURES } from "../known-failures.ts";
import {
  type CheckResult,
  CLS_LIMIT,
  CORE_VIEWS,
  type Flavor,
  FLAVORS,
  groupOf,
  GROUPS,
  type Results,
} from "../lib/results.ts";

/** Hidden first line that identifies the comment, so each push updates it in place. */
export const MARKER = "<!-- se2-e2e-report -->";

/** A run of the verification workflow: GitHub's id of the run, and which attempt of it. */
type RunRef = { id: number; attempt: number };

/** Hidden second line that names the run a comment reports, so an older run never replaces a newer report. */
const runTag = ({ id, attempt }: RunRef) => `<!-- se2-e2e-run:${id}:${attempt} -->`;

/**
 * The run a comment written by this module reports, if it says. Only the line right after the
 * marker counts: further down, a comment quotes error text that a pull request controls.
 */
export const reportedRun = (comment: string): RunRef | undefined => {
  if (!comment.startsWith(`${MARKER}\n`)) return undefined;
  const match = /^<!-- se2-e2e-run:(\d{1,15}):(\d{1,6}) -->$/.exec(comment.split("\n", 2)[1] ?? "");
  return match ? { id: Number(match[1]), attempt: Number(match[2]) } : undefined;
};

const FLAVOR_NAMES: Record<Flavor, string> = { hardhat: "Hardhat", foundry: "Foundry" };
const MAX_FAILURES_SHOWN = 8;
const MAX_ERROR_SHOWN = 400;
/** GitHub rejects a comment longer than 65,536 characters. The comment is kept a little below that. */
export const MAX_COMMENT_LENGTH = 65_000;

export type CommentInput = {
  /** Results per flavor. A flavor is absent when its job produced no usable results. */
  results: Partial<Record<Flavor, Results>>;
  /** URL of a screenshot of this run. */
  screenshotUrl: (flavor: Flavor, file: string) => string;
  /** The latest screenshots of `main` per flavor: the commit they show and the URL of each file. */
  baseline: Partial<Record<Flavor, { sha: string; url: (file: string) => string | undefined }>>;
  /** Commit the run verified. */
  sha: string;
  /** Link to the workflow run, for logs. */
  runUrl?: string;
  /** The run being reported. Recorded in the comment for `reportedRun`. */
  run?: RunRef;
  /**
   * What GitHub recorded: the conclusion of the workflow run and of each flavor's job. Absent in
   * the local preview, where the results are all there is.
   */
  trusted?: { run: string; jobs: Partial<Record<Flavor, string>> };
};

/**
 * Untrusted text as a fenced code block, where Markdown and HTML have no meaning: no tags, links,
 * mentions or entities. The text is first reduced to one bounded line without backticks, so
 * nothing in it can close the fence.
 */
export const codeBlock = (text: string, maxLength = MAX_ERROR_SHOWN): string => {
  const oneLine = text
    .replace(/\n+/g, "; ")
    // Control and invisible formatting characters (line breaks, zero-width spaces, direction overrides).
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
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

/** `explorer-contract-code.png` -> `explorer contract code` */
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

/** How a job that did not pass ended, in words. GitHub's own strings are never printed. */
const jobEnding = (conclusion: string): string =>
  ({ failure: "failed", cancelled: "was cancelled", timed_out: "timed out", skipped: "did not run" })[conclusion] ??
  "did not pass";

const failedChecks = (run: Results | undefined) => run?.checks.filter(check => check.status === "fail").length ?? 0;

/** The "All checks" cell of one flavor. A job that did not pass is never shown as passed. */
const totalCell = (run: Results | undefined, trusted: CommentInput["trusted"], flavor: Flavor): string => {
  const cell = run ? summaryCell(run.checks, run.durationMs) : summaryCell(undefined);
  const job = trusted?.jobs[flavor];
  if (!trusted || job === undefined || job === "success" || cell.startsWith("❌")) return cell;
  if (job === "skipped") return "⏭️ did not run";
  const passed = run?.checks.filter(check => check.status === "pass").length;
  return `❌ job ${jobEnding(job)} · ${run ? `results list ${passed}/${run.checks.length}` : "no results"}`;
};

/**
 * The headline, from what GitHub recorded, and a note for every flavor whose results do not
 * account for it. Empty in the local preview.
 */
const verdict = ({ results, trusted, runUrl }: CommentInput): string[] => {
  if (!trusted) return [];
  const passed = trusted.run === "success";
  const notes: string[] = [];
  for (const flavor of FLAVORS) {
    const [job, run, name] = [trusted.jobs[flavor], results[flavor], FLAVOR_NAMES[flavor]];
    const failed = failedChecks(run);
    if (job === undefined) {
      const consequence = run ? "so the results shown for it are not confirmed" : "and there are no results for it";
      notes.push(`**${name}**: GitHub lists no verification job for it in this run, ${consequence}.`);
      continue;
    }
    if (job === "success") {
      if (!run) notes.push(`**${name}**: the job passed, but its results could not be read, so there are no details.`);
      else if (failed > 0) {
        const checks = failed === 1 ? "1 failed check" : `${failed} failed checks`;
        notes.push(`**${name}**: the job passed, but the results it uploaded list ${checks}.`);
      } else if (run.checks.length === 0) {
        notes.push(`**${name}**: the job passed, but the results it uploaded list no checks.`);
      }
      continue;
    }
    const how = `the job ${jobEnding(job)}`;
    if (!run) notes.push(`**${name}**: ${how}, and it left no results to show.`);
    else if (failed === 0) {
      notes.push(
        `**${name}**: ${how}, but the results it uploaded list no failed check. ` +
          "The job is what counts: something failed outside the checks.",
      );
    }
  }
  if (!passed && FLAVORS.every(flavor => trusted.jobs[flavor] === "success")) {
    notes.push("The workflow run failed although both verification jobs passed.");
  }
  const logs = runUrl ? ` See the [workflow run](${runUrl}) for the logs.` : "";
  return [
    passed ? "### ✅ E2E verification passed" : "### ❌ E2E verification failed",
    ...(notes.length > 0 ? [`${notes.map(note => `> ⚠️ ${note}`).join("\n>\n")}${logs && `\n>\n>${logs}`}`] : []),
  ];
};

const summaryTable = ({ results, trusted }: CommentInput): string => {
  const cells = (pick: (results: Results) => [CheckResult[], number?]) =>
    FLAVORS.map(flavor => (results[flavor] ? summaryCell(...pick(results[flavor])) : summaryCell(undefined)));
  const maxCls = FLAVORS.map(flavor => {
    const values = Object.entries(results[flavor]?.metrics ?? {})
      .filter(([name]) => name.startsWith("cls."))
      .map(([, value]) => value);
    if (values.length === 0) return "–";
    const largest = Math.max(...values);
    return `${largest.toFixed(3)}${largest > CLS_LIMIT ? " ⚠️" : ""}`;
  });
  const row = (label: string, values: string[]) => `| ${label} | ${values.join(" | ")} |`;

  return [
    row(
      "",
      FLAVORS.map(flavor => FLAVOR_NAMES[flavor]),
    ),
    row(
      ":--",
      FLAVORS.map(() => ":--"),
    ),
    row(
      "**All checks**",
      FLAVORS.map(flavor => totalCell(results[flavor], trusted, flavor)),
    ),
    ...GROUPS.map(group =>
      row(
        group.title,
        cells(run => [run.checks.filter(check => groupOf(check.id) === group.id)]),
      ),
    ),
    row(`Largest layout shift (limit ${CLS_LIMIT})`, maxCls),
  ].join("\n");
};

const failures = ({ results, screenshotUrl }: CommentInput): string[] => {
  const failed = FLAVORS.flatMap(flavor =>
    (results[flavor]?.checks ?? []).filter(check => check.status === "fail").map(check => ({ flavor, check })),
  );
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

const whereTheRestIs = (runUrl: string | undefined) => (runUrl ? `the [workflow run](${runUrl})` : "the workflow run");

/**
 * Known failures do not fail the run. They are listed once, folded away, so they stay visible:
 * each with the reason `main` documents for it, what was measured, and the page as it looked.
 * As many as fit in `budget` characters are listed, and the rest is counted.
 */
const knownFailures = ({ results, screenshotUrl, runUrl }: CommentInput, budget: number): string[] => {
  const known = FLAVORS.flatMap(flavor =>
    (results[flavor]?.checks ?? []).filter(check => check.status === "known").map(check => ({ flavor, check })),
  );
  if (known.length === 0) return [];
  const summary = `⚠️ ${known.length} known ${known.length === 1 ? "failure" : "failures"} on <code>main</code>, not counted`;
  const open = `<details>\n<summary>${summary}</summary>`;
  const close = "</details>";
  const note = (left: number) => `…and ${left} more known failures. Every check is in ${whereTheRestIs(runUrl)}.`;

  const blocks: string[] = [];
  let used = open.length + close.length + note(known.length).length + 8;
  if (used > budget) return [];
  for (const { flavor, check } of known) {
    // The reason comes from the list on `main`, which is trusted. The artifact only names the check.
    const reason =
      KNOWN_FAILURES.find(entry => entry.check === check.id)?.reason ??
      "Not a known failure on `main`: the change under review adds this exception.";
    const lines = [`**${FLAVOR_NAMES[flavor]} · \`${check.id}\`**`, reason, codeBlock(check.error ?? "")];
    if (check.screenshot && results[flavor]?.screenshots.includes(check.screenshot)) {
      lines.push(image(screenshotUrl(flavor, check.screenshot), `${check.id} as measured`, 720));
    }
    const block = lines.join("\n\n");
    if (used + block.length + 2 > budget) break;
    used += block.length + 2;
    blocks.push(block);
  }
  const left = known.length - blocks.length;
  return [[open, ...blocks, ...(left > 0 ? [note(left)] : []), close].join("\n\n")];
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

/** Every screenshot of the run, folded away. As many as fit in `budget` characters, and the rest is counted. */
const drawer = ({ results, screenshotUrl, runUrl }: CommentInput, budget: number): string[] => {
  const open = "<details>\n<summary>All screenshots</summary>";
  const close = "</details>";
  const note = (left: number) =>
    `${left} more screenshots did not fit in this comment. They are in the artifacts of ${whereTheRestIs(runUrl)}.`;
  const total = FLAVORS.reduce((sum, flavor) => sum + (results[flavor]?.screenshots.length ?? 0), 0);
  if (total === 0) return [];

  let used = open.length + close.length + note(total).length + 8;
  if (used > budget) return [];
  let shown = 0;
  const sections: string[] = [];
  for (const flavor of FLAVORS) {
    const files = results[flavor]?.screenshots ?? [];
    if (files.length === 0) continue;
    const title = `**${FLAVOR_NAMES[flavor]}** (${files.length})`;
    const cells: string[] = [];
    used += title.length + "\n\n<table>\n\n</table>\n\n".length;
    for (const file of files) {
      const cell = `<td>${image(screenshotUrl(flavor, file), titleOf(file), 260)}<br><sub>${titleOf(file)}</sub></td>`;
      // Each cell may also start a row: `<tr>`, `</tr>` and a line break.
      if (used + cell.length + 10 > budget) break;
      used += cell.length + 10;
      cells.push(cell);
    }
    shown += cells.length;
    if (cells.length === 0) break;
    const rows = [];
    for (let start = 0; start < cells.length; start += COLUMNS) {
      rows.push(`<tr>${cells.slice(start, start + COLUMNS).join("")}</tr>`);
    }
    sections.push(`${title}\n\n<table>\n${rows.join("\n")}\n</table>`);
    if (cells.length < files.length) break;
  }
  const left = total - shown;
  return [[open, ...sections, ...(left > 0 ? [note(left)] : []), close].join("\n\n")];
};

const footer = ({ sha, runUrl }: Pick<CommentInput, "sha" | "runUrl">) =>
  `<sub>\`${shortSha(sha)}\`${runUrl ? ` · [workflow run](${runUrl})` : ""}</sub>`;

const header = (run: RunRef | undefined) => (run ? `${MARKER}\n${runTag(run)}` : MARKER);

const join = (sections: string[]) => `${sections.join("\n\n")}\n`;

/**
 * The whole comment, never longer than `MAX_COMMENT_LENGTH`. The verdict, the summary table, the
 * failures, the before and after grid and the run link always appear. The two folded sections
 * share what is left: known failures get up to half of it, the screenshots get the rest.
 */
export const renderComment = (input: CommentInput): string => {
  const top = [header(input.run), ...verdict(input), summaryTable(input)];
  const failed = failures(input);
  const grid = beforeAndAfter(input);
  const bottom = footer(input);
  // Two more sections, each joined to its neighbour by an empty line.
  const separators = 4;

  const budget = MAX_COMMENT_LENGTH - join([...top, ...failed, ...grid, bottom]).length - separators;
  const known = knownFailures(input, Math.floor(budget / 2));
  const shots = drawer(input, budget - known.join("").length);
  const comment = join([...top, ...failed, ...known, ...grid, ...shots, bottom]);
  // What always appears is bounded well below the limit. Should that ever stop holding, the
  // comment still has to be one GitHub accepts.
  return comment.length <= MAX_COMMENT_LENGTH ? comment : join([...top, bottom]);
};

/**
 * The comment for a commit whose run verified nothing, because it changes nothing that affects a
 * generated app. It replaces the report of an earlier commit, which no longer describes the head.
 */
export const renderSkipped = ({ sha, runUrl, run }: Pick<CommentInput, "sha" | "runUrl" | "run">): string =>
  join([
    header(run),
    "### ⏭️ E2E verification skipped",
    `\`${shortSha(sha)}\` changes nothing that affects a generated app, so there was nothing to verify. ` +
      "The report and screenshots of the earlier commit were removed.",
    footer({ sha, runUrl }),
  ]);
