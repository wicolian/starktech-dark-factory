#!/usr/bin/env python3
"""Black-box probes for Exposure stage 3. Standard library only, python3.10+.

  probes.py BASE                                   stage 3 probes, then those of stage 2 (s2_...) and stage 1 (s1_...)
  probes.py BASE --container NAME                  also those that hard-kill and restart the container
  probes.py BASE --stage1 URL --stage2 URL         also the imports from running frozen services
  probes.py BASE --only s3 | s2 | s1 | fuzz3,via_random [--seed 7 --rounds 5 --steps 600]
  probes.py BASE --only example,plan_fleets3,fuzz3 --exact-baseline     BASE runs with PLANNER=baseline
  probes.py --list

The older probes see stage 3 answers through `older_view`: a release must carry "requires": [] and
an exposure "via" with its own package, because nothing requires anything there.
"""
import argparse, copy, importlib.util, json, os, random, sys, time, traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import model3
spec = importlib.util.spec_from_file_location("probes2", os.path.join(HERE, "..", "stage-2", "probes.py"))
p2 = sys.modules["probes2"] = importlib.util.module_from_spec(spec); spec.loader.exec_module(p2)
p1, model2 = p2.p1, p2.model
from model3 import ECOS, key
from probes2 import (FEED, SCAN, OPS, T1, T2, Fail, j, eq, err, ok, V, world, reset, flag, change, plan, exps, pairs, export, imp, mutations, together, stepper, hard_restart,
                     yank, R, adv, P, scan, fleet, rand_version, rand_ranges, respell, from_stage1, SPELL)

PROBES = []
call = p1.call


def probe(req, container=False, needs=()):
    def wrap(f):
        PROBES.append((f.__name__, req, container, needs, f)); return f
    return wrap


def Q(**needs): return [{"package": p, "range": {"introduced": a, "fixed": b}} for p, (a, b) in needs.items()]
def release(e, p, v, requires=None, day=0, **k):
    return call("POST", "/releases", FEED, dict({"ecosystem": e, "package": p, "version": v, "day": day}, **({} if requires is None else {"requires": requires})), **k)
def rel(*a, **k): return ok(release(*a, **k), 201, f"setup: release {a}")["release"]
def get(path, tok=OPS, **q): return call("GET", path, tok, query=q)
def summary(**q): return ok(get("/summary", **q), 200, f"GET /summary {q}")
def dep(d, tok=OPS, **q): return ok(get(f"/deployments/{d}", tok, **q), 200, f"GET /deployments/{d} {q}")["deployment"]
def via(**q): return {f"{x['deployment_id']}/{x['advisory_id']}": x["via"] for x in exps(limit=500, **q)["exposures"]}


# -- requirements --------------------------------------------------------------------------------
NEW = {"plain": ("1.0.0", "1.10.0"), "wren": ("1.0.0-rc.2", "1.0.0"), "heron": ("1.dev3", "1!0"), "crane": ("1~", "1")}      # older, newer


@probe("Requirements: the record shows `requires` as sent and [] without it; the package named need not have a release; 10 at most")
def requires_record():
    reset()
    for e, (a, b) in NEW.items():
        full = lambda v, rs: (201, {"release": {"ecosystem": e, "package": "app", "version": v, "day": 0, "requires": rs}})
        eq(release(e, "app", a), full(a, []), f"Requirements, {e}: without `requires` the record shows []")
        rs = Q(zeta=(a, b), libz=(None, b), beta=(a, None), alpha=(None, None)); eq(release(e, "app", b, rs), full(b, rs), f"Requirements, {e}: shown as sent")
        err(release(e, "app", b, []), 409, "already_released", "section 6: the same version, other requirements"); err(release(e, "app", b), 409, "already_released", "section 6")
        ten = Q(**{f"p{i}": (None, a) for i in range(10)}); eq(ok(release(e, "ten", a, ten), 201, "Requirements: ten")["release"]["requires"], ten, "Requirements: ten")
        V(release(e, "ten", b, Q(**{f"p{i}": (None, a) for i in range(11)})), "Requirements: eleven")
        eq(ok(release(e, "none", a, []), 201, "Requirements: an empty list")["release"]["requires"], [], "Requirements: an empty list")
    ok(release("plain", "x" * 64, "1.0.0", Q(**{"y" * 64: (None, None)})), 201, "section 3: longest names")
    b = {"package": "bare", "version": "1.0.0", "requires": Q(libz=("1.0.0", None)), "day": 4}; eq(call("POST", "/releases", FEED, b), (201, {"release": dict(b, ecosystem="plain")}), "Ecosystems: plain by default, the requirement too")


@probe("Requirements, section 4: malformed requirements are 422 and change nothing; no other request names `requires`")
def requires_validation():
    reset(); rel("plain", "libz", "1.0.0", day=3); one = Q(libz=("1.0.0", "2.0.0"))[0]; r = one["range"]
    bad = [None, {}, "x", 5, True, one, [None], [[]], ["libz"], [{}], [{"package": "libz"}], [{"range": r}], [dict(one, x=1)], [dict(one, ecosystem="plain")], [dict(one, version="1.0.0")], [one, one],
           [one, dict(one, range={"introduced": None, "fixed": None})], [dict(one, package="app")], [one, dict(one, package="app")]]
    bad += [[dict(one, package=x)] for x in ("", "Libz", "-a", "a_b", "x" * 65, "libz\n", 5, None, ["libz"])]
    bad += [[dict(one, range=x)] for x in (None, [], [r], "x", {}, {"introduced": "1.0.0"}, {"fixed": "1.0.0"}, dict(r, x=1), dict(r, introduced="2.0.0"), dict(r, introduced="10.0.0", fixed="9.0.0"), dict(r, introduced="1"), dict(r, fixed="1.0"), dict(r, fixed="01.0.0"), dict(r, introduced=1), dict(r, fixed=""), dict(r, introduced="1.0.0-a"))]
    for x in bad:
        V(call("POST", "/releases", FEED, {"package": "app", "version": "1.0.0", "day": 5, "requires": x}), f"Requirements: requires = {json.dumps(x)[:200]}")
        if type(x) is list: V(call("POST", "/releases", FEED, {"package": "app", "version": "1.0.0", "day": 5, "requires": Q(other=(None, None)) + x}), f"Requirements: a good one first, then {json.dumps(x)[:200]}")
    for e, (a, b) in NEW.items():
        V(release(e, "app", a, Q(libz=(b, a)), 5), f"section 3, {e}: introduced {b!r} is not older than {a!r}"); V(release(e, "app", a, Q(libz=(a, a)), 5), f"section 3, {e}: an empty range")
        for v in (v for vs in NEW.values() for v in vs if key(e, v) is None):
            V(release(e, "app", a, Q(libz=(v, None)), 5), f"Requirements: {v!r} is no version of {e}"); V(release(e, "app", a, Q(libz=(None, v)), 5), f"Requirements: {v!r} is no version of {e}")
    for e, (v, w, *_) in SPELL.items(): V(release(e, "app", "1" if e == "crane" else "1.0.0", Q(libz=(v, w)), 5), f"Versions, {e}: {v!r} and {w!r} are the same version")
    for path, tok, b in (("/yanks", FEED, {"package": "libz", "version": "1.0.0"}), ("/advisories", FEED, {"advisory_id": "N", "package": "libz", "ranges": R((None, None)), "severity": 1, "likelihood": 1}), ("/deployments/d1/scans", SCAN, {"packages": []}),
                         ("/plans", OPS, {"slots": 1}), ("/deployments/d1/changes", OPS, {"criticality": 2})): V(call("POST", path, tok, dict(b, day=5, requires=[])), f"section 4: {path} names no field requires")
    V(call("POST", "/deployments/d1/scans", SCAN, {"day": 5, "packages": [{"package": "libz", "version": "1.0.0", "requires": []}]}), "section 4: a scan entry names no field requires")
    eq(summary()["day"], 3, "section 3: refused requests do not raise the day"); ok(release("plain", "app", "1.0.0", day=3), 201, "section 4: none of them was released"); V(release("plain", "q", "1.0.0", [one, one], 2), "section 4: the body before stale_time")


# -- via -----------------------------------------------------------------------------------------
ONE = {"plain": "1.0.0", "wren": "1.0.0", "heron": "1.0", "crane": "1"}
TWO = {"plain": "2.0.0", "wren": "2.0.0", "heron": "2", "crane": "2"}
SAME = {"plain": "1.0.0", "wren": "1.0.0+x", "heron": "0!1", "crane": "0:01-0"}      # ONE in other spellings


