import type { Steps } from './installed.ts';
import { LIMITS } from './limits.ts';
import { kept, type Moves, type Packages } from './requirements.ts';
import { SetSearch } from './sets.ts';

export interface Groups {
  /** Whether any requirement is on or of the package. If not, each upgrade of it is a set of its own. */
  isTied(pkg: number): boolean;
  /** The smallest sets with an upgrade of the package to the release, for a deployment that runs `runs`. */
  setsWith(runs: Moves, pkg: number, release: number): readonly Moves[];
}

/** Packages that a deployment runs and that requirements tie to each other, with the answers for them. */
interface Group {
  runs: Moves;
  /** By package and release. */
  sets: Map<string, readonly Moves[]>;
}

/**
 * A set never leaves the packages that requirements tie to each other, directly or through others.
 * So the search looks at such a group only, and deployments that run the same releases of it share
 * the answer.
 */
export function groupPackages(packages: Packages): Groups {
  const tied = packages.map(() => new Set<number>());
  packages.forEach(({ releases }, pkg) => {
    for (const { requires } of releases) {
      for (const { pkg: required } of requires) {
        if (required < 0) continue;
        tied[pkg].add(required);
        tied[required].add(pkg);
      }
    }
  });

  // A requirement on a package without releases ties it to none, but its release must not be taken unchecked.
  const isTied = packages.map(({ releases }, pkg) => tied[pkg].size > 0 || releases.some(({ requires }) => requires.length > 0));

  const byText = new Map<string, Group>();
  const byRuns = new Map<Moves, Map<number, Group>>();
  const groupOf = (runs: Moves, pkg: number): Group => {
    const ofRuns = kept(byRuns, runs, () => new Map<number, Group>());
    const found = ofRuns.get(pkg);
    if (found) return found;
    const members = new Set([pkg]);
    for (const member of members) for (const other of tied[member]) if (runs.has(other)) members.add(other); // it grows
    const part = new Map([...members].sort((a, b) => a - b).map((member) => [member, runs.get(member)!]));
    const text = Array.from(part, ([member, release]) => `${member}/${release}`).join(' ');
    const group = kept(byText, text, () => ({ runs: part, sets: new Map() }));
    for (const member of members) ofRuns.set(member, group);
    return group;
  };

  // To the search, a group is a deployment that runs nothing else and has an empty plan.
  const search = new SetSearch(packages);
  const { upgrades, sets: most, stepsEach } = LIMITS.candidates;
  const all: Steps = { left: LIMITS.candidates.steps };
  const searchIn = (runs: Moves, pkg: number, release: number): readonly Moves[] => {
    const steps = { left: Math.min(stepsEach, all.left) };
    const before = steps.left;
    const sets: Moves[] = [];
    const query = { runs, planned: new Map(), pkg, targets: [release], free: upgrades, newSlot: () => true };
    for (const set of search.joiningSets(query, steps)) if (sets.push(set) === most) break;
    all.left -= before - Math.max(0, steps.left);
    return sets;
  };

  return {
    isTied: (pkg) => isTied[pkg],
    setsWith(runs, pkg, release) {
      const group = groupOf(runs, pkg);
      return kept(group.sets, `${pkg}/${release}`, () => searchIn(group.runs, pkg, release));
    },
  };
}
