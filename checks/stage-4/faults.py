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

MOVED = {  # older faults whose line reads differently in stage 4: name -> (file, old, new), or None when the fault is gone
}
NEW = []

named = lambda names: ",".join(n if n[:3] in ("ui:", "s1_", "s2_") else "s3_" + n for n in names.split(","))
FAULTS = NEW + [(name, *MOVED.get(name, old), named(probes)) for name, *old, probes in three.FAULTS if MOVED.get(name, old)]


def command(names):
    ui = [n[3:] for n in names.split(",") if n.startswith("ui:")]
    if ui: return [[sys.executable, os.path.join(HERE, "dashboard.py"), "--only", ",".join(ui)]]
    return [[sys.executable, os.path.join(HERE, "probes.py"), "--only", names]]


def fits(stage):
    stale = []
    for i, (name, file, old, new, _) in enumerate(FAULTS):
        text = open(os.path.join(stage, "src", file), encoding="utf-8").read() if os.path.exists(os.path.join(stage, "src", file)) else ""
        for o in [old] if type(old) is str else old:
            if text.count(o) != 1: stale.append(i); print(f"STALE {i} {name}: {file} has it {text.count(o)} times: {o[:120]!r}")
    print(f"FAULTS {len(FAULTS)} stale {len(set(stale))}"); return 1 if stale else 0


if __name__ == "__main__":
    if "--fits" in sys.argv: sys.exit(fits(sys.argv[1]))
    sys.exit(runner.main(FAULTS, command))
