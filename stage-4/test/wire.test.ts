import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/errors.ts';
import * as wire from '../src/wire.ts';

type Json = Record<string, any>;

function refused(run: () => unknown, label: unknown): void {
  assert.throws(run, (e) => e instanceof ApiError && e.status === 422 && e.code === 'validation_failed',
    JSON.stringify(label));
}

/** Accepts the good body; refuses it with each field missing, with an extra field, and as a non-object. */
function checkShape(parse: (x: unknown) => unknown, good: Json, optional: string[] = []): void {
  assert.deepEqual(parse(structuredClone(good)), good);
  for (const name of Object.keys(good)) {
    if (optional.includes(name)) continue;
    const { [name]: _, ...rest } = good;
    refused(() => parse(rest), `missing ${name}`);
  }
  refused(() => parse({ ...good, extra: 1 }), 'extra');
  refused(() => parse({ ...good, constructor: 1 }), 'constructor');
  refused(() => parse(JSON.parse('{"__proto__":1,' + JSON.stringify(good).slice(1))), '__proto__');
  for (const x of [null, [], [good], 'x', 1, true, undefined]) refused(() => parse(x), x);
}

function refusesValues(parse: (x: unknown) => unknown, good: Json, field: string, bad: unknown[]): void {
  for (const value of bad) refused(() => parse({ ...good, [field]: value }), { [field]: value });
}

const NOT_DAYS = [-1, 1.5, '3', true, null, [], {}, Infinity, 2 ** 53];
const BAD_NAMES = ['', '-a', 'A', 'a_b', 'a.b', 'a\n', 'é', 'a'.repeat(65), 1, null];
const BAD_IDS = ['', 'a b', 'a/b', 'é', 'a\n', 'a'.repeat(65), 1, null];
const BAD_VERSIONS = ['1.0', '01.0.0', '1.0.0 ', 100, null, '1.0.0000000000'];
const BAD_WINDOWS = [[], [7], [-1], [0, 0], [1.5], ['1'], [true], 3, null, {}];

test('parseJson is strict', () => {
  assert.deepEqual(wire.parseJson(Buffer.from(' {"a":[1]} \n')), { a: [1] });
  for (const text of ['', ' ', '{', '{"a":1} x', '{"a":1}{}', '{a:1}', "{'a':1}", '{"a":1,}', 'NaN', '01', '\ufeff{}']) {
    refused(() => wire.parseJson(Buffer.from(text)), text);
  }
  refused(() => wire.parseJson(Buffer.from([0x22, 0xff, 0x22])), 'invalid UTF-8');
  refused(() => wire.parseJson(Buffer.from([0x22, 0xc3])), 'cut UTF-8');
});

const reset = {
  teams: [{ team_id: 't1', token: 'a' }, { team_id: 't2', token: 'b' }],
  deployments: [
    { deployment_id: 'd1', team_id: 't1', criticality: 3, windows: [3, 0] },
    { deployment_id: 'd2', team_id: 't2', criticality: 5, windows: [6] },
  ],
  feed_token: 'f', scanner_token: 's', ops_token: 'o',
};

test('reset', () => {
  checkShape(wire.parseReset, reset);
  assert.deepEqual(wire.parseReset({ ...reset, teams: [], deployments: [] }).teams, []);
  const [t1, t2] = reset.teams;
  const [d1, d2] = reset.deployments;
  refusesValues(wire.parseReset, reset, 'teams', [
    null, {}, [1], [t1], [t1, { ...t2, team_id: 't1' }], [t1, { ...t2, token: 'a' }], [t1, { ...t2, token: 'o' }],
    [t1, { ...t2, token: '' }], [t1, { ...t2, token: 1 }], [t1, { ...t2, x: 1 }], [t1, { team_id: 't2' }],
  ]);
  refusesValues(wire.parseReset, reset, 'deployments', [
    null, {}, [d1, { ...d2, deployment_id: 'd1' }], [{ ...d1, team_id: 't9' }], [{ ...d1, x: 1 }],
    ...[0, 6, 2.5, '3', true, null].map((criticality) => [{ ...d1, criticality }]),
    ...BAD_WINDOWS.map((windows) => [{ ...d1, windows }]),
    ...BAD_IDS.map((deployment_id) => [{ ...d1, deployment_id }]),
  ]);
  refusesValues(wire.parseReset, reset, 'feed_token', ['', null, 1, 's', 'o', 'a']);
});

