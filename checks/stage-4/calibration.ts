// What the planner believes became of its earlier upgrades, against the truth of simulated quarters.
//
//   node checks/stage-4/calibration.ts STAGE_DIR [--quarters 20] [--bar 0.15]
//
// It is not black-box: it calls carriedOut() of src/planner/carried-out.ts with input that only the service's own
// record could hold. In each row teams carry out a given share of the upgrades, scans may come late, teams may stop,
// or the scanner may have been silent for the last days. Over many upgrades without an answer, the mean chance the
// planner gives must be near the share that is really done. Exit 1 when a row is further off than the bar.
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const [stage, ...rest] = process.argv.slice(2);
const option = (name: string, otherwise: number) => (rest.includes(name) ? Number(rest[rest.indexOf(name) + 1]) : otherwise);
const { carriedOut } = await import(pathToFileURL(resolve(stage, 'src/planner/carried-out.ts')).href);
const QUARTERS = option('--quarters', 20), BAR = option('--bar', 0.15);
const TEAMS = 10, EACH = 10, PACKAGES = 5, DAYS = 60;

function random(seed: number) {
  let a = seed * 7919 + 13;
  return () => {
    a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface World { share: number; late: number; stop: number; silent: number }

function quarter(seed: number, { share, late, stop, silent }: World) {
  const r = random(seed), n = TEAMS * EACH, today = DAYS;
  const truth = Array.from({ length: n }, () => new Array<number>(PACKAGES).fill(0));
  const known = truth.map((x) => [...x]), target = truth.map((x) => x.map(() => 1));
  const last = new Array<number>(n).fill(0), stoppedUntil = new Array<number>(TEAMS).fill(-1);
  const coming: { arrives: number; day: number; d: number; runs: number[] }[] = [], history: any[] = [];
  let everyAsk = 0, everyDone = 0;
  const arrive = (day: number) => {
    for (const scan of coming.filter((s) => s.arrives === day)) {
      for (const plan of history) for (const u of plan.upgrades) {
        if (u.deployment !== scan.d || scan.day < plan.day || scan.runs[u.pkg] < u.release || (u.shownDay !== null && u.shownDay <= scan.day)) continue;
        u.shownDay = scan.day; u.seenDay ??= day;
      }
      if (scan.day >= last[scan.d]) { last[scan.d] = scan.day; known[scan.d] = scan.runs; }
    }
  };
  for (let day = 0; day < today; day++) {
    arrive(day);
    for (let t = 0; t < TEAMS; t++) if (stoppedUntil[t] < day && r() < stop) stoppedUntil[t] = day + 2 + Math.floor(r() * 7);
    const upgrades: any[] = [];
    for (let d = 0; d < n; d++) {
      if (r() > 0.5) continue;                                        // closed that day, or no slot
      let changed = false;
      for (let pkg = 0; pkg < PACKAGES; pkg++) {
        if (known[d][pkg] >= target[d][pkg] && r() < 0.1) target[d][pkg] = known[d][pkg] + 1;
        if (known[d][pkg] >= target[d][pkg]) continue;
        upgrades.push({ deployment: d, pkg, release: target[d][pkg], shownDay: null, seenDay: null });
        if (truth[d][pkg] >= target[d][pkg] || stoppedUntil[Math.floor(d / EACH)] >= day) continue;
        everyAsk++;
        if (r() < share) { everyDone++; truth[d][pkg] = target[d][pkg]; changed = true; }
      }
      if (!changed) continue;                                         // a scan comes only after a change
      let arrives = day + 1 + (r() < late ? 1 + Math.floor(r() * 5) : 0);
      if (arrives > today - silent) arrives = Math.max(arrives, today + 1);
      coming.push({ arrives, day: day + 1, d, runs: [...truth[d]] });
    }
    history.push({ day, slots: 100, upgrades });
  }
  arrive(today);
  const input = {
    day: today, slots: 100, advisories: [], exposures: [], history,
    packages: Array.from({ length: PACKAGES }, (_, i) => ({ ecosystem: 'wren', name: `p${i}`, sharesSlot: false, releases: Array.from({ length: 80 }, (_, v) => ({ version: `${v}.0.0`, day: 0, yanked: false, requires: [] })) })),
    deployments: known.map((runs, d) => ({ id: `d${d}`, team: Math.floor(d / EACH), lastScanDay: last[d], criticality: 1, windows: [0, 1, 2, 3, 4, 5, 6], runs: runs.map((release, pkg) => ({ pkg, release })), freezes: [] })),
  };
  const { hidden, goesOn } = carriedOut(input as any);
  let asked = 0, believed = 0, done = 0, going = 0, goingTrue = 0, square = 0;
  for (let d = 0; d < n; d++) {
    const open = new Map<number, number>();                           // what plans asked of it since its last scan, that day included
    for (const plan of history) if (plan.day >= last[d]) for (const u of plan.upgrades) if (u.deployment === d && u.release > known[d][u.pkg]) open.set(u.pkg, u.release);
    for (const [pkg, release] of open) {
      const chance = hidden[d].get(pkg)?.chance ?? 0;
      const is = truth[d][pkg] >= release ? 1 : 0;
      asked++; believed += chance; done += is; square += (chance - is) ** 2;
    }
    going += goesOn(d, 0) / n; goingTrue += (stoppedUntil[Math.floor(d / EACH)] >= today - 1 ? 0 : 1) / n;
  }
  return { asked, believed, done, going, goingTrue, square, share: everyDone / everyAsk };
}

const ROWS: [string, World][] = [0.5, 0.75, 0.9, 1].flatMap((share): [string, World][] => [
  [`carried out ${share}`, { share, late: 0.1, stop: 0, silent: 0 }],
  [`carried out ${share}, half of the scans late`, { share, late: 0.5, stop: 0, silent: 0 }],
  [`carried out ${share}, teams stop`, { share, late: 0.1, stop: 0.02, silent: 0 }],
  [`carried out ${share}, scanner silent for 4 days`, { share, late: 0.1, stop: 0, silent: 4 }],
  [`carried out ${share}, scanner silent for 20 days`, { share, late: 0.1, stop: 0, silent: 20 }],
]);
let bad = 0;
for (const [name, world] of ROWS) {
  const all = Array.from({ length: QUARTERS }, (_, i) => quarter(8100 + i, world));
  const sum = (key: string) => all.reduce((a, x) => a + (x as any)[key], 0);
  const believed = sum('believed') / sum('asked'), done = sum('done') / sum('asked');
  // no scan is later than 14 days, so after 20 silent days only the belief about the teams has a bar
  const far = Math.abs(sum('going') - sum('goingTrue')) / QUARTERS > BAR || (world.silent <= 14 && Math.abs(believed - done) > BAR);
  if (far) bad++;
  console.log(`${far ? 'FAR ' : 'ok  '} ${name.padEnd(46)} without an answer ${String(sum('asked')).padStart(5)}  believed done ${believed.toFixed(2)}  done ${done.toFixed(2)}  error ${(sum('square') / sum('asked')).toFixed(3)}  teams going: believed ${(sum('going') / QUARTERS).toFixed(2)} true ${(sum('goingTrue') / QUARTERS).toFixed(2)}`);
}
console.log(`CALIBRATION rows ${ROWS.length} far ${bad}`);
process.exit(bad ? 1 : 0);
