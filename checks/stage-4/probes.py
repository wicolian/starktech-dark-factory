#!/usr/bin/env python3
"""Black-box probes for Exposure stage 4. Standard library only, python3.10+.

  probes.py BASE                                   stage 4 probes, then those of stage 3 (s3_...), 2 (s2_...) and 1 (s1_...)
  probes.py BASE --container NAME                  also those that hard-kill and restart the container
  probes.py BASE --stage1 URL --stage2 URL --stage3 URL      also the imports from running frozen services
  probes.py BASE --only s4 | s3 | s2 | s1 | s3_fuzz3,s3_tight_sets [--seed 7 --rounds 5 --steps 600]
  probes.py BASE --only s3_example,s3_plan_fleets3,s3_fuzz3 --exact-baseline     BASE runs with PLANNER=baseline
  probes.py --list
"""
import argparse, copy, fcntl, importlib.util, json, os, random, sys, time, traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import model4
spec = importlib.util.spec_from_file_location("probes3", os.path.join(HERE, "..", "stage-3", "probes.py"))
p3 = sys.modules["probes3"] = importlib.util.module_from_spec(spec); spec.loader.exec_module(p3)
p2, p1, model3 = p3.p2, p3.p1, p3.model3
from probes3 import (ECOS, FEED, SCAN, OPS, T1, T2, ONE, TWO, SAME, Fail, Q, R, P, V, j, eq, err, ok, world, reset, flag, change, plan, exps, pairs, export, imp, mutations, together, stepper,
                     hard_restart, yank, adv, scan, fleet, rand_version, rand_ranges, respell, release, rel, get, summary, dep, via, rand_system)

PROBES = []
call = p1.call
p1.LATE = True


def probe(req, container=False, needs=()):
    def wrap(f):
        PROBES.append((f.__name__, req, container, needs, f)); return f
    return wrap


def post(path, tok, body, **k): return call("POST", path, tok, body, **k)
def amend(a, day, *ranges, sev=None, tok=FEED, **k):
    return post(f"/advisories/{a}/amendments", tok, dict({"day": day}, **({"ranges": R(*ranges)} if ranges else {}), **({"severity": sev} if sev is not None else {})), **k)
def withdraw(a, day, tok=FEED, **k): return post(f"/advisories/{a}/withdrawal", tok, {"day": day}, **k)
def since(a, day, s, **k): return post(f"/advisories/{a}/exploited", FEED, {"day": day, "since": s}, **k)
def accept(d, a, until, day, tok=OPS, **k): return post("/acceptances", tok, {"deployment_id": d, "advisory_id": a, "until": until, "day": day}, **k)
def freeze(d, a, b, day): return p2.freeze(d, a, b, day)
def record(a): return ok(get(f"/advisories/{a}"), 200, f"GET /advisories/{a}")["advisory"]
def rows(**q): return {f"{x['deployment_id']}/{x['advisory_id']}": x for x in exps(limit=500, **q)["exposures"]}
def brief(**q): return {k: (x["version"], x["opened_day"], x["fix_by"], x["exploited"], x["overdue"], x["accepted_until"]) for k, x in rows(**q).items()}
def opened(**q): return {k: x["opened_day"] for k, x in rows(**q).items()}
def S(day, *xs, risk): return {"day": day, "open_exposures": xs[0], "overdue": xs[1], "exploited_open": xs[2], "risk": risk}
def L(v): return ("wren", "lib", v)


def base(*scans):
    """lib 1.0.0 to 4.0.0 in wren; advisory A (before 2.0.0, severity 75) from day 0."""
    reset(world(deployments=[{"deployment_id": d, "team_id": t, "criticality": c, "windows": list(range(7))} for d, t, c in (("d1", "t1", 2), ("d2", "t2", 3), ("d10", "t1", 1))]))
    for v in ("1.0.0", "1.5.0", "2.0.0", "3.0.0", "4.0.0"): rel(*L(v))
    ok(adv("A", "wren", "lib", (None, "2.0.0")), 201, "setup")
    for d, v, day in scans: ok(scan(d, [L(v)] if v else [], day), 200, "setup")


def tick(day, n=[0]):
    """An accepted request that only moves the highest accepted day."""
    n[0] += 1; rel("plain", "tick", f"{n[0]}.0.{day}", day=day)


# -- amendments and withdrawals ------------------------------------------------------------------
@probe("Amendments and withdrawals: records, what each request changes, 409 withdrawn")
def amend_record():
    base(("d1", "1.0.0", 1)); tick(2)
    was = {"advisory_id": "A", "ecosystem": "wren", "package": "lib", "ranges": R((None, "2.0.0")), "severity": 75, "likelihood": 5, "published_day": 0, "exploited_day": None, "amended_day": None, "withdrawn_day": None}
    eq(record("A"), was, "the record always carries amended_day and withdrawn_day"); eq(ok(adv("B", "wren", "lib", (None, None), day=2), 201, "adv")["advisory"], dict(was, advisory_id="B", ranges=R((None, None)), published_day=2), "the answer of a publication")
    for day, rs, sev, new in ((3, [("1.2.0", "3.0.0"), (None, "1.0.0+x")], None, {"ranges": R(("1.2.0", "3.0.0"), (None, "1.0.0+x"))}), (4, [], 0, {"severity": 0}), (4, [(None, None)], 100, {"ranges": R((None, None)), "severity": 100}), (6, [], 100, {})):
        was = dict(was, **new, amended_day=day); eq(amend("A", day, *rs, sev=sev), (200, {"advisory": was}), f"an amendment on day {day}: the new values, the others stay"); eq(record("A"), was, "the record after it")
    eq(flag("A", 7), (200, {"advisory": dict(was, exploited_day=7)}), "section 7: a flag beside an amendment"); was = dict(was, exploited_day=7, severity=10, amended_day=8)
    eq(amend("A", 8, sev=10), (200, {"advisory": was}), "an amendment of a flagged advisory"); eq(brief(), {"d1/A": ("1.0.0", 4, 184, True, False, None), "d1/B": ("1.0.0", 2, 32, False, False, None)}, "exposures after it")
    was["withdrawn_day"] = 9; eq(withdraw("A", 9), (200, {"advisory": was}), "a withdrawal"); eq(record("A"), was, "the record after it"); eq(list(rows()), ["d1/B"], "a withdrawn advisory exposes nothing")
    for what, f in (("amending", lambda d: amend("A", d, sev=5)), ("withdrawing", lambda d: withdraw("A", d)), ("flagging", lambda d: flag("A", d)), ("flagging with since", lambda d: since("A", d, 0))):
        err(f(9), 409, "withdrawn", f"{what} a withdrawn advisory"); err(f(8), 409, "stale_time", f"section 4: stale_time first, {what}")
    ok(withdraw("B", 9), 200, "withdrawal of a flagless one"); err(flag("B", 9), 409, "withdrawn", "flagging a withdrawn advisory"); eq(record("B")["exploited_day"], None, "refused"); err(adv("A", "wren", "lib", (None, None), day=9), 409, "already_exists", "section 7: the id stays taken")
    eq(summary(), S(9, 0, 0, 0, risk=0), "the summary after both are withdrawn"); eq(summary(as_of=8), S(8, 2, 0, 1, risk=2 * 10 * 10 + 2 * 75), "and the day before"); ok(scan("d1", [L("1.0.0")], 10), 200, "scan"); eq(rows(), {}, "also for a later scan")


