import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { Client, newFolder, SETUP, start } from './client.ts';
import type { Got } from './client.ts';

const stops: (() => void)[] = [];
after(() => stops.forEach((stop) => stop()));

async function fresh(folder?: string, setup?: unknown) {
  const run = await start(folder, setup);
  stops.push(run.stop);
  return run;
}

function refused(got: Got, status: number, code: string): void {
  assert.equal(got.status, status, JSON.stringify(got.body));
  assert.equal(got.body.error.code, code);
  assert.equal(typeof got.body.error.message, 'string');
}

const range = (introduced: string | null, fixed: string | null) => ({ introduced, fixed });
const advisory = (advisory_id: string, severity: number, day: number, ranges = [range('1.0.0', '1.2.0')]) =>
  ({ advisory_id, package: 'libz', ranges, severity, likelihood: 120, day });

/** libz 1.0.0 to 1.2.0 released, d1 runs 1.0.0 since day 2, A1 published on day 3. */
async function seeded() {
  const run = await fresh();
  const { client } = run;
  for (const version of ['1.10.0', '1.0.0', '1.2.0']) {
    assert.equal((await client.post('/releases', 'feed', { package: 'libz', version, day: 0 })).status, 201);
  }
  const scan = { day: 2, packages: [{ package: 'libz', version: '1.0.0' }] };
  assert.equal((await client.post('/deployments/d1/scans', 'scanner', scan)).status, 200);
  assert.equal((await client.post('/advisories', 'feed', advisory('A1', 75, 3))).status, 201);
  return run;
}

test('health needs no token and other endpoints answer 401, 403 and 404', async () => {
  const { client } = await fresh();
  assert.equal((await client.call('GET', '/health')).status, 200);
  refused(await client.call('GET', '/summary'), 401, 'unauthenticated');
  refused(await client.get('/summary', 'nobody'), 401, 'unauthenticated');
  refused(await client.get('/summary', 'team-1'), 403, 'forbidden');
  refused(await client.get('/deployments/d1', 'scanner'), 403, 'forbidden');
  refused(await client.get('/deployments/d1', 'team-2'), 404, 'not_found');
  refused(await client.get('/deployments/zz'), 404, 'not_found');
  refused(await client.get('/advisories/A9'), 404, 'not_found');
  refused(await client.get('/nothing'), 404, 'not_found');
  assert.deepEqual((await client.get('/deployments/d1', 'team-1')).body, {
    deployment: {
      deployment_id: 'd1', team_id: 't1', criticality: 3, windows: [3, 0], packages: [], last_scan_day: null,
    },
  });
});

test('the dashboard page needs no token and is HTML', async () => {
  const { client } = await fresh();
  const page = await client.raw('GET', '/dashboard');
  assert.equal(page.status, 200);
  assert.equal(page.type, 'text/html; charset=utf-8');
  assert.ok(page.text.includes('data-testid="dashboard-open"'));
  assert.equal((await client.raw('GET', '/health')).type, 'application/json');
});

test('a write is checked for token, permission, path, body, key, day and state in that order', async () => {
  const { client } = await seeded();
  const path = '/deployments/d1/scans';
  const good = { day: 20, packages: [] };
  assert.equal((await client.post(path, 'scanner', good, 'k')).status, 200);
  refused(await client.post('/deployments/zz/scans', 'nobody', '{'), 401, 'unauthenticated');
  refused(await client.post('/deployments/zz/scans', 'ops', '{'), 403, 'forbidden');
  refused(await client.post('/deployments/zz/scans', 'scanner', '{', 'k'), 404, 'not_found');
  refused(await client.post(path, 'scanner', '{', 'k'), 422, 'validation_failed');
  refused(await client.post(path, 'scanner', good, null), 422, 'validation_failed');
  refused(await client.post(path, 'scanner', good, 'x'.repeat(201)), 422, 'validation_failed');
  refused(await client.post(path, 'scanner', { day: 5, packages: [] }, 'k'), 409, 'idempotency_key_reuse');
  const unknown = [{ package: 'libz', version: '9.9.9' }];
  refused(await client.post(path, 'scanner', { day: 5, packages: unknown }), 409, 'stale_time');
  refused(await client.post(path, 'scanner', { day: 6, packages: unknown }), 409, 'unknown_release');
});

