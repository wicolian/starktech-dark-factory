import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Query } from '../src/planner/installed.ts';
import { allowed, type Moves, type Packages } from '../src/planner/requirements.ts';
import { SetSearch } from '../src/planner/sets.ts';
import type { Requirement } from '../src/planner/types.ts';

/** `requires`, per release of a package: other package, first release that fits, first that no longer does. */
type Requires = [number, number, number][];
interface Release { requires: Requires; yanked?: boolean }

/** One deployment, and the search that its queries share. */
interface Deployment {
  packages: Packages;
  runs: Moves;
  search: SetSearch;
}

/** One that runs release `runs[p]` of package `p`, or not at all when that is null. */
function deployment(requires: Release[][], runs: (number | null)[]): Deployment {
  const packages: Packages = requires.map((releases, p) => ({
    ecosystem: 'wren', name: `p${p}`, sharesSlot: true,
    releases: releases.map(({ requires, yanked = false }, r) => ({
      version: `1.${r}.0`, day: 0, yanked, requires: requires.map(([pkg, from, until]): Requirement => ({ pkg, from, until, capped: false })),
    })),
  }));
  return {
    packages,
    runs: new Map(runs.flatMap((release, pkg) => (release === null ? [] : [[pkg, release]]))),
    search: new SetSearch(packages),
  };
}

type Asked = Query & { search: SetSearch };

function query({ runs, search }: Deployment, pkg: number, targets: number[], changes: Partial<Query> = {}): Asked {
  return { search, runs, planned: new Map(), pkg, targets, free: 100, newSlot: () => true, ...changes };
}

const joiningSets = (q: Asked) => q.search.joiningSets(q, { left: Infinity });
const joiningSet = (q: Asked) => q.search.joiningSet(q);
const text = (moves: Moves) => [...moves].sort(([a], [b]) => a - b).map(([p, r]) => `${p}>${r}`).join(' ');
const all = (q: Asked) => [...joiningSets(q)].map(text);
const free: Release = { requires: [] };

// Package 0 is api, 1 is libz, 2 is worker, as in the example of the requirements.
const clients = () => deployment([
  [{ requires: [[1, 0, 1]] }, { requires: [[1, 1, 3]] }],
  [free, free, free],
  [{ requires: [[1, 0, 1]] }, { requires: [[1, 1, 2]] }],
], [0, 0, 0]);

test('the example of the requirements: three upgrades or none', () => {
  assert.deepEqual(all(query(clients(), 1, [1, 2])), ['0>1 1>1 2>1']);
  assert.equal(joiningSet(query(clients(), 1, [1, 2], { free: 2 })), null);
  assert.equal(joiningSet(query(clients(), 1, [2])), null, 'the worker does not work with libz 2.0.0');
});

test('an upgrade that breaks nothing goes alone, in the order of the targets', () => {
  const alone = deployment([[free, free, free], [free, free]], [0, 0]);
  assert.deepEqual(all(query(alone, 0, [2, 1])), ['0>2', '0>1']);
});

test('only newer releases that are not yanked count', () => {
  const of = deployment([[free, free, free], [{ requires: [[0, 0, 2]] }, { requires: [], yanked: true }]], [1, 0]);
  assert.deepEqual(all(query(of, 0, [0, 1])), []);
  assert.deepEqual(all(query(of, 0, [2])), [], 'only the yanked release would let package 0 move');
});

test('a required package that does not run, or has no release, never holds', () => {
  const of = deployment([[free, { requires: [[1, 0, 9]] }, { requires: [[-1, 0, 9]] }, free], [free]], [0, null]);
  assert.deepEqual(all(query(of, 0, [1, 2, 3])), ['0>3']);
  assert.deepEqual(all(query(of, 1, [0])), []);
  assert.equal(allowed(of.packages, of.runs, new Map([[0, 1]])), false);
});

