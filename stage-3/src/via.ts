/**
 * For each package a deployment runs, the top-level packages that bring it in. `requires` holds
 * every running package, in package order, with the packages its version requires; those that do
 * not run are passed over. A package is top-level when no other one requires it, and it brings
 * itself in. Names come in package order. A circle that no top-level package reaches gets none.
 */
export function topLevelOf<T>(requires: ReadonlyMap<T, readonly T[]>): Map<T, T[]> {
  const required = new Set<T>();
  for (const [pkg, names] of requires) for (const name of names) if (name !== pkg) required.add(name);

  const via = new Map<T, T[]>();
  for (const pkg of requires.keys()) via.set(pkg, []);
  for (const top of requires.keys()) {
    if (required.has(top)) continue;
    const reached = new Set([top]);
    for (const pkg of reached) { // the set grows while it is walked
      const names = via.get(pkg);
      if (!names) continue; // it does not run
      names.push(top);
      for (const name of requires.get(pkg)!) reached.add(name);
    }
  }
  return via;
}
