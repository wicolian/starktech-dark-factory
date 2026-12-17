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
  /**
   * Must not change between queries, which have to belong to one plan that only grows: what is
   * worked out for a deployment is kept with it.
   */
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
  /** The work `joiningSets` may still do. At zero it ends early. No limit without it. */
  steps?: Steps;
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

function kept<K, V>(known: { get(key: K): V | undefined; set(key: K, value: V): unknown }, key: K, make: () => V): V {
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

/**
 * One of the first `joiningSets`: fewest upgrades, then the earliest target. Null when no set may
 * join. When the fewest take too long to find, it is any set that may join.
 */
export function joiningSet(query: Query): Moves | null {
  if (knownNone(query)) return null;
  const { fewest } = keptFor(query.input).steps;
  const steps = { left: Math.min(FEWEST_STEPS, fewest.left) };
  const before = steps.left;
  let found: Moves | null = null;
  for (found of search(query, true, steps)) break;
  fewest.left -= before - steps.left;
  return found ?? (steps.left > 0 ? null : anySet(query));
}

/**
 * The sets of upgrades that may join the plan and move the package to one of the targets: fewest
 * upgrades first, then in the order of the targets. Each comes once, and has no upgrade it could
 * do without.
 */
export function joiningSets(query: Query): Iterable<Moves> {
  return search(query, false, query.steps ?? { left: Infinity });
}

/**
 * A set of upgrades that may join the plan, of any size, or null when there is none. It is much
 * quicker than the search for the fewest: packages that do not bear on each other are solved apart,
 * so a group without an answer fails once, and not once for every way to solve the others.
 */
export function anySet(query: Query): Moves | null {
  const { input, deployment, planned, pkg, targets, free } = query;
  const { any: steps } = keptFor(input).steps;
  const fleet = fleetOf(input, deployment);
  const start = afterPlanned(fleet, planned);
  const wanted = fleet.indexOf.get(pkg);
  if (!start || wanted === undefined || planned.has(pkg)) return null;
  const solver = { fleet, start, costOf: slotCosts(query, fleet, start), steps };
  const everyPackage = fleet.packages.map((_, p) => p);

  const question = questionOf(query);
  let answer = fleet.answers.get(question);
  if (answer === undefined) {
    if (steps.left <= 0) return null;
    const possible = onlyTargets(fleet, start.possible, wanted, targets);
    answer = possible && solve(solver, possible, everyPackage, Infinity, true);
    if (!answer && steps.left <= 0) return null; // cut short, so not known
    fleet.answers.set(question, answer);
  }
  if (answer && slotsFor(answer, solver.costOf) > free) {
    const left = tightFor(fleet, planned, free) ?? start.possible.slice();
    fleet.tight = { planned: textOf(planned), free, possible: left };
    const possible = onlyTargets(fleet, left, wanted, targets);
    answer = possible && solve(solver, possible, everyPackage, free, true);
    if (!answer && steps.left > 0) {
      // No set has one of these releases, whichever package the next question is about.
      const { offset, current } = fleet.packages[wanted];
      for (const release of targets) if (release > current) drop(left, offset, release);
      narrow(fleet, left, [wanted]);
    }
  }
  return answer && new Map([...answer].map(([p, release]) => [fleet.packages[p].pkg, release]));
}

const textOf = (moves: Moves) => [...moves].join(' ');
const questionOf = ({ planned, pkg, targets }: Query) => `${textOf(planned)}|${pkg}|${targets.join(' ')}`;

/**
 * What an earlier question with as many free slots or more has left. It still holds: a slot that
 * the plan took elsewhere since then saves a set one slot at most, and is one less to take.
 */
function tightFor({ tight }: Fleet, planned: Moves, free: number): Int32Array | null {
  return tight && tight.free >= free && tight.planned === textOf(planned) ? tight.possible : null;
}

/** Whether an earlier question showed that there is no set. */
function knownNone(query: Query): boolean {
  const { input, deployment, planned, pkg, targets, free } = query;
  const fleet = fleetOf(input, deployment);
  const wanted = fleet.indexOf.get(pkg);
  if (wanted === undefined || fleet.answers.get(questionOf(query)) === null) return true;
  const left = tightFor(fleet, planned, free);
  return left !== null && !targets.some((release) => has(left, fleet.packages[wanted].offset, release));
}

// The work of a plan is bounded by counts of steps, for each input. So no input can hold the service,
// and a plan depends on nothing but its input.

/** It counts down. A search takes as many for each state it looks at as the running packages have releases. */
interface Steps {
  left: number;
}

/** For one question to `joiningSet`. Beyond it any set will do. */
const FEWEST_STEPS = 30_000;
/** For all questions of a plan: the searches for the fewest, and for any set. */
const PLAN_STEPS = { fewest: 300_000, any: 3_600_000 };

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
  /** What is left beside the moves already planned, by those moves. */
  starts: Map<string, Node | null>;
  /** What `anySet` found without a slot limit, by question. */
  answers: Map<string, Choice | null>;
  /** The releases that a set may still have within the slots of the last question, and those slots. */
  tight: { planned: string; free: number; possible: Int32Array } | null;
}

