// What the report workflow does after a verification run, and after a pull request closes.
// It runs trusted code from `main` with write access, on data from pull requests it does not trust.
//
// Which pull request a run belongs to, and whether it ran on `main`, comes from GitHub's own
// description of the run (`Run`, filled from `github.event.workflow_run`). The artifact contributes
// results and screenshots only, and only after `readArtifact` validated them.

import path from "node:path";
import { type Flavor, FLAVORS } from "../lib/results.ts";
import { type Artifact, readArtifact } from "./artifact.ts";
import { MARKER, renderComment, renderSkipped, reportedRun } from "./comment.ts";
import type { GitHub } from "./github.ts";
import {
  type Before,
  isNewerRun,
  type RunRef,
  screenshotUrl,
  type Store,
  updateScreenshots,
  type Upload,
} from "./screenshot-host.ts";

export const VERIFY_WORKFLOW = ".github/workflows/e2e.yml";
const BASE_BRANCH = "main";
/** The names of the verification jobs, as the workflow's `name: Verify (${{ matrix.flavor }})` produces them. */
const VERIFY_JOB = "Verify (";
const verifyJob = (flavor: Flavor) => `${VERIFY_JOB}${flavor})`;

/** A finished run of the verification workflow, as GitHub describes it. */
export type Run = {
  id: number;
  /** Which attempt of the run finished: 1, or more after a rerun. */
  attempt: number;
  /** What triggered it: `pull_request`, `push` or `workflow_dispatch`. */
  event: string;
  conclusion: string;
  sha: string;
  branch: string;
  /** `owner/name` of the repository the commit is in. Empty when a fork has been deleted. */
  headRepository: string;
  /** Path of the workflow file that ran. */
  workflow: string;
};

export type Context = { github: GitHub; store: Store; artifactsDir: string };

const uploadOf = (flavor: Flavor, artifact: Artifact): Upload => ({
  flavor,
  dir: artifact.dir,
  files: artifact.results.screenshots,
});

