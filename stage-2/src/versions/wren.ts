import { compareText, NUMBER } from './ecosystem.ts';
import type { Scheme } from './ecosystem.ts';
import { plain } from './plain.ts';

interface Wren {
  core: readonly [number, number, number];
  /** Numeric identifiers as numbers; empty without a pre-release. */
  pre: readonly (number | string)[];
}

const IDENTIFIERS = '[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*';
const TEXT = new RegExp(`^([0-9.]+)(?:-(${IDENTIFIERS}))?(?:\\+${IDENTIFIERS})?$`);
const DIGITS = /^[0-9]+$/;
const IS_NUMBER = new RegExp(`^${NUMBER}$`);

/** `MAJOR.MINOR.PATCH[-pre.release][+build]`. Build metadata never counts. */
export const wren: Scheme<Wren> = {
  parse(text) {
    const match = TEXT.exec(text);
    const core = match && plain.parse(match[1]);
    if (!core) return null;
    const identifiers = match[2]?.split('.') ?? [];
    if (identifiers.some((id) => DIGITS.test(id) && !IS_NUMBER.test(id))) return null;
    return { core, pre: identifiers.map((id) => (DIGITS.test(id) ? Number(id) : id)) };
  },
  compare: (a, b) => plain.compare(a.core, b.core) || comparePre(a.pre, b.pre),
  canonical: ({ core, pre }) => core.join('.') + (pre.length > 0 ? `-${pre.join('.')}` : ''),
};

function comparePre(a: Wren['pre'], b: Wren['pre']): number {
  if (a.length === 0 || b.length === 0) return b.length - a.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const order = compareIdentifiers(a[i], b[i]);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

/** A numeric identifier is newer than an alphanumeric one. */
function compareIdentifiers(a: number | string, b: number | string): number {
  if (typeof a === 'number') return typeof b === 'number' ? a - b : 1;
  return typeof b === 'number' ? -1 : compareText(a, b);
}
