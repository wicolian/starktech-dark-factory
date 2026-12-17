import {
  afterPlanned, has, moveTo, movesLeft, narrow, slotCosts,
  type Installed, type Node, type Query, type SlotCost, type Steps,
} from './installed.ts';
import type { Moves } from './requirements.ts';

// The search for the fewest upgrades. A package that can no longer stay has to move, so the search
// tries its releases one by one. When every package left can stay, the moves made so far are a
// set, and a minimal one: each move was forced by the others.

/**
 * The sets that answer the query: fewest upgrades first, then in the order of the targets. Each
 * comes once, and has no upgrade it could do without. With `onlyFirst` the first is as good, and
 * some of the others are left out. Ends early once the steps are used up.
 */
export function* fewestFirst(installed: Installed, query: Query, onlyFirst: boolean, steps: Steps): Iterable<Moves> {
  const { planned, pkg, targets, free } = query;
  const start = afterPlanned(installed, planned);
  const wanted = installed.indexOf.get(pkg);
  if (!start || wanted === undefined || planned.has(pkg) || steps.left <= 0) return;

  const costOf = slotCosts(query, installed, start);
  // Without a free slot most releases go at once, before the targets are tried one by one.
  const { current, offset } = installed.packages[wanted];
  const affordable = targets.filter(
    (release) => release > current && has(start.possible, offset, release) && costOf(wanted, release) <= free,
  );
  const before = { possible: start.possible.slice(), decided: start.decided };
  if (affordable.length === 0 || !settle(installed, before, free, costOf)) return;
  const tried = affordable.filter((release) => has(before.possible, offset, release));
  steps.left -= Math.max(0, tried.length - 1) * installed.releases; // the first one counts below
  const starts = tried
    .map((release) => moveTo(installed, before, wanted, release))
    .filter((node) => node !== null)
    .reverse(); // the stack gives back the last one first

  // Sets of one size at a time. A branch that needs more upgrades says how many, for a later round.
  let size = 1;
  while (size < Infinity) {
    let next = Infinity;
    const stack = [...starts];
    for (let node = stack.pop(); node; node = stack.pop()) {
      if (steps.left <= 0) return;
      steps.left -= installed.releases;
      const needed = settle(installed, node, free, costOf);
      if (needed === null) continue;
      const { upgrades, undecided } = needed;
      if (upgrades > size) {
        next = Math.min(next, upgrades);
      } else if (undecided >= 0) {
        let releases = movesLeft(installed.packages[undecided], node.possible);
        if (onlyFirst) releases = withoutPointless(installed, node, undecided, releases, costOf);
        for (const release of releases.reverse()) {
          const longer = moveTo(installed, node, undecided, release);
          if (longer) stack.push(longer);
        }
      } else if (upgrades === size) {
        yield movesOf(installed, node, start);
      }
    }
    size = next;
  }
}

function movesOf({ packages }: Installed, { possible, decided }: Node, start: Node): Moves {
  const moves = new Map<number, number>();
  packages.forEach((running, p) => {
    if (decided[p] && !start.decided[p]) moves.set(running.pkg, movesLeft(running, possible)[0]);
  });
  return moves;
}

/**
 * Leaves out each release that another one can replace in every set: the other one takes no more
 * slots, and goes with all that it goes with.
 */
function withoutPointless(
  { packages }: Installed,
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
  installed: Installed,
  { possible, decided }: Node,
  free: number,
  costOf: SlotCost,
): { upgrades: number; undecided: number } | null {
  const { packages } = installed;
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
    if (!narrow(installed, possible, changed)) return null;
  }
}
