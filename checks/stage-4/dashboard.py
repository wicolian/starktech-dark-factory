#!/usr/bin/env python3
"""Browser probes for stage 4: every dashboard probe of stages 2 and 3, and accepted risk.

  <python with Playwright> dashboard.py http://127.0.0.1:20200 [--only brought_in] [--shots DIR]
"""
import importlib.util, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("dashboard3", os.path.join(HERE, "..", "stage-3", "dashboard.py"))
three = importlib.util.module_from_spec(spec); spec.loader.exec_module(three)
two = three.two
from probes import FEED, OPS, adv, call, eq, exps, ok, release, reset, scan, world   # stage 2's, on the path dashboard2 set


def post(path, tok, body): ok(call("POST", path, tok, body), 201 if path == "/acceptances" else 200, f"setup: {path}")


@two.probe("accepted risk, amendments, withdrawals and late scans: rows, states and the summary as the API has them, also after a refresh; an accepted exposure is not overdue")
def accepted():
    reset(world(deployments=[{"deployment_id": x, "team_id": "t1", "criticality": 3, "windows": [0]} for x in ("d1", "d2", "d3")])); ok(release("wren", "libz", "1.0.0"), 201, "setup"); ok(release("plain", "tick", "1.0.0"), 201, "setup")
    for a in ("A1", "A2", "A3"): ok(adv(a, "wren", "libz", (None, None), sev=95), 201, "setup")
    for d in ("d1", "d2"): ok(scan(d, [("wren", "libz", "1.0.0")], 1), 200, "setup")
    post("/acceptances", OPS, {"deployment_id": "d1", "advisory_id": "A1", "until": 40, "day": 2}); post("/acceptances", OPS, {"deployment_id": "d1", "advisory_id": "A2", "until": 20, "day": 2}); post("/acceptances", OPS, {"deployment_id": "d2", "advisory_id": "A2", "until": 40, "day": 2}); post("/advisories/A2/exploited", FEED, {"day": 20, "since": 3})
    states = {f"{e['deployment_id']}/{e['advisory_id']}": (e["overdue"], e["accepted_until"]) for e in exps()["exposures"]}; eq([states[x] for x in ("d1/A1", "d1/A2", "d1/A3", "d2/A1")], [(False, 40), (False, 20), (True, None), (True, None)], "setup")
    for w, h in ((375, 667), (1280, 800)):
        s = two.Screen(w, h); s.open(); s.shows(f"accepted exposures at {w} px"); wide = s.page.evaluate("document.documentElement.scrollWidth - window.innerWidth"); eq(wide <= 0, True, f"Dashboard: {w} px scrolls sideways by {wide}")
        if two.ARGS.shots: os.makedirs(two.ARGS.shots, exist_ok=True); s.page.screenshot(path=f"{two.ARGS.shots}/accepted-{w}.png", full_page=True)
        if w == 375: s.done("accepted risk")
    post("/advisories/A1/amendments", FEED, {"day": 21, "severity": 10}); s.refresh(); s.shows("after an acceptance ran out and an amendment")
    ok(scan("d3", [("wren", "libz", "1.0.0")], 8), 200, "late"); post("/advisories/A3/withdrawal", FEED, {"day": 21}); s.refresh(); s.shows("after a late scan and a withdrawal"); s.done("accepted risk")


if __name__ == "__main__": sys.exit(two.main())