test('a refused write does not raise the day', async () => {
  const { client } = await seeded();
  refused(await client.post('/releases', 'feed', { package: 'libz', version: '1.0.0', day: 50 }), 409, 'already_released');
  assert.equal((await client.get('/summary')).body.day, 3);
});

test('an exposure opens by publication and by scan, keeps its fix-by day, closes and reopens as a new one', async () => {
  const { client } = await seeded();
  const open = async () => (await client.get('/exposures')).body.exposures;
  assert.deepEqual(await open(), [{
    deployment_id: 'd1', advisory_id: 'A1', ecosystem: 'plain', package: 'libz', version: '1.0.0', via: ['libz'],
    opened_day: 3, fix_by: 33, exploited: false, overdue: false, accepted_until: null,
  }]);
  const scan = (day: number, version: string) =>
    client.post('/deployments/d1/scans', 'scanner', { day, packages: [{ package: 'libz', version }] });
  await client.post('/releases', 'feed', { package: 'libz', version: '1.1.0', day: 4 });
  await scan(5, '1.1.0');
  assert.deepEqual((await open()).map((e: any) => [e.version, e.opened_day, e.fix_by]), [['1.1.0', 3, 33]]);
  await client.post('/deployments/d1/changes', 'ops', { day: 33, criticality: 5 });
  assert.equal((await open())[0].overdue, false);
  await scan(34, '1.1.0');
  await client.post('/advisories/A1/exploited', 'feed', { day: 34 });
  assert.deepEqual([(await open())[0].overdue, (await open())[0].exploited], [true, true]);
  assert.deepEqual((await client.get('/summary')).body,
    { day: 34, open_exposures: 1, overdue: 1, exploited_open: 1, risk: 5 * 75 * 10 * 5 });
  await scan(35, '1.2.0');
  assert.deepEqual(await open(), []);
  await scan(36, '1.0.0');
  assert.deepEqual((await open()).map((e: any) => [e.opened_day, e.fix_by, e.exploited]), [[36, 66, true]]);
});

test('fix-by follows the severity bands', async () => {
  const { client } = await seeded();
  const bands = [[100, 7], [90, 7], [89, 30], [70, 30], [69, 90], [40, 90], [39, 180], [0, 180]];
  for (const [severity] of bands) await client.post('/advisories', 'feed', advisory(`S${severity}`, severity, 3));
  const { exposures } = (await client.get('/exposures')).body;
  for (const [severity, days] of bands) {
    assert.equal(exposures.find((e: any) => e.advisory_id === `S${severity}`).fix_by, 3 + days);
  }
});

test('an advisory may come before the first release of its package', async () => {
  const { client } = await fresh();
  await client.post('/advisories', 'feed', advisory('A1', 95, 1, [range(null, null)]));
  await client.post('/releases', 'feed', { package: 'libz', version: '0.0.1', day: 2 });
  await client.post('/deployments/d2/scans', 'scanner', { day: 4, packages: [{ package: 'libz', version: '0.0.1' }] });
  assert.equal((await client.get('/exposures', 'team-2')).body.exposures[0].fix_by, 11);
  assert.deepEqual((await client.get('/exposures', 'team-1')).body, { exposures: [], has_more: false });
});

