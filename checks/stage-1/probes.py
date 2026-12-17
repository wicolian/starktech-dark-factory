#!/usr/bin/env python3
"""Black-box probes for Exposure stage 1. Standard library only, python3.10+.

  probes.py http://127.0.0.1:20200                     every probe that needs only HTTP
  probes.py BASE --container NAME                      also the probes that hard-kill and restart the container
  probes.py BASE --only order,fuzz --seed 7 --rounds 5 --steps 600
  probes.py --list

Every probe resets the service first. Exit 1 when any probe fails; each failure prints the
requirement it breaks, the request, the expected and the observed answer.
"""
import argparse, copy, http.client, itertools, json, os, random, subprocess, sys, threading, time, traceback
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote, urlencode, urlsplit

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import oracle

ARGS = None
LATE = False         # True from stage 4 on, where a scan may be dated up to 14 days back: its own probes cover that
PROBES = []
FEED, SCAN, OPS, T1, T2 = "feed-tok", "scan-tok", "ops-tok", "t1-tok", "t2-tok"


class Fail(Exception):
    pass


def probe(req, container=False):
    def wrap(f):
        PROBES.append((f.__name__, req, container, f)); return f
    return wrap


# -- HTTP ----------------------------------------------------------------------------------------
_local = threading.local()
_keys = itertools.count()


def raw_call(method, path, headers, data, timeout=10.0):
    u = urlsplit(ARGS.base)
    for attempt in (0, 1):
        c = getattr(_local, "c", None)
        fresh = c is None
        if fresh:
            c = _local.c = http.client.HTTPConnection(u.hostname, u.port, timeout=timeout)
        try:
            c.request(method, path, body=data, headers=headers)
            r = c.getresponse(); b = r.read()
            return r.status, b
        except (http.client.HTTPException, OSError):
            c.close(); _local.c = None
            if fresh or attempt:      # only an idle kept connection that was closed is tried again
                raise


def call(method, path, token=None, body=None, key="auto", raw=None, query=None, headers=None, timeout=10.0):
    h = dict(headers or {})
    if token is not None: h["Authorization"] = "Bearer " + token
    data = None
    if raw is not None: data = raw
    elif body is not None: data = json.dumps(body).encode()
    if data is not None: h.setdefault("Content-Type", "application/json")
    if method == "POST" and key == "auto": key = f"auto-{os.getpid()}-{next(_keys)}"
    if key is not None and key != "auto": h["Idempotency-Key"] = key
    if query: path += "?" + urlencode(query)
    s, b = raw_call(method, path, h, data, timeout)
    try:
        return s, (json.loads(b) if b else None)
    except ValueError:
        return s, b.decode(errors="replace")[:300]


def j(x): return json.dumps(x, sort_keys=True)


def strip(ans):
    """Check the error shape, then drop the message: its text is free."""
    s, b = ans
    if s >= 400:
        if type(b) is not dict or set(b) != {"error"} or type(b["error"]) is not dict or \
                set(b["error"]) != {"code", "message"} or type(b["error"]["message"]) is not str:
            raise Fail(f"section 4, error shape: {s} {b}")
        return s, {"error": {"code": b["error"]["code"]}}
    return s, b


def eq(got, want, what):
    if j(got) != j(want):
        raise Fail(f"{what}\n      expected {j(want)[:900]}\n      observed {j(got)[:900]}")


def err(ans, status, code, what):
    eq(list(strip(ans)), [status, {"error": {"code": code}}], what)


def ok(ans, status, what):
    if ans[0] != status: raise Fail(f"{what}: expected {status}, observed {ans[0]} {j(ans[1])[:300]}")
    return ans[1]


def V(ans, what): err(ans, 422, "validation_failed", what)


# -- a small world -------------------------------------------------------------------------------
def world(**kw):
    w = {"teams": [{"team_id": "t1", "token": T1}, {"team_id": "t2", "token": T2}],
         "deployments": [{"deployment_id": "d1", "team_id": "t1", "criticality": 3, "windows": [0, 3]},
                         {"deployment_id": "d2", "team_id": "t2", "criticality": 5, "windows": [1, 2, 3, 4, 5, 6, 0]},
                         {"deployment_id": "d10", "team_id": "t1", "criticality": 1, "windows": [6]}],
         "feed_token": FEED, "scanner_token": SCAN, "ops_token": OPS}
    w.update(kw); return w


def reset(w=None):
    s, b = call("POST", "/_test/reset", body=w or world(), key=None)
    if s != 204 or b is not None: raise Fail(f"section 4: reset should be 204 with no body, got {s} {b}")


def release(p, v, day=0, **k): return call("POST", "/releases", FEED, {"package": p, "version": v, "day": day}, **k)
def adv(i, p, ranges, sev=75, like=120, day=0, **k):
    return call("POST", "/advisories", FEED, {"advisory_id": i, "package": p,
                "ranges": [{"introduced": a, "fixed": b} for a, b in ranges], "severity": sev, "likelihood": like, "day": day}, **k)
def scan(d, pk, day=0, **k):
    return call("POST", f"/deployments/{d}/scans", SCAN, {"day": day, "packages": [{"package": p, "version": v} for p, v in pk]}, **k)
def flag(a, day, **k): return call("POST", f"/advisories/{a}/exploited", FEED, {"day": day}, **k)
def change(d, day, _tok=OPS, key="auto", **b): return call("POST", f"/deployments/{d}/changes", _tok, dict(b, day=day), key=key)
def plan(day, slots, **k): return call("POST", "/plans", OPS, {"day": day, "slots": slots}, **k)
def summary(): return ok(call("GET", "/summary", OPS), 200, "section 11 GET /summary")
def getdep(d, tok=OPS): return ok(call("GET", f"/deployments/{d}", tok), 200, "section 8 GET deployment")["deployment"]
def exps(tok=OPS, **q): return ok(call("GET", "/exposures", tok, query=q), 200, "section 9 GET /exposures")
def pairs(r): return [e["deployment_id"] + "/" + e["advisory_id"] for e in r["exposures"]]


# -- sections 3 and 4 ----------------------------------------------------------------------------
@probe("4 GET /health 200 without a token")
def health():
    ok(call("GET", "/health"), 200, "health")


@probe("4 reset: body validation, 422 changes nothing")
def reset_validation():
    reset(); ok(release("libz", "1.0.0", 5, key="keep"), 201, "release")
    bads = []
    def b(name, f):
        w = world(); r = f(w); bads.append((name, w if r is None else r))
    for k in ("teams", "deployments", "feed_token", "scanner_token", "ops_token"):
        b("missing " + k, lambda w, k=k: w.pop(k) and None)
        b("null " + k, lambda w, k=k: w.update({k: None}))
    b("extra field", lambda w: w.update(day=0))
    b("extra team field", lambda w: w["teams"][0].update(x=1))
    b("extra deployment field", lambda w: w["deployments"][0].update(x=1))
    b("missing team token", lambda w: w["teams"][0].pop("token") and None)
    b("empty token", lambda w: w["teams"][0].update(token=""))
    b("empty feed token", lambda w: w.update(feed_token=""))
    b("token number", lambda w: w.update(feed_token=5))
    b("same team token twice", lambda w: w["teams"][1].update(token=T1))
    b("team token equals ops token", lambda w: w["teams"][1].update(token=OPS))
    b("feed equals scanner", lambda w: w.update(feed_token=SCAN))
    b("duplicate team id", lambda w: w["teams"][1].update(team_id="t1"))
    b("duplicate deployment id", lambda w: w["deployments"][1].update(deployment_id="d1"))
    b("unlisted team", lambda w: w["deployments"][1].update(team_id="t9"))
    for x in ("", "a b", "a/b", "x" * 65, "é", "d1\n", 5, None): b(f"deployment id {x!r}", lambda w, x=x: w["deployments"][0].update(deployment_id=x))
    for x in ("", "a/b", "x" * 65, "t1\n", 7):
        b(f"team id {x!r}", lambda w, x=x: w["teams"].append({"team_id": x, "token": "zz"}))
    for x in (0, 6, -1, 2.5, "3", True, None): b(f"criticality {x!r}", lambda w, x=x: w["deployments"][0].update(criticality=x))
    for x in ([], [7], [-1], [1, 1], ["1"], [True], [1.5], None, 3, {}, "1"): b(f"windows {x!r}", lambda w, x=x: w["deployments"][0].update(windows=x))
    bads += [("array body", []), ("string body", "x"), ("teams object", world(teams={}))]
    for name, w in bads:
        V(call("POST", "/_test/reset", body=w, key=None), f"section 4: reset with {name}")
    for raw in (b"", b"{", b"null", b"\xff\xfe", json.dumps(world()).encode() + b"x"):
        V(call("POST", "/_test/reset", raw=raw, key=None), f"section 4: reset with raw body {raw[-12:]!r}")
    eq(summary()["day"], 5, "section 4: an invalid reset changes nothing (day)")
    eq(ok(release("libz", "1.0.0", 5, key="keep"), 201, "repeat after invalid reset")["release"]["version"], "1.0.0", "repeat")
    err(release("libz", "1.0.0", 5), 409, "already_released", "section 4: an invalid reset changes nothing")


