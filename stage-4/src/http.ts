import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { Caller, Role } from './auth.ts';
import { dashboardPage } from './dashboard/index.ts';
import { ApiError, invalid } from './errors.ts';
import { signatureOf } from './idempotency.ts';
import type { Answer } from './idempotency.ts';
import type { Service } from './service.ts';
import { advisoryView, deploymentView } from './views.ts';
import { parseAsOf, parseExposureQuery, parseJson, parseMoment } from './wire.ts';
import type { WriteName } from './writes.ts';

interface Request {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingMessage['headers'];
  /** The body as it came in; `takeBody` empties it. */
  chunks: Buffer[];
}

interface Reply {
  status: number;
  body: string | Buffer | null;
  /** In place of those of a JSON answer. */
  headers?: Record<string, string>;
}

type Route = { method: 'GET' | 'POST'; path: RegExp } & (
  | { open: (service: Service, request: Request) => Reply }
  | { allowed: Role[]; read: (service: Service, caller: Caller, id: string, query: URLSearchParams) => object }
  | { allowed: Role[]; write: WriteName }
);

const ROUTES: Route[] = [
  { method: 'GET', path: /^\/health$/, open: () => json(200, { status: 'ok' }) },
  { method: 'GET', path: /^\/dashboard$/, open: () => ({ status: 200, ...dashboardPage() }) },
  {
    method: 'POST',
    path: /^\/_test\/reset$/,
    open: (service, request) => {
      service.reset(parseJson(takeBody(request)));
      return { status: 204, body: null };
    },
  },
  { method: 'GET', path: /^\/_test\/export$/, open: (service) => ({ status: 200, body: service.export() }) },
  {
    method: 'POST',
    path: /^\/_test\/import$/,
    open: (service, request) => {
      service.import(parseJson(takeBody(request)));
      return { status: 204, body: null };
    },
  },
  { method: 'POST', path: /^\/tokens$/, allowed: ['ops'], write: 'token' },
  { method: 'POST', path: /^\/releases$/, allowed: ['feed'], write: 'release' },
  { method: 'POST', path: /^\/yanks$/, allowed: ['feed'], write: 'yank' },
  { method: 'POST', path: /^\/advisories$/, allowed: ['feed'], write: 'publish' },
  { method: 'POST', path: /^\/advisories\/([^/]+)\/exploited$/, allowed: ['feed'], write: 'exploited' },
  { method: 'POST', path: /^\/advisories\/([^/]+)\/amendments$/, allowed: ['feed'], write: 'amend' },
  { method: 'POST', path: /^\/advisories\/([^/]+)\/withdrawal$/, allowed: ['feed'], write: 'withdraw' },
  {
    method: 'GET',
    path: /^\/advisories\/([^/]+)$/,
    allowed: ['ops'],
    read: (service, _, id) => advisoryView(service.fleet.advisory(id)),
  },
  { method: 'POST', path: /^\/deployments\/([^/]+)\/scans$/, allowed: ['scanner'], write: 'scan' },
  { method: 'POST', path: /^\/deployments\/([^/]+)\/changes$/, allowed: ['ops'], write: 'change' },
  {
    method: 'GET',
    path: /^\/deployments\/([^/]+)$/,
    allowed: ['ops', 'team'],
    read: ({ fleet }, { teamId }, id, search) => {
      const deployment = fleet.deployment(id, teamId);
      return deploymentView(deployment, fleet.reading({ as_of: parseAsOf(search) }).day);
    },
  },
  {
    method: 'GET',
    path: /^\/exposures$/,
    allowed: ['ops', 'team'],
    read: ({ fleet }, { teamId }, _, search) => {
      const { deployment_id, as_of, known, ...filter } = parseExposureQuery(search);
      const reading = fleet.reading({ as_of, known });
      const deployment = deployment_id === undefined ? undefined : fleet.deployment(deployment_id, teamId);
      return fleet.listExposures({ teamId, deployment, reading, ...filter });
    },
  },
  { method: 'POST', path: /^\/freezes$/, allowed: ['team', 'ops'], write: 'freeze' },
  { method: 'POST', path: /^\/acceptances$/, allowed: ['team', 'ops'], write: 'accept' },
  { method: 'POST', path: /^\/plans$/, allowed: ['ops'], write: 'plan' },
  {
    method: 'GET',
    path: /^\/summary$/,
    allowed: ['ops'],
    read: ({ fleet }, _, __, search) => fleet.summary(fleet.reading(parseMoment(search))),
  },
];

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** Idle connections stay open, so that a client's reused connection is never closed under it. */
const KEEP_ALIVE_MS = 10 * 60 * 1000;

