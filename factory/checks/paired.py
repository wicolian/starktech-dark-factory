#!/usr/bin/env python3
"""Compare two estimator --out files, giving every matched case equal weight."""
import argparse
import json
import math
from statistics import mean


def read(path):
    with open(path) as source:
        report = json.load(source)
    cases = {}
    for row in report["rows"]:
        key = (row["seed"], row["profile"])
        if key in cases:
            raise ValueError(f"{path}: duplicate {key}")
        values = [row.get(k) for k in ("start", "ours", "score")]
        if (not all(isinstance(x, (int, float)) and math.isfinite(x) for x in values)
                or row["start"] <= 0 or row["ours"] < 0 or not 0 <= row["score"] <= 100):
            raise ValueError(f"{path}: broken or unscored {key}")
        cases[key] = row
    seeds = {s for s, p in cases}
    profiles = {p for s, p in cases}
    if (not cases or report.get("broken") or report.get("quarters", len(cases)) != len(cases)
            or len(cases) != len(seeds) * len(profiles)):
        raise ValueError(f"{path}: broken or incomplete set")
    return (report["stage"], report.get("cpus")), cases


def compare(best, trial, tuning):
    setup, before = read(best)
    other, after = read(trial)
    if setup != other or before.keys() != after.keys():
        raise ValueError("match stage, CPU setting, seeds and profiles")
    if tuning:
        _, tuned = read(tuning)
        if {s for s, _ in tuned} & {s for s, _ in after}:
            raise ValueError("confirmation reuses tuning seeds")
    pairs = []
    for key, old in before.items():
        new = after[key]
        if old["start"] != new["start"]:
            raise ValueError(f"different reference loss for {key}")
        pairs.append(dict(seed=new["seed"], profile=new["profile"], loss=new["ours"],
                          loss_saved=old["ours"] - new["ours"], score=new["score"],
                          delta=round(new["score"] - old["score"], 6)))

    def summary(rows):
        return {k: round(mean(r[k] for r in rows), 4)
                for k in ("loss", "loss_saved", "score", "delta")}

    result = {"mean": summary(pairs), "wins": sum(r["delta"] > 0 for r in pairs),
              "worst_change": min(pairs, key=lambda r: r["delta"]),
              "lowest_score": min(pairs, key=lambda r: r["score"])}
    for key in ("profile", "seed"):
        result[key] = {v: summary([r for r in pairs if r[key] == v])
                       for v in sorted({r[key] for r in pairs}, key=str)}
    # Profiles on one seed can move together. Drop the whole seed, not just one row.
    seeds = result["seed"]
    result["without_seed"] = {
        s: round(mean(r["delta"] for r in pairs if r["seed"] != s), 4)
        for s in seeds if len(seeds) > 1
    }
    result["cases"] = sorted(pairs, key=lambda r: r["delta"])
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("best")
    parser.add_argument("trial")
    parser.add_argument("--tuning", help="reject overlap with this tuning report's seeds")
    args = parser.parse_args()
    try:
        print(json.dumps(compare(args.best, args.trial, args.tuning), indent=2))
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))