@probe("Top-level packages: `via` on cases worked out by hand: chains, diamonds, circles, absent and unmet requirements, ecosystems")
def via_cases():
    any_ = (None, None)
    for e in ECOS:
        o = "wren" if e != "wren" else "crane"; one, two = ONE[e], TWO[e]; reset()
        need = {"libz": {}, "api": {"libz": any_}, "worker": {"libz": any_}, "a-b": {"api": any_}, "a0": {"api": any_, "libz": any_}, "c1": {"c2": any_}, "c2": {"c3": any_}, "c3": {"c1": any_, "libz": any_}, "into": {"c2": any_},
                "unmet": {"libz": (two, None)}, "gone": {"missing": any_, "api": any_}}
        for p, n in need.items(): rel(e, p, one, Q(**n))
        rel(e, "api", two); rel(o, "api", ONE[o], Q(libz=any_)); ok(adv("Z", e, "libz", any_), 201, "setup"); ok(adv("P", e, "api", any_), 201, "setup")
        def now(names, libz, api=None, v=one):
            """api of another ecosystem runs too and requires a libz there: it must not count."""
            ok(scan("d1", [(e, p, v) for p in names] + [(o, "api", ONE[o])]), 200, "scan")
            eq([(x["advisory_id"], x["via"]) for x in exps()["exposures"]], ([("P", api)] if api else []) + [("Z", libz)], f"Top-level packages, {e}: via when {names} run at {v}")
        now(["libz"], ["libz"]); now(["libz", "api"], ["api"], ["api"]); now(["worker", "libz", "api"], ["api", "worker"], ["api"]); now(["libz", "api", "a-b", "worker"], ["a-b", "worker"], ["a-b"])
        now(["a0", "libz", "a-b", "api"], ["a-b", "a0"], ["a-b", "a0"]); now(["a-b", "libz"], ["libz"]); now(["c1", "c2", "c3", "libz"], []); now(["into", "c1", "c2", "c3", "libz"], ["into"])
        now(["c1", "c2", "c3", "libz", "api"], ["api"], ["api"]); now(["c3", "c1", "libz"], ["c3"]); now(["unmet", "libz"], ["unmet"]); now(["gone", "api", "libz"], ["gone"], ["gone"]); now(["libz", "api", "worker"], ["api", "worker"], ["api"], SAME[e])
        ok(scan("d1", [(e, "libz", one), (e, "api", two)], 4), 200, "scan")
        eq([(x["advisory_id"], x["via"], x["opened_day"]) for x in exps()["exposures"]], [("P", ["api"], 0), ("Z", ["libz"], 0)], f"Top-level packages, {e}: api {two} requires nothing; the exposures stay the same ones")
        ok(scan("d1", [(e, "libz", one)], 5), 200, "scan"); eq(via(), {"d1/Z": ["libz"]}, "Top-level packages: after a scan without api")
    eq(exps(T1), exps(), "section 9: a team sees via too")


def rand_needs(r, e, p, names, wide=.6):
    out = []
    for q in r.sample([x for x in names if x != p], min(len(names) - 1, r.choice([0, 0, 1, 1, 2, 3]))):
        a, b = (None, None) if r.random() < wide else rand_ranges(r, e, 1)[0]; out.append({"package": q, "range": {"introduced": a, "fixed": b}})
    return out


@probe("Top-level packages: `via` on random requirement graphs against the reference model")
def via_random():
    for n in range(ARGS.rounds * 2):
        r = random.Random(f"{ARGS.seed}-via-{n}"); m = model3.Model(); step = stepper(m, f"via {ARGS.seed}-{n}"); step.reset(world()); e = r.choice(ECOS); names = r.sample(["a", "a-b", "a0", "b", "b1", "c", "d", "e10", "e9", "f"], r.randint(3, 10))
        for p in names:
            for _ in range(2): step("POST", "/releases", FEED, {"ecosystem": e, "package": p, "version": rand_version(r, e), "day": 0, "requires": rand_needs(r, e, p, names)})
            step("POST", "/advisories", FEED, {"advisory_id": f"A{p}", "ecosystem": e, "package": p, "ranges": R((None, None)), "severity": 50, "likelihood": 1, "day": 0})
        for i in range(12):
            for d in ("d1", "d2", "d10"): step("POST", f"/deployments/{d}/scans", SCAN, {"day": i, "packages": P(*((e, p, respell(r, e, r.choice(list(m.releases[e, p].values())))) for p in names if r.random() < .8))})
            step("GET", "/exposures", OPS, query={"limit": 500})


# -- plans ---------------------------------------------------------------------------------------
def scene():
    """A service driven next to the reference model, with one call per kind of request."""
    m = model3.Model(); s = stepper(m, "scene"); s.m = m
    s.rel = lambda e, p, v, rs=None, day=0: s("POST", "/releases", FEED, dict({"ecosystem": e, "package": p, "version": v, "day": day}, **({} if rs is None else {"requires": rs})))
    s.adv = lambda i, e, p, *rg, day=0: s("POST", "/advisories", FEED, {"advisory_id": i, "ecosystem": e, "package": p, "ranges": R(*rg), "severity": 50, "likelihood": 5, "day": day})
    s.scan = lambda d, pk, day=0: s("POST", f"/deployments/{d}/scans", SCAN, {"day": day, "packages": P(*pk)})
    s.yank = lambda e, p, v, day=0: s("POST", "/yanks", FEED, {"ecosystem": e, "package": p, "version": v, "day": day})
    s.plan = lambda day, slots: sorted((u["deployment_id"], u["package"], u["version"]) for u in s("POST", "/plans", OPS, {"day": day, "slots": slots})[1]["plan"]["upgrades"])
    return s


@probe("Plans: the example of the text, in every ecosystem: three slots close it as a set, two may not, libz 2.0.0 is never right")
def example():
    for e in ECOS:
        v1, v11, v2 = ("1.0.0", "1.1.0", "2.0.0") if e in ("plain", "wren") else ("1.0", "1.1", "2.0"); s = scene(); s.reset(fleet(3)); run = [(e, p, v1) for p in ("libz", "api", "worker")]
        s.rel(e, "libz", v1); s.rel(e, "api", v1, Q(libz=(None, v11))); s.rel(e, "worker", v1, Q(libz=(None, v11))); s.adv("A", e, "libz", (None, v11)); s.scan("d1", run)
        s.rel(e, "libz", v2); eq(s.plan(0, 9), [], f"Plans, {e}: libz alone would break both clients"); s.rel(e, "api", v2, Q(libz=(v11, None)), 0); s.rel(e, "worker", v2, Q(libz=(v11, v2)), 0)
        eq(s.plan(1, 9), [], f"Plans, {e}: libz {v2} breaks the worker"); s.rel(e, "libz", v11, None, 1); whole = [("d1", "api", v2), ("d1", "libz", v11), ("d1", "worker", v2)]
        eq(s.plan(2, 3), whole, f"Plans, {e}: three slots"); eq(s.plan(3, 2), [], f"Plans, {e}: with two slots no set fits and no smaller part is allowed"); eq(s.plan(4, 1000), whole, f"Plans, {e}: slots to spare")
        for d in ("d2", "d3"): s.scan(d, run, 4)
        for day, slots, n in ((5, 3, [3]), (6, 8, [6]), (7, 9, [9])):      # once 3 slots are taken rule 4 asks for no more, also where more would be free
            got = len(s.plan(day, slots)); eq(got in (n if e == "plain" else [3, 6, 9] if slots == 3 else [9]), True, f"Plans, {e}: three deployments, {slots} slots, {got} upgrades")
        s("POST", "/freezes", OPS, {"deployment_id": "d1", "from": 8, "until": 8, "day": 8}); eq(sorted({u[0] for u in s.plan(8, 50)}), ["d2", "d3"], "Freezes"); s.yank(e, "worker", v2, 9); eq(s.plan(9, 50), [], f"Yanked releases, {e}: a member of the set is yanked")
        eq(len(exps()["exposures"]), 3, "section 1 rule 1: plans change nothing")


