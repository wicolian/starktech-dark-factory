import { baselinePlan } from './baseline.ts';
import type { PlannedUpgrade, PlannerInput } from './types.ts';

export type { PlannedUpgrade, PlannerInput } from './types.ts';

/** The day's patch plan. Pure and deterministic. */
export function plan(input: PlannerInput): PlannedUpgrade[] {
  return baselinePlan(input);
}
