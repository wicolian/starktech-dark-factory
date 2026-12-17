#!/usr/bin/env python3
"""Test the stage 4 probes: plant one fault at a time in a scratch copy of stage-4 and expect the probes to fail.

  <python with Playwright> faults.py STAGE_DIR SCRATCH_DIR --port 20208 --stage1 URL --stage2 URL [--only N,N]
  faults.py STAGE_DIR --fits                       only says which faults no longer find their line

Same runner as checks/stage-1/faults.py. The faults of stage 3 are planted again, with new lines where the code moved.
"""
import importlib.util, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("faults3", os.path.join(HERE, "..", "stage-3", "faults.py"))
three = importlib.util.module_from_spec(spec); spec.loader.exec_module(three)
runner = three.two.one

ECO = "if (ecosystem !== undefined && list[i].advisory.package.ecosystem !== ecosystem) continue;\n      "
ONE = "if (exposures.length === limit) return { exposures, has_more: true };\n      "
PUSH = "exposures.push(exposureView(candidate.id, standing, list[i], day));\n    "
KEPT = three.KEPT

MOVED = {  # older faults whose line reads differently in stage 4: name -> (file, old, new), or None when the fault is gone
    "via kept after a scan": ("views.ts", "let via = viaOfRuns.get(runs);", "let via = viaOfRuns.get(runs) ?? ((globalThis as any).VIA ??= new Map()).get([...runs.keys()].map((p) => p.name).join());\n  if (!via) queueMicrotask(() => (globalThis as any).VIA.set([...runs.keys()].map((p) => p.name).join(), viaOfRuns.get(runs)));"),
    "as_of: exploited only from the next day": ("views.ts", "return exploitedDay !== null && exploitedDay <= day;", "return exploitedDay !== null && exploitedDay < day;"),
    "as_of: overdue as of now": ("state.ts", ("this.day = Math.max(this.day, day);", "overdue: day > fixBy,"), ("this.day = Math.max(this.day, day);\n    (globalThis as any).NOW = this.day;", "overdue: (globalThis as any).NOW > fixBy,")),
    "kept positions miss a release": ("planner-input.ts", "        requires: requires.map(({ package: required, range, from, until }) => ({", "        requires: " + KEPT("requires", "requires.map((r) => ({ ...r }))") + ".map(({ package: required, range, from, until }: any) => ({"),
    "has_more counts other ecosystems": ("views.ts", ECO + ONE, ONE + ECO),
    "kept releases miss a yank": ("planner-input.ts", "        yanked,\n        requires: requires.map", "        yanked: " + KEPT("`${name} ${version}`", "{ yanked }") + ".yanked,\n        requires: requires.map"),
    "kept criticality misses a change": ("planner-input.ts", "      id,\n      criticality,\n      windows,", "      id,\n      criticality: " + KEPT("freezes", "criticality") + ",\n      windows,"),
    "has_more off by one": ("views.ts", ONE + PUSH, PUSH + ONE),
    "advisory published before its package is lost": ("packages.ts", "const pkg = this.#package(body);\n    const { releases } = pkg;", "const pkg = this.#package(body);\n    const { releases } = pkg;\n    if (releases.length === 0) pkg.advisories = [];"),
}
NEW = []

named = lambda names: ",".join(n if n[:3] in ("ui:", "s1_", "s2_") else "s3_" + n for n in names.split(","))
FAULTS = NEW + [(name, *MOVED.get(name, old), named(probes)) for name, *old, probes in three.FAULTS if MOVED.get(name, old)]


def command(names):
    ui = [n[3:] for n in names.split(",") if n.startswith("ui:")]
    if ui: return [[sys.executable, os.path.join(HERE, "dashboard.py"), "--only", ",".join(ui)]]
    return [[sys.executable, os.path.join(HERE, "probes.py"), "--only", names]]


def fits(stage):
    """The runner follows a line that moved to one other file. Here: is there such a file, and is the line unique in it?"""
    src = os.path.join(stage, "src"); stale = []
    texts = {os.path.relpath(os.path.join(d, f), src): open(os.path.join(d, f), encoding="utf-8").read() for d, _, fs in os.walk(src) for f in fs}
    for i, (name, file, old, new, _) in enumerate(FAULTS):
        for o in [old] if type(old) is str else old:
            here = [file] if o in texts.get(file, "") else [f for f, t in texts.items() if o in t]
            if len(here) != 1 or texts[here[0]].count(o) != 1: stale.append(i); print(f"STALE {i} {name}: {file}: found {[(f, texts[f].count(o)) for f in here]}: {o[:150]!r}")
            elif here != [file]: print(f"moved {i} {name}: {file} -> {here[0]}")
    print(f"FAULTS {len(FAULTS)} stale {len(set(stale))}"); return 1 if stale else 0


if __name__ == "__main__":
    if "--fits" in sys.argv: sys.exit(fits(sys.argv[1]))
    sys.exit(runner.main(FAULTS, command))