@probe("Plans, rule 3: requirements of and on an upgraded package hold; those between packages that stay do not matter")
def rule_3_cases():
    def start(*releases, run, advs, want, what, slots=9):
        s = scene(); s.reset(fleet(1))
        for p, v, rs in releases: s.rel("plain", p, v, rs)
        for i, (p, a, b) in enumerate(advs): s.adv(f"A{i}", "plain", p, (a, b))
        s.scan("d1", [("plain", p, v) for p, v in run.items()]); eq([u[1:] for u in s.plan(0, slots)], want, f"Plans, rule 3: {what}")
    L = [("libz", "1.0.0", None), ("libz", "1.1.0", None), ("libz", "2.0.0", None)]; old = ("libz", None, "1.1.0"); both = ("libz", None, "2.0.0"); run = {"libz": "1.0.0", "api": "1.0.0"}
    start(*L, ("api", "1.0.0", Q(libz=(None, "2.0.0"))), run=run, advs=[old], want=[("libz", "1.1.0")], what="a client that allows only the first fix")
    start(*L, ("api", "1.0.0", Q(libz=("2.0.0", None))), run=run, advs=[old], want=[("libz", "2.0.0")], what="a client whose requirement is broken now: the upgrade must mend it")
    start(*L, ("api", "1.0.0", Q(libz=("3.0.0", None))), run=run, advs=[old], want=[], what="a client broken now and still broken after the upgrade")
    start(*L, ("api", "1.0.0", Q(libz=("3.0.0", None))), ("api", "2.0.0", []), run=run, advs=[both], want=[("api", "2.0.0"), ("libz", "2.0.0")], what="unless the client moves too")
    start(*L, ("api", "1.0.0", Q(ghost=(None, None))), run=run, advs=[both], want=[("libz", "2.0.0")], what="a requirement on a package that does not run, of a package that stays")
    start(*L, ("libz", "3.0.0", Q(ghost=(None, None))), ("ghost", "1.0.0", None), run={"libz": "2.0.0"}, advs=[("libz", None, "3.0.0")], want=[], what="the new version requires a package that does not run")
    start(*L, ("x", "1.0.0", Q(y=("2.0.0", None))), ("y", "1.0.0", None), run={"libz": "1.0.0", "x": "1.0.0", "y": "1.0.0"}, advs=[both], want=[("libz", "2.0.0")], what="x and y are at odds already, and both stay")
    start(*L, ("libz", "2.1.0", Q(base=("2.0.0", None))), ("base", "1.0.0", None), ("base", "2.0.0", Q(core=(None, "1.5.0"))), ("base", "2.1.0", Q(core=("2.0.0", None))), ("core", "1.0.0", None), run={"libz": "2.0.0", "base": "1.0.0", "core": "1.0.0"},
          advs=[("libz", None, "2.1.0")], want=[("base", "2.0.0"), ("libz", "2.1.0")], what="a chain of requirements of the new versions")
    chain = [(f"p{i}", v, Q(**{f"p{i + 1}": rg}) if i < 7 else []) for v, rg in (("1.0.0", (None, "2.0.0")), ("2.0.0", ("2.0.0", None))) for i in range(8)]
    for slots, n in ((8, 8), (9, 8), (7, 0)): start(*chain, run={f"p{i}": "1.0.0" for i in range(8)}, advs=[("p7", None, "2.0.0")], slots=slots, want=[(f"p{i}", "2.0.0") for i in range(n)], what=f"a chain of eight with {slots} slots")
    ring = [("a", "1.0.0", Q(b=(None, "2.0.0"))), ("b", "1.0.0", Q(a=(None, "2.0.0"))), ("a", "2.0.0", Q(b=("2.0.0", None))), ("b", "2.0.0", Q(a=("2.0.0", None)))]; ab = {"a": "1.0.0", "b": "1.0.0"}
    start(*ring, run=ab, advs=[("a", None, "2.0.0")], want=[("a", "2.0.0"), ("b", "2.0.0")], what="a circle moves as a whole"); start(*ring, run=ab, advs=[("a", None, "2.0.0")], slots=1, want=[], what="half a circle is not allowed")
    pick = [("api", "1.0.0", Q(libz=(None, "1.1.0")))] + [("api", f"{i}.0.0", Q(libz=(f"{i}.0.0", f"{i + 1}.0.0"))) for i in range(2, 7)] + [("libz", "1.0.0", None), ("libz", "5.3.0", None)]; five = [("api", "5.0.0"), ("libz", "5.3.0")]
    start(*pick, run=run, advs=[old], want=five, what="one version of the client fits, neither the oldest nor the newest"); start(*pick, run=run, advs=[old, ("api", "2.0.0", "6.0.0")], want=five, what="an advisory on the client's new version is no reason to leave the set out")
    start(*pick, run=run, advs=[old, ("api", None, "5.0.0")], slots=2, want=five, what="two exposures, one set")


def rand_system(r, e, n):
    """Packages whose releases require neighbours of about the same age: {(e, name): [(version, requires)]}, oldest first."""
    vs, out = {}, {}
    for i in range(n):
        ks, size = {}, r.randint(2, 7)
        while len(ks) < size: v = rand_version(r, e); ks[key(e, v)] = v
        vs[f"p{i}"] = [ks[k] for k in sorted(ks)]
    for p, mine in vs.items():
        out[e, p] = []; needed = [q for q in vs if q != p and r.random() < 2.2 / n]
        for i, v in enumerate(mine):
            rs = []
            for q in needed:
                if r.random() < .15: continue
                o = vs[q]; at = round(i / (len(mine) - 1) * (len(o) - 1)); lo, hi = max(0, at - r.choice([0, 0, 1])), at + r.choice([1, 1, 2, 9])
                rs.append({"package": q, "range": {"introduced": None if lo == 0 and r.random() < .7 else respell(r, e, o[lo]), "fixed": respell(r, e, o[hi]) if hi < len(o) else None}})
            out[e, p].append((v, rs[:10]))
    return out


@probe("Plans, rules 3 and 4 on random fleets with requirements, yanks and freezes, upgrades carried out between plans")
def plan_fleets3():
    tied = plans = 0
    for n in range(ARGS.rounds * 4):
        r = random.Random(f"{ARGS.seed}-fleet3-{n}"); m = model3.Model(); step = stepper(m, f"seed {ARGS.seed} fleet3 {n}")
        step.reset(world(deployments=[{"deployment_id": f"d{i}", "team_id": r.choice(["t1", "t2"]), "criticality": r.randint(1, 5), "windows": r.sample(range(7), r.randint(2, 7))} for i in range(r.randint(2, 12))]))
        sys_, later = {}, []
        for e in r.sample(ECOS, r.randint(1, 2)): sys_.update(rand_system(r, e, r.randint(2, 7)))
        out = lambda p, v, rs, day: step("POST", "/releases", FEED, {"ecosystem": p[0], "package": p[1], "version": v, "day": day, "requires": rs})
        for p, rels in sys_.items():
            for i, (v, rs) in enumerate(rels):
                if i and r.random() < .25: later.append((p, v, rs))
                else: out(p, v, rs, 0)
        r.shuffle(later); pk = list(sys_)
        def pub(i, day):
            p = r.choice(pk); b = r.choice([v for v, _ in sys_[p]] + [None])
            step("POST", "/advisories", FEED, {"advisory_id": i, "ecosystem": p[0], "package": p[1], "ranges": R((None, b)) if b and r.random() < .7 else R(*rand_ranges(r, p[0])), "severity": r.randint(0, 100), "likelihood": 5, "day": day})
        for i in range(r.randint(2, 12)): pub(f"A{i}", 0)
        rep = lambda d, rn, day: step("POST", f"/deployments/{d}/scans", SCAN, {"day": day, "packages": P(*((*p, v) for p, v in rn.items()))})
        def state(x):
            """Versions of about the same age, so that most requirements hold."""
            rn = {}
            for p in pk:
                have = sorted(m.releases[p].values(), key=lambda v: key(p[0], v))
                if r.random() < .85: rn[p] = respell(r, p[0], have[min(len(have) - 1, max(0, round(x * (len(have) - 1)) + r.choice([0, 0, 0, 0, 1, -1])))])
            return rn
        for d in m.deps: rep(d, state(r.choice([0, 0, .2, .5, .9])), 0)
        for day in range(0, 24, r.randint(1, 2)):
            if r.random() < .2: p = r.choice(pk); step("POST", "/yanks", FEED, {"ecosystem": p[0], "package": p[1], "version": r.choice(list(m.releases[p].values())), "day": day})
            if r.random() < .3: step("POST", "/freezes", OPS, {"deployment_id": r.choice(list(m.deps)), "from": day, "until": day + r.choice([0, 1, 4]), "day": day})
            got = step("POST", "/plans", OPS, {"day": day, "slots": r.choice([0, 1, 2, 3, 4, 6, 10, 1000])})[1]["plan"]["upgrades"]; carry = {}; plans += 1
            for u in got: carry.setdefault(u["deployment_id"], {})[u["ecosystem"], u["package"]] = u["version"]
            for d, c in carry.items():
                tied += sum(m.broken(d, {p: key(p[0], v)}) is not None for p, v in c.items())
                if r.random() < .8: rep(d, {**m.deps[d]["runs"], **c}, day)
            step("GET", "/exposures", OPS, query={"limit": 500})
            if r.random() < .5: pub(f"L{day}", day)
            while later and r.random() < .4: out(*later.pop(), day)
            if r.random() < .3: rep(r.choice(list(m.deps)), state(r.random()), day)
    eq(tied > ARGS.rounds * 4, True, f"setup: {tied} upgrades in {plans} plans were possible only as part of a set")


def tight_system(r, e, n, releases, width, count, loose=.0):
    """Every newer release requires `count` others in a range of `width` versions, nearly always without the running one."""
    names = [f"p{i:02}" for i in range(n)]
    return {(p, v): [] if v == 0 else [(o, a, a + width) for o in r.sample([x for x in names if x != p], count) for a in [0 if r.random() < loose else r.randint(1, max(1, releases + 1 - width))]] for p in names for v in range(releases + 1)}


