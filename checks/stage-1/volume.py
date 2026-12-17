#!/usr/bin/env python3
"""Full-volume request files and load for Exposure stage 1 (section 2 maxima). Standard library only.

  volume.py gen DIR [--days 180] [--scans 60]   writes.jsonl, reads.jsonl, load.jsonl for gate.sh --data DIR
  volume.py load BASE [--seconds 20] [--p99-max 0.2]
       after writes.jsonl was replayed: 50 requests in flight on kept connections, reads and new
       writes mixed, then export, import and reset timed alone. Exit 1 on an unexpected status, an
       answer later than its limit, or a p99 at or over --p99-max.

Every expected status is known when the file is written, so the replay checks them all.
"""
import argparse, http.client, itertools, json, os, random, sys, threading, time
from collections import defaultdict
from urllib.parse import urlsplit

TEAMS, DEPS, PACKAGES, RELEASES, ADVISORIES, RUNS = 20, 300, 100, 30, 600, 30
FEED, SCAN, OPS = "feed-token", "scanner-token", "ops-token"


def version(i):
    return f"{1 + i // 12}.{i % 12}.0"


def req(method, path, token, body=None, key=None, expect=200):
    r = {"method": method, "path": path, "headers": {}, "expect": expect}
    if token: r["headers"]["Authorization"] = "Bearer " + token
    if key: r["headers"]["Idempotency-Key"] = key
    if body is not None: r["body"] = body
    return r


def scan_body(r, day, pkgs, out):
    """Mostly old versions, so that many exposures stay open. out[p] = releases of p so far."""
    return {"day": day, "packages": [{"package": f"pkg-{p}", "version": version(min(int(r.random() ** 3 * out[p]), out[p] - 1))} for p in pkgs]}


