import { EXPLOITED_FACTOR, OVERDUE_FACTOR } from '../risk.ts';
import { fixWait, stillToBeExploited, type FeedRecord } from './record.ts';
import type { PlannerInput } from './types.ts';

/**
 * How many days ahead costs are counted. A guess: by then a day counts for an eighth of today, so
 * a longer view would change little.
 */
export const HORIZON = 40;
/**
 * What a day's cost counts for compared with the day before. The further ahead, the less of a plan
 * holds: teams deploy on their own, and slots come up for another try. The 5% a day is a round
 * guess, not a measured rate; 3% scored the same on fresh quarters.
 */
const DISCOUNT = 0.95;
const discount = Array.from({ length: HORIZON }, (_, ahead) => DISCOUNT ** ahead);
/** `daysFrom[t]`: the discounted days from `t` days ahead to the horizon. */
export const daysFrom = sumFrom(discount);

/**
 * The expected weight of an exposure to the advisory per unit of criticality, summed from each
 * day ahead to the horizon. Asked for often with the same arguments, so results are kept.
 */
export function costForecast(input: PlannerInput, record: FeedRecord): (advisory: number, fixBy: number) => Float64Array {
  const known = new Map<number, Float64Array>();
  return (index, fixBy) => {
    const daysLeft = Math.max(-1, Math.min(HORIZON, fixBy - input.day));
    const key = index * (HORIZON + 2) + daysLeft + 1;
    let cost = known.get(key);
    if (!cost) {
      const advisory = input.advisories[index];
      const chance = stillToBeExploited(advisory, input.day, record.exploitDelay);
      cost = sumFrom(
        discount.map((factor, ahead) => {
          const exploited = advisory.exploitedDay !== null ? 1 : chance * (1 - Math.exp(-ahead / record.exploitDelay));
          const overdue = ahead > daysLeft ? OVERDUE_FACTOR : 1;
          return factor * advisory.severity * (1 + (EXPLOITED_FACTOR - 1) * exploited) * overdue;
        }),
      );
      known.set(key, cost);
    }
    return cost;
  };
}

/**
 * For an advisory that names a fix newer than every release: the chance, per day ahead, that the
 * fix is still not out. `null` for every other advisory.
 */
export function pendingFix(input: PlannerInput, index: number, record: FeedRecord): number[] | null {
  const wait = fixWait(input, index);
  if (!wait?.open) return null;
  const chances = [1];
  for (let ahead = 1; ahead < HORIZON; ahead++) {
    chances.push(chances[ahead - 1] * (1 - record.fixChance(wait.days + ahead)));
  }
  return chances;
}

function sumFrom(values: number[]): Float64Array {
  const sums = new Float64Array(values.length);
  let total = 0;
  for (let i = values.length - 1; i >= 0; i--) sums[i] = total += values[i];
  return sums;
}
