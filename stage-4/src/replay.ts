import type { Upgrade } from './planner-input.ts';
import type { Stage } from './transfer.ts';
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
  | ['upgraded', (2 | 3)?];

/** Everything before such a line was accepted and answered by a service of that stage or an earlier one. */
const AFTER_STAGE_1 = JSON.stringify(['upgraded'] satisfies Entry);
const AFTER_STAGE_2 = JSON.stringify(['upgraded', 2] satisfies Entry);
const AFTER_STAGE_3 = JSON.stringify(['upgraded', 3] satisfies Entry);

/** The history of a document that a service of `stage` wrote, with the lines that mark where that stage ended. */
export function continued(lines: string[], stage: Stage): string[] {
  const history = [...lines];
  if (stage < 2) history.push(AFTER_STAGE_1);
  if (stage < 3) history.push(AFTER_STAGE_2);
  if (stage < 4) history.push(AFTER_STAGE_3);
  return history;
}

const SINCE_STAGE_4 = new Set(['amended_day', 'withdrawn_day', 'accepted_until']);
const stage3Form: Form = (field, value) => (SINCE_STAGE_4.has(field) ? undefined : value);
const stage2Form: Form = (field, value) => (field === 'requires' ? undefined : stage3Form(field, value));
const stage1Form: Form = (field, value) => (field === 'ecosystem' ? undefined : stage2Form(field, value));

/** The form of the answer that each line of that history gave: that of the stage which gave it. */
function formsOf(history: string[]): (index: number) => Form | undefined {
  const ends = ([[AFTER_STAGE_1, stage1Form], [AFTER_STAGE_2, stage2Form], [AFTER_STAGE_3, stage3Form]] as const)
    .map(([line, form]) => ({ end: history.lastIndexOf(line), form }));
  return (index) => ends.find(({ end }) => index < end)?.form;
}

/** Everything the service holds after that history. */
export function replay(history: string[]): Contents {
  let state = new Contents();
  const formAt = formsOf(history);
  for (const [index, line] of history.entries()) {
    const entry = JSON.parse(line) as Entry;
    if (entry[0] === 'reset') {
      state = new Contents(wire.parseReset(entry[1]));
    } else if (entry[0] === 'accepted') {
      const [, attempt, name, id, raw, upgrades] = entry;
      const body = parse(state, name, id, raw);
      const decided = upgrades?.map(({ deployment_id, ecosystem = 'plain', package: name, version }) =>
        ({ deployment_id, ecosystem, package: name, version }));
      commit(state, attempt, body.day, prepare(state, attempt, name, id, body, decided), formAt(index));
    } else if (entry[0] === 'refused') {
      const [, { caller, key, signature }, status, body] = entry;
      state.answers.store(caller, key, signature, { status, body });
    } else if (entry[0] === 'upgraded' && entry[1] === 2) {
      state.fleet.closePast();
    } else if (entry[0] === 'upgraded' && entry[1] === 3) {
      state.fleet.closeKnown();
    }
    state.ledger.append(line);
  }
  return state;
}
