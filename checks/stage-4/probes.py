#!/usr/bin/env python3
"""Black-box probes for Exposure stage 4. Standard library only, python3.10+.

  probes.py BASE                                   stage 4 probes, then those of stage 3 (s3_...), 2 (s2_...) and 1 (s1_...)
  probes.py BASE --container NAME                  also those that hard-kill and restart the container
  probes.py BASE --stage1 URL --stage2 URL --stage3 URL      also the imports from running frozen services
  probes.py BASE --only s4 | s3 | s2 | s1 | s3_fuzz3,s3_tight_sets [--seed 7 --rounds 5 --steps 600]
  probes.py BASE --only s3_example,s3_plan_fleets3,s3_fuzz3 --exact-baseline     BASE runs with PLANNER=baseline
  probes.py --list
"""
import argparse, importlib.util, os, sys, time, traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import model4
spec = importlib.util.spec_from_file_location("probes3", os.path.join(HERE, "..", "stage-3", "probes.py"))
p3 = sys.modules["probes3"] = importlib.util.module_from_spec(spec); spec.loader.exec_module(p3)
p2, p1, Fail = p3.p2, p3.p1, p3.Fail

PROBES = []


def probe(req, container=False, needs=()):
    def wrap(f):
        PROBES.append((f.__name__, req, container, needs, f)); return f
    return wrap


# -- older probes --------------------------------------------------------------------------------
for name_, req_, c_, needs_, f_ in p3.PROBES:
    old_ = name_[:3] in ("s1_", "s2_"); PROBES.append((name_ if old_ else "s3_" + name_, req_ if old_ else "stage 3, " + req_, c_, needs_, f_))


def main():
    global ARGS
    p = argparse.ArgumentParser(); p.add_argument("base", nargs="?"); p.add_argument("--container"); p.add_argument("--only"); p.add_argument("--list", action="store_true")
    for n in ("--stage1", "--stage2", "--stage3"): p.add_argument(n)
    p.add_argument("--seed", default="1"); p.add_argument("--rounds", type=int, default=6); p.add_argument("--steps", type=int, default=500); p.add_argument("--kills", type=int, default=5); p.add_argument("--exact-baseline", action="store_true")
    ARGS = p1.ARGS = p2.ARGS = p3.ARGS = p.parse_args()
    if ARGS.list:
        for name, req, c, needs, _ in PROBES: print(f"{name:28} {'[container] ' if c else ''}{''.join(f'[{n}] ' for n in needs)}{req}")
        return 0
    if ARGS.exact_baseline: p3.model3.Model = p3.Baseline
    ARGS.base = ARGS.base.rstrip("/"); only = ARGS.only.split(",") if ARGS.only else None; passed, failed, skipped = [], [], []
    unknown = [n for n in only or [] if n not in ("s1", "s2", "s3", "s4") and n not in {x[0] for x in PROBES}]
    if unknown: print(f"no such probe: {unknown}"); return 2
    for name, req, c, needs, f in PROBES:
        kind = name[:2] if name[:3] in ("s1_", "s2_", "s3_") else "s4"
        if only and name not in only and kind not in only: continue
        if c and not ARGS.container or any(not getattr(ARGS, n) for n in needs): skipped.append(name); continue
        t = time.monotonic()
        try: f(); passed.append(name); print(f"PASS  {name} ({time.monotonic() - t:.1f}s)", flush=True)
        except Fail as e: failed.append(name); print(f"FAIL  {name}: requirement {req}\n      {e}", flush=True)
        except Exception as e: failed.append(name); print(f"FAIL  {name}: {type(e).__name__}: {e}\n{traceback.format_exc(limit=-3)}", flush=True)
    print(f"PROBES passed {len(passed)} failed {len(failed)} {failed or ''} skipped {len(skipped)} {skipped or ''}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
