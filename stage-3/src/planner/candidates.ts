import { daysFrom } from './forecast.ts';
import { groupPackages, type Groups } from './groups.ts';
import type { FeedRecord } from './record.ts';
import type { Runner } from './runner.ts';
import { SCHEDULE_DAYS, type Job, type SameDays } from './schedule.ts';
import { allowed, type Moves } from './sets.ts';
import type { PlannerInput } from './types.ts';

/** Upgrades that belong together, by package, and the deployments that take their part of them, lowest first. */
export interface Candidate extends Job {
  releases: Moves;
  deployments: number[];
}

/** Releases tried for an exposed package: those that save the most. They bound the work of a plan. */
const TARGETS = 6;

/**
 * For each package exposed on a deployment, the set of upgrades that saves the most and leaves
 * every requirement holding. Where upgrades share slots, equal sets are one candidate, which every
 * other deployment joins that loses nothing by it.
 */
export function listCandidates(input: PlannerInput, runners: Runner[], record: FeedRecord): Candidate[] {
  const found = new Map<string, { releases: Moves; shared: boolean; joining: Set<Runner> }>();
  const groups = groupPackages(input);
  const exposed = exposedPackages(input, runners).map(([runner, pkg]): Exposed => (
    { runner, pkg, targets: targetsFor(input, runner, pkg, groups.isTied(pkg) ? TARGETS : 1) }
  ));
  // The search has a bound, so those with the most to save come first.
  const worth = ({ runner, pkg, targets }: Exposed) => (targets.length > 0 ? runner.saved(pkg, targets[0]) : 0);
  const searched = exposed.filter(({ pkg }) => groups.isTied(pkg)).sort((a, b) => worth(b) - worth(a));
  const best = new Map(searched.map((asked) => [asked, bestSet(input, asked, groups)]));
  for (const asked of exposed) {
    const { runner, pkg, targets } = asked;
    const releases = groups.isTied(pkg) ? best.get(asked) : targets.length > 0 ? new Map([[pkg, targets[0]]]) : null;
    if (!releases) continue;
    const shared = input.packages[pkg].sharesSlot;
    const key = [...releases].map(([pkg, release]) => `${pkg}/${release}`).join(' ') + (shared ? '' : ` ${runner.deployment}`);
    const same = found.get(key);
    if (same) same.joining.add(runner);
    else found.set(key, { releases, shared, joining: new Set([runner]) });
  }
  const running: Runner[][] = input.packages.map(() => []);
  for (const runner of runners) for (const pkg of runner.runs.keys()) running[pkg].push(runner);
  const runningAny = (packages: number[]): Runner[] => (
    packages.length === 1 ? running[packages[0]]
      : [...new Set(packages.flatMap((pkg) => running[pkg]))].sort((a, b) => a.deployment - b.deployment)
  );
  return Array.from(found.values(), ({ releases, shared, joining }) => {
    const joined = shared
      ? runningAny([...releases.keys()]).filter((runner) => joining.has(runner) || joins(input, runner, releases))
      : [...joining];
    return {
      releases,
      deployments: joined.map(({ deployment }) => deployment),
      slots: releases.size,
      sameDays: bySameDays(joined, releases, record),
      again: shared ? savedAgain(joined, releases, record) : null,
    };
  });
}

/** The part of a set that a deployment can take: the packages it runs in an older release. */
export function partOf(releases: Moves, { runs }: Runner): Moves {
  return new Map([...releases].filter(([pkg, release]) => (runs.get(pkg) ?? Infinity) < release));
}

/** Each deployment with each of its packages that has an open exposure, once. */
function exposedPackages(input: PlannerInput, runners: Runner[]): [Runner, number][] {
  const pairs = new Map<number, [Runner, number]>();
  for (const { deployment, advisory } of input.exposures) {
    const { pkg } = input.advisories[advisory];
    pairs.set(deployment * input.packages.length + pkg, [runners[deployment], pkg]);
  }
  return [...pairs.values()];
}

/** An exposed package of a deployment with the releases to try for it. */
interface Exposed {
  runner: Runner;
  pkg: number;
  targets: number[];
}