@probe("Amendments, withdrawals, flags with since, acceptances: bodies, callers, ids, order of checks")
def new_bodies():
    base(("d1", "1.0.0", 1), ("d2", "1.0.0", 1)); ok(adv("H", "heron", "x", (None, None), day=1), 201, "setup"); rel(*L("5.0.0"), day=20, key="used"); ok(change("d1", 20, criticality=2, key="used"), 200, "setup"); before = [summary(), rows(), record("A"), record("H")]
    ranges = [None, {}, [], "x", [None], [{}], [{"introduced": None}], [{"introduced": "2.0.0", "fixed": "1.0.0"}], [{"introduced": "1.0.0", "fixed": "1.0.0+a"}], [{"introduced": "1.0", "fixed": None}], [{"introduced": None, "fixed": None, "x": 1}], R(*[(None, None)] * 11)]
    paths = {"/advisories/A/amendments": (FEED, {"day": 20, "ranges": R((None, "3.0.0")), "severity": 50}, [{"severity": x} for x in (None, -1, 101, "5", 5.5, True, [])] + [{"ranges": x} for x in ranges]),
             "/advisories/A/withdrawal": (FEED, {"day": 20}, [{"severity": 5}, {"reason": "x"}, {"since": 3}]),
             "/advisories/A/exploited": (FEED, {"day": 20, "since": 10}, [{"since": x} for x in (None, -1, 21, "5", 5.5, True, [])] + [{"until": 30}]),
             "/acceptances": (OPS, {"deployment_id": "d1", "advisory_id": "A", "until": 25, "day": 20}, [{"until": x} for x in (None, 19, -1, "30", 30.5, True)] + [{"deployment_id": x} for x in (None, 1, [], "")] + [{"advisory_id": x} for x in (None, 1, [], "")] + [{"from": 20}])}
    for path, (tok, good, wrong) in paths.items():
        for t in (None, "nope"): err(call("POST", path, t, raw=b"{"), 401, "unauthenticated", f"section 4: token first, POST {path}")
        for t in {FEED, SCAN, OPS, T1} - {tok} - ({T1} if path == "/acceptances" else set()): err(call("POST", path, t, raw=b"{", key=None), 403, "forbidden", f"section 4: POST {path} as {t}")
        for x in [{"day": d} for d in (None, -1, "20", 20.5, True)] + wrong + [{"zz": 1}]: V(post(path, tok, dict(good, **x)), f"POST {path} with {j(x)[:200]}")
        for k in good:
            if k in ("ranges", "severity", "since"): continue
            V(post(path, tok, {a: b for a, b in good.items() if a != k}), f"POST {path} without {k}")
        for raw in (b"", b"{", b"[]", b"null", b"3"): V(call("POST", path, tok, raw=raw), f"POST {path}, body {raw!r}")
        V(post(path, tok, good, key=None), f"section 12: POST {path} without a key"); V(post(path, tok, good, key="k" * 201), f"section 12: POST {path}, key of 201 characters")
        V(post(path, tok, dict(good, day=-1), key="used"), f"section 4: body before a repeated key, POST {path}"); err(post(path, tok, dict(good, day=1, **({"since": 0} if "since" in good else {})), key="used"), 409, "idempotency_key_reuse", f"section 4: repeated key before stale_time, POST {path}")
        err(post(path, tok, dict(good, day=19)), 409, "stale_time", f"section 3: POST {path} on an earlier day")
        if path.startswith("/adv"):
            p = path.replace("/A/", "/ZZ/"); err(call("POST", p, tok, raw=b"{", key=None), 404, "not_found", f"section 4: the id in the path before the body, {p}"); err(call("POST", p, OPS, raw=b"{"), 403, "forbidden", f"section 4: permission before the id, {p}")
    V(amend("A", 20), "an amendment with only a day"); V(amend("H", 20, ("1.0.0-rc.1", None)), "ranges of an amendment are in the ecosystem of the advisory"); V(amend("H", 20, ("1.0", "1")), "ranges of an amendment are in the ecosystem's order")
    for d, t in (("zz", OPS), ("zz", T1), ("d2", T1), ("d1", T2)):
        err(accept(d, "A", 30, 20, t), 404, "not_found", f"an unknown deployment or another team's, {d}"); err(accept(d, "ZZ", 30, 20, t), 404, "not_found", f"the deployment before the advisory, {d}"); err(accept(d, "A", 30, 19, t), 409, "stale_time", "section 4: stale_time before the state")
    for d, a in (("d1", "ZZ"), ("d1", "H"), ("d10", "A")): err(accept(d, a, 30, 20), 409, "not_exposed", f"no open exposure of {d} to {a}")
    eq([summary(), rows(), record("A"), record("H")], before, "section 4: refused requests change nothing"); eq(ok(amend("H", 20, ("1.dev1", "1!0")), 200, "heron versions")["advisory"]["ranges"], R(("1.dev1", "1!0")), "the ranges as sent")
    ok(accept("d2", "A", 20, 20, T2), 201, "a team accepts for its own"); ok(accept("d1", "A", 20, 20, T1), 201, "a team accepts for its own")


# -- exploits found late -------------------------------------------------------------------------
@probe("Exploits found late: since, before_publication, exploited_day, what past days show")
def since_cases():
    base(("d1", "1.0.0", 1)); ok(adv("B", "wren", "lib", (None, None), sev=40, day=4), 201, "adv"); ok(adv("C", "wren", "lib", (None, None), sev=10, day=4), 201, "adv"); ok(adv("D", "wren", "lib", (None, None), sev=10, day=4), 201, "adv"); tick(30)
    risk = lambda d, x: 2 * sum(s * (10 if f is not None and f <= d else 1) * (5 if d > o + n else 1) for a, o, s, n, f in x if o <= d)
    err(since("B", 30, 3), 409, "before_publication", "a since before the publication"); eq(record("B")["exploited_day"], None, "refused"); V(since("B", 30, 31), "a since after the flag's day"); err(since("B", 29, 5), 409, "stale_time", "section 3"); V(since("B", 29, 30), "section 4: the body first")
    eq(ok(since("B", 30, 24), 200, "since")["advisory"]["exploited_day"], 24, "exploited_day becomes since"); eq(ok(since("C", 30, 4), 200, "since the publication")["advisory"]["exploited_day"], 4, "since the day of publication")
    eq(ok(since("A", 30, 0), 200, "since 0")["advisory"]["exploited_day"], 0, "since 0"); eq(ok(since("D", 31, 31), 200, "since the day itself")["advisory"]["exploited_day"], 31, "since the flag's own day")
    for a in "ABCD": err(since(a, 31, 31), 409, "already_exploited", f"section 7: {a} is flagged"); err(flag(a, 31), 409, "already_exploited", f"section 7: {a} is flagged")
    hist = [("A", 1, 75, 30, 0), ("B", 4, 40, 90, 24), ("C", 4, 10, 180, 4), ("D", 4, 10, 180, 31)]
    for d in (0, 1, 3, 4, 5, 23, 24, 25, 30, 31):
        eq({k: x["exploited"] for k, x in rows(as_of=d).items()}, {f"d1/{a}": f <= d for a, o, _, _, f in hist if o <= d}, f"section 9, Reading the past: exploited as of day {d}"); eq(summary(as_of=d)["risk"], risk(d, hist), f"section 11: risk of day {d}")
    for k in (30, 31): eq([x["exploited"] for x in rows(as_of=25, known=k).values()], [True, True, True, False], f"known {k}: a flag counts from the day it was accepted")
    tick(32); ok(adv("E", "wren", "lib", (None, None), day=32), 201, "adv"); ok(since("E", 40, 33), 200, "since"); eq([rows(as_of=35)["d1/E"]["exploited"], rows(as_of=35, known=39)["d1/E"]["exploited"], rows(as_of=35, known=40)["d1/E"]["exploited"]], [True, False, True], "Reading what was known: before and after the late flag")


# -- exposures over time -------------------------------------------------------------------------
@probe("Exposures over time: amendments and withdrawals open and close, severity moves fix_by, the past keeps its own values")
def moments():
    base(("d1", "1.0.0", 1), ("d2", "3.0.0", 2))
    ok(amend("A", 5, sev=95), 200, "x"); eq(brief(), {"d1/A": ("1.0.0", 1, 8, False, False, None)}, "a new severity moves fix_by, opened_day stays")
    ok(amend("A", 10, ("1.5.0", None)), 200, "x"); eq(brief(), {"d2/A": ("3.0.0", 10, 17, False, False, None)}, "ranges that no longer hold close, new ones open on the day of the amendment")
    ok(amend("A", 12, (None, None), sev=40), 200, "x"); eq(brief(), {"d1/A": ("1.0.0", 12, 102, False, False, None), "d2/A": ("3.0.0", 10, 100, False, False, None)}, "ranges and severity at once: an exposure that goes on keeps its first day")
    ok(amend("A", 14, ("3.0.0", None)), 200, "x"); ok(amend("A", 14, (None, None)), 200, "x"); eq(opened(), {"d1/A": 14, "d2/A": 10}, "closed and open again on one day: a new exposure, opened that day")
    ok(amend("A", 20, sev=90), 200, "x"); eq(brief()["d1/A"], ("1.0.0", 14, 21, False, False, None), "severity 90"); ok(withdraw("A", 22), 200, "x"); eq(rows(), {}, "withdrawn"); tick(25)
    want = {0: {}, 1: {"d1/A": ("1.0.0", 1, 31, False, False, None)}, 4: {"d1/A": ("1.0.0", 1, 31, False, False, None)}, 5: {"d1/A": ("1.0.0", 1, 8, False, False, None)}, 8: {"d1/A": ("1.0.0", 1, 8, False, False, None)}, 9: {"d1/A": ("1.0.0", 1, 8, False, True, None)},
            10: {"d2/A": ("3.0.0", 10, 17, False, False, None)}, 12: {"d1/A": ("1.0.0", 12, 102, False, False, None), "d2/A": ("3.0.0", 10, 100, False, False, None)}, 19: {"d1/A": ("1.0.0", 14, 104, False, False, None), "d2/A": ("3.0.0", 10, 100, False, False, None)},
            20: {"d1/A": ("1.0.0", 14, 21, False, False, None), "d2/A": ("3.0.0", 10, 17, False, True, None)}, 21: {"d1/A": ("1.0.0", 14, 21, False, False, None), "d2/A": ("3.0.0", 10, 17, False, True, None)}, 22: {}, 25: {}}
    for d, w in want.items(): eq(brief(as_of=d), w, f"rule 5, Reading the past: the severity and ranges of day {d}"); eq(brief(as_of=d, known=max(d, 24)), w, f"the same as known on day {max(d, 24)}")
    eq([summary(as_of=d)["risk"] for d in (4, 5, 9, 19, 20)], [150, 190, 950, 2 * 40 + 3 * 40, 2 * 90 + 3 * 90 * 5], "section 11: the weight has the severity of the day")


