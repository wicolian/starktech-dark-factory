/** What answers show of the fleet. Nothing here changes it. */
import type { Acceptances } from './acceptances.ts';
import type { Deployment, Exposure, Standing } from './exposures.ts';
import type { Reading } from './history.ts';
import { firstIndex } from './order.ts';
import { severityOn } from './packages.ts';
import type { Advisory, Package } from './packages.ts';
import { fixDays, weightOf } from './risk.ts';
import type { Ecosystem } from './versions/index.ts';
import { topLevelOf } from './via.ts';

export interface ExposureFilter {
  teamId: string | null;
  deployment?: Deployment;
  ecosystem?: Ecosystem;
  limit: number;
  after?: [string, string];
  reading: Reading;
}

/** The deployment as it stood at the end of `day`. */
export function deploymentView(deployment: Deployment, day: number): object {
  const { criticality, windows, runs, lastScanDay } = deployment.standing.at(day);
  return {
    deployment: {
      deployment_id: deployment.id,
      team_id: deployment.teamId,
      criticality,
      windows,
      packages: Array.from(runs, ([{ ecosystem, name }, { version }]) => ({ ecosystem, package: name, version })),
      last_scan_day: lastScanDay,
    },
  };
}

export function advisoryView(advisory: Advisory): object {
  const { moment, ranges, severity } = advisory.revisions.at(-1)!;
  return {
    advisory: {
      advisory_id: advisory.id,
      ecosystem: advisory.package.ecosystem,
      package: advisory.package.name,
      ranges,
      severity,
      likelihood: advisory.likelihood,
      published_day: advisory.revisions[0].moment.day,
      exploited_day: advisory.exploitedDay,
      amended_day: advisory.revisions.length > 1 ? moment.day : null,
      withdrawn_day: advisory.withdrawn?.day ?? null,
    },
  };
}

/** `deployments` are in id order. */
export function exposuresView(
  deployments: Iterable<Deployment>,
  acceptances: Acceptances,
  { teamId, deployment, ecosystem, limit, after, reading }: ExposureFilter,
): object {
  const exposures: object[] = [];
  for (const candidate of deployment ? [deployment] : deployments) {
    if (teamId !== null && candidate.teamId !== teamId) continue;
    if (after && candidate.id < after[0]) continue;
    const standing = candidate.standing.at(reading.day, reading.known);
    const list = standing.exposures;
    const start = after && candidate.id === after[0]
      ? firstIndex(list.length, (i) => list[i].advisory.id > after[1])
      : 0;
    for (let i = start; i < list.length; i++) {
      if (ecosystem !== undefined && list[i].advisory.package.ecosystem !== ecosystem) continue;
      if (exposures.length === limit) return { exposures, has_more: true };
      exposures.push(exposureView(candidate.id, standing, list[i], acceptances, reading));
    }
  }
  return { exposures, has_more: false };
}

export function summaryView(deployments: Iterable<Deployment>, acceptances: Acceptances, reading: Reading): object {
  const { day, known } = reading;
  let open = 0;
  let overdue = 0;
  let exploited = 0;
  let risk = 0;
  for (const deployment of deployments) {
    const { criticality, exposures } = deployment.standing.at(day, known);
    for (const { advisory, openedDay } of exposures) {
      const severity = severityOn(advisory, day);
      const isExploited = isExploitedAt(advisory, reading);
      open++;
      if (isExploited) exploited++;
      if (acceptances.acceptedUntil(deployment.id, advisory.id, day) !== null) continue;
      const isOverdue = day > openedDay + fixDays(severity);
      if (isOverdue) overdue++;
      risk += weightOf(criticality, severity, isExploited, isOverdue);
    }
  }
  return { day, open_exposures: open, overdue, exploited_open: exploited, risk };
}

function exposureView(
  deploymentId: string, { runs }: Standing, { advisory, openedDay }: Exposure, acceptances: Acceptances, reading: Reading,
): object {
  const { day } = reading;
  const fixBy = openedDay + fixDays(severityOn(advisory, day));
  const acceptedUntil = acceptances.acceptedUntil(deploymentId, advisory.id, day);
  return {
    deployment_id: deploymentId,
    advisory_id: advisory.id,
    ecosystem: advisory.package.ecosystem,
    package: advisory.package.name,
    version: runs.get(advisory.package)!.version,
    via: viaOf(runs).get(advisory.package)!,
    opened_day: openedDay,
    fix_by: fixBy,
    exploited: isExploitedAt(advisory, reading),
    overdue: acceptedUntil === null && day > fixBy,
    accepted_until: acceptedUntil,
  };
}

/** By what a deployment runs: the names of the top-level packages that bring each package in. */
const viaOfRuns = new WeakMap<Standing['runs'], Map<Package, string[]>>();

function viaOf(runs: Standing['runs']): Map<Package, string[]> {
  let via = viaOfRuns.get(runs);
  if (!via) {
    const requires = new Map(Array.from(runs, ([pkg, { release }]) => [pkg, release.requires.map((r) => r.package)]));
    via = new Map(Array.from(topLevelOf(requires), ([pkg, tops]) => [pkg, tops.map(({ name }) => name)]));
    viaOfRuns.set(runs, via);
  }
  return via;
}

function isExploitedAt({ exploitedDay, flaggedDay }: Advisory, { day, known }: Reading): boolean {
  return exploitedDay !== null && exploitedDay <= day && flaggedDay! <= known;
}
