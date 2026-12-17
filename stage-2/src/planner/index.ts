import { baselinePlan } from './baseline.ts';
import type { PlannedUpgrade, PlannerInput } from './types.ts';

export type { PlannedUpgrade, PlannerInput } from './types.ts';

/** The day's patch plan. Pure and deterministic. The starting policy, until the stage 2 policy lands. */
export function plan(input: PlannerInput): PlannedUpgrade[] {
  return baselinePlan(input);
}
