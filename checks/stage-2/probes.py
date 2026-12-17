#!/usr/bin/env python3
"""Black-box probes for Exposure stage 2. Standard library only, python3.10+.

  probes.py BASE                                   stage 2 probes, then the stage 1 probes (names s1_...)
  probes.py BASE --container NAME                  also those that hard-kill and restart the container
  probes.py BASE --stage1 URL                      also the import from a running frozen stage 1 service
  probes.py BASE --only slots,fuzz2 --seed 7 --rounds 5 --steps 600
  probes.py BASE --only plan_fleets2,fuzz2 --exact-baseline    BASE runs with PLANNER=baseline: the starting policy to the letter
  probes.py --list

The stage 1 probes see stage 2 answers through `plain_view`: every record with a package must
carry "ecosystem": "plain", which is then taken out. The browser probes are in dashboard.py.
"""
import argparse, copy, importlib.util, itertools, json, os, random, re, sys, time, traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import model
from model import ECOS, key
spec = importlib.util.spec_from_file_location("probes1", os.path.join(HERE, "..", "stage-1", "probes.py"))
p1 = sys.modules["probes1"] = importlib.util.module_from_spec(spec); spec.loader.exec_module(p1)
from probes1 import (FEED, SCAN, OPS, T1, T2, Fail, j, strip, eq, err, ok, V, world, reset, flag, change, plan, summary, getdep, exps, pairs,
                     export, imp, mutations, together, stepper, hard_restart)

PROBES = []
call = p1.call


def probe(req, container=False, stage1=False):
    def wrap(f):
        PROBES.append((f.__name__, req, container, stage1, f)); return f
    return wrap


def release(e, p, v, day=0, **k): return call("POST", "/releases", FEED, {"ecosystem": e, "package": p, "version": v, "day": day}, **k)
def yank(e, p, v, day=0, **k): return call("POST", "/yanks", FEED, {"ecosystem": e, "package": p, "version": v, "day": day}, **k)
def freeze(d, a, b, day=0, tok=OPS, **k): return call("POST", "/freezes", tok, {"deployment_id": d, "from": a, "until": b, "day": day}, **k)
def R(*ranges): return [{"introduced": a, "fixed": b} for a, b in ranges]
def adv(i, e, p, *ranges, sev=75, day=0, **k):
    return call("POST", "/advisories", FEED, {"advisory_id": i, "ecosystem": e, "package": p, "ranges": R(*ranges), "severity": sev, "likelihood": 5, "day": day}, **k)
def P(*pk): return [{"ecosystem": e, "package": p, "version": v} for e, p, v in pk]
def scan(d, pk, day=0, **k): return call("POST", f"/deployments/{d}/scans", SCAN, {"day": day, "packages": P(*pk)}, **k)
def ups(a, what="plan"): return sorted((u["deployment_id"], u["ecosystem"], u["package"], u["version"]) for u in ok(a, 201, what)["plan"]["upgrades"])


# -- versions to test with -----------------------------------------------------------------------
GOOD = {
    "plain": ["0.0.0", "1.10.0", "999999999.999999999.999999999"],
    "wren": ["1.4.0", "1.4.0-rc.2", "1.4.0+exp.7", "1.4.0-rc.2+exp.7", "0.0.0-0", "1.0.0--", "1.0.0-a-b.-1", "1.0.0-0a", "1.0.0-01a", "1.0.0+001", "1.0.0+1234567890", "1.0.0+-",
             "1.0.0-999999999", "1.0.0-1234567890a", "1.0.0-A.Z.z.0", "1.0.0+a-b.c", "999999999.999999999.999999999-x", "1.0.0-" + "a" * 58, "1.0.0+" + "9" * 58],
    "heron": ["2.0", "1.4.2", "1!0.3", "2.0rc1", "2.0.post3", "3.1.dev0", "0", "7", "1.2.3.4.5", "1.2.3.4.5rc6", "0!1", "999999999!1", "1a0", "1b999999999", "1.post0", "1.dev999999999", "999999999.999999999.999999999.999999999.999999999"],
    "crane": ["1.2", "1.2-3", "2:0.9~rc1-1", "1.10+dfsg.1", "0", "0:0", "1~", "1~~", "1.", "1+", "1..2", "1a", "1-a", "1-~", "1-+", "1-.", "007", "1.000000001", "999999999a999999999", "999999999:1", "1-000", "1" + "a" * 63, "0" * 9],
}
COMMON = ["", " ", "1.0.0 ", " 1.0.0", "1.0.0\n", "\n1.0.0", "v1.0.0", "-1.0.0", "1,0,0", "\u0661.0.0", "1.0.0\u0000", "\u00e9", "1.0.0\u00e9", "1 .0.0", None, 1, 1.0, True, [], {}, ["1.0.0"]]
WRONG = {
    "plain": ["1", "1.0", "1.0.0.0", "01.0.0", "1.0.0-a", "1.0.0+a", "1234567890.0.0"],
    "wren": ["1", "1.0", "1.0.0.0", "01.0.0", "1.00.0", "1234567890.0.0", "1.0.0-", "1.0.0+", "1.0.0-a.", "1.0.0-.a", "1.0.0-a..b", "1.0.0-01", "1.0.0-a.00", "1.0.0-1234567890", "1.0.0-a_b", "1.0.0-a~", "1.0.0+a+b", "1.0.0+a..b",
             "1.0.0+.", "1.0.0+a.", "1.0.0-+a", "1.0.0-a+", "1.0.0-a!", "1:1.0.0", "1.0-a", "1.0.0a", "1.0.0-" + "a" * 59, "1.0.0+" + "9" * 59],
    "heron": ["1.2.3.4.5.6", "01", "1.00", "1.", ".1", "1..2", "1234567890", "1!", "!1", "1!1!1", "01!1", "1234567890!1", "1a", "1rc", "1.post", "1.dev", "1post1", "1dev1", "1.a1", "1.rc1", "1-rc1", "1c1", "1A1", "1RC1", "1.Post1", "1a01", "1a1234567890",
              "1.post01", "1rc1.post1", "1a1.dev1", "1.post1.dev1", "1a1b1", "1+local", "1a-1", "1:1", "1alpha1", "1a1.1", "1.post1.2"],
    "crane": ["a", "a1", ".1", "~1", "+1", "1-", "-1", "1-1-1", "1--1", ":1", "1:", "1:1:1", "01:1", "1234567890:1", "a:1", "1:a", "1_2", "1!2", "1234567890", "1.1234567890", "1-1234567890", "0000000001", "1-0000000001", "1/2", "1" + "a" * 64, "1%", "1:-1"],
}
CHAINS = {     # worked out by hand from the text, oldest first; a tuple holds spellings of the same version
    "plain": ["0.0.0", "0.0.9", "0.0.10", "0.9.0", "0.10.0", "1.0.0", "9.0.0", "10.0.0", "999999999.0.0"],
    "wren": ["0.9.9", "1.0.0--", "1.0.0--1", "1.0.0-0a", "1.0.0-1a", "1.0.0-A", "1.0.0-Z", "1.0.0-a", "1.0.0-a.a", "1.0.0-a.a.a", ("1.0.0-a.0", "1.0.0-a.0+x"), "1.0.0-a.0.0", "1.0.0-a.1", "1.0.0-a-", "1.0.0-a0", "1.0.0-a10", "1.0.0-a2", "1.0.0-aa", "1.0.0-rc", "1.0.0-rc.z",
             "1.0.0-rc.2", "1.0.0-rc.10", "1.0.0-0", "1.0.0-0.0", "1.0.0-2.a", "1.0.0-2.1", "1.0.0-10", "1.0.0-999999999", ("1.0.0", "1.0.0+a", "1.0.0+001.-"), "1.0.1-0", "1.0.1", "1.1.0", "1.10.0"],
    "heron": ["0.dev0", "0.dev5", ("0", "0.0", "0!0.0.0"), "0.0.0.0.1", "0.9", "1.0.dev2", "1.0.dev10", "1a0", "1.0a9", ("1.0a10", "1a10", "1.0.0a10"), "1.0b0", "1.0b1", "1rc1", "1.0.0rc2", ("1", "1.0", "0!1.0.0.0.0"), ("1.post0", "1.0.0.post0"), "1.0.post9", "1.post10", "1.0.0.0.1.dev0", "1.0.0.0.1",
              "1.0.1", "1.2", "1.10", "2.dev0", "2", "1!0.dev0", "1!0", "2!0", "10!0"],
    "crane": ["0~", "0", "1~~", "1~~a", ("1~", "1~0"), "1~1", "1~a", "1~rc1-1", "1~rc1-2", "1~+", "1-~", ("1", "1-0", "0:1", "01", "1-00", "001-000"), "1-0~".replace("0~", "0a"), "1-1~", ("1-1", "1-01"), "1-1a", "1-2", "1-10", "1-A", "1-a", "1-a1", "1-.", "1-.1", "1-+", ("1A", "1A0-0"), "1B", "1Z", "1a~", ("1a", "1a00"), "1a1", "1aa", "1a.", "1a+", "1b",
              ("1.", "1.0", "1.00-0"), "1.0.1", "1.1~", "1.1", "1.1+b", "1.1+b.1", "1.9", "1.10", "1.~", "1..", "1+", "1+1", "2", "9", "10", "010a", "1:0~", "1:0", "2:0", "10:0"],
}
CHAINS["crane"].remove("1.~"); CHAINS["crane"].insert(CHAINS["crane"].index(("1.", "1.0", "1.00-0")), "1.~")