/** A state of the search: the releases left to each package. `decided` ones move for certain, to the one left. */
interface Node {
  possible: Int32Array;
  decided: Uint8Array;
}

interface Kept {
  fits: Map<number, Fits>[];
  /** By deployment. Those that run the same releases have one in common, found in `byRuns`. */
  fleets: Fleet[];
  byRuns: Map<string, Fleet>;
  steps: Record<keyof typeof PLAN_STEPS, Steps>;
}

const keptOf = new WeakMap<PlannerInput, Kept>();

const keptFor = (input: PlannerInput): Kept =>
  kept(keptOf, input, () => ({
    fits: fitsOf(input),
    fleets: [],
    byRuns: new Map(),
    steps: { fewest: { left: PLAN_STEPS.fewest }, any: { left: PLAN_STEPS.any } },
  }));

function fleetOf(input: PlannerInput, deployment: number): Fleet {
  const { fits, fleets, byRuns } = keptFor(input);
  let fleet = fleets[deployment];
  if (!fleet) {
    const runs = input.deployments[deployment].runs.map(({ pkg, release }) => `${pkg}/${release}`).join(' ');
    fleet = byRuns.get(runs) ?? buildFleet(input, deployment, fits);
    byRuns.set(runs, fleet);
    fleets[deployment] = fleet;
  }
  return fleet;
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
  return {
    packages,
    releases: packages.reduce((sum, { releases }) => sum + releases, 0),
    indexOf,
    possible,
    starts: new Map(),
    answers: new Map(),
    tight: null,
  };
}

/**
 * What is left once the planned moves are certain, or null when those break a requirement already.
 * A plan grows by a set at a time, so each state is worked out from the one before it.
 */
function afterPlanned(fleet: Fleet, planned: Moves): Node | null {
  const { starts, packages } = fleet;
  let text = '';
  let node = kept(starts, text, () => {
    const possible = fleet.possible.slice();
    return narrow(fleet, possible, packages.map((_, p) => p)) ? { possible, decided: new Uint8Array(packages.length) } : null;
  });
  for (const [pkg, release] of planned) {
    const before = node;
    node = kept(starts, (text += ` ${pkg}/${release}`), () => {
      const p = fleet.indexOf.get(pkg);
      return before && p !== undefined ? moveTo(fleet, before, p, release) : null;
    });
  }
  return node;
}

// The search

function has(possible: Int32Array, offset: number, release: number): boolean {
  return (possible[offset + (release >> 5)] & (1 << (release & 31))) !== 0;
}

function add(possible: Int32Array, offset: number, release: number): void {
  possible[offset + (release >> 5)] |= 1 << (release & 31);
}

function drop(possible: Int32Array, offset: number, release: number): void {
  possible[offset + (release >> 5)] &= ~(1 << (release & 31));
}

/** The newer releases left to a package, oldest first. */
function movesLeft({ current, releases, offset }: Running, possible: Int32Array): number[] {
  const left: number[] = [];
  for (let release = current + 1; release < releases; release++) {
    if (has(possible, offset, release)) left.push(release);
  }
  return left;
}

/** How many slots a release of a package takes, 0 or 1. Planned upgrades have theirs. */
type SlotCost = (p: number, release: number) => number;

function slotCosts({ newSlot }: Query, { packages }: Fleet, { decided }: Node): SlotCost {
  const costs = new Map<number, number>();
  return (p, release) => {
    if (decided[p]) return 0;
    const key = release * packages.length + p;
    let cost = costs.get(key);
    if (cost === undefined) costs.set(key, (cost = newSlot(packages[p].pkg, release) ? 1 : 0));
    return cost;
  };
}

