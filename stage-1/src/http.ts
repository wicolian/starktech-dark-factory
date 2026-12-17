import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { Caller, Role } from './auth.ts';
import { ApiError, invalid } from './errors.ts';
import { signatureOf } from './idempotency.ts';
import type { Answer } from './idempotency.ts';
import type { Service, WriteName } from './service.ts';
import { advisoryView, deploymentView } from './state.ts';
import { parseExposureQuery, parseJson } from './wire.ts';

interface Request {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingMessage['headers'];
  body: Buffer;
}

interface Reply {
  status: number;
  body: string | Buffer | null;
}

type Route = { method: 'GET' | 'POST'; path: RegExp } & (
  | { open: (service: Service, body: Buffer) => Reply }
  | { allowed: Role[]; read: (service: Service, caller: Caller, id: string, query: URLSearchParams) => object }
  | { allowed: Role[]; write: WriteName; find?: (service: Service, id: string) => unknown }
);

const findDeployment = (service: Service, id: string) => service.fleet.deployment(id);
const findAdvisory = (service: Service, id: string) => service.fleet.advisory(id);

const ROUTES: Route[] = [
  { method: 'GET', path: /^\/health$/, open: () => json(200, { status: 'ok' }) },
  {
    method: 'POST',
    path: /^\/_test\/reset$/,
    open: (service, body) => {
      service.reset(parseJson(body));
      return { status: 204, body: null };
    },
  },
  { method: 'GET', path: /^\/_test\/export$/, open: (service) => ({ status: 200, body: service.export() }) },
  {
    method: 'POST',
    path: /^\/_test\/import$/,
    open: (service, body) => {
      service.import(parseJson(body));
      return { status: 204, body: null };
    },
  },
  { method: 'POST', path: /^\/tokens$/, allowed: ['ops'], write: 'token' },
  { method: 'POST', path: /^\/releases$/, allowed: ['feed'], write: 'release' },
  { method: 'POST', path: /^\/advisories$/, allowed: ['feed'], write: 'publish' },
  {
    method: 'POST',
    path: /^\/advisories\/([^/]+)\/exploited$/,
    allowed: ['feed'],
    write: 'exploited',
    find: findAdvisory,
  },
  {
    method: 'GET',
    path: /^\/advisories\/([^/]+)$/,
    allowed: ['ops'],
    read: (service, _, id) => advisoryView(service.fleet.advisory(id)),
  },
  {
    method: 'POST',
    path: /^\/deployments\/([^/]+)\/scans$/,
    allowed: ['scanner'],
    write: 'scan',
    find: findDeployment,
  },
  {
    method: 'POST',
    path: /^\/deployments\/([^/]+)\/changes$/,
    allowed: ['ops'],
    write: 'change',
    find: findDeployment,
  },
  {
    method: 'GET',
    path: /^\/deployments\/([^/]+)$/,
    allowed: ['ops', 'team'],
    read: (service, { teamId }, id) => deploymentView(service.fleet.deployment(id, teamId)),
  },
  {
    method: 'GET',
    path: /^\/exposures$/,
    allowed: ['ops', 'team'],
    read: ({ fleet }, { teamId }, _, search) => {
      const { deployment_id, limit, after } = parseExposureQuery(search);
      const deployment = deployment_id === undefined ? undefined : fleet.deployment(deployment_id, teamId);
      return fleet.listExposures({ teamId, deployment, limit, after });
    },
  },
  { method: 'POST', path: /^\/plans$/, allowed: ['ops'], write: 'plan' },
  { method: 'GET', path: /^\/summary$/, allowed: ['ops'], read: ({ fleet }) => fleet.summary() },
];

/** Idle connections stay open, so that a client's reused connection is never closed under it. */
const KEEP_ALIVE_MS = 10 * 60 * 1000;

export function createHttpServer(service: Service): Server {
  const server = createServer({ keepAliveTimeout: KEEP_ALIVE_MS }, (incoming, outgoing) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
    incoming.on('end', () => {
      const { status, body } = respond(service, incoming, Buffer.concat(chunks));
      if (body === null) {
        outgoing.writeHead(status).end();
        return;
      }
      outgoing
        .writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) })
        .end(body);
    });
  });
  return server;
}

function respond(service: Service, incoming: IncomingMessage, body: Buffer): Reply {
  const [path, search] = splitUrl(incoming.url ?? '/');
  const request: Request = {
    method: incoming.method ?? 'GET',
    path,
    query: new URLSearchParams(search),
    headers: incoming.headers,
    body,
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
    if ('open' in route) return route.open(service, request.body);
    const caller = authenticate(service, request.headers.authorization);
    if (!route.allowed.includes(caller.role)) {
      throw new ApiError(403, 'forbidden', 'this token may not make this call');
    }
    const id = decodeId(match[1] ?? '');
    if ('read' in route) return json(200, route.read(service, caller, id, request.query));
    return write(service, caller, request, route.write, () => route.find?.(service, id), id);
  }
  throw new ApiError(404, 'not_found', `no endpoint ${request.method} ${request.path}`);
}

/** The order of section 4: path ids, body, repeated key, day, state. Every refusal under a valid key is kept. */
function write(
  service: Service,
  caller: Caller,
  request: Request,
  name: WriteName,
  checkPath: () => unknown,
  id: string,
): Answer {
  const key = readKey(request.headers['idempotency-key']);
  const attempt = key === null ? null : { caller: caller.key, key, signature: signatureOf(request.path, request.body) };
  try {
    checkPath();
    if (!attempt) throw invalid('Idempotency-Key must be 1 to 200 characters');
    const body = service.parse(name, parseJson(request.body));
    return service.repeated(attempt) ?? service.write(attempt, name, id, body);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    const answer = refusal(error);
    if (attempt) service.refuse(attempt, answer);
    return answer;
  }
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
