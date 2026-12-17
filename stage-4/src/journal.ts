/**
 * An append-only file of records, with an optional snapshot in front.
 *
 * Each generation is one file, `journal-<n>`: a header line, the snapshot when the
 * header says there is one, then the records. A new generation is written under a
 * temporary name and renamed into place, so a stop at any point leaves the old file
 * or the complete new one. The highest number is the current one.
 *
 * A frame is `<length in bytes> <crc32> <payload>\n`. Reading ends at the first frame
 * that is cut short or does not match its checksum.
 */
import { closeSync, fsyncSync, ftruncateSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync,
  writeSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';

const FILE = /^journal-([0-9]{1,15})$/;
const HEADER = 'exposure-journal 1 ';
const FRAME_HEAD_MAX = 32;
const NEWLINE = 10;
/** About how many characters of a snapshot are written at a time. */
const PIECE = 1 << 20;

export class Journal {
  #dir: string;
  #generation: number;
  #fd: number;
  #size: number;
  #broken = false;

  private constructor(dir: string, generation: number, fd: number, size: number) {
    this.#dir = dir;
    this.#generation = generation;
    this.#fd = fd;
    this.#size = size;
  }

  static open(dir: string): { journal: Journal; snapshot: string | null; records: string[] } {
    mkdirSync(dir, { recursive: true });
    const names = readdirSync(dir);
    const generation = Math.max(0, ...names.map((name) => Number(FILE.exec(name)?.[1] ?? 0)));
    for (const name of names) {
      if (name.startsWith('journal-') && name !== fileName(generation)) rmSync(join(dir, name));
    }
    if (generation === 0) {
      const { fd, size } = writeGeneration(dir, 1, null);
      return { journal: new Journal(dir, 1, fd, size), snapshot: null, records: [] };
    }

    const path = join(dir, fileName(generation));
    const { snapshot, records, end, length } = read(path);
    const fd = openSync(path, 'r+');
    if (end < length) {
      console.error(`journal: dropped ${length - end} bytes of an unfinished record`);
      ftruncateSync(fd, end);
    }
    return { journal: new Journal(dir, generation, fd, end), snapshot, records };
  }

  /** Returns once the kernel has the record. When it throws, the record is not in the file. */
  append(record: string): void {
    if (this.#broken) throw new Error('the journal cannot be written');
    const bytes = frame(record);
    try {
      writeAll(this.#fd, bytes, this.#size);
    } catch (error) {
      // A partial record would hide every later one, so cut it off again.
      this.#broken = true;
      ftruncateSync(this.#fd, this.#size);
      this.#broken = false;
      throw error;
    }
    this.#size += bytes.length;
  }

  /** Starts again from a snapshot of these lines, dropping every earlier record. When it throws, nothing changed. */
  replace(lines: string[]): void {
    const next = writeGeneration(this.#dir, this.#generation + 1, lines);
    const old = { fd: this.#fd, path: join(this.#dir, fileName(this.#generation)) };
    this.#fd = next.fd;
    this.#size = next.size;
    this.#generation += 1;
    this.#broken = false;
    closeSync(old.fd);
    rmSync(old.path, { force: true });
  }

  close(): void {
    closeSync(this.#fd);
    this.#broken = true;
  }
}

function fileName(generation: number): string {
  return `journal-${generation}`;
}

function writeAll(fd: number, bytes: Buffer, position: number): void {
  let done = 0;
  while (done < bytes.length) done += writeSync(fd, bytes, done, bytes.length - done, position + done);
}

function frame(payload: string): Buffer {
  const body = Buffer.from(payload);
  return Buffer.concat([Buffer.from(`${body.length} ${crc32(body)} `), body, Buffer.from('\n')]);
}

/** The frame of all lines joined, in pieces: a snapshot is so large that one more copy of it counts. */
function* snapshotFrame(lines: string[]): Generator<Buffer> {
  let length = 0;
  let checksum = 0;
  for (const piece of pieces(lines)) {
    length += piece.length;
    checksum = crc32(piece, checksum);
  }
  yield Buffer.from(`${length} ${checksum} `);
  yield* pieces(lines);
  yield Buffer.from('\n');
}

function* pieces(lines: string[]): Generator<Buffer> {
  let text = '';
  for (const [index, line] of lines.entries()) {
    text += index === 0 ? line : `\n${line}`;
    if (text.length < PIECE) continue;
    yield Buffer.from(text);
    text = '';
  }
  yield Buffer.from(text);
}

function writeGeneration(dir: string, generation: number, snapshot: string[] | null): { fd: number; size: number } {
  const path = join(dir, fileName(generation));
  const temporary = `${path}.tmp`;
  const header = Buffer.from(`${HEADER}${snapshot === null ? 0 : 1}\n`);
  rmSync(temporary, { force: true });
  const fd = openSync(temporary, 'w');
  let size = header.length;
  try {
    writeAll(fd, header, 0);
    for (const part of snapshot === null ? [] : snapshotFrame(snapshot)) {
      writeAll(fd, part, size);
      size += part.length;
    }
    fsyncSync(fd);
    renameSync(temporary, path);
  } catch (error) {
    closeSync(fd);
    rmSync(temporary, { force: true });
    throw error;
  }
  return { fd, size };
}

function read(path: string): { snapshot: string | null; records: string[]; end: number; length: number } {
  const bytes = readFileSync(path);
  const header = bytes.subarray(0, HEADER.length + 2).toString('latin1');
  if (header !== `${HEADER}0\n` && header !== `${HEADER}1\n`) throw new Error(`${path} is not a journal`);
  let end = header.length;
  let snapshot: string | null = null;
  if (header === `${HEADER}1\n`) {
    const first = readFrame(bytes, end);
    if (!first) throw new Error(`${path} has an unreadable snapshot`);
    snapshot = first.payload;
    end = first.end;
  }
  const records: string[] = [];
  for (let next = readFrame(bytes, end); next; next = readFrame(bytes, end)) {
    records.push(next.payload);
    end = next.end;
  }
  return { snapshot, records, end, length: bytes.length };
}

function readFrame(bytes: Buffer, start: number): { payload: string; end: number } | null {
  const head = /^([0-9]+) ([0-9]+) /.exec(bytes.subarray(start, start + FRAME_HEAD_MAX).toString('latin1'));
  if (!head) return null;
  const from = start + head[0].length;
  const to = from + Number(head[1]);
  if (to >= bytes.length || bytes[to] !== NEWLINE) return null;
  const body = bytes.subarray(from, to);
  return crc32(body) === Number(head[2]) ? { payload: body.toString(), end: to + 1 } : null;
}
