/** Every refusal and every limit of stage 4, from both sides. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { SETUP, start } from './client.ts';
import type { Client, Got } from './client.ts';
import { noteShown } from '../src/exposures.ts';
import type { Asked, Scan } from '../src/exposures.ts';
import type { Package, Release } from '../src/packages.ts';

const stops: (() => void)[] = [];
after(() => stops.forEach((stop) => stop()));

const day = (value: number, rest: object = {}) => ({ day: value, ...rest });
const scanOf = (value: number, version?: string) =>
  day(value, { packages: version === undefined ? [] : [{ package: 'libz', version }] });

async function fresh(folder?: string, setup?: unknown) {
  const run = await start(folder, setup);
  stops.push(run.stop);
  return run;
}

/** d1 (team t1) runs libz 1.0.0 since day 2; A1 covers it since day 3, with 30 days to fix it. */
async function seeded() {
  const run = await fresh();
  const { client } = run;
  for (const version of ['1.0.0', '1.2.0']) {
    ok(await client.post('/releases', 'feed', { package: 'libz', version, day: 0 }), 201);
  }
  ok(await client.post('/deployments/d1/scans', 'scanner', scanOf(2, '1.0.0')));
  ok(await client.post('/advisories', 'feed', {
    advisory_id: 'A1', package: 'libz', ranges: [{ introduced: '1.0.0', fixed: '1.2.0' }], severity: 75, likelihood: 120, day: 3,
  }), 201);
  return run;
}

function ok(got: Got, status = 200): any {
  assert.equal(got.status, status, JSON.stringify(got.body));
  return got.body;
}

function refused(got: Got, status: number, code: string): void {
  assert.equal(got.status, status, JSON.stringify(got.body));
  assert.equal(got.body.error.code, code);
}

/** Raises the highest accepted day and changes nothing else. */
const passDay = async (client: Client, value: number) => ok(await client.post('/deployments/d2/scans', 'scanner', scanOf(value)));

test('a scan may be 14 days late, not 15; every other write not even one', async () => {
  const { client } = await seeded();
  await passDay(client, 30);
  refused(await client.post('/deployments/d1/scans', 'scanner', scanOf(15)), 409, 'stale_time');
  ok(await client.post('/deployments/d1/scans', 'scanner', scanOf(16, '1.2.0')));
  assert.equal(ok(await client.get('/summary')).day, 30);
  for (const [path, token, body] of [
    ['/advisories/A1/amendments', 'feed', day(29, { severity: 10 })],
    ['/advisories/A1/withdrawal', 'feed', day(29)],
    ['/advisories/A1/exploited', 'feed', day(29)],
    ['/acceptances', 'ops', day(29, { deployment_id: 'd1', advisory_id: 'A1', until: 40 })],
    ['/deployments/d1/changes', 'ops', day(29, { criticality: 1 })],
  ] as const) {
    refused(await client.post(path, token, body), 409, 'stale_time');
  }
});

test('a late scan answers with the deployment as it is now, and the latest scan day stays', async () => {
  const { client } = await seeded();
  ok(await client.post('/deployments/d1/scans', 'scanner', scanOf(20, '1.2.0')));
  const { deployment } = ok(await client.post('/deployments/d1/scans', 'scanner', scanOf(10)));
  assert.deepEqual(deployment.packages, [{ ecosystem: 'plain', package: 'libz', version: '1.2.0' }]);
  assert.equal(deployment.last_scan_day, 20);
  const past = ok(await client.get('/deployments/d1?as_of=10')).deployment;
  assert.deepEqual([past.packages, past.last_scan_day], [[], 10]);
});

test('known goes from as_of to the highest day, and needs as_of', async () => {
  const { client } = await seeded();
  await passDay(client, 10);
  for (const path of ['/exposures', '/summary']) {
    for (const query of ['as_of=5&known=5', 'as_of=5&known=10', 'as_of=10&known=10']) ok(await client.get(`${path}?${query}`));
    for (const query of ['as_of=5&known=4', 'as_of=5&known=11', 'known=10', 'as_of=5&known=', 'as_of=5&known=x', 'as_of=11&known=11']) {
      refused(await client.get(`${path}?${query}`), 422, 'validation_failed');
    }
  }
});

test('a past day is summed up for itself, also once the present day was asked for', async () => {
  const { client } = await seeded();
  ok(await client.post('/deployments/d1/scans', 'scanner', scanOf(10, '1.2.0')));
  assert.equal(ok(await client.get('/summary')).open_exposures, 0);
  const past = ok(await client.get('/summary?as_of=9'));
  assert.deepEqual([past.day, past.open_exposures], [9, 1]);
  assert.deepEqual(ok(await client.get('/summary?as_of=9&known=9')), past);
  assert.equal(ok(await client.get('/summary')).day, 10);
});

