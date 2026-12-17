import assert from 'node:assert/strict';
import { test } from 'node:test';
import { topLevelOf } from '../src/via.ts';

/** Reads `a: b c, b: c, c` as three running packages; `a` requires `b` and `c`, `b` requires `c`. */
function via(text: string): Record<string, string> {
  const requires = new Map(text.split(', ').map((entry) => {
    const [name, names = ''] = entry.split(/: ?/);
    return [name, names.split(' ').filter(Boolean)] as const;
  }));
  const found = topLevelOf(requires);
  assert.deepEqual([...found.keys()], [...requires.keys()]);
  return Object.fromEntries([...found].map(([name, names]) => [name, names.join(' ')]));
}

const cases: [string, string, Record<string, string>][] = [
  ['packages without requirements bring in themselves', 'a, b', { a: 'a', b: 'b' }],
  ['two packages require one, as in the requirements', 'api: libz, libz, worker: libz',
    { api: 'api', libz: 'api worker', worker: 'worker' }],
  ['a chain leads to its start only', 'a, b: a, c: b', { a: 'c', b: 'c', c: 'c' }],
  ['two ways to one package name the top once', 'a: b c, b: d, c: d, d', { a: 'a', b: 'a', c: 'a', d: 'a' }],
  ['names keep the order of the packages, not of the walk', 'a, m: a, z: a, b: a',
    { a: 'm z b', m: 'm', z: 'z', b: 'b' }],
  ['a circle has no top', 'a: b, b: a', { a: '', b: '' }],
  ['a circle below a top, and what hangs on it', 'a: b, b: c, c: b d, d', { a: 'a', b: 'a', c: 'a', d: 'a' }],
  ['a circle above a package does not bring it in', 'a: b, b: a c, c, t: c', { a: '', b: '', c: 't', t: 't' }],
  ['a required package that does not run is passed over', 'a: gone b, b', { a: 'a', b: 'a' }],
  ['only other packages count', 'a: a b, b', { a: 'a', b: 'a' }],
  ['nothing runs', '', { '': '' }],
];
for (const [name, text, expected] of cases) test(name, () => assert.deepEqual(via(text), expected));

test('agrees with the definition on random deployments', () => {
  let seed = 7;
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 2000; round++) {
    const size = 1 + pick(7);
    const odds = 1 + pick(5);
    const all = Array.from({ length: size }, (_, i) => i);
    const requires = new Map(all.map((a) => [a, [...all, 99].filter((b) => b !== a && pick(10) < odds)]));
    // reach[a][b]: b can be reached from a. Closed over every middle step.
    const reach = all.map((a) => all.map((b) => a === b || requires.get(a)!.includes(b)));
    for (const m of all) for (const a of all) for (const b of all) reach[a][b] ||= reach[a][m] && reach[m][b];
    const tops = all.filter((b) => !all.some((a) => a !== b && requires.get(a)!.includes(b)));
    assert.deepEqual([...topLevelOf(requires)], all.map((b) => [b, tops.filter((t) => reach[t][b])]));
  }
});
