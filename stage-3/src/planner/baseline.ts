import { Plan } from './plan.ts';
import type { Moves } from './sets.ts';
import type { PlannedUpgrade, PlannerInput } from './types.ts';
import { exposureWeight } from './weight.ts';

/**
 * The starting policy: the heaviest exposure first, each closed by the oldest version that rule 3
 * allows to be added. The list is walked until a walk adds nothing. Then the first exposure that a
 * set of upgrades closes gets such a set with the fewest upgrades, and the walks begin again.
 */
export function baselinePlan(input: PlannerInput): PlannedUpgrade[] {
  const plan = new Plan(input);
  // Deployments and advisories are in id order, so a lower index is a lower id.
  const ranked = input.exposures
    .map((exposure) => ({ exposure, weight: exposureWeight(input, exposure, input.day) }))
    .sort(
      (a, b) =>
        b.weight - a.weight ||
        a.exposure.deployment - b.exposure.deployment ||
        a.exposure.advisory - b.exposure.advisory,
    )
    .map(({ exposure }) => exposure);
  const single = (exposure: PlannerInput['exposures'][number]): Moves | null => {
    const { pkg } = input.advisories[exposure.advisory];
    const upgrades = plan.closing(exposure).map((release) => new Map([[pkg, release]]));
    return upgrades.find((upgrade) => plan.allows(exposure.deployment, upgrade)) ?? null;
  };
  const fewest = (exposure: PlannerInput['exposures'][number]): Moves | null =>
    plan.setFor(exposure.deployment, input.advisories[exposure.advisory].pkg, plan.closing(exposure));
  const walk = (find: typeof single, most: number): boolean => {
    let added = 0;
    for (const exposure of ranked) {
      const upgrades = find(exposure);
      if (!upgrades) continue;
      plan.add(exposure.deployment, upgrades);
      if (++added === most) break;
    }
    return added > 0;
  };
  while (walk(single, Infinity) || walk(fewest, 1));
  return plan.upgrades;
}