/** Stops without a further set once the steps are used up. */
function* search(query: Query, onlyFirst: boolean, steps: Steps): Iterable<Moves> {
  const { input, deployment, planned, pkg, targets, free } = query;
  const fleet = fleetOf(input, deployment);
  const start = afterPlanned(fleet, planned);
  const wanted = fleet.indexOf.get(pkg);
  if (!start || wanted === undefined || planned.has(pkg) || steps.left <= 0) return;

  const costOf = slotCosts(query, fleet, start);
  // Without a free slot most releases go at once, before the targets are tried one by one.
  const { current, offset } = fleet.packages[wanted];
  const affordable = targets.filter(
    (release) => release > current && has(start.possible, offset, release) && costOf(wanted, release) <= free,
  );
  const before = { possible: start.possible.slice(), decided: start.decided };
  if (affordable.length === 0 || !settle(fleet, before, free, costOf)) return;
  const tried = affordable.filter((release) => has(before.possible, offset, release));
  steps.left -= Math.max(0, tried.length - 1) * fleet.releases; // the first one counts below
  const starts = tried
    .map((release) => moveTo(fleet, before, wanted, release))
    .filter((node) => node !== null)
    .reverse(); // the stack gives back the last one first

  // Sets of one size at a time. A branch that needs more upgrades says how many, for a later round.
  let size = 1;
  while (size < Infinity) {
    let next = Infinity;
    const stack = [...starts];
    for (let node = stack.pop(); node; node = stack.pop()) {
      if (steps.left <= 0) return;
      steps.left -= fleet.releases;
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
  costOf: SlotCost,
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
  costOf: SlotCost,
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

// Any set

/** A release for each package that moves, by its place in `Fleet.packages`. */
type Choice = Map<number, number>;

interface Solver {
  fleet: Fleet;
  /** Its decided packages are the planned ones. */
  start: Node;
  costOf: SlotCost;
  steps: Steps;
}

const slotsFor = (choice: Choice, costOf: SlotCost) => [...choice].reduce((sum, [p, release]) => sum + costOf(p, release), 0);

/** What is left when the wanted package has to move to one of the targets. */
function onlyTargets(fleet: Fleet, left: Int32Array, wanted: number, targets: readonly number[]): Int32Array | null {
  const { offset, words, current } = fleet.packages[wanted];
  const possible = left.slice();
  possible.fill(0, offset, offset + words);
  for (const release of targets) {
    if (release > current && has(left, offset, release)) add(possible, offset, release);
  }
  return narrow(fleet, possible, [wanted]) ? possible : null;
}

/**
 * Releases for those of the `group` that have to move, in at most `free` slots, or null. The first
 * ones found, or those that take the fewest slots. `possible` is narrowed already.
 */
function solve(solver: Solver, possible: Int32Array, group: number[], free: number, first: boolean): Choice | null {
  const { fleet, start, costOf, steps } = solver;
  const choice: Choice = new Map();
  const open: number[] = [];
  /** The fewest slots each package that has to move may take. */
  const least = new Map<number, number>();
  let room = free;
  for (const p of group) {
    const running = fleet.packages[p];
    const stays = has(possible, running.offset, running.current);
    const left = stays ? [] : movesLeft(running, possible);
    if (left.length === 1) {
      if (!start.decided[p]) choice.set(p, left[0]);
      room -= costOf(p, left[0]);
      continue;
    }
    open.push(p);
    if (stays) continue;
    const cost = left.some((release) => costOf(p, release) === 0) ? 0 : 1;
    least.set(p, cost);
    room -= cost;
  }
  if (room < 0) return null;

  const parts = apart(fleet, possible, open).filter((part) => part.some((p) => least.has(p)));
  for (const [i, part] of parts.entries()) {
    const needed = part.reduce((sum, p) => sum + (least.get(p) ?? 0), 0);
    const any = first && (room === Infinity || i === parts.length - 1);
    let found: Choice | null = null;
    let slots = room + needed;
    // The package with the fewest releases left shows soonest that there is no way.
    const p = part.filter((q) => least.has(q)).reduce((a, b) => (count(fleet, possible, b) < count(fleet, possible, a) ? b : a));
    const releases = movesLeft(fleet.packages[p], possible).sort((a, b) => costOf(p, a) - costOf(p, b));
    for (const release of releases) {
      if (steps.left <= 0) break;
      steps.left -= fleet.releases;
      const next = possible.slice();
      const { offset, words } = fleet.packages[p];
      next.fill(0, offset, offset + words);
      add(next, offset, release);
      const rest = narrow(fleet, next, [p]) ? solve(solver, next, part, slots, any) : null;
      if (!rest) continue;
      found = rest;
      const taken = slotsFor(rest, costOf);
      if (any || taken <= needed) break;
      slots = taken - 1;
    }
    if (!found) return null;
    for (const [q, release] of found) choice.set(q, release);
    room -= slotsFor(found, costOf) - needed;
  }
  return choice;
}

const count = (fleet: Fleet, possible: Int32Array, p: number) => movesLeft(fleet.packages[p], possible).length;

/** The packages in groups: what is chosen in one leaves every release possible in the others. */
function apart({ packages }: Fleet, possible: Int32Array, group: number[]): number[][] {
  const waiting = new Set(group);
  const parts: number[][] = [];
  for (const p of waiting) {
    waiting.delete(p);
    const part = [p];
    for (const q of part) { // it grows while it is walked
      for (const { to, fits } of packages[q].neighbours) {
        if (!waiting.has(to) || allFit(packages[q], packages[to], fits, possible)) continue;
        waiting.delete(to);
        part.push(to);
      }
    }
    parts.push(part);
  }
  return parts;
}

function allFit(a: Running, b: Running, fits: Fits, possible: Int32Array): boolean {
  for (let release = a.current; release < a.releases; release++) {
    if (!has(possible, a.offset, release)) continue;
    for (let w = 0; w < b.words; w++) {
      let left = possible[b.offset + w];
      if (release === a.current && w === b.current >> 5) left &= ~(1 << (b.current & 31)); // both stay
      if (left & ~fits[release * b.words + w]) return false;
    }
  }
  return true;
}
