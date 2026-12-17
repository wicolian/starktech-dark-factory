import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baselinePlan } from '../src/planner/baseline.ts';
import { policyPlan } from '../src/planner/policy.ts';
import { feedRecord, fixWait } from '../src/planner/record.ts';
import type { PlannerInput } from '../src/planner/types.ts';

function advisory(id: string, covers: boolean[], severity: number): PlannerInput['advisories'][number] {
  return { id, pkg: 0, ranges: [], covers, severity, likelihood: 0, publishedDay: 0, exploitedDay: null };
}

/** Two deployments run release 0 of a package with three releases. */
function fleet(): PlannerInput {
  return {
    day: 7,
    slots: 10,
    packages: [
      {
        ecosystem: 'plain',
        name: 'libz',
        sharesSlot: false,
        releases: ['1.0.0', '1.1.0', '1.2.0'].map((version) => ({ version, day: 0, yanked: false })),
      },
    ],
    deployments: [
      { id: 'd1', criticality: 1, windows: [0], runs: [{ pkg: 0, release: 0 }], freezes: [] },
      { id: 'd2', criticality: 1, windows: [0], runs: [{ pkg: 0, release: 0 }], freezes: [] },
    ],
    advisories: [advisory('A1', [true, false, true], 50), advisory('A2', [true, true, false], 60)],
    exposures: [
      { deployment: 0, advisory: 0, openedDay: 0, fixBy: 90 },
      { deployment: 0, advisory: 1, openedDay: 0, fixBy: 90 },
      { deployment: 1, advisory: 0, openedDay: 0, fixBy: 90 },
    ],
    history: [],
  };
}

test('baseline takes the heaviest exposure and the oldest version that closes it', () => {
  assert.deepEqual(baselinePlan(fleet()), [
    { deployment: 0, pkg: 0, release: 2 },
    { deployment: 1, pkg: 0, release: 1 },
  ]);
});

test('baseline weighs exploited and overdue exposures higher', () => {
  const input = fleet();
  input.slots = 1;
  input.exposures[2].fixBy = 6;
  assert.deepEqual(baselinePlan(input), [{ deployment: 1, pkg: 0, release: 1 }]);
  input.exposures[2].fixBy = 7;
  assert.equal(baselinePlan(input)[0].deployment, 0);
  input.advisories[1].severity = 10;
  input.advisories[0].exploitedDay = 7;
  assert.deepEqual(baselinePlan(input), [{ deployment: 0, pkg: 0, release: 1 }]);
});

test('baseline skips closed windows and exposures no newer release closes', () => {
  const input = fleet();
  input.deployments[0].windows = [1];
  input.advisories[0].covers = [true, true, true];
  assert.deepEqual(baselinePlan(input), []);
});

test('policy closes every exposure of a package with one upgrade when a version allows it', () => {
  const input = fleet();
  input.advisories[0].covers = [true, true, false];
  input.advisories[1].covers = [true, false, false];
  input.slots = 1;
  assert.deepEqual(policyPlan(input), [{ deployment: 0, pkg: 0, release: 2 }]);
});

test('policy fills the slots while an upgrade would close something, even at a net loss', () => {
  const input = fleet();
  input.exposures = [0, 1].map((deployment) => ({ deployment, advisory: 0, openedDay: 0, fixBy: 90 }));
  input.advisories[0].covers = [true, false, false];
  input.advisories[1].covers = [false, true, true];
  assert.equal(policyPlan(input).length, 2);
  input.slots = 0;
  assert.deepEqual(policyPlan(input), []);
});

test('policy keeps to open windows and newer versions', () => {
  const input = fleet();
  input.deployments[0].windows = [1];
  input.deployments[1].runs[0].release = 2;
  assert.deepEqual(policyPlan(input), []);
});

test('policy gives a scarce slot to the deployment whose next window is far', () => {
  const input = fleet();
  input.advisories = [advisory('A1', [true, true, false], 50)];
  input.exposures = [0, 1].map((deployment) => ({ deployment, advisory: 0, openedDay: 0, fixBy: 90 }));
  input.deployments[0].windows = [0, 1, 2, 3, 4, 5, 6];
  input.slots = 1;
  assert.deepEqual(policyPlan(input), [{ deployment: 1, pkg: 0, release: 2 }]);
});

