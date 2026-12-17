/**
 * Drives a running service at the full data volume with 50 requests in flight and reports
 * the latency of each endpoint, and when an answer took over 500 ms. It resets the service first.
 *
 *   node test/stress.ts http://localhost:8080 [--days 180] [--scans 100] [--reads 200] [--slots 100]
 *
 * --scans and --reads are per day. Exits 1 when an answer has an unexpected status or misses its
 * time limit, or when an import does not give back the state that was exported.
 */
import { Agent, request } from 'node:http';
import { parseArgs } from 'node:util';

const TEAMS = 20;
const DEPLOYMENTS = 300;
const PACKAGES = 100;
const RELEASES = 30; // per package
const ADVISORIES = 600;
const RUNS = 30; // packages per deployment
const IN_FLIGHT = 50;
const SLOW_CALLS = new Set(['POST /_test/reset', 'POST /_test/import']);

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    days: { type: 'string', default: '180' },
    scans: { type: 'string', default: '100' },
    reads: { type: 'string', default: '200' },
    slots: { type: 'string', default: '100' },
  },
});
const base = positionals[0] ?? 'http://localhost:8080';
const days = Number(options.days);
const agent = new Agent({ keepAlive: true, maxSockets: IN_FLIGHT });

// ---- calls, timed per endpoint ----

type Job = () => Promise<unknown>;
const times = new Map<string, number[]>();
const failures: string[] = [];
let keys = 0;

function call(endpoint: string, path: string, token: string, expected: number, body?: string): Promise<string> {
  const method = endpoint.split(' ')[0];
  const headers: Record<string, string | number> = { authorization: `Bearer ${token}` };
  if (method === 'POST') {
    keys += 1;
    headers['content-type'] = 'application/json';
    headers['content-length'] = Buffer.byteLength(body ?? '');
    headers['idempotency-key'] = `k${keys}`;
  }
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const sent = request(new URL(path, base), { method, headers, agent }, (answer) => {
      const chunks: Buffer[] = [];
      answer.on('error', reject);
      answer.on('data', (chunk) => chunks.push(chunk));
      answer.on('end', () => {
        const took = performance.now() - started;
        const text = Buffer.concat(chunks).toString();
        const list = times.get(endpoint);
        if (list) list.push(took);
        else times.set(endpoint, [took]);
        if (took > 500) console.log(`${new Date().toISOString()} ${endpoint} took ${took.toFixed(0)} ms`);
        if (answer.statusCode !== expected) failures.push(`${endpoint} ${path}: ${answer.statusCode} ${text.slice(0, 200)}`);
        resolve(text);
      });
    });
    sent.on('error', reject);
    sent.end(body);
  });
}

const get = (endpoint: string, path: string, token = 'ops') => call(`GET ${endpoint}`, path, token, 200);
const post = (endpoint: string, path: string, token: string, expected: number, body: unknown) =>
  call(`POST ${endpoint}`, path, token, expected, JSON.stringify(body));

async function runAll(jobs: Job[]): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: IN_FLIGHT }, async () => {
    while (next < jobs.length) await jobs[next++]();
  }));
}

// ---- a seeded fleet ----

let seed = 1;
function random(below: number): number {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return Math.floor((seed / 2 ** 32) * below);
}