test('token names exactly one of role and team_id', () => {
  const team = { team_id: 't1', token: 'n', day: 12 };
  checkShape(wire.parseToken, team);
  checkShape(wire.parseToken, { role: 'feed', token: 'n', day: 0 });
  assert.deepEqual(wire.parseToken({ role: 'scanner', token: 'n', day: 0 }), { role: 'scanner', token: 'n', day: 0 });
  refused(() => wire.parseToken({ ...team, role: 'feed' }), 'both');
  refused(() => wire.parseToken({ ...team, role: null }), 'both, one null');
  refusesValues(wire.parseToken, { token: 'n', day: 1 }, 'role', ['ops', 'team', '', null, 1]);
  refusesValues(wire.parseToken, team, 'team_id', BAD_IDS);
  refusesValues(wire.parseToken, team, 'token', ['', null, 1]);
  refusesValues(wire.parseToken, team, 'day', NOT_DAYS);
});

test('release', () => {
  const requirement = (name: string, fixed: string | null = '2.0.0') => ({ package: name, range: { introduced: '1.0.0', fixed } });
  const good = { ecosystem: 'plain', package: 'libz', version: '1.2.0', day: 0, requires: [requirement('app')] };
  checkShape(wire.parseRelease, good, ['ecosystem', 'requires']);
  checkShape(wire.parseRelease, { ...good, package: '0' + 'a'.repeat(63) }, ['ecosystem', 'requires']);
  const { requires: _, ...bare } = good;
  assert.deepEqual(wire.parseRelease(bare), { ...bare, requires: [] });
  const ten = Array.from({ length: 10 }, (_, i) => requirement(`p${i}`));
  assert.deepEqual(wire.parseRelease({ ...good, requires: ten }).requires, ten);
  const [app] = good.requires;
  refusesValues(wire.parseRelease, good, 'requires', [
    null, {}, 'app', app, [null], [[]], ['app'], [...ten, app], [app, requirement('app', null)], [requirement('libz')],
    [{ package: 'app' }], [{ range: app.range }], [{ ...app, ecosystem: 'plain' }], [{ ...app, range: null }],
    [{ ...app, range: [app.range] }], [{ ...app, range: { introduced: null } }],
    [requirement('app', '1.0.0')], [requirement('app', '0.9.0')], [requirement('app', '1.0')],
    ...BAD_NAMES.map((name) => [requirement(name as string)]),
  ]);
  const wren = { ...good, ecosystem: 'wren', requires: [{ package: 'app', range: { introduced: '1.0.0-rc.1', fixed: '1.0.0' } }] };
  assert.deepEqual(wire.parseRelease(wren), wren);
  refusesValues(wire.parseRelease, good, 'package', BAD_NAMES);
  refusesValues(wire.parseRelease, good, 'version', BAD_VERSIONS);
  refusesValues(wire.parseRelease, good, 'day', NOT_DAYS);
  assert.ok(Object.is(wire.parseRelease({ ...good, day: -0 }).day, 0));
});