test('policy lets an upgrade wait when a named fix is about to be released', () => {
  const input = fleet();
  input.slots = 1;
  for (const deployment of input.deployments) deployment.windows = [0, 1, 2, 3, 4, 5, 6];
  input.packages.push({ ...input.packages[0], name: 'libq', releases: input.packages[0].releases.slice(0, 2) });
  input.deployments[1].runs = [{ pkg: 1, release: 0 }];
  const awaited: PlannerInput['advisories'][number] = { ...advisory('A2', [true, true, true], 80), publishedDay: 6 };
  awaited.ranges = [{ introduced: '1.0.0', fixed: '1.2.1' }];
  input.advisories = [advisory('A1', [true, true, false], 68), awaited, { ...advisory('A3', [true, false], 50), pkg: 1 }];
  input.exposures = [
    { deployment: 0, advisory: 0, openedDay: 0, fixBy: 90 },
    { deployment: 0, advisory: 1, openedDay: 6, fixBy: 36 },
    { deployment: 1, advisory: 2, openedDay: 0, fixBy: 90 },
  ];
  assert.equal(policyPlan(input)[0].deployment, 1);
  awaited.ranges = [{ introduced: '1.0.0', fixed: null }];
  assert.equal(policyPlan(input)[0].deployment, 0);
});

test('policy upgrades every deployment with an exposure to close in the slot they share', () => {
  const input = fleet();
  input.packages[0].sharesSlot = true;
  input.slots = 1;
  input.advisories = [advisory('A1', [true, false, false], 50), advisory('A2', [false, true, false], 20)];
  input.exposures = [{ deployment: 0, advisory: 0, openedDay: 0, fixBy: 90 }];
  input.deployments.push(
    { id: 'd3', criticality: 1, windows: [0], runs: [{ pkg: 0, release: 1 }], freezes: [] },
    { id: 'd4', criticality: 1, windows: [0], runs: [{ pkg: 0, release: 2 }], freezes: [] },
    { id: 'd5', criticality: 5, windows: [0], runs: [{ pkg: 0, release: 1 }], freezes: [{ from: 7, until: 7 }] },
  );
  assert.deepEqual(policyPlan(input), [0, 1, 2].map((deployment) => ({ deployment, pkg: 0, release: 2 })));
  input.packages[0].releases[2].yanked = true;
  assert.deepEqual(policyPlan(input), [0, 1].map((deployment) => ({ deployment, pkg: 0, release: 1 })));
});

test('policy gives a scarce slot to the deployment that is about to be frozen', () => {
  const input = fleet();
  input.advisories = [advisory('A1', [true, true, false], 50)];
  input.exposures = [0, 1].map((deployment) => ({ deployment, advisory: 0, openedDay: 0, fixBy: 90 }));
  for (const deployment of input.deployments) deployment.windows = [0, 1, 2, 3, 4, 5, 6];
  input.deployments[1].freezes = [{ from: 8, until: 20 }];
  input.slots = 1;
  assert.deepEqual(policyPlan(input), [{ deployment: 1, pkg: 0, release: 2 }]);
});

/** Throws when a plan breaks rule 3 or 4, with slots counted as in "Plans" of stage 2. */
function checkRules(input: PlannerInput, upgrades: ReturnType<typeof baselinePlan>): void {
  const open = input.deployments.map(
    (d) => d.windows.includes(input.day % 7) && !d.freezes.some((f) => f.from <= input.day && input.day <= f.until),
  );
  const touched = new Set(upgrades.map((u) => `${u.deployment}/${u.pkg}`));
  assert.equal(touched.size, upgrades.length);
  const taken = new Set(upgrades.map((u, i) => `${u.pkg}/${u.release}/${input.packages[u.pkg].sharesSlot ? '' : i}`)).size;
  assert.ok(taken <= input.slots, `${taken} of ${input.slots} slots`);
  for (const u of upgrades) {
    assert.ok(open[u.deployment]);
    assert.ok(u.release > input.deployments[u.deployment].runs.find((r) => r.pkg === u.pkg)!.release);
    assert.equal(input.packages[u.pkg].releases[u.release].yanked, false);
  }
  if (taken === input.slots) return;
  for (const { deployment, advisory: index } of input.exposures) {
    const { pkg, covers } = input.advisories[index];
    const current = input.deployments[deployment].runs.find((r) => r.pkg === pkg)!.release;
    const closes = covers.some((covered, r) => r > current && !covered && !input.packages[pkg].releases[r].yanked);
    assert.ok(!open[deployment] || touched.has(`${deployment}/${pkg}`) || !closes, 'rule 4');
  }
}

