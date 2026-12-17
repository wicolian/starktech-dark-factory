/** How many days ahead upgrades are placed. */
export const SCHEDULE_DAYS = 21;
/** Share of later days' slots open to the upgrades known today; the rest go to new exposures. */
const LATER_SLOT_SHARE = 0.8;
const ROUNDS = 40;
const FIRST_STEP = 0.5;

/** `benefit[t]` is what the upgrade saves when made `t` days ahead, for the days `days` lists. */
export interface Job {
  days: number[];
  benefit: Float64Array;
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
 * Prices each coming day's slots so that demand meets supply: every job asks for the day with the
 * highest benefit above its price, and prices rise on crowded days and fall on quiet ones.
 */
export function slotPrices(jobs: Job[], slots: number[]): Float64Array {
  const supply = slots.reduce((sum, n) => sum + n, 0);
  const best = jobs.map((job) => bestDay(job, null).value).sort((a, b) => b - a);
  const start = best[Math.min(best.length - 1, Math.floor(supply))] ?? 1;
  const prices = new Float64Array(slots.length).fill(Math.max(1, start));
  for (let round = 0; round < ROUNDS; round++) {
    const demand = new Float64Array(slots.length);
    for (const job of jobs) {
      const choice = bestDay(job, prices);
      if (choice.day >= 0) demand[choice.day]++;
    }
    const step = FIRST_STEP / (1 + round / 10);
    for (let t = 0; t < prices.length; t++) {
      const excess = Math.min(1, demand[t] / Math.max(1, slots[t]) - 1);
      prices[t] = Math.max(1, prices[t] * Math.exp(step * excess));
    }
  }
  return prices;
}

/** What is lost when the job is not done today: today's benefit less the best later one after its price. */
export function costOfWaiting(job: Job, prices: Float64Array): number {
  return job.benefit[0] - bestDay(job, prices, 1).value;
}

function bestDay(job: Job, prices: Float64Array | null, from = 0): { day: number; value: number } {
  let day = -1;
  let value = 0;
  for (const t of job.days) {
    if (t < from) continue;
    const net = job.benefit[t] - (prices ? prices[t] : 0);
    if (net > value) {
      value = net;
      day = t;
    }
  }
  return { day, value };
}
