import { DESKTOP, MOBILE } from "../lib/browser.ts";
import { expectNoProblems } from "../lib/checks.ts";
import { type Control, layoutProblems, measure } from "../lib/layout.ts";
import type { Session } from "./session.ts";

const BALANCE = String.raw`^\d+\.\d{4}\s*ETH$`;
const SHORT_ADDRESS = String.raw`^0x[0-9a-fA-F]{4}\.\.\.[0-9a-fA-F]{4}$`;

const header = (session: Session, viewport: "desktop" | "mobile"): Control[] => [
  ...(viewport === "desktop"
    ? ([
        { name: "the Home link", region: "header", css: 'a[href="/"]', textPattern: "^Home$" },
        {
          name: "the Debug Contracts link",
          region: "header",
          css: 'a[href="/debug"]',
          textPattern: "^Debug Contracts$",
        },
      ] as const)
    : ([{ name: "the burger button", region: "header", css: 'summary[aria-label="Menu"]' }] as const)),
  { name: "the balance", region: "header", css: "button", textPattern: BALANCE },
  { name: "the network name", region: "header", css: "span", textPattern: `^${session.chainName}$` },
  { name: "the wallet address", region: "header", css: "summary", textPattern: SHORT_ADDRESS },
  { name: "the faucet button", region: "header", css: 'button[aria-label="Grab funds from faucet"]' },
];

const FOOTER: Control[] = [
  { name: "the Faucet button", region: "footer", css: 'label[for="faucet-modal"]', textPattern: "^Faucet$" },
  { name: "the Block Explorer button", region: "footer", css: 'a[href="/blockexplorer"]', lastMatch: true },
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
      { name: "the Send button", region: "page", css: "button", textPattern: "^Send" },
      { name: "the Read button", region: "page", css: "button", textPattern: "^Read" },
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

export const layout = async (session: Session) => {
  const { browser, recorder } = session;

  for (const [viewportName, viewport] of [
    ["desktop", DESKTOP],
    ["mobile", MOBILE],
  ] as const) {
    for (const page of PAGES) {
      const id = `${page.name}-${viewportName}`;
      await session.check(`layout.${id}`, async () => {
        await browser.setViewport(viewport);
        await browser.open(session.url(page.path));
        await browser.waitForText([...page.ready, session.shortBurner]);
        await session.waitForLoaded();
        await session.waitForSettled();
        const measurement = await browser.evaluate(measure, [
          ...header(session, viewportName),
          ...FOOTER,
          ...page.controls,
        ]);
        recorder.metrics[`cls.${id}`] = Math.round(measurement.cls * 10_000) / 10_000;
        expectNoProblems(layoutProblems(measurement));
      });
    }
  }
  await browser.setViewport(DESKTOP);
};
