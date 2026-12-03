// Layout of the three main pages at desktop and phone size. See ../lib/layout.ts for what is measured.

import { DESKTOP, MOBILE } from "../lib/browser.ts";
import { expectNoProblems } from "../lib/checks.ts";
import { checkLayout, type Control } from "../lib/layout.ts";
import type { Session } from "./session.ts";

const BALANCE = String.raw`^\d+\.\d{4}\s*ETH$`;
const SHORT_ADDRESS = String.raw`^0x[0-9a-fA-F]{4}\.\.\.[0-9a-fA-F]{4}$`;

const header = (session: Session, viewport: "desktop" | "mobile"): Control[] => [
  ...(viewport === "desktop"
    ? ([
        { name: "the Home link", region: "header", css: 'a[href="/"]', text: "^Home$" },
        { name: "the Debug Contracts link", region: "header", css: 'a[href="/debug"]', text: "^Debug Contracts$" },
      ] as const)
    : ([{ name: "the burger button", region: "header", css: 'summary[aria-label="Menu"]' }] as const)),
  { name: "the balance", region: "header", css: "button", text: BALANCE },
  { name: "the network name", region: "header", css: "span", text: `^${session.chainName}$` },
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

export const layout = async (session: Session) => {
  const { browser, recorder } = session;

  for (const [viewportName, viewport] of [
    ["desktop", DESKTOP],
    ["mobile", MOBILE],
  ] as const) {
    for (const page of PAGES) {
      const id = `${page.name}-${viewportName}`;
      await recorder.check(`layout.${id}`, async () => {
        const { cls, problems } = await checkLayout(browser, {
          url: session.url(page.path),
          viewport,
          controls: [...header(session, viewportName), ...FOOTER, ...page.controls],
          ready: async () => {
            await browser.waitForText([...page.ready, session.shortBurner]);
            await session.waitForLoaded();
            await session.waitForSettled();
          },
        });
        recorder.metrics[`cls.${id}`] = Math.round(cls * 10_000) / 10_000;
        expectNoProblems(problems);
      });
    }
  }
  await browser.setViewport(DESKTOP);
};