export function createHttpServer(service: Service): Server {
  const inTurn = oneEachTurn();
  const server = createServer({ keepAliveTimeout: KEEP_ALIVE_MS }, (incoming, outgoing) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
    incoming.on('end', () => inTurn(() => {
      const { status, body, headers = JSON_HEADERS } = respond(service, incoming, chunks);
      if (body === null) {
        outgoing.writeHead(status).end();
        return;
      }
      outgoing
        .writeHead(status, { ...headers, 'Content-Length': Buffer.byteLength(body) })
        .end(body);
    }));
  });
  return server;
}

/**
 * Runs one task per turn of the event loop, in order of arrival. Node takes in one new connection per turn,
 * so a client that has just connected waits for one answer to somebody else, not for one to everybody.
 */
function oneEachTurn(): (task: () => void) => void {
  const waiting: (() => void)[] = [];
  const next = () => {
    waiting.shift()?.();
    if (waiting.length > 0) setImmediate(next);
  };
  return (task) => {
    if (waiting.push(task) === 1) setImmediate(next);
  };
}

function respond(service: Service, incoming: IncomingMessage, chunks: Buffer[]): Reply {
  const [path, search] = splitUrl(incoming.url ?? '/');
  const request: Request = {
    method: incoming.method ?? 'GET',
    path,
    query: new URLSearchParams(search),
    headers: incoming.headers,
    chunks,
  };
  try {
    return dispatch(service, request);
  } catch (error) {
    if (error instanceof ApiError) return refusal(error);
    console.error(error);
    return refusal(new ApiError(500, 'internal_error', 'the service failed to answer'));
  }
}

function dispatch(service: Service, request: Request): Reply {
  for (const route of ROUTES) {
    if (route.method !== request.method) continue;
    const match = route.path.exec(request.path);
    if (!match) continue;
    if ('open' in route) return route.open(service, request);
    const caller = authenticate(service, request.headers.authorization);
    if (!route.allowed.includes(caller.role)) {
      throw new ApiError(403, 'forbidden', 'this token may not make this call');
    }
    const id = decodeId(match[1] ?? '');
    if ('read' in route) return json(200, route.read(service, caller, id, request.query));
    return write(service, caller, request, route.write, id);
  }
  throw new ApiError(404, 'not_found', `no endpoint ${request.method} ${request.path}`);
}

/** The order of section 4: path ids, body, repeated key, day, state. Every refusal under a valid key is kept. */
function write(service: Service, caller: Caller, request: Request, name: WriteName, id: string): Answer {
  const key = readKey(request.headers['idempotency-key']);
  const bytes = takeBody(request);
  const attempt = key === null ? null : { caller: caller.key, key, signature: signatureOf(request.path, bytes) };
  try {
    service.find(name, id);
    if (!attempt) throw invalid('Idempotency-Key must be 1 to 200 characters');
    const body = service.parse(name, id, parseJson(bytes));
    return service.repeated(attempt) ?? service.write(attempt, name, id, body);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    const answer = refusal(error);
    return attempt ? service.refuse(attempt, answer) : answer;
  }
}

/** Can be called once. Nothing else keeps the bytes: the body of an import is as large as the whole history. */
function takeBody({ chunks }: Request): Buffer {
  return Buffer.concat(chunks.splice(0));
}

function authenticate(service: Service, header: string | undefined): Caller {
  const token = /^Bearer +(.+)$/i.exec(headerText(header ?? ''))?.[1];
  const caller = token === undefined ? null : service.callerOf(token);
  if (!caller) throw new ApiError(401, 'unauthenticated', 'a known bearer token is required');
  return caller;
}

function readKey(header: string | string[] | undefined): string | null {
  const key = headerText(String(header ?? ''));
  const { length } = [...key];
  return length >= 1 && length <= 200 ? key : null;
}

/** Node reads header bytes as Latin-1; tokens and keys are UTF-8 text. */
function headerText(value: string): string {
  return Buffer.from(value, 'latin1').toString('utf8');
}

/** An id in a path may be percent-encoded; one that does not decode names nothing. */
function decodeId(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function splitUrl(url: string): [path: string, search: string] {
  const at = url.indexOf('?');
  return at < 0 ? [url, ''] : [url.slice(0, at), url.slice(at + 1)];
}

function json(status: number, value: object): Answer {
  return { status, body: JSON.stringify(value) };
}

function refusal({ status, code, message }: ApiError): Answer {
  return json(status, { error: { code, message } });
}
