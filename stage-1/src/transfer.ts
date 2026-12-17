import { createHash } from 'node:crypto';
import { ApiError } from './errors.ts';

const FORMAT = 'exposure-state-1';
const CHUNK_BYTES = 1 << 20;

/**
 * The history of the service since its last reset, one line per record, kept ready to send:
 * `{"format":..., "records":[<line>, ...], "digest":<sha256 of the lines>}`.
 * Lines travel as JSON strings, so a client may re-encode the document without breaking the digest.
 */
export class Ledger {
  #hash = newDigest();
  #full: Buffer[] = [];
  #open: string[] = [];
  #openSize = 0;
  #empty = true;

  append(line: string): void {
    this.#hash.update(line).update('\n');
    const encoded = (this.#empty ? '' : ',') + JSON.stringify(line);
    this.#empty = false;
    this.#open.push(encoded);
    this.#openSize += encoded.length;
    if (this.#openSize >= CHUNK_BYTES) {
      this.#full.push(Buffer.from(this.#open.join('')));
      this.#open = [];
      this.#openSize = 0;
    }
  }

  document(): Buffer {
    const digest = this.#hash.copy().digest('hex');
    return Buffer.concat([
      Buffer.from(`{"format":"${FORMAT}","records":[`),
      ...this.#full,
      Buffer.from(`${this.#open.join('')}],"digest":"${digest}"}`),
    ]);
  }
}

/** The lines of an exported document; 422 for a document that is not a whole export. */
export function readDocument(value: unknown): string[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw foreign();
  const { format, records, digest, ...rest } = value as Record<string, unknown>;
  if (format !== FORMAT || !Array.isArray(records) || Object.keys(rest).length > 0) throw foreign();
  const hash = newDigest();
  for (const line of records) {
    if (typeof line !== 'string') throw foreign();
    hash.update(line).update('\n');
  }
  if (hash.digest('hex') !== digest) throw foreign();
  return records as string[];
}

export function foreign(): ApiError {
  return new ApiError(422, 'validation_failed', 'not a document exported by this service');
}

function newDigest() {
  return createHash('sha256').update(`${FORMAT}\n`);
}
