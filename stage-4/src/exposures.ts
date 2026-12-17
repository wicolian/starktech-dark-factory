import type { Timeline } from './history.ts';
import { compareText, firstIndex } from './order.ts';
import type { Advisory, Installed, Package } from './packages.ts';
import { fixDays } from './risk.ts';

export interface Exposure {
  advisory: Advisory;
  openedDay: number;
  fixBy: number;
}

export interface Deployment {
  id: string;
  teamId: string;
  freezes: { from: number; until: number }[];
  standing: Timeline<Standing>;
}

/** What can be read of a deployment as of a day. Never changed in place. */
export interface Standing {
  criticality: number;
  windows: number[];
  /** In package order. */
  runs: Map<Package, Installed>;
  lastScanDay: number | null;
  /** The open exposures, in advisory order. */
  exposures: Exposure[];
}

/** The standing once a scan on `day` has found `runs`, which are in package order. */
export function afterScan(before: Standing, runs: Standing['runs'], day: number): Standing {
  return {
    ...before,
    runs: sameSoftware(before.runs, runs) ? before.runs : runs,
    lastScanDay: day,
    exposures: exposuresAfter(before, runs, day),
  };
}

/** The standing once an advisory is published on `day`, or undefined when it does not touch the deployment. */
export function afterAdvisory(standing: Standing, advisory: Advisory, day: number): Standing | undefined {
  const installed = standing.runs.get(advisory.package);
  if (!installed || !advisory.covers[installed.release.position]) return undefined;
  const exposures = standing.exposures;
  const at = firstIndex(exposures.length, (i) => exposures[i].advisory.id > advisory.id);
  return { ...standing, exposures: exposures.toSpliced(at, 0, openExposure(advisory, day)) };
}

/** What is open once a scan on `day` has found `runs`. */
function exposuresAfter(before: Standing, runs: Standing['runs'], day: number): Exposure[] {
  const kept = (pkg: Package) => before.runs.get(pkg)?.release === runs.get(pkg)?.release;
  const moved = Array.from(runs).filter(([pkg]) => !kept(pkg));
  if (moved.length === 0 && before.runs.size === runs.size) return before.exposures;
  const open = new Map(before.exposures.map((exposure) => [exposure.advisory, exposure]));
  // A package that kept its version kept its exposures: publish opens new ones as they come.
  const exposures = before.exposures.filter(({ advisory }) => kept(advisory.package));
  for (const [pkg, { release }] of moved) {
    for (const advisory of pkg.advisories) {
      if (advisory.covers[release.position]) exposures.push(open.get(advisory) ?? openExposure(advisory, day));
    }
  }
  return exposures.sort((a, b) => compareText(a.advisory.id, b.advisory.id));
}

function openExposure(advisory: Advisory, day: number): Exposure {
  return { advisory, openedDay: day, fixBy: day + fixDays(advisory.severity) };
}

/** The same packages at the same versions, written the same way. Both are in package order. */
function sameSoftware(a: Standing['runs'], b: Standing['runs']): boolean {
  if (a.size !== b.size) return false;
  return Array.from(a).every(([pkg, installed]) => b.get(pkg) === installed);
}
