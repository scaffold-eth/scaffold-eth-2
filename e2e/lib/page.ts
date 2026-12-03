// Functions that run inside the page, through `browser.evaluate`, for what a locator cannot read.
// Each one is sent as source text, so it can use only its own arguments and the page's globals.

/**
 * True when the page has stopped moving: no toast on screen and no animation running. A loading
 * skeleton or spinner is a running animation too, so a settled page has also finished loading.
 */
export const isSettled = (): boolean =>
  document.querySelector("[data-rht-toaster] > *") === null &&
  // Scroll-driven animations (daisyUI puts one on <html>) follow the scrollbar, not time, and never end.
  document
    .getAnimations()
    .every(animation => animation.playState !== "running" || !(animation.timeline instanceof DocumentTimeline));

/**
 * What Next.js reports in its development overlay: how many issues it holds, and the text of the
 * one its dialog shows. Null when it holds none. The overlay collects uncaught errors and whatever
 * the page logs with `console.error`, and keeps them until the page is loaded again.
 */
export const nextErrorOverlay = (): { issues: number; text: string } | null => {
  const root = document.querySelector("nextjs-portal")?.shadowRoot;
  if (!root) return null;
  const dialog = root.querySelector<HTMLElement>("[data-nextjs-dialog]");
  const hasError = root.querySelector('[data-next-badge][data-error="true"]') !== null;
  if (!dialog && !hasError) return null;
  const counts = [...root.querySelectorAll("[data-nextjs-dialog-header-total-count], [data-issues-count]")]
    .map(element => Number((element.textContent ?? "").trim()))
    .filter(count => Number.isInteger(count) && count > 0);
  return {
    issues: counts.length > 0 ? Math.max(...counts) : 1,
    text: dialog?.innerText.trim().replace(/\s+/g, " ").slice(0, 500) || "Next.js reports an error on this page",
  };
};

/** When the document in front was loaded, which tells it from the one before and the one after it. */
export const documentLoadedAt = (): number => performance.timeOrigin;

/**
 * The rows of the transaction table that a user can see, in order: the hash of the transaction each
 * links to, empty when it shows no such link, and its text.
 */
export const visibleTransactionRows = (): { hash: string; text: string }[] => {
  const visible = (element: HTMLElement) =>
    element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  return [...document.querySelectorAll<HTMLElement>("table tbody tr")].filter(visible).map(row => {
    const links = [...row.querySelectorAll<HTMLElement>('a[href*="/blockexplorer/transaction/"]')].filter(visible);
    return {
      hash: links.map(link => link.getAttribute("href")?.split("/").at(-1) ?? "").join(" "),
      text: row.innerText.trim().replace(/\s+/g, " "),
    };
  });
};

/** The theme the page is painted in: the `data-theme` on <html>, and whether its background is light or dark. */
export const paintedTheme = (): { theme: string | null; background: "light" | "dark" } => {
  // Browsers report colors in several color spaces. Painting one pixel converts any of them to sRGB bytes.
  const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d")!;
  // The app paints its background on <html>. <body> is transparent.
  context.fillStyle = getComputedStyle(document.documentElement).backgroundColor;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
  return {
    theme: document.documentElement.getAttribute("data-theme"),
    background: 0.2126 * red + 0.7152 * green + 0.0722 * blue > 128 ? "light" : "dark",
  };
};
