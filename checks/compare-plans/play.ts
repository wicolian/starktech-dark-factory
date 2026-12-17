/**
 * play.ts STAGE_FOLDER FILE: plays the file on the state and planner of that folder, in memory, and
 * prints its plans as JSON. `compare.ts` runs it once for each side. The kinds of file are in README.md.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface Upgrade { deployment_id: string; ecosystem: string; package: string; version: string }
export interface PlanDay {
  day: number;
  upgrades: Upgrade[];
  /** The weight, on that day, of the open exposures that the plan closes. */
  closed: number;
  ms: number;
}
export interface Played {
  plans: PlanDay[];
  /** The sum of each day's risk after its plan. Only for a quarter: in the other files the fleet ignores the plans. */
  loss: number | null;
}

/** A write by its name, the id in its path, and its body. `runs` is a scan that the service does not get to see. */
type Write = [name: string, id: string, body: any];
/** What the step before gave back: the upgrades of a plan, or nothing. */
type Steps = Generator<Write, void, Upgrade[]>;

const PATHS: [RegExp, string][] = [
  [/^\/_test\/reset$/, 'reset'],
  [/^\/releases$/, 'release'],
  [/^\/yanks$/, 'yank'],
  [/^\/advisories$/, 'publish'],
  [/^\/advisories\/([^/]+)\/exploited$/, 'exploited'],
  [/^\/deployments\/([^/]+)\/scans$/, 'scan'],
  [/^\/deployments\/([^/]+)\/changes$/, 'change'],
  [/^\/freezes$/, 'freeze'],
  [/^\/plans$/, 'plan'],
];

/** One request per line, as `volume.py gen` writes them. Reads and refused requests change nothing. */
function* requests(text: string): Steps {
  for (const line of text.split('\n')) {
    if (!line) continue;
    const { method, path, body, expect } = JSON.parse(line);
    if (method !== 'POST' || expect >= 300) continue;
    for (const [pattern, name] of PATHS) {
      const found = pattern.exec(path);
      if (found) yield [name, found[1] ?? '', body];
    }
  }
}

/** The answer of GET /_test/export: the writes that the service accepted. */
function* exported(records: string[]): Steps {
  for (const record of records) {
    const [kind, ...rest] = JSON.parse(record);
    if (kind === 'reset') yield ['reset', '', rest[0]];
    if (kind === 'accepted' && rest[1] !== 'token') yield [rest[1], rest[2], rest[3]];
  }
}

/**
 * A quarter of the simulator. The plans are carried out, so each day depends on the plans before it.
 * What runs changes on the day itself, and the service hears of an upgrade from the scan of the next day.
 */
function* quarter({ reset, initial, days }: any): Steps {
  yield ['reset', '', reset];
  /** By deployment, then by `ecosystem/package`: the version that runs. */
  const runs = new Map<string, Map<string, string>>();
  /** Deployments that changed since the last scan, and those that changed today. */
  const toScan = new Set<string>();
  const today = new Set<string>();
  const set = (id: string, versions: Record<string, string | null>) => {
    if (!runs.has(id)) runs.set(id, new Map());
    for (const [pkg, version] of Object.entries(versions)) {
      if (version === null) runs.get(id)!.delete(pkg);
      else runs.get(id)!.set(pkg, version);
    }
    toScan.add(id);
    today.add(id);
  };
  function* report(name: 'scan' | 'runs', ids: Set<string>, day: number): Steps {
    for (const id of ids) {
      const packages = Array.from(runs.get(id)!, ([key, version]) => {
        const slash = key.indexOf('/');
        return { ecosystem: key.slice(0, slash), package: key.slice(slash + 1), version };
      });
      yield [name, id, { day, packages }];
    }
    ids.clear();
  }
  for (const id in initial) set(id, initial[id]);
  for (const { day, slots, releases, advisories, exploited, yanks, freezes, changes, deploys } of days) {
    for (const release of releases) yield ['release', '', release];
    for (const advisory of advisories) yield ['publish', '', advisory];
    for (const id of exploited) yield ['exploited', id, { day }];
    for (const { ecosystem, package: pkg, version } of yanks) yield ['yank', '', { ecosystem, package: pkg, version, day }];
    for (const { deployment_id, from, until } of freezes) yield ['freeze', '', { deployment_id, from, until, day }];
    for (const { deployment_id, ...change } of changes) yield ['change', deployment_id, { ...change, day }];
    for (const { deployment_id, packages } of deploys) set(deployment_id, packages);
    yield* report('scan', toScan, day);
    const upgrades = yield ['plan', '', { day, slots }];
    for (const { deployment_id, ecosystem, package: pkg, version } of upgrades) set(deployment_id, { [`${ecosystem}/${pkg}`]: version });
    yield* report('runs', today, day);
  }
}

