import type { Range } from '../version.ts';

/**
 * Everything a plan may depend on, as of the moment it is asked for.
 * Packages, deployments, advisories and releases are referred to by their index.
 */
export interface PlannerInput {
  day: number;
  slots: number;
  /** Releases are in version order, oldest first. */
  packages: { name: string; releases: { version: string; day: number }[] }[];
  /** In id order. `runs[].release` indexes the package's releases. */
  deployments: {
    id: string;
    criticality: number;
    windows: number[];
    runs: { pkg: number; release: number }[];
  }[];
  /** `pkg` is -1 for a package without a release. `covers[i]`: release i is inside a range. */
  advisories: {
    id: string;
    pkg: number;
    ranges: Range[];
    covers: boolean[];
    severity: number;
    likelihood: number;
    publishedDay: number;
    exploitedDay: number | null;
  }[];
  /** The open exposures. */
  exposures: { deployment: number; advisory: number; openedDay: number; fixBy: number }[];
  /** Earlier plans, oldest first. */
  history: { day: number; slots: number }[];
}

export interface PlannedUpgrade {
  deployment: number;
  pkg: number;
  release: number;
}
