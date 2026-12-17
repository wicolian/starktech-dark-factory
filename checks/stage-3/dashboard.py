#!/usr/bin/env python3
"""Browser probes for stage 3: every stage 2 dashboard probe, and rows of packages that others bring in.

  <python with Playwright> dashboard.py http://127.0.0.1:20200 [--only brought_in] [--shots DIR]

The requirements do not ask the dashboard for `via`. What it shows of it has to be right, and must not break the row.
"""
import importlib.util, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("dashboard2", os.path.join(HERE, "..", "stage-2", "dashboard.py"))
two = importlib.util.module_from_spec(spec); spec.loader.exec_module(two)
from probes import FEED, Fail, adv, call, eq, exps, ok, reset, scan, world   # stage 2's, on the path dashboard2 set


def needs(p, v, *others):
    ok(call("POST", "/releases", FEED, {"ecosystem": "wren", "package": p, "version": v, "day": 0, "requires": [{"package": o, "range": {"introduced": None, "fixed": None}} for o in others]}), 201, "setup")


@two.probe("rows of packages that others bring in: every cell still as the API has it; what is shown of `via` is right; 30 long names fit 375 px")
def brought_in():
    reset(world(deployments=[{"deployment_id": x, "team_id": "t1", "criticality": 3, "windows": [0]} for x in ("d1", "d2")]))
    long = [f"{i:02}" + "n" * 62 for i in range(27)]
    needs("libz", "1.0.0"); needs("api", "1.0.0", "libz"); needs("zeta", "1.0.0", "api"); needs("ring-a", "1.0.0", "ring-b"); needs("ring-b", "1.0.0", "ring-a"); needs("alone", "1.0.0")
    for n in long: needs(n, "1.0.0", "api")
    for i, p in (("A-libz", "libz"), ("A-ring", "ring-a"), ("A-alone", "alone"), ("A-api", "api")): ok(adv(i, "wren", p, (None, None)), 201, "setup")
    ok(scan("d1", [("wren", p, "1.0.0") for p in ("libz", "api", "zeta", "ring-a", "ring-b", "alone")]), 200, "setup"); ok(scan("d2", [("wren", p, "1.0.0") for p in ("libz", "api", *long)]), 200, "setup")
    via = {f"exposure-{e['deployment_id']}/{e['advisory_id']}": e["via"] for e in exps()["exposures"]}
    eq([via["exposure-d1/A-libz"], via["exposure-d1/A-ring"], via["exposure-d1/A-alone"], len(via["exposure-d2/A-libz"])], [["zeta"], [], ["alone"], 27], "setup: via")
    for w, h in ((375, 667), (1280, 800)):
        s = two.Screen(w, h); s.open(); s.shows(f"rows with via at {w} px"); wide = s.page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        eq(wide <= 0, True, f"Dashboard: {w} px with long names in `via` scrolls sideways by {wide}")
        if "zeta" in s.text("exposure-d1/A-libz"):        # the page shows `via`: then all of it, and nothing else
            for row, names in via.items():
                text = s.text(row).replace("\u200b", ""); want = [n for n in names if n != row.split("/A-")[1]]
                if [n for n in want if n not in text]: raise Fail(f"Dashboard: {row} at {w} px leaves out a package of via {names}: {text!r}"[:600])
                if not names or names == [row.split("/A-")[1]]: eq([n for n in ("zeta", "ring-b", *long) if n in text], [], f"Dashboard: {row} names a package that does not bring it in")
        if two.ARGS.shots: os.makedirs(two.ARGS.shots, exist_ok=True); s.page.screenshot(path=f"{two.ARGS.shots}/via-{w}.png", full_page=True)
        s.done(f"via at {w} px")


if __name__ == "__main__": sys.exit(two.main())