test('an amendment names something to change and keeps what it does not name', async () => {
  const { client } = await seeded();
  const path = '/advisories/A1/amendments';
  refused(await client.post(path, 'feed', day(5)), 422, 'validation_failed');
  refused(await client.post(path, 'ops', day(5, { severity: 95 })), 403, 'forbidden');
  refused(await client.post('/advisories/A9/amendments', 'feed', day(5, { severity: 95 })), 404, 'not_found');
  const { advisory } = ok(await client.post(path, 'feed', day(5, { severity: 95 })));
  assert.deepEqual([advisory.severity, advisory.amended_day, advisory.withdrawn_day, advisory.published_day], [95, 5, null, 3]);
  assert.deepEqual(advisory.ranges, [{ introduced: '1.0.0', fixed: '1.2.0' }]);
  const open = async (query: string) => ok(await client.get(`/exposures${query}`)).exposures[0];
  assert.deepEqual([(await open('')).opened_day, (await open('')).fix_by], [3, 10], 'the days of the new severity, from the same start');
  assert.equal((await open('?as_of=4')).fix_by, 33);
  assert.equal(ok(await client.post(path, 'feed', day(6, { ranges: [{ introduced: '1.2.0', fixed: null }] }))).advisory.severity, 95);
  assert.deepEqual(ok(await client.get('/exposures')).exposures, []);
});

test('a withdrawn advisory covers nothing and cannot be amended, withdrawn or flagged', async () => {
  const { client } = await seeded();
  ok(await client.post('/advisories/A1/exploited', 'feed', day(4)));
  refused(await client.post('/advisories/A1/withdrawal', 'feed', day(5, { severity: 1 })), 422, 'validation_failed');
  refused(await client.post('/advisories/A1/withdrawal', 'scanner', day(5)), 403, 'forbidden');
  const { advisory } = ok(await client.post('/advisories/A1/withdrawal', 'feed', day(5)));
  assert.deepEqual([advisory.withdrawn_day, advisory.amended_day, advisory.exploited_day], [5, null, 4]);
  assert.equal(ok(await client.get('/summary')).open_exposures, 0);
  assert.equal(ok(await client.get('/summary?as_of=4')).open_exposures, 1);
  refused(await client.post('/advisories/A1/amendments', 'feed', day(6, { severity: 1 })), 409, 'withdrawn');
  refused(await client.post('/advisories/A1/withdrawal', 'feed', day(6)), 409, 'withdrawn');
  refused(await client.post('/advisories/A1/exploited', 'feed', day(6, { since: 1 })), 409, 'withdrawn');
  refused(await client.post('/advisories/A1/withdrawal', 'feed', day(4)), 409, 'stale_time');
});

test('a flag may name a day since the publication, and is checked for the earlier flag first', async () => {
  const { client } = await seeded();
  const path = '/advisories/A1/exploited';
  await passDay(client, 9);
  refused(await client.post(path, 'feed', day(9, { since: 10 })), 422, 'validation_failed');
  refused(await client.post(path, 'feed', day(9, { since: -1 })), 422, 'validation_failed');
  refused(await client.post(path, 'feed', day(9, { since: 2 })), 409, 'before_publication');
  assert.equal(ok(await client.post(path, 'feed', day(9, { since: 3 }))).advisory.exploited_day, 3);
  const exploited = async (query: string) => ok(await client.get(`/summary?${query}`)).exploited_open;
  assert.deepEqual([await exploited('as_of=3'), await exploited('as_of=3&known=8'), await exploited('as_of=3&known=9')], [1, 0, 1]);
  refused(await client.post(path, 'feed', day(9, { since: 2 })), 409, 'already_exploited');
});

