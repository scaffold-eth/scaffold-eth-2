import type { Problem } from "./lib/checks.ts";

export type KnownFailure = {
  check: string;
  ceilings: Record<string, number>;
  measured: string;
  reason: string;
};

export const KNOWN_FAILURES: KnownFailure[] = [
  {
    check: "layout.debug-mobile",
    ceilings: { cls: 0.12, pageWidth: 415 },
    measured: "CLS 0.077 and 400px wide on macOS, 406px wide on Ubuntu 26.04, in a 390px viewport.",
    reason:
      "The hidden `Multiply by 1e18 (wei)` tooltip of @scaffold-ui/debug-contracts reaches 10-16px past a 390px screen, so the page scrolls sideways. Its variable rows also grow when their values load, which pushes the Read card down.",
  },
];

export const knownFailure = (check: string, problems: Problem[], known = KNOWN_FAILURES): KnownFailure | undefined =>
  known.find(
    entry =>
      entry.check === check &&
      problems.length > 0 &&
      problems.every(
        ({ measure }) =>
          measure !== undefined &&
          Object.hasOwn(entry.ceilings, measure.name) &&
          measure.value <= entry.ceilings[measure.name],
      ),
  );