@probe("Exposures over time: within one day, scans, publications and amendments count in the order of acceptance")
def same_day():
    base(); ok(scan("d1", [L("1.0.0")], 3), 200, "x"); ok(scan("d1", [L("2.0.0")], 3), 200, "x"); ok(scan("d1", [L("1.5.0")], 3), 200, "x"); ok(scan("d2", [L("1.0.0")], 3), 200, "x"); ok(scan("d1", [L("1.0.0")], 5), 200, "x"); eq(opened(), {"d1/A": 3, "d2/A": 3}, "section 9")
    ok(scan("d2", [], 8), 200, "x"); ok(scan("d2", [L("1.0.0")], 8), 200, "x"); eq(opened(), {"d1/A": 3, "d2/A": 8}, "closed and opened within day 8: the day of its first moment is 8")
    ok(scan("d1", [], 6), 200, "late"); eq(opened(), {"d2/A": 8}, "a late scan that is the deployment's last one")
    ok(scan("d1", [L("1.0.0")], 5), 200, "late, after the scan of day 5"); eq([opened(), opened(as_of=5)], [{"d2/A": 8}, {"d1/A": 3, "d2/A": 3}], "a second scan of day 5 comes after the first, before day 6")
    ok(scan("d1", [], 5), 200, "late"); ok(scan("d1", [L("1.0.0")], 5), 200, "late"); eq(opened(as_of=5)["d1/A"], 5, "late scans of one day: in the order of acceptance, closed and open again on day 5")
    base(); ok(scan("d1", [L("1.0.0")], 2), 200, "x"); ok(amend("A", 4, ("2.0.0", None)), 200, "x"); ok(scan("d1", [L("3.0.0")], 4), 200, "x"); eq(opened(), {"d1/A": 4}, "x"); ok(scan("d1", [L("1.0.0")], 4), 200, "x"); ok(amend("A", 4, (None, None)), 200, "x"); eq(opened(), {"d1/A": 4}, "x"); tick(6)
    ok(amend("A", 6, ("2.0.0", None)), 200, "x"); ok(scan("d1", [L("3.0.0")], 4), 200, "late scan of day 4, after the amendment of day 4"); eq([opened(), opened(as_of=4), opened(as_of=2)], [{"d1/A": 4}, {"d1/A": 4}, {"d1/A": 2}], "moments: day, then order of acceptance")
    ok(scan("d1", [L("3.0.0")], 3), 200, "late scan of day 3, before the amendment of day 4 that covers it"); eq([opened(as_of=3), opened(as_of=4), opened()], [{}, {"d1/A": 4}, {"d1/A": 4}], "an exposure that opens by an amendment on day 4")
    base(("d1", "1.0.0", 2), ("d2", "1.0.0", 2)); ok(scan("d2", [L("1.5.0")], 6), 200, "before the amendment"); ok(amend("A", 6, ("1.5.0", "2.0.0")), 200, "x"); ok(scan("d1", [L("1.5.0")], 6), 200, "after the amendment"); tick(8); eq(opened(), {"d1/A": 6, "d2/A": 2}, "a scan before and one after an amendment of the same day")
    for d in ("d1", "d2"): ok(scan(d, [L("1.0.0")], 4), 200, "late, changes nothing")
    eq([opened(), opened(as_of=6), opened(as_of=5)], [{"d1/A": 6, "d2/A": 2}] * 2 + [{"d1/A": 2, "d2/A": 2}], "the order within day 6 stays when a late scan comes before it")


# -- late scans ----------------------------------------------------------------------------------
@probe("Late scans: 14 days back and no further, only scans, the highest day stays, last_scan_day is the highest scan's")
def late_edge():
    base(("d1", "1.0.0", 1)); tick(30)
    err(scan("d2", [L("1.0.0")], 15), 409, "stale_time", "15 lower than the highest day"); err(scan("d2", [("wren", "none", "1.0.0")], 15), 409, "stale_time", "section 4: stale_time before unknown_release"); err(scan("d2", [("wren", "none", "1.0.0")], 16), 409, "unknown_release", "section 8 for a late scan")
    d = ok(scan("d2", [L("1.0.0")], 16), 200, "14 lower than the highest day")["deployment"]; eq([d["last_scan_day"], d["packages"]], [16, P(L("1.0.0"))], "the answer of a late scan"); eq(summary()["day"], 30, "section 3: a late scan does not change the highest accepted day"); eq(opened(), {"d1/A": 1, "d2/A": 16}, "opened on the scan's day")
    err(scan("d2", [L("1.0.0")], 15), 409, "stale_time", "still 15 lower"); err(scan("d1", [], 0), 409, "stale_time", "30 lower")
    for what, f in (("release", lambda: release("plain", "zz", "1.0.0", day=29)), ("yank", lambda: yank("wren", "lib", "4.0.0", 29)), ("advisory", lambda: adv("N", "wren", "lib", (None, None), day=29)), ("flag", lambda: flag("A", 29)), ("amendment", lambda: amend("A", 29, sev=3)), ("withdrawal", lambda: withdraw("A", 29)),
                    ("change", lambda: change("d1", 29, criticality=5)), ("freeze", lambda: freeze("d1", 30, 31, 29)), ("plan", lambda: plan(29, 3)), ("acceptance", lambda: accept("d1", "A", 40, 29)), ("token", lambda: post("/tokens", OPS, {"role": "feed", "token": "new", "day": 29}))): err(f(), 409, "stale_time", f"every other request keeps section 3's rule: {what}")
    ok(scan("d2", [L("3.0.0")], 20), 200, "x"); d = ok(scan("d2", [L("1.5.0")], 18), 200, "x")["deployment"]; eq([d["last_scan_day"], d["packages"]], [20, P(L("3.0.0"))], "a scan below another changes what runs only until the later one"); eq(dep("d2"), d, "section 8")
    for day, v, last in ((15, None, None), (16, "1.0.0", 16), (17, "1.0.0", 16), (18, "1.5.0", 18), (19, "1.5.0", 18), (20, "3.0.0", 20), (30, "3.0.0", 20)): x = dep("d2", as_of=day); eq([x["packages"], x["last_scan_day"]], [P(L(v)) if v else [], last], f"Reading the past: what d2 ran on day {day}, as known now")
    ok(scan("d2", [L("1.0.0")], 20), 200, "x"); eq([dep("d2")["packages"], opened()["d2/A"]], [P(L("1.0.0")), 20], "a late scan of the same day as the last comes after it"); ok(scan("d10", [], 31), 200, "a scan may raise the day"); err(scan("d2", [], 16), 409, "stale_time", "15 lower now"); ok(scan("d2", [], 17), 200, "14 lower now")
    reset(); ok(scan("d1", [], 0), 200, "day 0"); tick(14); ok(scan("d1", [], 0), 200, "14 lower"); tick(15); err(scan("d1", [], 0), 409, "stale_time", "15 lower")
    rel("wren", "new", "1.0.0", day=15); ok(scan("d1", [("wren", "new", "1.0.0")], 10), 200, "a late scan may name any release known when it arrives (NOTES decision)")


@probe("Late scans: every way one changes exposures of earlier days and of now, worked out by hand")
def late_cases():
    base(("d1", "1.0.0", 2), ("d1", "1.5.0", 10)); tick(14); eq(brief(), {"d1/A": ("1.5.0", 2, 32, False, False, None)}, "setup")
    ok(scan("d1", [L("2.0.0")], 6), 200, "a fixed version in between"); eq([brief(), opened(as_of=5), opened(as_of=6), opened(as_of=9), opened(as_of=10)], [{"d1/A": ("1.5.0", 10, 40, False, False, None)}, {"d1/A": 2}, {}, {}, {"d1/A": 10}], "the exposure of now opened on day 10, the other ran from 2 to 6")
    ok(scan("d1", [L("1.0.0")], 8), 200, "and back"); eq([opened(), opened(as_of=7), opened(as_of=8)], [{"d1/A": 8}, {}, {"d1/A": 8}], "now from day 8"); ok(scan("d1", [L("1.5.0")], 6), 200, "day 6 again, later"); eq([opened(), opened(as_of=5), opened(as_of=6)], [{"d1/A": 6}, {"d1/A": 2}, {"d1/A": 6}], "fixed for a moment of day 6: a new exposure from day 6")
    ok(scan("d1", [L("1.0.0")], 0), 200, "before the first scan"); eq([opened(), opened(as_of=5)], [{"d1/A": 6}, {"d1/A": 0}], "the earlier exposure opened earlier"); eq(brief(as_of=1), {"d1/A": ("1.0.0", 0, 30, False, False, None)}, "a day that showed nothing before")
    ok(scan("d1", [], 12), 200, "the last scan now is empty"); eq([rows(), opened(as_of=11), dep("d1")["last_scan_day"]], [{}, {"d1/A": 6}, 12], "a late scan above the last scan changes now")
    base(); ok(adv("B", "wren", "lib", (None, None), sev=90, day=9), 201, "x"); ok(withdraw("B", 12), 200, "x"); tick(13); ok(scan("d2", [L("1.0.0")], 5), 200, "late"); eq([opened(as_of=8), opened(as_of=9), opened(as_of=11), opened(as_of=12), opened()], [{"d2/A": 5}, {"d2/A": 5, "d2/B": 9}, {"d2/A": 5, "d2/B": 9}, {"d2/A": 5}, {"d2/A": 5}], "nothing is covered before the publication or after the withdrawal")
    tick(20); ok(scan("d1", [L("1.0.0")], 12), 200, "late, on the day of the withdrawal"); eq(opened(as_of=12), {"d1/A": 12, "d2/A": 5}, "after the withdrawal of that day")
    base(); ok(scan("d1", [L("1.0.0")], 1), 200, "x"); ok(amend("A", 3, sev=95), 200, "x"); ok(change("d1", 4, criticality=5), 200, "x"); tick(12); eq(summary(), S(12, 1, 1, 0, risk=5 * 95 * 5), "overdue since day 8"); ok(scan("d1", [], 2), 200, "late"); eq(summary(), S(12, 0, 0, 0, risk=0), "not open any more")
    ok(scan("d1", [L("1.0.0")], 7), 200, "late"); eq([summary(), summary(as_of=7), summary(as_of=3)], [S(12, 1, 0, 0, risk=475), S(7, 1, 0, 0, risk=475), S(3, 0, 0, 0, risk=0)], "a new one from day 7 with fix_by 14")


