/** Versions of every ecosystem. Texts that differ can be the same version: compare them here, never as text. */
import { crane } from './crane.ts';
import type { Scheme } from './ecosystem.ts';
import { heron } from './heron.ts';
import { plain } from './plain.ts';
import { wren } from './wren.ts';

export const ECOSYSTEMS = ['plain', 'wren', 'heron', 'crane'] as const;
export type Ecosystem = (typeof ECOSYSTEMS)[number];

/** `introduced` is inside the range, `fixed` is not; null leaves that end open. */
export type Range = { introduced: string | null; fixed: string | null };

const MAX_LENGTH = 64;
const CACHE_LIMIT = 20_000;

const readers = { plain: reader(plain), wren: reader(wren), heron: reader(heron), crane: reader(crane) };

export function isVersion(eco: Ecosystem, text: string): boolean {
  return readers[eco].accepts(text);
}

/** Negative when `a` is older than `b`, 0 when they are the same version, positive when newer. */
export function compareVersions(eco: Ecosystem, a: string, b: string): number {
  return a === b ? 0 : readers[eco].compare(a, b);
}

/** Equal for two texts exactly when they are the same version. A key for maps, not for people to read. */
export function canonical(eco: Ecosystem, text: string): string {
  return readers[eco].canonical(text);
}

export function inRanges(eco: Ecosystem, v: string, ranges: readonly Range[]): boolean {
  return ranges.some(
    ({ introduced, fixed }) =>
      (introduced === null || compareVersions(eco, v, introduced) >= 0) &&
      (fixed === null || compareVersions(eco, v, fixed) < 0),
  );
}

/** A scheme on texts, remembering what it parsed. */
function reader<Parsed>(scheme: Scheme<Parsed>) {
  const known = new Map<string, Parsed>();
  const parsed = (text: string): Parsed => {
    const found = known.get(text);
    if (found !== undefined) return found;
    const version = scheme.parse(text);
    if (version === null) throw new Error(`not a version: ${text}`);
    if (known.size >= CACHE_LIMIT) known.clear();
    known.set(text, version);
    return version;
  };
  return {
    accepts: (text: string) => text.length <= MAX_LENGTH && scheme.parse(text) !== null,
    compare: (a: string, b: string) => scheme.compare(parsed(a), parsed(b)),
    canonical: (text: string) => scheme.canonical(parsed(text)),
  };
}
