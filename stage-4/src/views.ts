/** What answers show of the fleet. Nothing here changes it. */
import type { Deployment, Exposure, Standing } from './exposures.ts';
import { firstIndex } from './order.ts';
import type { Advisory, Package } from './packages.ts';
import { weightOf } from './risk.ts';
import type { Ecosystem } from './versions/index.ts';
import { topLevelOf } from './via.ts';

export interface ExposureFilter {
  teamId: string | null;
  deployment?: Deployment;
  ecosystem?: Ecosystem;
  limit: number;
  after?: [string, string];
  /** The day whose end is shown. */
  day: number;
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
  return {
    advisory: {
      advisory_id: advisory.id,
      ecosystem: advisory.package.ecosystem,
      package: advisory.package.name,
      ranges: advisory.ranges,
      severity: advisory.severity,
      likelihood: advisory.likelihood,
      published_day: advisory.publishedDay,
      exploited_day: advisory.exploitedDay,
    },
  };
}

/** `deployments` are in id order. */
export function exposuresView(
  deployments: Iterable<Deployment>, { teamId, deployment, ecosystem, limit, after, day }: ExposureFilter,
): object {
  const exposures: object[] = [];
  for (const candidate of deployment ? [deployment] : deployments) {
    if (teamId !== null && candidate.teamId !== teamId) continue;
    if (after && candidate.id < after[0]) continue;
    const standing = candidate.standing.at(day);
    const list = standing.exposures;
    const start = after && candidate.id === after[0]
      ? firstIndex(list.length, (i) => list[i].advisory.id > after[1])
      : 0;
    for (let i = start; i < list.length; i++) {
      if (ecosystem !== undefined && list[i].advisory.package.ecosystem !== ecosystem) continue;
      if (exposures.length === limit) return { exposures, has_more: true };
      exposures.push(exposureView(candidate.id, standing, list[i], day));
    }
  }
  return { exposures, has_more: false };
}

export function summaryView(deployments: Iterable<Deployment>, day: number): object {
  let open = 0;
  let overdue = 0;
  let exploited = 0;
  let risk = 0;
  for (const deployment of deployments) {
    const { criticality, exposures } = deployment.standing.at(day);
    for (const { advisory, fixBy } of exposures) {
      const isExploited = isExploitedOn(advisory, day);
      const isOverdue = day > fixBy;
      open++;
      if (isExploited) exploited++;
      if (isOverdue) overdue++;
      risk += weightOf(criticality, advisory.severity, isExploited, isOverdue);
    }
  }
  return { day, open_exposures: open, overdue, exploited_open: exploited, risk };
}

function exposureView(deploymentId: string, { runs }: Standing, exposure: Exposure, day: number): object {
  const { advisory, openedDay, fixBy } = exposure;
  return {
    deployment_id: deploymentId,
    advisory_id: advisory.id,
    ecosystem: advisory.package.ecosystem,
    package: advisory.package.name,
    version: runs.get(advisory.package)!.version,
    via: viaOf(runs).get(advisory.package)!,
    opened_day: openedDay,
    fix_by: fixBy,
    exploited: isExploitedOn(advisory, day),
    overdue: day > fixBy,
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

function isExploitedOn({ exploitedDay }: Advisory, day: number): boolean {
  return exploitedDay !== null && exploitedDay <= day;
}
