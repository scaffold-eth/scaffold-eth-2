// Phone-sized viewport: the header links fold into a burger menu that opens, navigates and closes.

import { MOBILE } from "../lib/browser.ts";
import { expect } from "../lib/checks.ts";
import { visibleTexts } from "../lib/page.ts";
import type { Session } from "./session.ts";

const BURGER = 'summary[aria-label="Menu"]';
const NAV_LINKS = ["Home", "Debug Contracts"];

/** Text of the header's navigation links that are on screen. The home page's own links live in <main>. */
const headerLinks = (session: Session) => session.browser.evaluate(visibleTexts, "li > a");

export const mobile = async (session: Session) => {
  const { browser, recorder } = session;

  await recorder.check("mobile.header", async () => {
    await browser.setViewport(MOBILE);
    await browser.open(session.url("/"));
    await browser.waitForText(["Welcome to", session.shortBurner]);
    await session.waitForLoaded();
    await browser.waitFor("a burger button", visibleTexts, [BURGER], burgers => burgers.length === 1);
    expect((await headerLinks(session)).length === 0, "The header links are on screen next to the burger");
  });
  await session.shot("mobile-home");

  await recorder.check("mobile.burger-open", async () => {
    await browser.click(BURGER);
    await browser.waitFor(
      "the menu with its links",
      visibleTexts,
      ["li > a"],
      links => links.join() === NAV_LINKS.join(),
    );
  });
  await session.shot("mobile-menu");

  await recorder.check("mobile.burger-navigate", async () => {
    await browser.click({ role: "link", name: "Debug Contracts" });
    await browser.waitForUrl("/debug", url => url.pathname === "/debug");
    await browser.waitForText(["YourContract", "totalCounter"]);
    await session.waitForLoaded();
    expect((await headerLinks(session)).length === 0, "The menu stayed open after navigating");
  });
  await session.shot("mobile-debug");
};
