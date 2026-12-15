import { MOBILE } from "../lib/browser.ts";
import { expect } from "../lib/checks.ts";
import { HEADER_BEFORE_MAIN, visibleTexts } from "../lib/page.ts";
import type { Session } from "./session.ts";

const BURGER = 'summary[aria-label="Menu"]';
const NAV_LINKS = ["Home", "Debug Contracts"];
const HEADER_LINKS = `${HEADER_BEFORE_MAIN} li > a`;

const headerLinks = (session: Session) => session.browser.evaluate(visibleTexts, HEADER_LINKS);

export const mobile = async (session: Session) => {
  const { browser } = session;

  await session.check("mobile.header", async () => {
    await browser.setViewport(MOBILE);
    await browser.open(session.url("/"));
    await browser.waitForText(["Welcome to", session.shortBurner]);
    await session.waitForLoaded();
    await browser.waitFor("a burger button", visibleTexts, [BURGER], burgers => burgers.length === 1);
    expect((await headerLinks(session)).length === 0, "The header links are on screen next to the burger");
  });
  await session.shot("mobile-home");

  await session.check("mobile.burger-open", async () => {
    await browser.click(BURGER);
    await browser.waitFor(
      "the menu with its links",
      visibleTexts,
      [HEADER_LINKS],
      links => links.join() === NAV_LINKS.join(),
    );
  });
  await session.shot("mobile-menu");

  await session.check("mobile.burger-navigate", async () => {
    await browser.click({ role: "link", name: "Debug Contracts", within: HEADER_BEFORE_MAIN });
    await browser.waitForUrl("/debug", url => url.pathname === "/debug");
    await browser.waitForText(["YourContract", "totalCounter"]);
    await session.waitForLoaded();
    expect((await headerLinks(session)).length === 0, "The menu stayed open after navigating");
  });
  await session.shot("mobile-debug");
};
