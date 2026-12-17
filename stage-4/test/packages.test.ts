/** Packages of several ecosystems, yanked releases and freezes, over HTTP. */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { start } from './client.ts';
import type { Client, Got } from './client.ts';

const stops: (() => void)[] = [];
after(() => stops.forEach((stop) => stop()));

async function fresh(folder?: string, setup?: unknown) {
  const run = await start(folder, setup);
  stops.push(run.stop);
  return run;
}

function refused(got: Got, status: number, code: string): void {
  assert.deepEqual([got.status, got.body.error?.code], [status, code], JSON.stringify(got.body));
}

const pkg = (text: string) => {
  const [ecosystem, name, version] = text.split(' ');
  return { ecosystem, package: name, version };
};
const release = (client: Client, text: string, day = 0) => client.post('/releases', 'feed', { ...pkg(text), day });
const yank = (client: Client, text: string, day = 0) => client.post('/yanks', 'feed', { ...pkg(text), day });
const scan = (client: Client, id: string, texts: string[], day = 0) =>
  client.post(`/deployments/${id}/scans`, 'scanner', { day, packages: texts.map(pkg) });
const publish = (client: Client, advisory_id: string, ecosystem: string, introduced: string | null, fixed: string | null, day = 0) =>
  client.post('/advisories', 'feed',
    { advisory_id, ecosystem, package: 'libz', ranges: [{ introduced, fixed }], severity: 75, likelihood: 100, day });
const exposures = async (client: Client, query = '', token = 'ops') =>
  (await client.get(`/exposures${query}`, token)).body.exposures.map((e: any) =>
    [e.deployment_id, e.advisory_id, e.ecosystem, e.version, e.opened_day].join(' '));

/** libz in all four ecosystems, all of it on d1, crane also on d2. */
async function seeded() {
  const run = await fresh();
  const { client } = run;
  for (const text of ['plain libz 1.0.0', 'wren libz 1.0.0-rc.1', 'heron libz 2.0', 'heron libz 2.1', 'crane libz 1.0-1']) {
    assert.equal((await release(client, text)).status, 201);
  }
  await scan(client, 'd1', ['wren libz 1.0.0-rc.1', 'plain libz 1.0.0', 'heron libz 2.0.0', 'crane libz 0:1.0-01']);
  await scan(client, 'd2', ['crane libz 1.0-1']);
  await publish(client, 'P', 'plain', null, null);
  await publish(client, 'W', 'wren', null, '1.0.0');
  await publish(client, 'H', 'heron', '2', '2.1');
  await publish(client, 'C', 'crane', null, '1.0-2');
  return run;
}

test('one name in four ecosystems is four packages, listed by ecosystem', async () => {
  const { client } = await seeded();
  assert.deepEqual((await client.get('/deployments/d1')).body.deployment.packages,
    ['crane libz 0:1.0-01', 'heron libz 2.0.0', 'plain libz 1.0.0', 'wren libz 1.0.0-rc.1'].map(pkg));
  assert.deepEqual(await exposures(client),
    ['d1 C crane 0:1.0-01 0', 'd1 H heron 2.0.0 0', 'd1 P plain 1.0.0 0', 'd1 W wren 1.0.0-rc.1 0', 'd2 C crane 1.0-1 0']);
  assert.equal((await client.get('/advisories/H')).body.advisory.ecosystem, 'heron');
  await release(client, 'plain alpha 1.0.0');
  await release(client, 'wren alpha 1.0.0');
  await scan(client, 'd2', ['wren alpha 1.0.0', 'plain alpha 1.0.0', 'heron libz 2.0']);
  assert.deepEqual((await client.get('/deployments/d2')).body.deployment.packages.map((p: any) => `${p.ecosystem} ${p.package}`),
    ['heron libz', 'plain alpha', 'wren alpha']);
});

