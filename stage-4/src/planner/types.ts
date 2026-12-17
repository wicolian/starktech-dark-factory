import type { Ecosystem, Range } from '../versions/index.ts';

/**
 * A release works with the releases `from <= i < until` of package `pkg`: those inside a range are
 * neighbours in version order. `pkg` is -1 for a package without a release, which nothing can run.
 */
export interface Requirement {
  pkg: number;
  from: number;
  until: number;
  /** The range has an upper end, so releases still to come fall outside. */
  capped: boolean;
}

/**
 * Everything a plan may depend on, as of the moment it is asked for.
 * Packages, deployments, advisories and releases are referred to by their index.
 */
export interface PlannerInput {
  day: number;
  slots: number;
  /**
   * In order of ecosystem, then name. Releases are in version order, oldest first, each version
   * once. `sharesSlot`: upgrades of the package to one release take one slot together.
   */
  packages: {
    ecosystem: Ecosystem;
    name: string;
    sharesSlot: boolean;
    releases: { version: string; day: number; yanked: boolean; requires: Requirement[] }[];
  }[];
  /**
   * In id order. `team` is the same number for all deployments of a team. `runs` is what the scan with the
   * highest day found, `lastScanDay` that day; `runs[].release` indexes the package's releases.
   */
  deployments: {
    id: string;
    team: number;
    lastScanDay: number | null;
    criticality: number;
    windows: number[];
    runs: { pkg: number; release: number }[];
    /** Those that are current or still to come, both days included. */
    freezes: { from: number; until: number }[];
  }[];
  /**
   * With their present ranges and severity; withdrawn ones are left out. `pkg` is -1 for a package
   * without a release. `covers[i]`: release i is inside a range.
   */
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
  /** The open exposures. `acceptedUntil`: the last day its risk is accepted, null when it is not on the plan's day. */
  exposures: { deployment: number; advisory: number; openedDay: number; fixBy: number; acceptedUntil: number | null }[];
  /** Earlier plans, oldest first. */
  history: {
    day: number;
    slots: number;
    /**
     * What the plan asked for. `shownDay`: the day of the first scan, dated on or after the plan, that
     * found the release or a newer one. `seenDay`: the highest accepted day when that scan had
     * arrived. Both are null while no scan shows it; the upgrade has failed or nothing reported it yet.
     */
    upgrades: { deployment: number; pkg: number; release: number; shownDay: number | null; seenDay: number | null }[];
  }[];
}

export interface PlannedUpgrade {
  deployment: number;
  pkg: number;
  release: number;
}
