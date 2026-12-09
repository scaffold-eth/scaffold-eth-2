import type { Problem } from "./lib/checks.ts";

export type KnownFailure = {
  check: string;
  ceilings: Record<string, number>;
  measured: string;
  reason: string;
};

export const KNOWN_FAILURES: KnownFailure[] = [
  {
    check: "layout.debug-desktop",
    ceilings: { cls: 0.17 },
    measured: "CLS 0.147 on main.",
    reason:
      "Debug Contracts shifts on load: the page is served with its banner at the top, then the contract card mounts above it and pushes the banner and footer down.",
  },
  {
    check: "layout.debug-mobile",
    ceilings: { cls: 0.55, pageWidth: 415 },
    measured: "CLS 0.502 and 400px wide on macOS, 406px wide on Ubuntu 26.04, in a 390px viewport.",
    reason:
      "Same shift on load as on desktop, larger on a small screen. The hidden `Multiply by 1e18 (wei)` tooltip of @scaffold-ui/debug-contracts also reaches 10-16px past a 390px screen, so the page scrolls sideways.",
  },
  {
    check: "layout.explorer-mobile",
    ceilings: { cls: 0.13 },
    measured: "CLS 0.09 on macOS and 0.1044 on Ubuntu 26.04, against the 0.1 limit.",
    reason:
      "Block Explorer renders its transaction table after initial paint on mobile, shifting the footer slightly past 0.1 on Linux font metrics.",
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