def rand_version(r, e):
    if e == "plain": return p1.rand_version(r)
    n = lambda *x: str(r.choice(x))
    if e == "wren":
        v = f"{n(1, 1, 2)}.{n(0, 0, 1, 10)}.{n(0, 0, 9)}"
        if r.random() < .5: v += "-" + ".".join(n("a", "b", "rc", "A", 0, 1, 2, 10, "a1", "a-", "-", "01a") for _ in range(r.randint(1, 3)))
        return v + (r.random() < .25) * ("+" + n("7", "exp.7", "00", "-"))
    if e == "heron":
        v = ".".join(n(0, 0, 1, 2, 10) for _ in range(r.randint(1, 4)))
        return (r.random() < .25) * (n(0, 0, 1) + "!") + v + (r.random() < .6) * (n("a", "b", "rc", ".post", ".dev") + n(0, 1, 2, 10))
    part = lambda: "".join(n(".", ".", "~", "+", "a", "rc", "", "..", "A") + n(0, 1, 2, 10, "01", "") for _ in range(r.randint(0, 3)))
    v = (r.random() < .25) * (n(0, 0, 1) + ":") + n(0, 1, 1, 2, "01", 10) + part()
    if r.random() < .5: v += "-" + (n(0, 1, 2, "01", "~", "a", "+") + part())
    return v if key(e, v) else rand_version(r, e)


def respell(r, e, v):
    """The same version, perhaps written differently."""
    out = v
    if e == "wren": out = v.split("+")[0] + r.choice(["", "+x", "+00.1"])
    if e == "heron":
        ep, rel, kind, n = model.HERON.fullmatch(v).groups(); rel = rel.split(".")
        while len(rel) > 1 and rel[-1] == "0": rel.pop()
        rel += ["0"] * r.randint(0, 5 - len(rel))
        out = (ep + "!" if ep and (ep != "0" or r.random() < .5) else "0!" if not ep and r.random() < .3 else "") + ".".join(rel) + (kind + n if kind else "")
    if e == "crane":
        ep, up, rev = model.CRANE.fullmatch(v).groups()
        if r.random() < .5: up = "0" + up
        if rev is None and r.random() < .5: rev = r.choice(["0", "00"])
        elif rev and not model.crane_part(rev) != model.crane_part("0"): rev = None
        out = (ep + ":" if ep and ep != "0" else r.choice(["", "0:"])) + up + ("-" + rev if rev else "")
    if key(e, out) is None: return v
    assert key(e, out) == key(e, v), (e, v, out)
    return out


def rand_ranges(r, e, n=3):
    out = []
    for _ in range(r.randint(1, n)):
        a, b = sorted((rand_version(r, e), rand_version(r, e)), key=lambda v: key(e, v))
        a = None if r.random() < .2 else a
        b = None if r.random() < .15 or a and key(e, a) == key(e, b) else b
        out.append((a, b))
    return out


# -- ecosystems ----------------------------------------------------------------------------------
BAD_ECO = [None, "", "Plain", "PLAIN", "npm", "plain ", "wren\n", 5, True, [], ["plain"], {}]


@probe("Ecosystems: default plain, other values 422, the field only where it is named; records carry it")
def ecosystems():
    reset()
    for p, want in (({}, "plain"), ({"ecosystem": "plain"}, "plain"), ({"ecosystem": "heron"}, "heron")):
        n = f"q{want}{len(p)}"; b = dict({"package": n, "version": "1.2.0", "day": 0}, **p); full = {"ecosystem": want, "package": n, "version": "1.2.0", "day": 0}
        eq(call("POST", "/releases", FEED, b), (201, {"release": full}), f"Ecosystems: release with {p}")
        a = dict({"advisory_id": "A" + n, "package": n, "ranges": R((None, "1.3.0")), "severity": 1, "likelihood": 2, "day": 0}, **p)
        rec = {"advisory": dict({k: v for k, v in a.items() if k != "day"}, ecosystem=want, published_day=0, exploited_day=None)}
        eq(call("POST", "/advisories", FEED, a), (201, rec), f"Ecosystems: advisory with {p}"); eq(call("GET", f"/advisories/A{n}", OPS), (200, rec), "Ecosystems: GET advisory")
        d = ok(call("POST", "/deployments/d1/scans", SCAN, {"day": 0, "packages": [dict({"package": n, "version": "1.2.0"}, **p)]}), 200, "scan")["deployment"]
        eq(d["packages"], P((want, n, "1.2.0")), f"Ecosystems: scan with {p}"); eq(getdep("d1"), d, "Ecosystems: GET deployment")
        eq(exps()["exposures"], [{"deployment_id": "d1", "advisory_id": "A" + n, "ecosystem": want, "package": n, "version": "1.2.0", "opened_day": 0, "fix_by": 180, "exploited": False, "overdue": False}], "Ecosystems: exposure")
        rec["advisory"]["exploited_day"] = 0; eq(flag("A" + n, 0), (200, rec), "Ecosystems: exploited answer")
        eq(call("POST", "/yanks", FEED, b), (200, {"yank": full}), f"Ecosystems, Yanked releases: yank with {p}")
    reset(); before = None
    for e in ECOS: ok(release(e, "libz", "1.2.0"), 201, f"Ecosystems: libz in {e} is its own package")
    for e in ECOS[:3]: ok(release(e, "only" + e, "1.2.0"), 201, "setup")
    d = ok(scan("d1", [("wren", "libz", "1.2.0"), ("plain", "onlyplain", "1.2.0"), ("crane", "libz", "1.2.0"), ("plain", "libz", "1.2.0"), ("heron", "onlyheron", "1.2.0"), ("heron", "libz", "1.2.0")]), 200, "Ecosystems: one deployment runs libz of four ecosystems")["deployment"]
    eq([(x["ecosystem"], x["package"]) for x in d["packages"]], [("crane", "libz"), ("heron", "libz"), ("heron", "onlyheron"), ("plain", "libz"), ("plain", "onlyplain"), ("wren", "libz")], "Ecosystems: order by ecosystem, then package")
    err(scan("d1", [("wren", "onlyheron", "1.2.0")]), 409, "unknown_release", "Ecosystems: a release in heron is not one in wren")
    for e in ECOS: adv(f"A-{e}", e, "libz", (None, None))
    eq([(x["advisory_id"], x["ecosystem"]) for x in exps()["exposures"]], [(f"A-{e}", e) for e in sorted(ECOS)], "Ecosystems: an advisory concerns its own ecosystem only")
    before = [getdep("d1"), exps(), summary()]
    for x in BAD_ECO:
        V(release(x, "libz", "9.0.0"), f"Ecosystems: release in ecosystem {x!r}"); V(adv("N", x, "libz", (None, None)), f"Ecosystems: advisory in ecosystem {x!r}")
        V(scan("d1", [(x, "libz", "1.2.0")]), f"Ecosystems: scan entry in ecosystem {x!r}"); V(yank(x, "libz", "1.2.0"), f"Yanked releases: ecosystem {x!r}")
    for path, tok, b in (("/deployments/d1/scans", SCAN, {"day": 0, "packages": []}), ("/deployments/d1/changes", OPS, {"day": 0, "criticality": 2}), ("/plans", OPS, {"day": 0, "slots": 1}), ("/tokens", OPS, {"role": "feed", "token": "zz", "day": 0}),
                         ("/freezes", OPS, {"deployment_id": "d1", "from": 1, "until": 1, "day": 0}), ("/advisories/A-wren/exploited", FEED, {"day": 0})):
        V(call("POST", path, tok, dict(b, ecosystem="plain")), f"section 4: {path} does not name a field ecosystem")
    V(call("POST", "/advisories", FEED, {"advisory_id": "N", "package": "libz", "ranges": [{"introduced": None, "fixed": None, "ecosystem": "plain"}], "severity": 1, "likelihood": 1, "day": 0}), "section 4: a range has no ecosystem")
    V(scan("d1", [("wren", "libz", "1.2.0"), ("wren", "libz", "1.2.0+x")]), "section 8: a package listed twice, versions written differently")
    for two in ([{}, {}], [{}, {"ecosystem": "plain"}]):
        V(call("POST", "/deployments/d1/scans", SCAN, {"day": 0, "packages": [dict({"package": "libz", "version": "1.2.0"}, **x) for x in two]}), f"section 8: listed twice, once by default: {two}")
    eq([getdep("d1"), exps(), summary()], before, "section 4: refused requests change nothing")


