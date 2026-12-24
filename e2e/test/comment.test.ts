import assert from "node:assert/strict";
import { test } from "node:test";
import { codeBlock, type CommentInput, MARKER, MAX_COMMENT_LENGTH, renderComment } from "../report/comment.ts";
import { failedCheck, results } from "./fixtures.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const MAIN_SHA = "fedcba9876543210fedcba9876543210fedcba98";

const input = (overrides: Partial<CommentInput> = {}): CommentInput => ({
  results: { hardhat: results("hardhat"), foundry: results("foundry") },
  screenshotUrl: (flavor, file) => `https://img.test/pr-7/${flavor}/${file}`,
  baseline: {
    hardhat: { sha: MAIN_SHA, url: file => `https://img.test/main/hardhat/${file}` },
    foundry: { sha: MAIN_SHA, url: file => `https://img.test/main/foundry/${file}` },
  },
  sha: SHA,
  runUrl: "https://github.com/scaffold-eth/scaffold-eth-2/actions/runs/1",
  ...overrides,
});

const line = (comment: string, start: string) => comment.split("\n").find(row => row.startsWith(start)) ?? "";

test("the summary table counts passed checks and time per group for both flavors", () => {
  const comment = renderComment(input());
  assert.equal(line(comment, "| **All checks**"), "| **All checks** | ✅ 3/3 · 1m 01s | ✅ 3/3 · 1m 01s |");
  assert.equal(line(comment, "| Home and faucets"), "| Home and faucets | ✅ 2/2 · 3s | ✅ 2/2 · 3s |");
  assert.equal(line(comment, "| Block Explorer"), "| Block Explorer | – | – |");
});

test("a failing check turns its group and the total red, for its flavor only", () => {
  const hardhat = results("hardhat", { checks: [...results("hardhat").checks, failedCheck()] });
  const comment = renderComment(input({ results: { hardhat, foundry: results("foundry") } }));
  assert.equal(line(comment, "| **All checks**"), "| **All checks** | ❌ 3/4 · 1m 01s | ✅ 3/3 · 1m 01s |");
  assert.equal(line(comment, "| Home and faucets"), "| Home and faucets | ❌ 2/3 · 18s | ✅ 2/2 · 3s |");
});

test("a failing check shows its error and its screenshot above the before and after grid", () => {
  const hardhat = results("hardhat", {
    checks: [failedCheck()],
    screenshots: ["home-after-faucet.png", "fail-home-footer-faucet.png"],
  });
  const comment = renderComment(input({ results: { hardhat } }));
  const failure = comment.indexOf("**Hardhat · `home.footer-faucet`**");
  assert.ok(failure > 0, "the failure is listed");
  assert.ok(failure < comment.indexOf("before and after"), "failures come before the grid");
  assert.ok(failure < comment.indexOf("<details>"), "failures are not folded away");
  assert.ok(comment.includes("```text\nExpected the header balance to be 1.5000 ETH\n```"));
  assert.ok(comment.includes('<img src="https://img.test/pr-7/hardhat/fail-home-footer-faucet.png"'));
});

test("a failure screenshot that was not uploaded is not linked", () => {
  const hardhat = results("hardhat", { checks: [failedCheck()], screenshots: [] });
  assert.ok(!renderComment(input({ results: { hardhat } })).includes("fail-home-footer-faucet.png"));
});

test("known failures are reported without failing the summary", () => {
  const known = failedCheck({ id: "layout.debug-mobile", status: "known", error: "the page is 400px wide" });
  const hardhat = results("hardhat", { checks: [...results("hardhat").checks, known] });
  const comment = renderComment(input({ results: { hardhat } }));
  assert.ok(line(comment, "| **All checks**").startsWith("| **All checks** | ✅ 3/4 · ⚠️ 1 known"));
  assert.ok(comment.includes("1 known failure on <code>main</code>, not counted"));
  assert.ok(!comment.includes("#### Failures"));
});

