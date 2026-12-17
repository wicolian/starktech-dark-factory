/**
 * `stage-1-export.json`: every kind of write and refusal answered by the frozen stage 1 service, then
 * its reads and its export. `stage-2-export.json`: the same of the frozen stage 2 service, which had
 * taken over that export. `stage-3-export.json` and `stage-3-after-stage-2-export.json`: the same of the
 * frozen stage 3 service, once from a reset and once after it had taken over the stage 2 export; their
 * reads go through every day from `firstDay`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { newFolder, SETUP, start } from './client.ts';

interface Write { path: string; caller: string; key: string; body: unknown; status: number; text: string }
interface Recorded { writes: Write[]; reads: Record<string, unknown>; document: any }
const recorded = (stage: number): Recorded =>
  JSON.parse(readFileSync(new URL(`./stage-${stage}-export.json`, import.meta.url), 'utf8'));
const stage1 = recorded(1);
const stage2 = recorded(2);

/** A history of the stage 3 service: its tokens at the end, its answers, and reads of every day it can show. */
interface Recorded3 {
  firstDay: number;
  tokens: Record<string, string>;
  writes: Write[];
  reads: { path: string; caller: string; status: number; text: string }[];
  document: any;
}
const recorded3 = (name: string): Recorded3 => JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), 'utf8'));
const stage3 = recorded3('stage-3-export');
const stage3AfterStage2 = recorded3('stage-3-after-stage-2-export');
/** Both histories end with these in use. */
const TOKENS: Record<string, string> = { feed: 'feed-2', scanner: 'scanner', ops: 'ops', 'team-1': 'team-1b' };

const stops: (() => void)[] = [];
after(() => stops.forEach((stop) => stop()));

async function fresh(folder?: string, setup?: unknown) {
  const run = await start(folder, setup);
  stops.push(run.stop);
  return run;
}

async function imported({ document }: { document: any } = stage1, folder = newFolder()) {
  const run = await fresh(folder);
  assert.equal((await run.client.post('/_test/import', '', document)).status, 204);
  return run;
}

type Client = Awaited<ReturnType<typeof fresh>>['client'];

async function repeatsAll(client: Client, { writes }: { writes: Write[] } = stage1, tokens = TOKENS): Promise<void> {
  for (const { path, caller, key, body, status, text } of writes) {
    const got = await client.raw('POST', path, tokens[caller], body, key);
    assert.deepEqual([got.status, got.text], [status, text], `${path} ${key}`);
  }
}

/** Puts every package of a stage 1 record in `plain`. */
const inPlain = (value: any): any =>
  Array.isArray(value) ? value.map(inPlain)
    : value === null || typeof value !== 'object' ? value
      : Object.fromEntries(Object.entries(value).flatMap(([name, field]) =>
        typeof field === 'string' && name === 'package' ? [['ecosystem', 'plain'], [name, field]] : [[name, inPlain(field)]]));

/** Nothing had requirements yet, so each exposed package is top-level itself. */
const withVia = (body: any) =>
  body.exposures ? { ...body, exposures: body.exposures.map((e: any) => ({ ...e, via: [e.package] })) } : body;

/** What reads show since stage 4: no advisory was amended or withdrawn, and no risk accepted. */
const asNow = (body: any) =>
  body.exposures ? { ...body, exposures: body.exposures.map((e: any) => ({ ...e, accepted_until: null })) }
    : body.advisory ? { advisory: { ...body.advisory, amended_day: null, withdrawn_day: null } }
      : body;

async function readsAsPlain(client: Client): Promise<void> {
  for (const [path, body] of Object.entries(stage1.reads)) {
    assert.deepEqual((await client.get(path)).body, asNow(withVia(inPlain(body))), path);
  }
}

async function readsAsStage2(client: Client): Promise<void> {
  for (const [path, body] of Object.entries(stage2.reads)) {
    assert.deepEqual((await client.get(path)).body, asNow(withVia(body)), path);
  }
}

test('a stage 1 export gives the same state, with every package in plain', async () => {
  const { client } = await imported();
  await readsAsPlain(client);
  await repeatsAll(client);
  await readsAsPlain(client);
});

