/**
 * How many days ahead upgrades are placed. Three weeks show every weekly window three times; the
 * exact number is a guess. At most 31, because `place` holds days as the bits of a 32-bit number,
 * and at most `HORIZON`, because later days have no cost.
 */
export const SCHEDULE_DAYS = 21;
/** Part of later days' slots open to the upgrades known today; the rest is for new exposures. A guess. */
const LATER_SLOT_FRACTION = 0.8;
/** Rounds of price changes. They bound the work of a plan; 50 rounds did not score better. */
const ROUNDS = 25;
/** The first round changes a price by a factor of at most e^0.5, about 1.6. A guess. */
const FIRST_STEP = 0.5;
/** After this many rounds the steps are half as large, so that prices settle. A guess. */
const STEP_HALVES_AFTER = 8;

/** The deployments of a job that can be upgraded on the same days. */
export interface SameDays {
  open: boolean[];
  criticality: number;
  /** What the upgrade saves when first made `t` days ahead. */
  first: Float64Array;
}

/** Upgrades that are made together, on one day or on several. */
export interface Job {
  /** The slots they take on each day they are made. */
  slots: number;
  sameDays: SameDays[];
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
    return (sameWeekday?.slots ?? slots) * LATER_SLOT_FRACTION;
  });
}

/**
 * Prices each coming day's slots so that demand meets supply: every job asks for the days that
 * save more than their slots cost, and prices rise on crowded days and fall on quiet ones.
 */
export function slotPrices(jobs: Job[], slots: number[]): Float64Array {
  const supply = slots.reduce((sum, n) => sum + n, 0);
  const prices = new Float64Array(slots.length).fill(Math.max(1, startPrice(jobs, supply)));
  for (let round = 0; round < ROUNDS; round++) {
    const demand = new Float64Array(slots.length);
    for (const job of jobs) for (const t of place(job, prices, 0).days) demand[t] += job.slots;
    const step = FIRST_STEP / (1 + round / STEP_HALVES_AFTER);
    for (let t = 0; t < prices.length; t++) {
      const excess = Math.min(1, demand[t] / Math.max(1, slots[t]) - 1);
      prices[t] = Math.max(1, prices[t] * Math.exp(step * excess));
    }
  }
  return prices;
}

/** What the last of the jobs saves per slot when each is made once and the best come first. */
function startPrice(jobs: Job[], supply: number): number {
  const best = jobs.map((job) => ({ slots: job.slots, perSlot: Math.max(...extraSaved(job, 0)) / job.slots }));
  best.sort((a, b) => b.perSlot - a.perSlot);
  let used = 0;
  for (const { slots, perSlot } of best) {
    used += slots;
    if (used > supply) return perSlot;
  }
  return best.at(-1)?.perSlot ?? 1;
}

/** What is lost when the job is not done today: the best schedule that includes today less the best without. */
export function costOfWaiting(job: Job, prices: Float64Array): number {
  return place(job, prices, 1, [0]).value - place(job, prices, 1).value;
}

/**
 * Adds days to those already `taken`, each time the one that saves the most above the price of its slots, until
 * none does. `value` is what all the days save, less the prices of the added ones.
 */
function place(job: Job, prices: Float64Array, from: number, taken: number[] = []): { days: number[]; value: number } {
  const days = [...taken];
  let chosen = 0;
  let value = 0;
  for (const t of taken) {
    value += extraSaved(job, 0)[t];
    chosen |= 1 << t;
  }
  const most = job.again ? SCHEDULE_DAYS : 1;
  while (days.length < most) {
    const extra = extraSaved(job, chosen);
    let best = -1;
    let gain = 0;
    for (let t = from; t < SCHEDULE_DAYS; t++) {
      if (extra[t] - job.slots * prices[t] > gain) {
        gain = extra[t] - job.slots * prices[t];
        best = t;
      }
    }
    if (best < 0) break;
    days.push(best);
    chosen |= 1 << best;
    value += gain;
  }
  return { days, value };
}

/** The results of `extraSaved`: every round of prices asks for mostly the same days again. */
const known = new WeakMap<Job, Map<number, Float64Array>>();

/** What one more day saves on top of the `chosen` ones, for each coming day. Bit `t` of `chosen` stands for day `t`. */
function extraSaved(job: Job, chosen: number): Float64Array {
  let results = known.get(job);
  if (!results) known.set(job, (results = new Map()));
  let extra = results.get(chosen);
  if (!extra) results.set(chosen, (extra = sumExtra(job, chosen)));
  return extra;
}

function sumExtra({ sameDays, again }: Job, chosen: number): Float64Array {
  const extra = new Float64Array(SCHEDULE_DAYS);
  for (const { open, criticality, first } of sameDays) {
    /** What day `t` saves when the job was last done on day `last`; -1 when never. */
    const saved = (last: number, t: number) => (last < 0 ? first[t] : again ? criticality * again[last][t] : 0);
    /** The chosen day before `t` on which these deployments are open, and the next one; -1 for none. */
    let before = -1;
    let after = nextChosen(open, chosen, 0);
    for (let t = 0; t < SCHEDULE_DAYS; t++) {
      if (!open[t]) continue;
      if (t === after) {
        before = t;
        after = nextChosen(open, chosen, t + 1);
        continue;
      }
      extra[t] += saved(before, t);
      if (after >= 0) extra[t] += saved(t, after) - saved(before, after);
    }
  }
  return extra;
}

function nextChosen(open: boolean[], chosen: number, from: number): number {
  for (let t = from; t < SCHEDULE_DAYS; t++) if (open[t] && chosen & (1 << t)) return t;
  return -1;
}
