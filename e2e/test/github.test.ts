import assert from "node:assert/strict";
import { test } from "node:test";
import { GitHub } from "../report/github.ts";

type Call = { method: string; url: string; body?: unknown };

const fakeApi = (routes: Record<string, unknown[]>) => {
  const calls: Call[] = [];
  const request = ((url: string, init: RequestInit) => {
    const method = init.method ?? "GET";
    calls.push({ method, url, body: init.body ? (JSON.parse(init.body as string) as unknown) : undefined });
    const { pathname, searchParams } = new URL(url);
    const page = Number(searchParams.get("page") ?? "1");
    const route = pathname.replace("/repos/owner/repo", "");
    const items = routes[route] ?? [];
    const batch = items.slice((page - 1) * 100, page * 100);
    // GitHub wraps a list of jobs in an object.
    const answer = route.endsWith("/jobs")
      ? { total_count: items.length, jobs: batch }
      : /\/\d+$/.test(route)
        ? items[0]
        : batch;
    return Promise.resolve(Response.json(method === "GET" ? answer : {}));
  }) as typeof fetch;
  return { calls, github: new GitHub("owner/repo", "token", request) };
};

const writes = (calls: Call[]) => calls.filter(call => call.method !== "GET");

test("a comment by someone else that copies the marker is never edited", async () => {
  const { calls, github } = fakeApi({
    "/issues/7/comments": [{ id: 5, body: "<!-- marker --> mine", user: { login: "mallory" } }],
  });
  await github.upsertComment(7, "<!-- marker -->", "<!-- marker -->\nreport");
  assert.deepEqual(
    writes(calls).map(call => call.method),
    ["POST"],
  );
});

test("the sticky comment is found beyond the first page of comments", async () => {
  const comments = Array.from({ length: 150 }, (_, id) => ({ id, body: "chatter", user: { login: "someone" } }));
  comments[140] = { id: 140, body: "<!-- marker -->", user: { login: "github-actions[bot]" } };
  const { calls, github } = fakeApi({ "/issues/7/comments": comments });
  await github.upsertComment(7, "<!-- marker -->", "new");
  assert.equal(writes(calls)[0].url, "https://api.github.com/repos/owner/repo/issues/comments/140");
});

test("the jobs of a run are read with their conclusions, across pages, for the latest attempt only", async () => {
  const jobs = [
    { name: "Detect changes", conclusion: "success" },
    { name: "Verify (hardhat)", conclusion: "failure" },
    ...Array.from({ length: 120 }, (_, index) => ({ name: `Other ${index}`, conclusion: null })),
    { name: "Verify (foundry)", conclusion: "skipped" },
  ];
  const { calls, github } = fakeApi({ "/actions/runs/42/jobs": jobs });
  const read = await github.runJobs(42);
  assert.equal(read.length, 123);
  assert.deepEqual(
    read.filter(job => job.name.startsWith("Verify")).map(job => [job.name, job.conclusion]),
    [
      ["Verify (hardhat)", "failure"],
      ["Verify (foundry)", "skipped"],
    ],
  );
  assert.equal(new URL(calls[0].url).searchParams.get("filter"), "latest");
});
