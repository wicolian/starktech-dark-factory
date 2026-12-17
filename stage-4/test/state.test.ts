import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { Journal } from '../src/journal.ts';
import { Fleet } from '../src/state.ts';
import type { PreparedWrite } from '../src/state.ts';
import { inRanges } from '../src/versions/index.ts';
import { newFolder, SETUP, start } from './client.ts';

const stops: (() => void)[] = [];
after(() => stops.forEach((stop) => stop()));

async function fresh(folder?: string, setup?: unknown) {
  const run = await start(folder, setup);
  stops.push(run.stop);
  return run;
}

/** Carries out a write as the service does. */
function accept(fleet: Fleet, day: number, write: PreparedWrite): any {
  const answer = write.commit();
  fleet.accept(day);
  return answer;
}

const exposures = (fleet: Fleet): any[] => (fleet.listExposures({ teamId: null, limit: 500, reading: { day: fleet.day, known: Infinity } }) as any).exposures;
const release = (fleet: Fleet, name: string, version: string, day: number) =>
  accept(fleet, day, fleet.release({ ecosystem: 'plain', package: name, version, day, requires: [] }));
const scan = (fleet: Fleet, id: string, runs: Record<string, string>, day: number) =>
  accept(fleet, day, fleet.scan(fleet.deployment(id), {
    day, packages: Object.entries(runs).map(([name, version]) => ({ ecosystem: 'plain', package: name, version })),
  }));

test('a scan touches only what it changed', () => {
  const fleet = new Fleet(SETUP);
  for (const version of ['1.0.0', '1.1.0', '1.2.0']) release(fleet, 'libz', version, 0);
  release(fleet, 'other', '1.0.0', 0);
  for (const [advisory_id, name] of [['A1', 'libz'], ['A2', 'other']]) {
    const ranges = [{ introduced: '1.0.0', fixed: '1.2.0' }];
    accept(fleet, 0, fleet.publish({ advisory_id, ecosystem: 'plain', package: name, ranges, severity: 75, likelihood: 0, day: 0 }));
  }
  const open = () => exposures(fleet).map((e) => [e.advisory_id, e.version, e.opened_day, e.fix_by]);

  scan(fleet, 'd1', { libz: '1.0.0', other: '1.0.0' }, 1);
  assert.deepEqual(open(), [['A1', '1.0.0', 1, 31], ['A2', '1.0.0', 1, 31]]);
  scan(fleet, 'd1', { libz: '1.0.0', other: '1.0.0' }, 2);
  assert.deepEqual(open(), [['A1', '1.0.0', 1, 31], ['A2', '1.0.0', 1, 31]]);
  // Still inside the same ranges: the same exposure, at the new version.
  scan(fleet, 'd1', { libz: '1.1.0', other: '1.0.0' }, 3);
  assert.deepEqual(open(), [['A1', '1.1.0', 1, 31], ['A2', '1.0.0', 1, 31]]);
  scan(fleet, 'd1', { libz: '1.2.0', other: '1.0.0' }, 4);
  assert.deepEqual(open(), [['A2', '1.0.0', 1, 31]]);
  // Holding again after it closed: a new exposure.
  scan(fleet, 'd1', { libz: '1.0.0', other: '1.0.0' }, 5);
  assert.deepEqual(open(), [['A1', '1.0.0', 5, 35], ['A2', '1.0.0', 1, 31]]);
  scan(fleet, 'd1', { libz: '1.0.0' }, 6);
  assert.deepEqual(open(), [['A1', '1.0.0', 5, 35]]);
  scan(fleet, 'd1', {}, 7);
  assert.deepEqual(open(), []);
});

test('the open exposures equal a full recomputation after every step', () => {
  let seed = 11;
  const random = (below: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * below);
  };
  const seen = { moved: 0, reopened: 0 };
  for (let round = 0; round < 40; round++) {
    const fleet = new Fleet(SETUP);
    const released = new Map<string, string[]>();
    const advisories: { id: string; name: string; ranges: { introduced: string | null; fixed: string | null }[] }[] = [];
    const runs = new Map<string, Record<string, string>>([['d1', {}], ['d2', {}]]);
    /** `deployment/advisory` to the day it opened and the version it was last seen at. */
    let open = new Map<string, { day: number; version: string }>();
    const closed = new Set<string>();
    let day = 0;
    for (let step = 0; step < 120; step++) {
      day += random(3);
      const name = `p${random(3)}`;
      const kind = random(10);
      if (kind < 3) {
        const version = `${random(4)}.${random(4)}.0`;
        const versions = released.get(name) ?? [];
        if (versions.includes(version)) continue;
        released.set(name, [...versions, version]);
        release(fleet, name, version, day);
      } else if (kind < 5) {
        const low = random(4);
        const range = { introduced: low === 0 ? null : `${low}.0.0`, fixed: low === 3 ? null : `${low + 1}.2.0` };
        const id = `A${(advisories.length * 7) % 101}`;
        advisories.push({ id, name, ranges: [range] });
        accept(fleet, day, fleet.publish(
          { advisory_id: id, ecosystem: 'plain', package: name, ranges: [range], severity: random(101), likelihood: 0, day }));
      } else {
        const id = random(2) ? 'd1' : 'd2';
        const next: Record<string, string> = {};
        for (const [known, versions] of released) {
          const now = runs.get(id)![known];
          if (now && random(3) > 0) next[known] = now;
          else if (random(4) > 0) next[known] = versions[random(versions.length)];
        }
        runs.set(id, next);
        scan(fleet, id, next, day);
      }

      const expected = new Map<string, { day: number; version: string }>();
      for (const [id, packages] of runs) {
        for (const advisory of advisories) {
          const version = packages[advisory.name];
          if (version === undefined || !inRanges('plain', version, advisory.ranges)) continue;
          const key = `${id}/${advisory.id}`;
          const before = open.get(key);
          if (before && before.version !== version) seen.moved++;
          if (!before && closed.has(key)) seen.reopened++;
          expected.set(key, { day: before?.day ?? day, version });
        }
      }
      for (const key of open.keys()) if (!expected.has(key)) closed.add(key);
      open = expected;
      assert.deepEqual(
        exposures(fleet).map((e) => [`${e.deployment_id}/${e.advisory_id}`, e.opened_day, e.version]),
        [...open].map(([key, e]) => [key, e.day, e.version]).sort(([a], [b]) => (a < b ? -1 : 1)),
      );
    }
  }
  assert.ok(seen.moved > 100 && seen.reopened > 100, JSON.stringify(seen));
});