@probe("Ecosystems: GET /exposures?ecosystem= with paging, deployment_id and a team; other values 422")
def eco_filter():
    reset(); r = random.Random(3)
    for e in ECOS: ok(release(e, "p", "1.0.0"), 201, "setup")
    rows = []
    for i in range(60):
        e = r.choice(ECOS); adv(f"A{i}", e, "p", (None, None)); rows.append((f"A{i}", e))
    for d in ("d1", "d2", "d10"): scan(d, [(e, "p", "1.0.0") for e in ECOS])
    for tok, deps in ((OPS, ["d1", "d10", "d2"]), (T1, ["d1", "d10"]), (T2, ["d2"])):
        for e in ECOS + (None,):
            want = [f"{d}/{a}" for d in deps for a in sorted(a for a, x in rows if e in (None, x))]; q = {"ecosystem": e} if e else {}
            got = exps(tok, limit=500, **q); eq([pairs(got), got["has_more"]], [want, False], f"Ecosystems: filter {e}")
            eq({x["ecosystem"] for x in got["exposures"]} <= ({e} if e else set(ECOS)), True, "Ecosystems: filter")
            for step in (1, 5, len(want)):
                seen, after = [], None
                while True:
                    x = exps(tok, limit=step, **q, **({"after": after} if after else {})); seen += pairs(x)
                    eq([len(x["exposures"]), x["has_more"]], [min(step, len(want) - len(seen) + len(x["exposures"])), len(seen) < len(want)], f"section 9, Ecosystems: size and has_more of a page of {step} in {e}, {len(seen)} of {len(want)} read")
                    if not x["has_more"]: break
                    after = seen[-1]
                eq(seen, want, f"Ecosystems, section 9: pages of {step} in {e}")
            eq(pairs(exps(tok, deployment_id=deps[-1], limit=500, **q)), [x for x in want if x.startswith(deps[-1] + "/")], f"section 9: deployment_id with ecosystem {e}")
            eq(pairs(exps(tok, limit=500, after="d1/A3", **q)), [x for x in want if tuple(x.split("/")) > ("d1", "A3")], f"section 9: after an exposure that need not be in {e}")
    for x in ("", "Wren", "npm", "wren ", "wren,heron", "null"): V(call("GET", "/exposures", OPS, query={"ecosystem": x}), f"Ecosystems: ecosystem={x!r}"); V(call("GET", "/exposures", T1, query={"ecosystem": x}), f"Ecosystems: ecosystem={x!r} as a team")
    reset(); eq(exps(ecosystem="heron"), {"exposures": [], "has_more": False}, "Ecosystems: none match")


# -- versions ------------------------------------------------------------------------------------
@probe("Versions: each grammar in releases, ranges, scans and yanks, 64 characters at most, text kept as written")
def grammar():
    reset()
    for e in ECOS:
        for i, v in enumerate(GOOD[e]):
            eq(release(e, f"g{i}", v), (201, {"release": {"ecosystem": e, "package": f"g{i}", "version": v, "day": 0}}), f"Versions, {e}: release {v!r}")
            a = ok(adv(f"{e}{i}", e, f"g{i}", (v, None)), 201, f"Versions, {e}: range from {v!r}")["advisory"]; eq(a["ranges"], R((v, None)), "Versions: ranges as published")
            eq(ok(scan("d1", [(e, f"g{i}", v)]), 200, f"Versions, {e}: scan {v!r}")["deployment"]["packages"], P((e, f"g{i}", v)), "Versions: text as scanned")
            eq([(x["advisory_id"], x["version"]) for x in exps()["exposures"]], [(f"{e}{i}", v)], f"Versions, {e}: {v!r} is inside a range it introduces")
            err(scan("d1", [(e, "never", v)]), 409, "unknown_release", f"section 8, {e}: valid but unreleased {v!r}")
        for v in WRONG[e] + COMMON + [x for o in ECOS if o != e for x in GOOD[o] if key(e, x) is None]:
            V(release(e, "w", v), f"Versions, {e}: release {v!r}"); V(scan("d1", [(e, "g0", v)]), f"Versions, {e}: scan {v!r}"); V(yank(e, "g0", v), f"Versions, {e}: yank {v!r}")
            if v is not None: V(adv("W", e, "w", (v, None)), f"Versions, {e}: introduced {v!r}"); V(adv("W", e, "w", (None, None), (None, v)), f"Versions, {e}: fixed {v!r}")
    for v in ("1.0.0-a", "1.0", "1:1"): V(call("POST", "/releases", FEED, {"package": "w", "version": v, "day": 0}), f"Versions: without an ecosystem {v!r} is not a plain version")


def order_check(e, groups, tag):
    """groups: spellings of one version each, oldest first. Every pair is compared through introduced and through fixed."""
    reset()
    for n, g in enumerate(groups):
        ok(release(e, "p", g[0]), 201, f"Versions, {tag}: release {g[0]!r}, {n} in its order")
        for v in g[1:]: err(release(e, "p", v), 409, "already_released", f"Versions, {tag}: {v!r} is the same version as {g[0]!r}")
        ok(adv(f"I{n:03d}", e, "p", (g[-1], None)), 201, "setup"); ok(adv(f"F{n:03d}", e, "p", (None, g[n % len(g)])), 201, "setup")
    for n, g in enumerate(groups):
        for v in g:
            ok(scan("d1", [(e, "p", v)]), 200, f"Versions, {tag}: scan {v!r}, the same version as the released {g[0]!r}")
            got = {x["advisory_id"] for x in exps(limit=500)["exposures"]}
            for m, o in enumerate(groups):
                if (f"I{m:03d}" in got) != (n >= m): raise Fail(f"Versions, {tag}: {v!r} must {'not ' if n < m else ''}be at least {o[-1]!r}")
                if (f"F{m:03d}" in got) != (n < m): raise Fail(f"Versions, {tag}: {v!r} must {'' if n < m else 'not '}be older than {o[m % len(o)]!r}")
    for a, b in zip(groups, groups[1:]):
        V(adv("Z", e, "p", (b[0], a[0])), f"section 3, {tag}: introduced {b[0]!r} is not older than fixed {a[0]!r}")
        V(adv("Z", e, "p", (a[0], a[-1])), f"section 3, {tag}: introduced {a[0]!r} and fixed {a[-1]!r} are the same version")


@probe("Versions: the four orders on chains worked out by hand, every pair, in every spelling")
def order_chains():
    for e in ECOS:
        groups = [g if type(g) is tuple else (g,) for g in CHAINS[e]]
        if [key(e, g[0]) for g in groups] != sorted({key(e, v) for g in groups for v in g}): raise Fail(f"the reference model disagrees with the hand-made chain of {e}")
        order_check(e, groups, e)