@probe("4 reset replaces everything, longest ids, section 8 record before a scan")
def reset_replaces():
    reset(); release("libz", "1.0.0", 9, key="k"); adv("A1", "libz", [(None, None)], day=9); scan("d1", [("libz", "1.0.0")], 9); plan(9, 1)
    ok(call("POST", "/tokens", OPS, {"role": "feed", "token": "feed2", "day": 9}), 200, "token")
    reset()
    err(call("GET", "/advisories/A1", OPS), 404, "not_found", "section 4: no advisories after a reset")
    err(call("POST", "/releases", "feed2", {"package": "a", "version": "1.0.0", "day": 0}), 401, "unauthenticated", "section 4: new tokens go with a reset")
    eq(summary(), {"day": 0, "open_exposures": 0, "overdue": 0, "exploited_open": 0, "risk": 0}, "sections 4, 11: summary after a reset")
    eq(getdep("d1"), {"deployment_id": "d1", "team_id": "t1", "criticality": 3, "windows": [0, 3], "packages": [], "last_scan_day": None}, "section 8: before the first scan")
    eq(release("libz", "1.0.0", 0, key="k"), (201, {"release": {"package": "libz", "version": "1.0.0", "day": 0}}), "section 4: stored answers go with a reset")
    ok(plan(0, 5), 201, "section 4: no plans after a reset")
    long = "Az09_.:-" * 8
    reset(world(teams=[{"team_id": long, "token": "x"}], deployments=[{"deployment_id": long, "team_id": long, "criticality": 1, "windows": [6]}]))
    eq(getdep(quote(long, safe=""), "x")["deployment_id"], long, "section 3: 64 character id, percent-encoded in the path")
    eq(getdep(long)["team_id"], long, "section 3: 64 character id, plain in the path")


BODIES = {  # path -> (token, a good body); used by the generic validation and order probes
    "/releases": (FEED, {"package": "libq", "version": "1.2.0", "day": 5}),
    "/advisories": (FEED, {"advisory_id": "N1", "package": "libz", "ranges": [{"introduced": "1.0.0", "fixed": "1.2.0"}], "severity": 75, "likelihood": 120, "day": 5}),
    "/advisories/A1/exploited": (FEED, {"day": 5}),
    "/deployments/d1/scans": (SCAN, {"day": 5, "packages": [{"package": "libz", "version": "1.0.0"}]}),
    "/deployments/d1/changes": (OPS, {"day": 5, "criticality": 2, "windows": [1]}),
    "/tokens": (OPS, {"team_id": "t1", "token": "fresh", "day": 5}),
    "/plans": (OPS, {"day": 5, "slots": 3}),
}

ALSO = {}     # path -> further tokens that may make the call (stage 2 adds one)


def base_state():
    reset(); release("libz", "1.0.0"); release("libz", "1.2.0"); adv("A1", "libz", [("1.0.0", "1.2.0")]); scan("d1", [("libz", "1.0.0")])


def snapshot():
    return [summary(), exps(limit=500), getdep("d1"), getdep("d2"), call("GET", "/advisories/A1", OPS)]


@probe("4 malformed, missing, wrong type, out of range, unknown field: 422 on every POST; 3 version and name grammar")
def validation():
    base_state(); before = snapshot()
    VERS = ["1.2", "1.2.3.4", "01.2.3", "1.02.3", "1.2.03", "v1.2.3", "1.2.3-rc", " 1.2.3", "1.2.3 ", "1.2.3\n", "1234567890.0.0", "0.0.1234567890",
            "", "-1.0.0", "+1.0.0", "1..0", "1.0.", "00.0.0", "\u0661.0.0", "1e1.0.0", "1,0,0", 1, 1.2, None, True, [1, 2, 3]]
    NAMES = ["", "Libz", "-lib", "lib_z", "lib z", "lib.z", "x" * 65, "libz\n", "\nlibz", "libé", 5, None, ["libz"]]
    IDS = ["", "a b", "a/b", "x" * 65, "é", "A\n", 5, None]
    INTS = [-1, 1.5, "5", True, False, None, [], {}]
    def R(**k): r = {"introduced": "1.0.0", "fixed": "1.2.0"}; r.update(k); return [r]
    cases = []
    def many(path, field, values): cases.extend((path, {field: v}) for v in values)
    for path in BODIES: many(path, "day", INTS); many(path, "surprise", [1, None])
    many("/releases", "package", NAMES); many("/releases", "version", VERS)
    many("/advisories", "package", NAMES); many("/advisories", "advisory_id", IDS)
    many("/advisories", "severity", INTS + [101]); many("/advisories", "likelihood", INTS + [1001])
    many("/advisories", "ranges", [[], None, {}, "x", [None], [[]], [{}], R() * 11, R(x=1), [{"introduced": "1.0.0"}], [{"fixed": "1.0.0"}],
         R(introduced="1.2.0"), R(introduced="1.10.0", fixed="1.9.0"), R(introduced="2.0.0"), R() + R(fixed="0.9.0")]
         + [R(introduced=v) for v in VERS if v is not None] + [R(fixed=v, introduced=None) for v in VERS if v is not None])
    P = lambda **k: [dict({"package": "libz", "version": "1.0.0"}, **k)]
    many("/deployments/d1/scans", "packages", [None, {}, "x", [None], [[]], [{}], [{"package": "libz"}], [{"version": "1.0.0"}], P(x=1), P() * 2, P() + P(version="1.2.0")]
         + [P(package=n) for n in NAMES] + [P(version=v) for v in VERS])
    many("/deployments/d1/changes", "criticality", [0, 6] + INTS); many("/deployments/d1/changes", "windows", [[], [7], [-1], [1, 1], ["1"], [True], [1.5], None, 1, {}, "1"])
    many("/plans", "slots", [1001] + INTS)
    many("/tokens", "token", ["", 5, None, [], True]); many("/tokens", "team_id", [5, None, [], "", "a b", "x" * 65]); many("/tokens", "role", ["feed", "ops", None])
    for path, patch in cases:
        tok, good = BODIES[path]
        V(call("POST", path, tok, dict(good, **patch)), f"sections 3, 4: POST {path} with {json.dumps(patch)[:140]}")
    for path, (tok, good) in BODIES.items():
        for f in good:
            if path.endswith("changes") and f != "day": continue
            V(call("POST", path, tok, {k: v for k, v in good.items() if k != f}), f"section 4: POST {path} without {f}")
        text = json.dumps(good).encode()
        for raw in (b"", b"   ", b"{", b"[]", b"null", b"5", b'"x"', text + b"x", text[:-1], b"[" + text + b"]", text[:-1] + b',"\xff":1}',
                    text.replace(b'"day": 5', b'"day": NaN'), text.replace(b'"day": 5', b'"day": 05'), text[:-1] + b",}"):
            V(call("POST", path, tok, raw=raw), f"section 4: POST {path} with malformed body {raw[:60]!r}")
    V(call("POST", "/deployments/d1/changes", OPS, {"day": 5}), "section 8: a change needs criticality or windows")
    for b in ({"token": "q", "day": 5}, {"role": "ops", "token": "q", "day": 5}, {"role": "team", "token": "q", "day": 5}, {"role": ["feed"], "token": "q", "day": 5},
              {"role": "feed", "team_id": "t1", "token": "q", "day": 5}, {"role": None, "team_id": "t1", "token": "q", "day": 5}):
        V(call("POST", "/tokens", OPS, b), f"section 5: POST /tokens with {b}")
    for path, (tok, good) in BODIES.items():
        for k in (None, "", "k" * 201): V(call("POST", path, tok, good, key=k), f"section 12: POST {path} with key of length {k and len(k)}")
    eq(snapshot(), before, "section 4: refused requests change nothing")


