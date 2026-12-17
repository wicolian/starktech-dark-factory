#!/usr/bin/env python3
"""Rules 3 and 4 of every plan on a full-volume request file, with the reference model's exact search.

  fullrules.py BASE writes.jsonl [--days 0,5,6] [--until 14]      BASE is used by nobody else meanwhile

Replays the file up to the day --until. The plans of the chosen days (default: all) are judged against what the
writes say runs and is released and what GET /exposures showed as open just before the plan. Exit 1 on a fault.
"""
import argparse, http.client, json, os, sys, time
from urllib.parse import urlsplit

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import model3
from model3 import key


class Model(model3.Model):
    def sync(self, day): pass          # the service says what is open; the fuzz checks that part


def main(Model=Model):
    p = argparse.ArgumentParser(); p.add_argument("base"); p.add_argument("file"); p.add_argument("--days"); p.add_argument("--until", type=int, default=14); a = p.parse_args()
    days = set(map(int, a.days.split(","))) if a.days else None; u = urlsplit(a.base); c = http.client.HTTPConnection(u.hostname, u.port, timeout=120); m = Model(); bad = 0
    def ask(w):
        c.request(w["method"], w["path"], body=json.dumps(w["body"]) if "body" in w else None, headers=w["headers"]); x = c.getresponse(); b = x.read()
        if x.status != w["expect"]: sys.exit(f"{w['method']} {w['path']}: {x.status} {b[:300]}")
        return json.loads(b) if b else None
    for line in open(a.file):
        w = json.loads(line); b = w.get("body"); tok = w["headers"].get("Authorization", "")[7:]
        if w["path"] == "/_test/reset": ask(w); m.reset(b); continue
        if w["method"] == "GET": continue
        if b["day"] > a.until: break
        if w["path"] != "/plans":
            ask(w)
            if w["path"] == "/acceptances": continue      # stage 4: GET /exposures says which are accepted
            got = m.handle(w["method"], w["path"], {}, tok, w["headers"]["Idempotency-Key"], b)
            if got[0] != w["expect"]: sys.exit(f"the model disagrees with the file: {got} {line[:300]}")
            continue
        m.open, after = {}, ""
        while True:
            page = ask({"method": "GET", "path": f"/exposures?limit=500{after}", "headers": w["headers"], "expect": 200})
            for x in page["exposures"]:
                if x.get("accepted_until") is None: m.open[x["deployment_id"], x["advisory_id"]] = (x["opened_day"], x["fix_by"])
            if not page["has_more"]: break
            after = f"&after={x['deployment_id']}/{x['advisory_id']}"
        t = time.monotonic(); got = ask(w); took = time.monotonic() - t
        if days is not None and b["day"] not in days: continue
        ups = got["plan"]["upgrades"]; tops = [(x["deployment_id"], (x["ecosystem"], x["package"]), key(x["ecosystem"], x["version"])) for x in ups]
        alone = sum(m.broken(d, {q: k}) is not None for d, q, k in tops); t = time.monotonic()
        try: m.judge_plan(b["day"], b["slots"], got); word = "ok"
        except model3.PlanFault as e: bad += 1; word = f"FAULT {str(e)[:1500]}"
        print(f"day {b['day']} slots {b['slots']} used {m.slots_of(tops)} upgrades {len(ups)}, {alone} of them only as part of a set, open {len(m.open)}, plan {took:.2f}s, judged in {time.monotonic() - t:.0f}s: {word}", flush=True)
    print("FULLRULES", "FAIL" if bad else "PASS"); return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