@probe("Versions: the four orders on random versions against the reference order")
def order_random():
    for n in range(ARGS.rounds):
        r = random.Random(f"{ARGS.seed}-order-{n}")
        for e in ECOS:
            groups = {}
            for _ in range(45):
                v = rand_version(r, e); g = groups.setdefault(key(e, v), []); g.extend(x for x in dict.fromkeys((v, respell(r, e, v))) if x not in g)
            order_check(e, [groups[k] for k in sorted(groups)], f"{e}, seed {ARGS.seed} round {n}")


SPELL = {"wren": ("2.0.0+a", "2.0.0", "2.0.0+b.1", "1.9.0", "2.1.0"), "heron": ("2.0", "2.0.0", "0!2", "1.9", "2.1"), "crane": ("2.0", "0:2.00", "2.-0", "1.9", "2.1")}


@probe("Versions: the same version in another spelling wherever a version is used; every record keeps its own text")
def same_version():
    for e, (v, w, x, old, new) in SPELL.items():
        reset(); ok(release(e, "p", old), 201, "setup"); ok(release(e, "p", v, 1), 201, "setup")
        err(release(e, "p", w, 1), 409, "already_released", f"Versions, {e}: {w!r} is {v!r}")
        a = ok(adv("A", e, "p", (w, new), day=2), 201, "advisory")["advisory"]; eq(a["ranges"], R((w, new)), "Versions: ranges as published")
        eq(ok(scan("d2", [(e, "p", x)], 2), 200, f"section 8, {e}: {x!r} is released")["deployment"]["packages"], P((e, "p", x)), "Versions: as the latest scan wrote it")
        E = lambda t, o: [{"deployment_id": "d2", "advisory_id": "A", "ecosystem": e, "package": "p", "version": t, "opened_day": o, "fix_by": o + 30, "exploited": False, "overdue": False}]
        eq(exps()["exposures"], E(x, 2), f"Versions, {e}: exposure carries the scan's text")
        ok(scan("d2", [(e, "p", w)], 5), 200, "scan"); eq(exps()["exposures"], E(w, 2), f"Versions, {e}: a scan that only rewrites the text: same exposure, new text"); eq(getdep("d2")["packages"], P((e, "p", w)), "Versions: deployment text")
        eq(ups(plan(5, 9)), [], f"section 1 rule 3, {e}: {v!r} is not newer than {w!r}")
        ok(release(e, "p", new, 6), 201, "setup"); u = ups(plan(6, 9)); eq([y[:3] for y in u], [("d2", e, "p")], "rule 4"); eq(key(e, u[0][3]) == key(e, new), True, "rule 3: the only newer release")
        eq(yank(e, "p", x, 7), (200, {"yank": {"ecosystem": e, "package": "p", "version": v, "day": 7}}), f"Yanked releases, {e}: {x!r} names the release {v!r}")
        err(yank(e, "p", w, 7), 409, "already_yanked", f"Yanked releases, {e}: {w!r} is the yanked {v!r}"); err(release(e, "p", w, 7), 409, "already_released", "section 6: a yanked release is still released")
        ok(scan("d2", [(e, "p", x)], 8), 200, "Yanked releases: a scan may still report it"); eq(exps()["exposures"], E(x, 2), "Yanked releases: the exposure goes on")


# -- plans ---------------------------------------------------------------------------------------
def fleet(n, **kw): return world(deployments=[dict({"deployment_id": f"d{i}", "team_id": "t1", "criticality": 1 + i % 5, "windows": list(range(7))}, **kw) for i in range(1, n + 1)])


@probe("Plans: shared slots for wren, heron and crane, one slot per plain upgrade, rules 3 and 4 count slots")
def slots():
    for e in ECOS:
        reset(fleet(6)); release(e, "libz", "1.9.0"); release(e, "libz", "2.0.0"); adv("A", e, "libz", (None, "2.0.0"))
        for i in range(1, 7): scan(f"d{i}", [(e, "libz", "1.9.0")])
        n = len(ups(plan(0, 2))); eq(n, 2 if e == "plain" else 6, f"Plans, {e}: 2 slots, one version to go to, 6 deployments")
        n = len(ups(plan(1, 1))); eq(n == 1 if e == "plain" else 1 <= n <= 6, True, f"Plans, {e}: 1 slot"); eq(ups(plan(2, 0)), [], "Plans: 0 slots"); eq(len(ups(plan(3, 1000))), 6, "rule 4")
    # the example of the text: 2.0 for d1 to d3, 2.1 for d4, crane 2.0
    reset(fleet(5)); m = model.Model(); step = stepper(m, "example"); step.reset(fleet(5))
    for e, v in (("heron", "1.9"), ("heron", "2.0"), ("heron", "2.1"), ("crane", "1.9"), ("crane", "2.0")): step("POST", "/releases", FEED, {"ecosystem": e, "package": "libz", "version": v, "day": 0})
    for i, e, a, b in (("A", "heron", None, "2.0"), ("B", "heron", "2.0", "2.1"), ("C", "crane", None, "2.0")): step("POST", "/advisories", FEED, {"advisory_id": i, "ecosystem": e, "package": "libz", "ranges": R((a, b)), "severity": 50, "likelihood": 1, "day": 0})
    for d, e, v in (("d1", "heron", "1.9"), ("d2", "heron", "1.9"), ("d3", "heron", "1.9"), ("d4", "heron", "2.0"), ("d5", "crane", "1.9")): step("POST", f"/deployments/{d}/scans", SCAN, {"day": 0, "packages": P((e, "libz", v))})
    for day, n in enumerate((0, 1, 2, 3, 4)): step("POST", "/plans", OPS, {"day": day, "slots": n})
    eq(len(m.plans[4]), 5, "Plans: with slots to spare every deployment gets its upgrade")


@probe("Plans, rules 3 and 4 on random fleets of four ecosystems with yanks and freezes, upgrades carried out between plans")
def plan_fleets2():
    for n in range(ARGS.rounds * 3):
        r = random.Random(f"{ARGS.seed}-fleet2-{n}"); m = model.Model(); step = stepper(m, f"seed {ARGS.seed} fleet {n}")
        step.reset(world(deployments=[{"deployment_id": f"d{i}", "team_id": r.choice(["t1", "t2"]), "criticality": r.randint(1, 5), "windows": r.sample(range(7), r.randint(1, 5))} for i in range(r.randint(3, 25))]))
        pk = [(r.choice(ECOS), f"p{i % 3}") for i in range(r.randint(1, 8))]; pk = list(dict.fromkeys(pk))
        pub = lambda i, day: step("POST", "/advisories", FEED, dict(zip(("ecosystem", "package"), p := r.choice(pk)), advisory_id=i, ranges=R(*rand_ranges(r, p[0])), severity=r.randint(0, 100), likelihood=5, day=day))
        rel = lambda p, day: step("POST", "/releases", FEED, {"ecosystem": p[0], "package": p[1], "version": rand_version(r, p[0]), "day": day})
        for p in pk:
            for _ in range(r.randint(1, 8)): rel(p, 0)
        for i in range(r.randint(1, 25)): pub(f"A{i}", 0)
        rep = lambda d, runs, day: step("POST", f"/deployments/{d}/scans", SCAN, {"day": day, "packages": P(*((p[0], p[1], v) for p, v in runs.items()))})
        for d in m.deps: rep(d, {p: respell(r, p[0], r.choice(list(m.releases[p].values()))) for p in r.sample(pk, r.randint(0, len(pk)))}, 0)
        for day in range(r.randint(0, 3), 30, r.randint(1, 3)):
            if r.random() < .4: p = r.choice(pk); step("POST", "/yanks", FEED, {"ecosystem": p[0], "package": p[1], "version": respell(r, p[0], r.choice(list(m.releases[p].values()))), "day": day})
            if r.random() < .5: a = day + r.choice([0, 0, 1, 3]); step("POST", "/freezes", OPS, {"deployment_id": r.choice(list(m.deps)), "from": a, "until": a + r.choice([0, 1, 5]), "day": day})
            got = step("POST", "/plans", OPS, {"day": day, "slots": r.choice([0, 1, 1, 2, 3, 5, 8, 1000])})[1]["plan"]["upgrades"]; carry = {}
            for u in got: carry.setdefault(u["deployment_id"], {})[u["ecosystem"], u["package"]] = u["version"]
            for d, c in carry.items(): rep(d, dict(m.deps[d]["runs"], **{}) | c, day)
            step("GET", "/summary", OPS)
            if r.random() < .3: pub(f"L{day}", day)
            if r.random() < .3: rel(r.choice(pk), day)


