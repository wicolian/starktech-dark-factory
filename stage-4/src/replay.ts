import type { Upgrade } from './planner-input.ts';
import * as wire from './wire.ts';
import type { ResetBody } from './wire.ts';
import { commit, Contents, parse, prepare } from './writes.ts';
import type { Attempt, Form, WriteName } from './writes.ts';

/**
 * One line of history. Accepted writes are stored as requests and run again on replay;
 * refusals change nothing, so only their answer is stored.
 */
export type Entry =
  | ['reset', ResetBody]
  | ['accepted', Attempt, WriteName, string, unknown, Upgrade[]?]
  | ['refused', Attempt, number, string]
  | ['upgraded', 2?];

/** Everything before such a line was accepted and answered by a service of that stage or an earlier one. */
const AFTER_STAGE_1 = JSON.stringify(['upgraded'] satisfies Entry);
const AFTER_STAGE_2 = JSON.stringify(['upgraded', 2] satisfies Entry);

/** The history of a document that a service of `stage` wrote, with the lines that mark where that stage ended. */
export function continued(lines: string[], stage: 1 | 2 | 3): string[] {
  const history = [...lines];
  if (stage < 2) history.push(AFTER_STAGE_1);
  if (stage < 3) history.push(AFTER_STAGE_2);
  return history;
}

const stage2Form: Form = (field, value) => (field === 'requires' ? undefined : value);
const stage1Form: Form = (field, value) => (field === 'ecosystem' ? undefined : stage2Form(field, value));

/** Everything the service holds after that history. */
export function replay(history: string[]): Contents {
  let state = new Contents();
  const stage1End = history.lastIndexOf(AFTER_STAGE_1);
  const stage2End = history.lastIndexOf(AFTER_STAGE_2);
  for (const [index, line] of history.entries()) {
    const entry = JSON.parse(line) as Entry;
    if (entry[0] === 'reset') {
      state = new Contents(wire.parseReset(entry[1]));
    } else if (entry[0] === 'accepted') {
      const [, attempt, name, id, raw, upgrades] = entry;
      const body = parse(state, name, id, raw);
      const decided = upgrades?.map(({ deployment_id, ecosystem = 'plain', package: name, version }) =>
        ({ deployment_id, ecosystem, package: name, version }));
      const form = index < stage1End ? stage1Form : index < stage2End ? stage2Form : undefined;
      commit(state, attempt, body.day, prepare(state, attempt, name, id, body, decided), form);
    } else if (entry[0] === 'refused') {
      const [, { caller, key, signature }, status, body] = entry;
      state.answers.store(caller, key, signature, { status, body });
    } else if (entry[0] === 'upgraded' && entry[1] === 2) {
      state.fleet.closePast();
    }
    state.ledger.append(line);
  }
  return state;
}