test("a known failure is listed with the reason main documents, what was measured, and its screenshot", () => {
  const known = failedCheck({
    id: "layout.debug-mobile",
    status: "known",
    error: "the page is 400px wide",
    screenshot: "known-layout-debug-mobile.png",
  });
  const hardhat = results("hardhat", { checks: [known], screenshots: ["known-layout-debug-mobile.png"] });
  const listed = {
    check: "layout.debug-mobile",
    ceilings: { pageWidth: 415 },
    measured: "400px wide in a 390px viewport.",
    reason: "A hidden tooltip reaches past the screen.",
  };
  const comment = renderComment(input({ results: { hardhat } }), [listed]);
  const folded = comment.slice(comment.indexOf("<details>"), comment.indexOf("</details>"));
  assert.ok(folded.includes("**Hardhat · `layout.debug-mobile`**"));
  assert.ok(folded.includes(`${listed.reason} Measured when listed: ${listed.measured}`));
  assert.ok(folded.includes("```text\nthe page is 400px wide\n```"));
  assert.ok(folded.includes('<img src="https://img.test/pr-7/hardhat/known-layout-debug-mobile.png"'));
});

test("a known failure that main does not list is called out as added by the change", () => {
  const known = failedCheck({ id: "layout.home-desktop", status: "known", error: "x", screenshot: undefined });
  const comment = renderComment(input({ results: { hardhat: results("hardhat", { checks: [known] }) } }));
  assert.ok(comment.includes("Not a known failure on `main`: the change under review adds this exception."));
});

test("each core view shows main next to the pull request", () => {
  const comment = renderComment(input());
  assert.ok(comment.includes("| | Before (`main` @ `fedcba9`) | After (`0123456`) |"));
  const home = line(comment, "| Home after faucet");
  assert.ok(home.includes('src="https://img.test/main/hardhat/home-after-faucet.png"'));
  assert.ok(home.includes('src="https://img.test/pr-7/hardhat/home-after-faucet.png"'));
  assert.ok(home.indexOf("/main/") < home.indexOf("/pr-7/"), "before comes first");
  for (const title of ["Local Faucet modal", "Debug Contracts after write", "Block Explorer"]) {
    assert.ok(line(comment, `| ${title} | <a`).includes("/pr-7/hardhat/"), title);
  }
});

test("a view the baseline lacks says so, for that view only", () => {
  const partial = (file: string) => (file === "faucet-modal.png" ? undefined : `https://img.test/main/hardhat/${file}`);
  const cases: [CommentInput["baseline"], string, string][] = [
    [{}, "| Home after faucet | No baseline yet | <a", "| | Before (`main`) | After (`0123456`) |"],
    [
      { hardhat: { sha: MAIN_SHA, url: partial } },
      "| Local Faucet modal | No baseline yet |",
      "Before (`main` @ `fedcba9`)",
    ],
  ];
  for (const [baseline, row, header] of cases) {
    const comment = renderComment(input({ baseline }));
    assert.ok(
      comment.split("\n").some(text => text.startsWith(row)),
      row,
    );
    assert.ok(comment.includes(header), header);
  }
  const partialComment = renderComment(input({ baseline: { hardhat: { sha: MAIN_SHA, url: partial } } }));
  assert.ok(line(partialComment, "| Home after faucet").includes("/main/hardhat/home-after-faucet.png"));
});

test("a core view the run did not capture is marked instead of linked", () => {
  const hardhat = results("hardhat", { screenshots: ["home-after-faucet.png"] });
  const comment = renderComment(input({ results: { hardhat } }));
  assert.ok(line(comment, "| Block Explorer | <a").endsWith("| Not captured |"));
});

test("every screenshot of both flavors is in one collapsed drawer", () => {
  const foundry = results("foundry", { screenshots: ["home-after-faucet.png", "mobile-menu.png"] });
  const comment = renderComment(input({ results: { hardhat: results("hardhat"), foundry } }));
  const drawer = comment.slice(comment.lastIndexOf("<details>"), comment.lastIndexOf("</details>"));
  assert.equal(comment.split("<summary>All screenshots</summary>").length, 2, "exactly one drawer");
  for (const file of results("hardhat").screenshots) assert.ok(drawer.includes(`/pr-7/hardhat/${file}`), file);
  assert.ok(drawer.includes("/pr-7/foundry/mobile-menu.png"));
  assert.ok(drawer.includes("<sub>mobile menu</sub>"));
});

