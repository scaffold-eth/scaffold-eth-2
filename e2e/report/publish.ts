import path from "node:path";
import { type Flavor, FLAVORS, type Results } from "../lib/results.ts";
import { type Artifact, readArtifact } from "./artifact.ts";
import { MARKER, renderComment } from "./comment.ts";
import type { GitHub } from "./github.ts";
import { type Baseline, screenshotUrl, type Store, updateScreenshots, type Upload } from "./screenshot-host.ts";

export const VERIFY_WORKFLOW = ".github/workflows/e2e.yml";
const BASE_BRANCH = "main";
export const VERIFY_JOB = "Verify (";
const verifyJob = (flavor: Flavor) => `${VERIFY_JOB}${flavor})`;

export type Run = {
  id: number;
  attempt: number;
  event: "pull_request" | "push" | "workflow_dispatch";
  conclusion: string;
  sha: string;
  branch: string;
  // Empty when the fork it came from was deleted.
  headRepository: string;
  workflow: string;
};

export type Context = { github: GitHub; store: Store; artifactsDir: string };

const uploadOf = (flavor: Flavor, artifact: Artifact): Upload => ({
  flavor,
  dir: artifact.dir,
  files: artifact.results.screenshots,
});

const isNewBaseline = (jobConclusion: string | undefined, results: Results) =>
  jobConclusion === "success" && results.checks.length > 0 && results.checks.every(check => check.status !== "fail");

const baselineUrls = (repository: string, baseline: Baseline, runVersion: string) =>
  Object.fromEntries(
    FLAVORS.flatMap(flavor => {
      const stored = baseline[flavor];
      if (!stored) return [];
      const url = (file: string) =>
        stored.files.includes(file)
          ? screenshotUrl(repository, { folder: "main", flavor, file }, `${stored.sha.slice(0, 12)}-${runVersion}`)
          : undefined;
      return [[flavor, { sha: stored.sha, url }]];
    }),
  );

export const publishReport = async (run: Run, { github, store, artifactsDir }: Context): Promise<string> => {
  const { repository } = store;
  // workflow_run matches by display name, which any workflow file can claim. The path cannot be copied.
  if (run.workflow !== VERIFY_WORKFLOW) return "Not a run of the verification workflow. Nothing to report.";
  if (run.conclusion !== "success" && run.conclusion !== "failure") {
    return `The run ended as "${run.conclusion}". Nothing to report.`;
  }
  if (run.event !== "push" && run.event !== "pull_request") return `Runs triggered by ${run.event} are not reported.`;
  if (run.event === "push" && !(run.branch === BASE_BRANCH && run.headRepository === repository)) {
    return "Not a push to main of this repository. Nothing to report.";
  }

  const jobs = await github.runJobs(run.id);
  if (jobs.some(job => (job.run_attempt ?? run.attempt) > run.attempt)) {
    return "A newer attempt of this run has started. Nothing to report.";
  }
  const verifyJobs = jobs.filter(job => job.name.startsWith(VERIFY_JOB));
  if (run.conclusion === "success" && verifyJobs.length > 0 && verifyJobs.every(job => job.conclusion === "skipped")) {
    return "The run verified nothing. Nothing to report.";
  }
  const conclusions: Partial<Record<Flavor, string>> = Object.fromEntries(
    FLAVORS.flatMap(flavor => {
      const conclusion = jobs.find(job => job.name === verifyJob(flavor))?.conclusion;
      return conclusion ? [[flavor, conclusion]] : [];
    }),
  );
  const artifacts = FLAVORS.flatMap(flavor => {
    const artifact = readArtifact(path.join(artifactsDir, `e2e-${flavor}`), flavor);
    return artifact ? [[flavor, artifact] as const] : [];
  });
  const openPullRequests = () => github.openPullRequests();

  if (run.event === "push") {
    const passed = artifacts.filter(([flavor, { results }]) => isNewBaseline(conclusions[flavor], results));
    const { stored } = await updateScreenshots(store, {
      folder: "main",
      uploads: passed.map(([flavor, artifact]) => uploadOf(flavor, artifact)),
      sha: run.sha,
      openPullRequests,
    });
    return `Baseline updated for: ${stored.join(", ") || "nothing"}.`;
  }

  if (!run.headRepository) return "The repository the pull request came from no longer exists.";
  const pullRequest = await github.findPullRequest(run.headRepository, run.branch, run.sha, BASE_BRANCH);
  if (pullRequest === undefined) {
    return "No open pull request has this commit as its head. It was closed or has newer commits.";
  }

  const { baseline } = await updateScreenshots(store, {
    folder: pullRequest,
    uploads: artifacts.map(([flavor, artifact]) => uploadOf(flavor, artifact)),
    sha: run.sha,
    openPullRequests,
  });

  const runVersion = `${run.id}-${run.attempt}`;
  const version = `${run.sha.slice(0, 12)}-${runVersion}`;
  const body = renderComment({
    results: Object.fromEntries(artifacts.map(([flavor, { results }]) => [flavor, results])),
    screenshotUrl: (flavor, file) => screenshotUrl(repository, { folder: pullRequest, flavor, file }, version),
    baseline: baselineUrls(repository, baseline, runVersion),
    sha: run.sha,
    runUrl: `https://github.com/${repository}/actions/runs/${run.id}`,
    githubConclusions: { run: run.conclusion, jobs: conclusions },
  });
  const head = await github.pullRequestHead(pullRequest);
  if (!head.open || head.sha !== run.sha) {
    return `Pull request #${pullRequest} was closed or got newer commits meanwhile. Nothing reported.`;
  }
  await github.upsertComment(pullRequest, MARKER, body);
  return `Reported on pull request #${pullRequest}.`;
};
