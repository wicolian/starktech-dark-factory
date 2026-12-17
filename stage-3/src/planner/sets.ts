import type { PlannerInput } from './types.ts';

/**
 * Upgrades of one deployment that must go together. A release may require other packages in a
 * range of versions, and after an upgrade every requirement of and on an upgraded package holds.
 *
 * The search gives each running package its options: stay, or move to a newer release. It drops
 * every option that fits no option of some other package, until nothing changes. A package that can
 * no longer stay has to move, so the search tries its releases one by one. When every package left
 * can stay, the moves made so far are a set, and a minimal one: each move was forced by the others.
 */

/** The release each upgraded package moves to. */
export type Moves = ReadonlyMap<number, number>;

export interface Query {
  /** Must not change between queries: what is worked out for a deployment is kept with it. */
  input: PlannerInput;
  deployment: number;
  /** The deployment's upgrades already in the plan. They stay as they are. */
  planned: Moves;
  /** The package to upgrade, and the releases that will do, the preferred ones first. */
  pkg: number;
  targets: readonly number[];
  /** How many more slots the set may take, and whether an upgrade takes one that is not in the plan yet. */
  free: number;
  newSlot(pkg: number, release: number): boolean;
  /**
   * The work the search may still do: every state it looks at counts the releases of the packages that run.
   * It counts down, and at zero the search ends early. No limit without it.
   */
  steps?: { left: number };
}

/** Whether every requirement of and on the moved packages holds after the moves. */
export function allowed({ packages, deployments }: PlannerInput, deployment: number, moves: Moves): boolean {
  const { runs } = deployments[deployment];
  const running = kept(runsOf, runs, () => new Map(runs.map(({ pkg, release }) => [pkg, release])));
  const requiring = kept(requiringOf, packages, () => requiringPackages(packages));
  for (const [pkg, release] of moves) {
    for (const { pkg: required, from, until } of packages[pkg].releases[release].requires) {
      const beside = moves.get(required) ?? running.get(required);
      if (beside === undefined || beside < from || beside >= until) return false;
    }
    for (const other of requiring[pkg]) {
      const stays = moves.has(other) ? undefined : running.get(other);
      if (stays === undefined) continue;
      for (const { pkg: required, from, until } of packages[other].releases[stays].requires) {
        if (required === pkg && (release < from || release >= until)) return false;
      }
    }
  }
  return true;
}

const runsOf = new WeakMap<PlannerInput['deployments'][number]['runs'], Map<number, number>>();
const requiringOf = new WeakMap<PlannerInput['packages'], number[][]>();

function kept<K extends WeakKey, V>(known: WeakMap<K, V>, key: K, make: () => V): V {
  let value = known.get(key);
  if (value === undefined) known.set(key, (value = make()));
  return value;
}

/** For each package, those with a release that requires it. */
function requiringPackages(packages: PlannerInput['packages']): number[][] {
  const requiring = packages.map(() => new Set<number>());
  packages.forEach(({ releases }, pkg) => {
    for (const { requires } of releases) for (const { pkg: required } of requires) if (required >= 0) requiring[required].add(pkg);
  });
  return requiring.map((others) => [...others]);
}

/** One of the first `joiningSets`: fewest upgrades, then the earliest target. Null when no set may join. */
export function joiningSet(query: Query): Moves | null {
  for (const set of search(query, true)) return set;
  return null;
}

/**
 * The sets of upgrades that may join the plan and move the package to one of the targets: fewest
 * upgrades first, then in the order of the targets. Each comes once, and has no upgrade it could
 * do without.
 */
export function joiningSets(query: Query): Iterable<Moves> {
  return search(query, false);
}

// Releases that go together. A set of releases of one package is a run of 32-bit words; bit `r` of
// the run stands for release `r`.

/** For each release of one package, the releases of another that both requirements allow beside it. */
type Fits = Int32Array;

const wordsFor = (releases: number) => (releases + 31) >> 5;

