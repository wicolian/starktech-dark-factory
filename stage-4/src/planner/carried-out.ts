import { START_PACE, findStops, stoppedLater, type Evidence } from './stops.ts';
import type { PlannerInput } from './types.ts';

// What became of earlier plans. A team may fail to carry an upgrade out, and then nothing changed and
// no scan comes. A scan may also come days late. So after silence either may be true, and the
// service's own record says how likely each is.

/** An upgrade that may be done although no scan shows it. */
export interface Hidden {
  release: number;
  /** The chance that the package runs that release by now. */
  chance: number;
}

export interface CarriedOut {
  /** The share of upgrades that teams carry out when they have not stopped. */
  share: number;
  /** The upgrades without an answer so far, per deployment, by package. */
  hidden: Map<number, Hidden>[];
  /** The chance that the team of the deployment has not stopped carrying out upgrades, so many days ahead. */
  goesOn(deployment: number, ahead: number): number;
}

/** Nine of ten upgrades are carried out, and nine of ten changes are reported the next day. Two guesses, each counted as ten cases seen. */
const START_CARRIED_OUT = 0.9;
const START_NEXT_DAY = 0.9;
const START_CASES = 10;
/** Some upgrades always fail, so that no failure is taken for impossible. */
const MOST_CARRIED_OUT = 0.99;
/**
 * The chance that a scan shows an upgrade of a team that has stopped. Not 0, but so low that one upgrade
 * shown speaks against a stop. So a stop of only part of a team is seldom found.
 */
const SHOWN_THOUGH_STOPPED = 0.001;
/** Rounds that refine the share carried out and the stops of teams: the two depend on each other. */
const ROUNDS = 5;

/** A scan arrives at most so many days late (R53). */
const LATEST_SCAN = 14;

/** Days looked back, two months. It bounds the work of a plan. */
const RECORD_DAYS = 60;

/** What one plan asked of one deployment. */
interface Asked {
  day: number;
  deployment: number;
  upgrades: { pkg: number; release: number }[];
  /** How many of them a scan has shown. */
  shown: number;
  /** A later scan is there, so what it does not show has failed. */
  answered: boolean;
}

export function carriedOut(input: PlannerInput): CarriedOut {
  const { day: today, deployments } = input;
  const recent = input.history.filter(({ day }) => day > today - RECORD_DAYS);
  const history = countOnce(recent);
  const asked = history.flatMap((plan) => askedBy(plan, input));
  const reported = reportedByNow(history, today, scannedDays(recent, today));
  /** The chance that no scan shows any of the upgrades, given the share that is carried out. */
  const silence = ({ day, upgrades, answered }: Asked, share: number): number => {
    const allFailed = (1 - share) ** upgrades.length;
    return answered ? allFailed : allFailed + (1 - allFailed) * (1 - reported(day));
  };

  // Where no team shows anything of a day's plan, the scanner may be silent, so that says nothing about
  // the teams. If all of them stop at once, or the only one there is, the planner cannot tell. It then
  // takes their upgrades for done for up to two weeks, and asks for others first.
  const daysWithScans = new Set(asked.filter(({ shown }) => shown > 0).map(({ day }) => day));
  const firstDay = history[0]?.day ?? today;
  const teams = 1 + deployments.reduce((most, { team }) => Math.max(most, team), -1);
  let share = START_CARRIED_OUT;
  let pace = START_PACE;
  let stopped: number[][] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const evidence = Array.from({ length: teams }, () => (
      Array.from({ length: today - firstDay + 1 }, (): Evidence => ({ going: 1, stopped: 1 }))
    ));
    for (const of of asked) {
      if (!daysWithScans.has(of.day)) continue;
      const day = evidence[deployments[of.deployment].team][of.day - firstDay];
      const silent = silence(of, share);
      day.going *= of.shown > 0 ? 1 - (1 - share) ** of.upgrades.length : silent;
      if (of.shown > 0) day.stopped *= SHOWN_THOUGH_STOPPED;
      const most = Math.max(day.going, day.stopped);
      day.going /= most;
      day.stopped /= most;
    }
    ({ stopped, pace } = findStops(evidence, pace));

    let shown = START_CASES * START_CARRIED_OUT;
    let expected = START_CASES;
    for (const { day, deployment, upgrades, shown: own, answered } of asked) {
      const going = 1 - stopped[deployments[deployment].team][day - firstDay];
      shown += own;
      expected += own + going * (upgrades.length - own) * (answered || own > 0 ? 1 : reported(day));
    }
    share = Math.min(MOST_CARRIED_OUT, shown / expected);
  }

  const open: Asked[][] = deployments.map(() => []);
  for (const of of asked) if (!of.answered) open[of.deployment].push(of);
  return {
    share,
    hidden: open.map((plans, deployment) => {
      const going = plans.map(({ day }) => 1 - stopped[deployments[deployment].team][day - firstDay]);
      return hiddenUpgrades(plans, going, share, reported);
    }),
    goesOn(deployment, ahead) {
      const now = stopped[deployments[deployment].team][today - firstDay];
      return 1 - stoppedLater(now, ahead, pace);
    },
  };
}

/**
 * The plans, with each scan that shows an upgrade counted for one of them: the newest one before the
 * day of the scan. Older plans that asked for the same had failed. Left out is what says nothing of
 * whether a team carries upgrades out:
 * - an upgrade to what ran before its day, as known now: there was nothing to do;
 * - one for another release that a newer plan replaced before the scan: it may have worked or not.
 */
