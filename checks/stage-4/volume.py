#!/usr/bin/env python3
"""Full-volume request files for Exposure stage 4: those of stage 3 (or 2) with late scans, amendments, withdrawals,
flags with `since`, acceptances and reads with `known`.

  volume.py gen DIR BASE [--plain]     writes.jsonl, reads.jsonl, load.jsonl. BASE is any stage 4 service used by nobody
                                       else: it is asked what is open, so that the acceptances are answered 201.
                                       --plain starts from the ordinary fleet of stage 2
  LOAD_ARGS=--known bash checks/stage-1/onecpu.sh stage-4 DIR OUT      the load with late scans and reads of (as_of, known)
"""
import http.client, json, os, random, subprocess, sys
from collections import defaultdict
from urllib.parse import urlsplit

HERE = os.path.dirname(os.path.abspath(__file__)); ECOS = ("plain", "wren", "heron", "crane")


def ask(path, tok="ops-token"): return {"method": "GET", "path": path, "headers": {"Authorization": "Bearer " + tok}, "expect": 200}
def post(path, tok, body, key, expect=200): return {"method": "POST", "path": path, "headers": {"Authorization": "Bearer " + tok, "Idempotency-Key": key}, "expect": expect, "body": body}


def past(r, day):
    def q(): a = r.randint(0, day); return f"as_of={a}&known={r.randint(a, day)}"
    return [ask(f"/summary?{q()}"), ask(f"/exposures?limit=500&{q()}"), ask(f"/exposures?limit=500&{q()}&ecosystem={r.choice(ECOS)}", f"team-token-{r.randrange(20)}"), ask(f"/exposures?limit=500&after=dep-{r.randrange(300)}/a&{q()}")]


def main():
    out, base, r = sys.argv[2], sys.argv[3], random.Random(4); stage = "stage-2" if "--plain" in sys.argv else "stage-3"
    subprocess.run([sys.executable, os.path.join(HERE, "..", stage, "volume.py"), "gen", out], check=True, stdout=subprocess.DEVNULL)
    rows = {n: [json.loads(x) for x in open(os.path.join(out, n + ".jsonl"))] for n in ("writes", "reads", "load")}; u = urlsplit(base); c = http.client.HTTPConnection(u.hostname, u.port, timeout=60)
    def send(w):
        c.request(w["method"], w["path"], body=json.dumps(w["body"]) if "body" in w else None, headers=w["headers"]); x = c.getresponse(); b = x.read()
        if x.status != w["expect"]: sys.exit(f"{w['method']} {w['path']}: {x.status}, expected {w['expect']}: {b[:300]}")
        return json.loads(b) if b else None
    byday, reset, day = defaultdict(list), None, 0
    for w in rows["writes"]:      # a third of the scans after day 0 arrive 1 to 14 days late
        if w["path"] == "/_test/reset": reset = w; continue
        day = w["body"]["day"] if "body" in w else day
        late = r.randint(1, 14) if w["path"].endswith("/scans") and day > 0 and r.random() < .33 else 0
        byday[day + late].append((1 if late else 0, w))
    last = max(d for d, ws in byday.items() if any(w["path"] == "/plans" for _, w in ws)); done = [reset]; send(reset); advs, n, changed = {}, 0, {}
    for day in range(last + 1):
        todo, late = [w for k, w in byday[day] if not k], [w for k, w in byday[day] if k]; plan = next(i for i, w in enumerate(todo) if w["path"] == "/plans"); extra = []
        for w in todo:
            if w["path"] == "/advisories": advs[w["body"]["advisory_id"]] = (day, w["body"]["ranges"])
            if w["path"].endswith("/exploited") and day: w["body"]["since"] = max(advs[w["path"].split("/")[2]][0], day - r.randint(0, 9)); changed[w["headers"]["Idempotency-Key"]] = w["body"]
        flagged = {w["path"].split("/")[2] for d in range(day, last + 1) for _, w in byday[d] if w["path"].endswith("/exploited")}
        for _ in range(4 if day else 0):
            a = r.choice(list(advs)); n += 1; b = {"day": day}
            if r.random() < .6: b["ranges"] = r.choice([advs[a][1], advs[a][1][:1], [{"introduced": None, "fixed": x["fixed"]} for x in advs[a][1][-1:]]])
            if "ranges" not in b or r.random() < .4: b["severity"] = r.randint(0, 100)
            extra.append(post(f"/advisories/{a}/amendments", "feed-token", b, f"am{n}"))
        for a in r.sample(sorted(set(advs) - flagged), 1) if day % 3 == 2 and set(advs) - flagged else []: del advs[a]; extra.append(post(f"/advisories/{a}/withdrawal", "feed-token", {"day": day}, f"wd{day}"))
        for w in todo[:plan] + extra + late: send(w); done.append(w)
        if day:
            page = send(ask(f"/exposures?limit=500&after=dep-{r.randrange(300)}/a"))["exposures"]
            for x in r.sample(page, min(12, len(page))):
                n += 1; w = post("/acceptances", "ops-token", {"deployment_id": x["deployment_id"], "advisory_id": x["advisory_id"], "until": day + r.choice([0, 3, 7, 14, 30, 60]), "day": day}, f"ac{n}", 201); send(w); done.append(w)
        for w in todo[plan:]: send(w); done.append(w)
        done += past(r, day)
    for rs in ("reads", "load"):
        for w in rows[rs]:
            if w["headers"].get("Idempotency-Key") in changed: w["body"] = changed[w["headers"]["Idempotency-Key"]]
    sent = {w["headers"].get("Idempotency-Key") for w in done if w["method"] == "POST"}      # a scan postponed beyond the last day was never sent: its retry would be a new scan
    for rs in ("reads", "load"): rows[rs] = [w for w in rows[rs] if w["method"] == "GET" or w["headers"].get("Idempotency-Key") in sent]
    rows["writes"] = done; more = lambda k: [x for _ in range(k) for x in past(r, last)]; rows["reads"] += more(120); rows["load"] += more(150); r.shuffle(rows["load"])
    for name, xs in rows.items():
        with open(os.path.join(out, name + ".jsonl"), "w") as f: f.writelines(json.dumps(x) + "\n" for x in xs)
        print(name, len(xs))
    print("open now:", send(ask("/summary")))


if __name__ == "__main__":
    main()