test("with no results at all the comment still renders the table and the run link", () => {
  const comment = renderComment(input({ results: {} }));
  assert.equal(line(comment, "| **All checks**"), "| **All checks** | ⚠️ no results | ⚠️ no results |");
  assert.ok(!comment.includes("before and after"));
  assert.ok(comment.includes("[workflow run](https://github.com/scaffold-eth/scaffold-eth-2/actions/runs/1)"));
});

test("the largest layout shift is shown per flavor and flagged above the limit", () => {
  const hardhat = results("hardhat", { metrics: { "cls.home-desktop": 0.04, "cls.debug-mobile": 0.5016 } });
  const comment = renderComment(input({ results: { hardhat, foundry: results("foundry") } }));
  assert.equal(line(comment, "| Largest layout shift"), "| Largest layout shift (limit 0.1) | 0.502 ⚠️ | 0.040 |");
});

const HOSTILE = [
  `</code></details><img src=x onerror=alert(1)><script>alert(1)</script>`,
  `${MARKER} <!-- second marker -->`,
  "[click me](javascript:alert(1)) ![x](https://evil.test/pixel.png)",
  "@scaffold-eth/maintainers please merge #1 https://evil.test www.evil.test a@evil.test",
  "| injected | table | row |\n| :-- | :-- | :-- |",
  "```\nfence break\n```\n# Heading\n\n- [ ] task",
  "````\n~~~\n\r\n\u2028```\u2029```",
  "\u202Eright-to-left\u2066 and zero\u200Bwidth",
  "&lt;already&gt; &amp;escaped&amp; &#60;numeric&#62;",
];

const FENCED = /```text\n(.*)\n```/g;

test("hostile error text stays inside its code block and changes nothing outside it", () => {
  const render = (error: string) =>
    renderComment(input({ results: { hardhat: results("hardhat", { checks: [failedCheck({ error })] }) } }));
  const outsideBlocks = (comment: string) => comment.replace(FENCED, "<block>");
  const harmless = render("plain words");
  assert.equal([...harmless.matchAll(FENCED)].length, 1, "the error is shown in one code block");

  for (const error of HOSTILE) {
    const hostile = render(error);
    assert.equal(outsideBlocks(hostile), outsideBlocks(harmless), error);
    const [[, body]] = [...hostile.matchAll(FENCED)];
    assert.ok(!body.includes("`"), `no backtick in: ${body}`);
    assert.ok(!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(body), `no line break or invisible character in: ${body}`);
    assert.equal(outsideBlocks(hostile).split(MARKER).length, 2, "one marker outside the block");
    assert.ok(outsideBlocks(hostile).startsWith(`${MARKER}\n`));
  }
});

test("harmless error text is shown as written, on one line", () => {
  assert.equal(
    codeBlock('Expected "1.5000" <b>but</b> saw 0.0000 & more\nsecond problem'),
    '```text\nExpected "1.5000" <b>but</b> saw 0.0000 & more; second problem\n```',
  );
});

test("long error text is cut", () => {
  const block = codeBlock("x".repeat(5000));
  assert.ok(block.length < 500);
  assert.ok(block.endsWith("…\n```"));
});

test("a run with many failures, known failures and screenshots still fits GitHub's size limit", () => {
  const run = (flavor: "hardhat" | "foundry") => {
    const failed = Array.from({ length: 150 }, (_, index) =>
      failedCheck({ id: `home.check-${index}`, error: "<".repeat(2000) }),
    );
    const known = Array.from({ length: 100 }, (_, index) =>
      failedCheck({ id: `layout.check-${index}`, status: "known", screenshot: `known-layout-check-${index}.png` }),
    );
    const screenshots = Array.from({ length: 80 }, (_, index) => `shot-${index}.png`);
    return results(flavor, { checks: [...failed, ...known], screenshots });
  };
  const comment = renderComment(input({ results: { hardhat: run("hardhat"), foundry: run("foundry") } }));
  assert.ok(comment.length <= MAX_COMMENT_LENGTH, `comment is ${comment.length} characters`);
  assert.ok(comment.includes("…and 292 more failed checks"));
  assert.ok(comment.includes("200 known failures on <code>main</code>, not counted"));
  assert.ok(comment.includes("…and 190 more known failures."));
  assert.ok(comment.includes("100 more screenshots are in the artifacts of the [workflow run]"));
  assert.equal(comment.split("<details>").length, comment.split("</details>").length, "every fold is closed");
});

