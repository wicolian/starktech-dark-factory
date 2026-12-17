import type { PlannedUpgrade, PlannerInput } from './types.ts';
import { exposureWeight } from './weight.ts';

/** The starting policy: the heaviest exposure first, each closed by the oldest version that closes it. */
export function baselinePlan(input: PlannerInput): PlannedUpgrade[] {
  const candidates: { weight: number; deploymentId: string; advisoryId: string; upgrade: PlannedUpgrade }[] = [];
  for (const exposure of input.exposures) {
    const deployment = input.deployments[exposure.deployment];
    if (!deployment.windows.includes(input.day % 7)) continue;
    const advisory = input.advisories[exposure.advisory];
    const run = deployment.runs.find((r) => r.pkg === advisory.pkg);
    if (!run) continue;
    const release = advisory.covers.indexOf(false, run.release + 1);
    if (release < 0) continue;
    candidates.push({
      weight: exposureWeight(input, exposure, input.day),
      deploymentId: deployment.id,
      advisoryId: advisory.id,
      upgrade: { deployment: exposure.deployment, pkg: advisory.pkg, release },
    });
  }
  candidates.sort(
    (a, b) =>
      b.weight - a.weight ||
      compareText(a.deploymentId, b.deploymentId) ||
      compareText(a.advisoryId, b.advisoryId),
  );
  const upgrades: PlannedUpgrade[] = [];
  const planned = new Set<string>();
  for (const { upgrade } of candidates) {
    if (upgrades.length >= input.slots) break;
    const key = `${upgrade.deployment}/${upgrade.pkg}`;
    if (planned.has(key)) continue;
    planned.add(key);
    upgrades.push(upgrade);
  }
  return upgrades;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
