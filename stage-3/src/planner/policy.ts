import { listCandidates } from './candidates.ts';
import { Plan } from './plan.ts';
import { costOfWaiting, expectedSlots, slotPrices } from './schedule.ts';
import type { PlannedUpgrade, PlannerInput } from './types.ts';

/**
 * Slots are scarce, so a slot goes to the upgrade that loses the most by waiting. Upgrades that
 * share a slot are one candidate. The candidates are placed on the coming days at prices that
 * balance demand and slots, and today's plan takes those that cost the most to leave for later.
 */
export function policyPlan(input: PlannerInput): PlannedUpgrade[] {
  const candidates = listCandidates(input);
  const prices = slotPrices(candidates, expectedSlots(input.day, input.slots, input.history));
  const ranked = candidates
    .filter(({ sameDays }) => sameDays.some(({ open }) => open[0]))
    .map((candidate) => ({ ...candidate, urgency: costOfWaiting(candidate, prices) }))
    .sort((a, b) => b.urgency - a.urgency || a.pkg - b.pkg || a.deployments[0] - b.deployments[0]);

  const plan = new Plan(input);
  for (const { pkg, release, deployments } of ranked) {
    for (const deployment of deployments) {
      const upgrade = new Map([[pkg, release]]);
      if (plan.isFree(deployment, pkg) && plan.allows(deployment, upgrade)) plan.add(deployment, upgrade);
    }
  }
  fillSlots(input, plan);
  return plan.upgrades;
}

/**
 * A plan may leave slots unused only when no set of upgrades that may join it would close an
 * exposure. Each added set can make another one possible, so the list is walked again after one.
 */
function fillSlots(input: PlannerInput, plan: Plan): void {
  let added = true;
  while (added) {
    added = false;
    for (const exposure of input.exposures) {
      if (plan.full) return;
      const { pkg } = input.advisories[exposure.advisory];
      const set = plan.setFor(exposure.deployment, pkg, plan.closing(exposure).reverse());
      if (!set) continue;
      plan.add(exposure.deployment, set);
      added = true;
    }
  }
}
