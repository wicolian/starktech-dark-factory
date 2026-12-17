#!/usr/bin/env bash
# Clean build + run with no outbound network and the task's resource limits, then:
# start time, replay writes, compare reads, parallel latency, hard kill + restart, compare reads again.
# Usage: container_check.sh <service-dir> [<data-dir>] [--cpus 2] [--memory 3g] [--start-limit 60] [--latency 1.0] [--health /path]
# <data-dir> may hold writes.jsonl, reads.jsonl, load.jsonl (see probe.py). Missing files skip that part.
# Prints one JSON line per step and exits non-zero on any failure.
set -uo pipefail
SVC=$(cd "$1" && pwd); shift
DATA=""; if [ $# -gt 0 ] && [ "${1#--}" = "$1" ]; then DATA=$(cd "$1" && pwd); shift; fi
CPUS=2; MEM=3g; START=60; LAT=1.0; HEALTH=/
while [ $# -gt 0 ]; do case "$1" in
  --cpus) CPUS=$2; shift 2;; --memory) MEM=$2; shift 2;; --start-limit) START=$2; shift 2;;
  --latency) LAT=$2; shift 2;; --health) HEALTH=$2; shift 2;; *) echo "unknown $1"; exit 2;; esac; done
HERE=$(cd "$(dirname "$0")" && pwd)
ID=gate-$$-$RANDOM; NET=$ID-net; IMG=$ID-img; C=$ID-svc; PORT=8080; FAIL=0
OUT=${GATE_OUT:-$HOME/.factory-gate/$ID}; mkdir -p "$OUT"
cleanup() { docker rm -f "$C" >/dev/null 2>&1; docker network rm "$NET" >/dev/null 2>&1; docker rmi -f "$IMG" >/dev/null 2>&1; }
trap cleanup EXIT
step() { echo "{\"step\":\"$1\",$2}"; }
probe() { docker run --rm --network "$NET" -v "$HERE":/c:ro ${DATA:+-v "$DATA":/d:ro} -v "$OUT":/o python:3.12-slim python /c/probe.py "$@"; }

t0=$(date +%s)
if ! docker build -q -t "$IMG" "$SVC" >"$OUT/build.log" 2>&1; then step build "\"ok\":false,\"log\":\"$OUT/build.log\""; exit 1; fi
step build "\"ok\":true,\"seconds\":$(( $(date +%s) - t0 ))"
docker network create --internal "$NET" >/dev/null
docker run -d --name "$C" --network "$NET" --network-alias svc --cpus "$CPUS" --memory "$MEM" -e PORT=$PORT "$IMG" >/dev/null
B=http://svc:$PORT
r=$(probe wait $B --limit "$START" --path "$HEALTH"); step start "\"result\":$r"; echo "$r" | grep -q '"ok": true' || { docker logs "$C" >"$OUT/svc.log" 2>&1; exit 1; }

if [ -n "$DATA" ] && [ -f "$DATA/writes.jsonl" ]; then
  r=$(probe replay $B /d/writes.jsonl --out /o/writes.json); step writes "\"result\":$r"; echo "$r" | grep -q '"ok": true' || FAIL=1; fi
if [ -n "$DATA" ] && [ -f "$DATA/reads.jsonl" ]; then
  r=$(probe replay $B /d/reads.jsonl --out /o/reads-before.json); step reads "\"result\":$r"; fi
if [ -n "$DATA" ] && [ -f "$DATA/load.jsonl" ]; then
  r=$(probe load $B /d/load.jsonl --concurrency 50 --limit "$LAT" --repeat 4); step load "\"result\":$r"; echo "$r" | grep -q '"ok": true' || FAIL=1; fi

docker kill -s KILL "$C" >/dev/null; docker start "$C" >/dev/null
r=$(probe wait $B --limit "$START" --path "$HEALTH"); step restart "\"result\":$r"; echo "$r" | grep -q '"ok": true' || FAIL=1
if [ -n "$DATA" ] && [ -f "$DATA/reads.jsonl" ]; then
  probe replay $B /d/reads.jsonl --out /o/reads-after.json >/dev/null
  if python3 - "$OUT" <<'PY'
import json, sys
o = sys.argv[1]
a = [(r["status"], r.get("body")) for r in json.load(open(o + "/reads-before.json"))]
b = [(r["status"], r.get("body")) for r in json.load(open(o + "/reads-after.json"))]
diff = [i for i, (x, y) in enumerate(zip(a, b)) if x != y]
print(json.dumps({"step": "durable", "ok": not diff, "changed_reads": diff[:20]}))
sys.exit(1 if diff else 0)
PY
  then :; else FAIL=1; fi
fi
docker logs "$C" >"$OUT/svc.log" 2>&1
step done "\"ok\":$([ $FAIL = 0 ] && echo true || echo false),\"artifacts\":\"$OUT\""
exit $FAIL
