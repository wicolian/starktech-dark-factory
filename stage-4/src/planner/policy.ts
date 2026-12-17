import { listCandidates, partOf } from './candidates.ts';
import { Plan } from './plan.ts';
import { feedRecord } from './record.ts';
import { listRunners, type Runner } from './runner.ts';
import { costOfWaiting, expectedSlots, slotPrices } from './schedule.ts';
import type { PlannedUpgrade, PlannerInput } from './types.ts';

/**
 * Slots are scarce, so they go to the upgrades that lose the most per slot by waiting. A candidate
 * is a set of upgrades that must move together, with all deployments that can take it in the same
 * slots. The candidates are placed on the coming days at prices that balance demand and slots, and
 * today's plan takes those that cost the most to leave for later.
 */
export function policyPlan(input: PlannerInput): PlannedUpgrade[] {
  const record = feedRecord(input);
  const runners = listRunners(input, record);
  const candidates = listCandidates(input, runners, record);
  const prices = slotPrices(candidates, expectedSlots(input.day, input.slots, input.history));
  const ranked = candidates
    .filter(({ sameDays }) => sameDays.some(({ open }) => open[0]))
    .map((candidate) => ({ ...candidate, urgency: costOfWaiting(candidate, prices) / candidate.slots }))
    .sort((a, b) => b.urgency - a.urgency);

  const plan = new Plan(input);
  for (const { releases, deployments } of ranked) {
    for (const deployment of deployments) {
      const part = new Map([...partOf(releases, runners[deployment])].filter(([pkg]) => plan.isFree(deployment, pkg)));
      if (part.size > 0 && plan.allows(deployment, part)) plan.add(deployment, part);
    }
  }
  joinSlots(input, runners, plan);
  fillSlots(input, plan);
  return plan.upgrades;
}

/** An upgrade in a slot the plan uses already is free, so each deployment takes it unless it loses by it. */
function joinSlots(input: PlannerInput, runners: Runner[], plan: Plan): void {
  const shared = new Map(
    plan.upgrades
      .filter(({ pkg }) => input.packages[pkg].sharesSlot)
      .map(({ pkg, release }) => [`${pkg}/${release}`, { pkg, release }]),
  );
  for (const { pkg, release } of shared.values()) {
    for (const { deployment, runs, saved } of runners) {
      if (!plan.isFree(deployment, pkg) || runs.get(pkg)! >= release || saved(pkg, release) < 0) continue;
      const upgrade = new Map([[pkg, release]]);
      if (plan.allows(deployment, upgrade)) plan.add(deployment, upgrade);
    }
  }
}

/**
 * A plan may leave slots unused only when no set of upgrades that may join it would close an
 * exposure. Each added set can make another one possible on its deployment, so the list is walked
 * again after one. On the others it cannot: a slot it brings into use is one slot less to bring.
 */
function fillSlots(input: PlannerInput, plan: Plan): void {
  let left = input.exposures;
  while (left.length > 0) {
    const changed = new Set<number>();
    const failed: typeof left = [];
    for (const exposure of left) {
      if (plan.full) return;
      const { deployment, advisory } = exposure;
      const set = plan.setFor(deployment, input.advisories[advisory].pkg, plan.closing(exposure).reverse());
      if (set) {
        plan.add(deployment, set);
        changed.add(deployment);
      } else failed.push(exposure);
    }
    left = failed.filter(({ deployment }) => changed.has(deployment));
  }
}
