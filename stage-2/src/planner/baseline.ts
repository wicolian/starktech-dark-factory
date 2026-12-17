import { isOpen, slotKey } from './rules.ts';
import type { PlannedUpgrade, PlannerInput } from './types.ts';
import { exposureWeight } from './weight.ts';

/**
 * The starting policy: the heaviest exposure first, each closed by the oldest version that closes
 * it and still fits the slots. An exposure that no such version closes is passed over.
 */
export function baselinePlan(input: PlannerInput): PlannedUpgrade[] {
  const open = input.deployments.map((deployment) => isOpen(deployment, input.day));
  // Deployments and advisories are in id order, so a lower index is a lower id.
  const ranked = input.exposures
    .filter((exposure) => open[exposure.deployment])
    .map((exposure) => ({ exposure, weight: exposureWeight(input, exposure, input.day) }))
    .sort(
      (a, b) =>
        b.weight - a.weight ||
        a.exposure.deployment - b.exposure.deployment ||
        a.exposure.advisory - b.exposure.advisory,
    );
  const upgrades: PlannedUpgrade[] = [];
  const planned = new Set<string>();
  const slots = new Set<string>();
  for (const { exposure } of ranked) {
    const { pkg, covers } = input.advisories[exposure.advisory];
    const run = input.deployments[exposure.deployment].runs.find((r) => r.pkg === pkg);
    if (!run || planned.has(`${exposure.deployment}/${pkg}`)) continue;
    const { releases } = input.packages[pkg];
    for (let release = run.release + 1; release < releases.length; release++) {
      if (covers[release] || releases[release].yanked) continue;
      const upgrade = { deployment: exposure.deployment, pkg, release };
      const key = slotKey(input, upgrade);
      if (!slots.has(key) && slots.size >= input.slots) continue;
      slots.add(key);
      planned.add(`${exposure.deployment}/${pkg}`);
      upgrades.push(upgrade);
      break;
    }
  }
  return upgrades;
}