function randomFleet(pick: (n: number) => number): PlannerInput {
  const ecosystems = ['plain', 'wren', 'heron', 'crane'] as const;
  const packages = Array.from({ length: 3 }, (_, p) => {
    const ecosystem = ecosystems[pick(4)];
    return {
      ecosystem,
      name: `p${p}`,
      sharesSlot: ecosystem !== 'plain',
      releases: Array.from({ length: 1 + pick(5) }, (_, r) => ({ version: `1.${r}.0`, day: 0, yanked: pick(4) === 0 })),
    };
  });
  const day = 7 + pick(7);
  const deployments = Array.from({ length: 6 }, (_, d) => ({
    id: `d${d}`,
    criticality: 1 + pick(5),
    windows: [pick(7), 7, pick(7)].filter((w, i, all) => w < 7 && all.indexOf(w) === i),
    runs: packages.map((p, pkg) => ({ pkg, release: pick(p.releases.length) })),
    freezes: pick(3) ? [] : [{ from: day + pick(3) - 1, until: day + 2 }],
  }));
  const advisories = Array.from({ length: pick(8) }, (_, a) => {
    const pkg = pick(3);
    const covers = packages[pkg].releases.map(() => pick(2) === 0);
    return { ...advisory(`A${a}`, covers, pick(101)), pkg, likelihood: pick(1001), publishedDay: pick(7) };
  });
  const exposures = deployments.flatMap((d, deployment) =>
    advisories.flatMap((a, index) =>
      a.covers[d.runs[a.pkg].release] ? [{ deployment, advisory: index, openedDay: 0, fixBy: pick(30) }] : [],
    ),
  );
  return { day, slots: pick(8), packages, deployments, advisories, exposures, history: [] };
}

test('plans keep rules 3 and 4 on random fleets, and every upgrade closes an exposure', () => {
  let seed = 42;
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 1000; round++) {
    const input = randomFleet(pick);
    for (const choose of [baselinePlan, policyPlan]) {
      const upgrades = choose(input);
      checkRules(input, upgrades);
      assert.deepEqual(choose(input), upgrades);
      for (const u of upgrades) {
        const current = input.deployments[u.deployment].runs.find((r) => r.pkg === u.pkg)!.release;
        assert.ok(input.advisories.some((a) => a.pkg === u.pkg && a.covers[current] && !a.covers[u.release]));
      }
    }
  }
});

test('baseline shares slots and passes over an exposure whose version no longer fits', () => {
  const input = fleet();
  input.packages[0].sharesSlot = true;
  input.slots = 1;
  // d1's heaviest exposure takes release 2; d2's oldest fix is release 1, so release 2 only if it closes A1.
  assert.deepEqual(baselinePlan(input), [{ deployment: 0, pkg: 0, release: 2 }]);
  input.advisories[0].covers = [true, false, false];
  assert.deepEqual(baselinePlan(input), [
    { deployment: 0, pkg: 0, release: 2 },
    { deployment: 1, pkg: 0, release: 2 },
  ]);
  input.packages[0].releases[2].yanked = true;
  assert.deepEqual(baselinePlan(input), [
    { deployment: 0, pkg: 0, release: 1 },
    { deployment: 1, pkg: 0, release: 1 },
  ]);
  input.deployments[0].freezes = [{ from: 7, until: 7 }];
  assert.deepEqual(baselinePlan(input), [{ deployment: 1, pkg: 0, release: 1 }]);
});

test('the wait for a named fix runs from publication to the first release outside the range', () => {
  const input = fleet();
  input.day = 20;
  input.packages[0].releases = ['1.0.0', '1.1.0', '1.2.0'].map((version, i) => ({ version, day: [0, 4, 9][i], yanked: false }));
  const fixedIn = (fixed: string | null, publishedDay: number) => {
    const covers = input.packages[0].releases.map(({ version }) => fixed === null || version < fixed);
    input.advisories = [{ ...advisory('A1', covers, 50), ranges: [{ introduced: null, fixed }], publishedDay }];
    return fixWait(input, 0);
  };
  assert.equal(fixedIn('1.1.0', 4), null);
  assert.deepEqual(fixedIn('1.1.0', 1), { days: 3, open: false });
  assert.deepEqual(fixedIn('1.1.5', 1), { days: 8, open: false });
  assert.deepEqual(fixedIn('1.3.0', 1), { days: 19, open: true });
  assert.equal(fixedIn(null, 1), null);
});

test('estimates start from round values and follow what the feed shows', () => {
  const start = fleet();
  start.advisories = [];
  const before = feedRecord(start);
  assert.equal(before.exploitDelay, 14);
  assert.equal(before.fixChance(1), 1 / 7);

  const input = fleet();
  input.day = 60;
  input.packages[0].releases = Array.from({ length: 41 }, (_, i) => ({ version: `1.${i}.0`, day: i, yanked: false }));
  input.advisories = Array.from({ length: 38 }, (_, i) => ({
    ...advisory(`A${i}`, input.packages[0].releases.map((_, r) => r < i + 2), 50),
    ranges: [{ introduced: null, fixed: `1.${i + 2}.0` }],
    likelihood: 1000,
    publishedDay: i,
    exploitedDay: i + 3,
  }));
  const after = feedRecord(input);
  assert.ok(after.exploitDelay > 3 && after.exploitDelay < 4);
  assert.ok(after.fixChance(1) < 0.1 && after.fixChance(2) > 0.9);

  for (const a of input.advisories.slice(19)) a.exploitedDay = null;
  assert.ok(feedRecord(input).exploitDelay > 10, 'exploits still to come count as waiting');
});
