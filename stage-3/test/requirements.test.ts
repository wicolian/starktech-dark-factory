/** What releases require of other packages, over HTTP and through the state. */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { Fleet } from '../src/state.ts';
import type { PreparedWrite } from '../src/state.ts';
import { inRanges } from '../src/versions/index.ts';
import type { Ecosystem, Range } from '../src/versions/index.ts';
import { SETUP, start } from './client.ts';
import type { Client } from './client.ts';

const stops: (() => void)[] = [];
after(() => stops.forEach((stop) => stop()));

async function fresh(folder?: string, setup?: unknown) {
  const run = await start(folder, setup);
  stops.push(run.stop);
  return run;
}

const range = (introduced: string | null, fixed: string | null): Range => ({ introduced, fixed });
const libz = (introduced: string | null, fixed: string | null) => [{ package: 'libz', range: range(introduced, fixed) }];

async function release(client: Client, name: string, version: string, requires?: unknown[]) {
  const body = { ecosystem: 'wren', package: name, version, day: 0, ...(requires && { requires }) };
  const got = await client.post('/releases', 'feed', body);
  assert.deepEqual(got, { status: 201, body: { release: { ...body, requires: requires ?? [] } } });
}

/** The example of the requirements: both clients of libz have to move with it. */
async function example() {
  const run = await fresh();
  const { client } = run;
  await release(client, 'api', '1.0.0', libz(null, '1.1.0')); // libz has no release yet
  for (const version of ['1.0.0', '2.0.0', '1.1.0']) await release(client, 'libz', version);
  await release(client, 'worker', '1.0.0', libz(null, '1.1.0'));
  await release(client, 'api', '2.0.0', libz('1.1.0', null));
  await release(client, 'worker', '2.0.0', libz('1.1.0', '2.0.0'));
  const packages = ['libz', 'api', 'worker'].map((name) => ({ ecosystem: 'wren', package: name, version: '1.0.0' }));
  await client.post('/deployments/d1/scans', 'scanner', { day: 0, packages });
  await client.post('/advisories', 'feed', {
    advisory_id: 'A1', ecosystem: 'wren', package: 'libz', ranges: [range(null, '1.1.0')], severity: 75, likelihood: 0, day: 0,
  });
  return run;
}

test('an exposure names the top-level packages that bring its package in', async () => {
  const { client } = await example();
  const via = async () => (await client.get('/exposures')).body.exposures[0].via;
  assert.deepEqual(await via(), ['api', 'worker']);
  // A broken requirement is still one: api 2.0.0 does not work with libz 1.0.0.
  const scan = (names: string[][]) => client.post('/deployments/d1/scans', 'scanner', {
    day: 1, packages: names.map(([name, version]) => ({ ecosystem: 'wren', package: name, version })),
  });
  await scan([['libz', '1.0.0'], ['api', '2.0.0']]);
  assert.deepEqual(await via(), ['api']);
  await scan([['libz', '1.0.0']]);
  assert.deepEqual(await via(), ['libz']);
  assert.deepEqual((await client.get('/exposures?as_of=0')).body.exposures[0].via, ['api', 'worker']);
});

test('requirements stay within an ecosystem', async () => {
  const { client } = await fresh();
  await client.post('/releases', 'feed', { package: 'libz', version: '1.0.0', day: 0 });
  await release(client, 'api', '1.0.0', libz(null, null));
  await client.post('/advisories', 'feed',
    { advisory_id: 'A1', package: 'libz', ranges: [range(null, null)], severity: 1, likelihood: 0, day: 0 });
  await client.post('/deployments/d1/scans', 'scanner', {
    day: 0, packages: [{ package: 'libz', version: '1.0.0' }, { ecosystem: 'wren', package: 'api', version: '1.0.0' }],
  });
  assert.deepEqual((await client.get('/exposures')).body.exposures[0].via, ['libz']);
});

test('a plan moves a package together with those that require it', async () => {
  const { client } = await example();
  const { upgrades } = (await client.post('/plans', 'ops', { day: 0, slots: 3 })).body.plan;
  assert.deepEqual(upgrades.map((u: any) => `${u.deployment_id} ${u.package} ${u.version}`).sort(),
    ['d1 api 2.0.0', 'd1 libz 1.1.0', 'd1 worker 2.0.0']);
});

test('the order in which releases arrive changes no plan, and every plan keeps the requirements', () => {
  let seed = 3;
  const random = (below: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * below);
  };
  const accept = (fleet: Fleet, write: PreparedWrite) => {
    write.commit();
    fleet.accept(0);
  };
  const ecosystem: Ecosystem = 'plain';
  const names = ['p0', 'p1', 'p2', 'p3'];
  const versions = ['1.0.0', '1.1.0', '1.2.0', '2.0.0', '2.1.0'];
  let moved = 0;
  for (let round = 0; round < 300; round++) {
    const requiredBy = new Map<string, { package: string; range: Range }[]>();
    const releases = names.flatMap((name) => versions.filter(() => random(4) > 0).map((version) => {
      const requires = names.filter((other) => other !== name && random(4) === 0).map((other) => {
        const low = random(versions.length);
        const high = low + 1 + random(versions.length);
        return { package: other, range: range(low === 0 ? null : versions[low], versions[high] ?? null) };
      });
      requiredBy.set(`${name} ${version}`, requires);
      return { ecosystem, package: name, version, day: 0, requires };
    }));
    const runs = new Map(names.flatMap((name) => {
      const first = releases.find((r) => r.package === name);
      return first ? [[name, first.version]] : [];
    }));
    const advisories = [...runs.keys()].filter(() => random(2)).map((name) =>
      ({ advisory_id: `A-${name}`, ecosystem, package: name, ranges: [range(null, versions[1 + random(4)])], severity: 75, likelihood: 0, day: 0 }));
    const slots = random(6);
    const plans = [0, 1, 2].map(() => {
      const fleet = new Fleet(SETUP);
      for (const release of [...releases].map((r) => [random(1000), r] as const).sort(([a], [b]) => a - b)) {
        accept(fleet, fleet.release(release[1]));
      }
      for (const advisory of advisories) accept(fleet, fleet.publish(advisory));
      accept(fleet, fleet.scan(fleet.deployment('d1'),
        { day: 0, packages: Array.from(runs, ([name, version]) => ({ ecosystem, package: name, version })) }));
      return fleet.plan({ day: 0, slots }).upgrades!;
    });
    assert.deepEqual(plans[1], plans[0]);
    assert.deepEqual(plans[2], plans[0]);
    const upgraded = new Set(plans[0].map((u) => u.package));
    const then = new Map([...runs, ...plans[0].map((u) => [u.package, u.version] as const)]);
    for (const [name, version] of then) {
      for (const requirement of requiredBy.get(`${name} ${version}`)!) {
        if (!upgraded.has(name) && !upgraded.has(requirement.package)) continue;
        const found = then.get(requirement.package);
        assert.ok(found !== undefined && inRanges(ecosystem, found, [requirement.range]), `round ${round}`);
      }
    }
    if (upgraded.size > 1) moved++;
  }
  assert.ok(moved > 30, `${moved} plans with several upgrades`);
});
