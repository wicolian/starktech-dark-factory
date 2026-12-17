/**
 * Exposures over time against a slow reference: it keeps every accepted request, takes those that count for
 * a day and for what was known, puts them in order and follows one exposure from moment to moment.
 */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { inRanges } from '../src/versions/index.ts';
import { start } from './client.ts';

const stops: (() => void)[] = [];
after(() => stops.forEach((stop) => stop()));

type Client = Awaited<ReturnType<typeof start>>['client'];

async function fresh(folder?: string, setup?: unknown) {
  const run = await start(folder, setup);
  stops.push(run.stop);
  return run;
}

interface Accepted { path: string; body: any }

const VERSIONS = ['1.0.0', '1.1.0', '1.2.0', '1.3.0'];
const DEPLOYMENTS = [{ id: 'd1', criticality: 3 }, { id: 'd2', criticality: 1 }];
const daysToFix = (severity: number) => (severity >= 90 ? 7 : severity >= 70 ? 30 : severity >= 40 ? 90 : 180);

/** The exposures and the summary of day `asOf` as `log` tells them at the end of `known`. */
function reference(log: Accepted[], asOf: number, known: number) {
  const cut = log.findIndex(({ body }) => body.day > known);
  const told = log.slice(0, cut < 0 ? log.length : cut);
  const moments = told.filter(({ body }) => body.day <= asOf).map((request, order) => ({ ...request, order }))
    .sort((a, b) => a.body.day - b.body.day || a.order - b.order);
  const exposures: any[] = [];
  const summary = { day: asOf, open_exposures: 0, overdue: 0, exploited_open: 0, risk: 0 };
  for (const deployment of DEPLOYMENTS) {
    const ids = moments.filter(({ path }) => path === '/advisories').map(({ body }) => body.advisory_id).sort();
    for (const id of ids) {
      let runs: any[] = [];
      let says: any = null;
      let opened: number | null = null;
      let { criticality } = deployment;
      for (const { path, body } of moments) {
        if (path === `/deployments/${deployment.id}/scans`) runs = body.packages;
        if (path === `/deployments/${deployment.id}/changes`) criticality = body.criticality;
        if (path === '/advisories' && body.advisory_id === id) says = body;
        if (path === `/advisories/${id}/amendments`) says = { ...says, ...body };
        if (path === `/advisories/${id}/withdrawal`) says = { ...says, ranges: [] };
        const found = says && runs.find((item) => item.package === says.package);
        if (!found || !inRanges('plain', found.version, says.ranges)) opened = null;
        else opened ??= body.day;
      }
      if (opened === null) continue;
      const flag = told.find(({ path }) => path === `/advisories/${id}/exploited`)?.body;
      const exploited = flag !== undefined && (flag.since ?? flag.day) <= asOf;
      const until = moments.filter(({ path, body }) => path === '/acceptances' && body.advisory_id === id
        && body.deployment_id === deployment.id && body.until >= asOf).map(({ body }) => body.until);
      const accepted = until.length > 0;
      const fixBy: number = opened + daysToFix(says.severity);
      const overdue = !accepted && asOf > fixBy;
      exposures.push({
        deployment_id: deployment.id, advisory_id: id, ecosystem: 'plain', package: says.package,
        version: runs.find((item) => item.package === says.package).version, via: [says.package],
        opened_day: opened, fix_by: fixBy, exploited, overdue, accepted_until: accepted ? Math.max(...until) : null,
      });
      summary.open_exposures++;
      if (exploited) summary.exploited_open++;
      if (overdue) summary.overdue++;
      if (!accepted) summary.risk += criticality * says.severity * (exploited ? 10 : 1) * (overdue ? 5 : 1);
    }
  }
  return { exposures: { exposures, has_more: false }, summary };
}

/** Always the same numbers for the same seed. */
function randomOf(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 8) % below;
  };
}

