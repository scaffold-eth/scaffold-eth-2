import type { Problem } from "./checks.ts";
import { CLS_LIMIT } from "./results.ts";

export type Control = {
  name: string;
  region: "header" | "footer" | "page";
  css: string;
  textPattern?: string;
  lastMatch?: boolean;
};

type Box = { left: number; top: number; right: number; bottom: number };
type Measured = {
  name: string;
  region: Control["region"];
  box: Box | null;
  scroll: { x: number; y: number };
  coveredBy: string | null;
  clippedBy: string | null;
  underPinned: string[];
};
type Measurement = {
  viewportWidth: number;
  viewportHeight: number;
  pageWidth: number;
  cls: number;
  controls: Measured[];
};

export const measure = async (controls: Control[]): Promise<Measurement> => {
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

  window.scrollTo(0, document.documentElement.scrollHeight);
  await frame();
  await pause(150);
  window.scrollTo(0, 0);
  await frame();
  await pause(300);

  // web.dev's CLS: the largest burst of shifts, a burst ending after a 1s gap or 5s in total, input-driven shifts excluded.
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

  const find = ({ css, textPattern, lastMatch }: Control) => {
    const matches = [...document.querySelectorAll<HTMLElement>(css)].filter(
      element =>
        element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
        (textPattern === undefined || new RegExp(textPattern).test((element.textContent ?? "").trim())),
    );
    return lastMatch ? matches.at(-1) : matches[0];
  };
  const boxOf = (element: Element): Box => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return { left, top, right, bottom };
  };
  const overlaps = (a: Box, b: Box) =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;

  const clippedBy = (element: HTMLElement, box: Box): string | null => {
    let position = getComputedStyle(element).position;
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      if (ancestor === document.body || ancestor === document.documentElement) return null;
      // CSS lays out a fixed element against the viewport and an absolute one against its nearest positioned ancestor.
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
    if (!element) return { name, region, box: null, scroll, coveredBy: null, clippedBy: null, underPinned: [] };
    const box = boxOf(element);
    const onTop = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    const coveredBy = onTop && !element.contains(onTop) && !onTop.contains(element) ? describe(onTop) : null;
    return { name, region, box, scroll, coveredBy, clippedBy: clippedBy(element, box), underPinned: [] };
  };

  const pinned = controls.filter(control => control.region !== "page");

  const measureScrolledIntoView = async (control: Control): Promise<Measured> => {
    const element = find(control);
    element?.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    await frame();
    const result = measureAt(control, element);
    const { box } = result;
    if (box) {
      result.underPinned = pinned
        .filter(other => {
          const chrome = find(other);
          return chrome !== undefined && overlaps(boxOf(chrome), box);
        })
        .map(other => other.name);
    }
    return result;
  };

  const measured = new Map<Control, Measured>(pinned.map(control => [control, measureAt(control, find(control))]));
  for (const control of controls.filter(candidate => candidate.region === "page")) {
    measured.set(control, await measureScrolledIntoView(control));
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

const toPageCoordinates = ({ box, scroll }: Measured & { box: Box }): Box => ({
  left: box.left + scroll.x,
  right: box.right + scroll.x,
  top: box.top + scroll.y,
  bottom: box.bottom + scroll.y,
});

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

  for (const { name, box, coveredBy, clippedBy, underPinned } of controls) {
    if (!box) {
      problem(`${name} is not visible`);
      continue;
    }
    if (box.right - box.left < TOLERANCE || box.bottom - box.top < TOLERANCE) problem(`${name} has no size`);
    if (box.left < -TOLERANCE || box.right > viewportWidth + TOLERANCE) {
      problem(`${name} is cut off horizontally (${round(box.left)}px to ${round(box.right)}px of ${viewportWidth}px)`);
    }
    if (box.top < -TOLERANCE || box.bottom > viewportHeight + TOLERANCE) {
      problem(`${name} is cut off vertically (${round(box.top)}px to ${round(box.bottom)}px of ${viewportHeight}px)`);
    }
    if (clippedBy) problem(`${name} is clipped by ${clippedBy}`);
    if (coveredBy) problem(`${name} is covered by ${coveredBy}`);
    for (const other of underPinned) problem(`${name} is under ${other}`);
  }

  const placed = controls.filter((control): control is Measured & { box: Box } => control.box !== null);
  for (const [index, first] of placed.entries()) {
    for (const second of placed.slice(index + 1)) {
      if (first.region === second.region && overlap(toPageCoordinates(first), toPageCoordinates(second))) {
        problem(`${first.name} overlaps ${second.name}`);
      }
    }
  }
  return problems;
};
