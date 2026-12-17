import { callerFor, teamOf, Tokens } from './auth.ts';
import { ApiError } from './errors.ts';
import type { Deployment } from './exposures.ts';
import { Answers } from './idempotency.ts';
import type { Answer } from './idempotency.ts';
import type { Advisory } from './packages.ts';
import type { Upgrade } from './planner-input.ts';
import { Fleet } from './state.ts';
import type { PreparedWrite } from './state.ts';
import { Ledger } from './transfer.ts';
import * as wire from './wire.ts';
import type { ResetBody, TokenBody } from './wire.ts';

/** A write as it arrives: who asks, under which key, and what the request says. */
export interface Attempt {
  caller: string;
  key: string;
  signature: string;
}

interface Write {
  /** The lowest day it may carry; absent for the highest accepted one. */
  earliest?(fleet: Fleet): number;
  /** What the id in the path names, or 404; absent when the path has no id. */
  find?(fleet: Fleet, id: string): unknown;
  /** `found` is what the id in the path names. */
  parse(body: unknown, found: never): { day: number };
  prepare(state: Contents, found: never, body: never, context: Context): PreparedWrite;
}

interface Context {
  /** The team that asks, or null for the other roles. */
  teamId: string | null;
  /** The stored outcome of a plan that is replayed. */
  decided?: Upgrade[];
}

const findAdvisory = (fleet: Fleet, id: string) => fleet.advisory(id);
const findDeployment = (fleet: Fleet, id: string) => fleet.deployment(id);

export type WriteName = keyof typeof WRITES;

export const WRITES = {
  release: {
    parse: wire.parseRelease,
    prepare: ({ fleet }, _, body: wire.ReleaseBody) => fleet.release(body),
  },
  yank: {
    parse: wire.parseYank,
    prepare: ({ fleet }, _, body: wire.YankBody) => fleet.yank(body),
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
  amend: {
    find: findAdvisory,
    parse: (body, advisory: Advisory) => wire.parseAmendment(body, advisory.package.ecosystem),
    prepare: ({ fleet }, advisory: Advisory, body: wire.AmendmentBody) => fleet.amend(advisory, body),
  },
  withdraw: {
    find: findAdvisory,
    parse: wire.parseWithdrawal,
    prepare: ({ fleet }, advisory: Advisory, body: wire.WithdrawalBody) => fleet.withdraw(advisory, body),
  },
  scan: {
    earliest: (fleet) => fleet.earliestScanDay,
    find: findDeployment,
    parse: wire.parseScan,
    prepare: ({ fleet }, deployment: Deployment, body: wire.ScanBody) => fleet.scan(deployment, body),
  },
  change: {
    find: findDeployment,
    parse: wire.parseChange,
    prepare: ({ fleet }, deployment: Deployment, body: wire.ChangeBody) => fleet.change(deployment, body),
  },
  freeze: {
    parse: wire.parseFreeze,
    prepare: ({ fleet }, _, body: wire.FreezeBody, { teamId }) => fleet.freeze(body, teamId),
  },
  accept: {
    parse: wire.parseAcceptance,
    prepare: ({ fleet }, _, body: wire.AcceptanceBody, { teamId }) => fleet.acceptRisk(body, teamId),
  },
  plan: {
    parse: wire.parsePlan,
    prepare: ({ fleet }, _, body: wire.PlanBody, { decided }) => fleet.plan(body, decided),
  },
  token: {
    parse: wire.parseToken,
    prepare: (state, _, body: TokenBody) => giveToken(state, body),
  },
} satisfies Record<string, Write>;

/** Everything a reset or an import replaces at once. */
export class Contents {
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

export function find({ fleet }: Contents, name: WriteName, id: string): unknown {
  const write: Write = WRITES[name];
  return write.find?.(fleet, id);
}

export function earliestDay({ fleet }: Contents, name: WriteName): number {
  const write: Write = WRITES[name];
  return write.earliest?.(fleet) ?? fleet.day;
}

export function parse(state: Contents, name: WriteName, id: string, body: unknown): { day: number } {
  const write: Write = WRITES[name];
  return write.parse(body, find(state, name, id) as never);
}

export function prepare(
  state: Contents, { caller }: Attempt, name: WriteName, id: string, body: unknown, decided?: Upgrade[],
): PreparedWrite {
  const context = { teamId: teamOf(caller), decided };
  return WRITES[name].prepare(state, find(state, name, id) as never, body as never, context);
}

/** For JSON.stringify: leaves out the fields that the service which gave the answer did not have. */
export type Form = (field: string, value: unknown) => unknown;

export function commit(state: Contents, attempt: Attempt, day: number, change: PreparedWrite, form?: Form): Answer {
  const answer = { status: change.status, body: JSON.stringify(change.commit(), form) };
  state.fleet.accept(day);
  state.answers.store(attempt.caller, attempt.key, attempt.signature, answer);
  return answer;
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