test('a risk is accepted by its team or by ops, for an open exposure', async () => {
  const { client } = await seeded();
  const body = (value: number, rest: object = {}) => day(value, { deployment_id: 'd1', advisory_id: 'A1', until: 40, ...rest });
  const accept = (token: string, sent: object, key?: string) => client.post('/acceptances', token, sent, key);
  refused(await accept('scanner', body(34)), 403, 'forbidden');
  refused(await accept('feed', body(34)), 403, 'forbidden');
  refused(await accept('ops', body(34, { until: 33 })), 422, 'validation_failed');
  refused(await accept('ops', body(2, { deployment_id: 'zz' })), 409, 'stale_time');
  refused(await accept('ops', body(34, { deployment_id: 'zz', advisory_id: 'zz' })), 404, 'not_found');
  refused(await accept('team-2', body(34)), 404, 'not_found');
  refused(await accept('ops', body(34, { advisory_id: 'zz' })), 409, 'not_exposed');
  refused(await accept('ops', body(34, { deployment_id: 'd2' })), 409, 'not_exposed');
  await passDay(client, 34);
  assert.equal(ok(await client.get('/summary')).overdue, 1);
  assert.deepEqual(ok(await accept('team-1', body(34), 'k'), 201),
    { acceptance: { deployment_id: 'd1', advisory_id: 'A1', from: 34, until: 40 } });
  refused(await accept('team-1', body(2), 'k'), 409, 'idempotency_key_reuse');
  ok(await accept('ops', body(34, { until: 34 })), 201);
  const [exposure] = ok(await client.get('/exposures')).exposures;
  assert.deepEqual([exposure.accepted_until, exposure.overdue, exposure.fix_by], [40, false, 33]);
  assert.deepEqual(ok(await client.get('/summary')), { day: 34, open_exposures: 1, overdue: 0, exploited_open: 0, risk: 0 });
  await passDay(client, 41);
  const [later] = ok(await client.get('/exposures')).exposures;
  assert.deepEqual([later.accepted_until, later.overdue], [null, true]);
  assert.equal(ok(await client.get('/exposures?as_of=40')).exposures[0].accepted_until, 40);
});

test('after taking over a stage 3 service its highest day is the lowest for late scans and known, until a reset', async () => {
  const { document, tokens } = JSON.parse(readFileSync(new URL('./stage-3-export.json', import.meta.url), 'utf8'));
  const first = await fresh();
  ok(await first.client.post('/_test/import', '', document), 204);
  const taken = ok(await first.client.get('/summary')).day;
  assert.ok(taken >= 1);
  const scan = (client: Client, value: number) => client.post('/deployments/d1/scans', tokens.scanner, scanOf(value));
  const limits = async (client: Client) => {
    refused(await scan(client, taken - 1), 409, 'stale_time');
    refused(await client.get(`/summary?as_of=${taken - 1}&known=${taken - 1}`), 422, 'validation_failed');
    ok(await client.get(`/summary?as_of=${taken - 1}&known=${taken}`));
    ok(await client.get(`/summary?as_of=${taken - 1}`));
  };
  await limits(first.client);
  ok(await scan(first.client, taken + 5));
  await limits(first.client);
  ok(await scan(first.client, taken));
  first.stop();
  const restarted = await fresh(first.folder, null);
  await limits(restarted.client);
  const second = await fresh();
  ok(await second.client.post('/_test/import', '', ok(await restarted.client.get('/_test/export'))), 204);
  await limits(second.client);
  ok(await second.client.post('/_test/reset', '', SETUP), 204);
  await passDay(second.client, taken + 5);
  ok(await second.client.post('/deployments/d1/scans', 'scanner', scanOf(taken - 1)));
  ok(await second.client.get(`/summary?as_of=${taken - 1}&known=${taken - 1}`));
});

test('an upgrade is noted as shown by the earliest scan that has it, with the day that scan had arrived by', () => {
  const pkg = {} as Package;
  const at = (position: number) => ({ position }) as Release;
  const asked = (planDay: number): Asked =>
    ({ planDay, deployment: null as never, package: pkg, release: at(3), shownDay: null, seenDay: null });
  const scan = (value: number, position?: number): Scan => ({
    moment: { day: value, order: 0 },
    runs: new Map(position === undefined ? [] : [[pkg, { release: at(position), version: '' }]]),
  });
  const list = [asked(5), asked(9)];
  const noted = () => list.map(({ shownDay, seenDay }) => [shownDay, seenDay]);
  noteShown(list, scan(7, 2), 7);
  noteShown(list, scan(7), 7);
  noteShown(list, scan(4, 3), 7);
  assert.deepEqual(noted(), [[null, null], [null, null]], 'an older version, no package, a scan before the plan');
  noteShown(list, scan(8, 4), 12);
  assert.deepEqual(noted(), [[8, 12], [null, null]]);
  noteShown(list, scan(12, 3), 12);
  assert.deepEqual(noted(), [[8, 12], [12, 12]]);
  noteShown(list, scan(5, 3), 13);
  assert.deepEqual(noted(), [[5, 13], [12, 12]], 'a later late scan of an earlier day counts');
});
