#!/usr/bin/env bash
# Full-volume latency on one CPU with the client inside the docker network, so that the host's
# port mapping and its supply of client ports cannot add delays of their own.
# Usage: [LOAD_ARGS=--past] [PLANS_P99=0.2] [PLANS_MAX=0.4] onecpu.sh <stage-dir> <data-dir from volume.py gen> <out-dir>
# Fails when the p99 of the replayed /plans reaches PLANS_P99 or the slowest reaches PLANS_MAX (seconds).
# The hard fleet of stage 3 has only a bar for the slowest plan: PLANS_P99=0.4.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$HERE/../.." && pwd)
STAGE=$(cd "$1" && pwd); DATA=$(cd "$2" && pwd); mkdir -p "$3"; OUT=$(cd "$3" && pwd)
ID=onecpu-$$; FAIL=0
trap 'docker rm -f "$ID" >/dev/null 2>&1; docker network rm "$ID" >/dev/null 2>&1; docker rmi -f "$ID" >/dev/null 2>&1' EXIT
docker build -q -t "$ID" "$STAGE" >/dev/null || exit 1
docker network create --internal "$ID" >/dev/null || exit 1
docker run -d --name "$ID" --network "$ID" --network-alias svc --cpus 1 --memory 3g -e PORT=8080 "$ID" >/dev/null || exit 1
py() { docker run --rm --network "$ID" -v "$ROOT":/r:ro -v "$DATA":/d:ro -v "$OUT":/o python:3.12-slim python "$@"; }
B=http://svc:8080
py /r/factory/checks/probe.py wait $B --path /health || FAIL=1
py /r/factory/checks/probe.py replay $B /d/writes.jsonl --out /o/replay.json || FAIL=1
python3 "$ROOT/factory/checks/replay_latency.py" "$OUT/replay.json" || FAIL=1
python3 "$ROOT/factory/checks/replay_latency.py" "$OUT/replay.json" --path /plans --p99-max "${PLANS_P99:-0.2}" > "$OUT/plans.txt" || FAIL=1; tail -1 "$OUT/plans.txt"
python3 - "$OUT/plans.txt" "${PLANS_MAX:-0.4}" <<'PY' || FAIL=1
import json, sys
row = next(r for r in map(json.loads, (x for x in open(sys.argv[1]) if x.startswith("{"))) if r["path"] == "/plans"); bar = float(sys.argv[2])
print(f"slowest of {row['n']} plans: {row['max']} s, bar {bar} s: {'ok' if row['max'] < bar else 'TOO SLOW'}"); sys.exit(row["max"] >= bar)
PY
py /r/checks/stage-1/volume.py load $B ${LOAD_ARGS:-} || FAIL=1
py /r/factory/checks/probe.py transport $B --path /health
docker stats --no-stream --format 'memory {{.MemUsage}}' "$ID"
echo "memory peak $(($(docker exec "$ID" cat /sys/fs/cgroup/memory.peak) / 1048576)) MiB"
[ "$(docker inspect -f '{{.State.Running}} {{.State.OOMKilled}}' "$ID")" = "true false" ] || FAIL=1
docker logs "$ID" 2>&1 | tail -3
[ $FAIL = 0 ] && echo "ONECPU PASS" || echo "ONECPU FAIL"
exit $FAIL
