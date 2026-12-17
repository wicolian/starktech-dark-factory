// The parts of the planner that look ahead. Expected values follow from the requirements or from
// simple arithmetic, never from what the planner answers, so a better estimate does not break them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listCandidates, type Candidate } from '../src/planner/candidates.ts';
import { HORIZON, costForecast } from '../src/planner/forecast.ts';
import { feedRecord } from '../src/planner/record.ts';
import { listRunners } from '../src/planner/runner.ts';
import { SCHEDULE_DAYS, costOfWaiting, expectedSlots, type Job } from '../src/planner/schedule.ts';
import type { PlannerInput } from '../src/planner/types.ts';

type Advisory = PlannerInput['advisories'][number];

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

/** Covers both releases by default, so no upgrade closes it. */
function advisory(id: string, changes: Partial<Advisory> = {}): Advisory {
  return {
    id, pkg: 0, ranges: [{ introduced: null, fixed: null }], covers: [true, true], severity: 50, likelihood: 0,
    publishedDay: 1, exploitedDay: null, ...changes,
  };
}

/** Deployments of the given criticality run the older of two releases. The newer one closes A1. */
function fleet(criticalities: number[], sharesSlot = false): PlannerInput {
  return {
    day: 7,
    slots: 10,
    packages: [{
      ecosystem: sharesSlot ? 'wren' : 'plain', name: 'libz', sharesSlot,
      releases: ['1.0.0', '1.1.0'].map((version) => ({ version, day: 0, yanked: false, requires: [] })),
    }],
    deployments: criticalities.map((criticality, i) => (
      { id: `d${i}`, criticality, team: 0, windows: EVERY_DAY, lastScanDay: 0, runs: [{ pkg: 0, release: 0 }], freezes: [] }
    )),
    advisories: [advisory('A1', { covers: [true, false] })],
    exposures: criticalities.map((_, deployment) => ({ deployment, advisory: 0, openedDay: 1, fixBy: 91, acceptedUntil: null })),
    history: [],
  };
}

/** The cost of one advisory from each day ahead, per unit of criticality. */
function costOf(changes: Partial<Advisory>, fixBy: number): Float64Array {
  const input = { ...fleet([1]), advisories: [advisory('A1', changes)] };
  return costForecast(input, feedRecord(input))(0, fixBy);
}

function assertClose(actual: number, expected: number): void {
  assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.abs(expected), `${actual} is not ${expected}`);
}

// Slots

test('a later day expects most of the slots of the last plan on the same weekday', () => {
  // Days 7 to 13 had 10, 20, ... 70 slots. The older plans must not count.
  const older = EVERY_DAY.map((day) => ({ day, slots: 1000 }));
  const history = [...older, ...EVERY_DAY.map((i) => ({ day: 7 + i, slots: 10 * (i + 1) }))];
  const slots = expectedSlots(14, 5, history);
  assert.equal(slots[0], 5);
  for (let ahead = 1; ahead < SCHEDULE_DAYS; ahead++) {
    const lastTime = 10 * ((ahead % 7) + 1);
    assert.ok(slots[ahead] > lastTime / 2 && slots[ahead] <= lastTime, `${slots[ahead]} of ${lastTime}, ${ahead} days ahead`);
  }
});

test('a weekday without a plan so far expects most of the slots of today', () => {
  const slots = expectedSlots(1, 8, [{ day: 0, slots: 100 }]);
  assert.ok(slots[1] > 4 && slots[1] <= 8);
  assert.ok(slots[6] > 50 && slots[6] <= 100);
});

// Schedule

test('the schedule fits in the bits that hold its days, and in the days that have a cost', () => {
  assert.ok(SCHEDULE_DAYS <= 31, 'chosen days are the bits of a 32-bit number');
  assert.ok(SCHEDULE_DAYS <= HORIZON, 'a later day would have no cost');
});

