// Entry point of the report workflow. Reads the workflow's environment and calls ./publish.ts.
//
//   node e2e/report/main.ts report   after a verification run: store screenshots, update the comment
//   node e2e/report/main.ts prune    after a pull request closed: drop its screenshots

import path from "node:path";
import { GitHub } from "./github.ts";
import { pruneClosed, publishReport } from "./publish.ts";

/** An environment variable that has to match `pattern`. Values come from GitHub, some from a fork's branch name. */
const env = (name: string, pattern: RegExp): string => {
  const value = process.env[name] ?? "";
  if (!pattern.test(value)) throw new Error(`${name} is missing or malformed`);
  return value;
};

const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;

const repository = env("GITHUB_REPOSITORY", REPOSITORY);
const store = { repository, token: env("GITHUB_TOKEN", /^\S+$/) };
const github = new GitHub(repository, store.token);

const command = process.argv[2];
if (command === "report") {
  const run = {
    id: Number(env("RUN_ID", /^\d{1,15}$/)),
    attempt: Number(env("RUN_ATTEMPT", /^\d{1,6}$/)),
    event: env("RUN_EVENT", /^[a-z_]+$/),
    conclusion: env("RUN_CONCLUSION", /^[a-z_]*$/),
    sha: env("RUN_HEAD_SHA", /^[0-9a-f]{40}$/),
    branch: env("RUN_HEAD_BRANCH", /^.{0,255}$/),
    headRepository: env("RUN_HEAD_REPOSITORY", /^([\w.-]+\/[\w.-]+)?$/),
    workflow: env("RUN_WORKFLOW_PATH", /^.{0,255}$/),
  };
  const artifactsDir = path.resolve(env("ARTIFACTS_DIR", /^.+$/));
  console.log(await publishReport(run, { github, store, artifactsDir }));
} else if (command === "prune") {
  console.log(await pruneClosed({ github, store }));
} else {
  throw new Error("Usage: node e2e/report/main.ts <report|prune>");
}
