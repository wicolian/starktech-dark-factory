import type { Caller } from './auth.ts';
import { ApiError } from './errors.ts';
import type { Answer } from './idempotency.ts';
import type { Journal } from './journal.ts';
import { continued, replay } from './replay.ts';
import type { Entry } from './replay.ts';
import type { Fleet } from './state.ts';
import { foreign, readDocument } from './transfer.ts';
import * as wire from './wire.ts';
import { commit, earliestDay, find, parse, prepare } from './writes.ts';
import type { Attempt, Contents, WriteName } from './writes.ts';

/** The running service: the state, and the journal that makes each answer outlive the process. */
export class Service {
  #state: Contents;
  #journal: Journal;

  /** Continues where the journal's last writer stopped, however it stopped. */
  constructor({ journal, snapshot, records }: ReturnType<typeof Journal.open>) {
    this.#journal = journal;
    this.#state = replay([...(snapshot ? snapshot.split('\n') : []), ...records]);
  }

  get fleet(): Fleet {
    return this.#state.fleet;
  }

  callerOf(token: string): Caller | null {
    return this.#state.tokens.callerOf(token);
  }

  /** Checks that the id in the path names something, or 404. */
  find(name: WriteName, id: string): void {
    find(this.#state, name, id);
  }

  /** The body as the write names it, or 422. */
  parse(name: WriteName, id: string, body: unknown): { day: number } {
    return parse(this.#state, name, id, body);
  }

  /** The stored answer to a repeated request, 409 for a key used for another one, undefined for a new key. */
  repeated({ caller, key, signature }: Attempt): Answer | undefined {
    const first = this.#state.answers.find(caller, key);
    if (first && first.signature !== signature) {
      throw new ApiError(409, 'idempotency_key_reuse', 'this key was used for a different request');
    }
    return first;
  }

  /** Runs a parsed write and answers it. The journal has the outcome before memory changes. */
  write(attempt: Attempt, name: WriteName, id: string, body: { day: number }): Answer {
    const state = this.#state;
    const earliest = earliestDay(state, name);
    if (body.day < earliest) {
      throw new ApiError(409, 'stale_time', `day ${body.day} is before day ${earliest}`);
    }
    const change = prepare(state, attempt, name, id, body);
    const entry: Entry = ['accepted', attempt, name, id, body];
    if (change.upgrades) entry.push(change.upgrades);
    this.#record(entry);
    return commit(state, attempt, body.day, change);
  }

  /** Keeps a refusal as the first answer to its key. A repeat of a request gets its first answer instead. */
  refuse(attempt: Attempt, answer: Answer): Answer {
    const first = this.#state.answers.find(attempt.caller, attempt.key);
    if (first) return first.signature === attempt.signature ? first : answer;
    this.#record(['refused', attempt, answer.status, answer.body]);
    this.#state.answers.store(attempt.caller, attempt.key, attempt.signature, answer);
    return answer;
  }

  reset(body: unknown): void {
    this.#replace([JSON.stringify(['reset', wire.parseReset(body)] satisfies Entry)]);
  }

  export(): Buffer {
    return this.#state.ledger.document();
  }

  /** Builds the whole state aside first, so a refused document changes nothing. */
  import(document: unknown): void {
    const { lines, stage } = readDocument(document);
    this.#replace(continued(lines, stage));
  }

  #replace(history: string[]): void {
    let state: Contents;
    try {
      state = replay(history);
    } catch {
      throw foreign();
    }
    this.#journal.replace(history.join('\n'));
    this.#state = state;
  }

  #record(entry: Entry): void {
    const line = JSON.stringify(entry);
    this.#journal.append(line);
    this.#state.ledger.append(line);
  }
}
