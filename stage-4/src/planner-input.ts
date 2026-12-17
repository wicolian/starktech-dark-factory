import type { Deployment } from './exposures.ts';
import { compareText } from './order.ts';
import { comparePackages } from './packages.ts';
import type { Advisory, Package } from './packages.ts';
import { plan } from './planner/index.ts';
import type { PlannedUpgrade, PlannerInput } from './planner/index.ts';
import type { PackageVersion, PlanBody } from './wire.ts';

export interface Upgrade extends PackageVersion {
  deployment_id: string;
}

/** What the planner may know: the fleet of the present day, and how many slots earlier plans had. */
export interface Known {
  packages: Iterable<Package>;
  advisories: Iterable<Advisory>;
  /** In id order. */
  deployments: Iterable<Deployment>;
  plans: Iterable<[day: number, plan: { slots: number }]>;
}

/** Asks the planner, which knows packages, releases, deployments and advisories by their index only. */
export function decide(body: PlanBody, known: Known): Upgrade[] {
  const input = plannerInput(body, known);
  return plan(input).map(({ deployment, pkg, release }: PlannedUpgrade) => ({
    deployment_id: input.deployments[deployment].id,
    ecosystem: input.packages[pkg].ecosystem,
    package: input.packages[pkg].name,
    version: input.packages[pkg].releases[release].version,
  }));
}

function plannerInput({ day, slots }: PlanBody, known: Known): PlannerInput {
  const packages = [...known.packages].filter((pkg) => pkg.releases.length > 0).sort(comparePackages);
  const packageIndex = new Map(packages.map((pkg, index) => [pkg, index]));
  const advisories = [...known.advisories].sort((a, b) => compareText(a.id, b.id));
  const advisoryIndex = new Map(advisories.map((advisory, index) => [advisory, index]));
  const deployments = [...known.deployments];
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
        acceptedUntil: null,
      })),
    ),
    history: Array.from(known.plans, ([planDay, past]) => ({ day: planDay, slots: past.slots, upgrades: [] })),
  };
}
