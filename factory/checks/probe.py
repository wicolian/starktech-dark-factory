#!/usr/bin/env python3
"""Black-box HTTP probe. Standard library only, so it runs on the host or in any python image.

Request files are JSON lines: {"method": "POST", "path": "/x", "headers": {...}, "body": {...},
"expect": 201}. "expect" is optional. Lines starting with # are skipped.

  probe.py wait   BASE --limit 60             first HTTP answer (any status) within the limit
  probe.py transport BASE --path PATH        compare fresh and persistent GET timing
  probe.py replay BASE FILE --out OUT.json    send requests in order, record status and body
  probe.py load   BASE FILE --concurrency 50 --limit 1.0   parallel, report the slowest answer
"""
import argparse, json, sys, time, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor


def read_requests(path):
    out = []
    with open(path) as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#"):
                out.append(json.loads(line))
    return out


def send(base, req, timeout=10.0):
    data = None
    headers = dict(req.get("headers") or {})
    if "body" in req:
        data = json.dumps(req["body"]).encode()
        headers.setdefault("Content-Type", "application/json")
    r = urllib.request.Request(base + req["path"], data=data, method=req.get("method", "GET"), headers=headers)
    t0 = time.monotonic()
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            status, body = resp.status, resp.read()
    except urllib.error.HTTPError as e:
        status, body = e.code, e.read()
    except Exception as e:  # timeout, reset, refused
        return {"status": None, "error": type(e).__name__, "seconds": time.monotonic() - t0}
    try:
        parsed = json.loads(body) if body else None
    except ValueError:
        parsed = body.decode(errors="replace")[:2000]
    return {"status": status, "body": parsed, "seconds": round(time.monotonic() - t0, 4)}


def cmd_wait(a):
    t0 = time.monotonic()
    while time.monotonic() - t0 < a.limit:
        res = send(a.base, {"path": a.path}, timeout=2)
        if res["status"] is not None:
            print(json.dumps({"ok": True, "seconds": round(time.monotonic() - t0, 2), "status": res["status"]}))
            return 0
        time.sleep(0.25)
    print(json.dumps({"ok": False, "seconds": a.limit}))
    return 1


def cmd_replay(a):
    results, bad = [], 0
    for req in read_requests(a.file):
        res = send(a.base, req)
        res["request"] = {k: req.get(k) for k in ("method", "path")}
        if "expect" in req and res["status"] != req["expect"]:
            bad += 1
            res["unexpected"] = True
        results.append(res)
    with open(a.out, "w") as f:
        json.dump(results, f, indent=1, sort_keys=True)
    slow = max((r["seconds"] for r in results), default=0)
    print(json.dumps({"ok": bad == 0, "requests": len(results), "unexpected": bad, "slowest": slow}))
    return 0 if bad == 0 else 1


def cmd_load(a):
    reqs = read_requests(a.file) * a.repeat
    with ThreadPoolExecutor(a.concurrency) as ex:
        results = list(ex.map(lambda r: send(a.base, r, timeout=a.limit * 5), reqs))
    slow = max(r["seconds"] for r in results)
    errors = sum(1 for r in results if r["status"] is None or r["status"] >= 500)
    late = sum(1 for r in results if r["seconds"] > a.limit)
    ok = errors == 0 and late == 0
    print(json.dumps({"ok": ok, "requests": len(results), "errors": errors, "late": late, "slowest": round(slow, 3)}))
    return 0 if ok else 1


def cmd_transport(a):
    """Compare identical cheap reads. Never change how the evaluator calls the service."""
    from http.client import HTTPConnection, HTTPSConnection, HTTPException
    from statistics import median
    from urllib.parse import urlsplit

    url = urlsplit(a.base)
    if url.scheme not in ("http", "https") or not url.hostname or not a.path.startswith("/"):
        raise SystemExit("give an HTTP base URL and an absolute read-only path")
    connection = HTTPSConnection if url.scheme == "https" else HTTPConnection
    path = url.path + a.path

    def read(client):
        start = time.monotonic()
        client.request("GET", path)
        answer = client.getresponse()
        size = len(answer.read())
        return (answer.status, size), 1000 * (time.monotonic() - start)

    fresh, warm = [], []
    shared = connection(url.hostname, url.port, timeout=2)
    try:
        (status, size), _ = read(shared)
        sock = shared.sock
        if not 200 <= status < 300 or not size:
            raise SystemExit("choose a cheap, stable successful GET with a nonempty body")
        for _ in range(11):
            if sock is None or shared.sock is not sock:
                print(json.dumps({"status": status, "reused": False, "investigate": None}))
                return 0
            client = connection(url.hostname, url.port, timeout=2)
            try:
                cold, ms = read(client)
                fresh.append(ms)
            finally:
                client.close()
            hot, ms = read(shared)
            warm.append(ms)
            if cold != hot or hot != (status, size):
                raise SystemExit("response changed, choose a stable GET")
    except (OSError, HTTPException) as exc:
        raise SystemExit(f"transport check incomplete: {exc}")
    finally:
        shared.close()
    gap = median(w - f for w, f in zip(warm, fresh))
    print(json.dumps({"status": status, "reused": True, "pairs": len(warm),
                      "fresh_ms": round(median(fresh), 3), "reused_ms": round(median(warm), 3),
                      "extra_ms": round(gap, 3), "investigate": median(warm) >= 30 and gap >= 20}))
    return 0


def main():
    p = argparse.ArgumentParser()
    s = p.add_subparsers(dest="cmd", required=True)
    w = s.add_parser("wait"); w.add_argument("base"); w.add_argument("--limit", type=float, default=60); w.add_argument("--path", default="/")
    t = s.add_parser("transport"); t.add_argument("base"); t.add_argument("--path", required=True)
    r = s.add_parser("replay"); r.add_argument("base"); r.add_argument("file"); r.add_argument("--out", required=True)
    l = s.add_parser("load"); l.add_argument("base"); l.add_argument("file"); l.add_argument("--concurrency", type=int, default=50)
    l.add_argument("--limit", type=float, default=1.0); l.add_argument("--repeat", type=int, default=1)
    a = p.parse_args()
    a.base = a.base.rstrip("/")
    sys.exit({"transport": cmd_transport, "wait": cmd_wait, "replay": cmd_replay, "load": cmd_load}[a.cmd](a))


if __name__ == "__main__":
    main()
