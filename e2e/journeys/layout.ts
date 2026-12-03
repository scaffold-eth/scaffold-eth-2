// Layout of the three main pages at desktop and phone size. See ../lib/layout.ts for what is measured.
// Every page is loaded in a browser of its own, so one page's result does not depend on another's.

import { expect } from "e2e";
import { describeProblems, knownFailure } from "../known-failures.ts";
import { type Control, DESKTOP, layoutProblems, measureLayout, MOBILE } from "../lib/layout.ts";
import { BURNER, chainName, noteMetric, test } from "./fixtures.ts";

const BALANCE = String.raw`^\d+\.\d{4}\s*ETH$`;
const SHORT_ADDRESS = String.raw`^0x[0-9a-fA-F]{4}\.\.\.[0-9a-fA-F]{4}$`;

const header = (viewport: "desktop" | "mobile"): Control[] => [
  ...(viewport === "desktop"
    ? ([
        { name: "the Home link", region: "header", css: 'a[href="/"]', text: "^Home$" },
        { name: "the Debug Contracts link", region: "header", css: 'a[href="/debug"]', text: "^Debug Contracts$" },
      ] as const)
    : ([{ name: "the burger button", region: "header", css: 'summary[aria-label="Menu"]' }] as const)),
  { name: "the balance", region: "header", css: "button", text: BALANCE },
  { name: "the network name", region: "header", css: "span", text: `^${chainName}$` },
  { name: "the wallet address", region: "header", css: "summary", text: SHORT_ADDRESS },
  { name: "the faucet button", region: "header", css: 'button[aria-label="Grab funds from faucet"]' },
];

const FOOTER: Control[] = [
  { name: "the Faucet button", region: "footer", css: 'label[for="faucet-modal"]', text: "^Faucet$" },
  { name: "the Block Explorer button", region: "footer", css: 'a[href="/blockexplorer"]', last: true },
  { name: "the theme toggle", region: "footer", css: 'input[aria-label="Dark mode"]' },
];

const PAGES: { name: string; path: string; ready: string[]; controls: Control[] }[] = [
  {
    name: "home",
    path: "/",
    ready: ["Welcome to", "Connected Address:"],
    controls: [
      { name: "the heading", region: "page", css: "h1" },
      { name: "the Debug Contracts card link", region: "page", css: 'main a[href="/debug"]' },
      { name: "the Block Explorer card link", region: "page", css: 'main a[href="/blockexplorer"]' },
    ],
  },
  {
    name: "debug",
    path: "/debug",
    ready: ["YourContract", "totalCounter", "setGreeting"],
    controls: [
      { name: "the greeting input", region: "page", css: 'input[placeholder="string _newGreeting"]' },
      { name: "the Send button", region: "page", css: "button", text: "^Send" },
      { name: "the Read button", region: "page", css: "button", text: "^Read" },
    ],
  },
  {
    name: "explorer",
    path: "/blockexplorer",
    ready: ["Transaction Hash", "Page 1"],
    controls: [
      { name: "the search field", region: "page", css: 'input[placeholder="Search by hash or address"]' },
      { name: "the Search button", region: "page", css: 'button[type="submit"]' },
      { name: "the Next page button", region: "page", css: 'button[aria-label="Next page"]' },
    ],
  },
];

test.describe("layout", { session: BURNER }, () => {
  for (const [viewportName, viewport] of [
    ["desktop", DESKTOP],
    ["mobile", MOBILE],
  ] as const) {
    for (const page of PAGES) {
      const id = `${page.name}-${viewportName}`;
      test(id, async ({ app, browser, loaded, settled }) => {
        await browser.setViewport(viewport);
        await app.open(page.path);
        for (const text of page.ready) await expect(browser.locator("body")).toContainText(text);
        await loaded();
        await settled();

        const measurement = await browser.evaluate(measureLayout, [
          ...header(viewportName),
          ...FOOTER,
          ...page.controls,
        ]);
        noteMetric(`cls.${id}`, Math.round(measurement.cls * 10_000) / 10_000);
        const problems = layoutProblems(measurement);
        // A known failure is reported, with a picture of the page, but does not fail the run. The
        // report gets the problems with their measurements and judges them again: `toCheck` in ../lib/checks.ts.
        if (knownFailure(`layout.${id}`, problems)) {
          await app.screenshot(`known-layout-${id}`);
          test.fixme(true, describeProblems(problems));
        }
        expect(problems.map(problem => problem.message).join("\n"), "the layout's problems").toBe("");
      });
    }
  }
});
