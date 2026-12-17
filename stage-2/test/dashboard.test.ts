// The dashboard document as it is served. test/dashboard/ operates it in a browser.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { dashboardPage } from '../src/dashboard/index.ts';

const { body, headers } = dashboardPage();
const html = body.toString('utf8');

test('the page is one HTML document that names no other address', () => {
  assert.equal(headers['Content-Type'], 'text/html; charset=utf-8');
  assert.match(html, /^<!doctype html>/);
  assert.doesNotMatch(html, /(https?:)?\/\/[a-z0-9.-]+\.[a-z]/i);
  assert.doesNotMatch(html, /\ssrc=|@import|url\(/);
  assert.deepEqual([...html.matchAll(/href="([^"]*)"/g)].map((found) => found[1]), ['data:,']);
});

test('the policy allows the style and the script of the page, and no other', () => {
  const policy = headers['Content-Security-Policy'];
  for (const tag of ['style', 'script']) {
    const parts = [...html.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'g'))];
    assert.equal(parts.length, 1);
    const hash = createHash('sha256').update(parts[0][1]).digest('base64');
    assert.ok(policy.includes(`${tag}-src 'sha256-${hash}'`), tag);
  }
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /connect-src 'self'/);
});

test('the controls are there before the script runs, with the fleet and the error hidden', () => {
  for (const name of ['dashboard-token', 'dashboard-open', 'dashboard-refresh', 'dashboard-error', 'exposures-ecosystem']) {
    assert.equal(html.split(`data-testid="${name}"`).length, 2, name);
  }
  assert.match(html, /<section id="fleet" hidden>/);
  assert.match(html, /data-testid="dashboard-error"[^>]* hidden>/);
  const options = [...html.matchAll(/<option value="([^"]*)"/g)].map((found) => found[1]);
  assert.deepEqual(options, ['', 'plain', 'wren', 'heron', 'crane']);
});
