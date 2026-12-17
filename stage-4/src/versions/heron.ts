import { compareLists, NUMBER } from './ecosystem.ts';
import type { Scheme } from './ecosystem.ts';

interface Heron {
  epoch: number;
  /** Without the zeros at its end, which never count. */
  release: readonly number[];
  /** Position in `SUFFIXES`. */
  suffix: number;
  suffixNumber: number;
}

/** Oldest first; the empty one is a version without a suffix. */
const SUFFIXES = ['.dev', 'a', 'b', 'rc', '', '.post'];
const TEXT = new RegExp(`^(?:(${NUMBER})!)?(${NUMBER}(?:\\.${NUMBER}){0,4})(?:(a|b|rc|\\.post|\\.dev)(${NUMBER}))?$`);

/** `[epoch!]release[suffix]`. */
export const heron: Scheme<Heron> = {
  parse(text) {
    const match = TEXT.exec(text);
    if (!match) return null;
    const release = match[2].split('.').map(Number);
    while (release.at(-1) === 0) release.pop();
    return {
      epoch: Number(match[1] ?? 0),
      release,
      suffix: SUFFIXES.indexOf(match[3] ?? ''),
      suffixNumber: Number(match[4] ?? 0),
    };
  },
  compare: (a, b) =>
    a.epoch - b.epoch ||
    compareLists(a.release, b.release, 0, (x, y) => x - y) ||
    a.suffix - b.suffix ||
    a.suffixNumber - b.suffixNumber,
  canonical: ({ epoch, release, suffix, suffixNumber }) =>
    `${epoch}!${release.join('.') || '0'}${SUFFIXES[suffix]}${SUFFIXES[suffix] ? suffixNumber : ''}`,
};
