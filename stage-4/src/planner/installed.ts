import { fitsOf, kept, wordsFor, type Fits, type Moves, type Packages } from './requirements.ts';

// What a deployment could do. Each package it runs has its options: stay, or move to a newer
// release. `narrow` drops every option that fits no option of some other package, until nothing
// changes. Both searches for sets, `fewest.ts` and `any-set.ts`, work with this.

/** Asks for upgrades of one deployment that may join its plan together and move a package to one of the targets. */
export interface Query {
  /** What the deployment runs. The same map stands for it in every query. */
  runs: Moves;
  /** Its upgrades already in the plan. They stay as they are. */
  planned: Moves;
  /** The package to upgrade, and the releases that will do, the preferred ones first. */
  pkg: number;
  targets: readonly number[];
  /** How many more slots the set may take, and whether an upgrade takes one that is not in the plan yet. */
  free: number;
  newSlot(pkg: number, release: number): boolean;
}

/** The work a search may still do. It takes as many for each state it looks at as the running packages have releases. */
export interface Steps {
  left: number;
}

export interface Running {
  pkg: number;
  /** The release it runs. Moving there means staying. */
  current: number;
  releases: number;
  /** Where its words start in `Node.possible`, and how many there are. */
  offset: number;
  words: number;
  /** The running packages with a requirement in either direction. `back` is `fits` seen from there. */
  neighbours: { to: number; fits: Fits; back: Fits }[];
}

/** The packages of a deployment. Those that run the same releases have one in common. */
export interface Installed {
  packages: Running[];
  /** How many releases they have together. */
  releases: number;
  indexOf: Map<number, number>;
  /** Every newer release that is not yanked and requires only packages that run, and staying. */
  possible: Int32Array;
  /** What is left beside the moves already planned, by those moves. */
  starts: Map<string, Node | null>;
}

/** A state of the search: the releases left to each package. `decided` ones move for certain, to the one left. */
export interface Node {
  possible: Int32Array;
  decided: Uint8Array;
}

export function installedFrom(all: Packages, runs: Moves): Installed {
  const fits = fitsOf(all);
  const indexOf = new Map([...runs.keys()].map((pkg, p) => [pkg, p]));
  let total = 0;
  const packages = Array.from(runs, ([pkg, current]): Running => {
    const releases = all[pkg].releases.length;
    const words = wordsFor(releases);
    total += words;
    const neighbours: Running['neighbours'] = [];
    for (const [other, between] of fits[pkg]) {
      const to = indexOf.get(other);
      if (to !== undefined) neighbours.push({ to, fits: between, back: fits[other].get(pkg)! });
    }
    return { pkg, current, releases, offset: total - words, words, neighbours };
  });
  const possible = new Int32Array(total);
  for (const { pkg, current, releases, offset } of packages) {
    add(possible, offset, current);
    for (let release = current + 1; release < releases; release++) {
      const { yanked, requires } = all[pkg].releases[release];
      if (!yanked && requires.every((r) => indexOf.has(r.pkg))) add(possible, offset, release);
    }
  }
  return {
    packages,
    releases: packages.reduce((sum, { releases }) => sum + releases, 0),
    indexOf,
    possible,
    starts: new Map(),
  };
}

/**
 * What is left once the planned moves are certain, or null when those break a requirement already.
 * A plan grows by a set at a time, so each state is worked out from the one before it.
 */
export function afterPlanned(installed: Installed, planned: Moves): Node | null {
  const { starts, packages } = installed;
  let text = '';
  let node = kept(starts, text, () => {
    const possible = installed.possible.slice();
    return narrow(installed, possible, packages.map((_, p) => p)) ? { possible, decided: new Uint8Array(packages.length) } : null;
  });
  for (const [pkg, release] of planned) {
    const before = node;
    node = kept(starts, (text += ` ${pkg}/${release}`), () => {
      const p = installed.indexOf.get(pkg);
      return before && p !== undefined ? moveTo(installed, before, p, release) : null;
    });
  }
  return node;
}

/** The state after one package is moved for certain, or null when another package then has nothing left. */
export function moveTo(installed: Installed, node: Node, p: number, release: number): Node | null {
  const { current, offset, words } = installed.packages[p];
  if (release <= current || !has(node.possible, offset, release)) return null;
  const possible = node.possible.slice();
  const decided = node.decided.slice();
  possible.fill(0, offset, offset + words);
  add(possible, offset, release);
  decided[p] = 1;
  return narrow(installed, possible, [p]) ? { possible, decided } : null;
}

/** Drops every release without a match in a `changed` package, then goes on from the packages that lost one. */
export function narrow({ packages }: Installed, possible: Int32Array, changed: number[]): boolean {
  const waiting = new Set(changed);
  for (const q of waiting) { // the set grows while it is walked
    waiting.delete(q);
    for (const { to: p, back: fits } of packages[q].neighbours) {
      const { current, releases, offset } = packages[p];
      const other = packages[q];
      let left = false;
      let lost = false;
      for (let release = current; release < releases; release++) {
        if (!has(possible, offset, release)) continue;
        // Two packages that both stay go together, whatever they require.
        let match = release === current && has(possible, other.offset, other.current);
        for (let w = 0; w < other.words && !match; w++) {
          match = (fits[release * other.words + w] & possible[other.offset + w]) !== 0;
        }
        if (match) left = true;
        else {
          possible[offset + (release >> 5)] &= ~(1 << (release & 31));
          lost = true;
        }
      }
      if (!left) return false;
      if (lost) waiting.add(p);
    }
  }
  return true;
}

/** How many slots a release of a package takes, 0 or 1. Planned upgrades have theirs. */
export type SlotCost = (p: number, release: number) => number;

export function slotCosts({ newSlot }: Query, { packages }: Installed, { decided }: Node): SlotCost {
  const costs = new Map<number, number>();
  return (p, release) => {
    if (decided[p]) return 0;
    const key = release * packages.length + p;
    let cost = costs.get(key);
    if (cost === undefined) costs.set(key, (cost = newSlot(packages[p].pkg, release) ? 1 : 0));
    return cost;
  };
}

export function has(possible: Int32Array, offset: number, release: number): boolean {
  return (possible[offset + (release >> 5)] & (1 << (release & 31))) !== 0;
}

export function add(possible: Int32Array, offset: number, release: number): void {
  possible[offset + (release >> 5)] |= 1 << (release & 31);
}

export function drop(possible: Int32Array, offset: number, release: number): void {
  possible[offset + (release >> 5)] &= ~(1 << (release & 31));
}

/** The newer releases left to a package, oldest first. */
export function movesLeft({ current, releases, offset }: Running, possible: Int32Array): number[] {
  const left: number[] = [];
  for (let release = current + 1; release < releases; release++) {
    if (has(possible, offset, release)) left.push(release);
  }
  return left;
}
