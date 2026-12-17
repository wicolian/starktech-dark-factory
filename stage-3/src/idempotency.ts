import { createHash } from 'node:crypto';

/** An answer as it was sent. */
export interface Answer {
  status: number;
  body: string;
}

interface Stored extends Answer {
  signature: string;
}

/** The first answer to each caller's key (requirements section 12). */
export class Answers {
  #byCaller = new Map<string, Map<string, Stored>>();

  find(caller: string, key: string): Readonly<Stored> | undefined {
    return this.#byCaller.get(caller)?.get(key);
  }

  store(caller: string, key: string, signature: string, answer: Answer): void {
    let keys = this.#byCaller.get(caller);
    if (!keys) this.#byCaller.set(caller, (keys = new Map()));
    keys.set(key, { signature, status: answer.status, body: answer.body });
  }
}

/** Equal for two requests exactly when path and JSON value are equal; text that is not JSON compares as bytes. */
export function signatureOf(path: string, body: Buffer): string {
  const hash = createHash('sha256').update(path).update('\n');
  try {
    hash.update('json\n').update(canonical(JSON.parse(body.toString('utf8'))));
  } catch {
    hash.update('bytes\n').update(body);
  }
  return hash.digest('base64');
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const fields = value as Record<string, unknown>;
  return `{${Object.keys(fields)
    .sort()
    .map((name) => `${JSON.stringify(name)}:${canonical(fields[name])}`)
    .join(',')}}`;
}