function shuffled<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = random(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const ECOSYSTEMS = ['plain', 'wren', 'heron', 'crane'];
/** Each ecosystem's version of a release, as released and as a scan may write it. */
const WRITTEN: ((release: number) => [string, string])[] = [
  (r) => [`1.${r}.0`, `1.${r}.0`],
  (r) => [`1.${r}.0-rc.1`, `1.${r}.0-rc.1+build.7`],
  (r) => [`1.${r}`, `0!1.${r}.0`],
  (r) => [`1:1.${r}~rc1-1`, `1:01.0${r}~rc1-01`],
];
const version = (p: number, release: number) => WRITTEN[p % 4](release)[0];
/** Packages of one block are in one ecosystem, and a deployment runs all of them or none. */
const blockOf = (p: number) => `${p % 4}/${Math.floor(p / 40)}`;
/** From its tenth on, a release needs the packages before it in its block at most ten releases older. */
const requires = (p: number, release: number) => range(p).filter((other) => blockOf(other) === blockOf(p)).map((other) =>
  ({ package: `pkg-${other}`, range: { introduced: release < 10 ? null : version(other, release - 10), fixed: null } }));
const releaseOf = (text: string) => Number.parseInt(text.split('.')[1]);
const deploymentId = (d: number) => `d${String(d).padStart(3, '0')}`;
const packageId = (p: number) => ({ ecosystem: ECOSYSTEMS[p % 4], package: `pkg-${p}` });

/** Half of each package's releases and a third of the advisories are there on day 0. */
const releases = range(PACKAGES).flatMap((p) => range(RELEASES).map((r) => ({
  p, r, day: r < RELEASES / 2 ? 0 : Math.floor(((r - RELEASES / 2) * days) / (RELEASES / 2)),
})));
const advisories = range(ADVISORIES).map((a) => ({
  id: `A${a}`, p: a % PACKAGES, fixed: 5 + random(RELEASES - 5),
  day: a < ADVISORIES / 3 ? 0 : random(days), exploited: random(5) === 0 ? random(days) : -1,
}));
/** A quarter of the advisories are amended once, and some of the others withdrawn, on a later day. */
const amended = new Map<string, number>();
const withdrawn = new Map<string, number>();
for (const { id, day, exploited } of advisories) {
  const kind = random(20);
  const later = day + 1 + random(days - day);
  if (later < days && kind < 5) amended.set(id, later);
  else if (later < days && kind < 6 && exploited < 0) withdrawn.set(id, later);
}
/** runs[d] maps each package the deployment runs to its release; old ones, so that much is open. */
const runs = range(DEPLOYMENTS).map(() =>
  new Map(shuffled([...new Set(range(PACKAGES).map(blockOf))])
    .flatMap((block) => range(PACKAGES).filter((p) => blockOf(p) === block)).slice(0, RUNS).map((p) => [p, random(10)])));

/** Every tenth scan arrives late: it carries a day up to 14 before the present one. */
function scan(d: number, today: number): Job {
  const day = today > 0 && random(10) === 0 ? today - 1 - random(Math.min(today, 14)) : today;
  const packages = [...runs[d]].map(([p, r]) => ({ ...packageId(p), version: WRITTEN[p % 4](r)[random(2)] }));
  return () => post('/deployments/{id}/scans', `/deployments/${deploymentId(d)}/scans`, 'scanner', 200, { day, packages });
}

function read(day: number): Job {
  const d = random(DEPLOYMENTS);
  const kind = random(15);
  const past = random(day || 1);
  const known = `as_of=${past}&known=${past + random(day - past || 1)}`;
  if (kind === 13) return () => get('/exposures known', `/exposures?limit=500&after=${deploymentId(d)}/A0&${known}`);
  if (kind === 14) return () => get('/summary known', `/summary?${known}`);
  if (kind === 10) return () => get('/exposures as_of', `/exposures?limit=500&after=${deploymentId(d)}/A0&as_of=${past}`);
  if (kind === 11) return () => get('/deployments/{id} as_of', `/deployments/${deploymentId(d)}?as_of=${past}`);
  if (kind === 12) return () => get('/summary as_of', `/summary?as_of=${past}`);
  if (kind < 3) return () => get('/exposures', `/exposures?limit=500&after=${deploymentId(d)}/A0`);
  if (kind < 4) return () => get('/exposures', '/exposures?limit=500', `team-${d % TEAMS}`);
  if (kind < 5) return () => get('/exposures', `/exposures?ecosystem=${ECOSYSTEMS[d % 4]}&limit=${d % 2 ? 50 : 500}`);
  if (kind < 7) return () => get('/deployments/{id}', `/deployments/${deploymentId(d)}`);
  if (kind < 9) return () => get('/summary', '/summary');
  const published = advisories.filter((a) => a.day < day || a.day === 0);
  const { id } = published[random(published.length)];
  return () => get('/advisories/{id}', `/advisories/${id}`);
}

const reads = (count: number, day: number) => range(count).map(() => read(day));

// ---- the run ----

async function oneDay(day: number): Promise<void> {
  await runAll([
    ...releases.filter((r) => r.day === day).map(({ p, r }) => () =>
      post('/releases', '/releases', 'feed', 201,
        { ...packageId(p), version: version(p, r), day, requires: requires(p, r) })),
    ...advisories.filter((a) => a.day === day).map((a) => () =>
      post('/advisories', '/advisories', 'feed', 201, {
        advisory_id: a.id, ...packageId(a.p), ranges: [{ introduced: null, fixed: version(a.p, a.fixed) }],
        severity: random(101), likelihood: random(1001), day,
      })),
  ]);
  if (day === 0) await runAll(range(DEPLOYMENTS).map((d) => scan(d, day)));

  const flagged = advisories.filter((a) => a.exploited >= 0 && Math.max(a.exploited, a.day) === day);
  const d = random(DEPLOYMENTS);
  const frozen = random(DEPLOYMENTS);
  const yanked = releases[day * RELEASES % releases.length + 12 + (day >= PACKAGES ? 1 : 0)];
  let plan = '';
  agent.destroy(); // every client connects again, at the same moment as the one that asks for the plan
  await runAll(shuffled([
    ...flagged.map((a) => () => post('/advisories/{id}/exploited', `/advisories/${a.id}/exploited`, 'feed', 200,
      a.id.endsWith('1') ? { day, since: a.day + random(day - a.day + 1) } : { day })),
    ...advisories.filter((a) => amended.get(a.id) === day).map((a) => () =>
      post('/advisories/{id}/amendments', `/advisories/${a.id}/amendments`, 'feed', 200, {
        day, severity: random(101), ranges: [{ introduced: null, fixed: version(a.p, 5 + random(RELEASES / 2 - 5)) }],
      })),
    ...advisories.filter((a) => withdrawn.get(a.id) === day).map((a) => () =>
      post('/advisories/{id}/withdrawal', `/advisories/${a.id}/withdrawal`, 'feed', 200, { day })),
    () => post('/deployments/{id}/changes', `/deployments/${deploymentId(d)}/changes`, 'ops', 200,
      { day, criticality: 1 + random(5), windows: shuffled(range(7)).slice(0, 1 + random(7)) }),
    () => post('/freezes', '/freezes', `team-${frozen % TEAMS}`, 201,
      { deployment_id: deploymentId(frozen), from: day + 1, until: day + 1 + random(10), day }),
    () => post('/yanks', '/yanks', 'feed', 200, { ...packageId(yanked.p), version: version(yanked.p, yanked.r), day }),
    async () => { plan = await post('/plans', '/plans', 'ops', 201, { day, slots: Number(options.slots) }); },
    ...reads(Number(options.reads), day),
  ]));
  if (failures.length > 0) return;

  for (let i = 0; i < 3; i++) {
    const { exposures } = JSON.parse(await get('/exposures', `/exposures?limit=1&after=${deploymentId(random(DEPLOYMENTS))}/A0`));
    for (const { deployment_id, advisory_id } of exposures) {
      await post('/acceptances', '/acceptances', 'ops', 201, { deployment_id, advisory_id, until: day + random(60), day });
    }
  }

  const changed = new Set<number>();
  for (const upgrade of JSON.parse(plan).plan.upgrades) {
    const deployment = Number(upgrade.deployment_id.slice(1));
    runs[deployment].set(Number(upgrade.package.slice(4)), releaseOf(upgrade.version));
    changed.add(deployment);
  }
  for (const other of shuffled(range(DEPLOYMENTS))) {
    if (changed.size >= Number(options.scans)) break;
    changed.add(other);
  }
  await runAll(shuffled([...[...changed].map((x) => scan(x, day)), ...reads(50, day)]));
}

/** Everything ops can read in bulk, for comparing the state before and after an import. */
async function allReads(): Promise<string[]> {
  const answers = [await get('/summary', '/summary')];
  for (const [asOf, known] of [[10, 12], [40, 41], [90, 95], [100, 150]].filter(([, known]) => known < days)) {
    answers.push(await get('/summary known', `/summary?as_of=${asOf}&known=${known}`));
  }
  let after = '';
  for (;;) {
    const page = await get('/exposures', `/exposures?limit=500${after}`);
    answers.push(page);
    const { exposures, has_more } = JSON.parse(page);
    if (!has_more) return answers;
    const last = exposures.at(-1);
    after = `&after=${last.deployment_id}/${last.advisory_id}`;
  }
}

function report(): boolean {
  let ok = true;
  console.log(`${'endpoint'.padEnd(34)}${['count', 'p50 ms', 'p99 ms', 'max ms'].map((h) => h.padStart(10)).join('')}`);
  for (const [endpoint, list] of [...times].sort(([a], [b]) => (a < b ? -1 : 1))) {
    list.sort((a, b) => a - b);
    const at = (share: number) => list[Math.ceil(list.length * share) - 1];
    const late = at(1) > (SLOW_CALLS.has(endpoint) ? 10_000 : 1_000);
    if (late) ok = false;
    console.log(`${endpoint.padEnd(34)}${String(list.length).padStart(10)}`
      + [at(0.5), at(0.99), at(1)].map((ms) => ms.toFixed(1).padStart(10)).join('') + (late ? '  OVER ITS LIMIT' : ''));
  }
  return ok;
}

const started = performance.now();
await post('/_test/reset', '/_test/reset', '', 204, {
  teams: range(TEAMS).map((t) => ({ team_id: `t${t}`, token: `team-${t}` })),
  deployments: range(DEPLOYMENTS).map((d) => ({
    deployment_id: deploymentId(d), team_id: `t${d % TEAMS}`, criticality: 1 + random(5),
    windows: shuffled(range(7)).slice(0, 1 + random(3)),
  })),
  feed_token: 'feed', scanner_token: 'scanner', ops_token: 'ops',
});
for (let day = 0; day < days && failures.length === 0; day += 1) {
  await oneDay(day);
  if (day % 30 === 0) console.log(`day ${day}: ${await get('/summary', '/summary')}`);
}

if (failures.length === 0) {
  const last = days - 1;
  const before = await allReads();
  let exported = '';
  await runAll([
    ...reads(49, last),
    async () => { exported = await get('/_test/export', '/_test/export'); },
    ...reads(200, last),
  ]);
  console.log(`export: ${(exported.length / 1e6).toFixed(1)} MB`);
  await call('POST /_test/import', '/_test/import', '', 204, exported);
  const after = await allReads();
  if (JSON.stringify(before) !== JSON.stringify(after)) failures.push('the import did not give back the exported state');
}

const inTime = report();
for (const failure of failures.slice(0, 10)) console.log(`FAILED ${failure}`);
const ok = failures.length === 0 && inTime;
console.log(`${ok ? 'ok' : 'NOT OK'} in ${((performance.now() - started) / 1000).toFixed(0)} s`);
agent.destroy();
process.exitCode = ok ? 0 : 1;
