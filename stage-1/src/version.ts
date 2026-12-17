/** Versions are MAJOR.MINOR.PATCH, at most 9 digits each, no leading zeros. */
export type Version = readonly [number, number, number];

/** `introduced` is inside the range, `fixed` is not; null leaves that end open. */
export type Range = { introduced: string | null; fixed: string | null };

const PART = '(0|[1-9][0-9]{0,8})';
const VERSION = new RegExp(`^${PART}\\.${PART}\\.${PART}$`);

const CACHE_LIMIT = 20_000;
const cache = new Map<string, Version>();

export function parseVersion(text: string): Version | null {
  const match = VERSION.exec(text);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function parsed(text: string): Version {
  const known = cache.get(text);
  if (known) return known;
  const version = parseVersion(text);
  if (!version) throw new Error(`not a version: ${text}`);
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(text, version);
  return version;
}

/** Negative when `a` is older than `b`, 0 when equal, positive when newer. */
export function compareVersions(a: string, b: string): number {
  if (a === b) return 0;
  const x = parsed(a);
  const y = parsed(b);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

export function inRanges(v: string, ranges: readonly Range[]): boolean {
  return ranges.some(
    ({ introduced, fixed }) =>
      (introduced === null || compareVersions(v, introduced) >= 0) &&
      (fixed === null || compareVersions(v, fixed) < 0),
  );
}
