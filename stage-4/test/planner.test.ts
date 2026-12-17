import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baselinePlan } from '../src/planner/baseline.ts';
import { policyPlan } from '../src/planner/policy.ts';
import { feedRecord, fixWait } from '../src/planner/record.ts';
import type { PlannerInput, Requirement } from '../src/planner/types.ts';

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
        releases: ['1.0.0', '1.1.0', '1.2.0'].map((version) => ({ version, day: 0, yanked: false, requires: [] })),
      },
    ],
    deployments: [
      { id: 'd1', criticality: 1, team: 0, windows: [0], lastScanDay: 0, runs: [{ pkg: 0, release: 0 }], freezes: [] },
      { id: 'd2', criticality: 1, team: 0, windows: [0], lastScanDay: 0, runs: [{ pkg: 0, release: 0 }], freezes: [] },
    ],
    advisories: [advisory('A1', [true, false, true], 50), advisory('A2', [true, true, false], 60)],
    exposures: [
      { deployment: 0, advisory: 0, openedDay: 0, fixBy: 90, acceptedUntil: null },
      { deployment: 0, advisory: 1, openedDay: 0, fixBy: 90, acceptedUntil: null },
      { deployment: 1, advisory: 0, openedDay: 0, fixBy: 90, acceptedUntil: null },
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
  input.exposures = [0, 1].map((deployment) => ({ deployment, advisory: 0, openedDay: 0, fixBy: 90, acceptedUntil: null }));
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
  input.exposures = [0, 1].map((deployment) => ({ deployment, advisory: 0, openedDay: 0, fixBy: 90, acceptedUntil: null }));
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
    { deployment: 0, advisory: 0, openedDay: 0, fixBy: 90, acceptedUntil: null },
    { deployment: 0, advisory: 1, openedDay: 6, fixBy: 36, acceptedUntil: null },
    { deployment: 1, advisory: 2, openedDay: 0, fixBy: 90, acceptedUntil: null },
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
  input.exposures = [{ deployment: 0, advisory: 0, openedDay: 0, fixBy: 90, acceptedUntil: null }];
  input.deployments.push(
    { id: 'd3', criticality: 1, team: 0, windows: [0], lastScanDay: 0, runs: [{ pkg: 0, release: 1 }], freezes: [] },
    { id: 'd4', criticality: 1, team: 0, windows: [0], lastScanDay: 0, runs: [{ pkg: 0, release: 2 }], freezes: [] },
    { id: 'd5', criticality: 5, team: 0, windows: [0], lastScanDay: 0, runs: [{ pkg: 0, release: 1 }], freezes: [{ from: 7, until: 7 }] },
  );
  assert.deepEqual(policyPlan(input), [0, 1, 2].map((deployment) => ({ deployment, pkg: 0, release: 2 })));
  input.packages[0].releases[2].yanked = true;
  assert.deepEqual(policyPlan(input), [0, 1].map((deployment) => ({ deployment, pkg: 0, release: 1 })));
});

