import type { Acceptances } from './acceptances.ts';
import type { Asked, Deployment } from './exposures.ts';
import { compareText } from './order.ts';
import { comparePackages } from './packages.ts';
import type { Advisory, Package } from './packages.ts';
import { plan } from './planner/index.ts';
import type { PlannedUpgrade, PlannerInput } from './planner/index.ts';
import { fixDays } from './risk.ts';
import type { PackageVersion, PlanBody } from './wire.ts';

export interface Upgrade extends PackageVersion {
  deployment_id: string;
}

/** What the planner may know: the fleet of the present day, and earlier plans with what came of them. */
export interface Known {
  packages: Iterable<Package>;
  advisories: Iterable<Advisory>;
  /** In id order. */
  deployments: Iterable<Deployment>;
  plans: Iterable<[day: number, plan: { slots: number; asked: Asked[] }]>;
  acceptances: Acceptances;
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
  const advisories = [...known.advisories].filter(({ withdrawn }) => !withdrawn).sort((a, b) => compareText(a.id, b.id));
  const advisoryIndex = new Map(advisories.map((advisory, index) => [advisory, index]));
  const deployments = [...known.deployments];
  const teams = [...new Set(deployments.map(({ teamId }) => teamId))];
  const deploymentIndex = new Map(deployments.map((deployment, index) => [deployment, index]));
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
    deployments: deployments.map(({ id, teamId, freezes, standing: { latest: { criticality, windows, runs, lastScanDay } } }) => ({
      id,
      team: teams.indexOf(teamId),
      lastScanDay,
      criticality,
      windows,
      runs: Array.from(runs, ([pkg, { release }]) => ({ pkg: packageIndex.get(pkg)!, release: release.position })),
      freezes: freezes.filter(({ until }) => until >= day),
    })),
    advisories: advisories.map(({ id, package: pkg, revisions, likelihood, exploitedDay }) => ({
      id,
      pkg: packageIndex.get(pkg) ?? -1,
      ranges: revisions.at(-1)!.ranges,
      covers: revisions.at(-1)!.covers,
      severity: revisions.at(-1)!.severity,
      likelihood,
      publishedDay: revisions[0].moment.day,
      exploitedDay,
    })),
    exposures: deployments.flatMap((deployment, index) =>
      deployment.standing.latest.exposures.map(({ advisory, openedDay }) => ({
        deployment: index,
        advisory: advisoryIndex.get(advisory)!,
        openedDay,
        fixBy: openedDay + fixDays(advisory.revisions.at(-1)!.severity),
        acceptedUntil: known.acceptances.acceptedUntil(deployment.id, advisory.id, day),
      })),
    ),
    history: Array.from(known.plans, ([planDay, past]) => ({
      day: planDay,
      slots: past.slots,
      upgrades: past.asked.map((asked) => ({
        deployment: deploymentIndex.get(asked.deployment)!,
        pkg: packageIndex.get(asked.package)!,
        release: asked.release.position,
        shownDay: asked.shownDay,
        seenDay: asked.seenDay,
      })),
    })),
  };
}
