#!/usr/bin/env python3
"""Full-volume request files for Exposure stage 3: the rows of checks/stage-2/volume.py with requirements
that make sets of upgrades hard to find, and reads of the past.

  volume.py gen DIR    writes.jsonl, reads.jsonl, load.jsonl for gate.sh --data DIR and onecpu.sh
  LOAD_ARGS=--past bash checks/stage-1/onecpu.sh stage-3 DIR OUT      the load with reads of the past

The fleet: 25 packages an ecosystem. In wren and heron every release requires 10 others, circles included; in
plain and crane three of the packages with a lower number. A range covers the releases of about the same age,
narrow ones mostly, and deployments run releases of about the same age. So one upgrade drags most of its
ecosystem along, and often nothing fits because one member has no release yet or only a yanked one.
"""
import json, os, random, subprocess, sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "stage-2"))
import importlib.util
spec = importlib.util.spec_from_file_location("volume2", os.path.join(HERE, "..", "stage-2", "volume.py"))
v2 = importlib.util.module_from_spec(spec); spec.loader.exec_module(v2)
from model import ECOS
OPS = "ops-token"


def version(e, i, salt=0): return v2.text(e, f"{1 + i // 12}.{i % 12}.0", salt)


def main():
    out = sys.argv[2]; r = random.Random(3); same = defaultdict(list)
    subprocess.run([sys.executable, os.path.join(HERE, "..", "stage-2", "volume.py"), "gen", out], check=True, stdout=subprocess.DEVNULL)
    rows = {n: [json.loads(x) for x in open(os.path.join(out, n + ".jsonl"))] for n in ("writes", "reads", "load")}
    for i in range(100): same[ECOS[i % 4]].append(i)
    needs, width = {}, {}
    for e, ps in same.items():
        for p in ps:
            pool = [q for q in ps if q != p] if e in ("wren", "heron") else [q for q in ps if q < p]
            needs[p] = r.sample(pool, min(len(pool), 10 if e in ("wren", "heron") else 3)); width[p] = r.choice([1, 2, 2, 3, 5, 9])
    made, level, new = defaultdict(int), defaultdict(lambda: r.randint(0, 8)), {}      # new: key -> the changed body, for the repeats in the other files
    for w in rows["writes"]:
        b = w.get("body"); k = w["headers"].get("Idempotency-Key")
        if w["path"] == "/releases":
            p = int(b["package"].split("-")[1]); i = made[p]; made[p] += 1; e, n = b["ecosystem"], width[p]
            b["requires"] = [{"package": f"pkg-{q}", "range": {"introduced": version(e, i - n, q) if i >= n and r.random() < .8 else None, "fixed": version(e, i + n, q) if r.random() < .8 else None}} for q in needs[p]]; new[k] = b
        elif w["path"].endswith("/scans"):
            d = w["path"].split("/")[2]
            if r.random() < .3: level[d] += 1
            for x in b["packages"]:
                p = int(x["package"].split("-")[1]); x["version"] = version(x["ecosystem"], min(made[p] - 1, max(0, level[d] + r.choice([0] * 12 + [1, -1]))), r.randrange(6))
            new[k] = b
    writes = []
    ask = lambda path, tok=OPS: {"method": "GET", "path": path, "headers": {"Authorization": "Bearer " + tok}, "expect": 200}
    past = lambda day: [ask(f"/summary?as_of={r.randint(0, day)}"), ask(f"/exposures?limit=500&as_of={r.randint(0, day)}"), ask(f"/exposures?limit=500&as_of={r.randint(0, day)}&ecosystem={r.choice(ECOS)}", f"team-token-{r.randrange(20)}"),
                        ask(f"/exposures?limit=500&after=dep-{r.randrange(300)}/a&as_of={r.randint(0, day)}"), ask(f"/deployments/dep-{r.randrange(300)}?as_of={r.randint(0, day)}")]
    for w in rows["writes"]:
        writes.append(w)
        if w["path"] == "/plans": last = w["body"]["day"]; writes += past(last)
    rows["writes"] = writes
    for n in ("reads", "load"):
        for w in rows[n]:
            if w["headers"].get("Idempotency-Key") in new: w["body"] = new[w["headers"]["Idempotency-Key"]]
    rows["reads"] += [ask(f"/summary?as_of={d}") for d in range(last + 1)] + [x for _ in range(100) for x in past(last)]; extra = [x for _ in range(120) for x in past(last)]
    rows["load"] += extra; r.shuffle(rows["load"])
    for n, xs in rows.items():
        with open(os.path.join(out, n + ".jsonl"), "w") as f: f.writelines(json.dumps(x) + "\n" for x in xs)
        print(n, len(xs))


if __name__ == "__main__":
    main()
