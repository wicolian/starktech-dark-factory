import { listCandidates } from './candidates.ts';
import { isOpen, slotKey } from './rules.ts';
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

  const open = input.deployments.map((deployment) => isOpen(deployment, input.day));
  const upgrades: PlannedUpgrade[] = [];
  for (const { pkg, release, deployments } of ranked.slice(0, input.slots)) {
    for (const deployment of deployments) if (open[deployment]) upgrades.push({ deployment, pkg, release });
  }
  return fillSlots(input, upgrades, open);
}

/**
 * A plan may leave slots unused only when nothing allowed would close an exposure. The candidates
 * skip some upgrades that do: those that lose more than they save, or need another release.
 */
function fillSlots(input: PlannerInput, upgrades: PlannedUpgrade[], open: boolean[]): PlannedUpgrade[] {
  const slots = new Set(upgrades.map((upgrade) => slotKey(input, upgrade)));
  const planned = new Set(upgrades.map(({ deployment, pkg }) => `${deployment}/${pkg}`));
  for (const { deployment, advisory } of input.exposures) {
    if (slots.size >= input.slots) break;
    const { pkg, covers } = input.advisories[advisory];
    const run = input.deployments[deployment].runs.find((r) => r.pkg === pkg);
    if (!run || !open[deployment] || planned.has(`${deployment}/${pkg}`)) continue;
    const release = input.packages[pkg].releases.findLastIndex(({ yanked }, r) => !yanked && !covers[r]);
    if (release <= run.release) continue;
    const upgrade = { deployment, pkg, release };
    upgrades.push(upgrade);
    slots.add(slotKey(input, upgrade));
    planned.add(`${deployment}/${pkg}`);
  }
  return upgrades;
}