@probe("Plans follow every change at once: a plan is asked between a release, a yank, an advisory, a scan, a reset and an import")
def plans_follow():
    for e, v in {"plain": [f"1.{i}.0" for i in range(7)], "wren": [f"1.{i}.0-rc.1" for i in range(7)], "heron": [f"1.{i}.post1" for i in range(7)], "crane": [f"1:1.{i}-2" for i in range(7)]}.items():
        day, docs = 0, []
        def now(want, what):
            """The only version that closes the open exposure of d1, or None."""
            nonlocal day
            docs.append((export(), day, want, what)); u = ups(plan(day, 5)); eq([x for x in u if x[0] == "d1"], [("d1", e, "p", want)] if want else [], f"Plans, {e}: {what}"); day += 1
        for names in (("A", "B"), ("B", "A")):      # the second round: the same names after a reset, other ranges
            reset(fleet(2)); day = 0; a, b = names; early = adv(a, e, "p", (None, v[1])); ok(early, 201, "setup")      # published before the package has a release
            now(None, "nothing runs"); release(e, "p", v[0], day); scan("d1", [(e, "p", v[0])], day); now(None, "no release closes it"); release(e, "p", v[1], day); now(v[1], "a new release")
            yank(e, "p", v[1], day); now(None, "its only fix is yanked"); release(e, "p", v[3], day); now(v[3], "another release"); scan("d1", [(e, "p", v[3])], day); now(None, "upgraded, nothing open")
            adv(b, e, "p", (v[2], v[5]), day=day); now(None, "a new advisory on the newest release"); release(e, "p", v[2], day); now(None, "an older release comes late and moves the others up"); release(e, "p", v[4], day); now(None, "a newer release, still affected"); release(e, "p", v[5], day); now(v[5], "its fix comes out")
            freeze("d1", day, day, day); now(None, "frozen today"); now(v[5], "the freeze is over"); yank(e, "p", v[5], day); release(e, "p", v[6], day); now(v[6], "one yanked, one released"); change("d1", day, windows=[(day + 1) % 7]); now(None, "another window"); now(v[6], "in its window")
            scan("d1", [], day); now(None, "the package is gone")
        for i in (2, 10, 4, 13, 7, 2):      # documents from other moments, each on top of a service that has planned for something else
            doc, d, want, what = docs[i]; ok(imp(doc), 204, "import")
            eq([x[3] for x in ups(plan(d, 5)) if x[0] == "d1"], [want] if want else [], f"Plans, section 13, {e}: after an import of the moment '{what}'")


@probe("section 13: a service that has been planning for a while plans exactly as one that has just imported its state")
def warm_plans():
    for n in range(ARGS.rounds * 2):
        r = random.Random(f"{ARGS.seed}-warm-{n}"); pk = [(e, f"p{i}") for e in ECOS for i in range(2)]; out = {p: [] for p in pk}; moments = []; ids = [f"d{i}" for i in range(12)]
        reset(world(deployments=[{"deployment_id": d, "team_id": "t1", "criticality": r.randint(1, 5), "windows": r.sample(range(7), r.randint(2, 7))} for d in ids]))
        def rel(day):
            p = r.choice(pk); v = rand_version(r, p[0])
            if release(*p, v, day)[0] == 201: out[p].append(v)
        for _ in range(40): rel(0)
        for i in range(12): adv(f"S{i}", *(p := r.choice(pk)), *rand_ranges(r, p[0]), sev=r.randint(1, 100))
        for day in range(1, 40):
            for _ in range(r.randint(1, 4)):
                x = r.random(); p = r.choice([q for q in pk if out[q]])
                if x < .3: rel(day)
                elif x < .45: yank(*p, r.choice(out[p]), day)
                elif x < .6: adv(f"A{day}-{x}", *p, *rand_ranges(r, p[0]), sev=r.randint(1, 100), day=day)
                elif x < .68: flag(f"S{r.randrange(12)}", day)
                elif x < .75: freeze(r.choice(ids), day, day + r.randint(0, 4), day)
                elif x < .8: change(r.choice(ids), day, criticality=r.randint(1, 5))
                else: ok(scan(r.choice(ids), [(*q, r.choice(out[q])) for q in pk if out[q] and r.random() < .6], day), 200, "scan")
            slots = r.choice([1, 2, 3, 6]); doc = export(); moments.append((doc, day, slots, ok(plan(day, slots), 201, "plan")))
        eq(sum(len(m[3]["plan"]["upgrades"]) for m in moments) > 20, True, "setup: plans with upgrades")
        for doc, day, slots, first in r.sample(moments, len(moments)):
            ok(imp(doc), 204, "import"); eq(ok(plan(day, slots), 201, "plan"), first, f"section 13, seed {ARGS.seed} round {n} day {day}: the plan after an import differs from the one the exporting service made")


# -- yanks and freezes ---------------------------------------------------------------------------
@probe("Yanked releases: answer, 409 unknown_release and already_yanked, callers, plans avoid them, scans may report them")
def yanks():
    for e in ECOS:
        reset(fleet(2))
        for v in ("1.0.0", "1.1.0", "1.2.0"): release(e, "p", v)
        release("plain" if e != "plain" else "wren", "p", "3.0.0"); adv("A", e, "p", (None, "1.1.0")); scan("d1", [(e, "p", "1.0.0")])
        for p, v in (("p", "3.0.0"), ("q", "1.0.0"), ("p", "1.1.1")): err(yank(e, p, v, 9), 409, "unknown_release", f"Yanked releases: {e} {p} {v} was not released")
        eq(summary()["day"], 0, "section 3: a refused yank does not raise the day")
        eq(yank(e, "p", "1.2.0", 1, key="y"), (200, {"yank": {"ecosystem": e, "package": "p", "version": "1.2.0", "day": 1}}), "Yanked releases"); eq(summary()["day"], 1, "section 3: a yank raises the day")
        err(yank(e, "p", "1.2.0", 1), 409, "already_yanked", "Yanked releases"); eq(yank(e, "p", "1.2.0", 1, key="y")[0], 200, "section 12: repeat of a yank")
        eq(ups(plan(1, 5)), [("d1", e, "p", "1.1.0")], f"Yanked releases, {e}: the newest release is yanked")
        ok(scan("d2", [(e, "p", "1.2.0")], 1), 200, "Yanked releases: a scan may report one"); eq(getdep("d2")["packages"], P((e, "p", "1.2.0")), "scan")
        ok(yank(e, "p", "1.1.0", 2), 200, "yank"); eq(ups(plan(2, 5)), [], f"Yanked releases, {e}: nothing left to move to")
        err(release(e, "p", "1.1.0", 2), 409, "already_released", "section 6"); ok(release(e, "p", "1.3.0", 3), 201, "setup"); u = ups(plan(3, 5))
        eq(("d1", e, "p", "1.3.0") in u and {x[3] for x in u} == {"1.3.0"}, True, f"rule 4 after a new release (d2 may join in): {u}")
    for t in (OPS, SCAN, T1): err(call("POST", "/yanks", t, {"package": "p", "version": "1.0.0", "day": 5}), 403, "forbidden", "Yanked releases: feed only")


