/** How many days ahead upgrades are placed. */
export const SCHEDULE_DAYS = 21;
/** Share of later days' slots open to the upgrades known today; the rest go to new exposures. */
const LATER_SLOT_SHARE = 0.8;
const ROUNDS = 25;
const FIRST_STEP = 0.5;

/** The deployments of a job that can be upgraded on the same days. */
export interface Share {
  open: boolean[];
  criticality: number;
  /** What the upgrade saves when first made `t` days ahead. */
  first: Float64Array;
}

/** Upgrades that take one slot together on each day they are made. */
export interface Job {
  shares: Share[];
  /**
   * `again[s][t]`: what bringing the package up to date `t` days ahead saves when it was last done
   * `s` days ahead, per unit of criticality. `null` for a job that is placed only once.
   */
  again: Float64Array[] | null;
}

/** The slots expected on each of the coming days: today's are known, later days repeat last week's. */
export function expectedSlots(day: number, slots: number, history: { day: number; slots: number }[]): number[] {
  return Array.from({ length: SCHEDULE_DAYS }, (_, ahead) => {
    if (ahead === 0) return slots;
    const sameWeekday = history.findLast((plan) => plan.day % 7 === (day + ahead) % 7);
    return (sameWeekday?.slots ?? slots) * LATER_SLOT_SHARE;
  });
}

/**
 * Prices each coming day's slots so that demand meets supply: every job asks for the days that
 * save more than their price, and prices rise on crowded days and fall on quiet ones.
 */
export function slotPrices(jobs: Job[], slots: number[]): Float64Array {
  const supply = slots.reduce((sum, n) => sum + n, 0);
  const best = jobs.map((job) => Math.max(...extraSaved(job, []))).sort((a, b) => b - a);
  const start = best[Math.min(best.length - 1, Math.floor(supply))] ?? 1;
  const prices = new Float64Array(slots.length).fill(Math.max(1, start));
  for (let round = 0; round < ROUNDS; round++) {
    const demand = new Float64Array(slots.length);
    for (const job of jobs) for (const t of place(job, prices, 0).days) demand[t]++;
    const step = FIRST_STEP / (1 + round / 8);
    for (let t = 0; t < prices.length; t++) {
      const excess = Math.min(1, demand[t] / Math.max(1, slots[t]) - 1);
      prices[t] = Math.max(1, prices[t] * Math.exp(step * excess));
    }
  }
  return prices;
}

/** What is lost when the job is not done today: the best schedule that includes today less the best without. */
export function costOfWaiting(job: Job, prices: Float64Array): number {
  return place(job, prices, 1, [0]).value - place(job, prices, 1).value;
}

/**
 * Adds days to those already `taken`, each time the one that saves the most above its price, until
 * none does. `value` is what all the days save, less the prices of the added ones.
 */
function place(job: Job, prices: Float64Array, from: number, taken: number[] = []): { days: number[]; value: number } {
  const days = [...taken];
  let value = 0;
  for (const t of taken) value += extraSaved(job, [])[t];
  const most = job.again ? SCHEDULE_DAYS : 1;
  while (days.length < most) {
    const extra = extraSaved(job, days);
    let best = -1;
    let gain = 0;
    for (let t = from; t < SCHEDULE_DAYS; t++) {
      if (extra[t] - prices[t] > gain) {
        gain = extra[t] - prices[t];
        best = t;
      }
    }
    if (best < 0) break;
    days.push(best);
    value += gain;
  }
  return { days, value };
}

/** What one more day saves on top of `days`, for each coming day. */
function extraSaved(job: Job, days: number[]): Float64Array {
  const extra = new Float64Array(SCHEDULE_DAYS);
  const chosen = new Array<boolean>(SCHEDULE_DAYS).fill(false);
  for (const t of days) chosen[t] = true;
  for (const share of job.shares) {
    const saved = (before: number, t: number) =>
      before < 0 ? share.first[t] : job.again ? share.criticality * job.again[before][t] : 0;
    const visits: number[] = [];
    for (let t = 0; t < SCHEDULE_DAYS; t++) if (chosen[t] && share.open[t]) visits.push(t);
    let next = 0;
    for (let t = 0; t < SCHEDULE_DAYS; t++) {
      if (!share.open[t]) continue;
      if (chosen[t]) {
        next++;
        continue;
      }
      const before = next > 0 ? visits[next - 1] : -1;
      extra[t] += saved(before, t);
      if (next < visits.length) extra[t] += saved(t, visits[next]) - saved(before, visits[next]);
    }
  }
  return extra;
}