test('the exposure list pages in order and keeps teams apart', async () => {
  const { client } = await seeded();
  await client.post('/deployments/d2/scans', 'scanner', { day: 4, packages: [{ package: 'libz', version: '1.0.0' }] });
  for (const id of ['a', 'B', 'A10']) await client.post('/advisories', 'feed', advisory(id, 10, 4));
  const ids = async (query: string, token = 'ops') => {
    const { body } = await client.get(`/exposures${query}`, token);
    return [body.exposures.map((e: any) => `${e.deployment_id}/${e.advisory_id}`).join(' '), body.has_more];
  };
  assert.deepEqual(await ids(''), ['d1/A1 d1/A10 d1/B d1/a d2/A1 d2/A10 d2/B d2/a', false]);
  assert.deepEqual(await ids('?limit=2'), ['d1/A1 d1/A10', true]);
  assert.deepEqual(await ids('?limit=3&after=d1/B'), ['d1/a d2/A1 d2/A10', true]);
  assert.deepEqual(await ids('?limit=4&after=d1%2Fa'), ['d2/A1 d2/A10 d2/B d2/a', false]);
  assert.deepEqual(await ids('?after=d1z/A'), ['d2/A1 d2/A10 d2/B d2/a', false]);
  assert.deepEqual(await ids('?deployment_id=d1&limit=4', 'team-1'), ['d1/A1 d1/A10 d1/B d1/a', false]);
  assert.deepEqual(await ids('?after=d1/a', 'team-1'), ['', false]);
  refused(await client.get('/exposures?deployment_id=d2', 'team-1'), 404, 'not_found');
  refused(await client.get('/exposures?deployment_id=zz'), 404, 'not_found');
  for (const query of ['limit=0', 'limit=501', 'limit=x', 'after=d1', 'after=a/b/c']) {
    refused(await client.get(`/exposures?${query}`), 422, 'validation_failed');
  }
});

test('a plan is made once a day and changes nothing that runs', async () => {
  const { client } = await seeded();
  const plan = await client.post('/plans', 'ops', { day: 7, slots: 3 });
  assert.equal(plan.status, 201);
  assert.deepEqual([plan.body.plan.day, plan.body.plan.slots], [7, 3]);
  const [upgrade, ...more] = plan.body.plan.upgrades;
  assert.deepEqual(more, []);
  assert.equal(upgrade.deployment_id, 'd1');
  assert.ok(['1.2.0', '1.10.0'].includes(upgrade.version));
  refused(await client.post('/plans', 'ops', { day: 7, slots: 3 }), 409, 'already_planned');
  assert.equal((await client.get('/deployments/d1')).body.deployment.packages[0].version, '1.0.0');
  assert.deepEqual((await client.post('/plans', 'ops', { day: 8, slots: 3 })).body.plan.upgrades, []);
  assert.deepEqual((await client.post('/plans', 'ops', { day: 10, slots: 0 })).body.plan.upgrades, []);
});

test('a new token replaces the old one, which stays taken', async () => {
  const { client } = await seeded();
  const release = { package: 'libz', version: '3.0.0', day: 3 };
  const first = await client.post('/releases', 'feed', release, 'kept');
  assert.deepEqual(await client.post('/tokens', 'ops', { role: 'feed', token: 'feed-2', day: 4 }),
    { status: 200, body: { token: { role: 'feed', day: 4 } } });
  refused(await client.post('/releases', 'feed', release, 'kept'), 401, 'unauthenticated');
  assert.deepEqual(await client.post('/releases', 'feed-2', release, 'kept'), first);
  for (const token of ['feed', 'feed-2', 'ops', 'team-1']) {
    refused(await client.post('/tokens', 'ops', { team_id: 't1', token, day: 4 }), 409, 'token_taken');
  }
  refused(await client.post('/tokens', 'ops', { team_id: 't9', token: 'feed', day: 4 }), 404, 'not_found');
  refused(await client.post('/tokens', 'ops', { team_id: 't9', token: 'feed', day: 1 }), 409, 'stale_time');
  refused(await client.post('/tokens', 'ops', { role: 'ops', token: 'n', day: 4 }), 422, 'validation_failed');
  await client.post('/tokens', 'ops', { team_id: 't1', token: 'team-1b', day: 4 });
  refused(await client.get('/deployments/d1', 'team-1'), 401, 'unauthenticated');
  assert.equal((await client.get('/deployments/d1', 'team-1b')).status, 200);
});

