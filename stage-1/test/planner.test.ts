import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baselinePlan } from '../src/planner/baseline.ts';
import type { PlannerInput } from '../src/planner/types.ts';

function advisory(id: string, covers: boolean[], severity: number): PlannerInput['advisories'][number] {
  return { id, pkg: 0, ranges: [], covers, severity, likelihood: 0, publishedDay: 0, exploitedDay: null };
}

/** Two deployments run release 0 of a package with three releases. */
function fleet(): PlannerInput {
  return {
    day: 7,
    slots: 10,
    packages: [{ name: 'libz', releases: ['1.0.0', '1.1.0', '1.2.0'].map((version) => ({ version, day: 0 })) }],
    deployments: [
      { id: 'd1', criticality: 1, windows: [0], runs: [{ pkg: 0, release: 0 }] },
      { id: 'd2', criticality: 1, windows: [0], runs: [{ pkg: 0, release: 0 }] },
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
