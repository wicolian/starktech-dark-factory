import { isOpen, slotKey } from './rules.ts';
import { allowed, joiningSet, type Moves } from './sets.ts';
import type { PlannedUpgrade, PlannerInput } from './types.ts';

/** A plan as it grows. It only ever takes upgrades that keep rule 3. */
export class Plan {
  readonly upgrades: PlannedUpgrade[] = [];
  readonly #input: PlannerInput;
  readonly #slots = new Set<string>();
  readonly #open: boolean[];
  readonly #runs: Moves[];
  readonly #moves: Map<number, number>[];

  constructor(input: PlannerInput) {
    this.#input = input;
    this.#open = input.deployments.map((deployment) => isOpen(deployment, input.day));
    this.#runs = input.deployments.map(({ runs }) => new Map(runs.map(({ pkg, release }) => [pkg, release])));
    this.#moves = input.deployments.map(() => new Map());
  }

  get full(): boolean {
    return this.#slots.size >= this.#input.slots;
  }

  /** Whether the plan may still upgrade the package on the deployment. */
  isFree(deployment: number, pkg: number): boolean {
    return this.#open[deployment] && this.#runs[deployment].has(pkg) && !this.#moves[deployment].has(pkg);
  }

  /** Whether rule 3 and the slots allow adding the set. Its packages must be free and its releases newer. */
  allows(deployment: number, added: Moves): boolean {
    let slots = this.#slots.size;
    for (const [pkg, release] of added) if (this.#takesSlot(deployment, pkg, release)) slots++;
    return slots <= this.#input.slots && allowed(this.#input, deployment, new Map([...this.#moves[deployment], ...added]));
  }

  add(deployment: number, added: Moves): void {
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
    const current = this.#runs[deployment].get(pkg)!;
    return this.#input.packages[pkg].releases.flatMap(({ yanked }, release) =>
      release > current && !yanked && !covers[release] ? [release] : [],
    );
  }

  /** The fewest upgrades that may join the plan together and move the package to one of `targets`. */
  setFor(deployment: number, pkg: number, targets: number[]): Moves | null {
    if (targets.length === 0) return null;
    // Most upgrades can go alone, and then there is nothing to search.
    for (const release of targets) {
      const alone = new Map([[pkg, release]]);
      if (this.allows(deployment, alone)) return alone;
    }
    return joiningSet({
      input: this.#input,
      deployment,
      planned: this.#moves[deployment],
      pkg,
      targets,
      free: this.#input.slots - this.#slots.size,
      newSlot: (pkg, release) => this.#takesSlot(deployment, pkg, release),
    });
  }

  #takesSlot(deployment: number, pkg: number, release: number): boolean {
    return !this.#slots.has(slotKey(this.#input, { deployment, pkg, release }));
  }
}
