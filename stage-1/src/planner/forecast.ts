import { compareVersions } from '../version.ts';
import type { PlannerInput } from './types.ts';
import { EXPLOITED_FACTOR, OVERDUE_FACTOR } from './weight.ts';

/** How many days ahead costs are counted. */
export const HORIZON = 40;
/** What a day's cost counts for compared with the day before: teams deploy on their own, so plans age. */
const DISCOUNT = 0.97;
/** Mean days from an advisory's publication to its exploit, for those that get exploited. */
const EXPLOIT_DELAY = 8;
/** Weight, per unit of criticality, that an advisory still to come is expected to bring. */
const ARRIVAL_WEIGHT = 20;
/** Advisories per day for each package a deployment runs, used until the feed shows its own pace. */
const PRIOR_PACE = 0.0026;
const PRIOR_PACE_DAYS = 5;
/** Days of a package's own record that count as much as its share of the fleet. */
const PRIOR_SHARE_DAYS = 30;
/** Chance that a fix named in an advisory is released within 0, 1, 2 or 3 days of publication. */
const FIX_RELEASED = [0, 0.35, 0.67, 1];
/** Daily chance once a named fix is later than that. */
const LATE_FIX_CHANCE = 0.3;

const discount = Array.from({ length: HORIZON }, (_, ahead) => DISCOUNT ** ahead);
/** `daysFrom[t]`: the discounted days from `t` days ahead to the horizon. */
export const daysFrom = sumFrom(discount);

/**
 * The expected weight of an exposure to the advisory per unit of criticality, summed from each
 * day ahead to the horizon. Asked for often with the same arguments, so results are kept.
 */
export function costForecast(input: PlannerInput): (advisory: number, fixBy: number) => Float64Array {
  const known = new Map<number, Float64Array>();
  return (index, fixBy) => {
    const daysLeft = Math.max(-1, Math.min(HORIZON, fixBy - input.day));
    const key = index * (HORIZON + 2) + daysLeft + 1;
    let cost = known.get(key);
    if (!cost) {
      const advisory = input.advisories[index];
      const chance = exploitChance(advisory, input.day);
      cost = sumFrom(
        discount.map((factor, ahead) => {
          const exploited = advisory.exploitedDay !== null ? 1 : chance * (1 - Math.exp(-ahead / EXPLOIT_DELAY));
          const overdue = ahead > daysLeft ? OVERDUE_FACTOR : 1;
          return factor * advisory.severity * (1 + (EXPLOITED_FACTOR - 1) * exploited) * overdue;
        }),
      );
      known.set(key, cost);
    }
    return cost;
  };
}

/** The chance that an advisory not exploited so far ever is: it falls as the days pass quietly. */
function exploitChance(advisory: PlannerInput['advisories'][number], day: number): number {
  const prior = advisory.likelihood / 1000;
  const stillToCome = prior * Math.exp(-(day - advisory.publishedDay) / EXPLOIT_DELAY);
  return stillToCome > 0 ? stillToCome / (1 - prior + stillToCome) : 0;
}

/**
 * For each package, the weight that new advisories are expected to add per day, per unit of
 * criticality. Widely run packages draw more advisories; a package's own record refines that.
 */
export function arrivalWeight(input: PlannerInput): number[] {
  const published = input.packages.map(() => 0);
  const runs = input.packages.map(() => 0);
  let allPublished = 0;
  let allRuns = 0;
  for (const advisory of input.advisories) {
    if (advisory.pkg < 0 || advisory.publishedDay === 0) continue; // day 0 is the backlog, not the pace
    published[advisory.pkg]++;
    allPublished++;
  }
  for (const deployment of input.deployments) {
    for (const run of deployment.runs) {
      runs[run.pkg]++;
      allRuns++;
    }
  }
  const pace = (allPublished + PRIOR_PACE * allRuns * PRIOR_PACE_DAYS) / (input.day + PRIOR_PACE_DAYS);
  return input.packages.map((_, pkg) => {
    const expected = (PRIOR_SHARE_DAYS * pace * runs[pkg]) / Math.max(1, allRuns);
    return (ARRIVAL_WEIGHT * (published[pkg] + expected)) / (input.day + PRIOR_SHARE_DAYS);
  });
}

/**
 * For an advisory that names a fix newer than every release: the chance, per day ahead, that the
 * fix is still not out. `null` for every other advisory.
 */
export function pendingFix(input: PlannerInput, index: number): number[] | null {
  const advisory = input.advisories[index];
  const newest = input.packages[advisory.pkg]?.releases.at(-1);
  const pending =
    newest && advisory.covers.at(-1) && advisory.ranges.some((r) => r.fixed !== null && compareVersions(r.fixed, newest.version) > 0);
  if (!pending) return null;
  const age = input.day - advisory.publishedDay;
  const last = FIX_RELEASED.length - 1;
  return discount.map((_, ahead) =>
    age >= last
      ? (1 - LATE_FIX_CHANCE) ** ahead
      : (1 - FIX_RELEASED[Math.min(last, age + ahead)]) / (1 - FIX_RELEASED[age]),
  );
}

function sumFrom(values: number[]): Float64Array {
  const sums = new Float64Array(values.length);
  let total = 0;
  for (let i = values.length - 1; i >= 0; i--) sums[i] = total += values[i];
  return sums;
}
