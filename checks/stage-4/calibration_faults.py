#!/usr/bin/env python3
"""Small faults in what the planner learns, each against calibration.ts: calibration_faults.py STAGE_DIR NEW_SCRATCH_DIR"""
import subprocess, shutil, sys, os
stage, w = sys.argv[1:]; c = 0; CHECK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "calibration.ts"); os.mkdir(w)
F = [("carried-out.ts", "older.shownDay = older.seenDay = null;", "older.seenDay = older.seenDay;", "repeats counted as done"),
     ("carried-out.ts", "if (!daysWithScans.has(of.day)) continue;", "", "a silent day counts against the teams"),
     ("carried-out.ts", "until - after > LATEST_SCAN ? until - after : upTo[until - firstDay] - upTo[after - firstDay]", "until - after", "silent days count as days a scan should have come"),
     ("carried-out.ts", "const LATEST_SCAN = 14;", "const LATEST_SCAN = 0;", "all days count from the first"),
     ("carried-out.ts", "lastScanDay > day", "lastScanDay >= day", "a scan of the plan's own day answers it"),
     ("stops.ts", "fromStopped = resume * going + (1 - resume) * gone", "fromStopped = (1 - resume) * going + resume * gone", "stops end at once"),
     ("carried-out.ts", "day.stopped *= SHOWN_THOUGH_STOPPED", "day.stopped *= 1", "an upgrade shown says nothing about a stop")]
print("unchanged:", subprocess.run(["node", CHECK, stage], capture_output=True, text=True).stdout.splitlines()[-1])
for i, (f, a, b, name) in enumerate(F):
    d = f"{w}/{i}"; shutil.copytree(stage, d); p = f"{d}/src/planner/{f}"; s = open(p).read()
    if s.count(a) != 1: print("STALE", name, s.count(a)); continue
    open(p, "w").write(s.replace(a, b)); r = subprocess.run(["node", CHECK, d], capture_output=True, text=True); c += r.returncode != 0
    print("CAUGHT" if r.returncode else "MISSED", name, (r.stdout or r.stderr).splitlines()[-1][:80], flush=True)
print("planted", len(F), "caught", c)
sys.exit(c != len(F))