@probe("3, 6, 7 accepted edges: longest name, 9 digits, 0.0.0, bounds, 10 ranges, big day")
def accepted_edges():
    reset()
    for p, v in (("x" * 64, "0.0.0"), ("9-a--", "999999999.999999999.999999999"), ("a", "0.10.0")):
        eq(release(p, v, 0, key="K" * 200 if p == "a" else "auto"), (201, {"release": {"package": p, "version": v, "day": 0}}), "section 6")
    for i, (s, l, rs) in enumerate([(0, 0, [(None, None)]), (100, 1000, [("1.0.0", None)] * 10), (50, 5, [(None, "0.0.1")])]):
        want = {"advisory": {"advisory_id": f"A.{i}:x_-", "package": "never-released", "ranges": [{"introduced": a, "fixed": b} for a, b in rs],
                "severity": s, "likelihood": l, "published_day": 2, "exploited_day": None}}
        eq(adv(f"A.{i}:x_-", "never-released", rs, s, l, 2), (201, want), "section 7")
        eq(call("GET", f"/advisories/A.{i}%3Ax_-", OPS), (200, want), "section 7 GET, encoded id")
        want["advisory"]["exploited_day"] = 2
        eq(flag(f"A.{i}:x_-", 2), (200, want), "section 7 exploited")
        eq(call("GET", f"/advisories/A.{i}:x_-", OPS), (200, want), "section 7 GET after exploited")
    ok(plan(5_000_000_000, 1000), 201, "section 3: a day has no upper limit"); eq(summary()["day"], 5_000_000_000, "section 3")


@probe("4 order of checks: token, permission, path ids, body, repeated key, stale_time, state")
def order():
    base_state()
    ok(release("other", "1.0.0", 10, key="used"), 201, "setup"); ok(scan("d1", [("libz", "1.0.0")], 10, key="used"), 200, "setup"); ok(plan(10, 0, key="used"), 201, "setup")
    for path, (tok, good) in BODIES.items():
        for t in (None, "nope"): err(call("POST", path, t, raw=b"{"), 401, "unauthenticated", f"section 4: token first, POST {path}")
        for t in {FEED, SCAN, OPS, T1} - {tok} - ALSO.get(path, set()): err(call("POST", path, t, raw=b"{", key=None), 403, "forbidden", f"section 4: permission before body, POST {path} as {t}")
        V(call("POST", path, tok, dict(good, day=-1), key="used"), f"section 4: body before repeated key, POST {path}")
        V(call("POST", path, tok, dict(good, extra=1, day=0)), f"section 4: body before stale_time, POST {path}")
        err(call("POST", path, tok, dict(good, day=1), key="used"), 409, "idempotency_key_reuse", f"section 4: repeated key before stale_time, POST {path}")
        if not (LATE and path.endswith("/scans")): err(call("POST", path, tok, dict(good, day=9)), 409, "stale_time", f"sections 3, 4: POST {path} on an earlier day")
    for path, tok, wrong in (("/advisories/ZZ/exploited", FEED, OPS), ("/deployments/zz/scans", SCAN, T1), ("/deployments/zz/changes", OPS, T1)):
        err(call("POST", path, wrong, raw=b"{"), 403, "forbidden", f"section 4: permission before path ids, {path}")
        err(call("POST", path, tok, raw=b"{", key=None), 404, "not_found", f"section 4: path ids before body, {path}")
        err(call("POST", path, tok, {"day": 10}, key="used"), 404, "not_found", f"section 4: path ids before repeated key, {path}")
    for path, t in (("/summary", T1), ("/summary", FEED), ("/summary", SCAN), ("/advisories/A1", T1), ("/advisories/A1", FEED), ("/advisories/zz", SCAN),
                    ("/deployments/d1", FEED), ("/deployments/zz", SCAN), ("/exposures", FEED), ("/exposures", SCAN)):
        err(call("GET", path, t), 403, "forbidden", f"section 5: GET {path} as {t}")
    for path in ("/summary", "/advisories/A1", "/deployments/d1", "/exposures"):
        for h in ({}, {"Authorization": "Basic " + OPS}, {"Authorization": OPS}, {"Authorization": "Bearer "}, {"Authorization": "Bearer " + OPS.upper()}):
            err(call("GET", path, headers=h), 401, "unauthenticated", f"section 5: GET {path} with {h}")
    # stale before state
    err(release("libz", "1.0.0", 9), 409, "stale_time", "section 4: stale_time before already_released")
    err(adv("A1", "libz", [(None, None)], day=9), 409, "stale_time", "section 4: stale_time before already_exists")
    if not LATE: err(scan("d1", [("nope", "1.0.0")], 9), 409, "stale_time", "section 4: stale_time before unknown_release")
    err(plan(9, 1), 409, "stale_time", "section 4: stale_time before already_planned")
    err(call("POST", "/tokens", OPS, {"role": "feed", "token": OPS, "day": 9}), 409, "stale_time", "section 4: stale_time before token_taken")


@probe("3 highest accepted day rises only with 200 or 201, reads use it")
def day_rises():
    base_state(); release("libz", "2.0.0", 3); flag("A1", 3); plan(3, 0)
    D = 50
    err(release("libz", "2.0.0", D), 409, "already_released", "section 6"); err(adv("A1", "libz", [(None, None)], day=D), 409, "already_exists", "section 7")
    err(flag("A1", D), 409, "already_exploited", "section 7"); err(scan("d1", [("libz", "9.9.9")], D), 409, "unknown_release", "section 8")
    err(scan("d1", [("libz", "1.0.0"), ("zzz", "1.0.0")], D), 409, "unknown_release", "section 8")
    err(call("POST", "/tokens", OPS, {"role": "feed", "token": T1, "day": D}), 409, "token_taken", "section 5")
    err(call("POST", "/tokens", OPS, {"team_id": "t9", "token": "new", "day": D}), 404, "not_found", "section 5")
    V(plan(D, 1001), "section 10"); V(release("libz", "x", D), "section 6"); err(scan("zz", [], D), 404, "not_found", "section 4")
    eq(summary()["day"], 3, "section 3: refusals do not raise the highest accepted day")
    ok(release("libz", "3.0.0", 3), 201, "section 3: the same day is not stale")
    for n, f in enumerate((lambda d: release("n", "1.0.0", d), lambda d: adv("N", "n", [(None, None)], day=d), lambda d: flag("N", d), lambda d: scan("d1", [], d),
              lambda d: change("d1", d, criticality=1), lambda d: plan(d, 0), lambda d: call("POST", "/tokens", OPS, {"role": "feed", "token": "f2", "day": d}))):
        a = f(4 + n)
        if a[0] not in (200, 201): raise Fail(f"section 3: request {n} on a new day: {a}")
        eq(summary()["day"], 4 + n, "section 3: an accepted request raises the highest day")


