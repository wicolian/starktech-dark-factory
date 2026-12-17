import { ApiError, invalid } from './errors.ts';
import { Timeline } from './history.ts';
import { compareText, firstIndex } from './order.ts';
import { plan } from './planner/index.ts';
import type { PlannedUpgrade, PlannerInput } from './planner/index.ts';
import { fixDays, weightOf } from './risk.ts';
import { canonical, compareVersions, inRanges } from './versions/index.ts';
import type { Ecosystem, Range } from './versions/index.ts';
import { topLevelOf } from './via.ts';
import type {
  AdvisoryBody,
  ChangeBody,
  FlagBody,
  FreezeBody,
  PackageId,
  PackageVersion,
  PlanBody,
  ReleaseBody,
  RequirementBody,
  ResetBody,
  ScanBody,
  YankBody,
} from './wire.ts';

interface Release {
  /** As it was released. */
  version: string;
  day: number;
  yanked: boolean;
  /** Where it stands in its package's `releases`. */
  position: number;
  requires: Requirement[];
}

/** The releases of `package` inside `range` are those at `from` up to, but excluding, `until`. */
interface Requirement {
  package: Package;
  range: Range;
  from: number;
  until: number;
}

/** Known from the first release, advisory or requirement that names it. */
interface Package {
  ecosystem: Ecosystem;
  name: string;
  /** Oldest version first. */
  releases: Release[];
  /** By canonical version, so that every way to write a version finds its release. */
  byVersion: Map<string, Release>;
  /** By version as scans have written it. Every scan that wrote it so shares the one object. */
  installed: Map<string, Installed>;
  advisories: Advisory[];
  /** Those of any release on this package. */
  requiredBy: Requirement[];
}

/** What a scan found: a release, and the version as the scan wrote it. */
interface Installed {
  release: Release;
  version: string;
}

export interface Advisory {
  id: string;
  package: Package;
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

export interface Deployment {
  id: string;
  teamId: string;
  freezes: { from: number; until: number }[];
  standing: Timeline<Standing>;
}

/** What can be read of a deployment as of a day. Never changed in place. */
interface Standing {
  criticality: number;
  windows: number[];
  /** In package order. */
  runs: Map<Package, Installed>;
  lastScanDay: number | null;
  /** The open exposures, in advisory order. */
  exposures: Exposure[];
}

export interface Upgrade extends PackageVersion {
  deployment_id: string;
}

export interface ExposureFilter {
  teamId: string | null;
  deployment?: Deployment;
  ecosystem?: Ecosystem;
  limit: number;
  after?: [string, string];
  /** The day whose end is shown. */
  day: number;
}

/** A write that passed its checks. Nothing has changed until `commit` runs, and `commit` cannot fail. */
export interface PreparedWrite {
  status: number;
  commit(): object;
  /** A plan's outcome, kept with the request so that a replay does not plan again. */
  upgrades?: Upgrade[];
}

/** Everything known about the organization. */
export class Fleet {
  /** The highest accepted day. */
  day = 0;
  /** Days before this one cannot be read. */
  #firstReadableDay = 0;
  #teams = new Set<string>();
  /** In id order. */
  #deployments = new Map<string, Deployment>();
  /** By `nameOf`. */
  #packages = new Map<string, Package>();
  #advisories = new Map<string, Advisory>();
  #plans = new Map<number, { slots: number; upgrades: Upgrade[] }>();
  #summary: object | null = null;
  /** By what a deployment runs: the names of the top-level packages that bring each package in. */
  #viaOfRuns = new WeakMap<Standing['runs'], Map<Package, string[]>>();

