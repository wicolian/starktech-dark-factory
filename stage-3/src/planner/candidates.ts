import { fixDays } from '../risk.ts';
import { costForecast, daysFrom, pendingFix } from './forecast.ts';
import { feedRecord } from './record.ts';
import { isOpen } from './rules.ts';
import { SCHEDULE_DAYS, type Job, type SameDays } from './schedule.ts';
import type { PlannerInput } from './types.ts';

/** One release of a package, and the deployments to upgrade to it, lowest first. */
export interface Candidate extends Job {
  pkg: number;
  release: number;
  deployments: number[];
}

/** An advisory on the package, as it concerns one deployment. */
interface Threat {
  covers: boolean[];
  /** Expected cost from each day ahead to the horizon, per unit of criticality. */
  cost: Float64Array;
  /** Chance per day ahead that its named fix is not released yet, or null when none is awaited. */
  unfixed: number[] | null;
}

/** A deployment that runs the package. */
interface Runner {
  deployment: number;
  criticality: number;
  release: number;
  open: boolean[];
  threats: Threat[];
}

/**
 * The upgrades that close an exposure. Where upgrades of a package share a slot, they are one
 * candidate. A deployment joins only when that closes an exposure on it: moving the others along
 * would be free, but a plan should show a reason for each upgrade.
 */
export function listCandidates(input: PlannerInput): Candidate[] {
  const advisoriesOf: number[][] = input.packages.map(() => []);
  input.advisories.forEach(({ pkg }, index) => {
    if (pkg >= 0) advisoriesOf[pkg].push(index);
  });
  const record = feedRecord(input);
  const unfixed = input.advisories.map((_, index) => pendingFix(input, index, record));
  const cost = costForecast(input, record);
  const threat = (index: number, fixBy?: number): Threat => {
    const { covers, severity } = input.advisories[index];
    return { covers, cost: cost(index, fixBy ?? input.day + fixDays(severity)), unfixed: unfixed[index] };
  };
  const total = input.advisories.length;
  const fixByOf = new Map(input.exposures.map((x) => [x.deployment * total + x.advisory, x.fixBy]));

  const runnersOf: Runner[][] = input.packages.map(() => []);
  input.deployments.forEach((deployment, d) => {
    const open = Array.from({ length: SCHEDULE_DAYS }, (_, ahead) => isOpen(deployment, input.day + ahead));
    for (const { pkg, release } of deployment.runs) {
      const threats = advisoriesOf[pkg].map((index) => threat(index, fixByOf.get(d * total + index)));
      runnersOf[pkg].push({ deployment: d, criticality: deployment.criticality, release, open, threats });
    }
  });

  const candidates: Candidate[] = [];
  input.packages.forEach(({ sharesSlot, releases }, pkg) => {
    const allowed = releases.flatMap(({ yanked }, release) => (yanked ? [] : [release]));
    const groups = sharesSlot ? [runnersOf[pkg]] : runnersOf[pkg].map((runner) => [runner]);
    for (const runners of groups) {
      const release = bestRelease(runners, allowed);
      if (release === null) continue;
      const joining = runners.filter(
        (runner) => runner.release < release && closes(runner, release) && saved(runner, release) >= 0,
      );
      if (joining.length === 0) continue;
      const threats = advisoriesOf[pkg].map((index) => threat(index));
      candidates.push({
        pkg,
        release,
        deployments: joining.map(({ deployment }) => deployment),
        sameDays: bySameDays(joining, release, record.arrivals[pkg]),
        again: sharesSlot ? savedAgain(threats, release, record.arrivals[pkg]) : null,
      });
    }
  });
  return candidates;
}

/** The release that saves the most over all runners, each free to stay behind; the newest on a tie. */
function bestRelease(runners: Runner[], allowed: number[]): number | null {
  let best: number | null = null;
  let most = 0;
  for (const release of allowed) {
    if (!runners.some((runner) => runner.release < release && closes(runner, release))) continue;
    let sum = 0;
    for (const runner of runners) if (runner.release < release) sum += Math.max(0, saved(runner, release));
    if (sum >= most) {
      most = sum;
      best = release;
    }
  }
  return best;
}

function closes({ threats, release: current }: Runner, release: number): boolean {
  return threats.some(({ covers }) => covers[current] && !covers[release]);
}

/** What the upgrade saves when made today. */
function saved({ threats, criticality, release: current }: Runner, release: number): number {
  let sum = 0;
  for (const { covers, cost } of threats) sum += cost[0] * (Number(covers[current]) - Number(covers[release]));
  return sum * criticality;
}

/**
 * The runners by the days they are open. Waiting loses the days before, but the upgrade then also
 * clears the advisories that arrive in the meantime, and a fix that is named but not released yet
 * may be out.
 */
function bySameDays(runners: Runner[], release: number, arrivals: number): SameDays[] {
  const groups = new Map<string, SameDays>();
  for (const { open, criticality, threats, release: current } of runners) {
    const key = open.map(Number).join('');
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { open, criticality: 0, first: new Float64Array(SCHEDULE_DAYS) }));
    group.criticality += criticality;
    for (let t = 0; t < SCHEDULE_DAYS; t++) {
      if (!open[t]) continue;
      let sum = arrivals * t * daysFrom[t];
      for (const { covers, cost, unfixed } of threats) {
        if (covers[current]) sum += cost[t];
        if (covers[release]) sum -= cost[t] * (unfixed ? unfixed[t] : 1);
      }
      group.first[t] += criticality * sum;
    }
  }
  return [...groups.values()];
}

/** See `Job.again`: the advisories that arrived and the awaited fixes that came out since the last time. */
function savedAgain(threats: Threat[], release: number, arrivals: number): Float64Array[] {
  const table: Float64Array[] = [];
  for (let last = 0; last < SCHEDULE_DAYS; last++) {
    const row = new Float64Array(SCHEDULE_DAYS);
    for (let t = last + 1; t < SCHEDULE_DAYS; t++) {
      row[t] = arrivals * (t - last) * daysFrom[t];
      for (const { covers, cost, unfixed } of threats) {
        if (unfixed && covers[release]) row[t] += cost[t] * (unfixed[last] - unfixed[t]);
      }
    }
    table.push(row);
  }
  return table;
}
