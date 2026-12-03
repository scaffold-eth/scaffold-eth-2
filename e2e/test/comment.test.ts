import assert from "node:assert/strict";
import { test } from "node:test";
import {
  codeBlock,
  type CommentInput,
  MARKER,
  MAX_COMMENT_LENGTH,
  renderComment,
  renderSkipped,
  reportedRun,
} from "../report/comment.ts";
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

test("the comment starts with the marker that makes it sticky", () => {
  assert.ok(renderComment(input()).startsWith(`${MARKER}\n`));
});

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
  const comment = renderComment(input({ results: { hardhat } }));
  const folded = comment.slice(comment.indexOf("<details>"), comment.indexOf("</details>"));
  assert.ok(folded.includes("**Hardhat · `layout.debug-mobile`**"));
  // The reason is the one in e2e/known-failures.ts.
  assert.ok(folded.includes("The hidden `Multiply by 1e18 (wei)` tooltip of @scaffold-ui/debug-contracts"));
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

test("without a baseline the before column says so", () => {
  const comment = renderComment(input({ baseline: {} }));
  assert.ok(comment.includes("| | Before (`main`) | After (`0123456`) |"));
  assert.ok(line(comment, "| Home after faucet").startsWith("| Home after faucet | No baseline yet | <a"));
});