  constructor(setup?: ResetBody) {
    for (const team of setup?.teams ?? []) this.#teams.add(team.team_id);
    const deployments = [...(setup?.deployments ?? [])].sort((a, b) => compareText(a.deployment_id, b.deployment_id));
    for (const { deployment_id, team_id, criticality, windows } of deployments) {
      this.#deployments.set(deployment_id, {
        id: deployment_id,
        teamId: team_id,
        freezes: [],
        standing: new Timeline<Standing>({ criticality, windows, runs: new Map(), lastScanDay: null, exposures: [] }),
      });
    }
  }

  /** Called after each accepted write, with its day. */
  accept(day: number): void {
    this.day = Math.max(this.day, day);
    this.#summary = null;
  }

  /** Days before the present one cannot be read any more. */
  closePast(): void {
    this.#firstReadableDay = this.day;
  }

  /** The day a read shows: `asOf`, or the present one. Refuses a day that cannot be read. */
  readableDay(asOf: number | undefined): number {
    if (asOf === undefined) return this.day;
    if (asOf < this.#firstReadableDay || asOf > this.day) {
      throw invalid(`as_of must be an integer from ${this.#firstReadableDay} to ${this.day}`);
    }
    return asOf;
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

  release(body: ReleaseBody): PreparedWrite {
    const { ecosystem, version, day } = body;
    if (this.#released(body)) {
      throw new ApiError(409, 'already_released', `${nameOf(body)} ${version} is already released`);
    }
    return {
      status: 201,
      commit: () => {
        const pkg = this.#package(body);
        const { releases } = pkg;
        const at = firstIndex(releases.length, (i) => compareVersions(ecosystem, releases[i].version, version) > 0);
        const requires = body.requires.map((item) => this.#require(ecosystem, item));
        const release = { version, day, yanked: false, position: at, requires };
        releases.splice(at, 0, release);
        pkg.byVersion.set(canonical(ecosystem, version), release);
        for (let i = at + 1; i < releases.length; i++) releases[i].position = i;
        for (const advisory of pkg.advisories) {
          advisory.covers.splice(at, 0, inRanges(ecosystem, version, advisory.ranges));
        }
        for (const requirement of pkg.requiredBy) {
          const { introduced, fixed } = requirement.range;
          if (introduced !== null && compareVersions(ecosystem, version, introduced) < 0) requirement.from++;
          if (fixed === null || compareVersions(ecosystem, version, fixed) < 0) requirement.until++;
        }
        return { release: { ecosystem, package: pkg.name, version, day, requires: body.requires } };
      },
    };
  }

  yank(body: YankBody): PreparedWrite {
    const release = this.#released(body);
    if (!release) throw unknownRelease(body);
    if (release.yanked) {
      throw new ApiError(409, 'already_yanked', `${nameOf(body)} ${release.version} is already yanked`);
    }
    return {
      status: 200,
      commit: () => {
        release.yanked = true;
        return { yank: { ecosystem: body.ecosystem, package: body.package, version: release.version, day: body.day } };
      },
    };
  }

  publish(body: AdvisoryBody): PreparedWrite {
    if (this.#advisories.has(body.advisory_id)) {
      throw new ApiError(409, 'already_exists', `advisory ${body.advisory_id} already exists`);
    }
    return {
      status: 201,
      commit: () => {
        const pkg = this.#package(body);
        const advisory: Advisory = {
          id: body.advisory_id,
          package: pkg,
          ranges: body.ranges,
          severity: body.severity,
          likelihood: body.likelihood,
          publishedDay: body.day,
          exploitedDay: null,
          covers: pkg.releases.map((r) => inRanges(pkg.ecosystem, r.version, body.ranges)),
        };
        this.#advisories.set(advisory.id, advisory);
        pkg.advisories.push(advisory);
        for (const deployment of this.#deployments.values()) {
          const standing = deployment.standing.latest;
          const installed = standing.runs.get(pkg);
          if (!installed || !advisory.covers[installed.release.position]) continue;
          const exposures = standing.exposures;
          const at = firstIndex(exposures.length, (i) => exposures[i].advisory.id > advisory.id);
          deployment.standing.set(body.day, {
            ...standing,
            exposures: exposures.toSpliced(at, 0, openExposure(advisory, body.day)),
          });
        }
        return advisoryView(advisory);
      },
    };
  }

  flagExploited(advisory: Advisory, body: FlagBody): PreparedWrite {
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

  scan(deployment: Deployment, body: ScanBody): PreparedWrite {
    const found = body.packages.map((item): [Package, Installed] => {
      const pkg = this.#packages.get(nameOf(item));
      const known = pkg?.installed.get(item.version);
      if (known) return [pkg!, known];
      const release = this.#released(item);
      if (!release) throw unknownRelease(item);
      const installed = { release, version: item.version };
      pkg!.installed.set(item.version, installed);
      return [pkg!, installed];
    });
    return {
      status: 200,
      commit: () => {
        const before = deployment.standing.latest;
        const runs = new Map(found.sort(([a], [b]) => comparePackages(a, b)));
        const exposures = this.#exposuresAfter(before, runs, body.day);
        deployment.standing.set(body.day, {
          ...before,
          runs: sameSoftware(before.runs, runs) ? before.runs : runs,
          lastScanDay: body.day,
          exposures,
        });
        return deploymentView(deployment, body.day);
      },
    };
  }

  change(deployment: Deployment, body: ChangeBody): PreparedWrite {
    return {
      status: 200,
      commit: () => {
        const { criticality, windows, ...rest } = deployment.standing.latest;
        deployment.standing.set(body.day, {
          criticality: body.criticality ?? criticality,
          windows: body.windows ?? windows,
          ...rest,
        });
        return deploymentView(deployment, body.day);
      },
    };
  }

  /** `teamId` is the team that asks, or null for ops. */
  freeze({ deployment_id, from, until, day }: FreezeBody, teamId: string | null): PreparedWrite {
    const deployment = this.deployment(deployment_id, teamId);
    return {
      status: 201,
      commit: () => {
        deployment.freezes.push({ from, until });
        return { freeze: { deployment_id, from, until, day } };
      },
    };
  }

  /** `decided` is the stored outcome when a past plan is replayed. */
  plan(body: PlanBody, decided?: Upgrade[]): PreparedWrite {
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

  listExposures({ teamId, deployment, ecosystem, limit, after, day }: ExposureFilter): object {
    const exposures: object[] = [];
    for (const candidate of deployment ? [deployment] : this.#deployments.values()) {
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
        exposures.push(this.#exposureView(candidate.id, standing, list[i], day));
      }
    }
    return { exposures, has_more: false };
  }

  summary(day: number): object {
    if (day === this.day && this.#summary) return this.#summary;
    let open = 0;
    let overdue = 0;
    let exploited = 0;
    let risk = 0;
    for (const deployment of this.#deployments.values()) {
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
    const summary = { day, open_exposures: open, overdue, exploited_open: exploited, risk };
    if (day === this.day) this.#summary = summary;
    return summary;
  }

  #exposureView(deploymentId: string, { runs }: Standing, exposure: Exposure, day: number): object {
    const { advisory, openedDay, fixBy } = exposure;
    return {
      deployment_id: deploymentId,
      advisory_id: advisory.id,
      ecosystem: advisory.package.ecosystem,
      package: advisory.package.name,
      version: runs.get(advisory.package)!.version,
      via: this.#via(runs).get(advisory.package)!,
      opened_day: openedDay,
      fix_by: fixBy,
      exploited: isExploitedOn(advisory, day),
      overdue: day > fixBy,
    };
  }

  #via(runs: Standing['runs']): Map<Package, string[]> {
    let via = this.#viaOfRuns.get(runs);
    if (!via) {
      const requires = new Map(Array.from(runs, ([pkg, { release }]) => [pkg, release.requires.map((r) => r.package)]));
      via = new Map(Array.from(topLevelOf(requires), ([pkg, tops]) => [pkg, tops.map(({ name }) => name)]));
      this.#viaOfRuns.set(runs, via);
    }
    return via;
  }

  /** What is open once a scan on `day` has found `runs`. */
  #exposuresAfter(before: Standing, runs: Standing['runs'], day: number): Exposure[] {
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

  /** The package an accepted write names, added when it is the first. */
  #package(id: PackageId): Package {
    const known = this.#packages.get(nameOf(id));
    if (known) return known;
    const pkg = { ecosystem: id.ecosystem, name: id.package, releases: [], byVersion: new Map(), installed: new Map(), advisories: [], requiredBy: [] };
    this.#packages.set(nameOf(id), pkg);
    return pkg;
  }

  #require(ecosystem: Ecosystem, { package: name, range }: RequirementBody): Requirement {
    const pkg = this.#package({ ecosystem, package: name });
    const { releases } = pkg;
    const firstFrom = (bound: string) =>
      firstIndex(releases.length, (i) => compareVersions(ecosystem, releases[i].version, bound) >= 0);
    const requirement = {
      package: pkg,
      range,
      from: range.introduced === null ? 0 : firstFrom(range.introduced),
      until: range.fixed === null ? releases.length : firstFrom(range.fixed),
    };
    pkg.requiredBy.push(requirement);
    return requirement;
  }

  /** The release of that version, however it is written. */
  #released(body: PackageVersion): Release | undefined {
    return this.#packages.get(nameOf(body))?.byVersion.get(canonical(body.ecosystem, body.version));
  }

  #decide(body: PlanBody): Upgrade[] {
    const input = this.#plannerInput(body);
    return plan(input).map(({ deployment, pkg, release }: PlannedUpgrade) => ({
      deployment_id: input.deployments[deployment].id,
      ecosystem: input.packages[pkg].ecosystem,
      package: input.packages[pkg].name,
      version: input.packages[pkg].releases[release].version,
    }));
  }

  #plannerInput({ day, slots }: PlanBody): PlannerInput {
    const packages = [...this.#packages.values()].filter((pkg) => pkg.releases.length > 0).sort(comparePackages);
    const packageIndex = new Map(packages.map((pkg, index) => [pkg, index]));
    const advisories = [...this.#advisories.values()].sort((a, b) => compareText(a.id, b.id));
    const advisoryIndex = new Map(advisories.map((advisory, index) => [advisory, index]));
    const deployments = [...this.#deployments.values()];
    return {
      day,
      slots,
      packages: packages.map(({ ecosystem, name, releases }) => ({
        ecosystem,
        name,
        sharesSlot: ecosystem !== 'plain',
        releases: releases.map(({ version, day, yanked, requires }) => ({
          version,
          day,
          yanked,
          requires: requires.map(({ package: required, range, from, until }) => ({
            pkg: packageIndex.get(required) ?? -1,
            from,
            until,
            capped: range.fixed !== null,
          })),
        })),
      })),
      deployments: deployments.map(({ id, freezes, standing: { latest: { criticality, windows, runs } } }) => ({
        id,
        criticality,
        windows,
        runs: Array.from(runs, ([pkg, { release }]) => ({ pkg: packageIndex.get(pkg)!, release: release.position })),
        freezes: freezes.filter(({ until }) => until >= day),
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
        deployment.standing.latest.exposures.map(({ advisory, openedDay, fixBy }) => ({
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

function openExposure(advisory: Advisory, day: number): Exposure {
  return { advisory, openedDay: day, fixBy: day + fixDays(advisory.severity) };
}

function isExploitedOn({ exploitedDay }: Advisory, day: number): boolean {
  return exploitedDay !== null && exploitedDay <= day;
}

/** The same packages at the same versions, written the same way. Both are in package order. */
function sameSoftware(a: Standing['runs'], b: Standing['runs']): boolean {
  if (a.size !== b.size) return false;
  return Array.from(a).every(([pkg, installed]) => b.get(pkg) === installed);
}

function notFound(kind: string, id: string): ApiError {
  return new ApiError(404, 'not_found', `no ${kind} ${id}`);
}

function unknownRelease(body: PackageVersion): ApiError {
  return new ApiError(409, 'unknown_release', `${nameOf(body)} ${body.version} has not been released`);
}

/** Names a package in messages, and only that package: also its key. */
function nameOf(id: PackageId): string {
  return `${id.ecosystem} ${id.package}`;
}

function comparePackages(a: Package, b: Package): number {
  return compareText(a.ecosystem, b.ecosystem) || compareText(a.name, b.name);
}
