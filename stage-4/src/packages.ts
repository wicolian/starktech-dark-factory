import { compareText, firstIndex } from './order.ts';
import { canonical, compareVersions, inRanges } from './versions/index.ts';
import type { Ecosystem, Range } from './versions/index.ts';
import type { AdvisoryBody, PackageId, PackageVersion, ReleaseBody, RequirementBody } from './wire.ts';

export interface Release {
  /** As it was released. */
  version: string;
  day: number;
  yanked: boolean;
  /** Where it stands in its package's `releases`. */
  position: number;
  requires: Requirement[];
}

/** The releases of `package` inside `range` are those at `from` up to, but excluding, `until`. */
export interface Requirement {
  package: Package;
  range: Range;
  from: number;
  until: number;
}

/** Known from the first release, advisory or requirement that names it. */
export interface Package {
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
export interface Installed {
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

/**
 * The packages with their releases, requirements and advisories. A release is named by its position
 * in version order, and a new one can come before others. `addRelease` is the only place that moves
 * positions: whatever else is kept by position has to move there too.
 */
export class Packages {
  /** By `nameOf`. */
  #packages = new Map<string, Package>();

  all(): Iterable<Package> {
    return this.#packages.values();
  }

  /** The release of that version, however it is written. */
  released(body: PackageVersion): Release | undefined {
    return this.#packages.get(nameOf(body))?.byVersion.get(canonical(body.ecosystem, body.version));
  }

  /** The package and its release as a scan names them, or undefined for a version not released. */
  installed(item: PackageVersion): [Package, Installed] | undefined {
    const pkg = this.#packages.get(nameOf(item));
    const known = pkg?.installed.get(item.version);
    if (known) return [pkg!, known];
    const release = this.released(item);
    if (!release) return undefined;
    const installed = { release, version: item.version };
    pkg!.installed.set(item.version, installed);
    return [pkg!, installed];
  }

  /** Adds a version that is not released yet. */
  addRelease(body: ReleaseBody): void {
    const { ecosystem, version, day } = body;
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
  }

  addAdvisory(body: AdvisoryBody): Advisory {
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
    pkg.advisories.push(advisory);
    return advisory;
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
}

/** Names a package in messages, and only that package: also its key. */
export function nameOf(id: PackageId): string {
  return `${id.ecosystem} ${id.package}`;
}

export function comparePackages(a: Package, b: Package): number {
  return compareText(a.ecosystem, b.ecosystem) || compareText(a.name, b.name);
}
