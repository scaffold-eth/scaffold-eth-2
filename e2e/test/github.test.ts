import assert from "node:assert/strict";
import { test } from "node:test";
import { GitHub } from "../report/github.ts";

type Call = { method: string; url: string; body?: unknown };

/** A stand-in for api.github.com that answers GET requests from `routes` and records every call. */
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
    // Lists of jobs come wrapped in an object. A route that ends in a number is a single item.
    const answer = route.endsWith("/jobs")
      ? { total_count: items.length, jobs: batch }
      : /\/\d+$/.test(route)
        ? items[0]
        : batch;
    return Promise.resolve(Response.json(method === "GET" ? answer : {}));
  }) as typeof fetch;
  return { calls, github: new GitHub("owner/repo", "token", request) };
};

const pull = (number: number, sha: string, repo: string | null, base = "main") => ({
  number,
  state: "open",
  head: { sha, repo: repo === null ? null : { full_name: repo } },
  base: { ref: base },
});

const writes = (calls: Call[]) => calls.filter(call => call.method !== "GET");

test("the first report creates the comment", async () => {
  const { calls, github } = fakeApi({ "/issues/7/comments": [] });
  await github.upsertComment(7, "<!-- marker -->", "<!-- marker -->\nbody");
  assert.deepEqual(writes(calls), [
    {
      method: "POST",
      url: "https://api.github.com/repos/owner/repo/issues/7/comments",
      body: { body: "<!-- marker -->\nbody" },
    },
  ]);
});

test("later reports update the bot's comment in place", async () => {
  const { calls, github } = fakeApi({
    "/issues/7/comments": [
      { id: 1, body: "unrelated", user: { login: "github-actions[bot]" } },
      { id: 2, body: "<!-- marker -->\nold", user: { login: "github-actions[bot]" } },
    ],
  });
  await github.upsertComment(7, "<!-- marker -->", "<!-- marker -->\nnew");
  assert.deepEqual(writes(calls), [
    {
      method: "PATCH",
      url: "https://api.github.com/repos/owner/repo/issues/comments/2",
      body: { body: "<!-- marker -->\nnew" },
    },
  ]);
});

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

test("a run is matched to the open pull request with the same head repository, branch and commit", async () => {
  const { calls, github } = fakeApi({
    "/pulls": [pull(3, "old", "eve/repo"), pull(4, "sha", "eve/repo", "release"), pull(5, "sha", "eve/repo")],
  });
  assert.equal(await github.findPullRequest("eve/repo", "patch-1", "sha", "main"), 5);
  assert.ok(calls[0].url.includes(`head=${encodeURIComponent("eve:patch-1")}`), calls[0].url);
});

test("no pull request is matched when the commit, the repository or the base differs", async () => {
  const { github } = fakeApi({
    "/pulls": [
      pull(3, "other", "eve/repo"),
      pull(4, "sha", "mallory/repo"),
      pull(5, "sha", null),
      pull(6, "sha", "eve/repo", "dev"),
    ],
  });
  assert.equal(await github.findPullRequest("eve/repo", "patch-1", "sha", "main"), undefined);
});

test("a branch name is sent as data, whatever it contains", async () => {
  const { calls, github } = fakeApi({ "/pulls": [] });
  await github.findPullRequest("eve/repo", "x&state=all&head=owner:main#", "sha", "main");
  const { searchParams } = new URL(calls[0].url);
  assert.equal(searchParams.get("head"), "eve:x&state=all&head=owner:main#");
  assert.equal(searchParams.get("state"), "open");
});

test("every open pull request is listed, across pages", async () => {
  const { github } = fakeApi({ "/pulls": Array.from({ length: 230 }, (_, index) => pull(index + 1, "sha", "a/b")) });
  assert.equal((await github.openPullRequests()).length, 230);
});

test("the jobs of a run are read with their conclusions, across pages, for the latest attempt only", async () => {
  const jobs = [
    { name: "Detect changes", conclusion: "success", run_attempt: 2 },
    { name: "Verify (hardhat)", conclusion: "failure", run_attempt: 2 },
    ...Array.from({ length: 120 }, (_, index) => ({ name: `Other ${index}`, conclusion: null, run_attempt: 2 })),
    { name: "Verify (foundry)", conclusion: "skipped", run_attempt: 2 },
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

test("a pull request's head is read as it is right now", async () => {
  const { github } = fakeApi({
    "/pulls/7": [pull(7, "sha", "eve/repo")],
    "/pulls/8": [{ ...pull(8, "old", "eve/repo"), state: "closed" }],
  });
  assert.deepEqual(await github.pullRequestHead(7), { open: true, sha: "sha" });
  assert.deepEqual(await github.pullRequestHead(8), { open: false, sha: "old" });
});

test("the bot's own comment is found by its marker, and nobody else's", async () => {
  const { github } = fakeApi({
    "/issues/7/comments": [
      { id: 1, body: "<!-- marker --> copied", user: { login: "mallory" } },
      { id: 2, body: "<!-- marker -->\nreport", user: { login: "github-actions[bot]" } },
    ],
    "/issues/8/comments": [{ id: 3, body: "<!-- marker -->", user: { login: "mallory" } }],
  });
  assert.deepEqual(await github.findComment(7, "<!-- marker -->"), { id: 2, body: "<!-- marker -->\nreport" });
  assert.equal(await github.findComment(8, "<!-- marker -->"), undefined);
});
