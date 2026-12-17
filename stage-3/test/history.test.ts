import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { Timeline } from '../src/history.ts';
import { newFolder, start } from './client.ts';
import type { Client } from './client.ts';

const stops: (() => void)[] = [];
after(() => stops.forEach((stop) => stop()));

async function fresh(folder?: string, setup?: unknown) {
  const run = await start(folder, setup);
  stops.push(run.stop);
  return run;
}

function randomFrom(seed: number): (below: number) => number {
  return (below) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * below);
  };
}

const range = (introduced: string | null, fixed: string | null) => ({ introduced, fixed });

test('a timeline keeps the last value of each day', () => {
  const line = new Timeline('start');
  assert.deepEqual([line.latest, line.at(0), line.at(99)], ['start', 'start', 'start']);
  line.set(2, 'a');
  line.set(2, 'b');
  line.set(5, 'c');
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((day) => line.at(day)), ['start', 'start', 'b', 'b', 'b', 'c', 'c']);
  assert.equal(line.latest, 'c');
});

const READS = [
  '/exposures?limit=500', '/exposures?limit=2', '/exposures?limit=2&after=d1/A3', '/exposures?ecosystem=wren',
  '/exposures?deployment_id=d1', '/summary', '/deployments/d1', '/deployments/d2',
];
const withDay = (path: string, day: number) => `${path}${path.includes('?') ? '&' : '?'}as_of=${day}`;

async function readAll(client: Client, day?: number): Promise<string[]> {
  const paths = READS.map((path) => (day === undefined ? path : withDay(path, day)));
  return Promise.all(paths.map(async (path) => {
    const { status, text } = await client.raw('GET', path, 'ops');
    assert.equal(status, 200, path);
    return text;
  }));
}

test('a past day reads as it did at its own end', async () => {
  const random = randomFrom(5);
  const folder = newFolder();
  const { client } = await fresh(folder);
  const released = new Map<string, string[]>();
  const flagged = new Set<number>();
  const seen: string[][] = [];
  let advisories = 0;
  for (let day = 0; day < 60; day++) {
    for (let step = random(10); step > 0; step--) {
      const name = `p${random(4)}`;
      const ecosystem = random(2) ? 'wren' : 'plain';
      const id = `${ecosystem} ${name}`;
      const version = `${random(4)}.${random(4)}.0`;
      const kind = random(10);
      if (kind < 3 || released.size < 4) {
        if (released.get(id)?.includes(version)) continue;
        released.set(id, [...(released.get(id) ?? []), version]);
        const requires = [0, 1, 2, 3].filter((n) => `p${n}` !== name && random(3) === 0)
          .map((n) => ({ package: `p${n}`, range: range(null, random(2) ? '3.0.0' : null) }));
        assert.equal((await client.post('/releases', 'feed', { ecosystem, package: name, version, day, requires })).status, 201);
      } else if (kind < 5) {
        const ranges = [range(random(2) ? null : '1.0.0', random(2) ? null : '3.1.0')];
        await client.post('/advisories', 'feed', {
          advisory_id: `A${advisories++}`, ecosystem, package: name, ranges, severity: random(101), likelihood: 0, day,
        });
      } else if (kind === 5 && advisories > 0) {
        const number = random(advisories);
        if (!flagged.has(number)) await client.post(`/advisories/A${number}/exploited`, 'feed', { day });
        flagged.add(number);
      } else if (kind === 6) {
        const change = random(2) ? { criticality: 1 + random(5) } : { windows: [random(7)] };
        await client.post(`/deployments/d${1 + random(2)}/changes`, 'ops', { day, ...change });
      } else {
        const packages = [...released].filter(() => random(4) > 0).map(([key, versions]) => {
          const [eco, pkg] = key.split(' ');
          return { ecosystem: eco, package: pkg, version: versions[random(versions.length)] };
        });
        assert.equal((await client.post(`/deployments/d${1 + random(2)}/scans`, 'scanner', { day, packages })).status, 200);
      }
    }
    // A plan on every day makes it the highest accepted day, so that reads without as_of show its end.
    assert.equal((await client.post('/plans', 'ops', { day, slots: 1 })).status, 201);
    seen.push(await readAll(client));
  }
  const different = new Set(seen.map(([exposures]) => exposures)).size;
  assert.ok(different > 25, `${different} different lists of exposures`);
  const document = (await client.call('GET', '/_test/export')).body;
  const moved = await fresh();
  assert.equal((await moved.client.post('/_test/import', '', document)).status, 204);
  for (const run of [client, (await fresh(folder, null)).client, moved.client]) {
    for (const [day, texts] of seen.entries()) assert.deepEqual(await readAll(run, day), texts, `day ${day}`);
  }
});

