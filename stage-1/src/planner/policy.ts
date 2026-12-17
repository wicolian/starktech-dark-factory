import type { PlannedUpgrade, PlannerInput } from './types.ts';
import { exposureWeight, fixDays } from './weight.ts';

/** How many days ahead the benefit of an upgrade is counted. */
const HORIZON = 7;
/** Extra urgency for each day the deployment has to wait for its next window. */
const WAIT_URGENCY = 0.1;

interface Candidate {
  upgrade: PlannedUpgrade;
  /** Weight the upgrade removes over the horizon. */
  benefit: number;
}

/**
 * Slots are scarce, so each goes to the upgrade that removes the most weight in the coming days.
 * One upgrade closes every exposure its version lies outside of, so a package on a deployment is
 * judged as a whole, with the version that leaves the least weight behind.
 */
export function policyPlan(input: PlannerInput): PlannedUpgrade[] {
  const candidates = listCandidates(input);
  candidates.sort(
    (a, b) =>
      b.benefit - a.benefit ||
      a.upgrade.deployment - b.upgrade.deployment ||
      a.upgrade.pkg - b.upgrade.pkg,
  );
  return candidates.slice(0, input.slots).map((candidate) => candidate.upgrade);
}

/** The best upgrade for each package that has an exposure a newer version closes, also at a net loss (rule 4). */
function listCandidates(input: PlannerInput): Candidate[] {
  const advisoriesOf: number[][] = input.packages.map(() => []);
  input.advisories.forEach((advisory, index) => {
    if (advisory.pkg >= 0) advisoriesOf[advisory.pkg].push(index);
  });
  const count = input.advisories.length;
  const fixByOf = new Map<number, number>();
  for (const x of input.exposures) fixByOf.set(x.deployment * count + x.advisory, x.fixBy);

  const candidates: Candidate[] = [];
  input.deployments.forEach((deployment, d) => {
    if (!deployment.windows.includes(input.day % 7)) return;
    const urgency = 1 + WAIT_URGENCY * (daysToNextWindow(deployment.windows, input.day) - 1);
    for (const run of deployment.runs) {
      const held = advisoriesOf[run.pkg].map((index) => {
        const advisory = input.advisories[index];
        const fixBy = fixByOf.get(d * count + index) ?? input.day + fixDays(advisory.severity);
        return { covers: advisory.covers, cost: horizonCost(input, { deployment: d, advisory: index, openedDay: input.day, fixBy }) };
      });
      const now = costOf(held, run.release);
      let best: Candidate | null = null;
      for (let release = run.release + 1; release < input.packages[run.pkg].releases.length; release++) {
        if (!held.some((h) => h.covers[run.release] && !h.covers[release])) continue;
        const benefit = (now - costOf(held, release)) * urgency;
        // On a tie the newest version wins: fewer later advisories reach it.
        if (best && benefit < best.benefit) continue;
        best = { upgrade: { deployment: d, pkg: run.pkg, release }, benefit };
      }
      if (best) candidates.push(best);
    }
  });
  return candidates;
}

function costOf(held: { covers: boolean[]; cost: number }[], release: number): number {
  let total = 0;
  for (const h of held) if (h.covers[release]) total += h.cost;
  return total;
}

/** What the exposure costs over the horizon if it stays open. */
function horizonCost(input: PlannerInput, exposure: PlannerInput['exposures'][number]): number {
  let total = 0;
  for (let ahead = 0; ahead < HORIZON; ahead++) total += exposureWeight(input, exposure, input.day + ahead);
  return total;
}

function daysToNextWindow(windows: number[], day: number): number {
  for (let ahead = 1; ahead < 7; ahead++) if (windows.includes((day + ahead) % 7)) return ahead;
  return 7;
}
