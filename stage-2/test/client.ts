import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.ts';
import { Journal } from '../src/journal.ts';
import { Service } from '../src/service.ts';

export interface Got {
  status: number;
  body: any;
}

export const SETUP = {
  teams: [
    { team_id: 't1', token: 'team-1' },
    { team_id: 't2', token: 'team-2' },
  ],
  deployments: [
    { deployment_id: 'd2', team_id: 't2', criticality: 1, windows: [1] },
    { deployment_id: 'd1', team_id: 't1', criticality: 3, windows: [3, 0] },
  ],
  feed_token: 'feed',
  scanner_token: 'scanner',
  ops_token: 'ops',
};

export function newFolder(): string {
  return mkdtempSync(join(tmpdir(), 'exposure-'));
}

/** Speaks to one running service; every POST gets a key of its own unless it is given one. */
export class Client {
  #base: string;
  #keys = 0;

  constructor(base: string) {
    this.#base = base;
  }

  async call(method: string, path: string, token?: string, body?: unknown, key?: string | null): Promise<Got> {
    const headers: Record<string, string> = {};
    if (token !== undefined) headers.Authorization = `Bearer ${token}`;
    const sentKey = key === undefined ? `auto-${process.pid}-${++this.#keys}` : key;
    if (method === 'POST' && sentKey !== null) headers['Idempotency-Key'] = sentKey;
    const text = typeof body === 'string' || body === undefined ? body : JSON.stringify(body);
    const answer = await fetch(this.#base + path, { method, headers, body: text });
    const got = await answer.text();
    return { status: answer.status, body: got === '' ? null : JSON.parse(got) };
  }

  get(path: string, token = 'ops'): Promise<Got> {
    return this.call('GET', path, token);
  }

  post(path: string, token: string, body: unknown, key?: string | null): Promise<Got> {
    return this.call('POST', path, token, body, key);
  }
}

/** A service in this process on a free port. Starting again on the same folder is a restart without a shutdown. */
export async function start(folder = newFolder(), setup: unknown = SETUP) {
  const server = createHttpServer(new Service(Journal.open(folder)));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const client = new Client(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  if (setup) await client.post('/_test/reset', '', setup);
  const stop = () => {
    server.closeAllConnections();
    server.close();
  };
  return { client, folder, stop };
}