function countOnce(history: PlannerInput['history']): PlannerInput['history'] {
  type Upgrade = PlannerInput['history'][number]['upgrades'][number];
  /** By deployment and package: the upgrades so far that a scan has shown, one for each scan. */
  const shownOf: Upgrade[][][] = [];
  const unknown = new Set<Upgrade>();
  const plans = history.map(({ day, slots, upgrades }) => {
    const counted: Upgrade[] = [];
    for (const upgrade of upgrades) {
      const { deployment, pkg, release, shownDay } = upgrade;
      const before = shownOf[deployment]?.[pkg];
      if (before?.some((older) => older.release >= release && older.shownDay !== null && older.shownDay <= day)) continue;
      if (shownDay === null) {
        counted.push(upgrade);
        continue;
      }
      if (before && shownDay > day) {
        for (let i = before.length - 1; i >= 0; i--) {
          const older = before[i];
          if (older.shownDay !== shownDay) continue;
          if (older.release === release) older.shownDay = older.seenDay = null;
          else unknown.add(older);
          if (older.release <= release) before.splice(i, 1); // this one takes its place
        }
      }
      const own = { ...upgrade };
      ((shownOf[deployment] ??= [])[pkg] ??= []).push(own);
      counted.push(own);
    }
    return { day, slots, upgrades: counted };
  });
  if (unknown.size === 0) return plans;
  return plans.map((plan) => ({ ...plan, upgrades: plan.upgrades.filter((upgrade) => !unknown.has(upgrade)) }));
}

function askedBy({ day, upgrades }: PlannerInput['history'][number], { deployments }: PlannerInput): Asked[] {
  const asked: Asked[] = [];
  const of: (Asked | undefined)[] = new Array(deployments.length);
  for (const upgrade of upgrades) {
    const { deployment, seenDay } = upgrade;
    let own = of[deployment];
    if (!own) {
      const { lastScanDay } = deployments[deployment];
      own = { day, deployment, upgrades: [], shown: 0, answered: lastScanDay !== null && lastScanDay > day };
      of[deployment] = own;
      asked.push(own);
    }
    own.upgrades.push(upgrade);
    if (seenDay !== null) own.shown++;
  }
  return asked;
}

/**
 * Counts the days after one day, up to another, on which any upgrade was reported. The other days say
 * nothing of the upgrades that wait for a scan. Once no scan can be on its way, all days count.
 */
function scannedDays(history: PlannerInput['history'], today: number): (after: number, until: number) => number {
  const firstDay = history[0]?.day ?? today;
  /** For each day since the first one, how many days up to it had a report. */
  const upTo = new Array<number>(today - firstDay + 1).fill(0);
  for (const { upgrades } of history) for (const { seenDay } of upgrades) if (seenDay !== null) upTo[seenDay - firstDay] = 1;
  for (let i = 1; i < upTo.length; i++) upTo[i] += upTo[i - 1];
  return (after, until) => (until - after > LATEST_SCAN ? until - after : upTo[until - firstDay] - upTo[after - firstDay]);
}

/** The chance that an upgrade carried out on a day is reported by now, from how long the reports so far took. */
function reportedByNow(
  history: PlannerInput['history'],
  today: number,
  daysBetween: (after: number, until: number) => number,
): (day: number) => number {
  const firstDay = history[0]?.day ?? today;
  const seen = new Array<number>(today - firstDay + 2).fill(0);
  let all = START_CASES;
  for (const { day, upgrades } of history) {
    for (const { seenDay } of upgrades) {
      if (seenDay === null) continue;
      seen[Math.max(1, daysBetween(day, seenDay))]++;
      all++;
    }
  }
  let sum = START_CASES * START_NEXT_DAY;
  const shares = seen.map((count) => (sum += count) / all);
  return (day) => {
    const days = daysBetween(day, today);
    return days > 0 ? shares[days] : 0;
  };
}

/**
 * The upgrades of the plans since a deployment's last scan. Either all of them failed, or one plan was
 * the first to change something, and its report is still to come.
 */
function hiddenUpgrades(
  plans: Asked[],
  going: number[],
  share: number,
  reported: (day: number) => number,
): Map<number, Hidden> {
  const hidden = new Map<number, Hidden>();
  /** For each plan, how likely it is that it was the first, and is not reported yet. */
  const first: number[] = [];
  let allFailed = 1;
  plans.forEach(({ day, upgrades }, i) => {
    const some = going[i] * (1 - (1 - share) ** upgrades.length);
    first.push(allFailed * some * (1 - reported(day)));
    allFailed *= 1 - some;
  });
  const sum = first.reduce((a, b) => a + b, allFailed);
  let earlier = 0;
  plans.forEach(({ upgrades }, i) => {
    const now = first[i] / sum;
    const chance = (now * share) / (1 - (1 - share) ** upgrades.length) + earlier * share * going[i];
    earlier += now;
    for (const { pkg, release } of upgrades) {
      const before = hidden.get(pkg);
      hidden.set(pkg, {
        release: Math.max(release, before?.release ?? 0),
        chance: 1 - (1 - (before?.chance ?? 0)) * (1 - chance),
      });
    }
  });
  return hidden;
}