test('advisory', () => {
  const r = { introduced: '1.0.0', fixed: '1.2.0' };
  const good = {
    advisory_id: 'CVE:1_a.b-c', ecosystem: 'plain', package: 'libz', ranges: [r], severity: 100, likelihood: 1000, day: 3,
  };
  checkShape(wire.parseAdvisory, good, ['ecosystem']);
  checkShape(wire.parseAdvisory,
    { ...good, severity: 0, likelihood: 0, ranges: Array(10).fill({ introduced: null, fixed: null }) }, ['ecosystem']);
  refusesValues(wire.parseAdvisory, good, 'ranges', [
    [], Array(11).fill(r), null, r, [null], [{ introduced: '1.0.0' }], [{ fixed: '1.0.0' }], [{ ...r, x: 1 }],
    [{ introduced: '1.2.0', fixed: '1.2.0' }], [{ introduced: '1.10.0', fixed: '1.9.0' }], [{ introduced: '1.0', fixed: null }],
  ]);
  refusesValues(wire.parseAdvisory, good, 'severity', [-1, 101, 1.5, '1', true, null]);
  refusesValues(wire.parseAdvisory, good, 'likelihood', [-1, 1001, 0.5, '1', false, null]);
  refusesValues(wire.parseAdvisory, good, 'advisory_id', BAD_IDS);
  refusesValues(wire.parseAdvisory, good, 'package', BAD_NAMES);
  refusesValues(wire.parseAdvisory, good, 'day', NOT_DAYS);
});

test('flag', () => {
  checkShape(wire.parseFlag, { day: 9 });
  refusesValues(wire.parseFlag, {}, 'day', NOT_DAYS);
  checkShape(wire.parseFlag, { day: 9, since: 9 }, ['since']);
  checkShape(wire.parseFlag, { day: 9, since: 0 }, ['since']);
  refusesValues(wire.parseFlag, { day: 9 }, 'since', [10, ...NOT_DAYS]);
});

test('amendment needs at least one of ranges and severity, with bounds in the ecosystem of the advisory', () => {
  const r = { introduced: '1.0.0', fixed: '1.3.0' };
  const good = { day: 12, ranges: [r], severity: 85 };
  const parse = (x: unknown) => wire.parseAmendment(x, 'plain');
  checkShape(parse, good, ['ranges', 'severity']);
  checkShape(parse, { day: 12, severity: 0 });
  checkShape(parse, { day: 12, ranges: Array(10).fill(r) });
  refused(() => parse({ day: 12 }), 'neither');
  refusesValues(parse, good, 'day', NOT_DAYS);
  refusesValues(parse, good, 'severity', [-1, 101, 1.5, '1', true, null]);
  refusesValues(parse, good, 'ranges', [[], Array(11).fill(r), null, r, [{ introduced: '1.3.0', fixed: '1.3.0' }]]);
  refusesValues(parse, good, 'ecosystem', ['plain']);
  // 1!0 is newer than 2 in heron, and no version in plain.
  const epoch = { day: 12, ranges: [{ introduced: '2', fixed: '1!0' }] };
  assert.deepEqual(wire.parseAmendment(epoch, 'heron'), epoch);
  refused(() => parse(epoch), 'heron bounds in plain');
});

test('withdrawal', () => {
  checkShape(wire.parseWithdrawal, { day: 14 });
  refusesValues(wire.parseWithdrawal, {}, 'day', NOT_DAYS);
});

test('acceptance', () => {
  const good = { deployment_id: 'd1', advisory_id: 'A1', until: 40, day: 12 };
  checkShape(wire.parseAcceptance, good);
  checkShape(wire.parseAcceptance, { ...good, until: 12 });
  refusesValues(wire.parseAcceptance, good, 'until', [11, ...NOT_DAYS]);
  refusesValues(wire.parseAcceptance, good, 'day', NOT_DAYS);
  refusesValues(wire.parseAcceptance, good, 'deployment_id', BAD_IDS);
  refusesValues(wire.parseAcceptance, good, 'advisory_id', BAD_IDS);
});

