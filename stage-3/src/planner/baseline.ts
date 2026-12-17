import { Plan } from './plan.ts';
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
  const walk = (most: number): boolean => {
    let added = false;
    for (const exposure of ranked) {
      const { pkg } = input.advisories[exposure.advisory];
      const set = plan.setFor(exposure.deployment, pkg, plan.closing(exposure), most);
      if (!set) continue;
      plan.add(exposure.deployment, set);
      added = true;
      if (most > 1) break;
    }
    return added;
  };
  while (walk(1) || walk(Infinity));
  return plan.upgrades;
}
