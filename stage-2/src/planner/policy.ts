import { costForecast, daysFrom, pendingFix } from './forecast.ts';
import { feedRecord } from './record.ts';
import { costOfWaiting, expectedSlots, SCHEDULE_DAYS, slotPrices, type Job } from './schedule.ts';
import type { PlannedUpgrade, PlannerInput } from './types.ts';
import { fixDays } from './weight.ts';

interface Candidate extends Job {
  upgrade: PlannedUpgrade;
}

/** An advisory on the package, as it concerns one deployment. */
interface Threat {
  covers: boolean[];
  /** Expected cost from each day ahead to the horizon, per unit of criticality. */
  cost: Float64Array;
  /** Chance per day ahead that its named fix is not released yet, or null when none is awaited. */
  unfixed: number[] | null;
}

/**
 * Slots are scarce, so a slot goes to the upgrade that loses the most by waiting. Each package on
 * a deployment is one job: a single upgrade closes every exposure its version lies outside of.
 * The jobs are placed on the coming window days at prices that balance demand and slots, and
 * today's plan takes those whose best later day costs the most.
 */
export function policyPlan(input: PlannerInput): PlannedUpgrade[] {
  const candidates = listCandidates(input);
  const prices = slotPrices(candidates, expectedSlots(input.day, input.slots, input.history));
  return candidates
    .filter((candidate) => candidate.days[0] === 0)
    .map(({ upgrade, ...job }) => ({ upgrade, urgency: costOfWaiting(job, prices) }))
    .sort(
      (a, b) =>
        b.urgency - a.urgency || a.upgrade.deployment - b.upgrade.deployment || a.upgrade.pkg - b.upgrade.pkg,
    )
    .slice(0, input.slots)
    .map(({ upgrade }) => upgrade);
}

/**
 * One candidate for each package with an exposure that a newer release closes, on every deployment.
 * Upgrades at a net loss stay in: a plan may be short only when nothing would close an exposure.
 */
function listCandidates(input: PlannerInput): Candidate[] {
  const advisoriesOf: number[][] = input.packages.map(() => []);
  input.advisories.forEach((advisory, index) => {
    if (advisory.pkg >= 0) advisoriesOf[advisory.pkg].push(index);
  });
  const record = feedRecord(input);
  const unfixed = input.advisories.map((_, index) => pendingFix(input, index, record));
  const cost = costForecast(input, record);
  const total = input.advisories.length;
  const fixByOf = new Map<number, number>();
  for (const x of input.exposures) fixByOf.set(x.deployment * total + x.advisory, x.fixBy);

  const candidates: Candidate[] = [];
  input.deployments.forEach((deployment, d) => {
    const days: number[] = [];
    for (let t = 0; t < SCHEDULE_DAYS; t++) if (deployment.windows.includes((input.day + t) % 7)) days.push(t);
    for (const run of deployment.runs) {
      const indexes = advisoriesOf[run.pkg];
      if (!indexes.some((index) => input.advisories[index].covers[run.release])) continue;
      const threats = indexes.map((index): Threat => {
        const { covers, severity } = input.advisories[index];
        const fixBy = fixByOf.get(d * total + index) ?? input.day + fixDays(severity);
        return { covers, cost: cost(index, fixBy), unfixed: unfixed[index] };
      });
      const release = bestRelease(threats, run.release, input.packages[run.pkg].releases.length);
      if (release === null) continue;
      const benefit = new Float64Array(SCHEDULE_DAYS);
      for (const t of days) {
        benefit[t] = deployment.criticality * benefitOn(t, threats, run.release, release, record.arrivals[run.pkg]);
      }
      candidates.push({ upgrade: { deployment: d, pkg: run.pkg, release }, days, benefit });
    }
  });
  return candidates;
}

/** The newer release that leaves the least cost among those that close an exposure; the newest on a tie. */
function bestRelease(threats: Threat[], current: number, releases: number): number | null {
  let best: number | null = null;
  let least = Infinity;
  for (let release = current + 1; release < releases; release++) {
    let left = 0;
    let closes = false;
    for (const { covers, cost } of threats) {
      if (covers[release]) left += cost[0];
      else if (covers[current]) closes = true;
    }
    if (closes && left <= least) {
      least = left;
      best = release;
    }
  }
  return best;
}

/**
 * What an upgrade made `t` days ahead saves from then on. Waiting loses the days before, but the
 * upgrade then also clears the advisories that arrive in the meantime, and a fix that is named
 * but not released yet may be out.
 */
function benefitOn(t: number, threats: Threat[], current: number, release: number, arrivals: number): number {
  let saved = arrivals * t * daysFrom[t];
  for (const { covers, cost, unfixed } of threats) {
    if (covers[current]) saved += cost[t];
    if (covers[release]) saved -= cost[t] * (unfixed ? unfixed[t] : 1);
  }
  return saved;
}
