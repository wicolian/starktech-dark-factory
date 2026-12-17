#!/usr/bin/env python3
"""Our own estimate of a stage's Exposure score (operator tooling, outside the judged run).

Builds the stage folder's image once, runs it twice under the judged limits (2 vCPU, 3 GiB):
once with the baseline switch (the starting policy) and once as shipped. Plays the same
fresh quarters against both and scores each with held.quarter_score, as the guide says.

Usage: exposure_estimate.py STAGE_DIR STAGE --kickoff KICKOFF --baseline-env K=V
         [--seeds 9001-9006] [--profiles all] [--out FILE]
"""
import argparse, json, os, subprocess, sys, threading, time, urllib.request


def sh(*a, **k):
    return subprocess.run(a, check=True, capture_output=True, text=True, **k).stdout.strip()


def wait(url, limit=90):
    end = time.time() + limit
    while time.time() < end:
        try:
            urllib.request.urlopen(url, timeout=2)
            return True
        except Exception as e:  # any HTTP answer means it is up
            if hasattr(e, "code"):
                return True
            time.sleep(0.5)
    return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("stage_dir"); ap.add_argument("stage", type=int)
    ap.add_argument("--kickoff", required=True)
    ap.add_argument("--baseline-env", required=True)
    ap.add_argument("--seeds", default="9001-9006")
    ap.add_argument("--profiles", default="all")
    ap.add_argument("--port", type=int, default=20950)
    ap.add_argument("--out")
    ap.add_argument("--cpus", default="2", help="CPU limit per container (1 = a slow grader)")
    ap.add_argument("--p99-max", type=float, help="exit 1 if our p99 answer time reaches this (seconds)")
    ap.add_argument("--jobs", type=int, default=0,
                    help="quarters played side by side, each lane in its own process with its own "
                         "containers. 0 (default): one lane per quarter up to half the cores. A lane "
                         "mostly waits on answers, so lanes scale until the cores run out")
    ap.add_argument("--image", help=argparse.SUPPRESS)      # lane: image already built
    ap.add_argument("--quarters", help=argparse.SUPPRESS)   # lane: seed:profile,... to play
    ap.add_argument("--cache", default=os.path.expanduser("~/.factory-gate/baseline-cache.json"),
                    help="starting-policy loss per stage/seed/profile; it never changes, so it is "
                         "played once per run (run.py new empties it). --cache none turns it off")
    a = ap.parse_args()
    test = os.path.join(a.kickoff, "challenges/exposure/test")
    sys.path.insert(0, test)
    import importlib, held
    sim = importlib.import_module(f"world_{a.stage}")

    class TimedHttp(sim.Http):
        """The simulator client, also keeping every answer time (late ones included)."""
        def __init__(self, *args, **kw):
            super().__init__(*args, **kw); self.durs = []
        def _timed(self, *args, **kw):
            t = time.monotonic()
            try:
                return super()._timed(*args, **kw)
            finally:
                self.durs.append(time.monotonic() - t)

    def pct(xs, q):
        xs = sorted(xs)
        return xs[min(len(xs) - 1, int(q * len(xs)))] if xs else None
    ours_durs = []
    lo, hi = map(int, a.seeds.split("-"))
    profiles = [None]
    if hasattr(sim, "PROFILES"):
        profiles = list(sim.PROFILES) if a.profiles == "all" else a.profiles.split(",")
    if a.quarters:
        todo = [(int(x.split(":")[0]), x.split(":")[1] or None) for x in a.quarters.split(",")]
    else:
        todo = [(seed, prof) for seed in range(lo, hi + 1) for prof in profiles]
    cache = load_cache(a.cache)
    need_start = a.baseline_env != "none" and any(ckey(a.stage, s, p) not in cache for s, p in todo)
    tag = a.image or f"expest-s{a.stage}-{int(time.time())}"
    if not a.image:
        sh("docker", "build", "-q", "-t", tag, a.stage_dir)
    if a.jobs <= 0:
        a.jobs = min(len(todo), max(3, (os.cpu_count() or 4) // 2))
    if a.jobs > 1 and not a.quarters and len(todo) > 1:
        return run_lanes(a, tag, todo, pct)
    # --baseline-env none: time our service only (no starting-policy container, no score)
    ports = {"start": a.port, "ours": a.port + 1} if need_start else {"ours": a.port + 1}
    names = []
    for role, port in ports.items():
        name = f"{tag}-{role}-{a.port}"
        env = ["-e", a.baseline_env] if role == "start" else []
        sh("docker", "run", "-d", "--rm", "--name", name, "--cpus", a.cpus, "--memory", "3g",
           "-e", "PORT=8080", "-p", f"127.0.0.1:{port}:8080", *env, tag)
        names.append(name)
    try:
        for p in ports.values():
            if not wait(f"http://127.0.0.1:{p}/"):
                raise SystemExit(f"service on {p} did not start")
        rows = []
        for seed, prof in todo:
            if True:
                q = sim.make_quarter(seed, profile=prof) if prof else sim.make_quarter(seed)
                res = {}
                k = ckey(a.stage, seed, prof)
                if "start" not in ports and k in cache:
                    res["start"] = cache[k]; res["start_cached"] = True
                def play(role, p):
                    # the starting policy and ours play the same quarter at the same time,
                    # each against its own container
                    svc = TimedHttp(f"http://127.0.0.1:{p}")
                    try:
                        w = sim.World(sim.make_quarter(seed, profile=prof) if prof
                                      else sim.make_quarter(seed), svc, a.stage)
                        w.play(); sim.audit(w)
                        res[role] = w.result.loss
                    except Exception as e:
                        res[role] = None
                        res[role + "_broke"] = f"{type(e).__name__}: {e}"[:200]
                    res[role + "_slowest"] = round(svc.slowest, 3)
                    if role == "ours":
                        ours_durs.extend(svc.durs)
                        res["ours_p99"] = pct(svc.durs, 0.99)
                    svc.close()
                threads = []
                for role, p in ports.items():
                    if role == "start" and k in cache:
                        res["start"] = cache[k]; res["start_cached"] = True; continue
                    threads.append(threading.Thread(target=play, args=(role, p)))
                for t in threads:
                    t.start()
                for t in threads:
                    t.join()
                if res.get("start") and not res.get("start_cached"):
                    save_cache(a.cache, a.stage, seed, prof, res["start"])
                s = 0.0
                if res.get("ours") is not None and res.get("start"):
                    s = held.quarter_score(res["ours"], res["start"])
                row = {"seed": seed, "profile": prof, **res, "score": s}
                rows.append(row)
                print(json.dumps(row), flush=True)
        if a.quarters:   # a lane: hand rows and raw answer times back to the parent
            open(a.out, "w").write(json.dumps({"rows": rows, "durs": ours_durs}))
            return
        report(a, rows, ours_durs, pct)
    finally:
        for n in names:
            subprocess.run(["docker", "kill", n], capture_output=True)


def ckey(stage, seed, prof):
    return f"{stage}/{seed}/{prof or ''}"


def load_cache(path):
    if path == "none" or not os.path.exists(path):
        return {}
    try:
        return json.load(open(path))
    except ValueError:
        return {}


def save_cache(path, stage, seed, prof, loss):
    """Add one entry; lanes write in turn, so re-read and replace atomically."""
    if path == "none":
        return
    import fcntl
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".lock", "w") as lk:
        fcntl.flock(lk, fcntl.LOCK_EX)
        d = load_cache(path); d[ckey(stage, seed, prof)] = loss
        tmp = f"{path}.{os.getpid()}"
        open(tmp, "w").write(json.dumps(d, indent=0)); os.replace(tmp, path)


def run_lanes(a, tag, todo, pct):
    """Split the quarters over a.jobs lanes, one child process each, then merge."""
    lanes = [todo[i::a.jobs] for i in range(a.jobs)]
    lanes = [l for l in lanes if l]
    procs, outs = [], []
    try:
        for i, lane in enumerate(lanes):
            out = f"/tmp/expest-{os.getpid()}-{i}.json"; outs.append(out)
            cmd = [sys.executable, "-u", os.path.abspath(__file__), a.stage_dir, str(a.stage),
                   "--kickoff", a.kickoff, "--baseline-env", a.baseline_env, "--cpus", a.cpus,
                   "--port", str(a.port + 2 * i), "--image", tag, "--jobs", "1", "--out", out,
                   "--cache", a.cache,
                   "--quarters", ",".join(f"{s}:{p or ''}" for s, p in lane)]
            procs.append(subprocess.Popen(cmd))
        bad = [p.wait() for p in procs]
        if any(bad):
            raise SystemExit(f"a lane failed: exit codes {bad}")
        rows, durs = [], []
        for out in outs:
            d = json.load(open(out)); rows += d["rows"]; durs += d["durs"]
        rows.sort(key=lambda r: (r["seed"], str(r["profile"])))
        report(a, rows, durs, pct)
    finally:
        for p in procs:
            if p.poll() is None:
                p.kill()
        for out in outs:
            if os.path.exists(out):
                os.remove(out)


def report(a, rows, ours_durs, pct):
    if True:
        mean = round(sum(r["score"] for r in rows) / len(rows), 1)
        out = {"stage": a.stage, "quarters": len(rows), "mean_score": mean,
               "broken": sum(1 for r in rows if r.get("ours") is None),
               "slowest": max(r["ours_slowest"] for r in rows), "cpus": a.cpus,
               "calls": len(ours_durs), "p50": pct(ours_durs, 0.5), "p99": pct(ours_durs, 0.99),
               "rows": rows}
        print(json.dumps({k: v for k, v in out.items() if k != "rows"}))
        if (out["p50"] or 0) >= 0.03:
            print("NOTE: the median answer takes 30 ms or more on a kept-alive connection. A server "
                  "that sends one answer in more than one write waits for the client's delayed "
                  "ACK (about 40 ms) on every call: send each answer in one write, or set "
                  "TCP_NODELAY on accepted sockets.")
        if a.out:
            open(a.out, "w").write(json.dumps(out, indent=1))
        if a.p99_max is not None and (out["p99"] is None or out["p99"] >= a.p99_max or out["broken"]):
            print(f"FAIL p99 {out['p99']} s >= {a.p99_max} s or {out['broken']} broken quarters")
            sys.exit(1)


if __name__ == "__main__":
    main()
