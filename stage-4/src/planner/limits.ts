// The bounds on the work of one plan. They count releases, sets and steps (`Steps`), never time. So no
// input can hold the service, and a plan depends on nothing but its input.

export const LIMITS = {
  /** The search for candidates, in `candidates.ts` and `groups.ts`. Those with the most to save go first. */
  candidates: {
    /** Releases tried for an exposed package: those that save the most. */
    releases: 6,
    /** Upgrades in a set. Sets of 8 did not score better. */
    upgrades: 5,
    /** Sets looked at for one release, the smallest first. 150 did not score better. */
    sets: 20,
    /** Steps for one release, and for all of them. Beyond these, sets are missed. */
    stepsEach: 5_000,
    steps: 1_000_000,
  },
  /** The search for a set that closes an exposure, for rule 4, in `sets.ts`. */
  fill: {
    /** Steps to find the fewest upgrades, for one question and for all. Beyond these any set will do. */
    fewestStepsEach: 30_000,
    fewestSteps: 300_000,
    /** Steps to find any set, for all questions. Beyond these the answer is "none found". */
    anySteps: 3_600_000,
  },
};