# -- section 5 -----------------------------------------------------------------------------------
@probe("5 another team's deployment is 404; a team sees its own")
def team_view():
    base_state(); scan("d2", [("libz", "1.0.0")]); scan("d10", [("libz", "1.0.0")])
    eq(getdep("d1", T1), getdep("d1"), "section 5: team reads its own"); err(call("GET", "/deployments/d2", T1), 404, "not_found", "section 5")
    err(call("GET", "/deployments/zz", T1), 404, "not_found", "section 5")
    eq(pairs(exps(T1)), ["d1/A1", "d10/A1"], "section 9: team view"); eq(pairs(exps(T2)), ["d2/A1"], "section 9: team view")
    eq(pairs(exps()), ["d1/A1", "d10/A1", "d2/A1"], "section 9: string order of ids"); eq(pairs(exps(T1, deployment_id="d10")), ["d10/A1"], "section 9")
    for t, d in ((T1, "d2"), (T1, "zz"), (OPS, "zz"), (T2, "d1")): err(call("GET", "/exposures", t, query={"deployment_id": d}), 404, "not_found", f"section 9: deployment_id {d} as {t}")
    eq(exps(T1, limit=1)["has_more"], True, "section 9: has_more"); eq(exps(T2, limit=1)["has_more"], False, "section 9: has_more must not count another team's exposures")
    eq(exps(T1, limit=1, after="d1/A1"), dict(exps(T1, deployment_id="d10"), has_more=False), "section 9: last page of a team")


@probe("5 POST /tokens: swap, old unknown, held tokens taken, not echoed, 12 keys follow the caller")
def tokens():
    reset()
    R = lambda b, **k: call("POST", "/tokens", OPS, b, **k)
    ok(release("a", "1.0.0", 1, key="k1"), 201, "setup"); ok(scan("d1", [], 1, key="k1"), 200, "section 12: keys are scoped to the caller")
    eq(R({"role": "feed", "token": "f2", "day": 2}, key="r1"), (200, {"token": {"role": "feed", "day": 2}}), "section 5")
    eq(R({"team_id": "t1", "token": "n1", "day": 2}), (200, {"token": {"team_id": "t1", "day": 2}}), "section 5")
    err(release("a", "1.1.0", 2), 401, "unauthenticated", "section 5: old feed token"); err(call("GET", "/deployments/d1", T1), 401, "unauthenticated", "section 5: old team token")
    eq(getdep("d1", "n1")["team_id"], "t1", "section 5: new team token")
    eq(call("POST", "/releases", "f2", {"package": "a", "version": "1.0.0", "day": 1}, key="k1"), (201, {"release": {"package": "a", "version": "1.0.0", "day": 1}}), "section 12: a caller keeps its keys with a new token")
    err(call("POST", "/releases", "f2", {"package": "a", "version": "1.0.1", "day": 2}, key="k1"), 409, "idempotency_key_reuse", "section 12: keys follow the caller")
    for t in (FEED, "f2", T1, "n1", T2, OPS, SCAN): err(R({"role": "scanner", "token": t, "day": 2}), 409, "token_taken", f"section 5: {t} is or was held")
    eq(R({"role": "feed", "token": "f2", "day": 2}, key="r1"), (200, {"token": {"role": "feed", "day": 2}}), "section 12: repeat of a token request")
    ok(R({"role": "feed", "token": "f3", "day": 2}), 200, "swap"); ok(R({"role": "feed", "token": "f2", "day": 2}, key="r1"), 200, "repeat")
    err(call("POST", "/releases", "f2", {"package": "q", "version": "1.0.0", "day": 2}), 401, "unauthenticated", "section 12: a repeated token request changes nothing")
    ok(call("POST", "/releases", "f3", {"package": "q", "version": "1.0.0", "day": 2}), 201, "newest token works")
    err(R({"team_id": "t9", "token": "zz", "day": 2}), 404, "not_found", "section 5: unknown team")
    ok(R({"role": "scanner", "token": "zz", "day": 2}), 200, "section 5: a refused token was never held"); ok(call("POST", "/deployments/d1/scans", "zz", {"day": 2, "packages": []}), 200, "new scanner token")


# -- sections 8 and 9 ----------------------------------------------------------------------------
@probe("8 scans: replace everything, package order, unknown release changes nothing")
def scans():
    reset()
    for p in ("b", "a-b", "a0", "a", "ab", "a--"): release(p, "1.0.0"); release(p, "1.1.0")
    a = ok(scan("d1", [(p, "1.0.0") for p in ("b", "ab", "a0", "a-b", "a", "a--")], 1), 200, "scan")["deployment"]
    eq([p["package"] for p in a["packages"]], ["a", "a--", "a-b", "a0", "ab", "b"], "sections 3, 8: packages in string order"); eq(getdep("d1"), a, "section 8: GET equals the answer"); eq(a["last_scan_day"], 1, "section 8")
    err(scan("d1", [("a", "1.1.0"), ("b", "1.2.0")], 2), 409, "unknown_release", "section 8: package exists, version does not")
    eq(getdep("d1"), a, "section 8: a refused scan changes nothing")
    eq(ok(scan("d1", [("b", "1.1.0")], 2), 200, "scan")["deployment"]["packages"], [{"package": "b", "version": "1.1.0"}], "section 8: the list replaces everything")
    eq(ok(scan("d1", [], 3), 200, "scan")["deployment"], dict(a, packages=[], last_scan_day=3), "section 8: an empty list runs nothing")
    eq(getdep("d2")["last_scan_day"], None, "section 8: other deployments untouched")


@probe("9 exposure life cycle: opening by scan and by publication, versions inside the range, close, reopen; fix_by bands")
def lifecycle():
    reset()
    for v in ("1.0.0", "1.9.0", "1.10.0", "2.0.0"): release("libz", v)
    scan("d1", [("libz", "1.9.0")], 1)
    adv("B", "libz", [("1.0.0", "1.10.0")], 90, day=4); adv("A", "libz", [("2.0.0", None), (None, "1.0.0")], 69, day=4)
    E = lambda **k: dict({"deployment_id": "d1", "advisory_id": "B", "package": "libz", "version": "1.9.0", "opened_day": 4, "fix_by": 11, "exploited": False, "overdue": False}, **k)
    eq(exps(), {"exposures": [E()], "has_more": False}, "section 9: opens on the publication day, 1.9.0 is inside [1.0.0, 1.10.0)")
    scan("d1", [("libz", "1.0.0")], 6); eq(exps()["exposures"], [E(version="1.0.0")], "section 9: introduced is inside; still the same exposure (rule 2 never stopped holding)")
    scan("d1", [("libz", "1.0.0")], 11); eq(exps()["exposures"], [E(version="1.0.0")], "section 9: not overdue on fix_by itself")
    ok(change("d1", 12, criticality=5), 200, "change"); eq(exps()["exposures"], [E(version="1.0.0", overdue=True)], "sections 8, 9: overdue after fix_by; a change does not move it")
    flag("B", 12); eq(exps()["exposures"], [E(version="1.0.0", overdue=True, exploited=True)], "section 9: exploited")
    eq(summary(), {"day": 12, "open_exposures": 1, "overdue": 1, "exploited_open": 1, "risk": 5 * 90 * 50}, "section 11: weight")
    scan("d1", [("libz", "1.10.0")], 13); eq(exps()["exposures"], [], "section 9: fixed is outside")
    scan("d1", [("libz", "1.9.0")], 20); eq(exps()["exposures"], [E(opened_day=20, fix_by=27, exploited=True)], "section 9: holds again, a new exposure")
    scan("d1", [("libz", "2.0.0")], 20); eq(pairs(exps()), ["d1/A"], "section 9: any range counts"); eq(exps()["exposures"][0]["fix_by"], 110, "section 9: 69 is +90")
    scan("d1", [], 20); eq(exps()["exposures"], [], "section 9: package gone")
    reset(); release("p", "1.0.0"); scan("d1", [("p", "1.0.0")])
    bands = {100: 7, 90: 7, 89: 30, 70: 30, 69: 90, 40: 90, 39: 180, 0: 180}
    for s in bands: adv(f"S{s}", "p", [(None, None)], s, day=3)
    eq({e["advisory_id"]: e["fix_by"] - 3 for e in exps()["exposures"]}, {f"S{s}": v for s, v in bands.items()}, "section 9: fix_by bands")
    eq(summary()["risk"], 3 * sum(bands), "section 11: risk sum")


