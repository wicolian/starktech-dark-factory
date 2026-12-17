import { Fleet } from './state.ts';
import { ECOSYSTEMS } from './versions/index.ts';

const DEPLOYMENTS = 60;
const PACKAGES = 40;
const RELEASES = 16;
const ADVISORIES = 160;
/** Packages that one deployment runs. */
const RUNS = 20;
/** Plans made. Forty did not make the first real plan faster than thirty. */
const ROUNDS = 30;

/**
 * Makes a few plans for a made-up fleet. Node first runs all code slowly and compiles what it sees
 * often; without this the first plan of a full fleet takes about a third longer.
 * The fleet is a value of its own, so nothing of it reaches the state or the journal of the service.
 */
export function warmUp(): void {
  const range = (n: number) => Array.from({ length: n }, (_, i) => i);
  const id = (p: number) => ({ ecosystem: ECOSYSTEMS[p % ECOSYSTEMS.length], package: `p${p}` });
  const version = (release: number) => `1.${release}.0`;
  const fleet = new Fleet({
    teams: [{ team_id: 't', token: 'team' }],
    deployments: range(DEPLOYMENTS).map((d) => (
      { deployment_id: `d${d}`, team_id: 't', criticality: 1 + (d % 5), windows: [d % 7, (d * 3 + 1) % 7] }
    )),
    feed_token: 'feed', scanner_token: 'scanner', ops_token: 'ops',
  });
  // Later releases need newer ones of the two packages before them in their ecosystem, some below a limit.
  const requires = (p: number, release: number) => [p - 4, p - 8].filter((other) => other >= 0 && release >= 6).map((other) => (
    { package: `p${other}`, range: { introduced: version(release - 5), fixed: (p + release) % 3 === 0 ? version(release + 2) : null } }
  ));
  for (const release of range(RELEASES)) {
    for (const p of range(PACKAGES)) {
      fleet.release({ ...id(p), version: version(release), day: 0, requires: requires(p, release) }).commit();
    }
  }
  for (const a of range(ADVISORIES)) {
    fleet.publish({
      advisory_id: `a${a}`, ...id(a % PACKAGES), ranges: [{ introduced: null, fixed: version(3 + (a * 7) % (RELEASES - 2)) }],
      severity: (a * 37) % 101, likelihood: (a * 613) % 1001, day: 0,
    }).commit();
  }
  for (const d of range(DEPLOYMENTS)) {
    const packages = range(RUNS).map((i) => ({ ...id((d + i) % PACKAGES), version: version((d * 5 + i * 3) % 6) }));
    fleet.scan(fleet.deployment(`d${d}`), { day: 0, packages }).commit();
  }
  fleet.accept(0);
  for (const round of range(ROUNDS)) fleet.plan({ day: 1 + (round % 7), slots: 60 });
}