# -- reading what was known ----------------------------------------------------------------------
@probe("Reading what was known: known from as_of to the highest day and only with as_of, else 422; callers, ids and pages as before")
def known_validation():
    base(("d1", "1.0.0", 1), ("d2", "1.0.0", 1), ("d10", "1.0.0", 1)); tick(20); err(release("wren", "lib", "1.0.0", day=90), 409, "already_released", "setup")
    for path, t in (("/exposures", OPS), ("/exposures", T1), ("/summary", OPS)):
        for x in ("", "-1", "9", "21", "90", "9" * 26, "x", "12.0", "1e1", "0xc", "null", "12 ", " 12", "\u0661\u0662", "12\n", "NaN"): V(get(path, t, as_of=10, known=x), f"GET {path}?as_of=10&known={x!r}")
        for x in (0, 10, 20, "", "x"): V(get(path, t, known=x), f"GET {path}?known={x!r} without as_of")
        for x in (10, 11, 20): ok(get(path, t, as_of=10, known=x), 200, f"GET {path}?as_of=10&known={x}")
        ok(get(path, t, as_of=20, known=20), 200, f"GET {path} at the highest day"); V(get(path, t, as_of=21, known=20), "as_of first"); V(get(path, t, as_of="x", known=20), "as_of first")
    err(get("/summary", T1, known=5), 403, "forbidden", "section 4: permission first"); err(get("/summary", "nobody", as_of=5, known=1), 401, "unauthenticated", "section 4")
    for d, t in (("zz", OPS), ("d2", T1)): err(get("/exposures", t, deployment_id=d, as_of=3, known=5), 404, "not_found", "section 9: deployment_id with known")
    for q in ({"limit": 0}, {"after": "x"}, {"ecosystem": "npm"}): V(get("/exposures", as_of=3, known=4, **q), f"{q} applies as without known")
    q = {"as_of": 3, "known": 5}; eq([pairs(exps(**q)), pairs(exps(T1, **q)), pairs(exps(T2, **q)), pairs(exps(deployment_id="d10", **q)), pairs(exps(ecosystem="heron", **q)), pairs(exps(after="d1/A", **q))], [["d1/A", "d10/A", "d2/A"], ["d1/A", "d10/A"], ["d2/A"], ["d10/A"], [], ["d10/A", "d2/A"]], "section 9: filters and teams with known")
    x = exps(limit=1, after="d1/A", **q); eq([pairs(x), x["has_more"]], [["d10/A"], True], "section 9: a page with known"); reset(); ok(get("/summary", as_of=0, known=0), 200, "day 0 after a reset"); V(get("/summary", as_of=0, known=1), "day 1 after a reset")


@probe("Reading what was known: the cut is the first accepted request with a later day, whatever it is; refused requests do not cut")
def known_cut():
    cuts = {"token": lambda d: ok(post("/tokens", OPS, {"team_id": "t2", "token": f"t2-{d}", "day": d}), 200, "x"), "plan": lambda d: ok(plan(d, 0), 201, "x"), "freeze": lambda d: ok(freeze("d10", d, d, d), 201, "x"), "release": lambda d: rel("plain", "cut", "1.0.0", day=d),
            "yank": lambda d: ok(yank("wren", "lib", "4.0.0", d), 200, "x"), "change": lambda d: ok(change("d10", d, criticality=4), 200, "x"), "scan": lambda d: ok(scan("d10", [], d), 200, "x"), "advisory": lambda d: ok(adv("N", "plain", "n", (None, None), day=d), 201, "x"),
            "flag": lambda d: ok(flag("A", d), 200, "x"), "amendment": lambda d: ok(amend("A", d, sev=80), 200, "x"), "acceptance": lambda d: ok(accept("d1", "A", d, d), 201, "x")}
    for name, cut in cuts.items():
        base(("d1", "1.0.0", 1)); tick(6); err(release("wren", "lib", "1.0.0", day=9), 409, "already_released", "setup: refused"); V(plan(9, -1), "setup: refused"); ok(scan("d2", [L("1.0.0")], 4), 200, "late, before the cut"); cut(8); ok(scan("d2", [L("2.0.0")], 5), 200, "late, after the cut"); ok(scan("d1", [], 0), 200, "late"); ok(scan("d1", [], 3), 200, "late"); tick(12)
        eq([opened(as_of=x, known=k) for x, k in ((4, 6), (4, 7), (4, 8), (5, 6), (5, 7), (5, 8), (6, 12), (2, 7), (2, 8))], [{"d1/A": 1, "d2/A": 4}] * 2 + [{"d2/A": 4}] + [{"d1/A": 1, "d2/A": 4}] * 2 + [{}] * 2 + [{"d1/A": 1}] * 2, f"the cut is a {name}")
        eq([summary(as_of=5, known=k)["open_exposures"] for k in (5, 6, 7, 8, 12)], [1, 2, 2, 0, 0], f"GET /summary, the cut is a {name}; known 5 ends before the request of day 6")


@probe("Reading what was known: late scans, late flags, amendments and acceptances appear with the day they were accepted")
def known_cases():
    base(("d1", "1.0.0", 1)); tick(5); ok(amend("A", 6, sev=95), 200, "x"); ok(accept("d1", "A", 9, 7), 201, "x"); ok(scan("d1", [L("1.5.0")], 4), 200, "late"); ok(flag("A", 10), 200, "x") ; ok(scan("d1", [L("1.0.0")], 3), 200, "late"); ok(scan("d2", [L("1.0.0")], 2), 200, "late"); ok(withdraw("A", 12), 200, "x"); tick(15)
    one = lambda v, f, x, o, u: ("%s" % v, 1, f, x, o, u); two = lambda f, x, o: ("1.0.0", 2, f, x, o, None)
    want = {(4, 4): {"d1/A": one("1.0.0", 31, False, False, None)}, (4, 6): {"d1/A": one("1.0.0", 31, False, False, None)}, (4, 7): {"d1/A": one("1.5.0", 31, False, False, None)}, (4, 10): {"d1/A": one("1.5.0", 31, False, False, None), "d2/A": two(31 + 1, False, False)}, (3, 7): {"d1/A": one("1.0.0", 31, False, False, None)},
            (6, 6): {"d1/A": one("1.0.0", 8, False, False, None)}, (9, 9): {"d1/A": one("1.5.0", 8, False, False, 9)}, (9, 12): {"d1/A": one("1.5.0", 8, False, False, 9), "d2/A": two(9, False, False)}, (10, 10): {"d1/A": one("1.5.0", 8, True, True, None), "d2/A": two(9, True, True)}, (11, 15): {"d1/A": one("1.5.0", 8, True, True, None), "d2/A": two(9, True, True)}, (12, 12): {}, (15, 15): {}}
    for (a, k), w in want.items(): eq(brief(as_of=a, known=k), w, f"day {a} as known on day {k}")
    eq([summary(as_of=9, known=k) for k in (9, 10)], [S(9, 1, 0, 0, risk=0), S(9, 2, 0, 0, risk=3 * 95)], "GET /summary with known")


@probe("Reading what was known: each day read live at its end comes back as known that day, whatever arrives later", )
def known_live():
    for n in range(ARGS.rounds):
        r = random.Random(f"{ARGS.seed}-known-{n}"); ids = ["d1", "d10", "d2", "d3"]; m = {"live": {}}; day, k = 0, 0
        reset(world(deployments=[{"deployment_id": d, "team_id": "t1" if d < "d2" else "t2", "criticality": r.randint(1, 5), "windows": [0]} for d in ids])); pk = [(e, p) for e in r.sample(ECOS, 2) for p in ("a", "b")]; out = {p: [] for p in pk}
        for p in pk:
            for _ in range(6):
                v = rand_version(r, p[0])
                if release(*p, v)[0] == 201: out[p].append(v)
        def read(d, **q): return [[exps(t, limit=500, **q) for t in (OPS, T1, T2)], summary(**q)]
        while day < 70:
            tick(day)      # from here on, whatever arrives is no longer known on an earlier day
            for _ in range(r.randint(1, 8)):
                x = r.random(); k += 1; a = f"A{r.randint(0, 12)}"; p = r.choice(pk)
                if x < .15: adv(a, *p, *rand_ranges(r, p[0]), sev=r.choice([10, 50, 75, 95]), day=day)
                elif x < .3: amend(a, day, *(rand_ranges(r, p[0]) if r.random() < .6 else [(None, None)]), sev=r.choice([None, 10, 50, 75, 95]))
                elif x < .33: withdraw(a, day)
                elif x < .4: since(a, day, r.randint(0, day))
                elif x < .5: accept(r.choice(ids), a, day + r.randint(0, 12), day)
                else: ok(scan(r.choice(ids), [(*q, respell(r, q[0], r.choice(out[q]))) for q in pk if r.random() < .7], max(0, day - r.choice([0, 0, 1, 3, 8, 14]))), 200, "scan")
            m["live"][day] = read(day); day += r.choice([1, 1, 1, 2, 5])
        for d in r.sample(list(m["live"]), len(m["live"])): eq(read(d, as_of=d, known=d), m["live"][d], f"seed {ARGS.seed} round {n}: day {d} as known at its end, against what was read live then")