test('stage 1 answers keep their form after a restart and after another export and import', async () => {
  const { client, folder } = await imported();
  const yank = { package: 'libz', version: '1.10.0', day: 12 };
  const yanked = await client.post('/yanks', 'feed-2', yank, 'new');
  const release = { package: 'libz', version: '1.11.0', day: 12 };
  const released = await client.raw('POST', '/releases', 'feed-2', release, 'newer');
  assert.equal(released.text, '{"release":{"ecosystem":"plain","package":"libz","version":"1.11.0","day":12,"requires":[]}}');

  const restarted = await fresh(folder, null);
  const document = (await restarted.client.call('GET', '/_test/export')).body;
  const moved = await fresh();
  assert.equal((await moved.client.post('/_test/import', '', document)).status, 204);
  const movedAndRestarted = await fresh(moved.folder, null);
  for (const run of [restarted, moved, movedAndRestarted]) {
    await repeatsAll(run.client);
    assert.deepEqual(await run.client.post('/yanks', 'feed-2', yank, 'new'), yanked);
    assert.deepEqual(await run.client.raw('POST', '/releases', 'feed-2', release, 'newer'), released);
  }
});

test('the quarter goes on from the stage 1 export', async () => {
  const { client } = await imported();
  const code = async (path: string, token: string, body: unknown) => {
    const got = await client.post(path, token, body);
    return got.body.error?.code ?? got.status;
  };
  assert.equal(await code('/plans', 'ops', { day: 10, slots: 1 }), 'stale_time');
  assert.equal(await code('/releases', 'feed-2', { ecosystem: 'plain', package: 'libz', version: '1.2.0', day: 12 }), 'already_released');
  assert.equal(await code('/releases', 'feed-2', { ecosystem: 'wren', package: 'libz', version: '1.2.0', day: 12 }), 201);
  assert.equal(await code('/advisories', 'feed-2',
    { advisory_id: 'A1', package: 'x', ranges: [{ introduced: null, fixed: null }], severity: 1, likelihood: 1, day: 12 }), 'already_exists');
  assert.equal(await code('/tokens', 'ops', { role: 'feed', token: 'team-1', day: 12 }), 'token_taken');
  assert.equal(await code('/yanks', 'feed-2', { package: 'libz', version: '1.2.0', day: 12 }), 200);
  // Day 12 is a window of d1 since the change on day 10; 1.2.0 is yanked now.
  assert.deepEqual((await client.post('/plans', 'ops', { day: 12, slots: 1 })).body.plan.upgrades,
    [{ deployment_id: 'd1', ecosystem: 'plain', package: 'libz', version: '1.10.0' }]);
});

test('an altered stage 1 export is refused', async () => {
  const { client } = await fresh();
  const { document } = stage1;
  for (const candidate of [
    { ...document, format: 'exposure-state-2' },
    { ...stage2.document, format: 'exposure-state-1' },
    { ...document, format: 'toString' },
    { ...document, format: 'exposure-state-3' },
    { ...document, format: 'exposure-state-4' },
    { ...stage3.document, format: 'exposure-state-4' },
    { ...document, records: document.records.slice(0, -1) },
  ]) {
    assert.equal((await client.post('/_test/import', '', candidate)).status, 422);
  }
});

test('a stage 2 export gives the same state, also after it took over stage 1, and repeats every answer', async () => {
  const first = await imported(stage2);
  const restarted = await fresh(first.folder, null);
  const document = (await restarted.client.call('GET', '/_test/export')).body;
  const moved = await imported({ ...stage2, document });
  for (const { client } of [first, restarted, moved]) {
    await readsAsStage2(client);
    await repeatsAll(client, stage1);
    await repeatsAll(client, stage2);
    await readsAsStage2(client);
  }
});

test('the quarter goes on from a stage 2 export', async () => {
  const { client } = await imported(stage2);
  const post = (path: string, token: string, body: unknown) => client.post(path, token, body);
  const requires = [{ package: 'libz', range: { introduced: '1.3.0', fixed: null } }];
  const app = { ecosystem: 'wren', package: 'app', version: '1.0.0', day: 23 };
  assert.deepEqual(await post('/releases', 'feed-2', { ...app, requires }), { status: 201, body: { release: { ...app, requires } } });
  // Frozen until day 22; day 26 is d1's next window.
  assert.deepEqual((await post('/plans', 'ops', { day: 26, slots: 1 })).body.plan.upgrades,
    [{ deployment_id: 'd1', ecosystem: 'wren', package: 'libz', version: '1.3.0' }]);
});