test('a repeat gets the first answer, also a refusal, whatever the day is now', async () => {
  const { client } = await seeded();
  const late = { package: 'libz', version: '4.0.0', day: 1 };
  const refusal = await client.post('/releases', 'feed', late, 'r1');
  refused(refusal, 409, 'stale_time');
  const made = await client.post('/releases', 'feed', { ...late, day: 9 }, 'r2');
  await client.post('/plans', 'ops', { day: 20, slots: 1 }, 'r2');
  assert.deepEqual(await client.post('/releases', 'feed', late, 'r1'), refusal);
  assert.deepEqual(await client.post('/releases', 'feed', '{"day":9, "version":"4.0.0","package":"libz"}', 'r2'), made);
  refused(await client.post('/releases', 'feed', { ...late, day: 21 }, 'r2'), 409, 'idempotency_key_reuse');
  refused(await client.post('/advisories', 'feed', advisory('A7', 1, 21), 'r2'), 409, 'idempotency_key_reuse');
  assert.equal((await client.get('/summary')).body.day, 20);
});

test('simultaneous repeats of one plan make one plan', async () => {
  const { client } = await seeded();
  const answers = await Promise.all(
    Array.from({ length: 50 }, (_, i) => client.post('/plans', 'ops', { day: 7, slots: 3 }, i % 2 ? 'same' : `k${i}`)),
  );
  const made = answers.filter((answer) => answer.status === 201);
  const same = answers.filter((_, i) => i % 2);
  assert.ok(made.length === 1 || made.length === same.length);
  assert.equal(new Set(same.map((answer) => JSON.stringify(answer))).size, 1);
});

/** Everything the reads can show, and repeats of earlier writes. */
async function view(client: Client) {
  const reads = ['/summary', '/exposures', '/deployments/d1', '/deployments/d2', '/advisories/A1'];
  return Promise.all([
    ...reads.map((path) => client.get(path)),
    client.post('/plans', 'ops', { day: 7, slots: 3 }, 'plan-7'),
    client.post('/plans', 'ops', { day: 1, slots: 3 }, 'plan-1'),
    client.get('/deployments/d1', 'team-1b'),
    client.get('/deployments/d1', 'team-1'),
  ]);
}

async function busy() {
  const run = await seeded();
  await run.client.post('/plans', 'ops', { day: 7, slots: 3 }, 'plan-7');
  await run.client.post('/plans', 'ops', { day: 1, slots: 3 }, 'plan-1');
  await run.client.post('/tokens', 'ops', { team_id: 't1', token: 'team-1b', day: 8 });
  return run;
}

test('a start on the same folder continues where the last process stopped', async () => {
  const { client, folder } = await busy();
  const before = await view(client);
  const second = await fresh(folder, null);
  assert.deepEqual(await view(second.client), before);
});

test('an import behaves as the exporter, also after a restart and when the document was re-encoded', async () => {
  const { client } = await busy();
  const before = await view(client);
  const document = (await client.call('GET', '/_test/export')).body;
  const { client: other, folder } = await fresh();
  const sorted = { records: document.records, digest: document.digest, format: document.format };
  assert.equal((await other.post('/_test/import', '', JSON.stringify(sorted, null, 2))).status, 204);
  assert.deepEqual(await view(other), before);
  assert.deepEqual((await other.call('GET', '/_test/export')).body, document);
  const third = await fresh(folder, null);
  assert.deepEqual(await view(third.client), before);
});

test('a foreign, cut or altered document is refused and changes nothing', async () => {
  const { client } = await busy();
  const before = await view(client);
  const document = (await client.call('GET', '/_test/export')).body;
  const altered = document.records.with(-1, document.records.at(-1).replace('"day":8', '"day":9'));
  const documents = [
    '', '{', [], {}, SETUP, null,
    { ...document, extra: 1 },
    { ...document, records: altered },
    { ...document, records: document.records.slice(0, -1) },
    { ...document, digest: 'x' },
  ];
  for (const candidate of documents) {
    refused(await client.post('/_test/import', '', JSON.stringify(candidate)), 422, 'validation_failed');
  }
  refused(await client.post('/_test/reset', '', { ...SETUP, ops_token: 'feed' }), 422, 'validation_failed');
  assert.deepEqual(await view(client), before);
});

