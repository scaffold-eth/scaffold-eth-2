import assert from "node:assert/strict";
import { test } from "node:test";
import { KNOWN_FAILURES, knownFailure } from "../known-failures.ts";
import type { Problem } from "../lib/layout.ts";
import { groupOf } from "../lib/results.ts";

const KNOWN = [{ check: "layout.debug-mobile", ceilings: { pageWidth: 405, cls: 0.55 }, reason: "" }];

const overflow = (width: number): Problem => ({
  message: `the page is ${width}px wide in a 390px viewport (horizontal overflow)`,
  measure: { name: "pageWidth", value: width },
});
const shift = (cls: number): Problem => ({
  message: `Cumulative Layout Shift is ${cls.toFixed(4)}, above the limit of 0.1`,
  measure: { name: "cls", value: cls },
});
const hidden: Problem = { message: "the faucet button is not visible" };

const isKnown = (check: string, problems: Problem[]) => knownFailure(check, problems, KNOWN) !== undefined;

test("a failure is known only when every one of its problems is a measurement within its ceiling", () => {
  assert.equal(isKnown("layout.debug-mobile", [overflow(400)]), true);
  assert.equal(isKnown("layout.debug-mobile", [overflow(400), shift(0.5016)]), true);
  // A new problem next to the known one fails the check.
  assert.equal(isKnown("layout.debug-mobile", [overflow(400), hidden]), false);
  // The same problem on another check is not excused.
  assert.equal(isKnown("layout.home-mobile", [overflow(400)]), false);
  // A problem that is not a measurement is never excused, whatever its text says.
  assert.equal(isKnown("layout.debug-mobile", [{ message: overflow(400).message }]), false);
});

test("a known measurement that improves stays excused, one that gets worse fails", () => {
  // Overflow shrinking from 400px to 395px is still the known bug, not a new failure.
  assert.equal(isKnown("layout.debug-mobile", [overflow(395)]), true);
  assert.equal(isKnown("layout.debug-mobile", [shift(0.12)]), true);
  assert.equal(isKnown("layout.debug-mobile", [overflow(405)]), true);
  assert.equal(isKnown("layout.debug-mobile", [overflow(406)]), false);
  assert.equal(isKnown("layout.debug-mobile", [overflow(400), shift(0.56)]), false);
});

test("every known failure names a real layout check and explains what was measured on main", () => {
  for (const entry of KNOWN_FAILURES) {
    assert.equal(groupOf(entry.check), "layout", entry.check);
    assert.ok(entry.reason.length > 20, entry.check);
    assert.ok(Object.keys(entry.ceilings).length > 0, entry.check);
  }
  // What main measured on macOS and Ubuntu 26.04 when the entries were written.
  assert.ok(knownFailure("layout.debug-desktop", [shift(0.1466)]));
  assert.ok(knownFailure("layout.debug-mobile", [overflow(406), shift(0.5016)]));
  assert.ok(knownFailure("layout.explorer-mobile", [shift(0.1044)]));
  // The agreed ceilings: 0.17 on desktop, 0.55 and 415px on debug mobile, 0.13 on explorer mobile.
  assert.ok(knownFailure("layout.debug-desktop", [shift(0.17)]));
  assert.equal(knownFailure("layout.debug-desktop", [shift(0.171)]), undefined);
  assert.ok(knownFailure("layout.debug-mobile", [shift(0.55), overflow(415)]));
  assert.equal(knownFailure("layout.debug-mobile", [shift(0.551)]), undefined);
  assert.equal(knownFailure("layout.debug-mobile", [overflow(416)]), undefined);
  assert.ok(knownFailure("layout.explorer-mobile", [shift(0.13)]));
  assert.equal(knownFailure("layout.explorer-mobile", [shift(0.131)]), undefined);
  // Desktop has no excuse for overflow at all, and nothing excuses a check without problems.
  assert.equal(knownFailure("layout.debug-desktop", [overflow(1290)]), undefined);
  assert.equal(knownFailure("layout.debug-desktop", []), undefined);
});