@probe("Freezes: answer, range of days, 404 for an unknown or foreign deployment, callers, keys per caller, plans on frozen days")
def freezes():
    reset(); release("heron", "p", "1"); release("heron", "p", "2"); adv("A", "heron", "p", (None, "2"))
    for d in ("d1", "d2"): scan(d, [("heron", "p", "1")])
    F = lambda d, a, b, day: (201, {"freeze": {"deployment_id": d, "from": a, "until": b, "day": day}})
    good = {"deployment_id": "d2", "from": 12, "until": 15, "day": 10}
    for f in ("from", "until"):
        for v in (-1, 9 if f == "from" else 11, 12.5, "12", None, True, [], {}): V(call("POST", "/freezes", OPS, dict(good, **{f: v})), f"Freezes: {f} = {v!r}")
    for v in ("", "a b", "x" * 65, 5, None, [], "d2\n"): V(call("POST", "/freezes", OPS, dict(good, deployment_id=v)), f"Freezes: deployment_id {v!r}")
    V(call("POST", "/freezes", OPS, dict(good, deployment_id="zz", until=11)), "section 4: the body before the state")
    for t in (FEED, SCAN): err(call("POST", "/freezes", t, good), 403, "forbidden", "Freezes: team and ops only")
    for d, t in (("zz", OPS), ("zz", T1), ("d2", T1), ("d1", T2)): err(freeze(d, 12, 15, 10, t), 404, "not_found", f"Freezes: {d} as {t}")
    eq(summary()["day"], 0, "section 3: refused freezes do not raise the day")
    eq(freeze("d2", 12, 15, 10, T2, key="k"), F("d2", 12, 15, 10), "Freezes: by its team"); eq(summary()["day"], 10, "section 3: the freeze's day, not its first frozen day")
    eq(freeze("d1", 10, 10, 10, T1, key="k"), F("d1", 10, 10, 10), "section 12: keys are scoped to the caller, one team is not the other"); eq(freeze("d2", 18, 18, 10, OPS, key="k"), F("d2", 18, 18, 10), "section 12: ops has its own keys")
    eq(freeze("d2", 12, 15, 10, T2, key="k"), F("d2", 12, 15, 10), "section 12: repeat"); err(freeze("d2", 12, 16, 10, T2, key="k"), 409, "idempotency_key_reuse", "section 12")
    ok(call("POST", "/tokens", OPS, {"team_id": "t2", "token": "t2b", "day": 10}), 200, "token"); eq(freeze("d2", 12, 15, 10, "t2b", key="k"), F("d2", 12, 15, 10), "section 12: a team keeps its keys with a new token")
    ok(freeze("d2", 17, 19, 10), 201, "Freezes: they may overlap"); ok(freeze("d2", 14, 14, 10), 201, "Freezes: one inside another")
    for day in range(10, 22):      # d2 has every day in its windows, d1 days 0 and 3 of the week
        free = [d for d, ok_ in (("d1", day % 7 in (0, 3) and day != 10), ("d2", not (12 <= day <= 15 or 17 <= day <= 19))) if ok_]
        eq(ups(plan(day, 9)), [(d, "heron", "p", "2") for d in free], f"Freezes: plan on day {day}")
    eq([x["deployment_id"] for x in exps()["exposures"]], ["d1", "d2"], "Freezes: a freeze closes nothing"); ok(scan("d2", [("heron", "p", "2")], 30), 200, "scan")
    ok(freeze("d2", 30, 40, 30), 201, "freeze"); ok(scan("d2", [("heron", "p", "1")], 31), 200, "Freezes: the scanner reports a frozen deployment as before")
    ok(freeze("d2", 40, 5_000_000_000, 31), 201, "section 3: a day has no upper limit"); eq(ups(plan(700, 5)), [("d1", "heron", "p", "2")], "Freezes: a long one")


@probe("section 4 order of checks and validation, section 12 keys, for the new endpoints")
def new_endpoints():
    p1.BODIES, saved = dict(p1.BODIES, **{"/yanks": (FEED, {"package": "libz", "version": "1.2.0", "day": 5}), "/freezes": (OPS, {"deployment_id": "d1", "from": 12, "until": 15, "day": 5})}), p1.BODIES
    p1.ALSO["/freezes"] = {T1}
    try: in_stage1_form(lambda: (p1.order(), p1.validation()))
    finally: p1.BODIES = saved; p1.ALSO.clear()
    reset(); release("crane", "p", "1", 20); yank("crane", "p", "1", 20)
    err(yank("crane", "p", "1", 19), 409, "stale_time", "section 4: stale_time before already_yanked"); err(yank("crane", "q", "1", 19), 409, "stale_time", "section 4: stale_time before unknown_release")
    err(freeze("zz", 20, 20, 19), 409, "stale_time", "section 4: stale_time before the state (NOTES: the deployment is named in the body)")


# -- retries and transfer ------------------------------------------------------------------------
def retry_set():
    """Every kind of stage 2 answer, stored under a key."""
    reset(); out = []
    def go(f, *a, **k): out.append((f, a, k, f(*a, **k)))
    for n, (e, (v, w, x, old, new)) in enumerate(SPELL.items()):
        a, b = 2 * n + 1, 2 * n + 2
        go(release, e, "p", old, a, key=e + "1"); go(release, e, "p", v, a, key=e + "2"); go(release, e, "p", w, a, key=e + "3"); go(adv, "A" + e, e, "p", (old, w), day=a, key=e + "4"); go(scan, "d2", [(e, "p", old)], a, key=e)
        go(release, e, "p", new, a, key=e + "5"); go(yank, e, "p", w, b, key=e + "6"); go(yank, e, "p", x, b, key=e + "7"); go(yank, e, "p", "9", b, key=e + "8"); go(scan, "d1", [(e, "p", x)], b, key=e + "d1")
    eq([out[i][3][0] for i in range(6, len(out), 10)], [200] * 3, "setup: yanks")
    go(scan, "d2", [(e, "p", s[2]) for e, s in SPELL.items()], 7, key="all"); go(adv, "L", "heron", "p", (None, None), day=7, key="L")
    go(freeze, "d2", 9, 11, 8, T2, key="f1"); go(freeze, "d2", 9, 11, 8, OPS, key="f1"); go(freeze, "d2", 9, 11, 8, T1, key="f1"); go(freeze, "d1", 8, 8, 8, T1, key="f2")
    for d in (8, 9, 12): go(plan, d, 2, key=f"p{d}")
    go(freeze, "d1", 8, 9, 8, T1, key="late"); ok(release("wren", "z", "1.0.0", 20), 201, "setup")
    kinds = {(a[3][0], (strip(a[3])[1].get("error") or {}).get("code")) for a in out}
    eq(sorted(map(str, kinds)), sorted(map(str, {(201, None), (200, None), (409, "already_released"), (409, "already_yanked"), (409, "unknown_release"), (422, "validation_failed"), (404, "not_found"), (409, "stale_time")})), "setup: kinds of answers")
    return [x for x in out if x[3][0] != 422]


def look(): return [summary(), getdep("d1"), getdep("d2")] + [exps(limit=500, **q) for q in [{}] + [{"ecosystem": e} for e in ECOS]] + [call("GET", f"/advisories/{a}", OPS) for a in ("Awren", "Aheron", "Acrane", "L")]


def retry_check(out, when):
    before = look()
    for f, a, k, first in out: eq(f(*a, **k), first, f"section 12: {f.__name__} {a} key {k['key']!r} repeated {when} returns the first response")
    eq(look(), before, f"section 12: repeats {when} change nothing")


@probe("section 12 for yanks, freezes and every ecosystem; section 13 with yanks and freezes in the document")
def retries_transfer():
    out = retry_set(); retry_check(out, "at once"); before, doc = look(), export()
    reset(); release("wren", "other", "1.0.0", 90); eq(imp(doc), (204, None), "section 13: import"); eq(look(), before, "section 13: reads after an import"); retry_check(out, "after an import")
    err(yank("heron", "p", "2.0.0.0", 20), 409, "already_yanked", "section 13: yanks restored"); err(release("wren", "p", "2.0.0+zz", 20), 409, "already_released", "section 13: releases restored")
    after_import()
    eq(imp(doc), (204, None), "import again")
    for name, d in mutations(doc, random.Random(ARGS.seed), 40): V(imp(d), f"section 13: altered document, {name}")
    eq(look(), before, "section 13: refused imports change nothing")


