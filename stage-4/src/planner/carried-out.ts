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
  /** The upgrades without an answer so far, per deployment, by package. */
  hidden: Map<number, Hidden>[];
  /** The chance that the team of the deployment has not stopped carrying out upgrades, so many days ahead. */
  goesOn(deployment: number, ahead: number): number;
}

/** Nine of ten upgrades are carried out and nine of ten changes are reported the next day. Guesses, counted as ten cases seen. */
const START_SHARE = 0.9;
const START_CASES = 10;
/** Some upgrades always fail, so that no failure is taken for impossible. */
const MOST_CARRIED_OUT = 0.99;
/** The chance that a scan shows an upgrade of a team that has stopped. Not 0: part of a team may go on. */
const SHOWN_THOUGH_STOPPED = 0.001;
/** Rounds that refine the share carried out and the stops of teams: the two depend on each other. */
const ROUNDS = 5;

/** Days looked back, a quarter. It bounds the work of a plan. */
const RECORD_DAYS = 90;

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
  const history = input.history.filter(({ day }) => day > today - RECORD_DAYS);
  const asked = history.flatMap((plan) => askedBy(plan, input));
  const reported = reportedWithin(history, today);
  /** The chance that no scan shows any of the upgrades, given the share that is carried out. */
  const silence = ({ day, upgrades, answered }: Asked, share: number): number => {
    const allFailed = (1 - share) ** upgrades.length;
    return answered ? allFailed : allFailed + (1 - allFailed) * (1 - reported(today - day));
  };

  const firstDay = history[0]?.day ?? today;
  const teams = 1 + deployments.reduce((most, { team }) => Math.max(most, team), -1);
  let share = START_SHARE;
  let pace = START_PACE;
  let stopped: number[][] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const evidence = Array.from({ length: teams }, () => (
      Array.from({ length: today - firstDay + 1 }, (): Evidence => ({ going: 1, stopped: 1 }))
    ));
    for (const of of asked) {
      const day = evidence[deployments[of.deployment].team][of.day - firstDay];
      const silent = silence(of, share);
      day.going *= of.shown > 0 ? 1 - (1 - share) ** of.upgrades.length : silent;
      if (of.shown > 0) day.stopped *= SHOWN_THOUGH_STOPPED;
      const most = Math.max(day.going, day.stopped);
      day.going /= most;
      day.stopped /= most;
    }
    ({ stopped, pace } = findStops(evidence, pace));

    let shown = START_CASES * START_SHARE;
    let expected = START_CASES;
    for (const { day, deployment, upgrades, shown: own, answered } of asked) {
      const going = 1 - stopped[deployments[deployment].team][day - firstDay];
      shown += own;
      expected += own + going * (upgrades.length - own) * (answered || own > 0 ? 1 : reported(today - day));
    }
    share = Math.min(MOST_CARRIED_OUT, shown / expected);
  }

  const open: Asked[][] = deployments.map(() => []);
  for (const of of asked) if (!of.answered) open[of.deployment].push(of);
  return {
    hidden: open.map((plans, deployment) => {
      const going = plans.map(({ day }) => 1 - stopped[deployments[deployment].team][day - firstDay]);
      return hiddenUpgrades(plans, going, share, (day) => reported(today - day));
    }),
    goesOn(deployment, ahead) {
      const now = stopped[deployments[deployment].team][today - firstDay];
      return 1 - stoppedLater(now, ahead, pace);
    },
  };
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

/** The chance that an upgrade carried out was seen so many days after its plan, from those seen so far. */
function reportedWithin(history: PlannerInput['history'], today: number): (days: number) => number {
  const firstDay = history[0]?.day ?? today;
  const seen = new Array<number>(today - firstDay + 2).fill(0);
  let all = START_CASES;
  for (const { day, upgrades } of history) {
    for (const { seenDay } of upgrades) {
      if (seenDay === null) continue;
      seen[Math.max(1, seenDay - day)]++;
      all++;
    }
  }
  let sum = START_CASES * START_SHARE;
  const shares = seen.map((count) => (sum += count) / all);
  return (days) => (days > 0 ? shares[days] : 0);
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
