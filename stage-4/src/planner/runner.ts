import { fixDays } from '../risk.ts';
import { carriedOut } from './carried-out.ts';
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
  /** The chance on each coming day that its team has not stopped carrying out upgrades. */
  goesOn: number[];
  /** The releases that a package it runs may be at: the one last reported, and one that a plan asked for since. */
  mayRun(pkg: number): { release: number; chance: number }[];
  /** The advisories on a package it runs, open on it or not. */
  threats(pkg: number): Threat[];
  /** What upgrading the package to a newer release saves when made today; negative when that is the worse one. */
  saved(pkg: number, release: number): number;
  /**
   * The part of `saved` that comes later, for a move from one release to another: a requirement with an
   * upper end stands in the way of the next fix of the required package. It counts as if that left new
   * advisories on it open.
   */
  later(pkg: number, from: number, release: number): number;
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
  const exposureOf = new Map(input.exposures.map((x) => [x.deployment * total + x.advisory, x]));
  const { hidden, goesOn } = carriedOut(input);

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
        const open = exposureOf.get(d * total + index);
        const full = cost(index, open?.fixBy ?? input.day + fixDays(severity));
        const until = open?.acceptedUntil ?? null;
        return { covers, cost: until === null ? full : costAfter(full, until - input.day), unfixed: unfixed[index] };
      }),
    );
    const later = (pkg: number, from: number, release: number) =>
      (held[pkg][from] - held[pkg][release]) * daysFrom[0] * deployment.criticality;
    const mayRun = (pkg: number) => {
      const reported = runs.get(pkg)!;
      const asked = hidden[d].get(pkg);
      if (!asked || asked.release <= reported) return [{ release: reported, chance: 1 }];
      return [{ release: reported, chance: 1 - asked.chance }, asked];
    };
    const savedOn = keep((pkg) => {
      const sums = new Float64Array(input.packages[pkg].releases.length);
      for (const { release: from, chance } of mayRun(pkg)) {
        for (const { covers, cost } of threats(pkg)) {
          const weight = chance * cost[0] * deployment.criticality;
          for (let release = from + 1; release < sums.length; release++) {
            if (covers[release] !== covers[from]) sums[release] += covers[from] ? weight : -weight;
          }
        }
        for (let release = from + 1; release < sums.length; release++) sums[release] += chance * later(pkg, from, release);
      }
      return sums;
    });
    return {
      deployment: d,
      criticality: deployment.criticality,
      runs,
      open: Array.from({ length: SCHEDULE_DAYS }, (_, ahead) => isOpen(deployment, input.day + ahead)),
      goesOn: Array.from({ length: SCHEDULE_DAYS }, (_, ahead) => goesOn(d, ahead)),
      mayRun,
      threats,
      saved: (pkg, release) => savedOn(pkg)[release],
      later,
    };
  });
}

/** The cost of an exposure whose risk is accepted for so many more days: none until then. */
function costAfter(cost: Float64Array, days: number): Float64Array {
  return cost.map((_, ahead) => cost[Math.max(ahead, days + 1)] ?? 0);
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
