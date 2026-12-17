import { fixDays } from '../risk.ts';
import { costForecast, daysFrom, pendingFix } from './forecast.ts';
import type { FeedRecord } from './record.ts';
import type { Moves } from './requirements.ts';
import { isOpen } from './rules.ts';
import { SCHEDULE_DAYS } from './schedule.ts';
import type { PlannerInput } from './types.ts';

/** An advisory on a package, as it concerns one deployment. */
export interface Threat {
  covers: boolean[];
  /** Expected cost from each day ahead to the horizon, per unit of criticality. */
  cost: Float64Array;
  /** Chance per day ahead that its named fix is not released yet, or null when none is awaited. */
  unfixed: number[] | null;
}

/** A deployment as the planner weighs it. */
export interface Runner {
  deployment: number;
  criticality: number;
  /** The release of each package it runs. */
  runs: Moves;
  /** Whether it can be upgraded on each coming day. */
  open: boolean[];
  /** The advisories on a package it runs, open on it or not. */
  threats(pkg: number): Threat[];
  /** What upgrading the package to a newer release saves when made today; negative when that is the worse one. */
  saved(pkg: number, release: number): number;
  /**
   * The part of `saved` that comes later: a requirement with an upper end stands in the way of the
   * next fix of the required package. It counts as if that left new advisories on it open.
   */
  later(pkg: number, release: number): number;
}

/** Every deployment, in the order of the input. */
export function listRunners(input: PlannerInput, record: FeedRecord): Runner[] {
  const total = input.advisories.length;
  const advisoriesOf: number[][] = input.packages.map(() => []);
  input.advisories.forEach(({ pkg }, index) => {
    if (pkg >= 0) advisoriesOf[pkg].push(index);
  });
  const unfixed = input.advisories.map((_, index) => pendingFix(input, index, record));
  const cost = costForecast(input, record);
  const fixByOf = new Map(input.exposures.map((x) => [x.deployment * total + x.advisory, x.fixBy]));

  /** For each release, the pace of new advisories on the packages it holds below some version. */
  const held = input.packages.map(({ releases }) =>
    releases.map(({ requires }) => {
      let pace = 0;
      for (const { pkg, capped } of requires) if (capped && pkg >= 0) pace += record.arrivals[pkg];
      return pace;
    }),
  );

  return input.deployments.map((deployment, d) => {
    const runs = new Map(deployment.runs.map(({ pkg, release }) => [pkg, release]));
    const threats = keep((pkg) =>
      advisoriesOf[pkg].map((index) => {
        const { covers, severity } = input.advisories[index];
        const fixBy = fixByOf.get(d * total + index) ?? input.day + fixDays(severity);
        return { covers, cost: cost(index, fixBy), unfixed: unfixed[index] };
      }),
    );
    const later = (pkg: number, release: number) =>
      (held[pkg][runs.get(pkg)!] - held[pkg][release]) * daysFrom[0] * deployment.criticality;
    const savedOn = keep((pkg) => {
      const current = runs.get(pkg)!;
      const sums = new Float64Array(input.packages[pkg].releases.length);
      for (const { covers, cost } of threats(pkg)) {
        const weight = cost[0] * deployment.criticality;
        for (let release = current + 1; release < sums.length; release++) {
          if (covers[release] !== covers[current]) sums[release] += covers[current] ? weight : -weight;
        }
      }
      for (let release = current + 1; release < sums.length; release++) sums[release] += later(pkg, release);
      return sums;
    });
    return {
      deployment: d,
      criticality: deployment.criticality,
      runs,
      open: Array.from({ length: SCHEDULE_DAYS }, (_, ahead) => isOpen(deployment, input.day + ahead)),
      threats,
      saved: (pkg, release) => savedOn(pkg)[release],
      later,
    };
  });
}

/** Works a package's value out the first time it is asked for. */
function keep<T>(make: (pkg: number) => T): (pkg: number) => T {
  const known = new Map<number, T>();
  return (pkg) => {
    let value = known.get(pkg);
    if (value === undefined) known.set(pkg, (value = make(pkg)));
    return value;
  };
}
