import type { PlannerInput } from './types.ts';

/**
 * What the feed has shown so far. Every estimate starts from a round value that counts as a few
 * observations, and gives way to the service's own record as that grows.
 */
export interface FeedRecord {
  /** Mean days from publication to the exploit flag, for advisories that get one. */
  exploitDelay: number;
  /** Chance that a fix named but not released arrives on the given day after publication. */
  fixChance(age: number): number;
  /** Per package: the weight new advisories bring a day on its newest release, per unit of criticality. */
  arrivals: number[];
}

/** An exploit comes within about two weeks, counted as two cases seen. */
const START_EXPLOIT_DELAY = 14;
const START_EXPLOIT_CASES = 2;
/** Rounds that refine the exploit delay: the delay and the cases still expected depend on each other. */
const ESTIMATE_ROUNDS = 5;
/** A named fix is released within about a week, counted as one week watched. */
const START_FIX_DAYS = 7;
/** Waiting days watched at one age that count as much as the overall rate. */
const FIX_AGE_WEIGHT = 5;
/** Ages with a chance of their own, in days: two weeks, twice the starting guess. Later ages have one in common. */
const FIX_AGES = 14;
/** One advisory a month for each package, counted as five days watched. */
const START_PACE_DAYS = 30;
const START_PACE_WATCHED = 5;
/** Days of a package's own record that count as much as what its part of the fleet suggests. */
const OWN_RECORD_DAYS = 30;
/** Middle severity, with even odds that the newest release is affected, counted as five advisories. */
const START_SEVERITY = 50;
const START_NEWEST_AFFECTED = 0.5;
const START_ADVISORIES = 5;

type Advisory = PlannerInput['advisories'][number];

export function feedRecord(input: PlannerInput): FeedRecord {
  return { exploitDelay: exploitDelay(input), fixChance: fixChance(input), arrivals: arrivals(input) };
}

/** The chance that an advisory not exploited so far ever is: it falls as the days pass quietly. */
export function stillToBeExploited(advisory: Advisory, day: number, delay: number): number {
  const prior = advisory.likelihood / 1000;
  const later = prior * Math.exp(-(day - advisory.publishedDay) / delay);
  return later > 0 ? later / (1 - prior + later) : 0;
}

/**
 * Days waited per exploit flagged. Advisories without a flag count for the days they have waited,
 * as far as they are still expected to get one; that depends on the delay, so it is refined.
 */
function exploitDelay(input: PlannerInput): number {
  let delay = START_EXPLOIT_DELAY;
  for (let round = 0; round < ESTIMATE_ROUNDS; round++) {
    let waited = START_EXPLOIT_DELAY * START_EXPLOIT_CASES;
    let flagged = START_EXPLOIT_CASES;
    for (const advisory of input.advisories) {
      if (advisory.exploitedDay === null) {
        waited += stillToBeExploited(advisory, input.day, delay) * (input.day - advisory.publishedDay);
      } else {
        waited += advisory.exploitedDay - advisory.publishedDay;
        flagged++;
      }
    }
    delay = Math.max(1, waited / flagged);
  }
  return delay;
}

/**
 * How long the fix named in an advisory was awaited: `null` when it was out on publication or
 * none is named. `open` while it is still not released.
 */
export function fixWait(input: PlannerInput, index: number): { days: number; open: boolean } | null {
  const { pkg, ranges, covers, publishedDay } = input.advisories[index];
  const lastAffected = covers.lastIndexOf(true);
  if (pkg < 0 || lastAffected < 0 || ranges.some(({ fixed }) => fixed === null)) return null;
  // With a fix named for every range, each release newer than all affected ones carries it.
  let out = Infinity;
  for (const release of input.packages[pkg].releases.slice(lastAffected + 1)) out = Math.min(out, release.day);
  if (out <= publishedDay) return null;
  return out === Infinity ? { days: input.day - publishedDay, open: true } : { days: out - publishedDay, open: false };
}

/** Fixes released per day of waiting, at each age where enough has been seen, overall elsewhere. */
function fixChance(input: PlannerInput): (age: number) => number {
  const watched = new Array<number>(FIX_AGES + 1).fill(0);
  const released = new Array<number>(FIX_AGES + 1).fill(0);
  let allWatched = START_FIX_DAYS;
  let allReleased = 1;
  input.advisories.forEach((_, index) => {
    const wait = fixWait(input, index);
    if (!wait) return;
    allWatched += wait.days;
    for (let age = 1; age <= Math.min(FIX_AGES, wait.days); age++) watched[age]++;
    if (wait.open) return;
    allReleased++;
    if (wait.days <= FIX_AGES) released[wait.days]++;
  });
  const overall = allReleased / allWatched;
  return (age) =>
    age <= FIX_AGES ? (released[age] + FIX_AGE_WEIGHT * overall) / (watched[age] + FIX_AGE_WEIGHT) : overall;
}

/** Widely run packages draw more advisories; each package's own record refines that. */
function arrivals(input: PlannerInput): number[] {
  const published = input.packages.map(() => 0);
  const runs = input.packages.map(() => 0);
  let allPublished = 0;
  let allRuns = 0;
  let severity = START_ADVISORIES * START_SEVERITY * START_NEWEST_AFFECTED;
  let advisories = START_ADVISORIES;
  for (const { pkg, covers, severity: weight, publishedDay } of input.advisories) {
    if (pkg < 0) continue;
    const newest = input.packages[pkg].releases.findLastIndex((release) => release.day <= publishedDay);
    if (newest >= 0) {
      advisories++;
      if (covers[newest]) severity += weight;
    }
    if (publishedDay === 0) continue; // the first day carries a backlog, not a day's pace
    published[pkg]++;
    allPublished++;
  }
  for (const deployment of input.deployments) {
    for (const run of deployment.runs) {
      runs[run.pkg]++;
      allRuns++;
    }
  }
  const start = (START_PACE_WATCHED * input.packages.length) / START_PACE_DAYS;
  const pace = (allPublished + start) / (input.day + START_PACE_WATCHED);
  return input.packages.map((_, pkg) => {
    const expected = (OWN_RECORD_DAYS * pace * runs[pkg]) / Math.max(1, allRuns);
    return ((severity / advisories) * (published[pkg] + expected)) / (input.day + OWN_RECORD_DAYS);
  });
}