test('days without a request show the fleet of the last one, judged by their own date', async () => {
  const { client } = await fresh();
  await client.post('/releases', 'feed', { package: 'libz', version: '1.0.0', day: 1 });
  await client.post('/deployments/d1/scans', 'scanner', { day: 1, packages: [{ package: 'libz', version: '1.0.0' }] });
  const advisory = { advisory_id: 'A1', package: 'libz', ranges: [range(null, null)], severity: 90, likelihood: 0, day: 2 };
  await client.post('/advisories', 'feed', advisory);
  await client.post('/advisories/A1/exploited', 'feed', { day: 12 });
  await client.post('/deployments/d1/changes', 'ops', { day: 14, criticality: 1 });
  const summary = async (day: number) => {
    const { body } = await client.get(`/summary?as_of=${day}`);
    return [body.day, body.open_exposures, body.overdue, body.exploited_open, body.risk];
  };
  assert.deepEqual(await summary(1), [1, 0, 0, 0, 0]);
  assert.deepEqual(await summary(2), [2, 1, 0, 0, 3 * 90]);
  assert.deepEqual(await summary(9), [9, 1, 0, 0, 3 * 90]);
  assert.deepEqual(await summary(10), [10, 1, 1, 0, 3 * 90 * 5]);
  assert.deepEqual(await summary(12), [12, 1, 1, 1, 3 * 90 * 5 * 10]);
  assert.deepEqual(await summary(14), [14, 1, 1, 1, 90 * 5 * 10]);
  const scanned = async (day: number) => (await client.get(`/deployments/d1?as_of=${day}`)).body.deployment;
  assert.deepEqual([(await scanned(0)).last_scan_day, (await scanned(0)).packages], [null, []]);
  assert.deepEqual([(await scanned(13)).last_scan_day, (await scanned(13)).criticality], [1, 3]);
});

test('as_of is a day from 0 to the highest accepted one', async () => {
  const { client } = await fresh();
  await client.post('/releases', 'feed', { package: 'libz', version: '1.0.0', day: 7 });
  for (const path of ['/exposures', '/summary', '/deployments/d1']) {
    for (const day of ['0', '7']) assert.equal((await client.get(`${path}?as_of=${day}`)).status, 200, `${path} ${day}`);
    for (const day of ['8', '-1', '', '1.5', 'x', '1e0', '%2B1', '9'.repeat(400)]) {
      const { status, body } = await client.get(`${path}?as_of=${day}`);
      assert.deepEqual([status, body.error?.code], [422, 'validation_failed'], `${path} ${day}`);
    }
  }
  const code = async (path: string, token: string) => (await client.get(path, token)).status;
  assert.equal(await code('/deployments/zz?as_of=99', 'ops'), 404);
  assert.equal(await code('/deployments/d2?as_of=99', 'team-1'), 404);
  assert.equal(await code('/exposures?deployment_id=zz&as_of=99', 'ops'), 422);
  assert.equal(await code('/exposures?deployment_id=zz&as_of=7', 'ops'), 404);
  assert.equal(await code('/summary?as_of=99', 'team-1'), 403);
});

test('a past day shows the version text, the via and the exposure of that day', async () => {
  const { client } = await fresh();
  const wren = (name: string, version: string) => ({ ecosystem: 'wren', package: name, version });
  await client.post('/releases', 'feed', { ...wren('libz', '1.0.0'), day: 0 });
  await client.post('/releases', 'feed', { ...wren('libz', '1.1.0'), day: 0 });
  await client.post('/releases', 'feed',
    { ...wren('api', '1.0.0'), day: 0, requires: [{ package: 'libz', range: range(null, null) }] });
  await client.post('/advisories', 'feed',
    { advisory_id: 'A1', ...wren('libz', ''), version: undefined, ranges: [range(null, '1.1.0')], severity: 50, likelihood: 0, day: 0 });
  const scans: [number, ReturnType<typeof wren>[]][] = [
    [1, [wren('libz', '1.0.0')]],
    [2, [wren('libz', '1.0.0+linux')]], // the same version, written otherwise
    [3, [wren('libz', '1.0.0+linux'), wren('api', '1.0.0')]],
    [4, [wren('libz', '1.1.0')]],
    [5, [wren('libz', '1.0.0')]], // opened and closed on one day
    [5, [wren('libz', '1.1.0')]],
    [6, [wren('libz', '1.0.0')]], // a new exposure
  ];
  for (const [day, packages] of scans) await client.post('/deployments/d1/scans', 'scanner', { day, packages });
  const shown = async (day: number) => (await client.get(`/exposures?as_of=${day}`)).body.exposures
    .map((e: any) => [e.version, e.via.join(' '), e.opened_day].join(', '));
  assert.deepEqual(await Promise.all([0, 1, 2, 3, 4, 5, 6].map(shown)),
    [[], ['1.0.0, libz, 1'], ['1.0.0+linux, libz, 1'], ['1.0.0+linux, api, 1'], [], [], ['1.0.0, libz, 6']]);
});