test('a requirement broken already blocks only the packages it is about', () => {
  const of = deployment([[{ requires: [[1, 1, 2]] }, free], [free, free], [free, free]], [0, 0, 0]);
  assert.deepEqual(all(query(of, 2, [1])), ['2>1']);
  assert.deepEqual(all(query(of, 0, [1])), ['0>1'], 'the new release dropped the requirement');
  assert.deepEqual(all(query(of, 1, [1])), ['1>1'], 'the move mends it');
});

test('packages that require each other move together', () => {
  const both = [[1, 0, 1], [0, 0, 1], [1, 1, 2], [0, 1, 2]] as const;
  const of = deployment([
    [{ requires: [[...both[0]]] }, { requires: [[...both[2]]] }],
    [{ requires: [[...both[1]]] }, { requires: [[...both[3]]] }],
  ], [0, 0]);
  assert.deepEqual(all(query(of, 0, [1])), ['0>1 1>1']);
});

test('a slot that the plan has already costs nothing, so a longer set can be the one that fits', () => {
  // Package 0 moves with package 1, or with packages 2 and 3, which have their slots.
  const of = deployment([
    [free, { requires: [[1, 1, 2]] }, { requires: [[2, 1, 2], [3, 1, 2]] }],
    [free, free], [free, free], [free, free],
  ], [0, 0, 0, 0]);
  assert.deepEqual(all(query(of, 0, [1, 2])), ['0>1 1>1', '0>2 2>1 3>1']);
  const newSlot = (pkg: number) => pkg < 2;
  assert.deepEqual(all(query(of, 0, [1, 2], { free: 1, newSlot })), ['0>2 2>1 3>1']);
  assert.deepEqual(all(query(of, 0, [1, 2], { free: 0, newSlot })), []);
});

test('upgrades already in the plan stay as they are, and count for the requirements', () => {
  const of = clients();
  const planned = new Map([[0, 1], [1, 1], [2, 1]]);
  assert.deepEqual(all(query(of, 1, [1, 2], { planned })), []);
  const pair = deployment([[free, { requires: [[1, 1, 2]] }, free], [free, free, free]], [0, 0]);
  assert.deepEqual(all(query(pair, 0, [1, 2], { planned: new Map([[1, 1]]) })), ['0>1', '0>2']);
  assert.deepEqual(all(query(pair, 0, [1, 2], { planned: new Map([[1, 2]]) })), ['0>2']);
});

test('a plan that grows is seen by the next query', () => {
  const pair = deployment([[free, { requires: [[1, 1, 2]] }, free], [free, free, free]], [0, 0]);
  assert.deepEqual(all(query(pair, 0, [1, 2])), ['0>2', '0>1 1>1']);
  assert.deepEqual(all(query(pair, 0, [1, 2], { planned: new Map([[1, 1]]) })), ['0>1', '0>2']);
  assert.deepEqual(all(query(pair, 0, [1, 2], { planned: new Map([[1, 2]]) })), ['0>2']);
});

test('of two releases that fit alike, the one with a slot leaves room for the rest of the set', () => {
  // Package 0 needs 1 and 2. Package 2 then needs 3 or 4, which takes the only free slot.
  const of = deployment([
    [free, { requires: [[1, 1, 3], [2, 1, 3]] }],
    [free, free, free],
    [free, { requires: [[3, 1, 2]] }, { requires: [[4, 1, 2]] }],
    [free, free], [free, free],
  ], [0, 0, 0, 0, 0]);
  const newSlot = (pkg: number, release: number) => pkg > 2 || (pkg === 1 && release === 1);
  assert.deepEqual(text(joiningSet(query(of, 0, [1], { free: 1, newSlot }))!), '0>1 1>2 2>1 3>1');
});

// Against a search through every set.

function* everySet(of: Deployment, planned: Moves): Iterable<Map<number, number>> {
  const runs = [...of.runs];
  function* from(index: number, moves: [number, number][]): Iterable<Map<number, number>> {
    if (index === runs.length) return yield new Map(moves);
    yield* from(index + 1, moves);
    const [pkg, release] = runs[index];
    if (planned.has(pkg)) return;
    for (let r = release + 1; r < of.packages[pkg].releases.length; r++) {
      if (!of.packages[pkg].releases[r].yanked) yield* from(index + 1, [...moves, [pkg, r]]);
    }
  }
  yield* from(0, []);
}

