// Teams sometimes stop carrying out upgrades for days. On each day a team is going on or has
// stopped, which nobody reports. What the service sees of a day makes one or the other likelier, and
// so do the days before and after it, because a stop lasts.

/** How likely what is known of a team's day is if it goes on, and if it has stopped. The larger of the two is 1. */
export interface Evidence {
  going: number;
  stopped: number;
}

/** The chance that a team going on has stopped the next day, and that a stopped one goes on again. */
export interface Pace {
  stop: number;
  resume: number;
}

/** One stop in a hundred days, over after three. A guess, counted as that one stop seen. */
const START_DAYS_GOING = 100;
const START_DAYS_STOPPED = 3;
export const START_PACE: Pace = { stop: 1 / START_DAYS_GOING, resume: 1 / START_DAYS_STOPPED };

/** The share of days on which a team has stopped, over a long time. */
export const usuallyStopped = ({ stop, resume }: Pace): number => stop / (stop + resume);

/** The chance that a team has stopped so many days after a day on which the chance was `now`. */
export function stoppedLater(now: number, days: number, pace: Pace): number {
  const usual = usuallyStopped(pace);
  return usual + (now - usual) * (1 - pace.stop - pace.resume) ** days;
}

/**
 * For each team, the chance that it had stopped on each day, from the evidence of all its days. Also the
 * pace that this suggests, for another round: the two depend on each other.
 */
export function findStops(teams: Evidence[][], pace: Pace): { stopped: number[][]; pace: Pace } {
  const { stop, resume } = pace;
  let stops = 1;
  let daysGoing = START_DAYS_GOING;
  let resumed = 1;
  let daysStopped = START_DAYS_STOPPED;

  const stopped = teams.map((days) => {
    // Forwards: the chance on each day from that day and those before it.
    const soFar: number[] = [];
    let chance = usuallyStopped(pace);
    for (const day of days) {
      const yes = chance * day.stopped;
      const known = yes / (yes + (1 - chance) * day.going);
      soFar.push(known);
      chance = stoppedLater(known, 1, pace);
    }
    // Backwards: how likely the evidence of the later days is after each day.
    const all: number[] = [];
    let later: Evidence = { going: 1, stopped: 1 };
    for (let d = days.length - 1; d >= 0; d--) {
      const yes = soFar[d] * later.stopped;
      all[d] = yes / (yes + (1 - soFar[d]) * later.going);
      if (d === 0) break;
      const going = days[d].going * later.going;
      const gone = days[d].stopped * later.stopped;
      const fromGoing = (1 - stop) * going + stop * gone;
      const fromStopped = resume * going + (1 - resume) * gone;
      const before = soFar[d - 1];
      const sum = (1 - before) * fromGoing + before * fromStopped;
      stops += ((1 - before) * stop * gone) / sum;
      daysGoing += ((1 - before) * fromGoing) / sum;
      resumed += (before * resume * going) / sum;
      daysStopped += (before * fromStopped) / sum;
      const most = Math.max(fromGoing, fromStopped);
      later = { going: fromGoing / most, stopped: fromStopped / most };
    }
    return all;
  });
  return { stopped, pace: { stop: stops / daysGoing, resume: resumed / daysStopped } };
}