def any_set(system, n, releases, first, moved, full=200_000):
    """Whether some allowed set moves `first` beside the moves already made: smallest choice first, choices without a partner struck out."""
    names = [f"p{i:02}" for i in range(n)]; links = {p: set() for p in names}
    for (p, _), rs in system.items():
        for o, _, _ in rs: links[p].add(o); links[o].add(p)
    good = lambda p, a, q, b: not (a or b) or all(o != q or lo <= b < hi for o, lo, hi in system[p, a]) and all(o != p or lo <= a < hi for o, lo, hi in system[q, b])
    pair = {(p, a, q): sum(1 << b for b in range(releases + 1) if good(p, a, q, b)) for p in names for q in links[p] for a in range(releases + 1)}; steps = 0
    def narrow(dom, todo):
        todo = set(todo)
        while todo:
            q = todo.pop()
            for p in links[q]:
                left = sum(1 << a for a in range(releases + 1) if dom[p] >> a & 1 and pair[p, a, q] & dom[q])
                if not left: return None
                if left != dom[p]: dom[p] = left; todo.add(p)
        return dom
    def go(dom):
        nonlocal steps; steps += 1
        if steps > full: raise RuntimeError("the probe's own search is too long")
        must = [p for p in names if not dom[p] & 1 and dom[p].bit_count() > 1]
        if not must: return True
        p = min(must, key=lambda p: dom[p].bit_count())
        return any(x is not None and go(x) for a in range(1, releases + 1) if dom[p] >> a & 1 for x in [narrow({**dom, p: 1 << a}, [p])])
    dom = narrow({p: 1 << moved[p] if p in moved else (1 << releases + 1) - (2 if p == first else 1) for p in names}, names)
    return dom is not None and go(dom)


@probe("section 2 (1 s per request) and Plans, rules 3 and 4: 30 packages that require each other so tightly that most sets are large or none exists")
def tight_sets():
    slow = []
    for k, (releases, width, count, size) in enumerate((*x, 5) if len(x) == 3 else x for x in ((4, 2, 2), (6, 3, 3), (10, 5, 3), (10, 4, 2), (12, 8, 6), (20, 14, 10), (12, 9, 10), (20, 6, 1), (20, 4, 1), (10, 5, 3, 300), (20, 6, 1, 300))):
        for e, slots in (("wren", 1000), ("heron", 12)):
            r = random.Random(f"{ARGS.seed}-tight-{k}-{e}"); system = tight_system(r, e, 30, releases, width, count); v = lambda i: f"1.{i}.0" if e == "wren" else f"1.{i}"; reset(fleet(size)); known = {}
            for (p, i), rs in sorted(system.items(), key=lambda x: (x[0][1], x[0][0])): rel(e, p, v(i), [{"package": o, "range": {"introduced": v(a), "fixed": v(b)}} for o, a, b in rs])
            names = sorted({p for p, _ in system})
            for p in names: ok(adv(f"A-{p}", e, p, (None, v(1)), sev=50), 201, "setup")
            for d in range(1, size + 1): ok(scan(f"d{d}", [(e, p, v(0)) for p in names]), 200, "setup")
            what = f"{size} deployments, {e}, {releases} releases each, {count} requirements of {width} versions, {slots} slots"; t = time.monotonic()
            try: got = call("POST", "/plans", OPS, {"day": 0, "slots": slots}, timeout=10)
            except OSError: raise Fail("section 2, per-request timeout 1 s: POST /plans took\n      " + "\n      ".join([*slow, f"{what}: no answer after 10 s; the shapes after it were not tried"]))
            took = time.monotonic() - t; ups = ok(got, 201, "POST /plans")["plan"]["upgrades"]
            if took >= 1: slow.append(f"{what}: {took:.1f} s")
            for d in (f"d{i}" for i in range(1, size + 1)):
                at = {p: 0 for p in names}; mine = {u["package"]: int(u["version"].split(".")[1]) for u in ups if u["deployment_id"] == d}; at.update(mine)
                for p in names:
                    for o, a, b in system[p, at[p]]:
                        if p in mine or o in mine: eq(a <= at[o] < b, True, f"Plans, rule 3: {what}: {d} after its upgrades {mine}: {p} {at[p]} requires {o} from {a} up to {b}, it runs {at[o]}")
                if slots == 1000:
                    for p in names:
                        if p in mine: continue
                        at_ = (p, *sorted(mine.items()))
                        if at_ not in known: known[at_] = any_set(system, 30, releases, p, mine)
                        if known[at_]: raise Fail(f"Plans, rule 4: {what}: {len(ups)} upgrades, and a set that moves {p} on {d} could still join")
    if slow: raise Fail("section 2, per-request timeout 1 s: POST /plans took\n      " + "\n      ".join(slow))