@probe("Reading what was known, concurrent: reads as known on an earlier day never change while late scans arrive")
def known_concurrent():
    base(("d1", "1.0.0", 1), ("d2", "1.0.0", 3)); tick(9); ok(amend("A", 10, sev=95), 200, "x"); tick(12); want = {(a, k): get("/exposures", as_of=a, known=k) for a, k in ((2, 4), (8, 9), (10, 11), (11, 11))}; eq([w[0] for w in want.values()], [200] * 4, "setup")
    def write(i): return [scan(f"d{1 + (i + n) % 2}", [L(("1.0.0", "2.0.0", "1.5.0")[n % 3])], i % 12)[0] for n in range(8)]
    def read(i): return [(q, get("/exposures", as_of=q[0], known=q[1])) for q in random.Random(i).choices(list(want), k=12)]
    for x in together([lambda i=i: write(i) if i % 2 else read(i) for i in range(50)]):
        for y in x:
            if type(y) is int: eq(y, 200, "section 2: late scans at the same time")
            else: eq(y[1], want[y[0]], f"as of and known {y[0]} while late scans arrive")


# -- accepted risk -------------------------------------------------------------------------------
@probe("Accepted risk: the record, accepted_until, overdue, weight, summary, until and from at their edges")
def accept_cases():
    base(("d1", "1.0.0", 1), ("d2", "1.0.0", 1)); ok(amend("A", 2, sev=95), 200, "x")      # fix_by 8
    eq(accept("d1", "A", 12, 5, T1), (201, {"acceptance": {"deployment_id": "d1", "advisory_id": "A", "from": 5, "until": 12}}), "an acceptance"); eq(accept("d1", "A", 7, 6), (201, {"acceptance": {"deployment_id": "d1", "advisory_id": "A", "from": 6, "until": 7}}), "a shorter one beside it")
    eq({k: x["accepted_until"] for k, x in rows().items()}, {"d1/A": 12, "d2/A": None}, "the highest until of those covering the day"); ok(flag("A", 7), 200, "x"); eq(summary(), S(7, 2, 0, 2, risk=3 * 95 * 10), "an accepted exposure weighs 0 and stays open"); tick(10)
    eq([rows()["d1/A"]["overdue"], rows()["d2/A"]["overdue"], summary()], [False, True, S(10, 2, 1, 2, risk=3 * 95 * 50)], "an accepted exposure is not overdue"); ok(accept("d1", "A", 15, 10), 201, "x"); eq(rows()["d1/A"]["accepted_until"], 15, "the highest until"); tick(15); eq(summary()["overdue"], 1, "accepted through until"); tick(16)
    eq([rows()["d1/A"]["overdue"], rows()["d1/A"]["accepted_until"], summary()], [True, None, S(16, 2, 2, 2, risk=5 * 95 * 50)], "the day after until")
    for d, u in ((4, None), (5, 12), (6, 12), (9, 12), (10, 15), (12, 15), (15, 15), (16, None)): eq([rows(as_of=d)["d1/A"]["accepted_until"], summary(as_of=d)["overdue"]], [u, (d > 8) + (d > 8 and u is None)], f"Reading the past: acceptances covering day {d}")
    eq([rows(as_of=9, known=k)["d1/A"]["accepted_until"] for k in (9, 10, 16)], [12] * 3, "an acceptance from day 10 does not cover day 9"); ok(accept("d1", "A", 16, 16), 201, "until is the day itself"); eq(rows()["d1/A"]["accepted_until"], 16, "one day"); ok(accept("d1", "A", 10 ** 6, 17), 201, "until far ahead"); eq(rows()["d1/A"]["accepted_until"], 10 ** 6, "far ahead")
    ok(scan("d1", [L("2.0.0")], 18), 200, "x"); err(accept("d1", "A", 30, 18), 409, "not_exposed", "closed by a scan"); ok(scan("d1", [L("1.0.0")], 19), 200, "x"); eq(brief()["d1/A"], ("1.0.0", 19, 26, True, False, 10 ** 6), "an acceptance is of its deployment and advisory: it covers the exposure that opened again")
    ok(withdraw("A", 20), 200, "x"); err(accept("d2", "A", 30, 20), 409, "not_exposed", "a withdrawn advisory"); ok(adv("B", "wren", "lib", (None, None), day=20), 201, "x"); ok(scan("d10", [L("4.0.0")], 14), 200, "late"); ok(accept("d10", "B", 20, 20), 201, "open now through a late scan"); ok(scan("d10", [], 15), 200, "late"); err(accept("d10", "B", 20, 20), 409, "not_exposed", "closed by a late scan")


@probe("Accepted risk: rule 4 does not count what is accepted on the plan's day, other upgrades are still due")
def accept_plans():
    base(("d1", "1.0.0", 1), ("d2", "1.0.0", 1)); ok(accept("d1", "A", 5, 2), 201, "x"); up = lambda a: sorted({u["deployment_id"] for u in ok(a, 201, "plan")["plan"]["upgrades"]})
    for day in (2, 5): eq("d2" in up(plan(day, 1)), True, f"rule 4 on day {day}: the open exposure that is not accepted")
    ok(accept("d2", "A", 6, 5), 201, "x"); ok(plan(6, 0), 201, "x"); eq(up(plan(7, 9)), ["d1", "d2"], "rule 4: both accepted until a day before the plan's"); ok(amend("A", 8, sev=10), 200, "x"); ok(accept("d1", "A", 8, 8), 201, "x"); eq("d2" in up(plan(8, 1)), True, "rule 4"); ok(plan(9, 1), 201, "x")
    ok(amend("A", 10, (None, "3.0.0")), 200, "x"); u = ok(plan(10, 9), 201, "plan")["plan"]["upgrades"]; eq([x["version"] in ("3.0.0", "4.0.0") for x in u], [True, True], "rule 4 with the amended ranges"); ok(withdraw("A", 11), 200, "x"); ok(plan(11, 9), 201, "x")
    for seed in range(ARGS.rounds * 3):
        r = random.Random(f"{ARGS.seed}-accept-{seed}"); m = model4.Model(); step = stepper(m, f"plans with accepted risk {ARGS.seed}-{seed}"); n = r.randint(2, 9); step.reset(fleet(n)); ids = [f"d{i}" for i in range(1, n + 1)]; e = r.choice(ECOS); sys_ = p3.rand_system(r, e, 4)
        for p, rels in sys_.items():
            for v, rs in rels: step("POST", "/releases", FEED, {"ecosystem": p[0], "package": p[1], "version": v, "day": 0, "requires": rs})
        for i in range(5): p = r.choice(list(sys_)); step("POST", "/advisories", FEED, {"advisory_id": f"A{i}", "ecosystem": p[0], "package": p[1], "ranges": R(*rand_ranges(r, p[0])), "severity": r.choice([10, 50, 75, 95]), "likelihood": 9, "day": 0})
        for d in ids: step("POST", f"/deployments/{d}/scans", SCAN, {"day": 0, "packages": P(*[(*p, r.choice(rels)[0]) for p, rels in sys_.items()])})
        for day in range(1, 9):
            for _ in range(r.randint(0, n)): d, a = r.choice(list(m.open) or [("d1", "A0")]); step("POST", "/acceptances", OPS, {"deployment_id": d, "advisory_id": a, "until": day + r.choice([0, 0, 1, 3]), "day": day})
            step("POST", "/plans", OPS, {"day": day, "slots": r.choice([1, 2, 3, 100])}); step("GET", "/summary", OPS)


@probe("Accepted risk: the starting policy leaves out accepted exposures, also the one first in the list", )
def accept_list():
    m = model4.Model(); step = stepper(m, "list without accepted"); step.reset(fleet(4))
    for v in ("1.0.0", "2.0.0", "3.0.0"): step("POST", "/releases", FEED, {"ecosystem": "plain", "package": "lib", "version": v, "day": 0})
    for a, f, s in (("A", "2.0.0", 95), ("B", "3.0.0", 50)): step("POST", "/advisories", FEED, {"advisory_id": a, "ecosystem": "plain", "package": "lib", "ranges": R((None, f)), "severity": s, "likelihood": 5, "day": 0})
    for i in range(1, 5): step("POST", f"/deployments/d{i}/scans", SCAN, {"day": 1, "packages": P(("plain", "lib", "1.0.0"))})
    for d, a, u in (("d4", "A", 3), ("d3", "A", 2), ("d3", "B", 2), ("d1", "B", 9)): step("POST", "/acceptances", OPS, {"deployment_id": d, "advisory_id": a, "until": u, "day": 2})
    for day in range(2, 11): step("POST", "/plans", OPS, {"day": day, "slots": (1, 2, 3, 9)[day % 4]})


