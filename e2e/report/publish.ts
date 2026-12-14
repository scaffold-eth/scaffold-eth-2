import path from "node:path";
import { type Flavor, FLAVORS, type Results } from "../lib/results.ts";
import { type Artifact, readArtifact } from "./artifact.ts";
import { MARKER, renderComment } from "./comment.ts";
import type { GitHub } from "./github.ts";
import {
  type Baseline,
  type Folder,
  screenshotUrl,
  type Store,
  updateScreenshots,
  type Upload,
} from "./screenshot-host.ts";

const BASE_BRANCH = "main";
export const VERIFY_JOB = "Verify (";
const verifyJob = (flavor: Flavor) => `${VERIFY_JOB}${flavor})`;

export type Run = {
  id: number;
  attempt: number;
  event: string;
  conclusion: string;
  sha: string;
  branch: string;
  // Empty when the fork it came from was deleted.
  headRepository: string;
  pullRequest?: number;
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

const folderOf = ({ event, branch, pullRequest }: Run): Folder | undefined => {
  if (event === "push") return branch === BASE_BRANCH ? "main" : undefined;
  if (event === "pull_request" && Number.isSafeInteger(pullRequest) && (pullRequest ?? 0) > 0) return pullRequest;
  return undefined;
};

export const publishReport = async (run: Run, { github, store, artifactsDir }: Context): Promise<string> => {
  const { repository } = store;
  if (run.conclusion !== "success" && run.conclusion !== "failure") {
    return `The run ended as "${run.conclusion}". Nothing to report.`;
  }
  // Consistency guard matching the workflow's same-repository gate (the workflow if: and read-only fork token are the trust boundary).
  if (run.headRepository !== repository) return "Runs from forks are not reported. Nothing to report.";
  const folder = folderOf(run);
  if (folder === undefined) return `Only pushes to ${BASE_BRANCH} and pull requests are reported. Nothing to report.`;

  const jobs = await github.runJobs(run.id);
  if (jobs.some(job => (job.run_attempt ?? run.attempt) > run.attempt)) {
    return "A newer attempt of this run has started. Nothing to report.";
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

  if (folder === "main") {
    const passed = artifacts.filter(([flavor, { results }]) => isNewBaseline(conclusions[flavor], results));
    const { stored } = await updateScreenshots(store, {
      folder,
      uploads: passed.map(([flavor, artifact]) => uploadOf(flavor, artifact)),
      sha: run.sha,
      openPullRequests,
    });
    return `Baseline updated for: ${stored.join(", ") || "nothing"}.`;
  }

  const isHead = async () => {
    const head = await github.pullRequestHead(folder);
    return head.open && head.sha === run.sha;
  };
  if (!(await isHead())) return `Pull request #${folder} was closed or has newer commits. Nothing to report.`;

  const { baseline } = await updateScreenshots(store, {
    folder,
    uploads: artifacts.map(([flavor, artifact]) => uploadOf(flavor, artifact)),
    sha: run.sha,
    openPullRequests,
  });

  const runVersion = `${run.id}-${run.attempt}`;
  const version = `${run.sha.slice(0, 12)}-${runVersion}`;
  const body = renderComment({
    results: Object.fromEntries(artifacts.map(([flavor, { results }]) => [flavor, results])),
    screenshotUrl: (flavor, file) => screenshotUrl(repository, { folder, flavor, file }, version),
    baseline: baselineUrls(repository, baseline, runVersion),
    sha: run.sha,
    runUrl: `https://github.com/${repository}/actions/runs/${run.id}`,
    githubConclusions: { run: run.conclusion, jobs: conclusions },
  });
  if (!(await isHead())) {
    return `Pull request #${folder} was closed or got newer commits meanwhile. Nothing reported.`;
  }
  await github.upsertComment(folder, MARKER, body);
  return `Reported on pull request #${folder}.`;
};
