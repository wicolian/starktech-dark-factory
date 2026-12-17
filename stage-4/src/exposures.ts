import { isUpTo } from './history.ts';
import type { Moment, Timeline } from './history.ts';
import { compareText, firstIndex } from './order.ts';
import { coversAt } from './packages.ts';
import type { Advisory, Installed, Package, Release } from './packages.ts';

export interface Exposure {
  advisory: Advisory;
  openedDay: number;
}

export interface Deployment {
  id: string;
  teamId: string;
  freezes: { from: number; until: number }[];
  standing: Timeline<Standing>;
  /** In order of their moments. */
  scans: Scan[];
  /** What plans asked for, oldest plan first. */
  asked: Asked[];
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

export interface Scan {
  moment: Moment;
  runs: Standing['runs'];
}

/** An advisory was published, amended or withdrawn. */
export interface News {
  moment: Moment;
  advisory: Advisory;
}

/** An upgrade of a plan, and the first scan that showed it; see `PlannerInput.history`. */
export interface Asked {
  planDay: number;
  deployment: Deployment;
  package: Package;
  release: Release;
  shownDay: number | null;
  seenDay: number | null;
}

/** The standing once a scan has found `runs`, which are in package order. */
export function afterScan(before: Standing, { moment, runs }: Scan): Standing {
  return {
    ...before,
    runs: sameSoftware(before.runs, runs) ? before.runs : runs,
    lastScanDay: moment.day,
    exposures: exposuresAfter(before, runs, moment),
  };
}

/** The standing once there is news of an advisory; the same object when that does not touch the deployment. */
export function afterNews(before: Standing, { moment, advisory }: News): Standing {
  const installed = before.runs.get(advisory.package);
  const covered = installed !== undefined && coversAt(advisory, installed.release, moment);
  const { exposures } = before;
  const at = firstIndex(exposures.length, (i) => exposures[i].advisory.id >= advisory.id);
  const open = exposures[at]?.advisory === advisory;
  if (covered === open) return before;
  const added = covered ? [{ advisory, openedDay: moment.day }] : [];
  return { ...before, exposures: exposures.toSpliced(at, open ? 1 : 0, ...added) };
}

/**
 * Puts a scan of an earlier day than the present one, `today`, in its place, and works out again what
 * the deployment was from there on. `news` holds that of all advisories after the day of the scan.
 */
export function addLateScan({ standing, scans }: Deployment, scan: Scan, news: News[], today: number): void {
  const { day } = scan.moment;
  const place = firstIndex(scans.length, (i) => !isUpTo(scans[i].moment, scan.moment));
  const events: (Scan | News)[] = [...scans.slice(place), ...news];
  events.sort((a, b) => (isUpTo(a.moment, b.moment) ? -1 : 1));
  scans.splice(place, 0, scan);

  let now = afterScan(standing.at(day), scan);
  const later: [number, Standing][] = [[day, now]];
  let next = 0;
  for (let at = day + 1; at <= today; at++) {
    const { criticality, windows } = standing.at(at);
    let then = criticality === now.criticality && windows === now.windows ? now : { ...now, criticality, windows };
    for (; next < events.length && events[next].moment.day === at; next++) {
      const event = events[next];
      then = 'runs' in event ? afterScan(then, event) : afterNews(then, event);
    }
    if (then !== now) later.push([at, then]);
    now = then;
  }
  standing.revise(day, today, later);
}

/** Notes which upgrades a scan shows. It had arrived by the end of `seenDay`. */
export function noteShown(asked: Asked[], { moment: { day }, runs }: Scan, seenDay: number): void {
  for (const upgrade of asked) {
    if (upgrade.planDay > day) break;
    if (upgrade.shownDay !== null && upgrade.shownDay <= day) continue;
    const installed = runs.get(upgrade.package);
    if (!installed || installed.release.position < upgrade.release.position) continue;
    upgrade.shownDay = day;
    upgrade.seenDay = seenDay;
  }
}

/** What is open once a scan has found `runs`. */
function exposuresAfter(before: Standing, runs: Standing['runs'], moment: Moment): Exposure[] {
  const kept = (pkg: Package) => before.runs.get(pkg)?.release === runs.get(pkg)?.release;
  const moved = Array.from(runs).filter(([pkg]) => !kept(pkg));
  if (moved.length === 0 && before.runs.size === runs.size) return before.exposures;
  const open = new Map(before.exposures.map((exposure) => [exposure.advisory, exposure]));
  // A package that kept its version kept its exposures: news of advisories changes them as it comes.
  const exposures = before.exposures.filter(({ advisory }) => kept(advisory.package));
  for (const [pkg, { release }] of moved) {
    for (const advisory of pkg.advisories) {
      if (coversAt(advisory, release, moment)) {
        exposures.push(open.get(advisory) ?? { advisory, openedDay: moment.day });
      }
    }
  }
  return exposures.sort((a, b) => compareText(a.advisory.id, b.advisory.id));
}

/** The same packages at the same versions, written the same way. Both are in package order. */
function sameSoftware(a: Standing['runs'], b: Standing['runs']): boolean {
  if (a.size !== b.size) return false;
  return Array.from(a).every(([pkg, installed]) => b.get(pkg) === installed);
}
