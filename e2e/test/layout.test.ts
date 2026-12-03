import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutProblems } from "../lib/layout.ts";

type Measurement = Parameters<typeof layoutProblems>[0];
type Control = Measurement["controls"][number];

const box = (left: number, top: number, width = 100, height = 32) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

const control = (name: string, overrides: Partial<Control> = {}): Control => ({
  name,
  region: "header",
  box: box(10, 10),
  scroll: { x: 0, y: 0 },
  coveredBy: null,
  clippedBy: null,
  under: [],
  ...overrides,
});

/** The problems of a measurement, as the sentences a report shows. */
const problems = (overrides: Partial<Measurement> = {}) =>
  layoutProblems(measurement(overrides)).map(problem => problem.message);

function measurement(overrides: Partial<Measurement> = {}): Measurement {
  return {
    viewportWidth: 390,
    viewportHeight: 844,
    pageWidth: 390,
    cls: 0.02,
    controls: [control("the balance"), control("the faucet button", { box: box(200, 10) })],
    ...overrides,
  };
}

test("a page that fits, barely shifts and shows its controls has no problems", () => {
  assert.deepEqual(problems(), []);
});

test("a page wider than the viewport overflows", () => {
  assert.deepEqual(problems({ pageWidth: 400 }), ["the page is 400px wide in a 390px viewport (horizontal overflow)"]);
  assert.deepEqual(problems({ pageWidth: 391 }), [], "a rounding pixel is not overflow");
});

test("layout shift above the limit is a problem, at the limit it is not", () => {
  assert.deepEqual(problems({ cls: 0.1466 }), ["Cumulative Layout Shift is 0.1466, above the limit of 0.1"]);
  assert.deepEqual(problems({ cls: 0.1 }), []);
});

test("overflow and layout shift carry the number that was measured, other problems carry none", () => {
  const found = layoutProblems(
    measurement({ pageWidth: 400, cls: 0.1466, controls: [control("the balance", { box: null })] }),
  );
  assert.deepEqual(
    found.map(problem => problem.measure),
    [{ name: "pageWidth", value: 400 }, { name: "cls", value: 0.1466 }, undefined],
  );
});

test("a control that is missing or collapsed is reported by name", () => {
  const controls = [control("the balance", { box: null }), control("the faucet button", { box: box(200, 10, 0, 0) })];
  assert.deepEqual(problems({ controls }), ["the balance is not visible", "the faucet button has no size"]);
});

test("a control cut off at either side is reported", () => {
  const right = problems({ controls: [control("the wallet address", { box: box(330, 10) })] });
  assert.deepEqual(right, ["the wallet address is cut off horizontally (330px to 430px of 390px)"]);
  const left = problems({ controls: [control("the burger button", { box: box(-20, 10) })] });
  assert.deepEqual(left, ["the burger button is cut off horizontally (-20px to 80px of 390px)"]);
});

test("a pinned control must be on screen as the page loads", () => {
  const below = box(10, 900);
  assert.deepEqual(problems({ controls: [control("the theme toggle", { region: "footer", box: below })] }), [
    "the theme toggle is cut off vertically (900px to 932px of 844px)",
  ]);
});

test("a page control below the fold passes once scrolling brings it on screen, and fails when it cannot", () => {
  // Measured after it was scrolled to the middle of the screen: 1500px down the page, now on screen.
  const reached = control("the card link", { region: "page", box: box(10, 406), scroll: { x: 0, y: 1094 } });
  assert.deepEqual(problems({ controls: [reached] }), []);
  // Still off screen after scrolling, such as inside a container that does not scroll.
  const unreachable = control("the card link", { region: "page", box: box(10, 900), scroll: { x: 0, y: 600 } });
  assert.deepEqual(problems({ controls: [unreachable] }), [
    "the card link is cut off vertically (900px to 932px of 844px)",
  ]);
});

test("a covered control fails, whether it is pinned or a primary control of the page", () => {
  const covered = { coveredBy: '<label> "modal"' };
  assert.deepEqual(problems({ controls: [control("the faucet button", covered)] }), [
    'the faucet button is covered by <label> "modal"',
  ]);
  assert.deepEqual(problems({ controls: [control("the Read button", { ...covered, region: "page" })] }), [
    'the Read button is covered by <label> "modal"',
  ]);
});

test("a page control that ends up under the header or the footer fails", () => {
  const read = control("the Read button", { region: "page", box: box(10, 780), under: ["the Faucet button"] });
  assert.deepEqual(problems({ controls: [read] }), ["the Read button is under the Faucet button"]);
});

test("a control cut off by a container that hides its overflow fails", () => {
  const clipped = control("the Send button", { region: "page", box: box(10, 400), clippedBy: '<div> "setGreeting"' });
  assert.deepEqual(problems({ controls: [clipped] }), ['the Send button is clipped by <div> "setGreeting"']);
});

test("controls of the same region must not overlap, touching edges are fine", () => {
  const overlapping = [
    control("the balance", { box: box(10, 10) }),
    control("the wallet address", { box: box(60, 10) }),
  ];
  assert.deepEqual(problems({ controls: overlapping }), ["the balance overlaps the wallet address"]);

  const touching = [control("the balance", { box: box(10, 10) }), control("the wallet address", { box: box(110, 10) })];
  assert.deepEqual(problems({ controls: touching }), []);
});

test("page controls are compared by their place on the page, not by where each was scrolled to", () => {
  // Both were scrolled to the middle of the screen, so their viewport boxes coincide. On the page
  // one is 600px below the other.
  const apart = [
    control("the Send button", { region: "page", box: box(10, 406), scroll: { x: 0, y: 200 } }),
    control("the Read button", { region: "page", box: box(10, 406), scroll: { x: 0, y: 800 } }),
  ];
  assert.deepEqual(problems({ controls: apart }), []);

  const stacked = [
    control("the Send button", { region: "page", box: box(10, 406), scroll: { x: 0, y: 200 } }),
    control("the Read button", { region: "page", box: box(10, 396), scroll: { x: 0, y: 210 } }),
  ];
  assert.deepEqual(problems({ controls: stacked }), ["the Send button overlaps the Read button"]);
});
