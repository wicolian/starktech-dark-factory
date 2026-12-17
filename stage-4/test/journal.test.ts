import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { Journal } from '../src/journal.ts';

function folder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'journal-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function reopen(dir: string): { snapshot: string | null; records: string[] } {
  const { journal, snapshot, records } = Journal.open(dir);
  journal.close();
  return { snapshot, records };
}

test('starts empty and creates its folder', (t) => {
  assert.deepEqual(reopen(join(folder(t), 'a', 'b')), { snapshot: null, records: [] });
});

test('returns records in order, whatever they contain', (t) => {
  const dir = folder(t);
  const records = ['{"a":1}', '', 'line\nbreak', '5 123 fake', 'é漢😀', 'x'.repeat(300_000)];
  const { journal } = Journal.open(dir);
  for (const r of records.slice(0, 3)) journal.append(r);
  const second = Journal.open(dir);
  for (const r of records.slice(3)) second.journal.append(r);
  assert.deepEqual(reopen(dir), { snapshot: null, records });
});

test('replace drops earlier records and keeps later ones', (t) => {
  const dir = folder(t);
  const { journal } = Journal.open(dir);
  journal.append('old');
  journal.replace(['one']);
  journal.append('a');
  journal.replace([]);
  journal.append('b');
  assert.deepEqual(reopen(dir), { snapshot: '', records: ['b'] });
  assert.deepEqual(readdirSync(dir), ['journal-3']);
});

test('a file cut at any byte gives a prefix of the records and takes new ones', (t) => {
  t.mock.method(console, 'error', () => {});
  const dir = folder(t);
  const { journal } = Journal.open(dir);
  journal.replace(['snap']);
  const start = readFileSync(join(dir, 'journal-2')).length;
  const records = ['first', 'sécond', 'third'];
  for (const r of records) journal.append(r);
  journal.close();
  const whole = readFileSync(join(dir, 'journal-2'));
  for (let cut = start; cut <= whole.length; cut += 1) {
    writeFileSync(join(dir, 'journal-2'), whole.subarray(0, cut));
    const opened = Journal.open(dir);
    assert.equal(opened.snapshot, 'snap');
    assert.deepEqual(opened.records, records.slice(0, opened.records.length));
    opened.journal.append('after');
    opened.journal.close();
    assert.deepEqual(reopen(dir).records, [...opened.records, 'after']);
  }
});

test('a damaged last record is dropped', (t) => {
  t.mock.method(console, 'error', () => {});
  const dir = folder(t);
  const { journal } = Journal.open(dir);
  journal.append('good');
  journal.append('bad!');
  journal.close();
  const path = join(dir, 'journal-1');
  writeFileSync(path, readFileSync(path, 'latin1').replace('bad!', 'bad?'), 'latin1');
  assert.deepEqual(reopen(dir).records, ['good']);
});

test('a snapshot larger than one piece comes back whole, also with text of several bytes a letter', (t) => {
  const dir = folder(t);
  const { journal } = Journal.open(dir);
  const lines = ['first', 'é'.repeat(700_000), '', '漢'.repeat(1_100_000), 'x'.repeat(400_000), 'last'];
  journal.replace(lines);
  journal.append('later');
  assert.deepEqual(reopen(dir), { snapshot: lines.join('\n'), records: ['later'] });
});

test('a stop inside replace leaves the old or the new generation', (t) => {
  const dir = folder(t);
  const { journal } = Journal.open(dir);
  journal.append('old');
  copyFileSync(join(dir, 'journal-1'), join(dir, 'saved'));
  // Stopped before the rename: a partial temporary file next to the old generation.
  writeFileSync(join(dir, 'journal-2.tmp'), 'exposure-journal 1 1\n400 1 ab');
  assert.deepEqual(reopen(dir), { snapshot: null, records: ['old'] });
  // Stopped after the rename: the old generation was not deleted yet.
  journal.replace(['new']);
  copyFileSync(join(dir, 'saved'), join(dir, 'journal-1'));
  assert.deepEqual(reopen(dir), { snapshot: 'new', records: [] });
  assert.deepEqual(readdirSync(dir).sort(), ['journal-2', 'saved']);
});

test('a write the disk refuses is not kept, and later ones are', (t) => {
  const dir = folder(t);
  const writer = `
    import { Journal } from ${JSON.stringify(join(import.meta.dirname, '../src/journal.ts'))};
    const { journal } = Journal.open(${JSON.stringify(dir)});
    const tried = [['a', 100], ['b', 1e6], ['c', 100]].map(([text, n]) => {
      try { journal.append(text.repeat(n)); return 'ok'; } catch (e) { return e.code; }
    });
    try { journal.replace(['s'.repeat(1e6)]); } catch (e) { tried.push(e.code); }
    journal.append('d');
    console.log(tried.join());`;
  // A file size limit makes the big write stop half way, as a full disk does.
  const child = spawnSync('sh', ['-c', 'ulimit -f 16; trap "" XFSZ; exec "$0" --input-type=module -e "$1"', process.execPath, writer],
    { encoding: 'utf8' });
  assert.equal(child.stdout.trim(), 'ok,EFBIG,ok,EFBIG', child.stderr);
  assert.deepEqual(reopen(dir), { snapshot: null, records: ['a'.repeat(100), 'c'.repeat(100), 'd'] });
});

test('a file that is not a journal is refused, not overwritten', (t) => {
  const dir = folder(t);
  appendFileSync(join(dir, 'journal-1'), 'something else\n');
  assert.throws(() => Journal.open(dir), /not a journal/);
});

test('everything acknowledged before a hard kill is there afterwards', async (t) => {
  const dir = folder(t);
  const writer = `
    import { Journal } from ${JSON.stringify(join(import.meta.dirname, '../src/journal.ts'))};
    import { writeSync } from 'node:fs';
    const { journal } = Journal.open(${JSON.stringify(dir)});
    for (let i = 0; ; i += 1) {
      if (i % 50 === 49) journal.replace([String(i)]); else journal.append(String(i));
      writeSync(1, i + '\\n');
    }`;
  for (let round = 0; round < 5; round += 1) {
    rmSync(dir, { recursive: true, force: true });
    const child = spawn(process.execPath, ['--input-type=module', '-e', writer], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
      if (out.length > 1500 + round * 333) child.kill('SIGKILL');
    });
    await once(child, 'close');
    const acknowledged = Number(out.slice(0, out.lastIndexOf('\n')).split('\n').at(-1));
    const { snapshot, records } = reopen(dir);
    const base = snapshot === null ? -1 : Number(snapshot);
    const last = base + records.length;
    assert.deepEqual(records.map(Number), records.map((_, i) => base + 1 + i));
    assert.ok(last === acknowledged || last === acknowledged + 1, `acknowledged ${acknowledged}, found ${last}`);
  }
});