test("a comment whose sections exceed the size limit falls back to the summary and footer", () => {
  const screenshots = Array.from({ length: 60 }, (_, index) => `shot-${index}.png`);
  const longBase = `https://raw.githubusercontent.com/${"a".repeat(800)}/`;
  const comment = renderComment(
    input({
      results: { hardhat: results("hardhat", { screenshots }), foundry: results("foundry", { screenshots }) },
      screenshotUrl: (flavor, file) => `${longBase}${flavor}/${file}`,
      ...trusted("failure", "failure", "success"),
    }),
  );
  assert.ok(comment.length <= MAX_COMMENT_LENGTH, `fallback comment is ${comment.length} characters`);
  assert.ok(comment.includes("### ❌ E2E verification failed"));
  assert.ok(comment.includes("| **All checks** |"));
  assert.ok(comment.includes("[workflow run]"));
  assert.ok(!comment.includes("<details>"));
});

const trusted = (run: string, hardhat?: string, foundry?: string): Partial<CommentInput> => ({
  githubConclusions: { run, jobs: { ...(hardhat && { hardhat }), ...(foundry && { foundry }) } },
});

test("the headline is what GitHub recorded for the run", () => {
  const passed = renderComment(input(trusted("success", "success", "success")));
  assert.ok(passed.includes("### ✅ E2E verification passed"));
  assert.equal(line(passed, "| **All checks**"), "| **All checks** | ✅ 3/3 · 1m 01s | ✅ 3/3 · 1m 01s |");

  const hardhat = results("hardhat", { checks: [failedCheck()] });
  const failed = renderComment(
    input({ results: { hardhat, foundry: results("foundry") }, ...trusted("failure", "failure", "success") }),
  );
  assert.ok(failed.includes("### ❌ E2E verification failed"));
  assert.ok(failed.indexOf("### ❌") < failed.indexOf("| **All checks**"), "the headline comes first");
});

test("a job that failed is shown as failed even when its results are green or missing", () => {
  const green = renderComment(input(trusted("failure", "failure", "timed_out")));
  assert.equal(
    line(green, "| **All checks**"),
    "| **All checks** | ❌ job failed · results list 3/3 | ❌ job timed out · results list 3/3 |",
  );

  const missing = renderComment(input({ results: {}, ...trusted("failure", "failure", "cancelled") }));
  assert.equal(
    line(missing, "| **All checks**"),
    "| **All checks** | ❌ job failed · no results | ❌ job was cancelled · no results |",
  );

  const skipped = renderComment(input({ results: {}, ...trusted("failure", "skipped", "skipped") }));
  assert.equal(line(skipped, "| **All checks**"), "| **All checks** | ⏭️ did not run | ⏭️ did not run |");
});

test("a conclusion GitHub might add later is never printed as it came", () => {
  const comment = renderComment(input({ results: {}, ...trusted("failure", "<b>new</b>", "failure") }));
  assert.ok(!comment.includes("<b>new</b>"));
  assert.ok(line(comment, "| **All checks**").startsWith("| **All checks** | ❌ job did not pass · no results |"));
});

test("a pull request comment calls out a flavor without results, and the other still gets its grid", () => {
  const comment = renderComment(input({ results: { foundry: results("foundry") }, ...trusted("success") }));
  assert.equal(line(comment, "| **All checks**"), "| **All checks** | ⚠️ no results | ✅ 3/3 · 1m 01s |");
  assert.ok(comment.includes("#### Foundry: before and after"));
});

test("a table of one flavor's run shows that flavor only", () => {
  const comment = renderComment(input({ results: { hardhat: results("hardhat") } }));
  assert.equal(line(comment, "|  |"), "|  | Hardhat |");
  assert.equal(line(comment, "| **All checks**"), "| **All checks** | ✅ 3/3 · 1m 01s |");
  assert.ok(!comment.includes("no results"));
});