/** Up to `count` releases that save the most, best first; of equal ones the newest first. */
function targetsFor(input: PlannerInput, { runs, saved }: Runner, pkg: number, count: number): number[] {
  const { releases } = input.packages[pkg];
  const targets: number[] = [];
  for (let release = releases.length - 1; release > runs.get(pkg)!; release--) {
    const value = saved(pkg, release);
    if (releases[release].yanked || value <= 0) continue;
    let at = targets.length;
    while (at > 0 && saved(pkg, targets[at - 1]) < value) at--;
    if (at < count) targets.splice(at, 0, release);
    if (targets.length > count) targets.pop();
  }
  return targets;
}

/**
 * The set with an upgrade of the package that saves the most. Sets of plain upgrades are compared
 * by what they save per slot; shared slots are likely to serve other deployments too, so there the
 * whole counts. In order of package.
 */
function bestSet(input: PlannerInput, { runner, pkg, targets }: Exposed, groups: Groups): Moves | null {
  const { sharesSlot } = input.packages[pkg];
  let best: Moves | null = null;
  let most = 0;
  for (const target of targets) {
    for (const set of groups.setsWith(runner.runs, pkg, target)) {
      const value = savedBy(set, runner) / (sharesSlot ? 1 : set.size);
      if (value > most) {
        most = value;
        best = set;
      }
    }
  }
  return best && new Map([...best].sort(([a], [b]) => a - b));
}

function savedBy(set: Moves, runner: Runner): number {
  let sum = 0;
  for (const [pkg, release] of set) sum += runner.saved(pkg, release);
  return sum;
}

/** Whether the deployment may take its part of the set, and loses nothing by it. */
function joins(input: PlannerInput, runner: Runner, releases: Moves): boolean {
  let saved = 0;
  let upgrades = 0;
  for (const [pkg, release] of releases) {
    if ((runner.runs.get(pkg) ?? Infinity) >= release) continue;
    saved += runner.saved(pkg, release);
    upgrades++;
  }
  return upgrades > 0 && saved >= 0 && allowed(input, runner.deployment, partOf(releases, runner));
}

/**
 * The runners by the days they are open. Waiting loses the days before, but the upgrades then also
 * clear the advisories that arrive in the meantime, and a fix that is named but not released yet
 * may be out.
 */
function bySameDays(runners: Runner[], releases: Moves, record: FeedRecord): SameDays[] {
  const groups = new Map<string, SameDays>();
  for (const runner of runners) {
    const { open, criticality, runs } = runner;
    const key = open.map(Number).join('');
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { open, criticality: 0, first: new Float64Array(SCHEDULE_DAYS) }));
    group.criticality += criticality;
    for (const [pkg, release] of partOf(releases, runner)) {
      const current = runs.get(pkg)!;
      const threats = runner.threats(pkg);
      const later = runner.later(pkg, release) / daysFrom[0];
      // An advisory that covers both releases counts only when its fix is awaited.
      const changed = threats.filter(({ covers, unfixed }) => covers[current] !== covers[release] || (covers[release] && unfixed));
      for (let t = 0; t < SCHEDULE_DAYS; t++) {
        if (!open[t]) continue;
        let sum = record.arrivals[pkg] * t * daysFrom[t];
        for (const { covers, cost, unfixed } of changed) {
          if (covers[current]) sum += cost[t];
          if (covers[release]) sum -= cost[t] * (unfixed ? unfixed[t] : 1);
        }
        group.first[t] += criticality * sum + later * daysFrom[t];
      }
    }
  }
  return [...groups.values()];
}

/**
 * See `Job.again`: the advisories that arrived and the named fixes that came out since the last
 * time. The first runner stands for all: they differ only in when an exposure is overdue.
 */
function savedAgain([{ threats }]: Runner[], releases: Moves, record: FeedRecord): Float64Array[] {
  const table = Array.from({ length: SCHEDULE_DAYS }, () => new Float64Array(SCHEDULE_DAYS));
  for (const [pkg, release] of releases) {
    const awaited = threats(pkg).filter(({ covers, unfixed }) => unfixed && covers[release]);
    for (let last = 0; last < SCHEDULE_DAYS; last++) {
      for (let t = last + 1; t < SCHEDULE_DAYS; t++) {
        table[last][t] += record.arrivals[pkg] * (t - last) * daysFrom[t];
        for (const { cost, unfixed } of awaited) table[last][t] += cost[t] * (unfixed![last] - unfixed![t]);
      }
    }
  }
  return table;
}