test('days before an older export cannot be read, also after a restart and another import, until a reset', async () => {
  for (const [recording, last] of [[stage1, 11], [stage2, 21]] as const) {
    const first = await imported(recording);
    await first.client.post('/plans', 'ops', { day: last + 2, slots: 0 });
    const restarted = await fresh(first.folder, null);
    const moved = await imported({ ...recording, document: (await first.client.call('GET', '/_test/export')).body });
    for (const { client } of [first, restarted, moved]) {
      for (const path of ['/exposures', '/summary', '/deployments/d1']) {
        const statuses = [0, last - 1, last, last + 2, last + 3].map(async (day) => (await client.get(`${path}?as_of=${day}`)).status);
        assert.deepEqual(await Promise.all(statuses), [422, 422, 200, 200, 422], path);
      }
    }
    await first.client.post('/_test/reset', '', SETUP);
    assert.equal((await first.client.get('/summary?as_of=0')).status, 200);
  }
});

test('a stage 3 export reads the same on every day, and repeats every answer as it was', async () => {
  for (const recording of [stage3, stage3AfterStage2]) {
    const { tokens, writes, reads } = recording;
    const first = await imported(recording);
    const restarted = await fresh(first.folder, null);
    const moved = await imported({ document: (await first.client.call('GET', '/_test/export')).body });
    for (const { client } of [first, restarted, moved]) {
      await repeatsAll(client, recording, tokens);
      for (const { path, caller, status, text } of reads) {
        assert.deepEqual(await client.get(path, tokens[caller]), { status, body: asNow(JSON.parse(text)) }, path);
      }
      await repeatsAll(client, { writes }, tokens);
    }
    if (recording === stage3) continue;
    for (const { client } of [first, restarted, moved]) {
      await repeatsAll(client, stage1, tokens);
      await repeatsAll(client, stage2, tokens);
    }
  }
});

/** The highest day each document records. */
const LAST_DAYS = [[stage1, 11], [stage2, 21], [stage3, 12], [stage3AfterStage2, 34]] as const;

test('after an import, late scans and known start at the last day of the document, until a reset', async () => {
  for (const [recording, last] of LAST_DAYS) {
    const tokens = 'tokens' in recording ? recording.tokens : TOKENS;
    const first = await imported(recording);
    const scan = async (client: Client, day: number) => {
      const got = await client.post('/deployments/d1/scans', tokens.scanner, { day, packages: [] });
      return got.body.error?.code ?? got.status;
    };
    const known = async (client: Client, day: number, asOf = day) =>
      (await client.get(`/summary?as_of=${asOf}&known=${day}`, tokens.ops)).status;
    assert.equal(await scan(first.client, last - 1), 'stale_time', `last day ${last}`);
    await first.client.post('/plans', tokens.ops, { day: last + 3, slots: 0 });
    const restarted = await fresh(first.folder, null);
    const moved = await imported({ document: (await first.client.call('GET', '/_test/export')).body });
    for (const { client } of [first, restarted, moved]) {
      assert.deepEqual([await scan(client, last - 1), await scan(client, last)], ['stale_time', 200], `last day ${last}`);
      const statuses = [last - 1, last, last + 3, last + 4].map((day) => known(client, day));
      assert.deepEqual(await Promise.all(statuses), [422, 200, 200, 422], `last day ${last}`);
      // Stage 3 kept its past, so only `known` is held to the last day.
      const earlier = 'firstDay' in recording ? [422, 200] : [422, 422];
      assert.deepEqual([await known(client, last - 1, last - 2), await known(client, last, last - 2)], earlier, `last day ${last}`);
    }
    await moved.client.post('/_test/reset', '', SETUP);
    await moved.client.post('/plans', 'ops', { day: 13, slots: 0 });
    assert.equal((await moved.client.get('/summary?as_of=0&known=0')).status, 200);
    assert.equal((await moved.client.post('/deployments/d1/scans', 'scanner', { day: 0, packages: [] })).status, 200);
  }
});
