// Checks that fail on `main` today because of a bug in the templates or in a package they use.
// A known failure is reported in every run but does not fail it, so the gate stays useful until
// the bug is fixed. Delete the entry with the fix: from then on the check gates again.
//
// An entry excuses measurements, not messages: each of the check's problems has to be a
// measurement the entry names, at or below its ceiling. A value that improves stays excused. A
// value above the ceiling, or any other problem on the same check, fails the check as usual.

import type { Problem } from "./lib/checks.ts";

export type KnownFailure = {
  check: string;
  /** The highest excused value of each measurement, by its name (see `Problem.measure`). */
  ceilings: Record<string, number>;
  reason: string;
};

export const KNOWN_FAILURES: KnownFailure[] = [
  {
    check: "layout.debug-desktop",
    // Measured 0.147 on main.
    ceilings: { cls: 0.17 },
    reason:
      "Debug Contracts shifts on load: the page is served with its banner at the top, then the contract card mounts above it and pushes the banner and footer down.",
  },
  {
    check: "layout.debug-mobile",
    // Measured 0.502 and 400px wide on macOS, 406px wide on Ubuntu 26.04, in a 390px viewport.
    ceilings: { cls: 0.55, pageWidth: 415 },
    reason:
      "Same shift on load as on desktop, larger on a small screen. The hidden `Multiply by 1e18 (wei)` tooltip of @scaffold-ui/debug-contracts also reaches 10-16px past a 390px screen, so the page scrolls sideways.",
  },
  {
    check: "layout.explorer-mobile",
    // Measured 0.09 on macOS and 0.1044 on Ubuntu 26.04, against the 0.1 limit.
    ceilings: { cls: 0.13 },
    reason:
      "Block Explorer renders its transaction table after initial paint on mobile, shifting the footer slightly past 0.1 on Linux font metrics.",
  },
];

/** The known failure that excuses every one of `problems` for `check`, if there is one. */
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