/** A job open today and tomorrow. It saves 10 when first done on either day. */
function twoDayJob(again: Float64Array[] | null): Job {
  const open = Array.from({ length: SCHEDULE_DAYS }, (_, t) => t < 2);
  return { slots: 1, sameDays: [{ open, criticality: 2, first: Float64Array.from(open, (is) => (is ? 10 : 0)) }], again };
}

test('waiting loses what a second visit would have added, and nothing when there is only one visit', () => {
  const again = Array.from({ length: SCHEDULE_DAYS }, () => new Float64Array(SCHEDULE_DAYS));
  again[0][1] = 3;
  const free = new Float64Array(SCHEDULE_DAYS);
  // Today and tomorrow: 10, and 3 for each of 2 units of criticality. Tomorrow only: 10.
  assert.equal(costOfWaiting(twoDayJob(again), free), 6);
  assert.equal(costOfWaiting(twoDayJob(null), free), 0);
  // Tomorrow costs 4 in both schedules.
  const priced = free.map((_, t) => (t === 1 ? 4 : 0));
  assert.equal(costOfWaiting(twoDayJob(again), priced), 6);
  // At 8 the second visit is not worth it: 10 today against 10 less 8 tomorrow.
  const dear = free.map((_, t) => (t === 1 ? 8 : 0));
  assert.equal(costOfWaiting(twoDayJob(again), dear), 8);
});

// Costs of an open advisory

test('an exploited exposure costs 10 times as much, and one that may be exploited lies between', () => {
  const quiet = costOf({ likelihood: 0 }, 1000);
  const likely = costOf({ likelihood: 900 }, 1000);
  const exploited = costOf({ likelihood: 900, exploitedDay: 5 }, 1000);
  for (const t of [0, 1, SCHEDULE_DAYS - 1]) {
    assertClose(exploited[t], 10 * quiet[t]);
    assert.ok(quiet[t] < likely[t] && likely[t] < exploited[t], `${t} days ahead`);
  }
});

test('an exposure costs 5 times as much from the day after its fix-by day', () => {
  const never = costOf({}, 1000);
  const late = costOf({}, 6);
  const dueIn2 = costOf({}, 9);
  const ofDay = (cost: Float64Array, t: number) => cost[t] - cost[t + 1];
  for (const t of [0, 1, 2, 3, 4]) {
    assertClose(ofDay(late, t), 5 * ofDay(never, t));
    assertClose(ofDay(dueIn2, t), (t > 2 ? 5 : 1) * ofDay(never, t));
  }
});

test('exposures to one advisory with different fix-by days keep their own cost', () => {
  const input = fleet([1]);
  const cost = costForecast(input, feedRecord(input));
  assertClose(cost(0, 6)[0], 5 * cost(0, 1000)[0]);
});

test('the backlog of day 0 does not count as the pace of new advisories', () => {
  const pace = (publishedDay: number) => {
    const advisories = Array.from({ length: 20 }, (_, i) => advisory(`A${i}`, { publishedDay }));
    return feedRecord({ ...fleet([1]), advisories }).arrivals[0];
  };
  assert.ok(pace(0) < pace(1) / 2, `${pace(0)} against ${pace(1)}`);
});

// What an upgrade saves on each coming day

/** The candidates of a fleet whose exposures to the first advisory are all open. */
function candidatesOf(input: PlannerInput): Candidate[] {
  const record = feedRecord(input);
  return listCandidates(input, listRunners(input, record), record);
}

/**
 * What the upgrades save when they are carried out on one day. `first` also holds the chance that the
 * team has stopped, and the upgrades are left for its next open day.
 */
function carriedOutOn(input: PlannerInput, { open, first }: Candidate['sameDays'][number], t: number): number {
  const { goesOn } = listRunners(input, feedRecord(input))[0];
  const next = open.indexOf(true, t + 1);
  return (first[t] - (1 - goesOn[t]) * first[next]) / goesOn[t];
}

