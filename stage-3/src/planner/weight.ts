import { weightOf } from '../risk.ts';
import type { PlannerInput } from './types.ts';

/** An open exposure's weight on `day`, knowing only the exploits flagged so far. */
export function exposureWeight(
  input: PlannerInput,
  exposure: PlannerInput['exposures'][number],
  day: number,
): number {
  const { severity, exploitedDay } = input.advisories[exposure.advisory];
  const { criticality } = input.deployments[exposure.deployment];
  return weightOf(criticality, severity, exploitedDay !== null && exploitedDay <= day, day > exposure.fixBy);
}
