#!/usr/bin/env python3
"""Full-volume request files for Exposure stage 2: the rows of checks/stage-1/volume.py with their packages
spread over the four ecosystems, scans that write versions differently, yanks and freezes.

  volume.py gen DIR    writes.jsonl, reads.jsonl, load.jsonl for gate.sh --data DIR and checks/stage-1/onecpu.sh

The load itself is checks/stage-1/volume.py load BASE: it sends records back as it reads them.
"""
import json, os, random, re, subprocess, sys, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from model import ECOS, key
FEED, OPS = "feed-token", "ops-token"


def eco(package): return ECOS[int(package.split("-")[1]) % 4]


def text(e, v, salt=0):
    """The stage 1 version v = A.B.0 in ecosystem e, keeping the order; salt picks one of its spellings."""
    a, b, _ = v.split(".")
    if e == "plain": return v
    if e == "wren": return f"{a}.{b}.0-rc.{b}.build-a1" + ["", "+exp.7", "+20260101.linux-x86"][salt % 3]
    if e == "heron": return [f"{a}.{b}.post3", f"{a}.{b}.0.post3", f"0!{a}.{b}.0.0.post3"][salt % 3]
    return ["", "0:"][salt % 2] + f"{a}.{b}+dfsg.1~rc1" + ["-1", "-01"][salt % 2]


def convert(r):
    b = r.get("body")
    if type(b) is not dict: return r
    salt = zlib.crc32(r["headers"].get("Idempotency-Key", "").encode())      # the same key always gives the same body
    if "packages" in b:
        b["packages"] = [dict(p, ecosystem=eco(p["package"]), version=text(eco(p["package"]), p["version"], salt + i)) for i, p in enumerate(b["packages"])]
    elif "package" in b:
        e = b["ecosystem"] = eco(b["package"])
        if "version" in b: b["version"] = text(e, b["version"])
        for x in b.get("ranges", []): x.update({k: v and text(e, v, salt) for k, v in x.items()})
    return r


def main():
    out = sys.argv[2]; r = random.Random(2)
    subprocess.run([sys.executable, os.path.join(HERE, "..", "stage-1", "volume.py"), "gen", out], check=True, stdout=subprocess.DEVNULL)
    rows = {n: [convert(json.loads(x)) for x in open(os.path.join(out, n + ".jsonl"))] for n in ("writes", "reads", "load")}
    post = lambda path, tok, b, k, s: {"method": "POST", "path": path, "headers": {"Authorization": "Bearer " + tok, "Idempotency-Key": k}, "expect": s, "body": b}
    writes, released, extra = [], [], []
    for w in rows["writes"]:
        if w["path"] == "/plans":      # before each plan: up to 2 yanks, 5 freezes by ops and by teams
            day = w["body"]["day"]
            for i in range(min(2, len(released) // 50)):
                b = released.pop(r.randrange(len(released))); extra.append(post("/yanks", FEED, dict(b, version=text(b["ecosystem"], b["version_1"], i + 1), day=day), f"y{day}-{i}", 200)); del extra[-1]["body"]["version_1"]; writes.append(extra[-1])
            for i in range(5):
                d, a = r.randrange(300), day + r.randint(0, 5); extra.append(post("/freezes", OPS if i % 2 else f"team-token-{d % 20}", {"deployment_id": f"dep-{d}", "from": a, "until": a + r.randint(0, 4), "day": day}, f"z{day}-{i}", 201)); writes.append(extra[-1])
        writes.append(w)
        if w["path"] == "/releases":
            b = w["body"]; a, c = re.match(r"(?:0[:!])?(\d+)\.(\d+)", b["version"]).groups()
            released.append({"ecosystem": b["ecosystem"], "package": b["package"], "version_1": f"{a}.{c}.0"})
    rows["writes"] = writes
    rows["reads"] += r.sample(extra, 100) + [{"method": "GET", "path": f"/exposures?limit=500&ecosystem={e}", "headers": {"Authorization": "Bearer " + t}, "expect": 200} for e in ECOS for t in (OPS, "team-token-1", "team-token-7")]
    rows["load"] += rows["reads"][-112:] * 2
    for n, xs in rows.items():
        with open(os.path.join(out, n + ".jsonl"), "w") as f: f.writelines(json.dumps(x) + "\n" for x in xs)
        print(n, len(xs))


if __name__ == "__main__":
    main()