test('a scan and a change answer with the whole record', async () => {
  const { client } = await fresh();
  for (const name of ['zeta', 'alpha', 'mid']) {
    await client.post('/releases', 'feed', { package: name, version: '1.0.0', day: 1 });
  }
  const packages = ['zeta', 'alpha', 'mid'].map((name) => ({ package: name, version: '1.0.0' }));
  const deployment = {
    deployment_id: 'd1', team_id: 't1', criticality: 3, windows: [3, 0],
    packages: [packages[1], packages[2], packages[0]].map((p) => ({ ecosystem: 'plain', ...p })), last_scan_day: 4,
  };
  assert.deepEqual(await client.post('/deployments/d1/scans', 'scanner', { day: 4, packages }),
    { status: 200, body: { deployment } });
  assert.deepEqual(await client.post('/deployments/d1/changes', 'ops', { day: 6, windows: [5, 1] }),
    { status: 200, body: { deployment: { ...deployment, windows: [5, 1] } } });
  const changed = { deployment: { ...deployment, windows: [5, 1], criticality: 5 } };
  assert.deepEqual(await client.post('/deployments/d1/changes', 'ops', { day: 7, criticality: 5 }),
    { status: 200, body: changed });
  assert.deepEqual((await client.get('/deployments/d1')).body, changed);
});

test('a plan uses the windows a change gave', async () => {
  const { client } = await fresh();
  for (const version of ['1.0.0', '2.0.0']) await client.post('/releases', 'feed', { package: 'libz', version, day: 0 });
  await client.post('/advisories', 'feed', {
    advisory_id: 'A1', package: 'libz', ranges: [{ introduced: null, fixed: '2.0.0' }], severity: 50, likelihood: 0, day: 0,
  });
  await client.post('/deployments/d1/scans', 'scanner', { day: 0, packages: [{ package: 'libz', version: '1.0.0' }] });
  await client.post('/deployments/d1/changes', 'ops', { day: 0, windows: [1] });
  const upgrades = async (day: number) => (await client.post('/plans', 'ops', { day, slots: 1 })).body.plan.upgrades;
  assert.deepEqual(await upgrades(0), []);
  assert.deepEqual(await upgrades(1), [{ deployment_id: 'd1', ecosystem: 'plain', package: 'libz', version: '2.0.0' }]);
});

test('an advisory is published once, flagged once and read by ops only', async () => {
  const { client } = await fresh();
  const ranges = [{ introduced: '1.0.0', fixed: null }];
  const body = { advisory_id: 'A1', package: 'libz', ranges, severity: 75, likelihood: 120 };
  const { day, ...advisory } = { ...body, ecosystem: 'plain', published_day: 3, exploited_day: null as number | null, amended_day: null, withdrawn_day: null, day: 3 };
  assert.deepEqual(await client.post('/advisories', 'feed', { ...body, day }), { status: 201, body: { advisory } });
  const again = await client.post('/advisories', 'feed', { ...body, severity: 1, day });
  assert.deepEqual([again.status, again.body.error.code], [409, 'already_exists']);
  advisory.exploited_day = 9;
  assert.deepEqual(await client.post('/advisories/A1/exploited', 'feed', { day: 9 }), { status: 200, body: { advisory } });
  const flagged = await client.post('/advisories/A1/exploited', 'feed', { day: 10 });
  assert.deepEqual([flagged.status, flagged.body.error.code], [409, 'already_exploited']);
  assert.deepEqual(await client.get('/advisories/A1'), { status: 200, body: { advisory } });
  for (const token of ['team-1', 'feed', 'scanner']) {
    for (const path of ['/advisories/A1', '/summary']) {
      assert.equal((await client.get(path, token)).status, 403, `${token} ${path}`);
    }
  }
});

test('a restart keeps the plan that was answered, also when the planner would now decide otherwise', async () => {
  const folder = newFolder();
  const { client } = await fresh(folder);
  await client.post('/releases', 'feed', { package: 'libz', version: '1.0.0', day: 0 });
  await client.post('/plans', 'ops', { day: 1, slots: 2 }, 'p');
  // The same history with a plan that no planner would make from it.
  const upgrades = [{ deployment_id: 'd1', ecosystem: 'plain', package: 'libz', version: '1.0.0' }];
  const { journal, snapshot, records } = Journal.open(folder);
  const line = JSON.parse(records.at(-1)!);
  line[5] = upgrades;
  journal.replace([snapshot, ...records.slice(0, -1), JSON.stringify(line)].join('\n'));
  const second = await fresh(folder, null);
  assert.deepEqual(await second.client.post('/plans', 'ops', { day: 1, slots: 2 }, 'p'),
    { status: 201, body: { plan: { day: 1, slots: 2, upgrades } } });
});
