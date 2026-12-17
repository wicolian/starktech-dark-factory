import type { PlannerInput } from './types.ts';

export const EXPLOITED_FACTOR = 10;
export const OVERDUE_FACTOR = 5;

/** An open exposure's weight on `day`, knowing only the exploits flagged so far. */
export function exposureWeight(
  input: PlannerInput,
  exposure: PlannerInput['exposures'][number],
  day: number,
): number {
  const advisory = input.advisories[exposure.advisory];
  const exploited = advisory.exploitedDay !== null && advisory.exploitedDay <= day;
  return (
    input.deployments[exposure.deployment].criticality *
    advisory.severity *
    (exploited ? EXPLOITED_FACTOR : 1) *
    (day > exposure.fixBy ? OVERDUE_FACTOR : 1)
  );
}

/** Days from opening to fix-by (section 9). */
export function fixDays(severity: number): number {
  if (severity >= 90) return 7;
  if (severity >= 70) return 30;
  return severity >= 40 ? 90 : 180;
}