@probe("8, 11 changes: partial, weights use the new criticality at once, the plan uses the new windows")
def changes():
    base_state()
    d = ok(change("d1", 3, criticality=5), 200, "change")["deployment"]; eq([d["criticality"], d["windows"]], [5, [0, 3]], "section 8: only criticality"); eq(getdep("d1"), d, "section 8")
    eq(summary()["risk"], 5 * 75, "sections 8, 11: the new criticality")
    d = ok(change("d1", 4, windows=[6, 4]), 200, "change")["deployment"]; eq([d["criticality"], sorted(d["windows"]), d["last_scan_day"]], [5, [4, 6], 0], "section 8: only windows")
    eq(ok(plan(4, 5), 201, "plan")["plan"]["upgrades"], [{"deployment_id": "d1", "package": "libz", "version": "1.2.0"}], "sections 8, 10: plans use the new windows")
    eq(ok(plan(10, 5), 201, "plan")["plan"]["upgrades"], [], "section 10: day 10 mod 7 = 3 is no longer a window")
    eq(getdep("d1")["packages"], [{"package": "libz", "version": "1.0.0"}], "section 1: a plan changes nothing a deployment runs")


@probe("9 GET /exposures: limit, after, has_more, order")
def paging():
    ids = ["d1", "d10", "d2", "D1", "a_b", "a-b", "a.b", "a:b", "aB", "ab"]
    reset(world(deployments=[{"deployment_id": i, "team_id": "t1", "criticality": 1, "windows": [0]} for i in ids]))
    release("p", "1.0.0"); advs = [f"{x}{i}" for x in "Aa" for i in range(9, 16)]
    for a in advs: adv(a, "p", [(None, None)])
    for i in ids: scan(i, [("p", "1.0.0")])
    want = [f"{d}/{a}" for d in sorted(ids) for a in sorted(advs)]
    r = exps(); eq([pairs(r), r["has_more"]], [want[:100], True], "section 9: default limit 100, order")
    r = exps(limit=500); eq([pairs(r), r["has_more"]], [want, False], "section 9: limit 500")
    r = exps(limit=len(want)); eq(r["has_more"], False, "section 9: has_more is false when exactly all fit")
    for step in (1, 7, 139):
        got, after = [], None
        while True:
            r = exps(limit=step, **({"after": after} if after else {})); got += pairs(r)
            if not r["has_more"] or not r["exposures"]: break
            after = got[-1]
        eq(got, want, f"section 9: pages of {step}")
    for c in ("d1/zzz", "a/a", "d1/A", "zzz/zzz", "0/0", "a:b/A10"):
        eq(pairs(exps(limit=500, after=c)), [x for x in want if tuple(x.split("/")) > tuple(c.split("/"))], f"section 9: after {c}, need not be an exposure")
    eq(pairs(exps(limit=500, after="d1/A15", deployment_id="d10")), [x for x in want if x.startswith("d10/")], "section 9: after with deployment_id")
    for l in ("0", "501", "-1", "abc", "1.5", "", "1e2", "0x10", "99999999999999999999"): V(call("GET", "/exposures", OPS, query={"limit": l}), f"section 9: limit {l!r}")
    for a in ("", "d1", "d1/", "/A1", "/", "d1/A1/x", "d 1/A1", "d1/" + "x" * 65): V(call("GET", "/exposures", OPS, query={"after": a}), f"section 9: after {a!r}")


# -- section 10 ----------------------------------------------------------------------------------
@probe("10 plans: shape, one per day, slots 0, rule 4 with slots to spare")
def plans():
    base_state(); scan("d2", [("libz", "1.0.0")])
    eq(ok(plan(0, 0), 201, "plan"), {"plan": {"day": 0, "slots": 0, "upgrades": []}}, "section 10: slots 0")
    err(plan(0, 5), 409, "already_planned", "section 10: one plan per day")
    eq(ok(plan(1, 9), 201, "plan"), {"plan": {"day": 1, "slots": 9, "upgrades": [{"deployment_id": "d2", "package": "libz", "version": "1.2.0"}]}}, "sections 1, 10: only d2 has day 1")
    eq(len(ok(plan(3, 1), 201, "plan")["plan"]["upgrades"]), 1, "section 10: slots 1"); eq(len(ok(plan(7, 1000), 201, "plan")["plan"]["upgrades"]), 2, "section 10: d1 and d2 on day 7")
    eq(len(exps()["exposures"]), 2, "section 10: a plan closes nothing by itself")


def rand_version(r): return f"{r.choice([0, 1, 1, 2])}.{r.choice([0, 1, 2, 9, 10, 11])}.{r.choice([0, 0, 1, 10])}"


def rand_ranges(r, n=3):
    out = []
    for _ in range(r.randint(1, n)):
        a, b = sorted((rand_version(r), rand_version(r)), key=oracle.ver)
        a = None if r.random() < .2 else a
        b = None if r.random() < .15 else b
        if a and b and oracle.ver(a) == oracle.ver(b): b = None
        out.append((a, b))
    return out


@probe("1 rules 3 and 4 on random fleets, upgrades carried out between plans")
def plan_fleets():
    for n in range(ARGS.rounds * 3):
        r = random.Random(f"{ARGS.seed}-fleet-{n}"); m = oracle.Model()
        w = world(deployments=[{"deployment_id": f"d{i}", "team_id": r.choice(["t1", "t2"]), "criticality": r.randint(1, 5), "windows": r.sample(range(7), r.randint(1, 4))} for i in range(r.randint(3, 25))])
        step = stepper(m, f"seed {ARGS.seed} fleet {n}"); step.reset(w)
        pk = [f"p{i}" for i in range(r.randint(1, 8))]
        for p in pk:
            for v in {rand_version(r) for _ in range(r.randint(1, 8))}: step("POST", "/releases", FEED, {"package": p, "version": v, "day": 0})
        for i in range(r.randint(1, 25)):
            step("POST", "/advisories", FEED, {"advisory_id": f"A{i}", "package": r.choice(pk), "ranges": [{"introduced": a, "fixed": b} for a, b in rand_ranges(r)], "severity": r.randint(0, 100), "likelihood": r.randint(0, 1000), "day": 0})
        for d in m.deps:
            step("POST", f"/deployments/{d}/scans", SCAN, {"day": 0, "packages": [{"package": p, "version": r.choice(m.releases[p])} for p in r.sample(pk, r.randint(0, len(pk)))]})
        for day in range(r.randint(0, 3), 30, r.randint(1, 3)):
            ups = step("POST", "/plans", OPS, {"day": day, "slots": r.choice([0, 1, 2, 3, 5, 8, 1000])})[1]["plan"]["upgrades"]
            carry = {}
            for u in ups: carry.setdefault(u["deployment_id"], {})[u["package"]] = u["version"]
            for d, c in carry.items():
                runs = dict(m.deps[d]["runs"], **c)
                step("POST", f"/deployments/{d}/scans", SCAN, {"day": day, "packages": [{"package": p, "version": v} for p, v in runs.items()]})
            step("GET", "/summary", OPS)
            if r.random() < .3: step("POST", "/advisories", FEED, {"advisory_id": f"L{day}", "package": r.choice(pk), "ranges": [{"introduced": a, "fixed": b} for a, b in rand_ranges(r)], "severity": r.randint(0, 100), "likelihood": 5, "day": day})


