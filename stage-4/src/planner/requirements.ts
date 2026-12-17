import type { PlannerInput } from './types.ts';

// What goes together. A release may require other packages in a range of versions, and after an
// upgrade every requirement of and on an upgraded package holds.

/** Packages by index, with the release each one runs or moves to. */
export type Moves = ReadonlyMap<number, number>;

export type Packages = PlannerInput['packages'];

/** Whether every requirement of and on the moved packages holds after the moves, on a deployment that runs `runs`. */
export function allowed(packages: Packages, runs: Moves, moves: Moves): boolean {
  const requiring = kept(requiringOf, packages, () => requiringPackages(packages));
  for (const [pkg, release] of moves) {
    for (const { pkg: required, from, until } of packages[pkg].releases[release].requires) {
      const beside = moves.get(required) ?? runs.get(required);
      if (beside === undefined || beside < from || beside >= until) return false;
    }
    for (const other of requiring[pkg]) {
      const stays = moves.has(other) ? undefined : runs.get(other);
      if (stays === undefined) continue;
      for (const { pkg: required, from, until } of packages[other].releases[stays].requires) {
        if (required === pkg && (release < from || release >= until)) return false;
      }
    }
  }
  return true;
}

// Worked out once for the packages of an input, which do not change.
const requiringOf = new WeakMap<Packages, number[][]>();
const allFits = new WeakMap<Packages, Map<number, Fits>[]>();

/** What is known for the key, worked out the first time. */
export function kept<K, V>(known: { get(key: K): V | undefined; set(key: K, value: V): unknown }, key: K, make: () => V): V {
  let value = known.get(key);
  if (value === undefined) known.set(key, (value = make()));
  return value;
}

/** For each package, those with a release that requires it. */
function requiringPackages(packages: Packages): number[][] {
  const requiring = packages.map(() => new Set<number>());
  packages.forEach(({ releases }, pkg) => {
    for (const { requires } of releases) for (const { pkg: required } of requires) if (required >= 0) requiring[required].add(pkg);
  });
  return requiring.map((others) => [...others]);
}

// Releases that go together. A set of releases of one package is a run of 32-bit words; bit `r` of
// the run stands for release `r`.

/** For each release of one package, the releases of another that both requirements allow beside it. */
export type Fits = Int32Array;

export const wordsFor = (releases: number) => (releases + 31) >> 5;

/** For each package, the packages with a requirement in either direction. */
export const fitsOf = (packages: Packages): Map<number, Fits>[] => kept(allFits, packages, () => findFits(packages));

function findFits(packages: Packages): Map<number, Fits>[] {
  const all: Map<number, Fits>[] = packages.map(() => new Map());
  const between = (a: number, b: number): Fits => {
    let fits = all[a].get(b);
    if (!fits) {
      fits = new Int32Array(packages[a].releases.length * wordsFor(packages[b].releases.length)).fill(-1);
      all[a].set(b, fits);
    }
    return fits;
  };
  packages.forEach(({ releases }, a) =>
    releases.forEach(({ requires }, release) => {
      for (const { pkg: b, from, until } of requires) {
        if (b < 0) continue;
        const there = packages[b].releases.length;
        const forward = between(a, b);
        const back = between(b, a);
        for (let other = 0; other < there; other++) {
          if (other >= from && other < until) continue;
          forward[release * wordsFor(there) + (other >> 5)] &= ~(1 << (other & 31));
          back[other * wordsFor(releases.length) + (release >> 5)] &= ~(1 << (release & 31));
        }
      }
    }),
  );
  return all;
}