def after_import():
    """Yanks and freezes still bind plans: 2.1 is the only release left in each ecosystem, and d2 gets frozen again."""
    ok(scan("d2", [(e, "p", s[3]) for e, s in SPELL.items()], 20), 200, "scan"); u = ups(plan(20, 9))
    eq([x[:3] for x in u], [("d2", e, "p") for e in ("crane", "heron", "wren")], "rule 4"); eq([key(x[1], x[3]) == key(x[1], SPELL[x[1]][4]) for x in u], [True] * 3, "Yanked releases: no upgrade to the yanked version")


@probe("section 13: a freeze made before an export still binds after the import")
def freeze_transfer():
    reset(); release("heron", "p", "1"); release("heron", "p", "2"); adv("A", "heron", "p", (None, "2")); scan("d2", [("heron", "p", "1")]); freeze("d2", 5, 6); doc = export(); reset(); ok(imp(doc), 204, "import")
    for day, n in ((4, 1), (5, 0), (6, 0), (7, 1)): eq(len(ups(plan(day, 3))), n, f"section 13, Freezes: day {day}")


@probe("concurrent: one of 50 yanks wins, one answer per key, freezes at once, plans with yanks never mix")
def concurrent2():
    reset(fleet(4)); release("heron", "p", "1")
    for i in range(2, 10): release("heron", "p", f"{i}")
    adv("A", "heron", "p", (None, "2"))
    for i in range(1, 5): scan(f"d{i}", [("heron", "p", "1")])
    for i in range(2, 9):
        a = together([lambda n=n: yank("heron", "p", f"{i}" + ".0" * (n % 4), i) for n in range(50)]); eq(sorted(x[0] for x in a), [200] + [409] * 49, "Yanked releases: one of 50 wins")
        a = together([lambda: freeze("d1", 50, 60, i, key=f"f{i}") for n in range(30)]); eq(len({j(x) for x in a}), 1, "section 12: one key, one answer")
    eq(sorted({x[3] for x in ups(plan(9, 5))}), ["9"], "Yanked releases: every older one is yanked")


# -- differential fuzz ---------------------------------------------------------------------------
class Fuzz:
    """What a later stage adds to the sequences of fuzz_round."""
    packages = [(e, n) for e in ECOS for n in ("a", "b")] + [("plain", "a-b"), ("plain", "a0")]
    def release(self, r, m, p): return {}          # further fields of a release of p
    leap = 10 ** 9                                 # the most days one request may move on
    def read(self, r, m): return {}                # further query parameters of GET /summary and /exposures, and of /deployments/{id} without `known`
    def scan_day(self, r, m, day): return max(day, m.day) if p1.LATE else day
    def more(self, r, m, day, feed, t, d): return None      # a request only a later stage has: (path, token, body)


FUZZ = Fuzz()


def fuzz_round(seed, steps, restart=None, m=None, history=()):
    r = random.Random(seed); cont = m is not None; m = m or model.Model(); step = stepper(m, f"fuzz2 {seed}"); history = list(history)
    ids = list(m.deps) or r.sample(["d1", "d2", "d10", "D1", "d-1", "d_1", "d.1", "d:1"], 5); pre = "n" if cont else "k"
    if not cont: step.reset(world(deployments=[{"deployment_id": i, "team_id": r.choice(["t1", "t2"]), "criticality": r.randint(1, 5), "windows": r.sample(range(7), r.randint(1, 7))} for i in ids]))
    pk, held = FUZZ.packages, list(m.held)
    def tok(*who): return next((t for t, c in m.tokens.items() if c == who), None)
    def E(p): return {"package": p[1]} if p[0] == "plain" and r.random() < .5 else {"ecosystem": p[0], "package": p[1]}
    for i in range(steps):
        day = max(0, m.day + (r.choice([0, 0, 0, 0, 0, 1, 1, 2, 5, -1]) if r.random() < .95 else r.randint(0, 60))); x = r.random(); k = f"{pre}{i}"
        if day > m.day + FUZZ.leap: day = m.day + i % 2
        feed, sc = tok("feed"), tok("scanner"); t = r.choice([OPS, OPS, tok("team", "t1"), tok("team", "t2")]); p = r.choice(pk); d = r.choice(ids + ["nope"] if r.random() < .1 else ids)
        known = list(m.releases.get(p, {}).values()) or [rand_version(r, p[0])]
        extra = FUZZ.more(r, m, day, feed, t, d)
        if extra: req = ("POST", *extra, k)
        elif x < .12: req = ("POST", "/releases", feed, dict(E(p), version=respell(r, p[0], r.choice(known)) if r.random() < .15 else rand_version(r, p[0]), day=day, **FUZZ.release(r, m, p)), k)
        elif x < .16: req = ("POST", "/yanks", feed, dict(E(p), version=respell(r, p[0], r.choice(known)) if r.random() < .9 else rand_version(r, p[0]), day=day), k)
        elif x < .20: a = day + r.choice([0, 0, 1, 3, -1]); req = ("POST", "/freezes", t, {"deployment_id": d, "from": a, "until": a + r.choice([0, 0, 2, 9, -1]), "day": day}, k)
        elif x < .28: req = ("POST", "/advisories", feed, dict(E(p), advisory_id=f"A{r.randint(0, 25)}", ranges=R(*rand_ranges(r, p[0])), severity=r.choice([0, 39, 40, 69, 70, 89, 90, 100]), likelihood=7, day=day), k)
        elif x < .31: req = ("POST", f"/advisories/A{r.randint(0, 25)}/exploited", feed, {"day": day}, k)
        elif x < .50:
            have = [q for q in pk if m.releases.get(q) and r.random() < .6]; r.shuffle(have); dep = m.deps.get(d); runs = dep["runs"] if dep else {}
            pick = lambda q: r.choice([runs[q], *m.releases[q].values()]) if q in runs and r.random() < .7 else r.choice(list(m.releases[q].values())) if r.random() < .98 else rand_version(r, q[0])
            req = ("POST", f"/deployments/{d}/scans", sc, {"day": FUZZ.scan_day(r, m, day), "packages": [dict(E(q), version=respell(r, q[0], pick(q))) for q in have]}, k)
        elif x < .53:
            b = {"day": day, "criticality": r.randint(1, 5), "windows": r.sample(range(7), r.randint(1, 7))}
            if r.random() < .5: b.pop(r.choice(["criticality", "windows"]))
            req = ("POST", f"/deployments/{d}/changes", OPS, b, k)
        elif x < .55:
            new = r.choice(held) if r.random() < .3 else f"tok{pre}{i}"; held.append(new)
            req = ("POST", "/tokens", OPS, dict({"token": new, "day": day}, **r.choice([{"role": "feed"}, {"role": "scanner"}, {"team_id": "t1"}, {"team_id": "t2"}, {"team_id": "t3"}])), k)
        elif x < .67: req = ("POST", "/plans", OPS, {"day": day, "slots": r.choice([0, 1, 1, 2, 3, 5, 100])}, k)
        elif x < .75 and history:
            path, who, body, hk = r.choice(history); cur = tok(*who)
            if r.random() < .2: body = dict(body, day=body["day"] + 1); body.update({"from": body["day"]} if "from" in body else {}); body.update({"until": body["day"]} if "until" in body else {})
            req = ("POST", path, cur, body, hk)
        elif x < .81: step("GET", "/summary", r.choice([OPS] * 9 + [T1]), query=FUZZ.read(r, m)); continue
        elif x < .86: step("GET", f"/deployments/{d}", t, query={k: v for k, v in FUZZ.read(r, m).items() if k != "known"}); continue
        elif x < .88: req = ("GET", f"/advisories/A{r.randint(0, 25)}", OPS, None, None)
        elif x < .89:
            doc = export(); reset() if r.random() < .5 else None; eq(imp(doc), (204, None), f"section 13: import, fuzz {seed} step {i}"); continue
        elif x < .893 and restart: restart(); continue
        else:
            q = FUZZ.read(r, m)
            if r.random() < .4: q["ecosystem"] = r.choice(ECOS)
            if r.random() < .3: q["deployment_id"] = d
            if r.random() < .5: q["limit"] = r.choice([1, 2, 5, 500])
            if r.random() < .4: q["after"] = f"{r.choice(ids)}/A{r.randint(0, 25)}"
            step("GET", "/exposures", t, query=q); continue
        ans = step(*req)
        if req[0] == "POST" and ans[0] not in (401, 403, 422) and not (ans[0] == 404 and req[1] not in ("/tokens", "/freezes", "/acceptances")) and req[4] == k: history.append((req[1], m.tokens[req[2]], req[3], k))
    step("GET", "/summary", OPS)
    for e in ECOS: step("GET", "/exposures", OPS, query={"limit": 500, "ecosystem": e})
    for d in ids: step("GET", f"/deployments/{d}", OPS)
    return m, history


