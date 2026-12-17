/**
 * Turns request bodies and queries into typed values, or refuses them with 422.
 * Only the shape is checked here; whether an id, release or day fits the current
 * state is for the state module.
 */
import { invalid } from './errors.ts';
import { compareVersions, parseVersion } from './version.ts';
import type { Range } from './version.ts';

export interface TeamBody { team_id: string; token: string }
export interface DeploymentBody {
  deployment_id: string; team_id: string; criticality: number; windows: number[];
}
export interface ResetBody {
  teams: TeamBody[]; deployments: DeploymentBody[];
  feed_token: string; scanner_token: string; ops_token: string;
}
export type TokenBody =
  | { role: 'feed' | 'scanner'; token: string; day: number }
  | { team_id: string; token: string; day: number };
export interface PackageVersion { package: string; version: string }
export interface ReleaseBody extends PackageVersion { day: number }
export interface AdvisoryBody {
  advisory_id: string; package: string; ranges: Range[];
  severity: number; likelihood: number; day: number;
}
export interface FlagBody { day: number }
export interface ScanBody { day: number; packages: PackageVersion[] }
export interface ChangeBody { day: number; criticality?: number; windows?: number[] }
export interface PlanBody { day: number; slots: number }
export interface ExposureQuery { deployment_id?: string; limit: number; after?: [string, string] }

const ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const PACKAGE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Keeps `day + 180`, the latest fix-by day, an exact integer. */
const MAX_DAY = Number.MAX_SAFE_INTEGER - 180;

type Fields = Record<string, unknown>;

// ---- building blocks: each checks one value and names it in the refusal ----

/** An object with every `required` field and nothing beyond `optional`. */
function object(x: unknown, at: string, required: string[], optional: string[] = []): Fields {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw invalid(`${at} must be an object`);
  for (const name of Object.keys(x)) {
    if (!required.includes(name) && !optional.includes(name)) throw invalid(`${at} has an unknown field "${name}"`);
  }
  for (const name of required) {
    if (!Object.hasOwn(x, name)) throw invalid(`${at} is missing "${name}"`);
  }
  return x as Fields;
}

function list<T>(x: unknown, at: string, item: (x: unknown, at: string) => T): T[] {
  if (!Array.isArray(x)) throw invalid(`${at} must be a list`);
  return x.map((value, i) => item(value, `${at}[${i}]`));
}

function integer(x: unknown, at: string, min: number, max: number): number {
  if (typeof x !== 'number' || !Number.isInteger(x) || x < min || x > max) {
    throw invalid(`${at} must be an integer from ${min} to ${max}`);
  }
  return x + 0; // -0 becomes 0
}

function matching(x: unknown, at: string, pattern: RegExp, what: string): string {
  if (typeof x !== 'string' || !pattern.test(x)) throw invalid(`${at} must be ${what}`);
  return x;
}

function unique(values: Iterable<unknown>, at: string): void {
  const seen = new Set<unknown>();
  for (const value of values) {
    if (seen.has(value)) throw invalid(`${at} must not repeat a value`);
    seen.add(value);
  }
}

const id = (x: unknown, at: string) => matching(x, at, ID, 'an id of 1 to 64 letters, digits or _.:-');
const packageName = (x: unknown, at: string) =>
  matching(x, at, PACKAGE, 'a package name of 1 to 64 lower-case letters, digits or -, not starting with -');
const day = (x: unknown) => integer(x, 'day', 0, MAX_DAY);
const criticality = (x: unknown, at: string) => integer(x, at, 1, 5);

function token(x: unknown, at: string): string {
  if (typeof x !== 'string' || x === '') throw invalid(`${at} must be a non-empty string`);
  return x;
}

function version(x: unknown, at: string): string {
  if (typeof x !== 'string' || !parseVersion(x)) throw invalid(`${at} must be a version MAJOR.MINOR.PATCH`);
  return x;
}

function windows(x: unknown, at: string): number[] {
  const days = list(x, at, (value, where) => integer(value, where, 0, 6));
  if (days.length === 0) throw invalid(`${at} must not be empty`);
  unique(days, at);
  return days;
}

function range(x: unknown, at: string): Range {
  const f = object(x, at, ['introduced', 'fixed']);
  const introduced = f.introduced === null ? null : version(f.introduced, `${at}.introduced`);
  const fixed = f.fixed === null ? null : version(f.fixed, `${at}.fixed`);
  if (introduced !== null && fixed !== null && compareVersions(introduced, fixed) >= 0) {
    throw invalid(`${at}.introduced must be older than fixed`);
  }
  return { introduced, fixed };
}

function packageVersion(x: unknown, at: string): PackageVersion {
  const f = object(x, at, ['package', 'version']);
  return { package: packageName(f.package, `${at}.package`), version: version(f.version, `${at}.version`) };
}

// ---- requests ----

// ignoreBOM keeps a byte order mark in the text, so JSON.parse refuses it.
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function parseJson(body: Buffer): unknown {
  try {
    return JSON.parse(utf8.decode(body));
  } catch {
    throw invalid('the body must be valid JSON in UTF-8');
  }
}

