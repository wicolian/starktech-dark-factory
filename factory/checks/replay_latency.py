#!/usr/bin/env python3
"""Latency of a replayed request file, per path, against the one-CPU budget (factory rule, LEARNING rows 14 and 21; written by an e2 seat).

  docker build -t svc <stage>; docker run -d --rm --cpus 1 --memory 3g -e PORT=8080 -p 127.0.0.1:P:8080 svc
  python3 factory/checks/probe.py replay http://127.0.0.1:P <data>/writes.jsonl --out w.json
  python3 factory/checks/replay_latency.py w.json [--path PATH] [--p99-max 0.2]

Prints n, p50, p99, max and the count over the budget for every path (or one), and exits 1 when the
p99 of the chosen path (all requests when no --path) reaches --p99-max.
"""
import argparse, json, sys
from collections import defaultdict


def pct(xs, q):
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(len(xs) * q))] if xs else 0.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("replay_json")
    ap.add_argument("--path")
    ap.add_argument("--p99-max", type=float, default=0.2)
    a = ap.parse_args()
    rows = json.load(open(a.replay_json))
    by = defaultdict(list)
    for r in rows:
        p = r["request"]["path"].split("?")[0]
        parts = p.split("/")
        if len(parts) >= 4:   # /<collection>/{id}/<sub>: group every id under one path
            parts[2] = "*"
        by["/".join(parts)].append(r["seconds"])
        by["ALL"].append(r["seconds"])
    for p, xs in sorted(by.items()):
        print(json.dumps({"path": p, "n": len(xs), "p50": round(pct(xs, .5), 4), "p99": round(pct(xs, .99), 4),
                          "max": round(max(xs), 4), "over_budget": sum(x >= a.p99_max for x in xs)}))
    key = a.path or "ALL"
    p99 = pct(by.get(key, []), .99)
    ok = bool(by.get(key)) and p99 < a.p99_max
    print("LATENCY " + json.dumps({"path": key, "p99": round(p99, 4), "p99_max": a.p99_max, "ok": ok}))
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
