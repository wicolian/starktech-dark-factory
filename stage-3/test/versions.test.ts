import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonical, compareVersions, ECOSYSTEMS, inRanges, isVersion } from '../src/versions/index.ts';
import type { Ecosystem } from '../src/versions/index.ts';

const BIG = '999999999';
const TOO_BIG = '1000000000';

const VALID: Record<Ecosystem, string[]> = {
  plain: ['0.0.0', '1.10.0', `${BIG}.${BIG}.${BIG}`],
  wren: ['1.4.0', '1.4.0-rc.2', '1.4.0+exp.7', '1.4.0-rc.2+exp.7', '1.0.0--', '1.0.0---.-', '1.0.0-0', '1.0.0-01a',
    '1.0.0+007', `1.0.0+${TOO_BIG}`, '1.0.0+a-b', `1.0.0-${BIG}`, '1.0.0-0a.A-Z', `1.0.0-${'a'.repeat(58)}`],
  heron: ['2.0', '1.4.2', '1!0.3', '2.0rc1', '2.0.post3', '3.1.dev0', '0', '1.2.3.4.5', '0!0', '2a0', '2b10', `${BIG}!${BIG}rc${BIG}`],
  crane: ['1.2', '1.2-3', '2:0.9~rc1-1', '1.10+dfsg.1', '0', '1.', '1~', '007', '1-~', '1-a', '1-0', '0:1', `${BIG}`, '1A.b+C~d-e.F',
    '1' + '.1'.repeat(31)],
};

const INVALID: Record<Ecosystem, string[]> = {
  plain: ['1', '1.2', '1.2.3.4', '01.2.3', '1.2.3-a', '1.2.3+a', 'v1.2.3', `${TOO_BIG}.0.0`, '1..3'],
  wren: ['1.4', '1.4.0.0', '01.4.0', '1.4.0-', '1.4.0+', '1.4.0-+a', '1.4.0-a..b', '1.4.0-.a', '1.4.0-a.', '1.4.0-01', '1.4.0-a.00',
    `1.4.0-${TOO_BIG}`, '1.4.0+a+b', '1.4.0-a_b', '1.4.0+a..b', '1.4.0rc1', `${TOO_BIG}.0.0`, `1.0.0-${'a'.repeat(59)}`, '1.4.0-é'],
  heron: ['1.2.3.4.5.6', '1.', '.1', '01', '1.02', '1!', '!1', '01!1', '1!2!3', '1rc', '1rc01', '1.rc1', '1c1', '1post1', '1.post',
    '1.dev', '1dev1', '1.0a1.post1', '1.0RC1', '1.0-1', `${TOO_BIG}`, `1rc${TOO_BIG}`, '1:2', 'v1'],
  crane: ['a1', '.1', '~1', '1-', '-1', '1-2-3', ':1', '1:', '01:1', '1:2:3', '1_2', `${TOO_BIG}`, '0000000001', `1-${TOO_BIG}`,
    `${TOO_BIG}:1`, '1.a0000000001', '1!2', '1é', '1.1' + '.1'.repeat(31)],
};

