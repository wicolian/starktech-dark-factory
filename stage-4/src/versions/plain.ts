import { NUMBER } from './ecosystem.ts';
import type { Scheme } from './ecosystem.ts';

type Plain = readonly [major: number, minor: number, patch: number];

const TEXT = new RegExp(`^(${NUMBER})\\.(${NUMBER})\\.(${NUMBER})$`);

/** `MAJOR.MINOR.PATCH`. */
export const plain: Scheme<Plain> = {
  parse(text) {
    const match = TEXT.exec(text);
    return match && [Number(match[1]), Number(match[2]), Number(match[3])];
  },
  compare: (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2],
  canonical: (version) => version.join('.'),
};