function stepsOf(file: string): { steps: Steps; isQuarter: boolean } {
  const text = readFileSync(file, 'utf8');
  if (file.endsWith('.jsonl')) return { steps: requests(text), isQuarter: false };
  let content;
  try {
    content = JSON.parse(text);
  } catch {
    content = {};
  }
  if (content.records) return { steps: exported(content.records), isQuarter: false };
  if (content.days) return { steps: quarter(content), isQuarter: true };
  throw new Error('not a request file (.jsonl), an export or a quarter');
}

async function play(folder: string, file: string): Promise<Played> {
  const load = (name: string) => import(resolve(folder, 'src', name));
  const [{ Fleet }, wire, { inRanges }, { weightOf }] = await Promise.all(
    ['state.ts', 'wire.ts', 'versions/index.ts', 'risk.ts'].map(load),
  );
  /** What the service knows, and for a quarter also what really runs: that is what the loss counts. */
  let fleet = new Fleet();
  let truth = new Fleet();
  let criticality = new Map<string, number>();
  const plans: PlanDay[] = [];
  let loss = 0;
  let today = 0;

  const prepare = (fleet: any, [name, id, body]: Write) => {
    switch (name) {
      case 'release': return fleet.release(wire.parseRelease(body));
      case 'yank': return fleet.yank(wire.parseYank(body));
      case 'publish': return fleet.publish(wire.parseAdvisory(body));
      case 'exploited': return fleet.flagExploited(fleet.advisory(id), wire.parseFlag(body));
      case 'scan': case 'runs': return fleet.scan(fleet.deployment(id), wire.parseScan(body));
      case 'change': return fleet.change(fleet.deployment(id), wire.parseChange(body));
      case 'freeze': return fleet.freeze(wire.parseFreeze(body), null);
      case 'plan': return fleet.plan(wire.parsePlan(body));
      default: throw new Error('no such write');
    }
  };
  const weightClosed = (upgrades: Upgrade[], day: number): number => {
    const versions = new Map(upgrades.map((u) => [`${u.deployment_id} ${u.ecosystem}/${u.package}`, u.version]));
    const { exposures } = fleet.listExposures({ teamId: null, limit: Infinity, day });
    let sum = 0;
    for (const { deployment_id: id, advisory_id, ecosystem, package: pkg, exploited, overdue } of exposures) {
      const version = versions.get(`${id} ${ecosystem}/${pkg}`);
      const { ranges, severity } = fleet.advisory(advisory_id);
      if (version === undefined || inRanges(ecosystem, version, ranges)) continue;
      sum += weightOf(criticality.get(id)!, severity, exploited, overdue);
    }
    return sum;
  };

  const { steps, isQuarter } = stepsOf(file);
  let upgrades: Upgrade[] = [];
  for (let next = steps.next(); !next.done; next = steps.next(upgrades)) {
    const [name, id, body] = next.value;
    upgrades = [];
    if (name === 'reset') {
      fleet = new Fleet(wire.parseReset(body));
      truth = new Fleet(wire.parseReset(body));
      criticality = new Map(body.deployments.map((d: any) => [d.deployment_id, d.criticality]));
      continue;
    }
    if (isQuarter && body.day > today) loss += truth.summary(today).risk;
    today = body.day;
    const targets = name === 'runs' ? [truth] : isQuarter && name !== 'scan' && name !== 'plan' ? [fleet, truth] : [fleet];
    for (const target of targets) {
      const began = performance.now();
      let write;
      try {
        write = prepare(target, next.value);
      } catch (error) {
        throw new Error(`refused ${name} ${id} on day ${today}: ${(error as Error).message}`);
      }
      if (name === 'plan') {
        const ms = performance.now() - began;
        upgrades = write.upgrades;
        plans.push({ day: today, upgrades, closed: weightClosed(upgrades, today), ms });
      }
      write.commit();
      target.accept(today);
    }
    if (name === 'change' && body.criticality !== undefined) criticality.set(id, body.criticality);
  }
  if (isQuarter) loss += truth.summary(today).risk;
  return { plans, loss: isQuarter ? loss : null };
}

if (import.meta.main) {
  const [folder, file] = process.argv.slice(2);
  try {
    process.stdout.write(JSON.stringify(await play(folder, file)));
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