/** Rule 3's third sentence, word for word. */
function holds(of: Deployment, moves: Moves): boolean {
  const version = new Map([...of.runs, ...moves]);
  return [...of.runs.keys()].every((pkg) => of.packages[pkg].releases[version.get(pkg)!].requires.every((r) => {
    const concerns = moves.has(pkg) || moves.has(r.pkg);
    const runsAt = version.get(r.pkg) ?? NaN;
    return !concerns || (r.from <= runsAt && runsAt < r.until);
  }));
}

test('finds every smallest set, and only those, on random deployments', () => {
  let seed = 11;
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const seen = { none: 0, alone: 0, together: 0, three: 0, beside: 0 };
  for (let round = 0; round < 10_000; round++) {
    const size = 2 + pick(4);
    const density = 1 + pick(4);
    const counts = Array.from({ length: size }, () => (pick(5) ? 2 + pick(3) : 1));
    const of = deployment(
      counts.map((count, p) => Array.from({ length: count }, () => ({
        yanked: pick(8) === 0,
        requires: counts.flatMap((there, q): Requires => {
          if (q === p || pick(6) >= density) return [];
          if (pick(20) === 0) return [[-1, 0, 0]];
          const from = pick(there);
          return [[q, from, pick(3) ? from + 1 + pick(there) : Infinity]];
        }),
      }))),
      counts.map((count) => (pick(15) ? (pick(4) ? 0 : pick(count)) : null)),
    );
    const legal = [...everySet(of, new Map())].filter((set) => holds(of, set));
    for (const set of everySet(of, new Map())) if (set.size < 3) assert.equal(allowed(of.packages, of.runs, set), holds(of, set));

    const planned = pick(2) ? legal[pick(legal.length)] : new Map<number, number>();
    const pkg = pick(size);
    const targets = counts.flatMap((_, r) => (pick(5) ? [r] : [])).sort(() => pick(3) - 1);
    const paid = new Set(Array.from({ length: pick(6) }, () => `${pick(size)}/${pick(4)}`));
    const newSlot = (p: number, r: number) => !paid.has(`${p}/${r}`);
    const slots = pick(5);
    const q = query(of, pkg, targets, { planned, free: slots, newSlot });

    const joining = [...everySet(of, planned)].filter((set) =>
      targets.includes(set.get(pkg) ?? -1) && holds(of, new Map([...planned, ...set])) &&
      [...set].filter(([p, r]) => newSlot(p, r)).length <= slots);
    const inside = (a: Moves, b: Moves) => a.size < b.size && [...a].every(([p, r]) => b.get(p) === r);
    const smallest = joining.filter((set) => !joining.some((other) => inside(other, set)));

    const found = [...joiningSets(q)];
    assert.deepEqual(found.map(text).sort(), smallest.map(text).sort(), JSON.stringify({ round, pkg, targets, slots }));
    const rank = (set: Moves) => set.size * 100 + targets.indexOf(set.get(pkg)!);
    assert.deepEqual(found.map(rank), found.map(rank).sort((a, b) => a - b), 'fewest first, then by target');
    const first = joiningSet(q);
    assert.equal(first === null, found.length === 0);
    if (first) assert.ok(found.map(text).includes(text(first)) && rank(first) === rank(found[0]));
    const any = of.search.anySet(q);
    assert.equal(any === null, joining.length === 0, 'anySet finds one exactly when there is one');
    if (any) assert.ok(joining.some((set) => text(set) === text(any)), text(any));
    if (found.length === 0) seen.none++;
    else if (found[0].size === 1) seen.alone++;
    else seen.together++;
    if (found.some((set) => set.size > 2)) seen.three++;
    if (planned.size > 0 && found.length > 0) seen.beside++;
  }
  for (const [what, times] of Object.entries(seen)) assert.ok(times > 100, `${what}: ${times}`);
});