test('the exposure list keeps to one ecosystem, also across pages, deployments and teams', async () => {
  const { client } = await seeded();
  assert.deepEqual(await exposures(client, '?ecosystem=crane'), ['d1 C crane 0:1.0-01 0', 'd2 C crane 1.0-1 0']);
  assert.deepEqual((await client.get('/exposures?ecosystem=crane&limit=1')).body.has_more, true);
  assert.deepEqual((await client.get('/exposures?ecosystem=heron&limit=1')).body.has_more, false);
  assert.deepEqual(await exposures(client, '?ecosystem=crane&limit=1&after=d1/C'), ['d2 C crane 1.0-1 0']);
  assert.deepEqual(await exposures(client, '?ecosystem=crane&deployment_id=d2'), ['d2 C crane 1.0-1 0']);
  assert.deepEqual(await exposures(client, '?ecosystem=wren&deployment_id=d2'), []);
  assert.deepEqual(await exposures(client, '?ecosystem=crane', 'team-1'), ['d1 C crane 0:1.0-01 0']);
  for (const value of ['', 'pip', 'Plain', 'plain,wren']) {
    refused(await client.get(`/exposures?ecosystem=${value}`), 422, 'validation_failed');
  }
});

test('rules go by the version, records keep its text', async () => {
  const { client } = await seeded();
  refused(await release(client, 'heron libz 2.0.0'), 409, 'already_released');
  refused(await scan(client, 'd1', ['heron libz 2.0.1']), 409, 'unknown_release');
  // The same version written anew: the same exposure, at the new text.
  const before = ['d1 C crane 0:1.0-01 0', 'd1 H heron 2.0.0 0', 'd1 P plain 1.0.0 0', 'd1 W wren 1.0.0-rc.1 0'];
  assert.deepEqual(await exposures(client, '?deployment_id=d1'), before);
  const got = await scan(client, 'd1', ['heron libz 0!2', 'crane libz 01.0-1', 'plain libz 1.0.0', 'wren libz 1.0.0-rc.1+b.7'], 3);
  assert.deepEqual(got.body.deployment.packages,
    ['crane libz 01.0-1', 'heron libz 0!2', 'plain libz 1.0.0', 'wren libz 1.0.0-rc.1+b.7'].map(pkg));
  assert.deepEqual(await exposures(client, '?deployment_id=d1'),
    ['d1 C crane 01.0-1 0', 'd1 H heron 0!2 0', 'd1 P plain 1.0.0 0', 'd1 W wren 1.0.0-rc.1+b.7 0']);
});

test('a version is judged by its own ecosystem', async () => {
  const { client } = await fresh();
  for (const text of ['plain libz 2.0', 'wren libz 2.0', 'heron libz 1.0.0-rc.1', 'crane libz v1', 'pip libz 1.0.0',
    `heron libz 1.${'1'.repeat(63)}`, `wren libz 1.0.0-${'a'.repeat(59)}`]) {
    refused(await release(client, text), 422, 'validation_failed');
  }
  assert.equal((await release(client, `wren libz 1.0.0-${'a'.repeat(58)}`)).status, 201);
  refused(await client.post('/releases', 'feed', { ecosystem: null, package: 'libz', version: '1.0.0', day: 0 }), 422, 'validation_failed');
  refused(await publish(client, 'A', 'heron', '2.0', '2.0.0'), 422, 'validation_failed');
  refused(await publish(client, 'A', 'wren', '1.0.0+a', '1.0.0+b'), 422, 'validation_failed');
  refused(await publish(client, 'A', 'plain', '1.0', null), 422, 'validation_failed');
  assert.equal((await publish(client, 'A', 'heron', '9', '1!0')).status, 201);
  const twice = ['heron libz 2.0', 'heron libz 2.1'];
  refused(await scan(client, 'd1', twice), 422, 'validation_failed');
});

test('a yank names the release as released, once', async () => {
  const { client, folder } = await seeded();
  const body = { ecosystem: 'heron', package: 'libz', version: '2.1.0', day: 4 };
  const first = await client.post('/yanks', 'feed', body, 'y');
  assert.deepEqual(first, { status: 200, body: { yank: { ...body, version: '2.1' } } });
  refused(await yank(client, 'heron libz 2.1', 5), 409, 'already_yanked');
  refused(await yank(client, 'heron libz 2.2', 5), 409, 'unknown_release');
  refused(await yank(client, 'wren libz 2.1.0', 5), 409, 'unknown_release');
  refused(await yank(client, 'heron libz 2.1', 3), 409, 'stale_time');
  refused(await yank(client, 'heron libz 2.1.x', 5), 422, 'validation_failed');
  refused(await client.post('/yanks', 'ops', body), 403, 'forbidden');
  refused(await release(client, 'heron libz 2.1.0.0', 5), 409, 'already_released');
  assert.equal((await client.get('/summary')).body.day, 4);
  assert.deepEqual(await client.post('/yanks', 'feed', { package: 'libz', version: '1.0.0', day: 4 }),
    { status: 200, body: { yank: { ecosystem: 'plain', package: 'libz', version: '1.0.0', day: 4 } } });
  assert.equal((await scan(client, 'd2', ['heron libz 2.1'], 4)).status, 200);
  const again = await fresh(folder, null);
  assert.deepEqual(await again.client.post('/yanks', 'feed', body, 'y'), first);
  refused(await yank(again.client, 'heron libz 2.1', 5), 409, 'already_yanked');
});

