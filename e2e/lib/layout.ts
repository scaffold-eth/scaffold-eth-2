// "Nothing has shifted": measured on a freshly loaded page instead of judged from a screenshot.
// A page passes when it has no horizontal overflow, its Cumulative Layout Shift stays under the
// limit, and its key controls are on screen, uncovered, unclipped and not on top of each other.

import type { Browser, Viewport } from "./browser.ts";
import type { Problem } from "./checks.ts";
import { CLS_LIMIT } from "./results.ts";

/**
 * A control a user needs. `header` and `footer` controls are pinned: they are measured where they
 * sit when the page has just loaded. A `page` control may be below the fold, so it is first
 * scrolled to the middle of the screen, the way a user would reach it, and measured there.
 */
export type Control = {
  name: string;
  region: "header" | "footer" | "page";
  css: string;
  /** Regular expression the element's text must match. */
  text?: string;
  /** Take the last visible match instead of the first. */
  last?: boolean;
};

type Box = { left: number; top: number; right: number; bottom: number };
type Measured = {
  name: string;
  region: Control["region"];
  /** Where the control is in the viewport. Null when it is not on the page. */
  box: Box | null;
  /** How far the page was scrolled when `box` was read. */
  scroll: { x: number; y: number };
  /** The element a click on the control's centre would land on instead, if any. */
  coveredBy: string | null;
  /** The ancestor that cuts part of the control off, if any. */
  clippedBy: string | null;
  /** Names of the pinned controls that lie over this `page` control once it is scrolled into view. */
  under: string[];
};
type Measurement = {
  viewportWidth: number;
  viewportHeight: number;
  pageWidth: number;
  cls: number;
  controls: Measured[];
};

const measure = async (controls: Control[]): Promise<Measurement> => {
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

  // Scroll through the page once, so that anything that only renders when scrolled into view has
  // its chance to shift the layout before the shifts are added up.
  window.scrollTo(0, document.documentElement.scrollHeight);
  await frame();
  await pause(150);
  window.scrollTo(0, 0);
  await frame();
  await pause(300);

  // Cumulative Layout Shift as web.dev defines it: the largest burst of shifts, where a burst ends
  // after 1s without a shift or after 5s in total. Shifts right after user input do not count.
  const shifts = await new Promise<{ value: number; startTime: number }[]>(resolve => {
    const seen: { value: number; startTime: number }[] = [];
    const observer = new PerformanceObserver(list => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
        if (!entry.hadRecentInput) seen.push({ value: entry.value, startTime: entry.startTime });
      }
    });
    observer.observe({ type: "layout-shift", buffered: true });
    setTimeout(() => {
      observer.disconnect();
      resolve(seen);
    }, 200);
  });
  let cls = 0;
  let burst = 0;
  let burstStart = 0;
  let previous = -Infinity;
  for (const shift of shifts.sort((a, b) => a.startTime - b.startTime)) {
    if (shift.startTime - previous > 1000 || shift.startTime - burstStart > 5000) {
      burst = 0;
      burstStart = shift.startTime;
    }
    burst += shift.value;
    previous = shift.startTime;
    cls = Math.max(cls, burst);
  }

  const describe = (element: Element) =>
    `<${element.tagName.toLowerCase()}> "${(element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40)}"`;

  const find = ({ css, text, last }: Control) => {
    const matches = [...document.querySelectorAll<HTMLElement>(css)].filter(
      element =>
        element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
        (text === undefined || new RegExp(text).test((element.textContent ?? "").trim())),
    );
    return last ? matches.at(-1) : matches[0];
  };
  const boxOf = (element: Element): Box => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return { left, top, right, bottom };
  };
  const overlaps = (a: Box, b: Box) =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;

  /** The nearest ancestor whose `overflow` hides part of `element`. The viewport itself is checked separately. */
  const clippedBy = (element: HTMLElement, box: Box): string | null => {
    let position = getComputedStyle(element).position;
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      if (ancestor === document.body || ancestor === document.documentElement) return null;
      // A fixed element is laid out against the viewport, and an absolute one against its nearest
      // positioned ancestor. Whatever lies in between does not clip it.
      if (position === "fixed") return null;
      const style = getComputedStyle(ancestor);
      if (position === "absolute" && style.position === "static") continue;
      position = style.position;
      const clipsX = style.overflowX !== "visible";
      const clipsY = style.overflowY !== "visible";
      const frame = ancestor.getBoundingClientRect();
      const cutX = clipsX && (box.left < frame.left - 1 || box.right > frame.right + 1);
      const cutY = clipsY && (box.top < frame.top - 1 || box.bottom > frame.bottom + 1);
      if (cutX || cutY) return describe(ancestor);
    }
    return null;
  };

  const measureAt = (control: Control, element: HTMLElement | undefined): Measured => {
    const { name, region } = control;
    const scroll = { x: window.scrollX, y: window.scrollY };
    if (!element) return { name, region, box: null, scroll, coveredBy: null, clippedBy: null, under: [] };
    const box = boxOf(element);
    const onTop = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    const coveredBy = onTop && !element.contains(onTop) && !onTop.contains(element) ? describe(onTop) : null;
    return { name, region, box, scroll, coveredBy, clippedBy: clippedBy(element, box), under: [] };
  };

  // Pinned controls first, while the page is at the top.
  const pinned = controls.filter(control => control.region !== "page");
  const measured = new Map<Control, Measured>(pinned.map(control => [control, measureAt(control, find(control))]));

  // Then each page control where a user would use it: scrolled to the middle of the screen. There
  // it must not end up under the header or the footer, which stay on screen while the page scrolls.
  for (const control of controls.filter(candidate => candidate.region === "page")) {
    const element = find(control);
    element?.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    await frame();
    const result = measureAt(control, element);
    const { box } = result;
    if (box) {
      result.under = pinned
        .filter(other => {
          const chrome = find(other);
          return chrome !== undefined && overlaps(boxOf(chrome), box);
        })
        .map(other => other.name);
    }
    measured.set(control, result);
  }
  window.scrollTo(0, 0);
  await frame();

  return {
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    pageWidth: document.documentElement.scrollWidth,
    cls,
    controls: controls.map(control => measured.get(control)!),
  };
};