test("a baseline that lacks one view says so for that view only", () => {
  const url = (file: string) => (file === "faucet-modal.png" ? undefined : `https://img.test/main/hardhat/${file}`);
  const comment = renderComment(input({ baseline: { hardhat: { sha: MAIN_SHA, url } } }));
  assert.ok(line(comment, "| Local Faucet modal").startsWith("| Local Faucet modal | No baseline yet |"));
  assert.ok(line(comment, "| Home after faucet").includes("/main/hardhat/home-after-faucet.png"));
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

test("a flavor without results is called out, and the other still gets its grid", () => {
  const comment = renderComment(input({ results: { foundry: results("foundry") } }));
  assert.equal(line(comment, "| **All checks**"), "| **All checks** | ⚠️ no results | ✅ 3/3 · 1m 01s |");
  assert.ok(comment.includes("#### Foundry: before and after"));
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

// Error text is the only free-form string a pull request from a fork controls.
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
    // Everything outside the block is exactly what a harmless error produces.
    assert.equal(outsideBlocks(hostile), outsideBlocks(harmless), error);
    // The block holds one line that cannot close the fence.
    const [[, body]] = [...hostile.matchAll(FENCED)];
    assert.ok(!body.includes("`"), `no backtick in: ${body}`);
    assert.ok(!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(body), `no line break or invisible character in: ${body}`);
    assert.equal(outsideBlocks(hostile).split(MARKER).length, 2, "one marker outside the block");
    assert.ok(outsideBlocks(hostile).startsWith(`${MARKER}\n`));
  }
});

test("error text is shown as written, on one line", () => {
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

test("many failures are capped so the comment stays within GitHub's size limit", () => {
  const checks = Array.from({ length: 150 }, (_, index) =>
    failedCheck({ id: `home.check-${index}`, error: "<".repeat(2000) }),
  );
  const comment = renderComment(
    input({ results: { hardhat: results("hardhat", { checks }), foundry: results("foundry", { checks }) } }),
  );
  assert.ok(comment.length < 65_536, `comment is ${comment.length} characters`);
  assert.ok(comment.includes("more failed checks"));
});

test("a hundred known failures per flavor still fit in one comment", () => {
  // Valid results can hold this many, each with an error of the maximum length and a screenshot.
  const run = (flavor: "hardhat" | "foundry") => {
    const checks = Array.from({ length: 100 }, (_, index) =>
      failedCheck({
        id: `layout.check-${index}`,
        status: "known",
        error: "<".repeat(2000),
        screenshot: `known-layout-check-${index}.png`,
      }),
    );
    return results(flavor, { checks, screenshots: checks.slice(0, 80).map(check => check.screenshot!) });
  };
  const comment = renderComment(
    input({ results: { hardhat: run("hardhat"), foundry: run("foundry") }, run: { id: 1, attempt: 1 } }),
  );

  assert.ok(comment.length <= 65_536, `comment is ${comment.length} characters`);
  assert.ok(comment.length <= MAX_COMMENT_LENGTH, `comment is ${comment.length} characters`);
  // What a reviewer needs first is all there, and what did not fit is counted and pointed to.
  assert.ok(comment.startsWith(`${MARKER}\n`));
  assert.ok(line(comment, "| **All checks**").includes("⚠️ 100 known"));
  assert.ok(comment.includes("200 known failures on <code>main</code>, not counted"));
  assert.match(comment, /…and \d+ more known failures\. Every check is in the \[workflow run\]\(https:/);
  assert.ok(comment.includes("#### Hardhat: before and after"));
  assert.ok(
    comment.trimEnd().endsWith("[workflow run](https://github.com/scaffold-eth/scaffold-eth-2/actions/runs/1)</sub>"),
  );
  assert.equal(comment.split("<details>").length, comment.split("</details>").length, "every fold is closed");
});

test("more screenshots than fit are counted, with a pointer to the run", () => {
  const files = Array.from({ length: 80 }, (_, index) => `shot-${String(index).padStart(2, "0")}.png`);
  const wide = (flavor: string, file: string) => `https://img.test/${"x".repeat(300)}/${flavor}/${file}`;
  const comment = renderComment(
    input({
      results: {
        hardhat: results("hardhat", { screenshots: files }),
        foundry: results("foundry", { screenshots: files }),
      },
      screenshotUrl: wide,
    }),
  );
  assert.ok(comment.length <= MAX_COMMENT_LENGTH, `comment is ${comment.length} characters`);
  const [, left] = /(\d+) more screenshots did not fit in this comment/.exec(comment) ?? [];
  const shown = comment.split("<td>").length - 1;
  assert.ok(shown > 0 && Number(left) > 0);
  assert.equal(shown + Number(left), 160);
  assert.equal(comment.split("<table>").length, comment.split("</table>").length, "every table is closed");
});

test("a comment that fits is not trimmed", () => {
  const comment = renderComment(input());
  assert.ok(!comment.includes("did not fit") && !comment.includes("more known failures"));
});

const trusted = (run: string, hardhat?: string, foundry?: string): Partial<CommentInput> => ({
  trusted: { run, jobs: { ...(hardhat && { hardhat }), ...(foundry && { foundry }) } },
});

test("the headline is what GitHub recorded for the run, and agreeing results add no note", () => {
  const passed = renderComment(input(trusted("success", "success", "success")));
  assert.ok(passed.includes("### ✅ E2E verification passed"));
  assert.ok(!passed.includes("> ⚠️"));
  assert.equal(line(passed, "| **All checks**"), "| **All checks** | ✅ 3/3 · 1m 01s | ✅ 3/3 · 1m 01s |");

  const hardhat = results("hardhat", { checks: [failedCheck()] });
  const failed = renderComment(
    input({ results: { hardhat, foundry: results("foundry") }, ...trusted("failure", "failure", "success") }),
  );
  assert.ok(failed.includes("### ❌ E2E verification failed"));
  assert.ok(!failed.includes("> ⚠️"));
  assert.ok(failed.indexOf("### ❌") < failed.indexOf("| **All checks**"), "the headline comes first");
});

test("a job that failed is shown as failed even when its results are green or missing", () => {
  const green = renderComment(input(trusted("failure", "failure", "timed_out")));
  assert.equal(
    line(green, "| **All checks**"),
    "| **All checks** | ❌ job failed · results list 3/3 | ❌ job timed out · results list 3/3 |",
  );
  assert.ok(green.includes("> ⚠️ **Hardhat**: the job failed, but the results it uploaded list no failed check."));
  assert.ok(green.includes("See the [workflow run](https://github.com/scaffold-eth/scaffold-eth-2/actions/runs/1)"));

  const missing = renderComment(input({ results: {}, ...trusted("failure", "failure", "cancelled") }));
  assert.equal(
    line(missing, "| **All checks**"),
    "| **All checks** | ❌ job failed · no results | ❌ job was cancelled · no results |",
  );
});

test("results that contradict a job that passed are called out", () => {
  const hardhat = results("hardhat", { checks: [failedCheck()] });
  const foundry = results("foundry", { checks: [] });
  const comment = renderComment(input({ results: { hardhat, foundry }, ...trusted("success", "success", "success") }));
  assert.ok(comment.includes("> ⚠️ **Hardhat**: the job passed, but the results it uploaded list 1 failed check."));
  assert.ok(comment.includes("> ⚠️ **Foundry**: the job passed, but the results it uploaded list no checks."));
});

test("a run that failed outside the verification jobs says so", () => {
  const outside = renderComment(input(trusted("failure", "success", "success")));
  assert.ok(outside.includes("### ❌ E2E verification failed"));
  assert.ok(outside.includes("> ⚠️ The workflow run failed although both verification jobs passed."));

  const neverRan = renderComment(input({ results: {}, ...trusted("failure", "skipped", "skipped") }));
  assert.equal(line(neverRan, "| **All checks**"), "| **All checks** | ⏭️ did not run | ⏭️ did not run |");
  assert.ok(neverRan.includes("> ⚠️ **Hardhat**: the job did not run, and it left no results to show."));
});

test("a flavor GitHub lists no job for is reported as unconfirmed, not as passed or failed", () => {
  const comment = renderComment(input(trusted("success", "success")));
  assert.ok(
    comment.includes(
      "> ⚠️ **Foundry**: GitHub lists no verification job for it in this run, so the results shown for it are not confirmed.",
    ),
  );
});

test("a conclusion GitHub might add later is never printed as it came", () => {
  const comment = renderComment(input({ results: {}, ...trusted("failure", "<b>new</b>", "failure") }));
  assert.ok(!comment.includes("<b>new</b>"));
  assert.ok(line(comment, "| **All checks**").startsWith("| **All checks** | ❌ job did not pass · no results |"));
});

test("the comment names the run it reports, which is how a newer report is told from an older one", () => {
  const comment = renderComment(input({ run: { id: 9_876_543_210, attempt: 3 } }));
  assert.ok(comment.startsWith(`${MARKER}\n<!-- se2-e2e-run:9876543210:3 -->\n`));
  assert.deepEqual(reportedRun(comment), { id: 9_876_543_210, attempt: 3 });
  assert.equal(reportedRun(renderComment(input())), undefined);
  assert.equal(reportedRun(`${MARKER}\n<!-- se2-e2e-run:abc:1 -->\n`), undefined);

  // Error text can quote a run tag. It never passes for the comment's own.
  const forged = failedCheck({ error: "<!-- se2-e2e-run:999999999999999:9 -->" });
  const hardhat = results("hardhat", { checks: [forged] });
  assert.ok(renderComment(input({ results: { hardhat } })).includes("se2-e2e-run:999999999999999:9"));
  assert.equal(reportedRun(renderComment(input({ results: { hardhat } }))), undefined);
  assert.deepEqual(reportedRun(renderComment(input({ results: { hardhat }, run: { id: 7, attempt: 1 } }))), {
    id: 7,
    attempt: 1,
  });
});

test("the skipped notice names the commit and the run, and nothing of an earlier report", () => {
  const notice = renderSkipped({
    sha: SHA,
    runUrl: "https://github.com/o/r/actions/runs/5",
    run: { id: 5, attempt: 1 },
  });
  assert.ok(notice.startsWith(`${MARKER}\n`));
  assert.deepEqual(reportedRun(notice), { id: 5, attempt: 1 });
  assert.ok(notice.includes("### ⏭️ E2E verification skipped"));
  assert.ok(notice.includes("`0123456` changes nothing that affects a generated app"));
  assert.ok(notice.includes("[workflow run](https://github.com/o/r/actions/runs/5)"));
  assert.ok(!notice.includes("|") && !notice.includes("<img"));
});
