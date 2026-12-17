import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Acceptances } from '../src/acceptances.ts';
import { ApiError } from '../src/errors.ts';
import type { Deployment } from '../src/exposures.ts';

/** A deployment with an open exposure to each of the advisories. */
const exposed = (id: string, ...advisories: string[]) =>
  ({ id, standing: { latest: { exposures: advisories.map((advisory) => ({ advisory: { id: advisory } })) } } }) as unknown as Deployment;

const body = (advisory_id: string, day: number, until: number) => ({ deployment_id: 'd1', advisory_id, day, until });

test('an acceptance covers its first and its last day, for its own deployment and advisory', () => {
  const acceptances = new Acceptances();
  const prepared = acceptances.prepare(exposed('d1', 'A1', 'A2'), body('A1', 12, 14));
  assert.equal(acceptances.acceptedUntil('d1', 'A1', 12), null, 'nothing changes before the commit');
  assert.equal(prepared.status, 201);
  assert.deepEqual(prepared.commit(), { acceptance: { deployment_id: 'd1', advisory_id: 'A1', from: 12, until: 14 } });
  const days = [11, 12, 13, 14, 15].map((day) => acceptances.acceptedUntil('d1', 'A1', day));
  assert.deepEqual(days, [null, 14, 14, 14, null]);
  assert.equal(acceptances.acceptedUntil('d1', 'A2', 12), null);
  assert.equal(acceptances.acceptedUntil('d2', 'A1', 12), null);
});

test('only an open exposure can be accepted', () => {
  assert.throws(() => new Acceptances().prepare(exposed('d1', 'A2'), body('A1', 12, 14)),
    (e) => e instanceof ApiError && e.status === 409 && e.code === 'not_exposed');
});

test('with several acceptances, the highest last day among those that cover the day counts', () => {
  for (let seed = 1; seed <= 300; seed++) {
    let state = seed;
    const below = (n: number) => (state = (state * 48271) % 2147483647) % n;
    const acceptances = new Acceptances();
    const made: { from: number; until: number }[] = [];
    let day = 0;
    for (let i = 0; i < 8; i++) {
      day += below(5);
      made.push({ from: day, until: day + below(12) });
      acceptances.prepare(exposed('d1', 'A1'), body('A1', day, made[i].until)).commit();
      for (let read = 0; read < 45; read++) {
        const covering = made.filter(({ from, until }) => from <= read && read <= until);
        const expected = covering.length === 0 ? null : Math.max(...covering.map(({ until }) => until));
        assert.equal(acceptances.acceptedUntil('d1', 'A1', read), expected, `seed ${seed}, day ${read}: ${JSON.stringify(made)}`);
      }
    }
  }
});
