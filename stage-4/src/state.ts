import { Acceptances } from './acceptances.ts';
import { ApiError, invalid } from './errors.ts';
import { addLateScan, afterNews, afterScan, noteShown } from './exposures.ts';
import type { Asked, Deployment, News, Standing } from './exposures.ts';
import { Timeline } from './history.ts';
import type { Moment, Reading } from './history.ts';
import { compareText, firstIndex } from './order.ts';
import { comparePackages, nameOf, Packages } from './packages.ts';
import type { Advisory, Installed, Package } from './packages.ts';
import { decide } from './planner-input.ts';
import type { Upgrade } from './planner-input.ts';
import { advisoryView, deploymentView, exposuresView, summaryView } from './views.ts';
import type { ExposureFilter } from './views.ts';
import type {
  AcceptanceBody,
  AdvisoryBody,
  AmendmentBody,
  ChangeBody,
  FlagBody,
  FreezeBody,
  MomentQuery,
  PackageVersion,
  PlanBody,
  ReleaseBody,
  ResetBody,
  ScanBody,
  WithdrawalBody,
  YankBody,
} from './wire.ts';

/** How far below the highest accepted day a scan may be dated. */
const LATE_DAYS = 14;

/** A write that passed its checks. No answer changes until `commit` runs, and `commit` cannot fail. */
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
  /** What was known at the end of a day before this one cannot be told. */
  #firstKnownDay = 0;
  #teams = new Set<string>();
  /** In id order. */
  #deployments = new Map<string, Deployment>();
  #packages = new Packages();
  #advisories = new Map<string, Advisory>();
  /** Of all advisories, in order of their moments. */
  #news: News[] = [];
  #plans = new Map<number, { slots: number; asked: Asked[] }>();
  #acceptances = new Acceptances();
  /** How many writes have been accepted. */
  #accepted = 0;
  #summary: object | null = null;

  constructor(setup?: ResetBody) {
    for (const team of setup?.teams ?? []) this.#teams.add(team.team_id);
    const deployments = [...(setup?.deployments ?? [])].sort((a, b) => compareText(a.deployment_id, b.deployment_id));
    for (const { deployment_id, team_id, criticality, windows } of deployments) {
      this.#deployments.set(deployment_id, {
        id: deployment_id,
        teamId: team_id,
        freezes: [],
        standing: new Timeline<Standing>({ criticality, windows, runs: new Map(), lastScanDay: null, exposures: [] }),
        scans: [],
        asked: [],
      });
    }
  }

  /** Called after each accepted write, with its day. */
  accept(day: number): void {
    this.day = Math.max(this.day, day);
    this.#accepted++;
    this.#summary = null;
  }

  /** Days before the present one cannot be read any more. */
  closePast(): void {
    this.#firstReadableDay = this.day;
  }

  /** Scans of days before the present one are refused from now on, and `known` starts at this day. */
  closeKnown(): void {
    this.#firstKnownDay = this.day;
  }

  /** What a read shows, by default the present day. Refuses days that cannot be read. */
  reading({ as_of, known }: MomentQuery): Reading {
    if (as_of === undefined) return { day: this.day, known: Infinity };
    if (as_of < this.#firstReadableDay || as_of > this.day) {
      throw invalid(`as_of must be an integer from ${this.#firstReadableDay} to ${this.day}`);
    }
    if (known === undefined) return { day: as_of, known: Infinity };
    const lowest = Math.max(as_of, this.#firstKnownDay);
    if (known < lowest || known > this.day) {
      throw invalid(`known must be an integer from ${lowest} to ${this.day}`);
    }
    return { day: as_of, known };
  }

  /** The lowest day a scan may carry. */
  get earliestScanDay(): number {
    return Math.max(this.day - LATE_DAYS, this.#firstKnownDay);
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
    if (this.#packages.released(body)) {
      throw new ApiError(409, 'already_released', `${nameOf(body)} ${version} is already released`);
    }
    return {
      status: 201,
      commit: () => {
        this.#packages.addRelease(body);
        return { release: { ecosystem, package: body.package, version, day, requires: body.requires } };
      },
    };
  }

  yank(body: YankBody): PreparedWrite {
    const release = this.#packages.released(body);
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
        const moment = this.#moment(body.day);
        const advisory = this.#packages.addAdvisory(body, moment);
        this.#advisories.set(advisory.id, advisory);
        this.#spread({ moment, advisory });
        return advisoryView(advisory);
      },
    };
  }

  amend(advisory: Advisory, body: AmendmentBody): PreparedWrite {
    refuseWithdrawn(advisory);
    return {
      status: 200,
      commit: () => {
        const moment = this.#moment(body.day);
        this.#packages.amend(advisory, body, moment);
        this.#spread({ moment, advisory });
        return advisoryView(advisory);
      },
    };
  }

  withdraw(advisory: Advisory, body: WithdrawalBody): PreparedWrite {
    refuseWithdrawn(advisory);
    return {
      status: 200,
      commit: () => {
        const moment = this.#moment(body.day);
        advisory.withdrawn = moment;
        this.#spread({ moment, advisory });
        return advisoryView(advisory);
      },
    };
  }

  flagExploited(advisory: Advisory, { day, since = day }: FlagBody): PreparedWrite {
    refuseWithdrawn(advisory);
    if (advisory.exploitedDay !== null) {
      throw new ApiError(409, 'already_exploited', `advisory ${advisory.id} is already flagged`);
    }
    const publishedDay = advisory.revisions[0].moment.day;
    if (since < publishedDay) {
      throw new ApiError(409, 'before_publication', `advisory ${advisory.id} was published on day ${publishedDay}`);
    }
    return {
      status: 200,
      commit: () => {
        advisory.exploitedDay = since;
        advisory.flaggedDay = day;
        return advisoryView(advisory);
      },
    };
  }

  scan(deployment: Deployment, body: ScanBody): PreparedWrite {
    const found = body.packages.map((item): [Package, Installed] => {
      const installed = this.#packages.installed(item);
      if (!installed) throw unknownRelease(item);
      return installed;
    });
    return {
      status: 200,
      commit: () => {
        const runs: Standing['runs'] = new Map(found.sort(([a], [b]) => comparePackages(a, b)));
        const scan = { moment: this.#moment(body.day), runs };
        if (body.day < this.day) {
          addLateScan(deployment, scan, this.#newsAfter(body.day), this.day);
        } else {
          deployment.scans.push(scan);
          deployment.standing.set(body.day, afterScan(deployment.standing.latest, scan));
        }
        const today = Math.max(this.day, body.day);
        noteShown(deployment.asked, scan, today);
        return deploymentView(deployment, today);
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

  /** `teamId` is the team that asks, or null for ops. */
  acceptRisk(body: AcceptanceBody, teamId: string | null): PreparedWrite {
    return this.#acceptances.prepare(this.deployment(body.deployment_id, teamId), body);
  }

  /** `decided` is the stored outcome when a past plan is replayed. */
  plan(body: PlanBody, decided?: Upgrade[]): PreparedWrite {
    const { day, slots } = body;
    if (this.#plans.has(day)) throw new ApiError(409, 'already_planned', `day ${day} already has a plan`);
    const upgrades = decided ?? decide(body, {
      packages: this.#packages.all(),
      advisories: this.#advisories.values(),
      deployments: this.#deployments.values(),
      plans: this.#plans,
      acceptances: this.#acceptances,
    });
    const asked = upgrades.map((upgrade): Asked => {
      const found = this.#packages.installed(upgrade);
      if (!found) throw unknownRelease(upgrade);
      const [pkg, { release }] = found;
      const deployment = this.deployment(upgrade.deployment_id);
      return { planDay: day, deployment, package: pkg, release, shownDay: null, seenDay: null };
    });
    return {
      status: 201,
      upgrades,
      commit: () => {
        this.#plans.set(day, { slots, asked });
        for (const upgrade of asked) upgrade.deployment.asked.push(upgrade);
        return { plan: { day, slots, upgrades } };
      },
    };
  }

  // Reads

  listExposures(filter: ExposureFilter): object {
    return exposuresView(this.#deployments.values(), this.#acceptances, filter);
  }

  summary(reading: Reading): object {
    if (reading.day === this.day && this.#summary) return this.#summary;
    const summary = summaryView(this.#deployments.values(), this.#acceptances, reading);
    if (reading.day === this.day) this.#summary = summary;
    return summary;
  }

  /** Where the write that is being carried out stands. */
  #moment(day: number): Moment {
    return { day, order: this.#accepted };
  }

  #spread(news: News): void {
    this.#news.push(news);
    for (const { standing } of this.#deployments.values()) {
      const before = standing.latest;
      const after = afterNews(before, news);
      if (after !== before) standing.set(news.moment.day, after);
    }
  }

  #newsAfter(day: number): News[] {
    return this.#news.slice(firstIndex(this.#news.length, (i) => this.#news[i].moment.day > day));
  }
}

function notFound(kind: string, id: string): ApiError {
  return new ApiError(404, 'not_found', `no ${kind} ${id}`);
}

function refuseWithdrawn({ id, withdrawn }: Advisory): void {
  if (withdrawn) throw new ApiError(409, 'withdrawn', `advisory ${id} was withdrawn on day ${withdrawn.day}`);
}

function unknownRelease(body: PackageVersion): ApiError {
  return new ApiError(409, 'unknown_release', `${nameOf(body)} ${body.version} has not been released`);
}
