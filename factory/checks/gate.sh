#!/usr/bin/env bash
# The judge's gate: every deterministic check the factory has learned, in one command.
# Usage: gate.sh <repo> <service-folder> [--commit SHA] [--data DIR] [--clauses TABLE.md]
#                [--ui URL]... [--ui-out DIR] [--latency STAGE --kickoff DIR [--lat-port P]]
#                [-- extra args for container_check.sh]
# --latency plays the shipped simulator against the folder on ONE CPU (a slow grader) and fails
# when the p99 answer time reaches 0.2 s (1/5 of the 1 s limit) or any quarter breaks.
# Checks out <commit> into a fresh clone first, so uncommitted work never passes.
# Exit 0 only when every check passes. Appends one line per run to ~/.factory-gate/ratchet.jsonl.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$1" && pwd); FOLDER=$2; shift 2
SHA=HEAD; DATA=""; TABLE=""; UIS=(); UIOUT=""; EXTRA=(); LAT=""; KICK=""; LPORT=20950
while [ $# -gt 0 ]; do case "$1" in
  --commit) SHA=$2; shift 2;; --data) DATA=$2; shift 2;; --clauses) TABLE=$2; shift 2;;
  --ui) UIS+=("$2"); shift 2;; --latency) LAT=$2; shift 2;; --kickoff) KICK=$2; shift 2;;
  --lat-port) LPORT=$2; shift 2;; --ui-out) UIOUT=$2; shift 2;; --) shift; EXTRA=("$@"); break;;
  *) echo "unknown $1"; exit 2;; esac; done
SHA=$(git -C "$REPO" rev-parse "$SHA")
WORK=$HOME/.factory-gate/clone-$SHA-$$; rm -rf "$WORK"; git clone -q "$REPO" "$WORK" && git -C "$WORK" checkout -q "$SHA"
SUMMARY=""; FAILS=0
run() { local name=$1; shift; echo "== $name"; if "$@"; then SUMMARY="$SUMMARY\"$name\":\"pass\","; else SUMMARY="$SUMMARY\"$name\":\"fail\","; FAILS=$((FAILS+1)); fi; }
run repo bash "$HERE/repo_check.sh" "$WORK" "$SHA"
[ -n "$TABLE" ] && run clauses python3 "$HERE/clauses.py" check "$TABLE"
run container bash "$HERE/container_check.sh" "$WORK/$FOLDER" ${DATA:+"$DATA"} ${EXTRA[@]+"${EXTRA[@]}"}
if [ -n "${UIS[*]+x}" ]; then run ui "${UI_PYTHON:-python3}" "$HERE/ui_check.py" ${UIS[@]+"${UIS[@]}"} --out "${UIOUT:-$HOME/.factory-gate/ui-$SHA}"; fi
EST="$HERE/estimate.py"; [ -f "$EST" ] || EST=$(ls "$HERE"/../operator/*_estimate.py 2>/dev/null | head -1)
if [ -n "$LAT" ]; then run latency "${UI_PYTHON:-python3}" "$EST" "$WORK/$FOLDER" "$LAT" \
  --kickoff "$KICK" --baseline-env none --seeds 9001-9002 --cpus 1 --p99-max 0.2 --port "$LPORT"; fi
rm -rf "$WORK"
summary=$SUMMARY
line="{\"time\":\"$(date -u +%FT%TZ)\",\"commit\":\"$SHA\",\"folder\":\"$FOLDER\",${summary}\"failed\":$FAILS}"
mkdir -p "$HOME/.factory-gate"; echo "$line" >> "$HOME/.factory-gate/ratchet.jsonl"
echo "GATE $line"
[ $FAILS = 0 ] && echo "GATE PASS $SHA" || echo "GATE FAIL $SHA ($FAILS failed)"
exit $FAILS
