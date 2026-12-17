import { ApiError } from './errors.ts';
import { plan } from './planner/index.ts';
import type { PlannedUpgrade, PlannerInput } from './planner/index.ts';
import { compareVersions, inRanges } from './version.ts';
import type { Range } from './version.ts';
import type {
  AdvisoryBody,
  ChangeBody,
  FlagBody,
  PlanBody,
  ReleaseBody,
  ResetBody,
  ScanBody,
} from './wire.ts';

interface Release {
  version: string;
  day: number;
}

interface Package {
  name: string;
  /** Oldest version first. */
  releases: Release[];
  /** Position of each version in `releases`. */
  positions: Map<string, number>;
  advisories: Advisory[];
}

interface Advisory {
  id: string;
  package: string;
  ranges: Range[];
  severity: number;
  likelihood: number;
  publishedDay: number;
  exploitedDay: number | null;
  /** `covers[i]`: the package's release `i` is inside a range. */
  covers: boolean[];
}

interface Exposure {
  advisory: Advisory;
  openedDay: number;
  fixBy: number;
}

interface Deployment {
  id: string;
  teamId: string;
  criticality: number;
  windows: number[];
  /** Package name to version, in package order. */
  runs: Map<string, string>;
  lastScanDay: number | null;
  /** The open exposures, in advisory order. */
  exposures: Exposure[];
}

export interface Upgrade {
  deployment_id: string;
  package: string;
  version: string;
}

export interface ExposureFilter {
  teamId: string | null;
  deployment?: Deployment;
  limit: number;
  after?: [string, string];
}

/** A write that passed its checks. Nothing has changed until `commit` runs, and `commit` cannot fail. */
export interface Change {
  status: number;
  commit(): object;
  /** A plan's outcome, kept with the request so that a replay does not plan again. */
  upgrades?: Upgrade[];
}

const EXPLOITED_FACTOR = 10;
const OVERDUE_FACTOR = 5;

/** Everything known about the organization. Reads answer as of `day`, the highest accepted day. */
export class Fleet {
  day = 0;
  #teams = new Set<string>();
  /** In id order. */
  #deployments = new Map<string, Deployment>();
  #packages = new Map<string, Package>();
  #advisories = new Map<string, Advisory>();
  #plans = new Map<number, { slots: number; upgrades: Upgrade[] }>();
  #summary: object | null = null;