def gen(a):
    r = random.Random(1)
    os.makedirs(a.dir, exist_ok=True)
    w = [req("POST", "/_test/reset", None, {
        "teams": [{"team_id": f"team-{i}", "token": f"team-token-{i}"} for i in range(TEAMS)],
        "deployments": [{"deployment_id": f"dep-{i}", "team_id": f"team-{i % TEAMS}", "criticality": r.randint(1, 5),
                         "windows": r.sample(range(7), r.randint(1, 4))} for i in range(DEPS)],
        "feed_token": FEED, "scanner_token": SCAN, "ops_token": OPS}, expect=204)]
    n = itertools.count()
    def post(path, token, body, expect): w.append(req("POST", path, token, body, f"w{next(n)}", expect))
    out, runs = [0] * PACKAGES, [r.sample(range(PACKAGES), RUNS) for _ in range(DEPS)]
    rel = [0] * PACKAGES * 12 + sorted(r.randrange(1, a.days) for _ in range(PACKAGES * (RELEASES - 12)))
    pub = [0] * (ADVISORIES // 2) + sorted(r.randrange(1, a.days) for _ in range(ADVISORIES - ADVISORIES // 2))
    ri = ai = 0
    order = [i % PACKAGES for i in range(PACKAGES * RELEASES)]
    for day in range(a.days):
        while ri < len(rel) and rel[ri] <= day:
            p = order[ri]; post("/releases", FEED, {"package": f"pkg-{p}", "version": version(out[p]), "day": day}, 201); out[p] += 1; ri += 1
        while ai < len(pub) and pub[ai] <= day:
            ranges = []
            for _ in range(r.choice([1, 1, 2, 10])):
                lo = r.randrange(0, 20); hi = lo + r.randint(1, 14)
                ranges.append({"introduced": None if r.random() < .3 else version(lo), "fixed": None if r.random() < .05 else version(hi)})
            post("/advisories", FEED, {"advisory_id": f"adv-{ai}", "package": f"pkg-{ai % PACKAGES}", "ranges": ranges,
                                       "severity": r.randint(0, 100), "likelihood": r.randint(0, 1000), "day": day}, 201)
            ai += 1
            if ai % 5 == 0: post(f"/advisories/adv-{ai - 1}/exploited", FEED, {"day": day}, 200)
        if day % 3 == 0: post(f"/deployments/dep-{r.randrange(DEPS)}/changes", OPS, {"day": day, "criticality": r.randint(1, 5), "windows": r.sample(range(7), 3)}, 200)
        for d in (range(DEPS) if day == 0 else r.sample(range(DEPS), a.scans)):
            post(f"/deployments/dep-{d}/scans", SCAN, scan_body(r, day, runs[d], out), 200)
        post("/plans", OPS, {"day": day, "slots": 1000 if day % 5 == 0 else r.choice([5, 20, 60, 200])}, 201)
        w.append(req("GET", "/summary", OPS)); w.append(req("GET", "/exposures?limit=500", OPS))
        w.append(req("GET", f"/exposures?limit=500&after=dep-{r.randrange(DEPS)}/adv-1", f"team-token-{r.randrange(TEAMS)}"))
    reads = [req("GET", "/summary", OPS)] + [req("GET", f"/deployments/dep-{i}", OPS) for i in range(DEPS)]
    reads += [req("GET", f"/advisories/adv-{i}", OPS) for i in range(ADVISORIES)]
    reads += [req("GET", f"/exposures?limit=500&after=dep-{i}/a", OPS) for i in range(0, DEPS, 3)]
    reads += [req("GET", "/exposures?limit=500", f"team-token-{i}") for i in range(TEAMS)]
    retries = [x for x in w if x["method"] == "POST" and x["path"] != "/_test/reset"]
    reads += r.sample(retries, 300)           # stored answers, so the gate compares them across the hard stop
    load = r.sample(reads, 350) + [req("GET", "/exposures?limit=500", OPS)] * 40 + [req("GET", "/summary", OPS)] * 40
    load += r.sample(retries, 60) + [req("GET", "/_test/export", None)]   # nothing here changes state: the gate compares reads after it
    r.shuffle(load)
    for name, rows in (("writes", w), ("reads", reads), ("load", load)):
        with open(os.path.join(a.dir, name + ".jsonl"), "w") as f:
            f.writelines(json.dumps(x) + "\n" for x in rows)
        print(name, len(rows))


def load(a):
    u = urlsplit(a.base)
    times, wrong, lock = defaultdict(list), [], threading.Lock()

    def ask(c, r, limit=1.0):
        data = json.dumps(r["body"]).encode() if "body" in r else None
        t = time.monotonic(); c.request(r["method"], r["path"], body=data, headers=dict(r["headers"], **({"Content-Type": "application/json"} if data else {})))
        x = c.getresponse(); b = x.read(); t = time.monotonic() - t
        parts = r["path"].split("?")[0].split("/")
        if "as_of=" in r["path"]: parts[-1] += " as_of"
        if "known=" in r["path"]: parts[-1] += " known"
        if parts[-1] == "scans" and r["body"]["day"] < 10 ** 6: parts[-1] += " late"
        if len(parts) > 2 and not parts[1].startswith("_"): parts[2] = "* as_of" if "as_of=" in r["path"] else "*"
        with lock:
            times[r["method"] + " " + "/".join(parts)].append(t)
            if x.status != r["expect"] or t > limit: wrong.append((r["method"], r["path"], x.status, round(t, 3), b[:200].decode(errors="replace")))
        return b

    conn = lambda: http.client.HTTPConnection(u.hostname, u.port, timeout=30)
    c = conn(); day = json.loads(ask(c, req("GET", "/summary", OPS)))["day"]
    deps = [json.loads(ask(c, req("GET", f"/deployments/dep-{i}", OPS)))["deployment"] for i in range(DEPS)]
    end, n, plan_day, plan_lock = time.monotonic() + a.seconds, itertools.count(), [day], threading.Lock()
    gate = threading.Barrier(50)   # all clients connect at the same moment, with a plan among their first requests

    def worker(w):
        r, c = random.Random(w), conn()
        gate.wait()
        while time.monotonic() < end:
            x, i = r.random(), next(n); past = f"as_of={r.randint(0, day)}" if a.past and r.random() < .5 else ""      # stage 3
            if a.known and r.random() < .6: d = r.randint(0, day); past = f"as_of={d}&known={r.randint(d, day)}"      # stage 4
            if w == 0:   # one writer moves the day, so its plans are never stale; the others write far enough ahead
                with plan_lock: plan_day[0] += 1; d = plan_day[0]
                ask(c, req("POST", "/plans", OPS, {"day": 10 ** 6, "slots": 1000}, f"pl{d}", 201 if d == day + 1 else 409))
            elif x < .35:
                d = r.choice(deps); ask(c, req("POST", f"/deployments/{d['deployment_id']}/scans", SCAN, {"day": 10 ** 6 - (r.randint(1, 14) if a.known and r.random() < .5 else 0), "packages": d["packages"]}, f"v{i}"))
            elif x < .40: ask(c, req("POST", f"/deployments/dep-{r.randrange(DEPS)}/changes", OPS, {"day": 10 ** 6, "criticality": r.randint(1, 5)}, f"v{i}"))
            elif x < .55: ask(c, req("GET", "/summary?" + past, OPS))
            elif x < .70: ask(c, req("GET", f"/exposures?limit=500&after=dep-{r.randrange(DEPS)}/a&{past}", OPS))
            elif x < .85: ask(c, req("GET", "/exposures?limit=500&" + past, f"team-token-{r.randrange(TEAMS)}"))
            else: ask(c, req("GET", f"/deployments/dep-{r.randrange(DEPS)}?{past.split('&')[0]}", OPS))

    ts = [threading.Thread(target=worker, args=(w,)) for w in range(50)]
    for t in ts: t.start()
    for t in ts: t.join()
    c = conn(); before = json.loads(ask(c, req("GET", "/summary", OPS)))
    for _ in range(5): b = ask(c, req("GET", "/_test/export", None))
    doc = json.loads(b)
    ask(c, req("POST", "/_test/import", None, doc, expect=204), limit=10)
    same = json.loads(ask(c, req("GET", "/summary", OPS)))
    if same != before: wrong.append(("import changed the summary", before, same))
    bad = bool(wrong)
    for k, xs in sorted(times.items()):
        xs.sort(); p99 = xs[min(len(xs) - 1, int(len(xs) * .99))]
        over = p99 >= a.p99_max and "_test" not in k; bad |= over
        print(json.dumps({"path": k, "n": len(xs), "p50": round(xs[len(xs) // 2], 4), "p99": round(p99, 4), "max": round(xs[-1], 4), "over": over}))
    print(json.dumps({"ok": not bad, "wrong_or_late": len(wrong), "first": wrong[:5], "export_bytes": len(b), "summary": same}))
    return 1 if bad else 0


def main():
    p = argparse.ArgumentParser(); s = p.add_subparsers(dest="cmd", required=True)
    g = s.add_parser("gen"); g.add_argument("dir"); g.add_argument("--days", type=int, default=180); g.add_argument("--scans", type=int, default=60)
    l = s.add_parser("load"); l.add_argument("base"); l.add_argument("--seconds", type=float, default=20); l.add_argument("--p99-max", type=float, default=.2); l.add_argument("--past", action="store_true"); l.add_argument("--known", action="store_true")
    a = p.parse_args()
    sys.exit(gen(a) if a.cmd == "gen" else load(a))


if __name__ == "__main__":
    main()
