#!/usr/bin/env bash
# Fail when any given TCP port already has a listener. Run before every estimator/gate/local service start:
#   bash factory/checks/ports_free.sh 20206 20207     (the estimator takes --port and --port+1)
# Each seat keeps a fixed port plan in NOTES (services, fault planting, estimator, candidate). Written by an e2 seat.
set -euo pipefail
busy=0
for p in "$@"; do
  if lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then echo "port $p busy: $(lsof -nP -iTCP:"$p" -sTCP:LISTEN | tail -1)"; busy=1; fi
done
exit $busy
