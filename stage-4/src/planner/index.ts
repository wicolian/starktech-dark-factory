import { baselinePlan } from './baseline.ts';
import { policyPlan } from './policy.ts';
import type { PlannedUpgrade, PlannerInput } from './types.ts';

export type { PlannedUpgrade, PlannerInput } from './types.ts';

const choose = process.env.PLANNER === 'baseline' ? baselinePlan : policyPlan;

/**
 * How a plan is made:
 * 1. `record.ts` learns from the feed how often advisories, exploits and fixes come.
 * 2. `forecast.ts` turns that into the expected cost of an open advisory on each coming day.
 * 3. `carried-out.ts` finds what became of earlier plans: which upgrades may be done although no scan shows
 *    them, and which teams have stopped carrying out upgrades (`stops.ts`).
 * 4. `runner.ts` gives what each upgrade saves on each deployment. `candidates.ts` finds the sets that
 *    must move together, and what each saves on each coming day. `groups.ts` keeps that search small.
 * 5. `schedule.ts` sets a price on each coming day's slots, and finds what an upgrade loses by waiting.
 * 6. `policy.ts` takes the upgrades that lose the most, then fills the slots that rule 4 does not let it leave.
 *
 * `plan.ts` holds the plan as it grows, for both policies. What must move together:
 * - `requirements.ts` says which releases go together.
 * - `sets.ts` finds sets of upgrades that keep every requirement, with the search for the fewest
 *   upgrades in `fewest.ts` and, when that takes too long, for any set in `any-set.ts`.
 *   `installed.ts` has what both work with.
 * - `limits.ts` has the bounds on all this work.
 */

/** The day's patch plan. Pure and deterministic. `PLANNER=baseline` selects the starting policy. */
export function plan(input: PlannerInput): PlannedUpgrade[] {
  return choose(input);
}
