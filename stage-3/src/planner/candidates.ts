import { daysFrom } from './forecast.ts';
import type { FeedRecord } from './record.ts';
import { firstBroken, newerReleases, type Releases } from './requirements.ts';
import type { Runner } from './runner.ts';
import { SCHEDULE_DAYS, type Job, type SameDays } from './schedule.ts';
import type { PlannerInput } from './types.ts';

/** Upgrades that belong together, by package, and the deployments that take their part of them, lowest first. */
export interface Candidate extends Job {
  releases: Releases;
  deployments: number[];
}

/** Releases tried for an exposed package: those that save the most. 3 and 12 scored the same. */
const TARGETS = 6;
/** Upgrades in a set: more than 4 gained about half a point, more than 5 nothing. */
const LARGEST_SET = 5;
/** Sets looked at for one release. They bound the work of a plan; twice as many did not score better. */
const SETS_TRIED = 150;

/**
 * For each package exposed on a deployment, the set of upgrades that saves the most and leaves
 * every requirement holding. Where upgrades share slots, equal sets are one candidate, which every
 * other deployment joins that loses nothing by it.
 */
export function listCandidates(input: PlannerInput, runners: Runner[], record: FeedRecord): Candidate[] {
  const found = new Map<string, { releases: Releases; shared: boolean; joining: Set<Runner> }>();
  for (const [runner, pkg] of exposedPackages(input, runners)) {
    const releases = bestSet(input, runner, pkg);
    if (!releases) continue;
    const shared = input.packages[pkg].sharesSlot;
    const key = [...releases].map(([pkg, release]) => `${pkg}/${release}`).join(' ') + (shared ? '' : ` ${runner.deployment}`);
    const same = found.get(key);
    if (same) same.joining.add(runner);
    else found.set(key, { releases, shared, joining: new Set([runner]) });
  }
  return Array.from(found.values(), ({ releases, shared, joining }) => {
    const joined = shared ? runners.filter((runner) => joining.has(runner) || joins(input, runner, releases)) : [...joining];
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
export function partOf(releases: Releases, { runs }: Runner): Releases {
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

/**
 * The set with an upgrade of the package that saves the most. Sets of plain upgrades are compared
 * by what they save per slot; shared slots are likely to serve other deployments too, so there the
 * whole counts. In order of package.
 */
function bestSet(input: PlannerInput, runner: Runner, pkg: number): Releases | null {
  const targets = newerReleases(input, runner.runs, pkg)
    .filter((release) => runner.saved(pkg, release) > 0)
    .sort((a, b) => runner.saved(pkg, b) - runner.saved(pkg, a) || b - a)
    .slice(0, TARGETS);
  let best: Releases | null = null;
  let most = 0;
  for (const target of targets) {
    const set = bestSetWith(input, runner, pkg, target);
    if (!set) continue;
    const saved = input.packages[pkg].sharesSlot ? set.saved : set.saved / set.releases.size;
    if (saved > most) {
      most = saved;
      best = set.releases;
    }
  }
  return best && new Map([...best].sort(([a], [b]) => a - b));
}

/**
 * Follows the ways to mend the first broken requirement, as `smallestSet` does, newest releases
 * first, and keeps the set that saves the most among those it has the time to look at.
 */
function bestSetWith(
  input: PlannerInput,
  runner: Runner,
  pkg: number,
  target: number,
): { releases: Releases; saved: number } | null {
  let best: { releases: Releases; saved: number } | null = null;
  let tried = 0;
  const search = (releases: Releases, saved: number) => {
    if (++tried > SETS_TRIED) return;
    const broken = firstBroken(input, runner.runs, releases);
    if (!broken) {
      if (!best || saved > best.saved) best = { releases, saved };
      return;
    }
    if (releases.size === LARGEST_SET) return;
    const { holder, requirement } = broken;
    const ways = [
      [requirement.pkg, requirement.from, requirement.until],
      [holder, 0, Infinity],
    ];
    for (const [pkg, from, until] of ways) {
      if (releases.has(pkg)) continue;
      for (const release of newerReleases(input, runner.runs, pkg).reverse()) {
        if (release < from || release >= until) continue;
        search(new Map([...releases, [pkg, release]]), saved + runner.saved(pkg, release));
      }
    }
  };
  search(new Map([[pkg, target]]), runner.saved(pkg, target));
  return best;
}

/** Whether the deployment may take its part of the set, and loses nothing by it. */
function joins(input: PlannerInput, runner: Runner, releases: Releases): boolean {
  const part = partOf(releases, runner);
  let saved = 0;
  for (const [pkg, release] of part) saved += runner.saved(pkg, release);
  return part.size > 0 && saved >= 0 && !firstBroken(input, runner.runs, part);
}

/**
 * The runners by the days they are open. Waiting loses the days before, but the upgrades then also
 * clear the advisories that arrive in the meantime, and a fix that is named but not released yet
 * may be out.
 */
function bySameDays(runners: Runner[], releases: Releases, record: FeedRecord): SameDays[] {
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
      for (let t = 0; t < SCHEDULE_DAYS; t++) {
        if (!open[t]) continue;
        let sum = record.arrivals[pkg] * t * daysFrom[t];
        for (const { covers, cost, unfixed } of threats) {
          if (covers[current]) sum += cost[t];
          if (covers[release]) sum -= cost[t] * (unfixed ? unfixed[t] : 1);
        }
        group.first[t] += criticality * sum;
      }
    }
  }
  return [...groups.values()];
}

/**
 * See `Job.again`: the advisories that arrived and the named fixes that came out since the last
 * time. The first runner stands for all: they differ only in when an exposure is overdue.
 */
function savedAgain([{ threats }]: Runner[], releases: Releases, record: FeedRecord): Float64Array[] {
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