# -- section 12 ----------------------------------------------------------------------------------
def retry_set():
    """Answers of every kind, stored under keys; returned as (args, kwargs, first answer)."""
    base_state(); out = []
    def go(*a, **k): out.append((a, k, call(*a, **k)))
    go("POST", "/releases", FEED, {"package": "n", "version": "1.0.0", "day": 5}, key="a1"); go("POST", "/advisories", FEED, dict(BODIES["/advisories"][1]), key="a2")
    go("POST", "/advisories/A1/exploited", FEED, {"day": 5}, key="a3"); go("POST", "/deployments/d1/scans", SCAN, {"day": 5, "packages": [{"package": "libz", "version": "1.0.0"}]}, key="a1")
    go("POST", "/deployments/d1/changes", OPS, {"day": 5, "criticality": 4}, key="a1"); go("POST", "/plans", OPS, {"day": 7, "slots": 3}, key="a 2!"); go("POST", "/tokens", OPS, {"team_id": "t2", "token": "t2-new", "day": 8}, key="a3")
    go("POST", "/releases", FEED, {"package": "n", "version": "1.0.0", "day": 8}, key="r1"); go("POST", "/deployments/d1/scans", SCAN, {"day": 8, "packages": [{"package": "late", "version": "1.0.0"}]}, key="r2")
    go("POST", "/plans", OPS, {"day": 7, "slots": 3}, key="r3"); go("POST", "/plans", OPS, {"day": 8, "slots": 0}, key="r4"); go("POST", "/plans", OPS, {"day": 8, "slots": 1}, key="r5"); go("POST", "/advisories/A1/exploited", FEED, {"day": 9}, key="r6")
    eq([x[2][0] for x in out], [201, 201, 200, 200, 200, 201, 200, 409, 409, 409, 201, 409, 409], "setup statuses"); eq(strip(out[9][2])[1]["error"]["code"], "stale_time", "setup")
    ok(release("late", "1.0.0", 20), 201, "setup"); ok(change("d1", 20, criticality=1), 200, "setup")
    return out


def retry_check(out, when):
    before = snapshot()
    for a, k, first in out: eq(call(*a, **k), first, f"section 12: {a[1]} key {k['key']!r} repeated {when} returns the first response, status and body")
    eq(snapshot(), before, f"section 12: repeats {when} change nothing")
    for a, k, _ in out: err(call(a[0], a[1], a[2], dict(a[3], day=30), key=k["key"]), 409, "idempotency_key_reuse", f"section 12: {a[1]} key {k['key']!r}, different body {when}")
    err(call("POST", "/advisories/N1/exploited", FEED, {"day": 5}, key="a3"), 409, "idempotency_key_reuse", f"section 12: same body on a different path {when}")
    for a, k, first in out: eq(call(*a, **k), first, f"section 12: {a[1]} key {k['key']!r} after a reuse refusal {when}")


@probe("12 repeats return the first response, refusals included; reuse is 409; a repeat is seen before stale_time")
def retries():
    out = retry_set(); retry_check(out, "at once")
    a = out[5]; text = json.dumps(dict(reversed(list(a[0][3].items()))), indent=2).encode()
    eq(call("POST", "/plans", OPS, raw=text, key="a 2!"), a[2], "section 12: the same JSON body in another layout (NOTES decision)")


# -- section 13 ----------------------------------------------------------------------------------
def export(): return ok(call("GET", "/_test/export"), 200, "section 13 export")
def imp(doc=None, raw=None): return call("POST", "/_test/import", body=doc, raw=raw, key=None)


def mutations(doc, r, n):
    """Copies of doc with one changed, dropped or added value at a random place."""
    spots = []
    def walk(x, path):
        spots.append(path)
        if type(x) is dict:
            for k in x: walk(x[k], path + [k])
        elif type(x) is list:
            for i in range(len(x)): walk(x[i], path + [i])
    walk(doc, [])
    for path in r.sample(spots, min(n, len(spots))):
        c = copy.deepcopy(doc); x = c
        if not path:
            if type(c) is dict: c["zz"] = 1; yield "added top-level field", c
            continue
        for p in path[:-1]: x = x[p]
        v = x[path[-1]]; kind = r.choice(["drop", "change", "change", "change"])
        if kind == "drop": del x[path[-1]]
        elif type(v) is bool: x[path[-1]] = not v
        elif type(v) in (int, float): x[path[-1]] = v + 1
        elif type(v) is str and v:
            i = r.randrange(len(v)); x[path[-1]] = v[:i] + ("a" if v[i] != "a" else "b") + v[i + 1:]
        elif type(v) is list: v.append(v[0] if v else 1)
        elif type(v) is dict: v["zz"] = 1
        else: x[path[-1]] = 1
        yield f"{kind} at {json.dumps(path)[:120]}", c


