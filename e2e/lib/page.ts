declare global {
  interface Window {
    __e2eToasts?: string[];
    __e2eCopied?: string[];
  }
}

export const HEADER_BEFORE_MAIN = ":has(~ main)";

export const visibleTexts = (css: string): string[] =>
  [...document.querySelectorAll<HTMLElement>(css)]
    .filter(element => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
    .map(element => element.innerText.trim().replace(/\s+/g, " "));

export const visibleAttributes = (css: string, attribute: string): string[] =>
  [...document.querySelectorAll<HTMLElement>(css)]
    .filter(element => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
    .map(element => element.getAttribute(attribute) ?? "");

export const textOf = (css?: string): string =>
  (css ? document.querySelector<HTMLElement>(css) : document.body)?.innerText ?? "";

// react-hot-toast replaces a transaction's toasts faster than polling sees them, so they are collected as they appear.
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

export const toastsAfter = (skip: number): string[] => {
  if (!window.__e2eToasts) throw new Error("The page reloaded before its toasts could be read");
  return window.__e2eToasts.slice(skip);
};

// Headless Chrome does not let a page read the clipboard back, so writes are recorded on their way in.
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

export const copiedTexts = (): string[] => {
  if (!window.__e2eCopied) throw new Error("The page reloaded before the clipboard could be read");
  return window.__e2eCopied;
};

export const isSettled = (): boolean =>
  document.querySelector("[data-rht-toaster] > *") === null &&
  // Ignore scroll-driven animations (daisyUI on <html>) and infinite loops (RainbowKit modal).
  document
    .getAnimations()
    .every(
      animation =>
        animation.playState !== "running" ||
        !(animation.timeline instanceof DocumentTimeline) ||
        animation.effect?.getComputedTiming().iterations === Infinity,
    );

// Next.js dev keeps every uncaught error and console.error in its overlay until the page reloads.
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

export const paintedTheme = (): { theme: string | null; background: "light" | "dark" } => {
  // Computed colors come in several color spaces. Painting one pixel converts any of them to sRGB.
  const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d")!;
  context.fillStyle = getComputedStyle(document.documentElement).backgroundColor;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
  return {
    theme: document.documentElement.getAttribute("data-theme"),
    background: 0.2126 * red + 0.7152 * green + 0.0722 * blue > 128 ? "light" : "dark",
  };
};
