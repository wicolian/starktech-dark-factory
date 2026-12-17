import { firstBroken, newerReleases, releasesOn, smallestSet, type Releases } from './requirements.ts';
import { isOpen, slotKey } from './rules.ts';
import type { PlannedUpgrade, PlannerInput } from './types.ts';

/** A plan as it grows. It only ever takes upgrades that keep rule 3. */
export class Plan {
  readonly upgrades: PlannedUpgrade[] = [];
  readonly #input: PlannerInput;
  readonly #slots = new Set<string>();
  readonly #open: boolean[];
  readonly #runs: Releases[];
  readonly #moves: Releases[];

  constructor(input: PlannerInput) {
    this.#input = input;
    this.#open = input.deployments.map((deployment) => isOpen(deployment, input.day));
    this.#runs = input.deployments.map(releasesOn);
    this.#moves = input.deployments.map(() => new Map());
  }

  get full(): boolean {
    return this.#slots.size >= this.#input.slots;
  }

  /** Whether the plan may still upgrade the package on the deployment. */
  isFree(deployment: number, pkg: number): boolean {
    return this.#open[deployment] && this.#runs[deployment].has(pkg) && !this.#moves[deployment].has(pkg);
  }

  /** The slots a set of upgrades of one deployment would take on top of those in use. */
  slotsFor(deployment: number, added: Releases): number {
    let slots = 0;
    for (const [pkg, release] of added) if (!this.#slots.has(slotKey(this.#input, { deployment, pkg, release }))) slots++;
    return slots;
  }

  /** Whether rule 3 allows adding the set. Its packages must be free and its releases newer. */
  allows(deployment: number, added: Releases): boolean {
    return this.#fits(deployment, added) &&
      !firstBroken(this.#input, this.#runs[deployment], new Map([...this.#moves[deployment], ...added]));
  }

  add(deployment: number, added: Releases): void {
    for (const [pkg, release] of added) {
      const upgrade = { deployment, pkg, release };
      this.upgrades.push(upgrade);
      this.#slots.add(slotKey(this.#input, upgrade));
      this.#moves[deployment].set(pkg, release);
    }
  }

  /** The releases that would close the exposure, oldest first; none when its package is not free. */
  closing({ deployment, advisory }: PlannerInput['exposures'][number]): number[] {
    const { pkg, covers } = this.#input.advisories[advisory];
    if (!this.isFree(deployment, pkg)) return [];
    return newerReleases(this.#input, this.#runs[deployment], pkg).filter((release) => !covers[release]);
  }

  /** The fewest upgrades that may join the plan together and move the package to one of `targets`. */
  setFor(deployment: number, pkg: number, targets: number[], most?: number): Releases | null {
    const fits = (added: Releases) => this.#fits(deployment, added);
    return smallestSet(this.#input, this.#runs[deployment], this.#moves[deployment], pkg, targets, fits, most);
  }

  #fits(deployment: number, added: Releases): boolean {
    return this.#slots.size + this.slotsFor(deployment, added) <= this.#input.slots;
  }
}