async function play(client: Client, seed: number): Promise<{ log: Accepted[]; today: number; late: number }> {
  const pick = randomOf(seed);
  const log: Accepted[] = [];
  let today = 0;
  let late = 0;
  let advisories = 0;
  const range = () => {
    const from = pick(3);
    return { introduced: pick(3) ? VERSIONS[from] : null, fixed: pick(4) ? VERSIONS[from + 1] : null };
  };
  const send = async (path: string, token: string, body: any) => {
    const { status } = await client.post(path, token, body);
    if (status >= 400) return;
    if (body.day < today) late++;
    log.push({ path, body });
    today = Math.max(today, body.day);
  };
  for (const name of ['a', 'b']) {
    for (const version of ['1.0.0', '1.2.0']) await send('/releases', 'feed', { package: name, version, day: 0 });
  }
  for (let i = 0; i < 70; i++) {
    const day = today + (pick(3) ? 0 : pick(12) ? 1 + pick(3) : 35);
    const id = `A${pick(Math.max(1, advisories))}`;
    const deployment = DEPLOYMENTS[pick(2)].id;
    const severity = [20, 50, 75, 95][pick(4)];
    const kind = pick(20);
    if (kind < 1) await send('/releases', 'feed', { package: 'ab'[pick(2)], version: VERSIONS[1 + 2 * pick(2)], day });
    else if (kind < 5) {
      await send('/advisories', 'feed', {
        advisory_id: `A${advisories++}`, package: 'ab'[pick(2)], ranges: [range()], severity, likelihood: 1, day,
      });
    } else if (kind < 7) {
      const change = [{ ranges: [range()] }, { severity }, { ranges: [range(), range()], severity }][pick(3)];
      await send(`/advisories/${id}/amendments`, 'feed', { ...change, day });
    } else if (kind < 8 && pick(2)) await send(`/advisories/${id}/withdrawal`, 'feed', { day });
    else if (kind < 9) {
      await send(`/advisories/${id}/exploited`, 'feed', pick(2) ? { day, since: Math.max(0, day - pick(9)) } : { day });
    } else if (kind < 11) {
      await send('/acceptances', 'ops', { deployment_id: deployment, advisory_id: id, until: day + pick(9), day });
    } else if (kind < 12) {
      await send(`/deployments/${deployment}/changes`, 'ops', { day, criticality: 1 + pick(5) });
    } else {
      const packages = ['a', 'b'].filter(() => pick(5) > 0).map((name) => ({ package: name, version: VERSIONS[pick(4)] }));
      await send(`/deployments/${deployment}/scans`, 'scanner', { day: pick(2) ? day : Math.max(0, today - pick(15)), packages });
    }
  }
  return { log, today, late };
}

test('every day as known at every later day equals the reference, also after a restart and an import', async () => {
  let late = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const first = await fresh();
    const played = await play(first.client, seed);
    late += played.late;
    const { log, today } = played;
    const restarted = await fresh(first.folder, null);
    const moved = await fresh();
    const document = (await first.client.call('GET', '/_test/export')).body;
    assert.equal((await moved.client.post('/_test/import', '', document)).status, 204);
    const days = Array.from({ length: today + 1 }, (_, day) => day)
      .filter((day) => log.some(({ body }) => Math.abs(body.day - day) <= 1));
    for (const asOf of days) {
      for (const known of [...days.filter((day) => day >= asOf), undefined]) {
        const want = reference(log, asOf, known ?? today);
        const query = `as_of=${asOf}${known === undefined ? '' : `&known=${known}`}`;
        const { client } = [first, restarted, moved][(asOf + (known ?? 0)) % 3];
        assert.deepEqual((await client.get(`/exposures?limit=500&${query}`)).body, want.exposures, `seed ${seed} ${query}`);
        assert.deepEqual((await client.get(`/summary?${query}`)).body, want.summary, `seed ${seed} ${query}`);
      }
    }
    for (const { client } of [first, restarted, moved]) {
      const want = reference(log, today, today);
      assert.deepEqual((await client.get('/exposures?limit=500')).body, want.exposures, `seed ${seed} now`);
      assert.deepEqual((await client.get('/summary')).body, want.summary, `seed ${seed} now`);
    }
  }
  assert.ok(late > 40, `only ${late} late scans`);
});