@probe("section 3, Days: a day is any integer from 0: plans on very large days, with earlier plans shown, failed and unanswered")
def large_days():
    for top in (10 ** 6, 10 ** 9, 2 ** 32 + 5, 2 ** 53 - 1000):
        base(("d1", "1.0.0", 0)); t = time.monotonic(); first = ok(plan(top, 1), 201, f"section 3: a first plan on day {top}")["plan"]["upgrades"]; eq([len(first), time.monotonic() - t < 1], [1, True], f"section 3: a first plan on day {top}: the one due, within 1 s")
        base(("d1", "1.0.0", 0), ("d2", "1.0.0", 0), ("d10", "1.0.0", 0)); took = []
        def go(day):
            t = time.monotonic(); got = plan(day, 3); took.append(time.monotonic() - t); return sorted(u["deployment_id"] for u in ok(got, 201, f"section 3: POST /plans on day {day}")["plan"]["upgrades"])
        go(0); ok(scan("d1", [L("2.0.0")], 1), 200, "setup"); go(1)                       # one upgrade shown, two without an answer
        eq([d for d in go(top) if d != "d1"], ["d10", "d2"], f"Plans, rule 4: day {top}, the two still due"); ok(scan("d2", [L("2.0.0")], top), 200, f"section 3: a scan on day {top}"); ok(scan("d10", [L("1.0.0")], top - 14), 200, f"Late scans: day {top - 14}, highest {top}")
        eq("d10" in go(top + 1), True, f"Plans, rule 4: day {top + 1}, the one still due"); eq(summary()["day"], top + 1, "section 3")
        if max(took) >= 1: raise Fail(f"section 2, per-request timeout 1 s: days around {top}: plans took {[round(t, 2) for t in took]} s")


@probe("Upgrades that fail: without a scan nothing changed, and a later plan has to ask again")
def failed_upgrades():
    base(("d1", "1.0.0", 1), ("d2", "1.0.0", 1)); got = []
    for day in range(2, 12):
        u = {x["deployment_id"] for x in ok(plan(day, 9), 201, "plan")["plan"]["upgrades"]}; eq(["d1" in u or day > 7, "d2" in u], [True, True], f"rule 4 on day {day}: no scan showed the upgrade"); eq(opened()["d2/A"], 1, "rule 1: a plan closes nothing")
        if day == 7: ok(scan("d1", [L("2.0.0")], 5), 200, "d1 did it on day 5, the scan is late")
    eq([opened(as_of=4), opened(as_of=5)], [{"d1/A": 1, "d2/A": 1}, {"d2/A": 1}], "the late scan of an upgrade")


# -- retries, transfer, restarts -----------------------------------------------------------------
def story():
    """A history with everything stage 4 adds; returns [(function, arguments, keywords, first answer)]."""
    base(("d1", "1.0.0", 1), ("d2", "1.5.0", 2)); out = []
    def go(f, *a, **k): out.append((f, a, k, f(*a, **k)))
    ok(adv("B", "wren", "lib", (None, None), sev=45, day=3), 201, "x"); ok(adv("C", "wren", "lib", (None, None), sev=20, day=4), 201, "x"); go(amend, "A", 5, (None, "3.0.0"), sev=95, key="k1"); go(amend, "B", 5, sev=70, key="k2"); go(accept, "d1", "A", 9, 6, T1, key="k1"); go(accept, "d1", "ZZ", 9, 6, T1, key="k3"); go(accept, "d1", "A", 9, 6, OPS, key="k1"); go(accept, "d9", "A", 9, 6, OPS, key="k4")
    tick(12); go(scan, "d1", [L("2.0.0")], 3, key="k1"); go(scan, "d2", [], 12, key="k2"); go(since, "B", 13, 7, key="k5"); go(since, "C", 13, 2, key="k6"); go(withdraw, "C", 14, key="k7"); go(withdraw, "C", 14, key="k8"); go(amend, "C", 14, sev=1, key="k9"); go(flag, "C", 14, key="k10"); go(amend, "A", 13, sev=1, key="k11"); go(accept, "d1", "B", 30, 15, key="k12")
    ok(scan("d2", [L("1.0.0")], 8), 200, "late"); tick(20); go(scan, "d2", [], 5, key="k13"); ok(scan("d2", [], 7), 200, "late"); ok(scan("d1", [L("1.0.0")], 18), 200, "late"); ok(plan(20, 3), 201, "x")
    eq([x[3][0] for x in out], [200, 200, 201, 409, 201, 404, 200, 200, 200, 409, 200, 409, 409, 409, 409, 201, 409], "setup"); return out