const TOLERANCE = 1;
const round = (value: number) => Math.round(value * 10) / 10;

const overlap = (a: Box, b: Box) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > TOLERANCE &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > TOLERANCE;

/** Everything wrong with a measurement. Empty when the layout holds. */
export const layoutProblems = (measurement: Measurement): Problem[] => {
  const { viewportWidth, viewportHeight, pageWidth, cls, controls } = measurement;
  const problems: Problem[] = [];
  const problem = (message: string, measure?: Problem["measure"]) => problems.push({ message, measure });

  if (pageWidth > viewportWidth + TOLERANCE) {
    problem(`the page is ${pageWidth}px wide in a ${viewportWidth}px viewport (horizontal overflow)`, {
      name: "pageWidth",
      value: pageWidth,
    });
  }
  if (cls > CLS_LIMIT) {
    problem(`Cumulative Layout Shift is ${cls.toFixed(4)}, above the limit of ${CLS_LIMIT}`, {
      name: "cls",
      value: cls,
    });
  }

  for (const { name, box, coveredBy, clippedBy, under } of controls) {
    if (!box) {
      problem(`${name} is not visible`);
      continue;
    }
    if (box.right - box.left < TOLERANCE || box.bottom - box.top < TOLERANCE) problem(`${name} has no size`);
    if (box.left < -TOLERANCE || box.right > viewportWidth + TOLERANCE) {
      problem(`${name} is cut off horizontally (${round(box.left)}px to ${round(box.right)}px of ${viewportWidth}px)`);
    }
    // A page control was scrolled to the middle of the screen first, so this holds for it as well.
    if (box.top < -TOLERANCE || box.bottom > viewportHeight + TOLERANCE) {
      problem(`${name} is cut off vertically (${round(box.top)}px to ${round(box.bottom)}px of ${viewportHeight}px)`);
    }
    if (clippedBy) problem(`${name} is clipped by ${clippedBy}`);
    if (coveredBy) problem(`${name} is covered by ${coveredBy}`);
    for (const other of under) problem(`${name} is under ${other}`);
  }

  // Controls of one region are compared by where they are on the page, as page controls were each
  // measured at their own scroll position.
  const onPage = ({ box, scroll }: Measured & { box: Box }): Box => ({
    left: box.left + scroll.x,
    right: box.right + scroll.x,
    top: box.top + scroll.y,
    bottom: box.bottom + scroll.y,
  });
  const placed = controls.filter((control): control is Measured & { box: Box } => control.box !== null);
  for (const [index, first] of placed.entries()) {
    for (const second of placed.slice(index + 1)) {
      if (first.region === second.region && overlap(onPage(first), onPage(second))) {
        problem(`${first.name} overlaps ${second.name}`);
      }
    }
  }
  return problems;
};

/** Loads `url` at `viewport`, waits for `ready`, and measures the layout. */
export const checkLayout = async (
  browser: Browser,
  {
    url,
    viewport,
    controls,
    ready,
  }: { url: string; viewport: Viewport; controls: Control[]; ready: () => Promise<void> },
): Promise<{ cls: number; problems: Problem[] }> => {
  await browser.setViewport(viewport);
  await browser.open(url);
  await ready();
  const measurement = await browser.evaluate(measure, controls);
  return { cls: measurement.cls, problems: layoutProblems(measurement) };
};
