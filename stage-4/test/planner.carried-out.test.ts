// What the planner concludes from its earlier plans: which upgrades may be done although no scan shows
// them, and which teams have stopped carrying out upgrades. Nobody reports either of them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carriedOut } from '../src/planner/carried-out.ts';
import { policyPlan } from '../src/planner/policy.ts';
import { feedRecord } from '../src/planner/record.ts';
import { listRunners } from '../src/planner/runner.ts';
import { START_PACE, findStops, stoppedLater, usuallyStopped } from '../src/planner/stops.ts';
import type { PlannerInput } from '../src/planner/types.ts';

const TODAY = 40;

/** One deployment per team given. Each runs the older of two releases and has the advisory that the newer one closes. */
function fleet(teams: number[]): PlannerInput {
  return {
    day: TODAY,
    slots: 10,
    packages: [{
      ecosystem: 'plain', name: 'libz', sharesSlot: false,
      releases: ['1.0.0', '1.1.0'].map((version) => ({ version, day: 0, yanked: false, requires: [] })),
    }],
    deployments: teams.map((team, i) => (
      { id: `d${i}`, criticality: 1, team, windows: [0, 1, 2, 3, 4, 5, 6], lastScanDay: 0, runs: [{ pkg: 0, release: 0 }], freezes: [] }
    )),
    advisories: [{
      id: 'A1', pkg: 0, ranges: [], covers: [true, false], severity: 50, likelihood: 0, publishedDay: 1, exploitedDay: null,
    }],
    exposures: teams.map((_, deployment) => ({ deployment, advisory: 0, openedDay: 1, fixBy: 91, acceptedUntil: null })),
    history: [],
  };
}

/** A plan that asked one upgrade of each deployment named. A scan showed them so many days later, or none did. */
function planned(day: number, deployments: number[], after: number | null, pkg = 0): PlannerInput['history'][number] {
  const shown = after === null ? null : day + after;
  return {
    day, slots: 10,
    upgrades: deployments.map((deployment) => ({ deployment, pkg, release: 1, shownDay: shown, seenDay: shown })),
  };
}

/** The plans, with one more upgrade each day, of the second deployment, that is reported the next day. So the scanner is not silent. */
const daily = (plans: PlannerInput['history']): PlannerInput['history'] => Array.from({ length: TODAY }, (_, day) => ({
  day, slots: 10,
  upgrades: [...plans.find((plan) => plan.day === day)?.upgrades ?? [], ...planned(day, [1], 1, 100 + day).upgrades],
}));

/** The chance that the first deployment runs the newer release. */
const chanceOf = (input: PlannerInput): number => carriedOut(input).hidden[0].get(0)?.chance ?? 0;

// Upgrades without a report

test('an upgrade that no scan shows may be done, and less likely so the longer the silence', () => {
  // Scans of the other deployments came 1 to 5 days late.
  const others = [1, 2, 3, 4, 5, 6, 7, 8];
  const record = [1, 2, 3, 4, 5].map((late) => planned(10 + late, others, late, late));
  const silentFor = (days: number) => chanceOf({
    ...fleet([0, ...others.map(() => 1)]), history: daily([...record, planned(TODAY - days, [0], null)]),
  });
  assert.ok(silentFor(1) < 1);
  for (const days of [1, 2, 3, 4]) assert.ok(silentFor(days) > silentFor(days + 1), `${days} days`);
  assert.ok(silentFor(10) > 0);
});

test('an upgrade that a later scan does not show has failed', () => {
  const input = { ...fleet([0]), history: [planned(TODAY - 3, [0], null)] };
  assert.ok(chanceOf(input) > 0);
  // The scan of the plan's own day may be older than the upgrade.
  input.deployments[0].lastScanDay = TODAY - 3;
  assert.ok(chanceOf(input) > 0);
  input.deployments[0].lastScanDay = TODAY - 2;
  assert.equal(chanceOf(input), 0);
});

test('silence says less where scans usually come late', () => {
  const others = [1, 2, 3, 4, 5, 6, 7, 8];
  const usualDelay = (days: number) => chanceOf({
    ...fleet([0, ...others.map(() => 1)]),
    history: daily([...[10, 11, 12, 13, 14].map((day) => planned(day, others, days, day)), planned(TODAY - 3, [0], null)]),
  });
  assert.ok(usualDelay(6) > usualDelay(1));
});

/**
 * Sixty days of plans for 60 deployments with three packages each. Teams carry out all but a share of the
 * upgrades, and part of the scans come up to 14 days late. An upgrade that no scan shows is asked for again, or a newer one in its place.
 */
