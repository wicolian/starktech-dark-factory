import { baselinePlan } from './baseline.ts';
import { policyPlan } from './policy.ts';
import type { PlannedUpgrade, PlannerInput } from './types.ts';

export type { PlannedUpgrade, PlannerInput } from './types.ts';

const choose = process.env.PLANNER === 'baseline' ? baselinePlan : policyPlan;

/** The day's patch plan. Pure and deterministic. `PLANNER=baseline` selects the starting policy. */
export function plan(input: PlannerInput): PlannedUpgrade[] {
  return choose(input);
}