test('a reset forgets everything', async () => {
  const { client } = await busy();
  assert.deepEqual(await client.post('/_test/reset', '', SETUP), { status: 204, body: null });
  assert.deepEqual((await client.get('/summary')).body,
    { day: 0, open_exposures: 0, overdue: 0, exploited_open: 0, risk: 0 });
  refused(await client.get('/advisories/A1'), 404, 'not_found');
  assert.equal((await client.post('/plans', 'ops', { day: 1, slots: 3 }, 'plan-1')).status, 201);
});

test('every answered write survives a kill in the middle of concurrent writes', async () => {
  const folder = newFolder();
  const port = await freePort();
  const launch = async () => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/server.ts', import.meta.url))], {
      env: { ...process.env, PORT: String(port), DATA_DIR: folder },
      stdio: 'inherit',
    });
    stops.push(() => child.kill('SIGKILL'));
    const client = new Client(`http://127.0.0.1:${port}`);
    for (let attempt = 0; attempt < 200; attempt++) {
      const up = await client.call('GET', '/health').then(() => true, () => false);
      if (up) return { child, client };
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('the service did not start');
  };
  const LANES = 20;
  const deployments = Array.from({ length: LANES }, (_, lane) => (
    { deployment_id: `d${lane}`, team_id: 't1', criticality: 3, windows: [0] }
  ));
  const first = await launch();
  await first.client.post('/_test/reset', '', { ...SETUP, deployments });
  await first.client.post('/releases', 'feed', { package: 'libz', version: '1.0.0', day: 14 });
  const packages = [{ package: 'libz', version: '1.0.0' }];
  const ranges = [range(null, null)];
  /** One life of an advisory of its own, with scans two weeks late in between. */
  const life = (lane: number, n: number): [path: string, caller: string, body: object][] => {
    const id = `A${lane}-${n}`;
    const scans = `/deployments/d${lane}/scans`;
    return [
      ['/releases', 'feed', { package: 'libz', version: `2.${lane}.${n}`, day: 14 }],
      ['/advisories', 'feed', advisory(id, 75, 14, ranges)],
      [scans, 'scanner', { day: 1 + (n % 13), packages }],
      ['/acceptances', 'team-1', { deployment_id: `d${lane}`, advisory_id: id, until: 20, day: 14 }],
      [`/advisories/${id}/amendments`, 'feed', { day: 14, severity: 95 }],
      [`/advisories/${id}/exploited`, 'feed', { day: 14, since: 14 }],
      [scans, 'scanner', { day: 14, packages }],
      [`/advisories/${id}/withdrawal`, 'feed', { day: 14 }],
    ];
  };
  const answered: { path: string; caller: string; body: object; key: string; answer: Got }[] = [];
  const writer = async (lane: number) => {
    for (let n = 0; n < 200; n++) {
      for (const [step, [path, caller, body]] of life(lane, n).entries()) {
        const key = `${lane}-${n}-${step}`;
        answered.push({ path, caller, body, key, answer: await first.client.post(path, caller, body, key) });
        if (answered.length === 600) first.child.kill('SIGKILL');
      }
    }
  };
  await Promise.allSettled(Array.from({ length: LANES }, (_, lane) => writer(lane)));
  assert.ok(answered.length >= 600);
  const second = await launch();
  const latest = new Map<string, object>();
  for (const { path, caller, body, key, answer } of answered) {
    assert.ok(answer.status < 300, `${path} ${JSON.stringify(answer.body)}`);
    if (answer.body.advisory) latest.set(answer.body.advisory.advisory_id, answer.body);
    if (path === '/releases') refused(await second.client.post(path, caller, body), 409, 'already_released');
    assert.deepEqual(await second.client.post(path, caller, body, key), answer);
  }
  // Each lane may have had one more write accepted that was never answered; all but its last advisory are settled.
  for (const [id, body] of latest) {
    const [lane, n] = id.slice(1).split('-').map(Number);
    if (latest.has(`A${lane}-${n + 1}`)) assert.deepEqual((await second.client.get(`/advisories/${id}`)).body, body);
  }
});

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}
