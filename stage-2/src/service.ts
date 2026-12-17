import { callerFor, Tokens } from './auth.ts';
import type { Caller } from './auth.ts';
import { ApiError } from './errors.ts';
import { Answers } from './idempotency.ts';
import type { Answer } from './idempotency.ts';
import type { Journal } from './journal.ts';
import { Fleet } from './state.ts';
import type { Advisory, Deployment, PreparedWrite, Upgrade } from './state.ts';
import { foreign, Ledger, readDocument } from './transfer.ts';
import * as wire from './wire.ts';
import type { ResetBody, TokenBody } from './wire.ts';

/** A write as it arrives: who asks, under which key, and what the request says. */
export interface Attempt {
  caller: string;
  key: string;
  signature: string;
}

/**
 * One line of history. Accepted writes are stored as requests and run again on replay;
 * refusals change nothing, so only their answer is stored.
 */
type Entry =
  | ['reset', ResetBody]
  | ['accepted', Attempt, WriteName, string, unknown, Upgrade[]?]
  | ['refused', Attempt, number, string];

interface Write {
  /** What the id in the path names, or 404; absent when the path has no id. */
  find?(fleet: Fleet, id: string): unknown;
  parse(body: unknown): { day: number };
  prepare(state: Contents, found: never, body: never, decided?: Upgrade[]): PreparedWrite;
}

const findAdvisory = (fleet: Fleet, id: string) => fleet.advisory(id);
const findDeployment = (fleet: Fleet, id: string) => fleet.deployment(id);

export type WriteName = keyof typeof WRITES;

const WRITES = {
  release: {
    parse: wire.parseRelease,
    prepare: ({ fleet }, _, body: wire.ReleaseBody) => fleet.release(body),
  },
  publish: {
    parse: wire.parseAdvisory,
    prepare: ({ fleet }, _, body: wire.AdvisoryBody) => fleet.publish(body),
  },
  exploited: {
    find: findAdvisory,
    parse: wire.parseFlag,
    prepare: ({ fleet }, advisory: Advisory, body: wire.FlagBody) => fleet.flagExploited(advisory, body),
  },
  scan: {
    find: findDeployment,
    parse: wire.parseScan,
    prepare: ({ fleet }, deployment: Deployment, body: wire.ScanBody) => fleet.scan(deployment, body),
  },
  change: {
    find: findDeployment,
    parse: wire.parseChange,
    prepare: ({ fleet }, deployment: Deployment, body: wire.ChangeBody) => fleet.change(deployment, body),
  },
  plan: {
    parse: wire.parsePlan,
    prepare: ({ fleet }, _, body: wire.PlanBody, decided?: Upgrade[]) => fleet.plan(body, decided),
  },
  token: {
    parse: wire.parseToken,
    prepare: (state, _, body: TokenBody) => giveToken(state, body),
  },
} satisfies Record<string, Write>;

/** Everything a reset or an import replaces at once. */
class Contents {
  readonly fleet: Fleet;
  readonly tokens = new Tokens();
  readonly answers = new Answers();
  readonly ledger = new Ledger();

  constructor(setup?: ResetBody) {
    this.fleet = new Fleet(setup);
    if (!setup) return;
    this.tokens.give(callerFor('feed'), setup.feed_token);
    this.tokens.give(callerFor('scanner'), setup.scanner_token);
    this.tokens.give(callerFor('ops'), setup.ops_token);
    for (const team of setup.teams) this.tokens.give(callerFor('team', team.team_id), team.token);
  }
}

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
  parse(name: WriteName, body: unknown): { day: number } {
    return WRITES[name].parse(body);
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
    if (body.day < state.fleet.day) {
      throw new ApiError(409, 'stale_time', `day ${body.day} is before day ${state.fleet.day}`);
    }
    const change = prepare(state, name, id, body);
    const entry: Entry = ['accepted', attempt, name, id, body];
    if (change.upgrades) entry.push(change.upgrades);
    this.#record(entry);
    return commit(state, attempt, body.day, change);
  }

  /** Keeps a refusal as the first answer to its key, unless the key already has one. */
  refuse(attempt: Attempt, answer: Answer): void {
    if (this.#state.answers.find(attempt.caller, attempt.key)) return;
    this.#record(['refused', attempt, answer.status, answer.body]);
    this.#state.answers.store(attempt.caller, attempt.key, attempt.signature, answer);
  }

  reset(body: unknown): void {
    this.#replace([JSON.stringify(['reset', wire.parseReset(body)] satisfies Entry)]);
  }

  export(): Buffer {
    return this.#state.ledger.document();
  }

  /** Builds the whole state aside first, so a refused document changes nothing. */
  import(document: unknown): void {
    this.#replace(readDocument(document));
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

function find({ fleet }: Contents, name: WriteName, id: string): unknown {
  const write: Write = WRITES[name];
  return write.find?.(fleet, id);
}

function prepare(state: Contents, name: WriteName, id: string, body: unknown, decided?: Upgrade[]): PreparedWrite {
  return WRITES[name].prepare(state, find(state, name, id) as never, body as never, decided);
}

function commit(state: Contents, attempt: Attempt, day: number, change: PreparedWrite): Answer {
  const answer = { status: change.status, body: JSON.stringify(change.commit()) };
  state.fleet.accept(day);
  state.answers.store(attempt.caller, attempt.key, attempt.signature, answer);
  return answer;
}

function replay(history: Iterable<string>): Contents {
  let state = new Contents();
  for (const line of history) {
    const entry = JSON.parse(line) as Entry;
    if (entry[0] === 'reset') {
      state = new Contents(wire.parseReset(entry[1]));
    } else if (entry[0] === 'accepted') {
      const [, attempt, name, id, raw, upgrades] = entry;
      const body = WRITES[name].parse(raw);
      commit(state, attempt, body.day, prepare(state, name, id, body, upgrades));
    } else {
      const [, { caller, key, signature }, status, body] = entry;
      state.answers.store(caller, key, signature, { status, body });
    }
    state.ledger.append(line);
  }
  return state;
}

function giveToken({ fleet, tokens }: Contents, body: TokenBody): PreparedWrite {
  const { token, day, ...named } = body;
  if ('team_id' in named && !fleet.hasTeam(named.team_id)) {
    throw new ApiError(404, 'not_found', `no team ${named.team_id}`);
  }
  if (tokens.isTaken(token)) throw new ApiError(409, 'token_taken', 'this token is or was in use');
  const holder = 'team_id' in named ? callerFor('team', named.team_id) : callerFor(named.role);
  return {
    status: 200,
    commit: () => {
      tokens.give(holder, token);
      return { token: { ...named, day } };
    },
  };
}
