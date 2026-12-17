// The starting policy, followed step by step as the requirements tell it, with a search through every set.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baselinePlan } from '../src/planner/baseline.ts';
import type { PlannerInput } from '../src/planner/types.ts';

type Set_ = [number, number][];

function randomFleet(pick: (n: number) => number): PlannerInput {
  const count = 2 + pick(3);
  const releases = Array.from({ length: count }, () => 2 + pick(2));
  const deployments = 1 + pick(4);
  const advisories = Array.from({ length: 1 + pick(5) }, (_, a) => {
    const pkg = pick(count);
    return {
      id: `A${a}`, pkg, ranges: [], covers: Array.from({ length: releases[pkg] }, (_, r) => r === 0 || pick(3) === 0),
      severity: 10 * pick(4), likelihood: 0, publishedDay: 0, exploitedDay: pick(4) ? null : 1,
    };
  });
  const runs = Array.from({ length: deployments }, () =>
    releases.flatMap((n, pkg) => (pick(9) ? [{ pkg, release: pick(5) ? 0 : pick(n) }] : [])));
  return {
    day: 10,
    slots: pick(7),
    packages: releases.map((n, p) => {
      const sharesSlot = pick(2) === 0;
      return {
        ecosystem: sharesSlot ? 'wren' : 'plain', name: `p${p}`, sharesSlot,
        releases: Array.from({ length: n }, (_, r) => ({
          version: `1.${r}.0`, day: 0, yanked: pick(9) === 0,
          requires: releases.flatMap((there, q) => {
            if (q === p || pick(3)) return [];
            const from = Math.min(r, there - 1);
            return [{ pkg: q, from, until: from + 1 + pick(2), capped: false }];
          }),
        })),
      };
    }),
    deployments: runs.map((of, d) => ({
      id: `d${d}`, team: 0, lastScanDay: 0, criticality: 1 + pick(3), windows: pick(6) ? [3] : [4], runs: of,
      freezes: pick(8) ? [] : [{ from: 10, until: 10 }],
    })),
    advisories,
    exposures: runs.flatMap((of, deployment) => advisories.flatMap(({ pkg, covers }, advisory) => {
      const run = of.find((r) => r.pkg === pkg);
      return run && covers[run.release] ? [{ deployment, advisory, openedDay: 0, fixBy: pick(20), acceptedUntil: pick(6) ? null : 10 + pick(3) }] : [];
    })),
    history: [],
  };
}

/** The policy of the text. Where it leaves a choice, between sets of one size, it follows `choice`. */
function follow(input: PlannerInput, choice: ReturnType<typeof baselinePlan>): { plan: typeof choice; sets: number } {
  const plan: typeof choice = [];
  const slotsOf = (upgrades: typeof choice) =>
    new Set(upgrades.map((u) => `${u.pkg} ${u.release} ${input.packages[u.pkg].sharesSlot ? '' : u.deployment}`)).size;
  const open = input.deployments.map(({ windows, freezes }) => windows.includes(3) && freezes.length === 0);
  const moved = (d: number) => new Map(plan.filter((u) => u.deployment === d).map((u) => [u.pkg, u.release]));

  /** Rule 3, for a set added to the plan. */
  const allowed = (d: number, set: Set_): boolean => {
    const moves = new Map([...moved(d), ...set]);
    const after = new Map(input.deployments[d].runs.map(({ pkg, release }) => [pkg, moves.get(pkg) ?? release]));
    const holds = [...after].every(([pkg, release]) => input.packages[pkg].releases[release].requires.every((r) =>
      (!moves.has(pkg) && !moves.has(r.pkg)) || (after.has(r.pkg) && r.from <= after.get(r.pkg)! && after.get(r.pkg)! < r.until)));
    return open[d] && holds &&
      slotsOf([...plan, ...set.map(([pkg, release]) => ({ deployment: d, pkg, release }))]) <= input.slots;
  };
  const setsOf = (d: number): Set_[] => input.deployments[d].runs.reduce<Set_[]>((sets, { pkg, release }) => {
    if (moved(d).has(pkg)) return sets;
    const newer = input.packages[pkg].releases.flatMap(({ yanked }, r): Set_ => (r > release && !yanked ? [[pkg, r]] : []));
    return sets.flatMap((set) => [set, ...newer.map((move): Set_ => [...set, move])]);
  }, [[]]);

  const weight = ({ deployment, advisory, fixBy }: PlannerInput['exposures'][number]) =>
    input.deployments[deployment].criticality * input.advisories[advisory].severity *
    (input.advisories[advisory].exploitedDay === null ? 1 : 10) * (input.day > fixBy ? 5 : 1);
  const list = input.exposures.filter(({ acceptedUntil }) => acceptedUntil === null).sort((a, b) =>
    weight(b) - weight(a) || a.deployment - b.deployment || a.advisory - b.advisory);
  const add = (d: number, set: Set_) => set.forEach(([pkg, release]) => plan.push({ deployment: d, pkg, release }));
  const closing = (x: typeof list[number], size: (n: number) => boolean) => setsOf(x.deployment).filter((set) =>
    size(set.length) && set.some(([pkg, r]) => pkg === input.advisories[x.advisory].pkg && !input.advisories[x.advisory].covers[r]) &&
    allowed(x.deployment, set));

  let sets = 0;
  for (;;) {
    let added = false;
    for (const x of list) {
      const [oldest] = closing(x, (n) => n === 1); // releases come oldest first
      if (!oldest) continue;
      add(x.deployment, oldest);
      added = true;
    }
    if (added) continue;
    const x = list.find((exposure) => closing(exposure, (n) => n > 1).length > 0);
    if (!x) return { plan, sets };
    const all = closing(x, (n) => n > 1);
    const fewest = Math.min(...all.map((set) => set.length));
    const next = choice.slice(plan.length, plan.length + fewest);
    const key = (set: Set_) => JSON.stringify([...set].sort(([a], [b]) => a - b));
    const chosen = next.every((u) => u.deployment === x.deployment) &&
      all.find((set) => set.length === fewest && key(set) === key(next.map((u) => [u.pkg, u.release])));
    assert.ok(chosen, `not one of the smallest sets for ${JSON.stringify(x)}: ${JSON.stringify(next)}`);
    plan.push(...next);
    sets++;
  }
}

test('the starting policy makes the plan of the text on random fleets', () => {
  let seed = 3;
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  let withSets = 0;
  let afterSet = 0;
  for (let round = 0; round < 4000; round++) {
    const input = randomFleet(pick);
    const upgrades = baselinePlan(input);
    const { plan, sets } = follow(input, upgrades);
    assert.deepEqual(upgrades, plan, `round ${round}`);
    if (sets > 0) withSets++;
    if (sets > 1) afterSet++;
  }
  assert.ok(withSets > 100 && afterSet > 20, `${withSets} plans with a set, ${afterSet} with several`);
});
