import { Plan } from './plan.ts';
import { slotKey } from './rules.ts';
import type { Moves } from './sets.ts';
import type { PlannedUpgrade, PlannerInput } from './types.ts';
import { exposureWeight } from './weight.ts';

type Exposure = PlannerInput['exposures'][number];

/**
 * The starting policy: the heaviest exposure first, each closed by the oldest version that rule 3
 * allows to be added. The list is walked until a walk adds nothing. Then the first exposure that a
 * set of upgrades closes gets such a set with the fewest upgrades, and the walks begin again.
 */
export function baselinePlan(input: PlannerInput): PlannedUpgrade[] {
  const plan = new Plan(input);
  const pkgOf = ({ advisory }: Exposure) => input.advisories[advisory].pkg;
  // Deployments and advisories are in id order, so a lower index is a lower id.
  const ranked = input.exposures
    .filter((exposure) => plan.isFree(exposure.deployment, pkgOf(exposure)))
    .map((exposure) => ({ exposure, weight: exposureWeight(input, exposure, input.day) }))
    .sort(
      (a, b) =>
        b.weight - a.weight ||
        a.exposure.deployment - b.exposure.deployment ||
        a.exposure.advisory - b.exposure.advisory,
    )
    .map(({ exposure }) => exposure);

  const single = (exposure: Exposure): Moves | null => {
    const upgrades = plan.closing(exposure).map((release) => new Map([[pkgOf(exposure), release]]));
    return upgrades.find((upgrade) => plan.allows(exposure.deployment, upgrade)) ?? null;
  };
  const fewest = (exposure: Exposure): Moves | null =>
    plan.setFor(exposure.deployment, pkgOf(exposure), plan.closing(exposure));

  // Slots only run out. So what found nothing for an exposure finds nothing again until its
  // deployment is upgraded, or a slot comes into use that the deployment could share.
  const changes = input.deployments.map(() => 0);
  const runners = input.packages.map((): number[] => []);
  input.deployments.forEach(({ runs }, deployment) => runs.forEach(({ pkg }) => runners[pkg].push(deployment)));
  const shared = new Set<string>();
  const add = (deployment: number, upgrades: Moves): void => {
    plan.add(deployment, upgrades);
    changes[deployment]++;
    for (const [pkg, release] of upgrades) {
      const slot = slotKey(input, { deployment, pkg, release });
      if (!input.packages[pkg].sharesSlot || shared.has(slot)) continue;
      shared.add(slot);
      for (const runner of runners[pkg]) changes[runner]++;
    }
  };

  /** Walks the list once, or until `most` exposures got their upgrades. True when one did. */
  const walk = (find: typeof single, failedAt: Map<Exposure, number>, most: number): boolean => {
    let added = 0;
    for (const exposure of ranked) {
      const { deployment } = exposure;
      if (failedAt.get(exposure) === changes[deployment]) continue;
      const upgrades = find(exposure);
      if (!upgrades) {
        failedAt.set(exposure, changes[deployment]);
        continue;
      }
      add(deployment, upgrades);
      if (++added === most) break;
    }
    return added > 0;
  };
  const withoutSingle = new Map<Exposure, number>();
  const withoutSet = new Map<Exposure, number>();
  while (walk(single, withoutSingle, Infinity) || walk(fewest, withoutSet, 1));
  return plan.upgrades;
}