/** Each line is one version in all its spellings; the lines go from oldest to newest. */
const ORDER: Record<Ecosystem, string[][]> = {
  plain: [['0.0.0'], ['0.0.1'], ['0.1.0'], ['1.0.0'], ['1.9.0'], ['1.10.0'], ['2.0.0']],
  wren: [
    ['1.0.0--'], ['1.0.0-0a'], ['1.0.0-B'], ['1.0.0-alpha', '1.0.0-alpha+1'], ['1.0.0-alpha.beta'], ['1.0.0-alpha.1'],
    ['1.0.0-alpha.1.x'], ['1.0.0-alpha.1.0'], ['1.0.0-alpha.2'], ['1.0.0-alpha.10'], ['1.0.0-alpha0'], ['1.0.0-rc.1'], ['1.0.0-0'],
    ['1.0.0-0.a'], ['1.0.0-2'], ['1.0.0-10', '1.0.0-10+z'], ['1.0.0', '1.0.0+a', '1.0.0+b.2', '1.0.0+001'], ['1.0.1-a'], ['1.0.1'], ['1.10.0'],
  ],
  heron: [
    ['0', '0.0', '0!0.0.0.0.0'], ['0.0.1'], ['1.dev0', '1.0.dev0', '0!1.0.0.dev0'], ['1.dev2'], ['1.dev10'], ['1a0', '1.0a0'], ['1a1'], ['1b0'],
    ['1rc1', '1.0.0rc1'], ['1rc2'], ['1rc10'], ['1', '1.0', '1.0.0', '0!1.0.0.0.0'], ['1.post0', '1.0.post0'], ['1.post1'], ['1.0.1.dev0'],
    ['1.0.1'], ['1.1'], ['1.9'], ['1.10', '1.10.0'], ['1!0.1'], ['1!1'], ['2!0', '2!0.0'],
  ],
  crane: [
    ['0~~'], ['0~', '0~0', '0~-0'], ['0~a'], ['0', '00', '0:0', '0-0', '0-00'], ['0-a'], ['0.', '0.0'], ['1~rc1'], ['1~rc2'],
    ['1-~'], ['1-0~1x'], ['1', '1-0', '01', '0:1-0'], ['1-1'], ['1-1a'], ['1-1.1'], ['1-1+1'], ['1-2'], ['1-10', '1-010'], ['1A'], ['1a~'],
    ['1a', '1a0', '1a00-0'], ['1a-1'], ['1aa'], ['1a.'], ['1b'], ['1.~1'], ['1.', '1.0', '1.00'], ['1.0a'], ['1.1'], ['1.2', '1.02'],
    ['1.10'], ['1.a'], ['1..'], ['1.+'], ['1+'], ['1+a'], ['2'], ['1:0'], ['1:0-1'], ['2:0.9~rc1-1'], ['2:0.9'], ['10:0'],
  ],
};

for (const eco of ECOSYSTEMS) {
  test(`${eco}: what is a version`, () => {
    for (const text of VALID[eco]) assert.equal(isVersion(eco, text), true, text);
    for (const text of INVALID[eco]) assert.equal(isVersion(eco, text), false, text);
    for (const text of ['', ' ', ' 1.0.0', '1.0.0 ', '1.0.0\n', '1.0.0\0', '١.0.0']) {
      assert.equal(isVersion(eco, text), false, JSON.stringify(text));
    }
  });

  test(`${eco}: order and spellings`, () => {
    const all = ORDER[eco].flatMap((spellings, rank) => spellings.map((text) => ({ text, rank })));
    for (const a of all) {
      assert.ok(isVersion(eco, a.text), a.text);
      for (const b of all) {
        const label = `${a.text} against ${b.text}`;
        assert.equal(Math.sign(compareVersions(eco, a.text, b.text)), Math.sign(a.rank - b.rank), label);
        assert.equal(canonical(eco, a.text) === canonical(eco, b.text), a.rank === b.rank, `canonical ${label}`);
      }
    }
  });
}

test('ranges use the order of their ecosystem', () => {
  const range = [{ introduced: '1.0', fixed: '2.0' }];
  assert.equal(inRanges('heron', '1', range), true);
  assert.equal(inRanges('heron', '2.0rc1', range), true);
  assert.equal(inRanges('heron', '2', range), false);
  assert.equal(inRanges('heron', '1rc1', range), false);
  assert.equal(inRanges('crane', '2.0~rc1', range), true);
  assert.equal(inRanges('crane', '1', range), false);
  assert.equal(inRanges('wren', '1.2.0-rc.1', [{ introduced: null, fixed: '1.2.0' }]), true);
  assert.equal(inRanges('wren', '1.2.0+x', [{ introduced: null, fixed: '1.2.0' }]), false);
  assert.equal(inRanges('plain', '5.0.0', [{ introduced: null, fixed: null }]), true);
  assert.equal(inRanges('plain', '2.0.0', [{ introduced: null, fixed: '1.0.0' }, { introduced: '1.5.0', fixed: null }]), true);
});
