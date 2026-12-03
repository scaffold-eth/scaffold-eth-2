// Functions that run inside the page (see `Browser.evaluate`). Each one is sent as source text,
// so it can use only its own arguments and the page's globals.

declare global {
  interface Window {
    __e2eToasts?: string[];
    __e2eCopied?: string[];
  }
}

/** Text of every visible element matching `css`, with whitespace collapsed. */
export const visibleTexts = (css: string): string[] =>
  [...document.querySelectorAll<HTMLElement>(css)]
    .filter(element => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
    .map(element => element.innerText.trim().replace(/\s+/g, " "));

/** Value of `attribute` on every visible element matching `css`. */
export const visibleAttributes = (css: string, attribute: string): string[] =>
  [...document.querySelectorAll<HTMLElement>(css)]
    .filter(element => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
    .map(element => element.getAttribute(attribute) ?? "");

/** Whether each visible button (or other form control) matching `css` is disabled. */
export const visibleDisabled = (css: string): boolean[] =>
  [...document.querySelectorAll<HTMLButtonElement>(css)]
    .filter(element => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
    .map(element => element.disabled);

/** Visible text of `css`, or of the whole page. */
export const textOf = (css?: string): string =>
  (css ? document.querySelector<HTMLElement>(css) : document.body)?.innerText ?? "";

/**
 * Starts collecting the text of every toast the app shows, and returns how many it has collected so
 * far. A transaction's toasts replace each other within milliseconds, faster than polling can see,
 * so they are collected as they appear. Toasts are the children of react-hot-toast's containers.
 */
export const recordToasts = (): number => {
  if (window.__e2eToasts) return window.__e2eToasts.length;
  const toasts: string[] = [];
  const lastText = new WeakMap<Element, string>();
  const collect = () => {
    for (const toast of document.querySelectorAll<HTMLElement>("[data-rht-toaster] > *")) {
      const text = toast.innerText.trim().replace(/\s+/g, " ");
      if (text && lastText.get(toast) !== text) {
        lastText.set(toast, text);
        toasts.push(text);
      }
    }
  };
  new MutationObserver(collect).observe(document.body, { subtree: true, childList: true, characterData: true });
  collect();
  window.__e2eToasts = toasts;
  return toasts.length;
};

/** Toasts collected after the first `skip`, or null when the page has been reloaded since `recordToasts`. */
export const toastsAfter = (skip: number): string[] | null => window.__e2eToasts?.slice(skip) ?? null;

/**
 * Starts recording every text the page copies to the clipboard. A headless browser does not let a
 * page read the clipboard back, so what the app hands to the clipboard is recorded on its way in.
 */
export const recordClipboard = (): void => {
  if (window.__e2eCopied) return;
  const copied: string[] = [];
  const writeText = navigator.clipboard.writeText.bind(navigator.clipboard);
  navigator.clipboard.writeText = (text: string) => {
    copied.push(text);
    return writeText(text);
  };
  window.__e2eCopied = copied;
};

/** Texts copied since `recordClipboard`, or null when the page has been reloaded since. */
export const copiedTexts = (): string[] | null => window.__e2eCopied ?? null;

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
