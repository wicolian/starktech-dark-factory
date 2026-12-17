import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Query } from '../src/planner/installed.ts';
import { LIMITS } from '../src/planner/limits.ts';
import type { Moves } from '../src/planner/requirements.ts';
import { SetSearch } from '../src/planner/sets.ts';
import type { PlannerInput } from '../src/planner/types.ts';

// A plan grows over several deployments, which share what was worked out for equal ones. Each answer is
// compared with every combination of releases.

const DEPLOYMENTS = 3;
const QUESTIONS = 25; // per plan

let seed = 0;
const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;

function randomInput(): PlannerInput {
  const density = 1 + pick(4);
  const counts = Array.from({ length: 3 + pick(3) }, () => 2 + pick(3));
  const packages = counts.map((count, p): PlannerInput['packages'][number] => ({
    ecosystem: 'wren', name: `p${p}`, sharesSlot: pick(4) > 0,
    releases: Array.from({ length: count }, (_, r) => ({
      version: `1.${r}.0`, day: 0, yanked: pick(8) === 0,
      requires: counts.flatMap((there, q) => {
        if (q === p || pick(7) >= density) return [];
        const from = pick(there);
        return [{ pkg: q, from, until: pick(3) ? from + 1 + pick(there) : Infinity, capped: false }];
      }),
    })),
  }));
  const runs = () => counts.map((count, pkg) => ({ pkg, release: pick(4) ? 0 : pick(count) }));
  const usual = runs();
  const deployments = Array.from({ length: DEPLOYMENTS }, (_, d) => ({
    id: `d${d}`, team: 0, lastScanDay: 0, criticality: 1, windows: [0], freezes: [],
    runs: d === 2 && pick(2) ? runs() : usual.map((run) => ({ ...run })),
  }));
  return { day: 0, slots: 1 + pick(8), packages, deployments, advisories: [], exposures: [], history: [] };
}

/** The rules for a set that joins a plan, written without the planner's own search. */
class Model {
  readonly input: PlannerInput;
  readonly slots = new Set<string>();
  readonly moves: Map<number, number>[];
  readonly runs: Moves[];
  readonly search: SetSearch;

  constructor(input: PlannerInput, limits: typeof LIMITS.fill) {
    this.input = input;
    this.runs = input.deployments.map(({ runs }) => new Map(runs.map(({ pkg, release }) => [pkg, release])));
    this.search = new SetSearch(input.packages, limits);
    this.moves = input.deployments.map(() => new Map());
  }

  #slot(d: number, pkg: number, release: number): string {
    return this.input.packages[pkg].sharesSlot ? `${pkg}/${release}` : `${pkg}/${release}/${d}`;
  }

  add(d: number, set: Moves): void {
    for (const [pkg, release] of set) {
      this.moves[d].set(pkg, release);
      this.slots.add(this.#slot(d, pkg, release));
    }
  }

  question(d: number, pkg: number, targets: number[]): Query {
    return {
      runs: this.runs[d], planned: this.moves[d], pkg, targets,
      free: this.input.slots - this.slots.size,
      newSlot: (p, r) => !this.slots.has(this.#slot(d, p, r)),
    };
  }

  mayJoin({ runs, planned, pkg, targets, free, newSlot }: Query, set: Moves): boolean {
    const { packages } = this.input;
    if (!targets.includes(set.get(pkg) ?? -1) || [...set.keys()].some((p) => planned.has(p))) return false;
    if ([...set].filter(([p, r]) => newSlot(p, r)).length > free) return false;
    const moved = new Map([...planned, ...set]);
    const after = new Map([...runs, ...moved]);
    return [...after].every(([p, r]) => packages[p].releases[r].requires.every((q) => (
      !(moved.has(p) || moved.has(q.pkg)) || (after.get(q.pkg)! >= q.from && after.get(q.pkg)! < q.until)
    )));
  }

  exists(query: Query, index = 0, set: Map<number, number> = new Map()): boolean {
    const { packages } = this.input;
    if (index === query.runs.size) return this.mayJoin(query, set);
    const [pkg, release] = [...query.runs][index];
    if (this.exists(query, index + 1, set)) return true;
    if (query.planned.has(pkg)) return false;
    return packages[pkg].releases.some(({ yanked }, r) => (
      r > release && !yanked && this.exists(query, index + 1, new Map([...set, [pkg, r]]))
    ));
  }
}

/** Asks questions of random plans, whose search has these limits, and adds most of the sets it gets. */
function growPlans(plans: number, changed: Partial<typeof LIMITS.fill>, check: (model: Model, query: Query) => Moves | null): void {
  const limits = { ...LIMITS.fill, ...changed };
  seed = 23;
  for (let round = 0; round < plans; round++) {
    const model = new Model(randomInput(), limits);
    const { packages, deployments } = model.input;
    for (let n = 0; n < QUESTIONS; n++) {
      const d = pick(DEPLOYMENTS);
      const { pkg, release } = deployments[d].runs[pick(packages.length)];
      const targets = packages[pkg].releases.flatMap(({ yanked }, r) => (r > release && !yanked && pick(5) ? [r] : [])).reverse();
      if (model.moves[d].has(pkg) || targets.length === 0) continue;
      const set = check(model, model.question(d, pkg, targets));
      if (set && pick(3)) model.add(d, set);
    }
  }
}

function assertExact(model: Model, query: Query, set: Moves | null): void {
  if (set) assert.ok(model.mayJoin(query, set), `${[...set]} may not join`);
  else assert.ok(!model.exists(query), 'there is a set');
}

test('every answer is right while a plan grows over deployments that share answers', () => {
  growPlans(1500, {}, (model, query) => {
    const set = pick(2) ? model.search.anySet(query) : model.search.joiningSet(query);
    assertExact(model, query, set);
    return set;
  });
});

/** The set with the fewest upgrades, from a search that knows of no earlier question. */
function smallest(model: Model, query: Query, steps = Infinity): Moves | undefined {
  const [set] = new SetSearch(model.input.packages).joiningSets(query, { left: steps });
  return set;
}

test('past the bound for the fewest upgrades, any set that may join is the answer', () => {
  let longer = 0;
  growPlans(500, { fewestStepsEach: 0 }, (model, query) => {
    const set = model.search.joiningSet(query);
    assertExact(model, query, set);
    if (set && set.size > smallest(model, query)!.size) longer++;
    return set;
  });
  assert.ok(longer > 0, 'the search for the fewest went on past its bound');
});

test('past the bound for any set, only what the search for the fewest can find is an answer', () => {
  const each = 60;
  let unknown = 0;
  growPlans(6000, { fewestStepsEach: each, fewestSteps: 1e9, anySteps: 60 }, (model, query) => {
    if (pick(2)) model.search.anySet(query);
    const set = model.search.joiningSet(query);
    if (set) assert.ok(model.mayJoin(query, set));
    else if (model.exists(query)) {
      unknown++;
      // Nothing learned from a search that was cut short may hide a set that is easy to find.
      assert.equal(smallest(model, query, each), undefined, 'a set within reach was not found');
    }
    return set;
  });
  assert.ok(unknown > 0, 'the bound was never reached');
});
