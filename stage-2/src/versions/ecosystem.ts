/** How one ecosystem writes and orders its versions. */
export interface Scheme<Parsed> {
  /** Null when the text is not a version of this ecosystem. */
  parse(text: string): Parsed | null;
  /** Negative when `a` is older than `b`, 0 when they are the same version, positive when newer. */
  compare(a: Parsed, b: Parsed): number;
  /** The same text for two versions exactly when they are the same version. */
  canonical(version: Parsed): string;
}

/** A number of at most 9 digits with no leading zero, as a piece of a regular expression. */
export const NUMBER = '(?:0|[1-9][0-9]{0,8})';

export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The first difference between two lists, taking `missing` for what the shorter one lacks. */
export function compareLists<T>(a: readonly T[], b: readonly T[], missing: T, compare: (x: T, y: T) => number): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const order = compare(a[i] ?? missing, b[i] ?? missing);
    if (order !== 0) return order;
  }
  return 0;
}