test('scan', () => {
  const p = { ecosystem: 'plain', package: 'libz', version: '1.0.0' };
  const good = { day: 4, packages: [p, { ecosystem: 'plain', package: 'a', version: '0.0.1' }] };
  checkShape(wire.parseScan, good);
  checkShape(wire.parseScan, { day: 4, packages: [] });
  refusesValues(wire.parseScan, good, 'packages', [
    null, {}, 'x', [null], [{ ecosystem: 'plain', package: 'libz' }], [{ ...p, x: 1 }], [p, p], [p, { ...p, version: '2.0.0' }],
    ...BAD_NAMES.map((name) => [{ ...p, package: name }]), ...BAD_VERSIONS.map((version) => [{ ...p, version }]),
  ]);
  refusesValues(wire.parseScan, good, 'day', NOT_DAYS);
});

test('change needs at least one of criticality and windows', () => {
  const good = { day: 20, criticality: 5, windows: [4, 1] };
  checkShape(wire.parseChange, good, ['criticality', 'windows']);
  assert.deepEqual(wire.parseChange({ day: 1, criticality: 1 }), { day: 1, criticality: 1 });
  assert.deepEqual(wire.parseChange({ day: 1, windows: [0] }), { day: 1, windows: [0] });
  refused(() => wire.parseChange({ day: 1 }), 'neither');
  refusesValues(wire.parseChange, good, 'criticality', [0, 6, 1.5, '1', true, null]);
  refusesValues(wire.parseChange, good, 'windows', BAD_WINDOWS);
  refusesValues(wire.parseChange, good, 'day', NOT_DAYS);
});

test('plan', () => {
  checkShape(wire.parsePlan, { day: 7, slots: 0 });
  checkShape(wire.parsePlan, { day: 7, slots: 1000 });
  refusesValues(wire.parsePlan, { day: 7, slots: 1 }, 'slots', [-1, 1001, 1.5, '1', true, null]);
  refusesValues(wire.parsePlan, { day: 7, slots: 1 }, 'day', NOT_DAYS);
});

test('yank', () => {
  const good = { ecosystem: 'plain', package: 'libz', version: '1.2.0', day: 0 };
  checkShape(wire.parseYank, good, ['ecosystem']);
  refused(() => wire.parseYank({ ...good, requires: [] }), 'requires');
});

test('exposure query', () => {
  const parse = (q: string) => wire.parseExposureQuery(new URLSearchParams(q));
  assert.deepEqual(parse(''), { limit: 100 });
  assert.deepEqual(parse('limit=500&after=d1/A1&deployment_id=d1'), { limit: 500, after: ['d1', 'A1'], deployment_id: 'd1' });
  assert.deepEqual(parse('limit=1&after=d%2F1'), { limit: 1, after: ['d', '1'] });
  assert.deepEqual(parse('as_of=0'), { limit: 100, as_of: 0 });
  assert.deepEqual(parse('known=12&as_of=3'), { limit: 100, as_of: 3, known: 12 });
  for (const q of ['as_of=', 'as_of=-1', 'as_of=1.0', 'as_of=x', 'limit=0', 'limit=501', 'limit=', 'limit=1.5', 'limit=-1', 'limit=%2B5', 'limit=1e2', 'limit=0x5', 'limit=abc',
    'after=', 'after=d1', 'after=d1/', 'after=/A1', 'after=/', 'after=a/b/c', 'after=a%20b/c',
    'known=3', 'known=', 'as_of=x&known=3']) refused(() => parse(q), q);
});

test('the moment of a read: as_of, and known only beside it', () => {
  const parse = (q: string) => wire.parseMoment(new URLSearchParams(q));
  assert.deepEqual(parse('limit=x'), {});
  assert.deepEqual(parse('as_of=7'), { as_of: 7 });
  assert.deepEqual(parse('as_of=0&known=0'), { as_of: 0, known: 0 });
  for (const q of ['known=0', 'known=x', 'as_of=&known=1', ...['', '-1', '1.0', '1e1', '%2B1', 'x'].map((known) => `as_of=1&known=${known}`)]) {
    refused(() => parse(q), q);
  }
});