function sixtyDays(late: number, fail: number, again: boolean): { input: PlannerInput; carriedOut: number } {
  let seed = 777;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  type Upgrade = PlannerInput['history'][number]['upgrades'][number];
  const fleetOf = Array.from({ length: 60 }, () => ({
    runs: [0, 0, 0],
    shown: [0, 0, 0],
    asked: [] as { day: number; upgrade: Upgrade }[],
    onItsWay: null as { arrives: number; day: number; runs: number[] } | null,
  }));
  const input = { ...fleet(fleetOf.map((_, i) => i % 6)), day: 60 };
  let tried = 0;
  let done = 0;
  for (let day = 0; day <= 60; day++) {
    fleetOf.forEach((own, deployment) => {
      const changed = own.runs.some((release, pkg) => release !== own.shown[pkg]);
      if (!own.onItsWay && changed) {
        own.onItsWay = { day, runs: [...own.runs], arrives: random() < late ? day + 1 + Math.floor(random() * 14) : day };
      }
      const scan = own.onItsWay;
      if (!scan || scan.arrives > day) return;
      for (const { day: planDay, upgrade } of own.asked) {
        if (planDay > scan.day || upgrade.shownDay !== null || scan.runs[upgrade.pkg] < upgrade.release) continue;
        upgrade.shownDay = scan.day;
        upgrade.seenDay = day;
      }
      own.shown = scan.runs;
      own.onItsWay = null;
      input.deployments[deployment].lastScanDay = scan.day;
    });
    if (day === 60) break;
    const upgrades: Upgrade[] = [];
    while (upgrades.length < 12) {
      const deployment = Math.floor(random() * 60);
      if (upgrades.some((upgrade) => upgrade.deployment === deployment)) continue;
      const own = fleetOf[deployment];
      const open = again && own.asked.find(({ upgrade: { pkg, release } }) => release > own.shown[pkg]);
      const pkg = open ? open.upgrade.pkg : Math.floor(random() * 3);
      const release = open ? open.upgrade.release : own.runs[pkg] + 1;
      const upgrade: Upgrade = { deployment, pkg, release, shownDay: null, seenDay: null };
      upgrades.push(upgrade);
      own.asked.push({ day, upgrade });
      if (own.runs[pkg] >= release) continue; // done before, and the scan is still on its way
      tried++;
      if (random() < fail) continue;
      done++;
      own.runs[pkg] = release;
    }
    input.history.push({ day, slots: 12, upgrades });
  }
  return { input, carriedOut: done / tried };
}

for (const again of [true, false]) {
  test(`the share carried out is learned when ${again ? 'failed upgrades are asked for again' : 'newer releases follow'}`, () => {
    for (const [late, fail] of [[0.08, 0.1], [0.3, 0.1], [0.08, 0.5], [0.3, 0.5]]) {
      const { input, carriedOut: truth } = sixtyDays(late, fail, again);
      const { share } = carriedOut(input);
      // Upgrades not answered yet leave some doubt, more so when releases replace each other.
      assert.ok(Math.abs(share - truth) < (again ? 0.05 : 0.08), `${late} late, ${fail} failed: ${share} against ${truth}`);
    }
  });
}

test('one that is likely done already waits for upgrades that are not', () => {
  const input = { ...fleet([0, 1]), slots: 1 };
  const asked = (deployment: number) => {
    input.history = [planned(TODAY - 1, [deployment], null)];
    return policyPlan(input).map((upgrade) => upgrade.deployment);
  };
  assert.deepEqual(asked(0), [1]);
  assert.deepEqual(asked(1), [0]);
});

// Teams that have stopped

const OURS = [0, 1, 2, 3, 4, 5];
const THEIRS = [6, 7, 8, 9, 10, 11];

/** Two teams whose upgrades are all shown the next day, until one of them goes silent. */
function silentTeam(): PlannerInput {
  const history = Array.from({ length: 30 }, (_, day) => planned(day, [...OURS, ...THEIRS], 1, 1 + day));
  for (const day of [TODAY - 2, TODAY - 1]) {
    const upgrades = [...planned(day, OURS, null).upgrades, ...planned(day, THEIRS, 1, 1 + day).upgrades];
    history.push({ day, slots: 20, upgrades });
  }
  const input = { ...fleet([...OURS.map(() => 0), ...THEIRS.map(() => 1)]), history };
  for (const deployment of OURS) input.deployments[deployment].lastScanDay = 30;
  for (const deployment of THEIRS) input.deployments[deployment].lastScanDay = TODAY;
  return input;
}

test('a team none of whose upgrades are shown has likely stopped, for some days', () => {
  const { goesOn } = carriedOut(silentTeam());
  const [ours] = OURS;
  const [theirs] = THEIRS;
  assert.ok(goesOn(ours, 0) < 0.5, `${goesOn(ours, 0)}`);
  assert.ok(goesOn(theirs, 0) > 0.9, `${goesOn(theirs, 0)}`);
  assert.ok(goesOn(ours, 3) > goesOn(ours, 0), 'a stop ends');
  assert.ok(Math.abs(goesOn(ours, 200) - goesOn(theirs, 200)) < 0.01, 'today says nothing of a day far ahead');
});

