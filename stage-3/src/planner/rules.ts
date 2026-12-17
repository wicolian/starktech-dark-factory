import type { PlannedUpgrade, PlannerInput } from './types.ts';

/** Whether a plan for `day` may upgrade the deployment: its window is open and it is not frozen. */
export function isOpen(deployment: PlannerInput['deployments'][number], day: number): boolean {
  return (
    deployment.windows.includes(day % 7) && !deployment.freezes.some(({ from, until }) => from <= day && day <= until)
  );
}

/** Upgrades with the same slot key take one slot together. */
export function slotKey(input: PlannerInput, { deployment, pkg, release }: PlannedUpgrade): string {
  return input.packages[pkg].sharesSlot ? `${pkg}/${release}` : `${pkg}/${release}/${deployment}`;
}
