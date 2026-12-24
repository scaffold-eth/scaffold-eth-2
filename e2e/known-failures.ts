import type { Problem } from "./lib/checks.ts";

export type KnownFailure = {
  check: string;
  ceilings: Record<string, number>;
  measured: string;
  reason: string;
};

export const KNOWN_FAILURES: KnownFailure[] = [];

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