@probe("all: random request sequences in four ecosystems against the reference model")
def fuzz2():
    for n in range(ARGS.rounds): fuzz_round(f"{ARGS.seed}-{n}", ARGS.steps)


@probe("section 2: yanks, freezes, texts and stored answers survive a hard kill, and an import then a kill", container=True)
def restart2():
    out = retry_set(); before, doc = look(), export(); hard_restart(); eq(look(), before, "section 2: reads after a hard kill"); retry_check(out, "after a hard kill"); after_import()
    reset(); ok(imp(doc), 204, "import"); hard_restart(); eq(look(), before, "section 2: an import survives a kill"); retry_check(out, "after an import and a kill"); after_import()


@probe("all: the stage 2 fuzz with hard kills in between", container=True)
def fuzz2_restart():
    for n in range(2): fuzz_round(f"{ARGS.seed}-kill2-{n}", ARGS.steps, hard_restart)


# -- a stage 1 document --------------------------------------------------------------------------
def use(base):
    """Send the following requests to another service."""
    c = getattr(p1._local, "c", None)
    if c: c.close(); p1._local.c = None
    ARGS.base = base


def from_stage1(make):
    """Run make() against the frozen stage 1 service and return its result and that service's export."""
    here = ARGS.base; use(ARGS.stage1)
    try: return make(), export()
    finally: use(here)


@probe("Upgrades: a stage 1 document is taken over: reads, stored answers exactly as they were, the quarter goes on", stage1=True)
def stage1_import():
    (out, before), doc = from_stage1(lambda: (p1.retry_set(), p1.snapshot()))
    def state(when): eq(in_stage1_form(p1.snapshot), before, f"Upgrades: reads {when}, every package in plain")
    def again(when):
        for a, k, first in out: eq(call(*a, **k), first, f"Upgrades: {a[1]} key {k['key']!r} {when} is repeated exactly as it was")
        for a, k, _ in out: err(call(a[0], a[1], a[2], dict(a[3], day=30), key=k["key"]), 409, "idempotency_key_reuse", f"section 12 {when}")
    reset(); release("heron", "other", "1", 50); eq(imp(doc), (204, None), "Upgrades: import of a stage 1 document"); state("after the import"); again("after the import"); state("after the repeats")
    doc2 = export(); reset(); ok(imp(doc2), 204, "second import"); state("after a second export and import"); again("after a second export and import")
    if ARGS.container: hard_restart(); state("after a hard kill"); again("after a hard kill"); reset(); ok(imp(doc), 204, "import"); hard_restart(); state("after an import and a kill"); again("after an import and a kill")
    reset(); ok(imp(doc), 204, "import"); err(release("plain", "libz", "1.0.0", 19), 409, "stale_time", "Upgrades: highest accepted day"); err(release("plain", "libz", "1.0.0", 20), 409, "already_released", "Upgrades: a stage 1 package is in plain")
    err(scan("d1", [("wren", "libz", "1.0.0")], 20), 409, "unknown_release", "Upgrades: and in no other ecosystem"); ok(release("wren", "libz", "1.0.0", 20), 201, "Upgrades: wren libz is another package")
    eq(pairs(exps(ecosystem="plain")), pairs(exps()), "Upgrades: ecosystem filter"); err(plan(8, 1), 409, "stale_time", "Upgrades"); ok(yank("plain", "libz", "1.2.0", 20), 200, "Upgrades: yank a stage 1 release"); ok(freeze("d1", 20, 20, 20, T1), 201, "Upgrades: freeze")
    now = [in_stage1_form(p1.snapshot), summary()]
    for name, d in mutations(doc, random.Random(ARGS.seed), 40): V(imp(d), f"Upgrades: altered stage 1 document, {name}")
    eq([in_stage1_form(p1.snapshot), summary()], now, "section 13: refused imports change nothing")
    _, empty = from_stage1(reset); ok(imp(empty), 204, "Upgrades: a document of a stage 1 service after a reset"); eq(summary()["day"], 0, "Upgrades")


@probe("Upgrades: random stage 1 histories taken over, then the stage 2 fuzz goes on from there", stage1=True)
def stage1_fuzz():
    for n in range(ARGS.rounds):
        (m, history), doc = from_stage1(lambda: p1.fuzz_round(f"{ARGS.seed}-old-{n}", ARGS.steps)); reset(); eq(imp(doc), (204, None), f"Upgrades: import, seed {ARGS.seed} round {n}")
        fuzz_round(f"{ARGS.seed}-on-{n}", ARGS.steps, hard_restart if ARGS.container and n < 2 else None, model.Model.from_stage1(m), history)


# -- stage 1 probes ------------------------------------------------------------------------------
def plain_view(x):
    if type(x) is list: return [plain_view(y) for y in x]
    if type(x) is not dict: return x
    if "package" in x:
        if x.get("ecosystem") != "plain": raise Fail(f"Ecosystems: every record that names a package carries its ecosystem: {j(x)[:300]}")
        x = {k: v for k, v in x.items() if k != "ecosystem"}
    return {k: plain_view(v) for k, v in x.items()}


def in_stage1_form(f):
    def view(method, path, *a, **k):
        s, b = call(method, path, *a, **k); return s, b if path.startswith("/_test/") else plain_view(b)
    p1.call = view
    try: return f()
    finally: p1.call = call


for name_, req_, c_, f_ in p1.PROBES: PROBES.append(("s1_" + name_, "stage 1, " + req_, c_, False, lambda f=f_: in_stage1_form(f)))


class Baseline(model.Model):
    """For a service with PLANNER=baseline: its plan must be exactly the starting policy's."""
    def judge_plan(self, day, slots, body):
        got = super().judge_plan(day, slots, body); want = self.baseline(day, slots)
        if sorted(map(j, got)) != sorted(map(j, want)): raise model.PlanFault(f"A starting policy: day {day}, slots {slots}: expected {j(want)[:500]}, observed {j(got)[:500]}")
        return got


def main():
    global ARGS
    p = argparse.ArgumentParser(); p.add_argument("base", nargs="?"); p.add_argument("--container"); p.add_argument("--stage1"); p.add_argument("--only"); p.add_argument("--list", action="store_true")
    p.add_argument("--seed", default="1"); p.add_argument("--rounds", type=int, default=6); p.add_argument("--steps", type=int, default=500); p.add_argument("--kills", type=int, default=5); p.add_argument("--exact-baseline", action="store_true")
    ARGS = p1.ARGS = p.parse_args()
    if ARGS.list:
        for name, req, c, s, _ in PROBES: print(f"{name:20} {'[container] ' if c else ''}{'[stage1] ' if s else ''}{req}")
        return 0
    if ARGS.exact_baseline: model.Model = Baseline
    ARGS.base = ARGS.base.rstrip("/"); only = ARGS.only.split(",") if ARGS.only else None; passed, failed, skipped = [], [], []
    for name, req, c, s, f in PROBES:
        if only and name not in only and not ("s1" in only and name.startswith("s1_")) and not ("s2" in only and not name.startswith("s1_")): continue
        if c and not ARGS.container or s and not ARGS.stage1: skipped.append(name); continue
        t = time.monotonic()
        try: f(); passed.append(name); print(f"PASS  {name} ({time.monotonic() - t:.1f}s)", flush=True)
        except Fail as e: failed.append(name); print(f"FAIL  {name}: requirement {req}\n      {e}", flush=True)
        except Exception as e: failed.append(name); print(f"FAIL  {name}: {type(e).__name__}: {e}\n{traceback.format_exc(limit=-3)}", flush=True)
    print(f"PROBES passed {len(passed)} failed {len(failed)} {failed or ''} skipped {len(skipped)} {skipped or ''}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