/** For each package, the packages with a requirement in either direction. */
function fitsOf({ packages }: PlannerInput): Map<number, Fits>[] {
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

// What a deployment could do, worked out once per input.

interface Running {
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

interface Fleet {
  packages: Running[];
  /** How many releases they have together. */
  releases: number;
  indexOf: Map<number, number>;
  /** Every newer release that is not yanked and requires only packages that run, and staying. */
  possible: Int32Array;
  /** The start of the last query: what is left beside the moves already planned. */
  last: { planned: [number, number][]; node: Node | null } | null;
}

/** A state of the search: the releases left to each package. `decided` ones move for certain, to the one left. */
interface Node {
  possible: Int32Array;
  decided: Uint8Array;
}

const known = new WeakMap<PlannerInput, { fits: Map<number, Fits>[]; fleets: Fleet[] }>();

function fleetOf(input: PlannerInput, deployment: number): Fleet {
  let kept = known.get(input);
  if (!kept) known.set(input, (kept = { fits: fitsOf(input), fleets: [] }));
  return (kept.fleets[deployment] ??= buildFleet(input, deployment, kept.fits));
}

function buildFleet(input: PlannerInput, deployment: number, fits: Map<number, Fits>[]): Fleet {
  const { runs } = input.deployments[deployment];
  const indexOf = new Map(runs.map(({ pkg }, p) => [pkg, p]));
  let total = 0;
  const packages = runs.map(({ pkg, release: current }): Running => {
    const releases = input.packages[pkg].releases.length;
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
      const { yanked, requires } = input.packages[pkg].releases[release];
      if (!yanked && requires.every((r) => indexOf.has(r.pkg))) add(possible, offset, release);
    }
  }
  return { packages, releases: packages.reduce((sum, { releases }) => sum + releases, 0), indexOf, possible, last: null };
}

/** What is left once the planned moves are certain, or null when those break a requirement already. */
function afterPlanned(fleet: Fleet, planned: Moves): Node | null {
  const { last, packages } = fleet;
  if (last && last.planned.length === planned.size && last.planned.every(([pkg, r]) => planned.get(pkg) === r)) {
    return last.node;
  }
  let node: Node | null = { possible: fleet.possible.slice(), decided: new Uint8Array(packages.length) };
  if (!narrow(fleet, node.possible, packages.map((_, p) => p))) node = null;
  for (const [pkg, release] of planned) {
    const p = fleet.indexOf.get(pkg);
    node &&= p === undefined ? null : moveTo(fleet, node, p, release);
  }
  fleet.last = { planned: [...planned], node };
  return node;
}

// The search

function has(possible: Int32Array, offset: number, release: number): boolean {
  return (possible[offset + (release >> 5)] & (1 << (release & 31))) !== 0;
}

function add(possible: Int32Array, offset: number, release: number): void {
  possible[offset + (release >> 5)] |= 1 << (release & 31);
}

/** The newer releases left to a package, oldest first. */
function movesLeft({ current, releases, offset }: Running, possible: Int32Array): number[] {
  const left: number[] = [];
  for (let release = current + 1; release < releases; release++) {
    if (has(possible, offset, release)) left.push(release);
  }
  return left;
}

function* search({ input, deployment, planned, pkg, targets, free, newSlot, steps }: Query, onlyFirst: boolean): Iterable<Moves> {
  const fleet = fleetOf(input, deployment);
  const start = afterPlanned(fleet, planned);
  const wanted = fleet.indexOf.get(pkg);
  if (!start || wanted === undefined || planned.has(pkg)) return;

  const costs = new Map<number, number>();
  const costOf = (p: number, release: number): number => {
    if (start.decided[p]) return 0;
    const key = release * fleet.packages.length + p;
    let cost = costs.get(key);
    if (cost === undefined) costs.set(key, (cost = newSlot(fleet.packages[p].pkg, release) ? 1 : 0));
    return cost;
  };
  // Without a free slot most releases go at once, before the targets are tried one by one.
  const { current, offset } = fleet.packages[wanted];
  const affordable = targets.filter(
    (release) => release > current && has(start.possible, offset, release) && costOf(wanted, release) <= free,
  );
  const before = { possible: start.possible.slice(), decided: start.decided };
  if (affordable.length === 0 || !settle(fleet, before, free, costOf)) return;
  const starts = affordable
    .map((release) => moveTo(fleet, before, wanted, release))
    .filter((node) => node !== null)
    .reverse(); // the stack gives back the last one first

  // Sets of one size at a time. A branch that needs more upgrades says how many, for a later round.
  let size = 1;
  while (size < Infinity) {
    let next = Infinity;
    const stack = [...starts];
    for (let node = stack.pop(); node; node = stack.pop()) {
      if (steps) {
        if (steps.left <= 0) return;
        steps.left -= fleet.releases;
      }
      const needed = settle(fleet, node, free, costOf);
      if (needed === null) continue;
      const { upgrades, undecided } = needed;
      if (upgrades > size) {
        next = Math.min(next, upgrades);
      } else if (undecided >= 0) {
        let releases = movesLeft(fleet.packages[undecided], node.possible);
        if (onlyFirst) releases = withoutPointless(fleet, node, undecided, releases, costOf);
        for (const release of releases.reverse()) {
          const longer = moveTo(fleet, node, undecided, release);
          if (longer) stack.push(longer);
        }
      } else if (upgrades === size) {
        yield movesOf(fleet, node, start);
      }
    }
    size = next;
  }
}

function movesOf({ packages }: Fleet, { possible, decided }: Node, start: Node): Moves {
  const moves = new Map<number, number>();
  packages.forEach((running, p) => {
    if (decided[p] && !start.decided[p]) moves.set(running.pkg, movesLeft(running, possible)[0]);
  });
  return moves;
}

/** The state after one package is moved for certain, or null when another package then has nothing left. */
function moveTo(fleet: Fleet, node: Node, p: number, release: number): Node | null {
  const { current, offset, words } = fleet.packages[p];
  if (release <= current || !has(node.possible, offset, release)) return null;
  const possible = node.possible.slice();
  const decided = node.decided.slice();
  possible.fill(0, offset, offset + words);
  add(possible, offset, release);
  decided[p] = 1;
  return narrow(fleet, possible, [p]) ? { possible, decided } : null;
}

/** Drops every release without a match in a `changed` package, then goes on from the packages that lost one. */
function narrow({ packages }: Fleet, possible: Int32Array, changed: number[]): boolean {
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

/**
 * Leaves out each release that another one can replace in every set: the other one takes no more
 * slots, and goes with all that it goes with.
 */
function withoutPointless(
  { packages }: Fleet,
  { possible, decided }: Node,
  p: number,
  moves: number[],
  costOf: (p: number, release: number) => number,
): number[] {
  const open = packages[p].neighbours.filter(({ to }) => !decided[to]);
  const replaces = (a: number, b: number) =>
    costOf(p, a) <= costOf(p, b) &&
    open.every(({ to, fits }) => {
      const { offset, words } = packages[to];
      for (let w = 0; w < words; w++) {
        if (fits[b * words + w] & possible[offset + w] & ~fits[a * words + w]) return false;
      }
      return true;
    });
  const kept: number[] = [];
  for (const b of moves) {
    if (kept.some((a) => replaces(a, b))) continue;
    for (let i = kept.length - 1; i >= 0; i--) if (replaces(b, kept[i])) kept.splice(i, 1);
    kept.push(b);
  }
  return kept;
}

/**
 * Finds the packages that have to move, and drops the releases there is no slot for. Null when the
 * slots do not suffice. `undecided` is the package with the fewest releases left among those that
 * have to move and have no release yet; -1 when there is none.
 */
function settle(
  fleet: Fleet,
  { possible, decided }: Node,
  free: number,
  costOf: (p: number, release: number) => number,
): { upgrades: number; undecided: number } | null {
  const { packages } = fleet;
  for (;;) {
    let upgrades = 0;
    let slots = 0;
    let undecided = -1;
    let fewest = Infinity;
    const cheapest = packages.map((running, p) => {
      if (has(possible, running.offset, running.current)) return 0;
      const left = movesLeft(running, possible);
      if (!decided[p] && left.length < fewest) {
        fewest = left.length;
        undecided = p;
      }
      upgrades++;
      const cost = left.some((release) => costOf(p, release) === 0) ? 0 : 1;
      slots += cost;
      return cost;
    });
    if (slots > free) return null;
    const changed: number[] = [];
    if (slots === free) {
      packages.forEach((running, p) => {
        const dear = movesLeft(running, possible).filter((release) => costOf(p, release) > cheapest[p]);
        for (const release of dear) possible[running.offset + (release >> 5)] &= ~(1 << (release & 31));
        if (dear.length > 0) changed.push(p);
      });
    }
    if (changed.length === 0) return { upgrades, undecided };
    if (!narrow(fleet, possible, changed)) return null;
  }
}
