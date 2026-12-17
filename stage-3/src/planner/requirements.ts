import type { PlannerInput, Requirement } from './types.ts';

/** Releases by package: what a deployment runs, or what it is to be upgraded to. */
export type Releases = Map<number, number>;

/** What a deployment runs, by package. */
export function releasesOn(deployment: PlannerInput['deployments'][number]): Releases {
  return new Map(deployment.runs.map(({ pkg, release }) => [pkg, release]));
}

/**
 * The first requirement of or on an upgraded package that does not hold once `moves` are carried
 * out, with the package that has it. A requirement between two packages that stay does not count.
 */
export function firstBroken(
  { packages }: PlannerInput,
  runs: Releases,
  moves: Releases,
): { holder: number; requirement: Requirement } | null {
  for (const [holder, current] of runs) {
    const moved = moves.get(holder);
    for (const requirement of packages[holder].releases[moved ?? current].requires) {
      if (moved === undefined && !moves.has(requirement.pkg)) continue;
      const release = moves.get(requirement.pkg) ?? runs.get(requirement.pkg);
      if (release === undefined || release < requirement.from || release >= requirement.until) {
        return { holder, requirement };
      }
    }
  }
  return null;
}

/**
 * The smallest set of upgrades that includes `goal` and one of its `targets`, joins `planned`, the
 * upgrades the deployment already has in the plan, and leaves every requirement holding. `fits`
 * says whether the added upgrades have slots; it must not turn true again as the set grows.
 *
 * A broken requirement is mended only by moving the required package into the range or the
 * requiring one to another release, so following these two ways finds a set whenever there is one.
 */
export function smallestSet(
  input: PlannerInput,
  runs: Releases,
  planned: Releases,
  goal: number,
  targets: number[],
  fits: (added: Releases) => boolean,
  most = Infinity,
): Releases | null {
  let cut = true;
  for (let size = 1; cut && size <= most; size++) {
    cut = false;
    const seen = new Set<string>();
    const search = (added: Releases): Releases | null => {
      const key = [...added].map(String).sort().join(' ');
      if (seen.has(key)) return null;
      seen.add(key);
      if (!fits(added)) return null;
      const broken = firstBroken(input, runs, new Map([...planned, ...added]));
      if (!broken) return added;
      if (added.size === size) {
        cut = true;
        return null;
      }
      const { holder, requirement } = broken;
      const ways: [number, number, number][] = [
        [requirement.pkg, requirement.from, requirement.until],
        [holder, 0, Infinity],
      ];
      for (const [pkg, from, until] of ways) {
        if (planned.has(pkg) || added.has(pkg)) continue;
        for (const release of newerReleases(input, runs, pkg)) {
          if (release < from || release >= until) continue;
          const found = search(new Map([...added, [pkg, release]]));
          if (found) return found;
        }
      }
      return null;
    };
    for (const release of targets) {
      const found = search(new Map([[goal, release]]));
      if (found) return found;
    }
  }
  return null;
}

/** The releases a deployment may move the package to, oldest first. */
export function newerReleases({ packages }: PlannerInput, runs: Releases, pkg: number): number[] {
  const current = runs.get(pkg);
  if (current === undefined) return [];
  return packages[pkg].releases.flatMap(({ yanked }, release) => (release > current && !yanked ? [release] : []));
}