test('days on which no scan shows anything say nothing about the teams', () => {
  const input = silentTeam();
  for (const { upgrades } of input.history.slice(-2)) {
    for (const upgrade of upgrades) upgrade.shownDay = upgrade.seenDay = null;
  }
  for (const deployment of input.deployments) deployment.lastScanDay = 30;
  for (const deployment of [...OURS, ...THEIRS]) assert.ok(carriedOut(input).goesOn(deployment, 0) > 0.9);
  assert.ok(chanceOf(input) > 0.8, `the upgrades are likely done, and not reported: ${chanceOf(input)}`);
});

test('a scan comes at most 14 days late, so a longer silence does speak against an upgrade', () => {
  const silentFor = (days: number) => chanceOf({ ...fleet([0]), history: [planned(TODAY - days, [0], null)] });
  assert.ok(silentFor(14) > 0.8);
  assert.ok(silentFor(15) < 0.6);
});

test('the work does not grow with the number of the day', () => {
  const input = silentTeam();
  const later = 2 ** 53 - 1000;
  const shift = (day: number | null) => (day === null ? null : day + later);
  const far: PlannerInput = {
    ...input,
    day: input.day + later,
    deployments: input.deployments.map((deployment) => ({ ...deployment, lastScanDay: shift(deployment.lastScanDay) })),
    history: input.history.map(({ day, slots, upgrades }) => ({
      day: day + later, slots,
      upgrades: upgrades.map((upgrade) => ({ ...upgrade, shownDay: shift(upgrade.shownDay), seenDay: shift(upgrade.seenDay) })),
    })),
  };
  assert.deepEqual(carriedOut(far).hidden, carriedOut(input).hidden);
  assert.equal(carriedOut({ ...far, history: [] }).hidden[0].size, 0);
});

test('an upgrade asked of a team that has stopped is likely not done', () => {
  const input = silentTeam();
  const alone = { ...input, history: [...input.history.slice(0, 30), planned(TODAY - 1, [0], null)] };
  assert.ok(chanceOf(input) < chanceOf(alone) / 2, `${chanceOf(input)} against ${chanceOf(alone)}`);
});

test('slots go to a team that goes on before one that has stopped', () => {
  const input = silentTeam();
  // Scans have come since, so every upgrade is known to have failed or to be done.
  for (const deployment of input.deployments) deployment.lastScanDay = TODAY;
  input.slots = THEIRS.length;
  assert.deepEqual(policyPlan(input).map(({ deployment }) => deployment).sort((a, b) => a - b), THEIRS);
});

test('a silent day between days with reports is a short stop', () => {
  const going = { going: 1, stopped: 0.001 };
  const silent = { going: 0.001, stopped: 1 };
  const { stopped: [days], pace } = findStops([[going, going, silent, going, going]], START_PACE);
  assert.deepEqual(days.map((chance) => chance > 0.5), [false, false, true, false, false]);
  assert.ok(pace.stop > START_PACE.stop, 'one more stop seen than expected');
  assert.ok(pace.resume > START_PACE.resume, 'and it was short');
});

test('a day without evidence follows the days around it', () => {
  const nothing = { going: 1, stopped: 1 };
  const silent = { going: 0.001, stopped: 1 };
  const { stopped: [quiet, between] } = findStops([[nothing, nothing, nothing], [silent, nothing, silent]], START_PACE);
  for (const chance of quiet) assert.ok(Math.abs(chance - usuallyStopped(START_PACE)) < 1e-9);
  assert.ok(between[1] > 0.5);
  assert.equal(stoppedLater(0.7, 0, START_PACE), 0.7);
});

// Accepted exposures

test('an accepted exposure costs nothing until the day after the acceptance ends', () => {
  const costs = (acceptedUntil: number | null) => {
    const input = fleet([0]);
    input.exposures[0].acceptedUntil = acceptedUntil;
    const [runner] = listRunners(input, feedRecord(input));
    return runner.threats(0)[0].cost;
  };
  const open = costs(null);
  const accepted = costs(TODAY + 3);
  for (const ahead of [0, 1, 2, 3, 4]) assert.equal(accepted[ahead], open[4]);
  assert.equal(accepted[5], open[5]);
});

test('an accepted exposure waits for an open one', () => {
  const input = { ...fleet([0, 1]), slots: 1 };
  input.exposures[0].acceptedUntil = TODAY + 30;
  assert.deepEqual(policyPlan(input), [{ deployment: 1, pkg: 0, release: 1 }]);
});
