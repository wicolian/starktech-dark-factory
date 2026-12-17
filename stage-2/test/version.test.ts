import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVersions, inRanges, parseVersion } from '../src/version.ts';

test('accepts three plain numbers of up to 9 digits', () => {
  assert.deepEqual(parseVersion('0.0.0'), [0, 0, 0]);
  assert.deepEqual(parseVersion('999999999.10.1'), [999999999, 10, 1]);
});

test('refuses everything else', () => {
  for (const text of ['', '1', '1.2', '1.2.3.4', '01.2.3', '1.00.3', '1.2.03', '1234567890.0.0', 'v1.2.3',
    '1.2.3-rc1', '1.2.3+b', ' 1.2.3', '1.2.3 ', '1.2.3\n', '-1.2.3', '+1.2.3', '1..3', '1.2.', '1e1.0.0', '١.2.3']) {
    assert.equal(parseVersion(text), null, JSON.stringify(text));
  }
});

test('compares component by component as numbers', () => {
  assert.ok(compareVersions('1.10.0', '1.9.0') > 0);
  assert.ok(compareVersions('2.0.0', '1.999999999.999999999') > 0);
  assert.ok(compareVersions('1.2.3', '1.2.4') < 0);
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
});

test('a range includes introduced and excludes fixed; null is open', () => {
  const r = { introduced: '1.0.0', fixed: '1.2.0' };
  assert.equal(inRanges('1.0.0', [r]), true);
  assert.equal(inRanges('1.1.999', [r]), true);
  assert.equal(inRanges('1.2.0', [r]), false);
  assert.equal(inRanges('0.9.9', [r]), false);
  assert.equal(inRanges('0.0.0', [{ introduced: null, fixed: '1.0.0' }]), true);
  assert.equal(inRanges('9.0.0', [{ introduced: '1.0.0', fixed: null }]), true);
  assert.equal(inRanges('5.0.0', [{ introduced: null, fixed: null }]), true);
  assert.equal(inRanges('3.1.0', [r, { introduced: '3.0.0', fixed: '3.2.0' }]), true);
  assert.equal(inRanges('2.0.0', [r, { introduced: '3.0.0', fixed: '3.2.0' }]), false);
});