/** Stores the run's screenshots and reports on its pull request. Returns what it did, for the log. */
export const publishReport = async (run: Run, { github, store, artifactsDir }: Context): Promise<string> => {
  const { repository } = store;
  const ref: RunRef = { id: run.id, attempt: run.attempt };
  // The trigger selects runs by the workflow's display name, which any workflow file can carry.
  // The path cannot be copied, and it is checked before anything of the run is read.
  if (run.workflow !== VERIFY_WORKFLOW) return "Not a run of the verification workflow. Nothing to report.";
  if (run.conclusion !== "success" && run.conclusion !== "failure") {
    return `The run ended as "${run.conclusion}". Nothing to report.`;
  }
  if (run.event !== "push" && run.event !== "pull_request") return `Runs triggered by ${run.event} are not reported.`;
  if (run.event === "push" && !(run.branch === BASE_BRANCH && run.headRepository === repository)) {
    return "Not a push to main of this repository. Nothing to report.";
  }

  // What happened is GitHub's to say: which jobs ran, and how each ended. The artifact only adds
  // the details, so a missing or failed download can never pass for a run that skipped verification.
  const jobs = await github.runJobs(run.id);
  if (jobs.some(job => (job.run_attempt ?? run.attempt) > run.attempt)) {
    return "A newer attempt of this run has started. Nothing to report.";
  }
  const verifyJobs = jobs.filter(job => job.name.startsWith(VERIFY_JOB));
  // A change that cannot affect a generated app skips the verification jobs, and the run passes.
  const skipped =
    run.conclusion === "success" && verifyJobs.length > 0 && verifyJobs.every(job => job.conclusion === "skipped");
  const conclusions: Partial<Record<Flavor, string>> = Object.fromEntries(
    FLAVORS.flatMap(flavor => {
      const conclusion = jobs.find(job => job.name === verifyJob(flavor))?.conclusion;
      return conclusion ? [[flavor, conclusion]] : [];
    }),
  );

  const artifacts = skipped
    ? []
    : FLAVORS.flatMap(flavor => {
        const artifact = readArtifact(path.join(artifactsDir, `e2e-${flavor}`), flavor);
        return artifact ? [[flavor, artifact] as const] : [];
      });
  const openPullRequests = () => github.openPullRequests();

  if (run.event === "push") {
    if (skipped) return "The run verified nothing. The baseline is unchanged.";
    // Only a flavor that passed becomes the new baseline, and passing takes both GitHub's word
    // for the job and results that list checks, none of them failed. A broken `main` keeps the last good one.
    const passed = artifacts.filter(
      ([flavor, { results }]) =>
        conclusions[flavor] === "success" &&
        results.checks.length > 0 &&
        results.checks.every(check => check.status !== "fail"),
    );
    const { stored } = await updateScreenshots(store, {
      publish: {
        folder: "main",
        uploads: passed.map(([flavor, artifact]) => uploadOf(flavor, artifact)),
        sha: run.sha,
        run: ref,
      },
      openPullRequests,
    });
    return `Baseline updated for: ${stored.join(", ") || "nothing"}.`;
  }

  if (!run.headRepository) return "The repository the pull request came from no longer exists.";
  const pullRequest = await github.findPullRequest(run.headRepository, run.branch, run.sha, BASE_BRANCH);
  if (pullRequest === undefined) {
    return "No open pull request has this commit as its head. It was closed or has newer commits.";
  }
  const stillCurrent = async () => {
    const head = await github.pullRequestHead(pullRequest);
    return head.open && head.sha === run.sha;
  };
  const movedOn = `Pull request #${pullRequest} was closed or got newer commits meanwhile. Nothing reported.`;
  const runUrl = `https://github.com/${repository}/actions/runs/${run.id}`;

  // Reports can finish out of order: a rerun of an old attempt, or two runs of the same commit.
  const existing = await github.findComment(pullRequest, MARKER);
  const reported = existing && reportedRun(existing.body);
  if (reported && isNewerRun(reported, ref)) {
    return `Pull request #${pullRequest} already has the report of a newer run. Nothing reported.`;
  }

  if (skipped) {
    // A pull request that never had a report gets none for a commit with nothing to verify. One
    // that has a report must not keep showing the result of an earlier commit as if it were current.
    if (!existing) return `The run verified nothing, and pull request #${pullRequest} has no report to update.`;
    const { current } = await updateScreenshots(store, {
      publish: { folder: pullRequest, uploads: [], sha: run.sha, run: ref, stillCurrent },
      openPullRequests,
    });
    if (!current || !(await stillCurrent())) return movedOn;
    await github.updateComment(existing.id, renderSkipped({ sha: run.sha, runUrl, run: ref }));
    return `The run verified nothing. Marked the report on pull request #${pullRequest} as skipped.`;
  }

  const { current, before } = await updateScreenshots(store, {
    publish: {
      folder: pullRequest,
      uploads: artifacts.map(([flavor, artifact]) => uploadOf(flavor, artifact)),
      sha: run.sha,
      run: ref,
      stillCurrent,
    },
    openPullRequests,
  });
  if (!current) return movedOn;

  const body = renderComment({
    results: Object.fromEntries(artifacts.map(([flavor, { results }]) => [flavor, results])),
    screenshotUrl: (flavor, file) =>
      screenshotUrl(repository, { folder: pullRequest, flavor, file }, { sha: run.sha, run: ref }),
    baseline: beforeUrls(repository, pullRequest, before, ref),
    sha: run.sha,
    runUrl,
    run: ref,
    trusted: { run: run.conclusion, jobs: conclusions },
  });
  // The comment describes the head of the pull request, so it is posted only while that still holds.
  if (!(await stillCurrent())) return movedOn;
  await github.upsertComment(pullRequest, MARKER, body);
  return `Reported on pull request #${pullRequest}.`;
};

/**
 * URLs of the Before column: the pull request's own copy of the baseline, taken when this run was
 * published. `main` moving on later does not change what they show.
 */
const beforeUrls = (repository: string, pullRequest: number, before: Before, run: RunRef) =>
  Object.fromEntries(
    FLAVORS.flatMap(flavor => {
      const copied = before[flavor];
      if (!copied) return [];
      const url = (file: string) =>
        copied.files.includes(file)
          ? screenshotUrl(
              repository,
              { folder: pullRequest, flavor, file, snapshot: "before" },
              { sha: copied.sha, run },
            )
          : undefined;
      return [[flavor, { sha: copied.sha, url }]];
    }),
  );

/** Removes the screenshots of every pull request that is no longer open. */
export const pruneClosed = async ({ github, store }: Pick<Context, "github" | "store">): Promise<string> => {
  await updateScreenshots(store, { openPullRequests: () => github.openPullRequests() });
  return "Pruned screenshots of closed pull requests.";
};