@probe("13 export and import restore everything; a document the service did not produce is 422 and changes nothing")
def transfer():
    out = retry_set(); before = snapshot(); doc = export()
    reset(); ok(release("elsewhere", "1.0.0", 99), 201, "setup")
    s = imp(doc); eq(s, (204, None), "section 13: import answers 204 with no body"); eq(snapshot(), before, "section 13: restored reads"); retry_check(out, "after an import")
    err(release("libz", "1.0.0", 19), 409, "stale_time", "section 13: highest accepted day restored")
    err(call("GET", "/deployments/d2", T2), 401, "unauthenticated", "section 13: the old team token stays unknown"); eq(getdep("d2", "t2-new")["deployment_id"], "d2", "section 13: new token restored")
    err(call("POST", "/tokens", OPS, {"role": "feed", "token": T2, "day": 20}), 409, "token_taken", "section 13: once held tokens restored")
    ok(release("elsewhere", "1.0.0", 20), 201, "section 13: import replaces all state")
    doc = export(); before = snapshot()
    eq(imp(raw=json.dumps(doc, indent=1, ensure_ascii=False).encode()), (204, None), "section 13: the same JSON document in another layout")
    for b in ({}, [], None, 5, "x", world(), {"version": 1}, {"error": {}}, [doc], {"a": doc}): V(imp(raw=json.dumps(b).encode()), f"section 13: foreign document {json.dumps(b)[:60]}")
    text = json.dumps(doc).encode()
    for raw in (b"", b"{", text[:-1], text + b"x", text[:len(text) // 2]): V(imp(raw=raw), f"section 13: broken document of {len(raw)} bytes")
    for name, d in mutations(doc, random.Random(ARGS.seed), 60): V(imp(d), f"section 13: altered document, {name}")
    eq(snapshot(), before, "section 13: refused imports change nothing"); retry_check(out, "after refused imports")
    ok(imp(doc), 204, "import again"); eq(snapshot(), before, "section 13: import twice")
    reset(); d0 = export(); ok(imp(d0), 204, "section 13: an empty service exports too")


# -- concurrency ---------------------------------------------------------------------------------
def together(fs):
    gate = threading.Barrier(len(fs))
    def run(f):
        gate.wait(); return f()
    with ThreadPoolExecutor(len(fs)) as ex: return list(ex.map(run, fs))


@probe("1, 10, 12 concurrent: same key, same-day plans, same release, same token, 50 in flight")
def concurrent():
    base_state()
    for n in range(8):
        day = 10 + n
        a = together([lambda: plan(day, 2, key=f"same{n}")] * 25); eq(len({j(x) for x in a}), 1, "section 12: same key at once gives one answer"); eq(a[0][0], 201, "section 10")
        a = together([lambda i=i: plan(60, 2, key=f"p{n}-{i}") if n == 7 else release("c", f"{n}.0.0", day, key=f"c{n}-{i}") for i in range(50)])
        eq(sorted(x[0] for x in a), [201] + [409] * 49, "sections 6, 10: exactly one of 50 wins"); eq({strip(x)[1]["error"]["code"] for x in a if x[0] == 409} <= {"already_planned", "already_released"}, True, "refusal code")
    a = together([lambda i=i: call("POST", "/tokens", OPS, {"team_id": "t1" if i % 2 else "t2", "token": "race", "day": 60}) for i in range(20)]); eq(sorted(x[0] for x in a), [200] + [409] * 19, "section 5: one caller gets the token")
    a = together([lambda i=i: scan("d1", [("libz", "1.0.0")] if i % 2 else [("libz", "1.2.0")], 60) if i < 40 else call("GET", "/exposures", OPS, query={"deployment_id": "d1"}) for i in range(50)])
    for x in a: ok(x, 200, "section 2: 50 in flight")
    d, e = getdep("d1"), exps(deployment_id="d1")["exposures"]; eq(len(e), 1 if d["packages"][0]["version"] == "1.0.0" else 0, "section 1 rule 2 after concurrent scans")


# -- differential fuzz ---------------------------------------------------------------------------
def stepper(m, tag):
    log = []
    def step(method, path, token, body=None, key="auto", query=None):
        if method == "POST" and key == "auto": key = f"s{len(log)}"
        rec = {"method": method, "path": path, "token": token, "body": body, "key": key, "query": query}; log.append(rec)
        got = strip(call(method, path, token, body, key=key if method == "POST" else None, query=query))
        try:
            want = m.handle(method, path, {k: str(v) for k, v in (query or {}).items()}, token, key, copy.deepcopy(body), copy.deepcopy(got))
        except oracle.PlanFault as e:
            raise Fail(f"{tag}, step {len(log)}: POST /plans {json.dumps(body)}: {e}{dump(log)}")
        if j(got) != j(want): raise Fail(f"{tag}, step {len(log)}: {json.dumps(rec)[:400]}\n      expected {j(want)[:700]}\n      observed {j(got)[:700]}{dump(log)}")
        return got
    def rst(w): reset(w); m.reset(w); log.append({"reset": w})
    step.reset, step.log = rst, log
    return step


def dump(log):
    os.makedirs(".scratch", exist_ok=True); p = f".scratch/fail-{os.getpid()}.jsonl"
    with open(p, "w") as f: f.writelines(json.dumps(x) + "\n" for x in log)
    return f"\n      requests so far: {p}"


def fuzz_round(seed, steps, restart=None):
    r = random.Random(seed); m = oracle.Model(); step = stepper(m, f"fuzz {seed}")
    ids = r.sample(["d1", "d2", "d10", "D1", "d-1", "d_1", "d.1", "d:1"], 5)
    step.reset(world(deployments=[{"deployment_id": i, "team_id": r.choice(["t1", "t2"]), "criticality": r.randint(1, 5), "windows": r.sample(range(7), r.randint(1, 7))} for i in ids]))
    pk, held, n, history = ["a", "a-b", "a0", "b"], [FEED, SCAN, OPS, T1, T2], 0, []
    def tok(*who): return next((t for t, c in m.tokens.items() if c == who), None)
    for i in range(steps):
        day = m.day + r.choice([0, 0, 0, 0, 0, 1, 1, 2, 5, -1]) if r.random() < .95 else m.day + r.randint(0, 60)
        day = max(day, 0); x = r.random(); key = f"k{i}"
        feed, sc = tok("feed"), tok("scanner"); t = r.choice([OPS, OPS, tok("team", "t1"), tok("team", "t2")])
        p = r.choice(pk); d = r.choice(ids + ["nope"] if r.random() < .1 else ids)
        if x < .10: req = ("POST", "/releases", feed, {"package": p, "version": rand_version(r), "day": day}, key)
        elif x < .18: req = ("POST", "/advisories", feed, {"advisory_id": f"A{r.randint(0, 25)}", "package": p, "ranges": [{"introduced": a, "fixed": b} for a, b in rand_ranges(r)], "severity": r.choice([0, 39, 40, 69, 70, 89, 90, 100]), "likelihood": 7, "day": day}, key)
        elif x < .22: req = ("POST", f"/advisories/A{r.randint(0, 25)}/exploited", feed, {"day": day}, key)
        elif x < .42:
            have = [q for q in pk if m.releases.get(q) and r.random() < .7]
            req = ("POST", f"/deployments/{d}/scans", sc, {"day": max(day, m.day) if LATE else day, "packages": [{"package": q, "version": r.choice(m.releases[q]) if r.random() < .98 else rand_version(r)} for q in r.sample(have, len(have))]}, key)
        elif x < .47:
            b = {"day": day, "criticality": r.randint(1, 5), "windows": r.sample(range(7), r.randint(1, 7))}
            if r.random() < .5: b.pop(r.choice(["criticality", "windows"]))
            req = ("POST", f"/deployments/{d}/changes", OPS, b, key)
        elif x < .50:
            new = r.choice(held) if r.random() < .3 else f"tok{i}"; held.append(new)
            req = ("POST", "/tokens", OPS, dict({"token": new, "day": day}, **r.choice([{"role": "feed"}, {"role": "scanner"}, {"team_id": "t1"}, {"team_id": "t2"}, {"team_id": "t3"}])), key)
        elif x < .62: req = ("POST", "/plans", OPS, {"day": day, "slots": r.choice([0, 1, 2, 3, 5, 100])}, key)
        elif x < .70 and history:
            path, who, body, k = r.choice(history); cur = next((a for a, c in m.tokens.items() if c == who), None)
            if r.random() < .2: body = dict(body, day=body["day"] + 1)
            req = ("POST", path, cur, body, k)
        elif x < .78: req = ("GET", "/summary", r.choice([OPS] * 9 + [T1]), None, None)
        elif x < .84: req = ("GET", f"/deployments/{d}", t, None, None)
        elif x < .86: req = ("GET", f"/advisories/A{r.randint(0, 25)}", OPS, None, None)
        elif x < .87:
            doc = export(); reset() if r.random() < .5 else None; eq(imp(doc), (204, None), f"section 13: import, fuzz {seed} step {i}"); continue
        elif x < .872 and restart: restart(); continue
        else:
            q = {}
            if r.random() < .4: q["deployment_id"] = d
            if r.random() < .5: q["limit"] = r.choice([1, 2, 5, 500])
            if r.random() < .4: q["after"] = f"{r.choice(ids)}/A{r.randint(0, 25)}"
            step("GET", "/exposures", t, query=q); continue
        ans = step(req[0], req[1], req[2], req[3], req[4])
        # a path id refused before the key check may or may not use the key up: never reuse such a key
        if req[0] == "POST" and ans[0] not in (401, 403, 422) and not (ans[0] == 404 and req[1] != "/tokens") and req[4] == key:
            history.append((req[1], m.tokens[req[2]], req[3], key))
    step("GET", "/summary", OPS); step("GET", "/exposures", OPS, query={"limit": 500})
    for d in ids: step("GET", f"/deployments/{d}", OPS)
    return m, history


@probe("all: random request sequences against the reference model, export and import in between")
def fuzz():
    for n in range(ARGS.rounds): fuzz_round(f"{ARGS.seed}-{n}", ARGS.steps)


# -- restarts (need --container) -----------------------------------------------------------------
def docker(*a): subprocess.run(["docker", *a], check=True, capture_output=True)


def wait_up(limit=60):
    t = time.monotonic()
    while time.monotonic() - t < limit:
        try:
            if call("GET", "/health", timeout=2)[0] == 200: return time.monotonic() - t
        except (OSError, http.client.HTTPException): pass
        time.sleep(.1)
    raise Fail("section 2: no healthy response within 60 s of a restart")


def hard_restart(): docker("kill", "-s", "KILL", ARGS.container); docker("start", ARGS.container); return wait_up()


@probe("2, 12 state and stored answers survive a hard kill, a graceful stop, and an import then a kill", container=True)
def restart():
    out = retry_set(); before = snapshot(); doc = export()
    hard_restart(); eq(snapshot(), before, "section 2: reads after a hard kill"); retry_check(out, "after a hard kill")
    docker("restart", "-t", "5", ARGS.container); wait_up(); eq(snapshot(), before, "section 2: reads after a restart"); retry_check(out, "after a restart")
    reset(); hard_restart(); eq(summary()["day"], 0, "section 2: a reset survives a kill")
    ok(imp(doc), 204, "import"); hard_restart(); eq(snapshot(), before, "section 2: an import survives a kill"); retry_check(out, "after an import and a kill")
    ok(release("post", "1.0.0", 21), 201, "write after a restart"); hard_restart(); err(release("post", "1.0.0", 21), 409, "already_released", "section 2: a write after a restart survives the next kill")


@probe("2 every answer sent stays true after a hard kill under 50 concurrent writers", container=True)
def kill_under_writes():
    base_state(); n = itertools.count()
    for rnd in range(ARGS.kills):
        acked, stop = [], threading.Event()
        def writer(w):
            while not stop.is_set():
                i = next(n); r = random.Random(i)
                c = r.choice(["release", "adv", "scan", "change", "plan"])
                a = {"release": ("/releases", FEED, {"package": f"w{i % 40}", "version": f"1.{i}.0", "day": 1 + rnd}),
                     "adv": ("/advisories", FEED, {"advisory_id": f"W{i}", "package": "libz", "ranges": [{"introduced": None, "fixed": "1.2.0"}], "severity": i % 101, "likelihood": 1, "day": 1 + rnd}),
                     "scan": (f"/deployments/d{1 + i % 2}/scans", SCAN, {"day": 1 + rnd, "packages": [{"package": "libz", "version": ["1.0.0", "1.2.0"][i // 2 % 2]}]}),
                     "change": ("/deployments/d10/changes", OPS, {"day": 1 + rnd, "criticality": 1 + i % 5}),
                     "plan": ("/plans", OPS, {"day": 1 + rnd, "slots": i % 5})}[c]
                if c == "adv" and i > 600: continue
                try: acked.append((a, f"w{i}", call("POST", a[0], a[1], a[2], key=f"w{i}", timeout=5)))
                except (OSError, http.client.HTTPException): return
        ts = [threading.Thread(target=writer, args=(w,)) for w in range(50)]
        [t.start() for t in ts]; time.sleep(.3 + random.Random(rnd).random()); docker("kill", "-s", "KILL", ARGS.container); stop.set(); [t.join() for t in ts]
        docker("start", ARGS.container); wait_up()
        if len(acked) < 50: raise Fail(f"only {len(acked)} answers before the kill, the probe proves nothing")
        s = summary()
        for a, k, first in acked: eq(call("POST", a[0], a[1], a[2], key=k), first, f"section 2: answer to {a[0]} key {k} after a hard kill under load")
        for a, k, first in acked:
            if a[0] == "/releases" and first[0] == 201: err(release(a[2]["package"], a[2]["version"], 1 + rnd), 409, "already_released", "section 2: an accepted release is still there")
            if a[0] == "/advisories" and first[0] == 201: eq(call("GET", f"/advisories/{a[2]['advisory_id']}", OPS), (200, first[1]), "section 2: an accepted advisory is still there")
        eq(summary(), s, "section 12: repeats after the kill change nothing"); print(f"      kill {rnd}: {len(acked)} answers held")


@probe("2 a hard kill during a reset or an import leaves the old or the new state, never a mix", container=True)
def kill_during_import():
    retry_set(); new, doc = snapshot(), export()
    base_state(); old = snapshot(); seen = [0, 0]
    for n in range(ARGS.kills * 2):
        base_state(); got = []
        def go():
            try: got.append(imp(doc)[0])
            except (OSError, http.client.HTTPException): got.append(None)
        t = threading.Thread(target=go); t.start(); time.sleep(random.Random(n).random() * .02); docker("kill", "-s", "KILL", ARGS.container); t.join(); docker("start", ARGS.container); wait_up()
        now = snapshot()
        seen[j(now) == j(new)] += 1
        if got[0] == 204: eq(now, new, "section 2: the import was answered 204")
        elif j(now) not in (j(old), j(new)): raise Fail(f"section 2: a mix of two states after a kill during an import: {j(now)[:600]}")
    print(f"      old state kept {seen[0]} times, new state {seen[1]} times")


WATCH = """
import os, signal, sys, time
pid, root, nap = int(sys.argv[1]), f"/proc/{sys.argv[1]}/root" + sys.argv[2], float(sys.argv[3])
def look(): return {(e.name, e.stat().st_ino) for e in os.scandir(root)}
old = look(); print("ready", flush=True); end = time.time() + 30
while time.time() < end:
    try: new = look() - old
    except FileNotFoundError: continue
    if new:
        time.sleep(nap); os.kill(pid, signal.SIGKILL); print("killed", sorted(new), flush=True); break
"""


@probe("2 a hard kill at the moment an import writes its files leaves the old or the new state", container=True)
def kill_while_writing():
    """A watcher in the host's process space kills the service as soon as a new file shows in its data folder."""
    inspect = lambda f: subprocess.run(["docker", "inspect", "-f", f, ARGS.container], check=True, capture_output=True, text=True).stdout.strip()
    env = dict(x.split("=", 1) for x in json.loads(inspect("{{json .Config.Env}}")))
    base_state()
    names = [f"{i:03d}" + "x" * 61 for i in range(100)]
    for p in names: ok(release(p, "1.0.0"), 201, "setup")
    for i in range(3000): ok(scan("d10", [(p, "1.0.0") for p in names]), 200, "setup")   # about 30 MB, so that writing it takes a while
    ok(change("d1", 4, criticality=5), 200, "setup")
    new, doc = snapshot(), export(); base_state(); old = snapshot(); seen = [0, 0]
    if j(old) == j(new): raise Fail("the two states look the same, the probe proves nothing")
    for n in range(ARGS.kills * 2):
        base_state(); got = []
        w = subprocess.Popen(["docker", "run", "--rm", "--pid=host", "--cap-add", "SYS_PTRACE", "--security-opt", "apparmor=unconfined", "python:3.12-slim", "python", "-c", WATCH,
                              inspect("{{.State.Pid}}"), env.get("DATA_DIR", "/data"), str([0, .005, .03, .1, .3][n % 5])], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        if w.stdout.readline().strip() != "ready": raise Fail(f"the watcher did not start: {w.stderr.read()[-300:]}")
        try: got.append(imp(doc)[0])
        except (OSError, http.client.HTTPException): got.append(None)
        out, why = w.communicate(timeout=40)
        if "killed" not in out: raise Fail(f"the watcher stopped nothing (import answered {got[0]}), so the probe proves nothing: {out[-200:]} {why[-400:]}")
        for _ in range(100):
            if inspect("{{.State.Running}}") == "false": break
            time.sleep(.05)
        docker("start", ARGS.container); wait_up(); now = snapshot(); seen[j(now) == j(new)] += 1
        if got[0] == 204: eq(now, new, "section 2: the import was answered 204")
        elif j(now) not in (j(old), j(new)): raise Fail(f"section 2: a mix of two states after a kill while an import wrote its files: {j(now)[:600]}")
    print(f"      old state kept {seen[0]} times, new state {seen[1]} times")


@probe("all: the fuzz with hard kills in between", container=True)
def fuzz_restart():
    for n in range(2): fuzz_round(f"{ARGS.seed}-kill-{n}", ARGS.steps, hard_restart)


def main():
    global ARGS
    p = argparse.ArgumentParser(); p.add_argument("base", nargs="?"); p.add_argument("--container"); p.add_argument("--only"); p.add_argument("--list", action="store_true")
    p.add_argument("--seed", default="1"); p.add_argument("--rounds", type=int, default=6); p.add_argument("--steps", type=int, default=500); p.add_argument("--kills", type=int, default=5)
    ARGS = p.parse_args()
    if ARGS.list:
        for name, req, c, _ in PROBES: print(f"{name:20} {'[container] ' if c else ''}{req}")
        return 0
    ARGS.base = ARGS.base.rstrip("/"); only = ARGS.only.split(",") if ARGS.only else None
    passed, failed, skipped = [], [], []
    for name, req, c, f in PROBES:
        if only and name not in only: continue
        if c and not ARGS.container: skipped.append(name); continue
        t = time.monotonic()
        try: f(); passed.append(name); print(f"PASS  {name} ({time.monotonic() - t:.1f}s)", flush=True)
        except Fail as e: failed.append(name); print(f"FAIL  {name}: requirement {req}\n      {e}", flush=True)
        except Exception as e: failed.append(name); print(f"FAIL  {name}: {type(e).__name__}: {e}\n{traceback.format_exc(limit=-3)}", flush=True)
    print(f"PROBES passed {len(passed)} failed {len(failed)} {failed or ''} skipped {len(skipped)} {skipped or ''}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
