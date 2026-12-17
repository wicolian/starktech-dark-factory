import { compareLists, NUMBER } from './ecosystem.ts';
import type { Scheme } from './ecosystem.ts';

/** Characters that are not digits, then the number after them; nothing and 0 where a run is empty. */
type Run = readonly [text: string, number: number];

interface Crane {
  epoch: number;
  upstream: readonly Run[];
  revision: readonly Run[];
}

const TEXT = new RegExp(`^(?:(${NUMBER}):)?([0-9][0-9A-Za-z.+~]*)(?:-([0-9A-Za-z.+~]+))?$`);
const LONG_NUMBER = /[0-9]{10}/;
const RUNS = /([^0-9]*)([0-9]*)/g;
const NOTHING: Run = ['', 0];

/** `[epoch:]upstream[-revision]`. */
export const crane: Scheme<Crane> = {
  parse(text) {
    const match = TEXT.exec(text);
    if (!match || LONG_NUMBER.test(match[2]) || LONG_NUMBER.test(match[3] ?? '')) return null;
    return { epoch: Number(match[1] ?? 0), upstream: runsOf(match[2]), revision: runsOf(match[3] ?? '0') };
  },
  compare: (a, b) =>
    a.epoch - b.epoch ||
    compareLists(a.upstream, b.upstream, NOTHING, compareRuns) ||
    compareLists(a.revision, b.revision, NOTHING, compareRuns),
  canonical: ({ epoch, upstream, revision }) => `${epoch}:${textOf(upstream)}-${textOf(revision)}`,
};

/** Without a `NOTHING` at the end, so that equal parts give equal lists. */
function runsOf(part: string): Run[] {
  const runs = Array.from(part.matchAll(RUNS), ([, text, digits]): Run => [text, Number(digits)]);
  while (runs.length > 0 && runs.at(-1)![0] === '' && runs.at(-1)![1] === 0) runs.pop();
  return runs;
}

function textOf(runs: readonly Run[]): string {
  return runs.map(([text, number]) => text + number).join('');
}

function compareRuns(a: Run, b: Run): number {
  return compareNonDigits(a[0], b[0]) || a[1] - b[1];
}

function compareNonDigits(a: string, b: string): number {
  if (a === b) return 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const order = rank(a, i) - rank(b, i);
    if (order !== 0) return order;
  }
  return 0;
}

/** `~`, then the end of the run, then letters, then `.`, then `+`. */
function rank(run: string, index: number): number {
  if (index >= run.length) return 0;
  const character = run[index];
  if (character === '~') return -1;
  if (character === '.') return 1000;
  if (character === '+') return 1001;
  return character.charCodeAt(0);
}
