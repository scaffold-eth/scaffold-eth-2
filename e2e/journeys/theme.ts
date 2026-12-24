import { expectEqual } from "../lib/checks.ts";
import { paintedTheme } from "../lib/page.ts";
import type { Session } from "./session.ts";

const TOGGLE = 'input[aria-label="Dark mode"]';

const waitForTheme = (session: Session, theme: "light" | "dark", when: string) =>
  session.browser.waitFor(
    `a ${theme} page ${when}`,
    paintedTheme,
    [],
    painted => painted.theme === theme && painted.background === theme,
  );

export const theme = async (session: Session) => {
  const { browser } = session;

  await session.check("theme.dark", async () => {
    await browser.setColorScheme("light");
    await browser.open(session.url("/"));
    await waitForTheme(session, "light", "for a visitor whose system is light");
    await session.waitForLoaded();
    await browser.click(TOGGLE);
    await waitForTheme(session, "dark", "after switching the toggle on");
  });
  await session.shot("home-dark");

  await session.check("theme.dark-persists", async () => {
    await browser.reload();
    await waitForTheme(session, "dark", "after a reload");
    await session.waitForLoaded();
  });

  await session.check("theme.light", async () => {
    await browser.click(TOGGLE);
    await waitForTheme(session, "light", "after switching the toggle off");
  });

  await session.check("theme.light-persists", async () => {
    await browser.setColorScheme("dark");
    await browser.reload();
    await waitForTheme(session, "light", "after a reload on a system that prefers dark");
    expectEqual((await browser.evaluate(paintedTheme)).theme, "light", "the theme after the reload");
  });
  await browser.setColorScheme("light");
};