export function parseReset(x: unknown): ResetBody {
  const f = object(x, 'body', ['teams', 'deployments', 'feed_token', 'scanner_token', 'ops_token']);
  const teams = list(f.teams, 'teams', (value, at) => {
    const t = object(value, at, ['team_id', 'token']);
    return { team_id: id(t.team_id, `${at}.team_id`), token: token(t.token, `${at}.token`) };
  });
  unique(teams.map((t) => t.team_id), 'team_id');
  const teamIds = new Set(teams.map((t) => t.team_id));
  const deployments = list(f.deployments, 'deployments', (value, at) => {
    const d = object(value, at, ['deployment_id', 'team_id', 'criticality', 'windows']);
    const deployment = {
      deployment_id: id(d.deployment_id, `${at}.deployment_id`),
      team_id: id(d.team_id, `${at}.team_id`),
      criticality: criticality(d.criticality, `${at}.criticality`),
      windows: windows(d.windows, `${at}.windows`),
    };
    if (!teamIds.has(deployment.team_id)) throw invalid(`${at}.team_id is not a listed team`);
    return deployment;
  });
  unique(deployments.map((d) => d.deployment_id), 'deployment_id');
  const body = {
    teams, deployments,
    feed_token: token(f.feed_token, 'feed_token'),
    scanner_token: token(f.scanner_token, 'scanner_token'),
    ops_token: token(f.ops_token, 'ops_token'),
  };
  unique([...teams.map((t) => t.token), body.feed_token, body.scanner_token, body.ops_token], 'tokens');
  return body;
}

export function parseToken(x: unknown): TokenBody {
  const f = object(x, 'body', ['token', 'day'], ['role', 'team_id']);
  const hasRole = Object.hasOwn(f, 'role');
  if (hasRole === Object.hasOwn(f, 'team_id')) throw invalid('body must have exactly one of "role" and "team_id"');
  const rest = { token: token(f.token, 'token'), day: day(f.day) };
  if (!hasRole) return { team_id: id(f.team_id, 'team_id'), ...rest };
  if (f.role !== 'feed' && f.role !== 'scanner') throw invalid('role must be "feed" or "scanner"');
  return { role: f.role, ...rest };
}

export function parseRelease(x: unknown): ReleaseBody {
  const f = object(x, 'body', ['package', 'version', 'day']);
  return { package: packageName(f.package, 'package'), version: version(f.version, 'version'), day: day(f.day) };
}

export function parseAdvisory(x: unknown): AdvisoryBody {
  const f = object(x, 'body', ['advisory_id', 'package', 'ranges', 'severity', 'likelihood', 'day']);
  const ranges = list(f.ranges, 'ranges', range);
  if (ranges.length < 1 || ranges.length > 10) throw invalid('ranges must hold 1 to 10 ranges');
  return {
    advisory_id: id(f.advisory_id, 'advisory_id'),
    package: packageName(f.package, 'package'),
    ranges,
    severity: integer(f.severity, 'severity', 0, 100),
    likelihood: integer(f.likelihood, 'likelihood', 0, 1000),
    day: day(f.day),
  };
}

export function parseFlag(x: unknown): FlagBody {
  return { day: day(object(x, 'body', ['day']).day) };
}

export function parseScan(x: unknown): ScanBody {
  const f = object(x, 'body', ['day', 'packages']);
  const packages = list(f.packages, 'packages', packageVersion);
  unique(packages.map((p) => p.package), 'packages');
  return { day: day(f.day), packages };
}

export function parseChange(x: unknown): ChangeBody {
  const f = object(x, 'body', ['day'], ['criticality', 'windows']);
  const change: ChangeBody = { day: day(f.day) };
  if (Object.hasOwn(f, 'criticality')) change.criticality = criticality(f.criticality, 'criticality');
  if (Object.hasOwn(f, 'windows')) change.windows = windows(f.windows, 'windows');
  if (Object.keys(change).length === 1) throw invalid('body must have "criticality", "windows" or both');
  return change;
}

export function parsePlan(x: unknown): PlanBody {
  const f = object(x, 'body', ['day', 'slots']);
  return { day: day(f.day), slots: integer(f.slots, 'slots', 0, 1000) };
}

/** `deployment_id` is passed on as given: one that names nothing is a 404, not a 422. */
export function parseExposureQuery(q: URLSearchParams): ExposureQuery {
  const query: ExposureQuery = { limit: 100 };
  const limit = q.get('limit');
  if (limit !== null) {
    if (!/^[0-9]+$/.test(limit)) throw invalid('limit must be an integer from 1 to 500');
    query.limit = integer(Number(limit), 'limit', 1, 500);
  }
  const after = q.get('after');
  if (after !== null) {
    const ids = after.split('/');
    if (ids.length !== 2 || !ids.every((part) => ID.test(part))) {
      throw invalid('after must be <deployment_id>/<advisory_id>');
    }
    query.after = [ids[0], ids[1]];
  }
  const deployment = q.get('deployment_id');
  if (deployment !== null) query.deployment_id = deployment;
  return query;
}