test('policy gives a scarce slot to the deployment that is about to be frozen', () => {
  const input = fleet();
  input.advisories = [advisory('A1', [true, true, false], 50)];
  input.exposures = [0, 1].map((deployment) => ({ deployment, advisory: 0, openedDay: 0, fixBy: 90, acceptedUntil: null }));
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
  const runs = input.deployments.map((d) => new Map(d.runs.map(({ pkg, release }) => [pkg, release])));
  const moves = runs.map(() => new Map<number, number>());
  for (const u of upgrades) moves[u.deployment].set(u.pkg, u.release);
  moves.forEach((moved, d) => assert.ok(holds(input, runs[d], moved), 'a requirement is broken'));
  if (taken === input.slots) return;
  const inUse = new Set(upgrades.filter((u) => input.packages[u.pkg].sharesSlot).map((u) => `${u.pkg}/${u.release}`));
  for (const { deployment, advisory: index } of input.exposures) {
    const { pkg, covers } = input.advisories[index];
    if (!open[deployment] || touched.has(`${deployment}/${pkg}`)) continue;
    for (const added of everySet(input, runs[deployment], moves[deployment])) {
      const target = added.get(pkg);
      if (target === undefined || covers[target]) continue;
      const slots = [...added].filter(([p, r]) => !inUse.has(`${p}/${r}`)).length;
      const fits = taken + slots <= input.slots && holds(input, runs[deployment], new Map([...moves[deployment], ...added]));
      assert.ok(!fits, `rule 4: ${JSON.stringify([...added])} on ${deployment} would close ${index}`);
    }
  }
}

/** Whether every requirement of or on a moved package holds after the moves. */
function holds(input: PlannerInput, runs: Map<number, number>, moved: Map<number, number>): boolean {
  const after = new Map([...runs, ...moved]);
  return [...after].every(([pkg, release]) =>
    input.packages[pkg].releases[release].requires.every((r) => {
      const there = after.get(r.pkg);
      return (!moved.has(pkg) && !moved.has(r.pkg)) || (there !== undefined && r.from <= there && there < r.until);
    }),
  );
}

/** Every set of upgrades of packages that have none yet. */
function everySet(input: PlannerInput, runs: Map<number, number>, moved: Map<number, number>): Map<number, number>[] {
  let sets = [new Map<number, number>()];
  for (const [pkg, current] of runs) {
    if (moved.has(pkg)) continue;
    const newer = input.packages[pkg].releases.flatMap(({ yanked }, r) => (r > current && !yanked ? [r] : []));
    sets = sets.flatMap((set) => [set, ...newer.map((r) => new Map([...set, [pkg, r]]))]);
  }
  return sets;
}

function randomFleet(pick: (n: number) => number): PlannerInput {
  const ecosystems = ['plain', 'wren', 'heron', 'crane'] as const;
  const packages = Array.from({ length: 3 }, (_, p) => {
    const ecosystem = ecosystems[pick(4)];
    return {
      ecosystem,
      name: `p${p}`,
      sharesSlot: ecosystem !== 'plain',
      releases: Array.from({ length: 1 + pick(5) }, (_, r) => ({ version: `1.${r}.0`, day: 0, yanked: pick(4) === 0, requires: [] as Requirement[] })),
    };
  });
  packages.forEach(({ releases }, pkg) => {
    for (const release of releases) {
      for (let other = 0; other < packages.length; other++) {
        if (other === pkg || pick(3)) continue;
        const from = pick(packages[other].releases.length);
        release.requires.push({ pkg: other, from, until: from + 1 + pick(4), capped: pick(2) === 0 });
      }
    }
  });
  const day = 7 + pick(7);
  const deployments = Array.from({ length: 6 }, (_, d) => ({
    id: `d${d}`,
    criticality: 1 + pick(5),
    team: d % 2,
    lastScanDay: 0,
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
      a.covers[d.runs[a.pkg].release] ? [{ deployment, advisory: index, openedDay: 0, fixBy: pick(30), acceptedUntil: null }] : [],
    ),
  );
  return { day, slots: pick(8), packages, deployments, advisories, exposures, history: [] };
}

test('plans keep rules 3 and 4 on random fleets', () => {
  let seed = 42;
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 1000; round++) {
    const input = randomFleet(pick);
    for (const choose of [baselinePlan, policyPlan]) {
      const upgrades = choose(input);
      checkRules(input, upgrades);
      assert.deepEqual(choose(input), upgrades);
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
  input.packages[0].releases = ['1.0.0', '1.1.0', '1.2.0'].map((version, i) => ({ version, day: [0, 4, 9][i], yanked: false, requires: [] }));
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
  input.packages[0].releases = Array.from({ length: 41 }, (_, i) => ({ version: `1.${i}.0`, day: i, yanked: false, requires: [] }));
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

/** The example of "Plans": both clients must move to let libz move. */
function clients(): PlannerInput {
  const release = (version: string, requires: Requirement[] = []) => ({ version, day: 0, yanked: false, requires });
  const base = fleet();
  return {
    ...base,
    slots: 3,
    packages: [
      { ecosystem: 'plain', name: 'api', sharesSlot: false, releases: [
        release('1.0.0', [{ pkg: 1, from: 0, until: 1, capped: true }]), release('2.0.0', [{ pkg: 1, from: 1, until: 3, capped: false }]),
      ] },
      { ecosystem: 'plain', name: 'libz', sharesSlot: false, releases: [release('1.0.0'), release('1.1.0'), release('2.0.0')] },
      { ecosystem: 'plain', name: 'worker', sharesSlot: false, releases: [
        release('1.0.0', [{ pkg: 1, from: 0, until: 1, capped: true }]), release('2.0.0', [{ pkg: 1, from: 1, until: 2, capped: true }]),
      ] },
    ],
    deployments: [{ ...base.deployments[0], runs: [0, 1, 2].map((pkg) => ({ pkg, release: 0 })) }],
    advisories: [{ ...advisory('A1', [true, false, false], 50), pkg: 1 }],
    exposures: [{ deployment: 0, advisory: 0, openedDay: 0, fixBy: 90, acceptedUntil: null }],
  };
}

for (const choose of [baselinePlan, policyPlan]) {
  test(`${choose.name} moves a package together with those that hold it back`, () => {
    const input = clients();
    const set = choose(input).sort((a, b) => a.pkg - b.pkg);
    assert.deepEqual(set, [[0, 1], [1, 1], [2, 1]].map(([pkg, release]) => ({ deployment: 0, pkg, release })));
    input.slots = 2;
    assert.deepEqual(choose(input), []);
  });
}

test('baseline adds a set only when no single upgrade is left, and walks again after it', () => {
  const input = clients();
  input.slots = 4;
  input.packages.push({ ...input.packages[1], name: 'other' });
  input.deployments[0].runs.push({ pkg: 3, release: 0 });
  input.advisories.push({ ...advisory('A2', [true, false, false], 10), pkg: 3 });
  input.exposures.push({ deployment: 0, advisory: 1, openedDay: 0, fixBy: 90, acceptedUntil: null });
  assert.deepEqual(baselinePlan(input)[0], { deployment: 0, pkg: 3, release: 1 });
  assert.equal(baselinePlan(input).length, 4);
  input.slots = 3;
  assert.deepEqual(baselinePlan(input), [{ deployment: 0, pkg: 3, release: 1 }]);
});

test('policy prefers the set that serves several deployments in the same slots', () => {
  const input = clients();
  for (const pkg of input.packages) pkg.sharesSlot = true;
  input.packages.push({ ...input.packages[1], name: 'other' });
  input.advisories.push({ ...advisory('A2', [true, false, false], 60), pkg: 3 });
  const [client] = input.deployments;
  input.deployments = [0, 1, 2, 3].map((i) => ({ ...client, id: `d${i}` }));
  input.deployments.push({ ...client, id: 'd4', runs: [{ pkg: 3, release: 0 }] });
  input.exposures = input.deployments.map((_, deployment) => ({ deployment, advisory: deployment === 4 ? 1 : 0, openedDay: 0, fixBy: 90, acceptedUntil: null }));
  const upgraded = () => new Set(policyPlan(input).map(({ deployment }) => deployment));
  // 4 times 50 for three slots against 60 for one.
  assert.deepEqual(upgraded(), new Set([0, 1, 2, 3]));
  // With one deployment to serve, three slots are dear for what they save.
  input.exposures = input.exposures.slice(3);
  input.deployments = input.deployments.map((d, i) => (i < 3 ? { ...d, windows: [1] } : d));
  assert.ok(upgraded().has(4));
});

test('policy takes free upgrades in a slot it uses, but none that makes a deployment worse', () => {
  const input = fleet();
  input.packages[0].sharesSlot = true;
  input.slots = 1;
  input.advisories = [advisory('A1', [true, false, false], 50), advisory('A2', [false, false, true], 40)];
  input.advisories[1].covers = [false, true, false];
  input.exposures = [{ deployment: 0, advisory: 0, openedDay: 0, fixBy: 90, acceptedUntil: null }];
  input.deployments[1].runs[0].release = 1;
  assert.deepEqual(policyPlan(input).map(({ deployment }) => deployment), [0, 1]);
  input.advisories[1].covers = [false, false, true];
  input.packages[0].releases[1].yanked = true;
  assert.deepEqual(policyPlan(input).map(({ deployment }) => deployment), [0]);
});

test('policy closes every exposure that the slots in use can close', () => {
  const input = clients();
  for (const pkg of input.packages) pkg.sharesSlot = true;
  const [client] = input.deployments;
  input.deployments = [0, 1, 2].map((i) => ({ ...client, id: `d${i}` }));
  input.exposures = input.deployments.map((_, deployment) => ({ deployment, advisory: 0, openedDay: 0, fixBy: 90, acceptedUntil: null }));
  input.slots = 3;
  assert.equal(policyPlan(input).length, 9);
});

test('policy prefers the release that leaves the way free for later fixes', () => {
  const input = fleet();
  const [libz] = input.packages;
  input.packages.push({ ...libz, name: 'zlib' });
  const need = (capped: boolean): Requirement[] => [{ pkg: 1, from: 0, until: 3, capped }];
  libz.releases = libz.releases.map((release, r) => ({ ...release, requires: r === 2 ? need(true) : need(false) }));
  input.deployments = [{ ...input.deployments[0], runs: [0, 1].map((pkg) => ({ pkg, release: 0 })) }];
  input.advisories = [advisory('A1', [true, false, false], 50)];
  input.exposures = [{ deployment: 0, advisory: 0, openedDay: 0, fixBy: 90, acceptedUntil: null }];
  assert.equal(policyPlan(input)[0].release, 1);
  libz.releases[2].requires = need(false);
  assert.equal(policyPlan(input)[0].release, 2);
});