test('an upgrade made later also clears the advisories that arrive until then', () => {
  const input = fleet([3]);
  const [{ sameDays: [days] }] = candidatesOf(input);
  const closed = costForecast(input, feedRecord(input))(0, 91);
  assertClose(carriedOutOn(input, days, 0), 3 * closed[0]);
  const arrived = (t: number) => carriedOutOn(input, days, t) - 3 * closed[t];
  assert.ok(arrived(1) > 0);
  assert.ok(arrived(2) > arrived(1));
});

test('a later visit clears what arrived since the one before', () => {
  const [{ again }] = candidatesOf(fleet([1], true));
  assert.ok(again);
  assert.ok(again[1][2] > 0);
  assert.ok(again[0][2] > again[1][2], 'two days of advisories against one');
  assert.equal(again[2][2], 0);
  assert.equal(candidatesOf(fleet([1]))[0].again, null, 'a plain package has no slot to share');
});

test('a later visit brings a named fix that may have been released since the one before', () => {
  const saved = (fixed: string | null) => {
    const input = fleet([1], true);
    input.advisories.push(advisory('A2', { ranges: [{ introduced: null, fixed }] }));
    return candidatesOf(input)[0].again![0][5];
  };
  assert.ok(saved('1.2.0') > saved(null));
});

test('deployments open on the same days add up, others stay apart', () => {
  const input = fleet([3, 4, 5], true);
  input.deployments[2].windows = [0];
  const [{ sameDays }] = candidatesOf(input);
  assert.deepEqual(sameDays.map(({ criticality }) => criticality).sort(), [5, 7]);
  const together = sameDays.find(({ criticality }) => criticality === 7)!;
  const alone = sameDays.find(({ criticality }) => criticality === 5)!;
  assertClose(carriedOutOn(input, together, 0) / 7, carriedOutOn(input, alone, 0) / 5);
  assert.deepEqual(alone.open.slice(0, 8), [true, false, false, false, false, false, false, true]);
});

test('packages that are tied together tightly do not hold up the planner', () => {
  // Without a bound on the search this takes several seconds.
  const count = 30;
  const releases = 21;
  const input: PlannerInput = {
    ...fleet([1], true),
    packages: Array.from({ length: count }, (_, p) => ({
      ecosystem: 'wren', name: `p${p}`, sharesSlot: true,
      releases: Array.from({ length: releases }, (_, r) => {
        const from = 1 + ((p * 5 + r * 7) % (releases - 6));
        const requires = r === 0 ? [] : [{ pkg: (p + 1 + ((p + r * 11) % (count - 1))) % count, from, until: from + 6, capped: true }];
        return { version: `1.${r}.0`, day: 0, yanked: false, requires };
      }),
    })),
  };
  input.deployments[0].runs = input.packages.map((_, pkg) => ({ pkg, release: 0 }));
  input.advisories = input.packages.map((_, pkg) => ({
    ...advisory(`A${pkg}`), pkg, covers: Array.from({ length: releases }, (_, r) => r === 0),
  }));
  input.exposures = input.advisories.map((_, advisory) => ({ deployment: 0, advisory, openedDay: 0, fixBy: 30, acceptedUntil: null }));
  const start = performance.now();
  candidatesOf(input);
  assert.ok(performance.now() - start < 1500, `${performance.now() - start} ms`);
});

test('a release that requires a package without releases is no candidate, an older fix is', () => {
  const input = fleet([1]);
  const [libz] = input.packages;
  const ghost = [{ pkg: -1, from: 0, until: 0, capped: false }];
  libz.releases.push({ version: '1.2.0', day: 0, yanked: false, requires: ghost });
  input.advisories = [advisory('A1', { covers: [true, false, false] })];
  assert.deepEqual(candidatesOf(input).map(({ releases }) => [...releases]), [[[0, 1]]]);
});
