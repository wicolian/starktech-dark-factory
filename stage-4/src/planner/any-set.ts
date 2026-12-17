import {
  add, afterPlanned, drop, has, movesLeft, narrow, slotCosts,
  type Installed, type Node, type Query, type Running, type SlotCost, type Steps,
} from './installed.ts';
import { kept, type Fits, type Moves } from './requirements.ts';

/**
 * Finds a set of upgrades that may join the plan, of any size, or null when there is none. It is
 * much quicker than the search for the fewest: packages that do not bear on each other are solved
 * apart, so a group without an answer fails once, and not once for every way to solve the others.
 * It reuses its answers, so its questions have to belong to one plan that only grows.
 */
export class AnySetSearch {
  readonly #known = new Map<Installed, Known>();
  readonly #steps: Steps;

  /** The steps are for all questions. Beyond them the answer is "none found". */
  constructor(steps: number) {
    this.#steps = { left: steps };
  }

  find(installed: Installed, query: Query): Moves | null {
    const { planned, pkg, targets, free } = query;
    const steps = this.#steps;
    const known = this.#knownFor(installed);
    const start = afterPlanned(installed, planned);
    const wanted = installed.indexOf.get(pkg);
    if (!start || wanted === undefined || planned.has(pkg)) return null;
    const solver = { installed, start, costOf: slotCosts(query, installed, start), steps };
    const everyPackage = installed.packages.map((_, p) => p);

    const question = questionOf(query);
    let answer = known.answers.get(question);
    if (answer === undefined) {
      if (steps.left <= 0) return null;
      const possible = onlyTargets(installed, start.possible, wanted, targets);
      answer = possible && solve(solver, possible, everyPackage, Infinity, true);
      if (!answer && steps.left <= 0) return null; // cut short, so not known
      known.answers.set(question, answer);
    }
    if (answer && slotsFor(answer, solver.costOf) > free) {
      const left = tightFor(known, planned, free) ?? start.possible.slice();
      known.tight = { planned: textOf(planned), free, possible: left };
      const possible = onlyTargets(installed, left, wanted, targets);
      answer = possible && solve(solver, possible, everyPackage, free, true);
      if (!answer && steps.left > 0) {
        // No set has one of these releases, whichever package the next question is about.
        const { offset, current } = installed.packages[wanted];
        for (const release of targets) if (release > current) drop(left, offset, release);
        narrow(installed, left, [wanted]);
      }
    }
    return answer && new Map([...answer].map(([p, release]) => [installed.packages[p].pkg, release]));
  }

  /** Whether an earlier question showed that there is no set. */
  knownNone(installed: Installed, query: Query): boolean {
    const { planned, pkg, targets, free } = query;
    const known = this.#knownFor(installed);
    const wanted = installed.indexOf.get(pkg);
    if (wanted === undefined || known.answers.get(questionOf(query)) === null) return true;
    const left = tightFor(known, planned, free);
    return left !== null && !targets.some((release) => has(left, installed.packages[wanted].offset, release));
  }

  #knownFor(installed: Installed): Known {
    return kept(this.#known, installed, () => ({ answers: new Map(), tight: null }));
  }
}

/** What earlier questions showed about one deployment, or about several that run the same releases. */
interface Known {
  /** What was found without a slot limit, by question. */
  answers: Map<string, Choice | null>;
  /** The releases that a set may still have within the slots of the last question, and those slots. */
  tight: { planned: string; free: number; possible: Int32Array } | null;
}

const textOf = (moves: Moves) => [...moves].join(' ');
const questionOf = ({ planned, pkg, targets }: Query) => `${textOf(planned)}|${pkg}|${targets.join(' ')}`;

/**
 * What an earlier question with as many free slots or more has left. It still holds: a slot that
 * the plan took elsewhere since then saves a set one slot at most, and is one less to take.
 */
function tightFor({ tight }: Known, planned: Moves, free: number): Int32Array | null {
  return tight && tight.free >= free && tight.planned === textOf(planned) ? tight.possible : null;
}

/** A release for each package that moves, by its place in `Installed.packages`. */
type Choice = Map<number, number>;

interface Solver {
  installed: Installed;
  /** Its decided packages are the planned ones. */
  start: Node;
  costOf: SlotCost;
  steps: Steps;
}

const slotsFor = (choice: Choice, costOf: SlotCost) => [...choice].reduce((sum, [p, release]) => sum + costOf(p, release), 0);

/** What is left when the wanted package has to move to one of the targets. */
function onlyTargets(installed: Installed, left: Int32Array, wanted: number, targets: readonly number[]): Int32Array | null {
  const { offset, words, current } = installed.packages[wanted];
  const possible = left.slice();
  possible.fill(0, offset, offset + words);
  for (const release of targets) {
    if (release > current && has(left, offset, release)) add(possible, offset, release);
  }
  return narrow(installed, possible, [wanted]) ? possible : null;
}

/**
 * Releases for those of the `group` that have to move, in at most `free` slots, or null. The first
 * ones found, or those that take the fewest slots. `possible` is narrowed already.
 */
function solve(solver: Solver, possible: Int32Array, group: number[], free: number, first: boolean): Choice | null {
  const { installed, start, costOf, steps } = solver;
  const choice: Choice = new Map();
  const open: number[] = [];
  /** The fewest slots each package that has to move may take. */
  const least = new Map<number, number>();
  let room = free;
  for (const p of group) {
    const running = installed.packages[p];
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

  const parts = apart(installed, possible, open).filter((part) => part.some((p) => least.has(p)));
  for (const [i, part] of parts.entries()) {
    const needed = part.reduce((sum, p) => sum + (least.get(p) ?? 0), 0);
    const any = first && (room === Infinity || i === parts.length - 1);
    let found: Choice | null = null;
    let slots = room + needed;
    // The package with the fewest releases left shows soonest that there is no way.
    const p = part
      .filter((q) => least.has(q))
      .reduce((a, b) => (count(installed, possible, b) < count(installed, possible, a) ? b : a));
    const releases = movesLeft(installed.packages[p], possible).sort((a, b) => costOf(p, a) - costOf(p, b));
    for (const release of releases) {
      if (steps.left <= 0) break;
      steps.left -= installed.releases;
      const next = possible.slice();
      const { offset, words } = installed.packages[p];
      next.fill(0, offset, offset + words);
      add(next, offset, release);
      const rest = narrow(installed, next, [p]) ? solve(solver, next, part, slots, any) : null;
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

const count = (installed: Installed, possible: Int32Array, p: number) => movesLeft(installed.packages[p], possible).length;

/** The packages in groups: what is chosen in one leaves every release possible in the others. */
function apart({ packages }: Installed, possible: Int32Array, group: number[]): number[][] {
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
