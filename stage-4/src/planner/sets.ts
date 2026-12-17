import { AnySetSearch } from './any-set.ts';
import { fewestFirst } from './fewest.ts';
import { installedFrom, type Installed, type Query, type Steps } from './installed.ts';
import { LIMITS } from './limits.ts';
import { allowed, kept, type Moves, type Packages } from './requirements.ts';

/**
 * Finds upgrades of one deployment that must go together. It keeps what it works out, and that is
 * right only while one plan grows. So every plan has a search of its own.
 */
export class SetSearch {
  readonly #packages: Packages;
  readonly #limits: typeof LIMITS.fill;
  /** The steps left to all searches for the fewest. */
  readonly #fewest: Steps;
  readonly #any: AnySetSearch;
  readonly #installed = new Map<Moves, Installed>();
  /** The same by what runs. */
  readonly #byText = new Map<string, Installed>();

  constructor(packages: Packages, limits = LIMITS.fill) {
    this.#packages = packages;
    this.#limits = limits;
    this.#fewest = { left: limits.fewestSteps };
    this.#any = new AnySetSearch(limits.anySteps);
  }

  /**
   * The set with the fewest upgrades, then with the earliest target. Null when no set may join.
   * When the fewest take too long to find, it is any set that may join.
   */
  joiningSet(query: Query): Moves | null {
    for (const release of query.targets) if (this.#mayGoAlone(query, release)) return new Map([[query.pkg, release]]);
    const installed = this.#installedFor(query.runs);
    if (this.#any.knownNone(installed, query)) return null;
    const steps = { left: Math.min(this.#limits.fewestStepsEach, this.#fewest.left) };
    const before = steps.left;
    let found: Moves | null = null;
    for (found of fewestFirst(installed, query, true, steps)) break;
    this.#fewest.left -= before - steps.left;
    return found ?? (steps.left > 0 ? null : this.anySet(query));
  }

  /**
   * Every set that may join and has no upgrade it could do without: fewest upgrades first, then in
   * the order of the targets. It ends early once the steps are used up.
   */
  joiningSets(query: Query, steps: Steps): Iterable<Moves> {
    const { pkg, targets } = query;
    if (targets.every((release) => this.#mayGoAlone(query, release))) return targets.map((release) => new Map([[pkg, release]]));
    return fewestFirst(this.#installedFor(query.runs), query, false, steps);
  }

  /** A set of any size. Null when none may join, or when the steps for it are used up. */
  anySet(query: Query): Moves | null {
    return this.#any.find(this.#installedFor(query.runs), query);
  }

  /** Most upgrades need no other, and then there is nothing to search. */
  #mayGoAlone({ runs, planned, pkg, free, newSlot }: Query, release: number): boolean {
    if (planned.has(pkg) || !(release > runs.get(pkg)!) || this.#packages[pkg].releases[release]?.yanked !== false) return false;
    if (free < 1 && newSlot(pkg, release)) return false;
    return allowed(this.#packages, runs, new Map([...planned, [pkg, release]]));
  }

  #installedFor(runs: Moves): Installed {
    return kept(this.#installed, runs, () => {
      const text = Array.from(runs, ([pkg, release]) => `${pkg}/${release}`).join(' ');
      return kept(this.#byText, text, () => installedFrom(this.#packages, runs));
    });
  }
}
