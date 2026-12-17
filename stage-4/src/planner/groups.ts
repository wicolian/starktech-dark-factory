import { allowed, joiningSets, type Moves } from './sets.ts';
import type { PlannerInput } from './types.ts';

/** Upgrades in a set. It bounds the work of a plan; sets of 8 did not score better. */
const LARGEST_SET = 5;
/** Sets looked at for one release, the smallest first. They bound the work of a plan; 150 did not score better. */
const SETS_TRIED = 20;
/** The work for all answers of a plan, in the unit of `Query.steps`. Fleets tied together tightly could take far more. */
const STEPS = 1_000_000;
/** The most that one answer may take of it. */
const STEPS_EACH = 5_000;

export interface Groups {
  /** Whether any requirement is on or of the package. If not, each upgrade of it is a set of its own. */
  isTied(pkg: number): boolean;
  /** The smallest sets with an upgrade of the package to the release, for a deployment that runs `runs`. */
  setsWith(runs: Moves, pkg: number, release: number): readonly Moves[];
}

/**
 * A set never leaves the packages that requirements tie to each other, directly or through others.
 * So the search looks at such a group only, and deployments that run the same releases of it share
 * the answer.
 */
export function groupPackages(input: PlannerInput): Groups {
  const tied = input.packages.map(() => new Set<number>());
  input.packages.forEach(({ releases }, pkg) => {
    for (const { requires } of releases) {
      for (const { pkg: required } of requires) {
        if (required < 0) continue;
        tied[pkg].add(required);
        tied[required].add(pkg);
      }
    }
  });

  // A requirement on a package without releases ties it to none, but its release must not be taken unchecked.
  const isTied = input.packages.map(({ releases }, pkg) => tied[pkg].size > 0 || releases.some(({ requires }) => requires.length > 0));

  // To the search each group is a deployment that runs nothing else.
  const groups: PlannerInput = { ...input, deployments: [] };
  const indexOf = new Map<string, number>();
  const answers: Map<number, readonly Moves[]>[] = [];
  const steps = { left: STEPS };

  const known = new Map<Moves, Map<number, number>>();
  const groupOf = (runs: Moves, pkg: number): number => {
    let ofRuns = known.get(runs);
    if (!ofRuns) known.set(runs, (ofRuns = new Map()));
    const found = ofRuns.get(pkg);
    if (found !== undefined) return found;
    const group = new Set([pkg]);
    for (const member of group) for (const other of tied[member]) if (runs.has(other)) group.add(other);
    const members = [...group].sort((a, b) => a - b).map((pkg) => ({ pkg, release: runs.get(pkg)! }));
    const key = members.map(({ pkg, release }) => `${pkg}/${release}`).join(' ');
    let index = indexOf.get(key);
    if (index === undefined) {
      index = groups.deployments.push({ id: key, criticality: 1, windows: [], runs: members, freezes: [] }) - 1;
      indexOf.set(key, index);
      answers.push(new Map());
    }
    for (const member of group) ofRuns.set(member, index);
    return index;
  };

  const search = (deployment: number, pkg: number, release: number): readonly Moves[] => {
    // What may go alone needs no other upgrade, so it is the only set.
    const alone = new Map([[pkg, release]]);
    if (allowed(groups, deployment, alone)) return [alone];
    if (groups.deployments[deployment].runs.length === 1) return [];
    const own = { left: Math.min(STEPS_EACH, steps.left) };
    steps.left -= own.left;
    const sets: Moves[] = [];
    const query = {
      input: groups, deployment, planned: new Map(), pkg, targets: [release], free: LARGEST_SET, newSlot: () => true, steps: own,
    };
    for (const set of joiningSets(query)) if (sets.push(set) === SETS_TRIED) break;
    steps.left += Math.max(0, own.left);
    return sets;
  };

  return {
    isTied: (pkg) => isTied[pkg],
    setsWith(runs, pkg, release) {
      const group = groupOf(runs, pkg);
      const key = pkg * 1e6 + release;
      let sets = answers[group].get(key);
      if (!sets) answers[group].set(key, (sets = search(group, pkg, release)));
      return sets;
    },
  };
}