def look4(low=0):
    top = summary()["day"]; grid = [(a, k) for a in range(low, top + 1, 2) for k in sorted({a, a + 1, (a + top) // 2, top}) if k <= top]
    return [exps(limit=500), summary(), [record(a) for a in "ABC"], [dep(d, as_of=a) for d in ("d1", "d2") for a in range(low, top + 1)], [[exps(limit=500, as_of=a), summary(as_of=a)] for a in range(low, top + 1)], [[exps(limit=500, as_of=a, known=k), summary(as_of=a, known=k)] for a, k in grid]]


def again(out, before, when):
    eq(look4(), before, f"sections 2, 13: reads {when}")
    for f, a, k, first in out: eq(f(*a, **k), first, f"section 12: {f.__name__} {a} key {k['key']} repeated {when}")
    err(amend("A", 5, (None, "3.0.0"), sev=94, key="k1"), 409, "idempotency_key_reuse", f"section 12 {when}"); err(withdraw("A", 14, key="k7"), 409, "idempotency_key_reuse", f"section 12: the same body for another advisory {when}"); err(accept("d1", "B", 31, 15, key="k12"), 409, "idempotency_key_reuse", f"section 12 {when}"); err(since("B", 13, 8, key="k5"), 409, "idempotency_key_reuse", f"section 12 {when}")
    eq(look4(), before, f"section 12: repeats {when} change nothing")


def onward(when):
    err(scan("d2", [], 5), 409, "stale_time", f"15 days late {when}"); ok(scan("d2", [L("1.0.0")], 6), 200, f"14 days late {when}"); eq([opened(as_of=6, known=20).get("d2/A"), opened(as_of=6, known=15).get("d2/A")], [2, 2], f"moments {when}"); err(amend("C", 20, sev=1), 409, "withdrawn", when); ok(amend("A", 21, (None, "1.0.0")), 200, when); eq("d1/A" in rows(), False, when); eq(rows(as_of=20)["d1/A"]["opened_day"], 5, f"{when}: open since the amendment of day 5")


@probe("sections 12 and 13: the new requests repeated, after an import, after a second export and import; altered documents refused")
def transfer4():
    out = story(); before = look4(); again(out, before, "at once"); doc = export(); reset(); tick(40); eq(imp(doc), (204, None), "section 13: import"); again(out, before, "after an import"); doc2 = export(); reset(); ok(imp(doc2), 204, "import"); again(out, before, "after a second export and import")
    for name, d in mutations(doc, random.Random(ARGS.seed), 60): V(imp(d), f"section 13: altered document, {name}")
    eq(look4(), before, "section 13: refused imports change nothing"); onward("after an import")


@probe("section 2: stage 4's requests survive a hard kill, and an import then a kill", container=True)
def restart4():
    out = story(); before, doc = look4(), export(); hard_restart(); again(out, before, "after a hard kill"); reset(); ok(imp(doc), 204, "import"); hard_restart(); again(out, before, "after an import and a kill"); onward("after a kill")


@probe("sections 2 and 13: a document of several megabytes is imported whole: equal reads and stored answers after a hard kill", container=True)
def restart_large():
    names = [f"lib-{i:02}-" + "x" * 50 for i in range(30)]; ids = [f"dep-{i:02}" for i in range(40)]; r = random.Random(ARGS.seed)
    reset(world(deployments=[{"deployment_id": d, "team_id": "t1", "criticality": 1 + i % 5, "windows": [0, 3]} for i, d in enumerate(ids)]))
    for n in names:
        for v in ("1.0.0", "2.0.0"): rel("wren", n, v)
        ok(adv(f"A-{n[:6]}", "wren", n, (None, "2.0.0")), 201, "setup")
    def one(i): return scan(ids[i % 40], [("wren", n, r.choice(("1.0.0", "2.0.0"))) for n in names], max(0, i // 40 - i % 3), key=f"large-{i}")
    first = None
    for n in range(0, 1400, 40):
        got = together([(lambda i=i: one(i)) for i in range(n, n + 40)]); eq([x[0] for x in got], [200] * 40, "setup")
    last = [("wren", n, "1.0.0") for n in names]; first = ok(scan(ids[0], last, 35, key="last"), 200, "setup")
    def look(): return [summary(), exps(limit=500), summary(as_of=17), exps(limit=500, as_of=17), summary(as_of=17, known=18), [dep(d) for d in ids]]
    doc, before = export(), look(); size = len(json.dumps(doc))
    if size < 3 << 20: raise Fail(f"setup: the document has only {size} bytes")
    reset(); ok(imp(doc), 204, "import"); eq(look(), before, "section 13: reads after the import"); hard_restart()
    eq(look(), before, "section 2: reads after the import and a hard kill");
    eq(ok(scan(ids[0], last, 35, key="last"), 200, "repeat"), first, "section 12: a stored answer after the import and a hard kill"); ok(scan(ids[1], last, 36), 200, "the next scan"); now = look(); hard_restart(); eq(look(), now, "section 2: a write after the large import survives a second kill")


@probe("section 12, concurrent: 40 equal requests take effect once and get one answer; 50 different ones are all applied")
def concurrent4():
    base(("d1", "1.0.0", 1), ("d2", "1.0.0", 1)); tick(5)
    for f in (lambda: amend("A", 5, sev=90, key="s1"), lambda: accept("d1", "A", 9, 5, key="s2"), lambda: since("A", 5, 2, key="s3"), lambda: scan("d1", [L("1.5.0")], 3, key="s4"), lambda: withdraw("A", 6, key="s5")):
        got = together([f] * 40); eq(sorted({j(x) for x in got}), [j(got[0])], "section 12: one answer"); eq(got[0][0] < 300, True, f"section 12: accepted {got[0]}")
    base(("d1", "1.0.0", 1), ("d2", "1.0.0", 1)); tick(6)
    got = together([(lambda i=i: adv(f"N{i}", "wren", "lib", (None, None), sev=50, day=6) if i % 2 else scan("d10", [L("1.0.0")], i % 7)) for i in range(50)]); eq(sorted({x[0] for x in got}), [200, 201], "section 2")
    got = together([(lambda i=i: amend(f"N{i}", 6, sev=95) if i % 4 == 1 else accept("d1", f"N{i}", 6 + i, 6) if i % 4 == 3 else withdraw(f"N{i + 1}", 6) if i % 8 == 0 else scan("d2", [L("1.0.0")], 2)) for i in range(50)]); x = rows()
    for i in range(1, 50, 2):
        gone = i % 8 == 1; eq(f"d2/N{i}" in x, not gone and True, f"N{i}: withdrawn {gone}")
        if not gone: eq([x[f"d1/N{i}"]["accepted_until"], x[f"d1/N{i}"]["fix_by"]], [6 + i if i % 4 == 3 else None, 6 + (7 if i % 4 == 1 else 90)], f"N{i}: each of the requests counted")


# -- older documents -----------------------------------------------------------------------------
def at(url, make):
    here = ARGS.base; p2.use(url)
    try: return make(), export()
    finally: p2.use(here)


def view4(x, lax=False):
    """An answer without what stage 4 adds, where it is as it must be when nothing was amended, withdrawn or accepted."""
    if type(x) is not dict: return x
    if type(x.get("advisory")) is dict:
        a = x["advisory"]
        for k in ("amended_day", "withdrawn_day"):
            if a.get(k, None if lax else "absent") is not None: raise Fail(f"Amendments and withdrawals: the record always carries {k}, null here: {j(a)[:300]}")
        x = {"advisory": {k: v for k, v in a.items() if k not in ("amended_day", "withdrawn_day")}}
    if type(x.get("exposures")) is list:
        for e in x["exposures"]:
            if e.get("accepted_until", "absent") is not None: raise Fail(f"Accepted risk: every exposure carries accepted_until, null here: {j(e)[:300]}")
        x = dict(x, exposures=[{k: v for k, v in e.items() if k != "accepted_until"} for e in x["exposures"]])
    return x


def in_stage3_form(f, lax=False):
    saved = p1.call, p2.call, p3.call
    def seen(method, path, *a, **k):
        s, b = call(method, path, *a, **k); return s, b if path.startswith("/_test/") or ARGS.base in (ARGS.stage1, ARGS.stage2, ARGS.stage3) else view4(b, lax)
    p1.call = p2.call = p3.call = seen
    try: return f()
    finally: p1.call, p2.call, p3.call = saved


def carry_on(top, low, when):
    """After an older document whose highest day is `top` and whose past is readable from `low`."""
    for path in ("/exposures", "/summary"):
        for x in {low, (low + top) // 2, top}:
            ok(get(path, as_of=x, known=top), 200, f"Upgrades {when}: {path} as of {x}, known at the document's highest day"); V(get(path, as_of=x, known=top + 1), f"{when}: known above the highest day")
            if top > low: V(get(path, as_of=min(x, top - 1), known=top - 1), f"Upgrades {when}: {path}?as_of={min(x, top - 1)}&known={top - 1} is before the document's highest day {top}")
    err(scan("d1", [], top - 1), 409, "stale_time", f"Upgrades {when}: a scan dated before the document's highest day"); ok(scan("d10", [], top), 200, f"Upgrades {when}: a scan of the document's highest day")


def older_continues(doc, top, low, run, name):
    """Import `doc`, go on for a while, and keep the document's lowest days through exports and kills. d1 runs `run` with an open exposure to A."""
    reset(); tick(top + 30); ok(imp(doc), 204, f"Upgrades: {name}"); carry_on(top, low, "after the import"); first = rows(); seen = {a: [brief(as_of=a), summary(as_of=a)] for a in range(low, top)}; o = first["d1/A"]["opened_day"]
    tick(top + 10); err(scan("d1", [], top - 1), 409, "stale_time", "Upgrades: 11 days late, but before the document"); ok(scan("d1", [], top + 3), 200, "late, after the document"); ok(scan("d1", run, top), 200, "late, the document's last day"); eq(opened(as_of=top + 2)["d1/A"], o, "Upgrades: an exposure of the document goes on"); eq("d1/A" in rows(), False, "late scans after an older document")
    ok(scan("d1", run, top + 8), 200, "late"); eq(opened()["d1/A"], top + 8, "late scans after an older document"); eq("d1/A" in rows(as_of=top + 4, known=top + 9), True, "known after an older document"); eq("d1/A" in rows(as_of=top + 4, known=top + 10), False, "known after an older document")
    ok(amend("A", top + 10, sev=95), 200, "Upgrades: its advisories can be amended"); ok(accept("d1", "A", top + 20, top + 10), 201, "and accepted"); eq(brief()["d1/A"][1:3] + brief()["d1/A"][5:], (top + 8, top + 15, top + 20), "Upgrades: severity and acceptance after it")
    if record("A")["exploited_day"] is None: ok(since("A", top + 10, max(low, record("A")["published_day"])), 200, "a late flag for a day of the document"); eq([k for k, x in rows(as_of=top, known=top).items() if x["exploited"] and k.endswith("/A")], [], "not known then"); eq(rows(as_of=top)["d1/A"]["exploited"], True, "Reading the past: as known now")
    else: eq({a: [brief(as_of=a), summary(as_of=a)] for a in range(low, top)}, seen, "Upgrades: the days before the document's highest stay as they were")
    def kept(when):
        for x in (get("/summary", as_of=top, known=top - 1), get("/summary", as_of=low, known=top - 1) if top > low else (422, None)): eq(x[0], 422, f"Upgrades {when}: known before the document's highest day")
        ok(get("/summary", as_of=low, known=top), 200, f"Upgrades {when}"); err(scan("d1", [], top - 1), 409, "stale_time", f"Upgrades {when}: a scan before the document"); return [rows(), summary(), [brief(as_of=a, known=k) for a in range(low, top + 11, 3) for k in (top, top + 9, top + 10) if k >= a]]
    before = kept("later"); doc4 = export(); reset(); ok(scan("d1", [], 0), 200, "a reset lifts it"); ok(imp(doc4), 204, "import"); eq(kept("after the next export and import"), before, "section 13")
    if ARGS.container: hard_restart(); eq(kept("after a kill"), before, "section 2"); reset(); ok(imp(doc), 204, "import"); hard_restart(); carry_on(top, low, "after an import and a kill")
    ok(scan("d1", [], top), 200, "x") if summary()["day"] <= top + 14 else None; tick(top + 20); err(scan("d1", [], top + 5), 409, "stale_time", "15 days late"); ok(scan("d1", [], top + 6), 200, "14 days late")


def old_story(url, low):
    """On an older service: exposures, a flag, releases; highest day 20."""
    def make():
        (p1 if low == "1" else p2).reset(); new = p1.release if low == "1" else lambda p, v, d=0: p2.release("plain", p, v, d); a = p1.adv if low == "1" else lambda i, p, rs, day: p2.adv(i, "plain", p, *rs, day=day); s = p1.scan if low == "1" else lambda d, pk, day: p2.scan(d, [("plain", *x) for x in pk], day)
        for v in ("1.0.0", "2.0.0"): ok(new("lib", v), 201, "older")
        ok(a("A", "lib", [(None, "2.0.0")], day=2), 201, "older"); ok(s("d1", [("lib", "1.0.0")], 3), 200, "older"); ok(a("B", "lib", [(None, None)], day=9), 201, "older"); ok(s("d2", [("lib", "1.0.0")], 11), 200, "older"); ok(s("d2", [], 14), 200, "older"); ok(flag("B", 15), 200, "older"); ok(plan(21, 3), 201, "older")
    return at(url, make)[1]


@probe("Upgrades: a stage 3 document: reads of every day and stored answers as they were, then it goes on from its highest day", needs=("stage3",))
def stage3_import():
    (days, out, before), doc = at(ARGS.stage3, lambda: (lambda x: (*x, p3.look()))(p3.needy_set()))
    reset(); tick(90); eq(imp(doc), (204, None), "Upgrades: import")
    def same(when):
        in_stage3_form(lambda: (eq(p3.look(), before, f"Upgrades: reads {when}"), p3.past_check(days, f" {when}")))
        for f, a, k, first in out: eq(f(*a, **k), first, f"Upgrades: {f.__name__} {a} {when} is repeated exactly as it was")
        eq([record("A")[k] for k in ("amended_day", "withdrawn_day")], [None, None], "Upgrades: never amended or withdrawn")
    same("after the import"); doc4 = export(); reset(); ok(imp(doc4), 204, "import"); same("after a second export and import"); carry_on(41, 0, "after a second import"); same("after going on")
    if ARGS.container: hard_restart(); same("after a kill")
    reset(); ok(imp(doc), 204, "import"); in_stage3_form(lambda: p3.goes_on("after an older document"))
    for name, d in mutations(doc, random.Random(ARGS.seed), 40): V(imp(d), f"Upgrades: altered stage 3 document, {name}")
    older_continues(old_story(ARGS.stage3, "3"), 21, 0, [("plain", "lib", "1.0.0")], "a stage 3 document")


@probe("Upgrades: stored answers of every kind from a stage 3 service come back exactly as they were", needs=("stage3",))
def stage3_answers():
    for tag, make in (("stage 1's", p1.retry_set), ("stage 2's", p2.retry_set)):
        out, doc = at(ARGS.stage3, make); reset(); ok(imp(doc), 204, "import"); redo = (lambda x: (call(*x[0], **x[1]), x[2], x[0][1])) if len(out[0]) == 3 else lambda x: (x[0](*x[1], **x[2]), x[3], x[1])
        for x in out: got, first, what = redo(x); eq(got, first, f"Upgrades: a response completed before the export, {tag} {what}")


@probe("Upgrades: documents of stages 1 and 2, directly and through the later stages, keep the lowest day they set", needs=("stage1", "stage2", "stage3"))
def old_chains():
    one, two = old_story(ARGS.stage1, "1"), old_story(ARGS.stage2, "2"); pass_on = lambda doc, url: at(url, lambda: ok(p2.imp(doc), 204, "an older service imports"))[1]; run = [("plain", "lib", "1.0.0")]
    for name, doc in (("stage 1", one), ("stage 2", two), ("stage 1, 2", pass_on(one, ARGS.stage2)), ("stage 1, 3", pass_on(one, ARGS.stage3)), ("stage 2, 3", pass_on(two, ARGS.stage3)), ("stage 1, 2, 3", pass_on(pass_on(one, ARGS.stage2), ARGS.stage3))): older_continues(doc, 21, 21, run, name)
    def later(): ok(p2.imp(two), 204, "x"); ok(p2.scan("d2", run, 25), 200, "x"); ok(plan(30, 1), 201, "x")
    _, doc = at(ARGS.stage3, later); older_continues(doc, 30, 21, run, "stage 2, then days in stage 3")


# -- differential fuzz ---------------------------------------------------------------------------
class Fuzz4(p3.Fuzz3):
    leap = 2      # many requests within the 14 days of a late scan
    def read(self, r, m):
        x = r.random()
        if x < .3: return {}
        if x < .5: return super().read(r, m)
        if x < .53: return {"known": r.choice([0, m.day])}
        a = r.randint(m.floor, m.day); return {"as_of": a, "known": r.choice([m.day, m.day + 1, a, max(0, a - 1), m.late_floor, max(0, m.late_floor - 1)] + [r.randint(a, m.day) for _ in range(6)])}
    def scan_day(self, r, m, day): return max(0, m.day - r.choice([0, 0, 0, 1, 1, 2, 4, 7, 13, 14, 14, 15, 16])) if r.random() < .55 else day
    def more(self, r, m, day, feed, t, d):
        x = r.random(); a = f"A{r.randint(0, 25)}"; e = m.advs[a]["ecosystem"] if a in m.advs else "plain"
        if x < .07:
            b = {"day": day, "ranges": R(*rand_ranges(r, e)), "severity": r.choice([0, 39, 40, 69, 70, 89, 90, 100])}; gone = r.choice([None, "ranges", "severity"]); b.pop(gone, None); return f"/advisories/{a}/amendments", feed, b
        if x < .085: return f"/advisories/{a}/withdrawal", feed, {"day": day}
        if x < .12: return f"/advisories/{a}/exploited", feed, {"day": day, "since": r.choice([r.randint(0, day), max(0, day - r.randint(0, 9)), day + 1, 0, m.advs.get(a, {"published_day": 0})["published_day"], max(0, m.advs.get(a, {"published_day": 0})["published_day"] - 1)])}
        if x < .20:
            if m.open and r.random() < .85: d, a = r.choice(list(m.open))
            return "/acceptances", t, {"deployment_id": d, "advisory_id": a, "until": day + r.choice([0, 0, 1, 3, 8, 30, -1]), "day": day}


def fuzz(seed, restart=None, m=None, hist=()):
    saved = p2.FUZZ, p2.model.Model; p2.FUZZ, p2.model.Model = Fuzz4(), model4.Model
    try: m, hist = p2.fuzz_round(seed, ARGS.steps, restart, m, hist)
    finally: p2.FUZZ, p2.model.Model = saved
    r = random.Random(f"grid {seed}"); step = stepper(m, f"grid after fuzz {seed}")
    for _ in range(60):
        a = r.randint(m.floor, m.day); q = {"as_of": a, "known": r.randint(max(a, m.late_floor), m.day)}; step("GET", "/summary", OPS, query=q); step("GET", "/exposures", OPS, query=dict(q, limit=500)); step("GET", "/exposures", OPS, query={"as_of": a, "limit": 500})
    for a in sorted(m.advs): step("GET", f"/advisories/{a}", OPS)
    return m, hist


@probe("all: random request sequences with late scans, amendments, withdrawals, late flags, acceptances and reads of (as_of, known) against the reference model")
def fuzz4():
    for n in range(ARGS.rounds): fuzz(f"{ARGS.seed}-4-{n}")


@probe("all: the stage 4 fuzz with hard kills in between", container=True)
def fuzz4_restart():
    for n in range(2): fuzz(f"{ARGS.seed}-kill4-{n}", hard_restart)


@probe("Upgrades: random histories begun on a stage 3 service and continued after the import", needs=("stage3",))
def stage3_fuzz():
    for n in range(max(2, ARGS.rounds // 2)):
        (m, hist), doc = at(ARGS.stage3, lambda: p3.fuzz(f"{ARGS.seed}-from3-{n}")); reset(); ok(imp(doc), 204, "Upgrades: import"); fuzz(f"{ARGS.seed}-after3-{n}", m=model4.Model.from_stage1(m), hist=hist)


class Baseline(model4.Model):
    """For a service with PLANNER=baseline: its plan must be one the starting policy can give."""
    def judge_plan(self, day, slots, body):
        got = super().judge_plan(day, slots, body); want = [(u["deployment_id"], (u["ecosystem"], u["package"]), model4.key(u["ecosystem"], u["version"])) for u in got]
        if self.baseline(day, slots, want) is None: raise model4.PlanFault(f"A starting policy: day {day}, slots {slots}: for example {j(self.baseline(day, slots))[:500]}, observed {j(got)[:500]}")
        return got


# -- older probes --------------------------------------------------------------------------------
for name_, req_, c_, needs_, f_ in p3.PROBES:
    old_ = name_[:3] in ("s1_", "s2_"); PROBES.append((name_ if old_ else "s3_" + name_, req_ if old_ else "stage 3, " + req_, c_, needs_, (lambda f, lax: lambda: in_stage3_form(f, lax))(f_, bool(needs_))))


def main():
    global ARGS
    p = argparse.ArgumentParser(); p.add_argument("base", nargs="?"); p.add_argument("--container"); p.add_argument("--only"); p.add_argument("--list", action="store_true")
    for n in ("--stage1", "--stage2", "--stage3"): p.add_argument(n)
    p.add_argument("--seed", default="1"); p.add_argument("--rounds", type=int, default=6); p.add_argument("--steps", type=int, default=500); p.add_argument("--kills", type=int, default=5); p.add_argument("--exact-baseline", action="store_true")
    ARGS = p1.ARGS = p2.ARGS = p3.ARGS = p.parse_args()
    if ARGS.list:
        for name, req, c, needs, _ in PROBES: print(f"{name:28} {'[container] ' if c else ''}{''.join(f'[{n}] ' for n in needs)}{req}")
        return 0
    if ARGS.exact_baseline: p3.model3.Model, model4.Model = p3.Baseline, Baseline
    ARGS.base = ARGS.base.rstrip("/"); only = ARGS.only.split(",") if ARGS.only else None; passed, failed, skipped = [], [], []
    unknown = [n for n in only or [] if n not in ("s1", "s2", "s3", "s4") and n not in {x[0] for x in PROBES}]
    if unknown: print(f"no such probe: {unknown}"); return 2
    held = []      # every probe resets the services it uses, so a service serves one run at a time
    for url in filter(None, (ARGS.base, ARGS.stage1, ARGS.stage2, ARGS.stage3)):
        os.makedirs(".scratch", exist_ok=True); held.append(open(f".scratch/in-use-{url.rstrip('/').split(':')[-1]}", "w"))
        try: fcntl.flock(held[-1], fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError: print(f"{url} is in use by another run of probes"); return 2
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