test('a plan moves to no yanked release and names an upgrade as it was released', async () => {
  const { client } = await seeded();
  const { client: control } = await seeded();
  await yank(client, 'heron libz 2.1');
  await release(client, 'heron libz 2.2.0');
  const upgrades = async (on: Client) => (await on.post('/plans', 'ops', { day: 0, slots: 1 })).body.plan.upgrades;
  assert.deepEqual(await upgrades(client), [{ deployment_id: 'd1', ...pkg('heron libz 2.2.0') }]);
  assert.deepEqual(await upgrades(control), [{ deployment_id: 'd1', ...pkg('heron libz 2.1') }]);
});

test('a freeze is checked in the order of every write', async () => {
  const { client } = await fresh();
  const freeze = (token: string, change: object = {}, key?: string) =>
    client.post('/freezes', token, { deployment_id: 'd1', from: 12, until: 15, day: 10, ...change }, key);
  const body = { freeze: { deployment_id: 'd1', from: 12, until: 15, day: 10 } };
  assert.deepEqual(await freeze('team-1', {}, 'f'), { status: 201, body });
  assert.deepEqual(await freeze('team-1', {}, 'f'), { status: 201, body });
  assert.deepEqual(await freeze('ops', { from: 10, until: 10 }),
    { status: 201, body: { freeze: { ...body.freeze, from: 10, until: 10 } } });
  refused(await freeze('feed'), 403, 'forbidden');
  for (const change of [{ from: 9 }, { until: 11 }, { from: -1 }, { until: '15' }, { deployment_id: 'a b' }, { extra: 1 }]) {
    refused(await freeze('team-2', change), 422, 'validation_failed');
  }
  refused(await freeze('team-1', { day: 9 }), 409, 'stale_time');
  refused(await freeze('team-2', { day: 9 }), 409, 'stale_time');
  refused(await freeze('team-2', { day: 50, from: 50, until: 50 }), 404, 'not_found');
  refused(await freeze('ops', { deployment_id: 'd9' }), 404, 'not_found');
  assert.equal((await client.get('/summary')).body.day, 10);
});

test('each team has its own keys, also after a restart', async () => {
  const { client, folder } = await fresh();
  const freeze = (on: Client, token: string, deployment_id: string) =>
    on.post('/freezes', token, { deployment_id, from: 1, until: 1, day: 0 }, 'same');
  const answers = [await freeze(client, 'team-1', 'd1'), await freeze(client, 'team-2', 'd1'), await freeze(client, 'ops', 'd2')];
  assert.deepEqual(answers.map((a) => a.status), [201, 404, 201]);
  const { client: again } = await fresh(folder, null);
  assert.deepEqual([await freeze(again, 'team-1', 'd1'), await freeze(again, 'team-2', 'd1'), await freeze(again, 'ops', 'd2')], answers);
  refused(await freeze(again, 'team-2', 'd2'), 409, 'idempotency_key_reuse');
});

test('a frozen deployment gets no upgrade on any day of any of its freezes', async () => {
  const { client, folder } = await fresh();
  for (const version of ['1.0.0', '1.1.0']) await release(client, `plain libz ${version}`);
  await publish(client, 'A', 'plain', null, '1.1.0');
  await client.post('/deployments/d1/changes', 'ops', { day: 0, windows: [0, 1, 2, 3, 4, 5, 6] });
  await scan(client, 'd1', ['plain libz 1.0.0']);
  for (const [from, until] of [[3, 5], [1, 1], [4, 6]]) {
    await client.post('/freezes', 'team-1', { deployment_id: 'd1', from, until, day: 0 });
  }
  const { client: again } = await fresh(folder, null);
  const planned: number[] = [];
  for (let day = 0; day < 9; day++) {
    const { plan } = (await again.post('/plans', 'ops', { day, slots: 1 })).body;
    if (plan.upgrades.length > 0) planned.push(day);
  }
  assert.deepEqual(planned, [0, 2, 7, 8]);
});
