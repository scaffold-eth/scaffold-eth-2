import path from "node:path";
import { GitHub } from "./github.ts";
import { publishReport, type Run } from "./publish.ts";

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const repository = required("GITHUB_REPOSITORY");
const store = { repository, token: required("GITHUB_TOKEN") };
const run: Run = {
  id: Number(required("RUN_ID")),
  attempt: Number(required("RUN_ATTEMPT")),
  event: required("RUN_EVENT") as Run["event"],
  conclusion: required("RUN_CONCLUSION"),
  sha: required("RUN_HEAD_SHA"),
  branch: required("RUN_HEAD_BRANCH"),
  headRepository: process.env.RUN_HEAD_REPOSITORY ?? "",
  workflow: required("RUN_WORKFLOW_PATH"),
};
const artifactsDir = path.resolve(required("ARTIFACTS_DIR"));
console.log(await publishReport(run, { github: new GitHub(repository, store.token), store, artifactsDir }));
