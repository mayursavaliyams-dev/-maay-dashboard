#!/usr/bin/env bash
# move8 controls: after the 'all' set finishes, fetch the T-day ATM CE/PE entry bars for every overnight critical filing
# (~17,870 calls). The S3 door stops at the daily cap; this loop retries every 30 min until the set is complete.
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$ROOT" || exit 1
LOG="data-s3/logs/move8-dhan-ctrl.log"; say() { echo "$(date '+%F %T') $*" >> "$LOG"; }
while ! grep -q "all exit" data-s3/logs/move8-dhan-20261128.log 2>/dev/null; do sleep 60; done
for i in $(seq 1 200); do
  node backtest-s3/move8/dhan-events.js --set ctrl >> "$LOG" 2>&1
  if grep -q '"stopped":null' data-s3/move8/dhan-ctrl-status.json 2>/dev/null; then say "ctrl complete"; break; fi
  say "ctrl stopped (cap/window) - retry in 30 min"; sleep 1800
done
