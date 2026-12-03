import assert from "node:assert/strict";
import { test } from "node:test";
import { parseResults } from "../lib/results.ts";
import { results } from "./fixtures.ts";

const withCheck = (check: object) => ({ ...results("hardhat"), checks: [check] });

test("results written by the verifier parse back unchanged", () => {
  const run = results("foundry", {
    checks: [{ id: "layout.debug-mobile", status: "known", durationMs: 12, error: "the page is 400px wide" }],
  });
  assert.deepEqual(parseResults(JSON.parse(JSON.stringify(run))), run);
});

test("a screenshot name that could leave the artifact directory is rejected", () => {
  for (const file of ["../main/home.png", "a/b.png", "/etc/passwd", "home.png/..", ".png", "home.svg", "HOME.png"]) {
    assert.throws(() => parseResults({ ...results("hardhat"), screenshots: [file] }), /screenshot/, file);
    assert.throws(
      () => parseResults(withCheck({ id: "home.render", status: "fail", durationMs: 1, screenshot: file })),
      /screenshot/,
      file,
    );
  }
});

test("a flavor other than hardhat or foundry is rejected", () => {
  assert.throws(() => parseResults({ ...results("hardhat"), flavor: "main" }), /flavor/);
  assert.throws(() => parseResults({ ...results("hardhat"), flavor: "../hardhat" }), /flavor/);
});

test("check ids must belong to a known group and carry no markup", () => {
  for (const id of ["unknown.check", "home", "home.<img>", "home.a b", "home.`x`", "Home.render"]) {
    assert.throws(() => parseResults(withCheck({ id, status: "pass", durationMs: 1 })), /check id/, id);
  }
});

test("anything beyond the declared shape is rejected", () => {
  assert.throws(() => parseResults({ ...results("hardhat"), pullRequest: 1 }), /unexpected key/);
  assert.throws(
    () => parseResults(withCheck({ id: "home.render", status: "pass", durationMs: 1, title: "x" })),
    /unexpected key/,
  );
  assert.throws(() => parseResults(withCheck({ id: "home.render", status: "passed", durationMs: 1 })), /status/);
  assert.throws(() => parseResults(withCheck({ id: "home.render", status: "pass", durationMs: "1" })), /duration/);
  assert.throws(
    () => parseResults(withCheck({ id: "home.render", status: "fail", durationMs: 1, error: "x".repeat(2001) })),
    /error/,
  );
  assert.throws(() => parseResults({ ...results("hardhat"), metrics: { "cls.home": "0.1" } }), /metric/);
  assert.throws(() => parseResults({ ...results("hardhat"), metrics: { "<b>": 1 } }), /metric/);
  assert.throws(() => parseResults({ ...results("hardhat"), schema: 2 }), /schema/);
  assert.throws(() => parseResults(null), /not an object/);
  assert.throws(() => parseResults([results("hardhat")]), /not an object/);
});

test("oversized lists are rejected", () => {
  const checks = Array.from({ length: 201 }, (_, index) => ({ id: `home.c${index}`, status: "pass", durationMs: 1 }));
  assert.throws(() => parseResults({ ...results("hardhat"), checks }), /checks/);
  const screenshots = Array.from({ length: 81 }, (_, index) => `shot-${index}.png`);
  assert.throws(() => parseResults({ ...results("hardhat"), screenshots }), /screenshots/);
});