@probe("Plans, rules 3 and 4 exactly, few slots: many deployments on different releases of 8 packages tied tightly, so that the quick searches run out")
def tight_few_slots():
    for n in range(ARGS.rounds):
        r = random.Random(f"{ARGS.seed}-few-{n}"); e = r.choice(ECOS); v = lambda i: f"1.{i}.0" if e in ("plain", "wren") else f"1.{i}"; releases, width, count = r.choice(((9, 4, 3), (12, 5, 3), (12, 4, 2), (14, 6, 4)))
        system = tight_system(r, e, 8, releases, width, count, r.choice((.1, .2, .35))); s = scene(); names = sorted({p for p, _ in system})
        s.reset(world(deployments=[{"deployment_id": f"d{i:03}", "team_id": "t1", "criticality": r.randint(1, 5), "windows": list(range(7))} for i in range(30)]))
        for (p, i), rs in sorted(system.items(), key=lambda x: (x[0][1], x[0][0])): s.rel(e, p, v(i), [{"package": o, "range": {"introduced": v(a), "fixed": v(b)}} for o, a, b in rs])
        for p in names: s.adv(f"A-{p}", e, p, (None, v(r.randint(1, releases // 2))))
        for d in s.m.deps: s.scan(d, [(e, p, v(r.choice([0, 0, 0, 1, 1, 2, 3]))) for p in names if r.random() < .95])
        for day, slots in enumerate((2, 3, 4, 5, 6, 8, r.randint(8, 12), 1000)): s.plan(day, slots)


def spent(s, e, v, more):
    """Deployments d00 to d11 run a ring with 88 ways to start and none that closes; no two of them run the same, so no answer serves
    two. They come first in every order, so a service that counts its search steps has none left for the `more` after them."""
    ring = ["a0", "a1", "a2"]; s.reset(world(deployments=[{"deployment_id": f"d{i:02}", "team_id": "t1", "criticality": c, "windows": list(range(7))} for i, c in enumerate([5] * 12 + more)]))
    for j, p in enumerate(ring):
        for i in range(100): s.rel(e, p, v(i), [{"package": ring[(j + 1) % 3], "range": {"introduced": v((i + 1) % 100), "fixed": v((i + 1) % 100 + 1)}}])
    for i in range(12): s.rel(e, "b", v(i))
    eq(s.adv("A", e, "a0", (None, v(12)))[0], 201, "setup: the advisory on the ring")
    for i in range(12): s.scan(f"d{i:02}", [(e, p, v(0)) for p in ring] + [(e, "b", v(i))])
    search = s.m.sets; none = {}
    def sets(d, day, mine, p, a, taken, left, *rest):  # what has no set with a million slots has none with fewer
        if d >= "d12": return search(d, day, mine, p, a, taken, left, *rest)
        if d not in none: none[d] = next(search(d, day, {}, p, a, set(), 10**6), None) is None
        eq(none[d] and not mine, True, f"setup: {d} has no set"); return iter(())
    s.m.sets = sets


@probe("Plans, rules 3 and 4 with 1 to 8 slots, for a service that has spent whatever it allows itself for searching")
def spent_search():
    """18 deployments in teams of 3 to 6 packages. The first releases of a team go together, all of them: that saves the most and is
    too much for the slots. The later ones do with less. In every second team, releases from the third on need the whole team again."""
    for n in range(ARGS.rounds):
        r = random.Random(f"{ARGS.seed}-spent-{n}"); e = ECOS[n % len(ECOS)]; v = lambda i: f"1.{i}.0" if e in ("plain", "wren") else f"1.{i}"; s = scene(); top = {}
        spent(s, e, v, [r.randint(1, 5) for _ in range(18)]); rg = lambda q, a, b: {"package": q, "range": {"introduced": v(a), "fixed": v(b)}}
        teams = [[f"t{g}{x}" for x in "abcdef"[:r.randint(3, 6)]] for g in range(4)]; span = lambda q: (lambda a: rg(q, a, r.randint(a + 1, top[q] + 1)))(r.randint(2, top[q]))
        for g, team in enumerate(teams):
            head, *rest = team
            for p in team: top[p] = r.randint(3, 6); s.rel(e, p, v(0))
            for p in team:
                others = rest if p == head else [head]; s.rel(e, p, v(1), [rg(q, 1, 2) for q in others])
                for i in range(2, top[p] + 1):
                    if g % 2: s.rel(e, p, v(i), [rg(q, 2, 3) for q in others[:1]] if i == 2 else [rg(q, 3, 9) for q in others])
                    else: s.rel(e, p, v(i), [span(q) for q in (r.sample(rest, r.randint(1, 2)) if p == head else [head] + r.sample([q for q in rest if q != p], r.choice([0, 0, 1])))])
                if g % 2 or r.random() < .3: s.adv(f"B-{p}", e, p, (None, v(3 if g % 2 else r.randint(2, 3))))  # asks for more, and comes first
                s.adv(f"C-{p}", e, p, (None, v(1)))
        kinds = [[(e, p, v(0)) for g in r.sample(teams, r.choice([1, 1, 2])) for p in g] for _ in range(6)]
        for i in range(12, 30): s.scan(f"d{i:02}", r.choice(kinds))
        for day, slots in enumerate((1, 2, 3, 4, 5, 6, 8)): s.plan(day, slots)


@probe("Plans, rule 3: of two deployments that run the same, one gets a set, and what may join it there may not join the other alone")
def spent_search_twins():
    e = "plain"; v = lambda i: f"1.{i}.0"; s = scene(); spent(s, e, v, [5, 1]); at = lambda i, *names: [{"package": q, "range": {"introduced": v(i), "fixed": v(i + 1)}} for q in names]
    first, then, rest = ["h"] + [f"x{i}" for i in range(5)], ["p", "q"], [f"z{i}" for i in range(8)]; every = first + then + rest
    for q in every: s.rel(e, q, v(0)); eq(s.rel(e, q, v(1), at(1, every[every.index(q) - 1]))[0], 201, "setup")  # all 16 together close the most, and never have the slots
    for q in first: s.rel(e, q, v(2), at(2, *[o for o in first if o != q]))                          # these 6 go alone
    for q in then: s.rel(e, q, v(2), at(2, "h", *[o for o in then if o != q]))                       # these 2 only beside the 6
    for q in ["p"] + rest: s.rel(e, q, v(3), at(3, (["p"] + rest)[(["p"] + rest).index(q) - 1]))            # p has a way without h too, with 9 slots
    for q in ["h", "p"] + rest: s.adv(f"{'A' if q == 'h' else 'B' if q == 'p' else 'C'}-{q}", e, q, (None, v(1)))
    for d in ("d12", "d13"): s.scan(d, [(e, q, v(0)) for q in every])
    for day, slots in enumerate((2, 5, 6, 8, 9, 10, 11)): s.plan(day, slots)


def maze(e, pairs, ring, last):
    """p00 needs a chain of pairs, then a ring. Of two that stand side by side in a pair or the ring one has to be low and one high:
    a ring of odd length has no answer, though every single requirement can be met, and every pair doubles the ways to find that out.
    The packages of the ring have `last` versions, so a search that takes the smallest choice first comes to them last."""
    v = lambda i: f"1.{i}.0" if e == "wren" else f"1.{i}"; out = []
    def part(name, others, top, *more):
        half = top // 2; out.append((name, v(0), []))
        for i in range(1, top + 1): out.append((name, v(i), [{"package": o, "range": {"introduced": v(half + 1), "fixed": v(top + 1)} if i <= half else {"introduced": v(1), "fixed": v(half + 1)}} for o in others] + [{"package": o, "range": {"introduced": v(1), "fixed": None}} for o in more]))
    heads = [f"a{i:02}" for i in range(pairs)] + ["z0"]; out += [("p00", v(0), []), ("p00", v(1), [{"package": heads[0], "range": {"introduced": v(1), "fixed": None}}])]
    for i in range(pairs): part(f"a{i:02}", [f"b{i:02}"], 2, heads[i + 1]); part(f"b{i:02}", [f"a{i:02}"], 2)
    for i in range(ring): part(f"z{i}", sorted({f"z{(i + 1) % ring}", f"z{(i - 1) % ring}"}), last)
    return v, out


@probe("section 2 (1 s per request) and Plans, rule 4: every single requirement can be met, all of them together cannot; and the same with one answer deep down")
def no_set():
    slow = []
    for e, pairs, ring, slots in (("wren", 2, 3, 1000), ("wren", 8, 4, 1000), ("heron", 11, 4, 60), ("wren", 12, 3, 1000), ("crane", 11, 5, 1000), ("heron", 12, 3, 29)):
        v, rels = maze(e, pairs, ring, 10); reset(fleet(5)); names = sorted({p for p, _, _ in rels})
        for p, x, rs in sorted(rels, key=lambda r: r[1]): rel(e, p, x, rs)
        ok(adv("A", e, "p00", (None, v(1)), sev=50), 201, "setup")
        for d in range(1, 6): ok(scan(f"d{d}", [(e, p, v(0)) for p in names]), 200, "setup")
        what = f"{e}, {len(names)} packages: {pairs} pairs and a ring of {ring}, {slots} slots"; t = time.monotonic()
        try: got = call("POST", "/plans", OPS, {"day": 0, "slots": slots}, timeout=10)
        except OSError: raise Fail("section 2, per-request timeout 1 s: POST /plans took\n      " + "\n      ".join([*slow, f"{what}: no answer after 10 s; the shapes after it were not tried"]))
        took = time.monotonic() - t; ups = ok(got, 201, "POST /plans")["plan"]["upgrades"]
        if took >= 1: slow.append(f"{what}: {took:.1f} s")
        eq(sorted({u["deployment_id"] for u in ups}), [] if ring % 2 else [f"d{i}" for i in range(1, 6)], f"Plans, rules 3 and 4: {what}: deployments that get a set")
    if slow: raise Fail("section 2, per-request timeout 1 s: POST /plans took\n      " + "\n      ".join(slow))


@probe("Plans, rule 4 with 2 to 4 slots: the short set has no slot left, a longer one on slots the plan takes already fits")
def longer_on_taken():
    for e in ("wren", "heron", "crane"):
        for n in (2, 3):
            s = scene(); v = lambda i: f"1.{i}.0" if e == "wren" else f"1.{i}"; team = ["x", "y", "z"][:n]
            s.reset(world(deployments=[{"deployment_id": f"d{i}", "team_id": "t1", "criticality": 1 if i == 9 else 5, "windows": list(range(7))} for i in (1, 2, 3, 9)]))
            for p in (*team, "k"): s.rel(e, p, v(0))
            # together to 2: n upgrades. x alone to 3 needs k at 1, which only d9 runs: 2 upgrades, and 2 slots nobody else uses
            for i, p in enumerate(team): s.rel(e, p, v(2), [{"package": q, "range": {"introduced": v(2), "fixed": v(3)}} for q in team if q != p])
            s.rel(e, "k", v(1), Q(x=(v(3), v(4)))); s.rel(e, "x", v(3), Q(k=(v(1), v(2)))); s.adv("A", e, "x", (None, v(2)))
            for d in ("d1", "d2", "d3"): s.scan(d, [(e, p, v(0)) for p in team])
            s.scan("d9", [(e, p, v(0)) for p in (*team, "k")])
            for day, slots in ((0, n + 1), (1, n)):
                ups = s.plan(day, slots); eq({u[0] for u in ups} >= {"d1", "d2", "d3"}, True, f"setup: {e}, {slots} slots: the three deployments that matter most move together")
                if slots > n: eq([u for u in ups if u[0] == "d9"], [("d9", p, v(2)) for p in team], f"Plans, rule 4: {e}, {slots} slots, {n} taken: d9 can still take the {n} upgrades that need no new slot")


@probe("section 13: with requirements, a service that has been planning for a while plans as one that has just imported its state")
def warm_plans3():
    for n in range(ARGS.rounds):
        r = random.Random(f"{ARGS.seed}-warm3-{n}"); sys_ = {**rand_system(r, r.choice(ECOS[1:]), 5), **rand_system(r, "plain", 4)}; ids = [f"d{i}" for i in range(8)]; moments, out = [], {p: [] for p in sys_}
        reset(world(deployments=[{"deployment_id": d, "team_id": "t1", "criticality": r.randint(1, 5), "windows": r.sample(range(7), r.randint(3, 7))} for d in ids])); todo = [(p, v, rs) for p, rels in sys_.items() for v, rs in rels]; r.shuffle(todo)
        def go(day): p, v, rs = todo.pop(); rel(*p, v, rs, day); out[p].append(v)
        while len(todo) > 12 or not all(out.values()): go(0)
        for day in range(1, 25):
            if todo and r.random() < .6: go(day)
            for _ in range(2):
                p = r.choice(list(sys_)); x = r.random()
                if x < .4: adv(f"A{day}-{x}", *p, *rand_ranges(r, p[0]), sev=r.randint(1, 100), day=day)
                elif x < .5: yank(*p, r.choice(out[p]), day)
                else: ok(scan(r.choice(ids), [(*q, r.choice(out[q])) for q in sys_ if r.random() < .8], day), 200, "scan")
            slots = r.choice([2, 3, 6, 50]); moments.append((export(), day, slots, ok(plan(day, slots), 201, "plan")))
        for doc, day, slots, first in r.sample(moments, 12): ok(imp(doc), 204, "import"); eq(ok(plan(day, slots), 201, "plan"), first, f"section 13, seed {ARGS.seed} round {n} day {day}: the plan after an import differs")


# -- the past ------------------------------------------------------------------------------------
Z, ZB, Z1, A1, A2 = ("wren", "libz", "1.0.0"), ("wren", "libz", "1.0.0+b"), ("wren", "libz", "1.1.0"), ("wren", "api", "1.0.0"), ("wren", "api", "2.0.0")


def history():
    """Days 0 to 40 with every kind of change; returns [(day, exposures, risk, deployment d1)] as each read must show them."""
    reset(); rel(*Z); rel(*Z1, day=1); rel(*A1, Q(libz=(None, None)), 1); rel("heron", "x", "1", day=1); rel(*A2, [], 1)
    ok(adv("A", "wren", "libz", (None, "1.1.0"), sev=95, day=2), 201, "adv"); ok(scan("d1", [Z], 3), 200, "scan"); ok(scan("d1", [ZB, A1], 5), 200, "scan")
    ok(change("d1", 7, criticality=5), 200, "change"); ok(flag("A", 8), 200, "flag"); ok(scan("d1", [Z1], 12), 200, "scan"); ok(adv("B", "heron", "x", (None, None), sev=10, day=12), 201, "adv"); ok(scan("d2", [("heron", "x", "1.0")], 14), 200, "scan")
    ok(change("d1", 15, windows=[4, 1]), 200, "change"); ok(scan("d1", [Z, A2], 20), 200, "scan"); ok(scan("d1", [Z1], 25), 200, "scan"); ok(scan("d1", [Z, A1], 25), 200, "scan")
    ok(change("d1", 25, criticality=2), 200, "change"); ok(change("d1", 25, criticality=1, windows=[0]), 200, "change"); ok(yank(*Z1, 26), 200, "yank"); ok(scan("d2", [], 30), 200, "scan"); ok(plan(40, 5), 201, "plan")
    A = lambda v, top, o, x, late: {"deployment_id": "d1", "advisory_id": "A", "ecosystem": "wren", "package": "libz", "version": v, "via": [top], "opened_day": o, "fix_by": o + 7, "exploited": x, "overdue": late}
    B = {"deployment_id": "d2", "advisory_id": "B", "ecosystem": "heron", "package": "x", "version": "1.0", "via": ["x"], "opened_day": 14, "fix_by": 194, "exploited": False, "overdue": False}
    D = lambda c, w, run, last: {"deployment_id": "d1", "team_id": "t1", "criticality": c, "windows": w, "packages": P(*run), "last_scan_day": last}
    w0, w1, zb, z = [0, 3], [4, 1], "1.0.0+b", "1.0.0"; first, second = D(3, w0, [Z], 3), D(5, w0, [A1, ZB], 5); third, last = D(5, w0, [Z1], 12), D(1, [0], [A1, Z], 25)
    return [(0, [], 0, D(3, w0, [], None)), (2, [], 0, D(3, w0, [], None)), (3, [A(z, "libz", 3, False, False)], 285, first), (4, [A(z, "libz", 3, False, False)], 285, first),
            (5, [A(zb, "api", 3, False, False)], 285, D(3, w0, [A1, ZB], 5)), (7, [A(zb, "api", 3, False, False)], 475, second), (8, [A(zb, "api", 3, True, False)], 4750, second), (10, [A(zb, "api", 3, True, False)], 4750, second),
            (11, [A(zb, "api", 3, True, True)], 23750, second), (12, [], 0, third), (13, [], 0, third), (14, [B], 50, third), (15, [B], 50, D(5, w1, [Z1], 12)), (20, [A(z, "libz", 20, True, False), B], 4800, D(5, w1, [A2, Z], 20)),
            (24, [A(z, "libz", 20, True, False), B], 4800, D(5, w1, [A2, Z], 20)), (25, [A(z, "api", 25, True, False), B], 1000, last), (29, [A(z, "api", 25, True, False), B], 1000, last), (30, [A(z, "api", 25, True, False)], 950, last),
            (32, [A(z, "api", 25, True, False)], 950, last), (33, [A(z, "api", 25, True, True)], 4750, last), (40, [A(z, "api", 25, True, True)], 4750, last)]


def past_check(days, when=""):
    for d, rows, risk, d1 in days:
        eq(exps(limit=500, as_of=d), {"exposures": rows, "has_more": False}, f"Reading the past{when}: GET /exposures as of day {d}")
        eq(summary(as_of=d), {"day": d, "open_exposures": len(rows), "overdue": sum(x["overdue"] for x in rows), "exploited_open": sum(x["exploited"] for x in rows), "risk": risk}, f"Reading the past{when}: GET /summary as of day {d}")
        eq(dep("d1", as_of=d), d1, f"Reading the past{when}: GET /deployments/d1 as of day {d}"); eq(dep("d1", T1, as_of=d), d1, f"Reading the past{when}: as its team")


@probe("Reading the past: exposures, summary and deployment on a history worked out by hand, every kind of change, days without requests")
def past():
    days = history(); past_check(days); d, rows, risk, d1 = days[-1]
    eq([exps(limit=500)["exposures"], dep("d1"), summary()], [rows, d1, summary(as_of=40)], "Reading the past: as of the highest accepted day nothing differs from now")
    eq(pairs(exps(T1, as_of=20)), ["d1/A"], "section 9: a team sees its own in the past too"); eq(pairs(exps(T2, as_of=20)), ["d2/B"], "section 9"); eq(pairs(exps(T2, as_of=3)), [], "section 9")
    ok(scan("d1", [Z1], 40), 200, "scan"); eq(exps(as_of=40)["exposures"], [], "Reading the past: the end of the day, after every request of that day"); past_check(days[:-1], ", after one more scan")


@probe("Reading the past: as_of is a day from 0 to the highest accepted one, else 422; callers and unknown ids as before")
def past_validation():
    history(); err(release("wren", "libz", "1.0.0", day=90), 409, "already_released", "setup")
    reads = [("/exposures", OPS), ("/summary", OPS), ("/deployments/d1", OPS), ("/exposures", T1), ("/deployments/d1", T1)]
    for path, t in reads:
        for x in ("", "-1", "41", "90", "999999999999", "9" * 26, "x", "3.5", "3.0", "1e1", "0x1", "3,4", "null", "true", "3 ", " 3", "\u0663", "3\n", "NaN", "Infinity"): V(get(path, t, as_of=x), f"Reading the past: {path}?as_of={x!r}")
        for x in (0, 40): ok(get(path, t, as_of=x), 200, f"Reading the past: {path}?as_of={x}")
    for t in (FEED, SCAN, T1): err(get("/summary", t, as_of=99), 403, "forbidden", "section 4: permission before the query")
    err(get("/summary", "nobody", as_of=3), 401, "unauthenticated", "section 4")
    for d, t in (("zz", OPS), ("d2", T1), ("d1", T2)):
        for x in (3, 99, "x"): err(get(f"/deployments/{d}", t, as_of=x), 404, "not_found", f"section 4: the id in the path first, {d} as_of={x}")
        err(get("/exposures", t, deployment_id=d, as_of=3), 404, "not_found", f"section 9: deployment_id {d} with as_of")
    for q in ({"limit": 0}, {"limit": 501}, {"after": "x"}, {"ecosystem": "npm"}): V(get("/exposures", as_of=3, **q), f"Reading the past: {q} applies as without as_of")
    for d, t in (("zz", OPS), ("d2", T1)): V(get("/exposures", t, deployment_id=d, as_of=99), "Reading the past: as_of before an unknown deployment_id in the query, as limit and after (NOTES decision)")
    reset()
    for path, t in reads: ok(get(path, t, as_of=0), 200, f"Reading the past: {path} as of day 0 after a reset"); V(get(path, t, as_of=1), f"Reading the past: {path} as of day 1 after a reset")


@probe("Reading the past: paging, deployment_id, ecosystem and teams apply to the exposures of that day")
def past_paging():
    reset(); r = random.Random(5); held = {}; deps = ["d1", "d10", "d2"]
    for e in ECOS: rel(e, "p", ONE[e])
    advs = {f"A{i}": r.choice(ECOS) for i in range(40)}
    for i, (a, e) in enumerate(advs.items()): ok(adv(a, e, "p", (None, None), day=i // 10), 201, "setup")
    for day in range(4, 12):
        for d in deps: run = [e for e in ECOS if r.random() < .6]; ok(scan(d, [(e, "p", ONE[e]) for e in run], day), 200, "scan"); held[day, d] = run
    for day in (3, 4, 7, 10, 11):
        for tok, mine in ((OPS, deps), (T1, deps[:2]), (T2, deps[2:])):
            for e in (None, "crane", "plain"):
                want = [f"{d}/{a}" for d in mine for a in sorted(advs) if advs[a] in held.get((day, d), ()) and e in (None, advs[a])]; q = dict({"as_of": day}, **({"ecosystem": e} if e else {}))
                for step in (7, 500):
                    seen, after = [], None
                    while True:
                        x = exps(tok, limit=step, **q, **({"after": after} if after else {})); seen += pairs(x); eq([len(x["exposures"]), x["has_more"]], [min(step, len(want) - len(seen) + len(x["exposures"])), len(seen) < len(want)], f"Reading the past: page of {step}, {q}")
                        if not x["has_more"]: break
                        after = seen[-1]
                    eq(seen, want, f"Reading the past: pages of {step}, {q}")
                eq(pairs(exps(tok, deployment_id=mine[-1], limit=500, **q)), [x for x in want if x.startswith(mine[-1] + "/")], f"Reading the past: deployment_id, {q}")


@probe("Reading the past: every day of a random history reads later exactly as it read live at the end of that day")
def past_live():
    for n in range(ARGS.rounds):
        r = random.Random(f"{ARGS.seed}-live-{n}"); sys_ = {**rand_system(r, r.choice(ECOS[1:]), 5), **rand_system(r, "plain", 3)}; ids = ["d1", "d10", "d2", "d3"]; teams = {"d1": "t1", "d10": "t1", "d2": "t2", "d3": "t2"}; live, day = {}, 0
        reset(world(deployments=[{"deployment_id": d, "team_id": teams[d], "criticality": r.randint(1, 5), "windows": [0]} for d in ids])); todo = [(p, v, rs) for p, rels in sys_.items() for v, rs in rels]; r.shuffle(todo); out = {p: [] for p in sys_}; k = 0
        def read(**q): return [[exps(t, limit=500, **q) for t in (OPS, T1, T2)], summary(**q), [dep(d, **q) for d in ids]]
        while day < 60:
            for _ in range(r.randint(1, 9)):
                x = r.random(); k += 1; have = [p for p in sys_ if out[p]]
                if todo and (x < .25 or not have): p, v, rs = todo.pop(); rel(*p, v, rs, day); out[p].append(v)
                elif x < .4: p = r.choice(list(sys_)); ok(adv(f"A{k}", *p, *rand_ranges(r, p[0]), sev=r.choice([10, 50, 75, 95, 95]), day=day), 201, "adv")
                elif x < .48 and k > 9: flag(f"A{r.randint(1, k)}", day)
                elif x < .56: ok(change(r.choice(ids), day, criticality=r.randint(1, 5), windows=r.sample(range(7), 2)), 200, "change")
                else: ok(scan(r.choice(ids), [(*p, respell(r, p[0], r.choice(out[p]))) for p in have if r.random() < .7], day), 200, "scan")
            live[day] = read() if summary()["day"] == day else None; day += r.choice([1, 1, 1, 2, 5, 9])
        shown = [d for d in live if live[d]]
        for d in r.sample(shown, len(shown)): eq(read(as_of=d), live[d], f"Reading the past, seed {ARGS.seed} round {n}: as of day {d}, against what was read live at its end")
        for a, b in zip(shown, shown[1:]):      # a day without requests shows the fleet of the day before it, with its own overdue
            if b - a > 1:
                got, (pages, _, deps) = read(as_of=b - 1), live[a]
                eq([got[0], got[2]], [[dict(x, exposures=[dict(e, overdue=b - 1 > e["fix_by"]) for e in x["exposures"]]) for x in pages], deps], f"Reading the past: day {b - 1}, no request since day {a}")


@probe("Reading the past, concurrent: reads of a past day never change while 25 writers work on a later day")
def past_concurrent():
    days = history(); want = {d: (200, {"exposures": rows, "has_more": False}) for d, rows, _, _ in days[:-1]}
    def write(i): return [scan(f"d{1 + i % 2}", [Z] if (i + n) % 3 else [], 41)[0] for n in range(8)]
    def read(i): return [(d, get("/exposures", as_of=d, limit=500)) for d in random.Random(i).choices(list(want), k=12)]
    for x in together([lambda i=i: write(i) if i % 2 else read(i) for i in range(50)]):
        for y in x:
            if type(y) is int: eq(y, 200, "section 2: writes")
            else: eq(y[1], want[y[0]], f"Reading the past: as of day {y[0]} while a later day changes")


# -- retries, transfer, restarts -----------------------------------------------------------------
def needy_set():
    """The history, then answers with requirements stored under keys."""
    days = history(); out = []
    def go(f, *a, **k): out.append((f, a, k, f(*a, **k)))
    go(release, "wren", "two", "1.0.0", Q(libz=("1.0.0", None), api=(None, "3.0.0")), 41, key="n1"); go(release, "wren", "two", "1.0.0+x", [], 41, key="n2"); go(release, "heron", "x", "2", Q(y=(None, None)), 41, key="n3"); go(plan, 41, 9, key="n4")
    eq([x[3][0] for x in out], [201, 409, 201, 201], "setup"); return days, out


def look(): return [exps(limit=500), summary(), dep("d1"), dep("d2")]


def keeps(days, out, before, when):
    eq(look(), before, f"section 13: reads {when}"); past_check(days, f" {when}")
    for f, a, k, first in out: eq(f(*a, **k), first, f"section 12: {f.__name__} {a} repeated {when}")
    err(release("wren", "two", "1.0.0", [], 41, key="n1"), 409, "idempotency_key_reuse", f"section 12: other requirements are another body, {when}"); eq(look(), before, "section 12: repeats change nothing")


def goes_on(when):
    """Requirements released before the document or the kill still give `via` and still bind plans."""
    ok(release("wren", "api", "3.0.0", day=42), 201, "setup"); ok(scan("d1", [Z, ("wren", "two", "1.0.0"), A2], 42), 200, "scan"); eq(via(deployment_id="d1"), {"d1/A": ["two"]}, f"Top-level packages {when}")
    ok(adv("C", "wren", "api", (None, "3.0.0"), day=42), 201, "setup"); eq(ok(plan(42, 9), 201, "plan")["plan"]["upgrades"], [], f"Plans {when}: two requires api below 3.0.0, and libz 1.1.0 is yanked (d1 has day 0 of the week)")


@probe("section 13: requirements and the whole past in the document; retries with requirements; altered documents refused")
def transfer3():
    days, out = needy_set(); before = look(); keeps(days, out, before, "at once"); doc = export(); reset(); rel("wren", "z", "1.0.0", day=77); eq(imp(doc), (204, None), "section 13: import"); keeps(days, out, before, "after an import")
    doc2 = export(); reset(); ok(imp(doc2), 204, "import"); keeps(days, out, before, "after a second export and import")
    for name, d in mutations(doc, random.Random(ARGS.seed), 40): V(imp(d), f"section 13: altered document, {name}")
    eq(look(), before, "section 13: refused imports change nothing"); goes_on("after an import"); past_check(days, " after going on")


@probe("section 2: requirements and the past survive a hard kill, and an import then a kill", container=True)
def restart3():
    days, out = needy_set(); before, doc = look(), export(); hard_restart(); keeps(days, out, before, "after a hard kill"); reset(); ok(imp(doc), 204, "import"); hard_restart(); keeps(days, out, before, "after an import and a kill"); goes_on("after a kill")


# -- documents of older stages -------------------------------------------------------------------
def from_stage2(make):
    here = ARGS.base; p2.use(ARGS.stage2)
    try: return make(), export()
    finally: p2.use(here)


LAX = False      # True where stored answers of an older service may come back without the new field


def older_view(x):
    if type(x) is not dict: return x
    if type(x.get("release")) is dict:
        if x["release"].get("requires", [] if LAX else None) != []: raise Fail(f"Requirements: a release without requirements shows []: {j(x)[:300]}")
        x = {"release": {k: v for k, v in x["release"].items() if k != "requires"}}
    if type(x.get("exposures")) is list:
        for e in x["exposures"]:
            if e.get("via") != [e.get("package")]: raise Fail(f"Top-level packages: nothing requires anything here, so via is the package itself: {j(e)[:300]}")
        x = dict(x, exposures=[{k: v for k, v in e.items() if k != "via"} for e in x["exposures"]])
    return x


def in_older_form(f):
    """Run f with every answer stripped of what stage 3 adds, where it is as it must be without requirements."""
    saved = p1.call, p2.call
    def view(method, path, *a, **k):
        s, b = call(method, path, *a, **k); return s, b if path.startswith("/_test/") or ARGS.base in (ARGS.stage1, ARGS.stage2) else older_view(b)
    p1.call = p2.call = view
    try: return f()
    finally: p1.call, p2.call = saved


def older_document(doc, before, snap, again, day):
    """Take over a document of an older stage whose highest day is `day`, then follow it through exports, kills and later days."""
    def check(when):
        eq(in_older_form(snap), before, f"Upgrades: reads {when}"); again(when); eq(in_older_form(snap), before, f"Upgrades: repeats {when} change nothing")
        for path in ("/exposures", "/summary", "/deployments/d1"):
            for x in (0, 1, day - 1, day + 1): V(get(path, as_of=x), f"Upgrades: {path}?as_of={x} {when}, the document's highest day is {day}")
        eq([exps(limit=500, as_of=day), summary(as_of=day), dep("d1", as_of=day)], [exps(limit=500), summary(), dep("d1")], f"Upgrades: as of day {day} {when}")
    reset(); rel("heron", "other", "1", day=50); eq(imp(doc), (204, None), "Upgrades: import"); check("after the import"); doc3 = export(); reset(); ok(imp(doc3), 204, "second import"); check("after a second export and import")
    if ARGS.container: hard_restart(); check("after a hard kill"); reset(); ok(imp(doc), 204, "import"); hard_restart(); check("after an import and a kill")
    old = [exps(limit=500), dep("d1")]; ok(release("plain", "fresh", "1.0.0", Q(libz=(None, None)), day + 5), 201, "Upgrades: the quarter goes on"); ok(scan("d1", [("plain", "fresh", "1.0.0")], day + 5), 200, "scan")
    for d in (day, day + 4): eq([exps(limit=500, as_of=d)["exposures"], dep("d1", as_of=d)], [[dict(x, overdue=d > x["fix_by"]) for x in old[0]["exposures"]], old[1]], f"Upgrades: as of day {d} after going on")
    eq([dep("d1", as_of=day + 5)["packages"], dep("d1")["packages"]], [P(("plain", "fresh", "1.0.0"))] * 2, "Upgrades: day by day from there"); V(get("/summary", as_of=day - 1), "Upgrades: the past before the document stays closed")
    doc4 = export(); reset(); ok(get("/summary", as_of=0), 200, "Reading the past: a reset opens day 0 again"); ok(imp(doc4), 204, "import"); V(get("/summary", as_of=day - 1), "Upgrades, section 13: also after a later export and import"); ok(get("/summary", as_of=day), 200, "Upgrades, section 13")
    if ARGS.container: hard_restart(); V(get("/summary", as_of=day - 1), "Upgrades, section 2: and after a kill"); ok(get("/summary", as_of=day), 200, "Upgrades, section 2")
    for name, d in mutations(doc, random.Random(ARGS.seed), 40): V(imp(d), f"Upgrades: altered older document, {name}")


@probe("Upgrades: a stage 2 document is taken over: reads, answers exactly as they were, as_of from its highest day on", needs=("stage2",))
def stage2_import():
    (out, before), doc = from_stage2(lambda: (p2.retry_set(), p2.look()))
    def again(when):
        for f, a, k, first in out: eq(f(*a, **k), first, f"Upgrades: {f.__name__} {a} key {k['key']!r} {when} is repeated exactly as it was")
    older_document(doc, before, p2.look, again, 20); reset(); ok(imp(doc), 204, "import"); in_older_form(p2.after_import)
    err(release("wren", "p", "2.0.0+zz", day=20), 409, "already_released", "section 13"); _, empty = from_stage2(reset); ok(imp(empty), 204, "Upgrades: a document of a stage 2 service after a reset"); eq(summary(as_of=0)["day"], 0, "Upgrades: day 0 is its highest day")


@probe("Upgrades: a stage 1 document is still taken over, as in stage 2", needs=("stage1",))
def stage1_import3():
    (out, before), doc = from_stage1(lambda: (p1.retry_set(), p1.snapshot()))
    def again(when):
        for a, k, first in out: eq(call(*a, **k), first, f"Upgrades: {a[1]} key {k['key']!r} {when} is repeated exactly as it was")
    older_document(doc, before, lambda: p2.in_stage1_form(p1.snapshot), again, 20)


@probe("Upgrades: stage 1, then stage 2, then stage 3: answers of both older services come back exactly as they were", needs=("stage1", "stage2"))
def chain_import():
    (out1, _), doc = from_stage1(lambda: (p1.retry_set(), p1.snapshot()))
    def second():
        p2.reset(); ok(p2.imp(doc), 204, "Upgrades: stage 2 takes over stage 1"); out2 = []
        for f, a, k in ((p2.release, ("heron", "p", "1.0", 21), {"key": "c1"}), (p2.release, ("heron", "p", "1", 21), {"key": "c2"}), (p2.yank, ("plain", "n", "1.0.0", 22), {"key": "c3"}), (p2.freeze, ("d1", 22, 23, 22), {"key": "c4"}), (p2.plan, (23, 5), {"key": "c5"})): out2.append((f, a, k, f(*a, **k)))
        eq([x[3][0] for x in out2], [201, 409, 200, 201, 201], "setup"); return out2, p2.look()[:3] + [p2.exps(limit=500, ecosystem="plain")]
    (out2, before), doc2 = from_stage2(second)
    def again(when):
        for a, k, first in out1: eq(call(*a, **k), first, f"Upgrades, 1 to 2 to 3: {a[1]} key {k['key']!r} {when} as stage 1 answered it")
        for f, a, k, first in out2: eq(f(*a, **k), first, f"Upgrades, 1 to 2 to 3: {f.__name__} {a} {when} as stage 2 answered it")
    older_document(doc2, before, lambda: p2.look()[:3] + [p2.exps(limit=500, ecosystem="plain")], again, 23)


@probe("Upgrades: random stage 2 histories taken over, then the stage 3 fuzz goes on from there", needs=("stage2",))
def stage2_fuzz():
    for n in range(ARGS.rounds):
        (m, hist), doc = from_stage2(lambda: p2.fuzz_round(f"{ARGS.seed}-old2-{n}", ARGS.steps)); reset(); eq(imp(doc), (204, None), f"Upgrades: import, seed {ARGS.seed} round {n}")
        fuzz(f"{ARGS.seed}-on3-{n}", hard_restart if ARGS.container and n < 2 else None, model3.Model.from_stage1(m), hist)


# -- differential fuzz ---------------------------------------------------------------------------
class Fuzz3(p2.Fuzz):
    packages = [("wren", n) for n in ("a", "a-b", "a0", "b", "c")] + [("plain", n) for n in ("a", "b", "a-b", "a0")] + [("heron", n) for n in ("a", "b", "c")] + [("crane", n) for n in ("a", "b")]
    def release(self, r, m, p):
        if r.random() < .3: return {}
        rs = rand_needs(r, p[0], p[1], [n for e, n in self.packages if e == p[0]], .5)
        if r.random() < .03: rs = rs + r.choice([rs + rs + [None], Q(**{p[1]: (None, None)}), [{}]])
        return {"requires": rs}
    def read(self, r, m):
        return {"as_of": r.choice([0, m.day, m.day, m.day + 1, m.floor, max(0, m.floor - 1)] + [r.randint(m.floor, m.day) for _ in range(8)])} if r.random() < .6 else {}


def fuzz(seed, restart=None, m=None, hist=()):
    saved = p2.FUZZ, model2.Model; p2.FUZZ, model2.Model = Fuzz3(), model3.Model
    try: return p2.fuzz_round(seed, ARGS.steps, restart, m, hist)
    finally: p2.FUZZ, model2.Model = saved


@probe("all: random request sequences with requirements and reads of the past against the reference model")
def fuzz3():
    for n in range(ARGS.rounds): fuzz(f"{ARGS.seed}-3-{n}")


@probe("all: the stage 3 fuzz with hard kills in between", container=True)
def fuzz3_restart():
    for n in range(2): fuzz(f"{ARGS.seed}-kill3-{n}", hard_restart)


# -- older probes --------------------------------------------------------------------------------
def older(f, lax):
    def go():
        global LAX
        LAX = lax
        try: in_older_form(f)
        finally: LAX = False
    return go


for name_, req_, c_, s_, f_ in p2.PROBES:
    old_ = name_.startswith("s1_"); PROBES.append((name_ if old_ else "s2_" + name_, req_ if old_ else "stage 2, " + req_, c_, ("stage1",) if s_ else (), older(f_, s_)))


class Baseline(model3.Model):
    """For a service with PLANNER=baseline: its plan must be one the starting policy can give."""
    def judge_plan(self, day, slots, body):
        got = super().judge_plan(day, slots, body); want = [(u["deployment_id"], (u["ecosystem"], u["package"]), key(u["ecosystem"], u["version"])) for u in got]
        if self.baseline(day, slots, want) is None: raise model3.PlanFault(f"A starting policy: day {day}, slots {slots}: for example {j(self.baseline(day, slots))[:500]}, observed {j(got)[:500]}")
        return got


def main():
    global ARGS
    p = argparse.ArgumentParser(); p.add_argument("base", nargs="?"); p.add_argument("--container"); p.add_argument("--stage1"); p.add_argument("--stage2"); p.add_argument("--only"); p.add_argument("--list", action="store_true")
    p.add_argument("--seed", default="1"); p.add_argument("--rounds", type=int, default=6); p.add_argument("--steps", type=int, default=500); p.add_argument("--kills", type=int, default=5); p.add_argument("--exact-baseline", action="store_true")
    ARGS = p1.ARGS = p2.ARGS = p.parse_args()
    if ARGS.list:
        for name, req, c, needs, _ in PROBES: print(f"{name:24} {'[container] ' if c else ''}{''.join(f'[{n}] ' for n in needs)}{req}")
        return 0
    if ARGS.exact_baseline: model3.Model = Baseline
    ARGS.base = ARGS.base.rstrip("/"); only = ARGS.only.split(",") if ARGS.only else None; passed, failed, skipped = [], [], []
    for name, req, c, needs, f in PROBES:
        kind = name[:2] if name[:3] in ("s1_", "s2_") else "s3"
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