  constructor(setup?: ResetBody) {
    for (const team of setup?.teams ?? []) this.#teams.add(team.team_id);
    const deployments = [...(setup?.deployments ?? [])].sort((a, b) => compareText(a.deployment_id, b.deployment_id));
    for (const { deployment_id, team_id, criticality, windows } of deployments) {
      this.#deployments.set(deployment_id, {
        id: deployment_id,
        teamId: team_id,
        criticality,
        windows,
        runs: new Map(),
        lastScanDay: null,
        exposures: [],
      });
    }
  }

  /** Called after each accepted write, with its day. */
  accept(day: number): void {
    this.day = Math.max(this.day, day);
    this.#summary = null;
  }

  hasTeam(id: string): boolean {
    return this.#teams.has(id);
  }

  /** The deployment, or 404. A team finds only its own. */
  deployment(id: string, teamId: string | null = null): Deployment {
    const found = this.#deployments.get(id);
    if (!found || (teamId !== null && found.teamId !== teamId)) throw notFound('deployment', id);
    return found;
  }

  advisory(id: string): Advisory {
    const found = this.#advisories.get(id);
    if (!found) throw notFound('advisory', id);
    return found;
  }

  // Writes

  release(body: ReleaseBody): Change {
    const { version, day } = body;
    const known = this.#packages.get(body.package);
    if (known?.positions.has(version)) {
      throw new ApiError(409, 'already_released', `${body.package} ${version} is already released`);
    }
    return {
      status: 201,
      commit: () => {
        const pkg = known ?? this.#addPackage(body.package);
        const at = firstIndex(pkg.releases.length, (i) => compareVersions(pkg.releases[i].version, version) > 0);
        pkg.releases.splice(at, 0, { version, day });
        for (let i = at; i < pkg.releases.length; i++) pkg.positions.set(pkg.releases[i].version, i);
        for (const advisory of pkg.advisories) advisory.covers.splice(at, 0, inRanges(version, advisory.ranges));
        return { release: { package: pkg.name, version, day } };
      },
    };
  }

  publish(body: AdvisoryBody): Change {
    if (this.#advisories.has(body.advisory_id)) {
      throw new ApiError(409, 'already_exists', `advisory ${body.advisory_id} already exists`);
    }
    return {
      status: 201,
      commit: () => {
        const pkg = this.#packages.get(body.package);
        const advisory: Advisory = {
          id: body.advisory_id,
          package: body.package,
          ranges: body.ranges,
          severity: body.severity,
          likelihood: body.likelihood,
          publishedDay: body.day,
          exploitedDay: null,
          covers: pkg ? pkg.releases.map((r) => inRanges(r.version, body.ranges)) : [],
        };
        this.#advisories.set(advisory.id, advisory);
        if (pkg) {
          pkg.advisories.push(advisory);
          for (const deployment of this.#deployments.values()) {
            const version = deployment.runs.get(pkg.name);
            if (version === undefined || !advisory.covers[pkg.positions.get(version)!]) continue;
            const list = deployment.exposures;
            const at = firstIndex(list.length, (i) => list[i].advisory.id > advisory.id);
            list.splice(at, 0, openExposure(advisory, body.day));
          }
        }
        return advisoryView(advisory);
      },
    };
  }

  flagExploited(advisory: Advisory, body: FlagBody): Change {
    if (advisory.exploitedDay !== null) {
      throw new ApiError(409, 'already_exploited', `advisory ${advisory.id} is already flagged`);
    }
    return {
      status: 200,
      commit: () => {
        advisory.exploitedDay = body.day;
        return advisoryView(advisory);
      },
    };
  }

  scan(deployment: Deployment, body: ScanBody): Change {
    for (const item of body.packages) {
      if (!this.#packages.get(item.package)?.positions.has(item.version)) {
        throw new ApiError(409, 'unknown_release', `${item.package} ${item.version} has not been released`);
      }
    }
    return {
      status: 200,
      commit: () => {
        const items = [...body.packages].sort((a, b) => compareText(a.package, b.package));
        const before = deployment.runs;
        const runs = new Map(items.map((item) => [item.package, item.version]));
        deployment.runs = runs;
        deployment.lastScanDay = body.day;
        const moved = items.filter((item) => before.get(item.package) !== item.version);
        if (moved.length > 0 || before.size !== runs.size) {
          const open = new Map(deployment.exposures.map((exposure) => [exposure.advisory, exposure]));
          // A package that kept its version kept its exposures: publish opens new ones as they come.
          const exposures = deployment.exposures.filter(({ advisory }) => before.get(advisory.package) === runs.get(advisory.package));
          for (const item of moved) {
            const pkg = this.#packages.get(item.package)!;
            const position = pkg.positions.get(item.version)!;
            for (const advisory of pkg.advisories) {
              if (advisory.covers[position]) exposures.push(open.get(advisory) ?? openExposure(advisory, body.day));
            }
          }
          deployment.exposures = exposures.sort((a, b) => compareText(a.advisory.id, b.advisory.id));
        }
        return deploymentView(deployment);
      },
    };
  }

  change(deployment: Deployment, body: ChangeBody): Change {
    return {
      status: 200,
      commit: () => {
        if (body.criticality !== undefined) deployment.criticality = body.criticality;
        if (body.windows !== undefined) deployment.windows = body.windows;
        return deploymentView(deployment);
      },
    };
  }

  /** `decided` is the stored outcome when a past plan is replayed. */
  plan(body: PlanBody, decided?: Upgrade[]): Change {
    const { day, slots } = body;
    if (this.#plans.has(day)) throw new ApiError(409, 'already_planned', `day ${day} already has a plan`);
    const upgrades = decided ?? this.#decide(body);
    return {
      status: 201,
      upgrades,
      commit: () => {
        this.#plans.set(day, { slots, upgrades });
        return { plan: { day, slots, upgrades } };
      },
    };
  }

  // Reads

  listExposures({ teamId, deployment, limit, after }: ExposureFilter): object {
    const exposures: object[] = [];
    for (const candidate of deployment ? [deployment] : this.#deployments.values()) {
      if (teamId !== null && candidate.teamId !== teamId) continue;
      if (after && candidate.id < after[0]) continue;
      const list = candidate.exposures;
      const start = after && candidate.id === after[0]
        ? firstIndex(list.length, (i) => list[i].advisory.id > after[1])
        : 0;
      for (let i = start; i < list.length; i++) {
        if (exposures.length === limit) return { exposures, has_more: true };
        exposures.push(this.#exposureView(candidate, list[i]));
      }
    }
    return { exposures, has_more: false };
  }

  summary(): object {
    if (this.#summary) return this.#summary;
    const day = this.day;
    let open = 0;
    let overdue = 0;
    let exploited = 0;
    let risk = 0;
    for (const deployment of this.#deployments.values()) {
      for (const { advisory, fixBy } of deployment.exposures) {
        let weight = deployment.criticality * advisory.severity;
        open++;
        if (advisory.exploitedDay !== null) {
          exploited++;
          weight *= EXPLOITED_FACTOR;
        }
        if (day > fixBy) {
          overdue++;
          weight *= OVERDUE_FACTOR;
        }
        risk += weight;
      }
    }
    this.#summary = { day, open_exposures: open, overdue, exploited_open: exploited, risk };
    return this.#summary;
  }

  #exposureView(deployment: Deployment, { advisory, openedDay, fixBy }: Exposure): object {
    return {
      deployment_id: deployment.id,
      advisory_id: advisory.id,
      package: advisory.package,
      version: deployment.runs.get(advisory.package),
      opened_day: openedDay,
      fix_by: fixBy,
      exploited: advisory.exploitedDay !== null,
      overdue: this.day > fixBy,
    };
  }

  /** A package exists from its first release on; advisories may have been waiting for it. */
  #addPackage(name: string): Package {
    const advisories = [...this.#advisories.values()].filter((advisory) => advisory.package === name);
    const pkg: Package = { name, releases: [], positions: new Map(), advisories };
    this.#packages.set(name, pkg);
    return pkg;
  }

  #decide(body: PlanBody): Upgrade[] {
    const input = this.#plannerInput(body);
    return plan(input).map(({ deployment, pkg, release }: PlannedUpgrade) => ({
      deployment_id: input.deployments[deployment].id,
      package: input.packages[pkg].name,
      version: input.packages[pkg].releases[release].version,
    }));
  }

  #plannerInput({ day, slots }: PlanBody): PlannerInput {
    const packages = [...this.#packages.values()].sort((a, b) => compareText(a.name, b.name));
    const packageIndex = new Map(packages.map((pkg, index) => [pkg.name, index]));
    const advisories = [...this.#advisories.values()].sort((a, b) => compareText(a.id, b.id));
    const advisoryIndex = new Map(advisories.map((advisory, index) => [advisory, index]));
    const deployments = [...this.#deployments.values()];
    return {
      day,
      slots,
      packages: packages.map(({ name, releases }) => ({ name, releases })),
      deployments: deployments.map(({ id, criticality, windows, runs }) => ({
        id,
        criticality,
        windows,
        runs: Array.from(runs, ([name, version]) => {
          const pkg = packageIndex.get(name)!;
          return { pkg, release: packages[pkg].positions.get(version)! };
        }),
      })),
      advisories: advisories.map((advisory) => ({
        id: advisory.id,
        pkg: packageIndex.get(advisory.package) ?? -1,
        ranges: advisory.ranges,
        covers: advisory.covers,
        severity: advisory.severity,
        likelihood: advisory.likelihood,
        publishedDay: advisory.publishedDay,
        exploitedDay: advisory.exploitedDay,
      })),
      exposures: deployments.flatMap((deployment, index) =>
        deployment.exposures.map(({ advisory, openedDay, fixBy }) => ({
          deployment: index,
          advisory: advisoryIndex.get(advisory)!,
          openedDay,
          fixBy,
        })),
      ),
      history: Array.from(this.#plans, ([planDay, past]) => ({ day: planDay, slots: past.slots })),
    };
  }
}

export function deploymentView(deployment: Deployment): object {
  return {
    deployment: {
      deployment_id: deployment.id,
      team_id: deployment.teamId,
      criticality: deployment.criticality,
      windows: deployment.windows,
      packages: Array.from(deployment.runs, ([name, version]) => ({ package: name, version })),
      last_scan_day: deployment.lastScanDay,
    },
  };
}

export function advisoryView(advisory: Advisory): object {
  return {
    advisory: {
      advisory_id: advisory.id,
      package: advisory.package,
      ranges: advisory.ranges,
      severity: advisory.severity,
      likelihood: advisory.likelihood,
      published_day: advisory.publishedDay,
      exploited_day: advisory.exploitedDay,
    },
  };
}

function openExposure(advisory: Advisory, day: number): Exposure {
  return { advisory, openedDay: day, fixBy: day + daysToFix(advisory.severity) };
}

function daysToFix(severity: number): number {
  if (severity >= 90) return 7;
  if (severity >= 70) return 30;
  if (severity >= 40) return 90;
  return 180;
}

function notFound(kind: string, id: string): ApiError {
  return new ApiError(404, 'not_found', `no ${kind} ${id}`);
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The first index below `length` for which `holds` is true, or `length`; `holds` stays true once true. */
function firstIndex(length: number, holds: (index: number) => boolean): number {
  let low = 0;
  let high = length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (holds(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
}
