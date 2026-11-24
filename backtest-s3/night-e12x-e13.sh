#!/usr/bin/env bash
# backtest-s3/night-e12x-e13.sh — one night: OOS fetch -> E12 addendum run -> E13 store + kit + gate. S3 only.
# Times use the PC local clock (IST on this machine; Git-Bash TZ names are not reliable here).
# Dhan calls only through backtest-s3/dhan-s3.js (refuses outside 16:00-08:00 IST); NSE FO bhav = public archive.
# Never touches data/oneside-store, server code, config or orders. Log: data-s3/logs/night-e12x-e13-<date>.log
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT" || exit 1
LOG="data-s3/logs/night-e12x-e13-$(date +%Y%m%d).log"; mkdir -p data-s3/logs
say() { echo "$(date '+%F %T') $*" | tee -a "$LOG"; }
NODE="node --max-old-space-size=8192"
# wait for the S3 Dhan window
while [ "$(date +%H%M)" -lt 1601 ] && [ "$(date +%H%M)" -gt 759 ]; do sleep 60; done
say "start (window open)"
$NODE backtest-s3/e14-fetch.js m1 --from 2025-10-13 --to 2026-04-19 --stop-at 07:45 >>"$LOG" 2>&1; say "m1 OOS fetch exit $?"
$NODE backtest-s3/e14-fetch.js idx --from 2025-10-13 --to 2026-11-23 --stop-at 07:45 >>"$LOG" 2>&1; say "idx fetch exit $?"
mkdir -p data-s3/e13-store/bhav
node vendor/oneside-kit/tools/daily/fetch-bhav.js 2026-10-09 2026-11-23 data-s3/e13-store/bhav >>"$LOG" 2>&1; say "FO bhav (NSE public) exit $?"
$NODE backtest-s3/e12x-run.js --insample >>"$LOG" 2>&1; say "E12 addendum run exit $?"
$NODE backtest-s3/e12b-run.js >>"$LOG" 2>&1; say "E12b run exit $?"
$NODE backtest-s3/e13-store.js --from 2025-10-13 --to 2026-11-23 >>"$LOG" 2>&1; say "E13 store exit $?"
[ -d data-s3/e13-out ] && mv data-s3/e13-out "data-s3/e13-out.prev-$(date +%s)"
pids=""
for k in 1 2 3 4; do
  (cd vendor/oneside-kit/tools/daily && $NODE strategies.js --data "$ROOT/data-s3/e13-store" --from 2025-11-24 --to 2026-11-23 --out "$ROOT/data-s3/e13-out" --part $k/4 >"$ROOT/data-s3/logs/e13-part$k.log" 2>&1) &
  pids="$pids $!"
done
for p in $pids; do wait $p; done; say "E13 kit parts done"
(cd vendor/oneside-kit/tools/daily && node strategies.js --data "$ROOT/data-s3/e13-store" --from 2025-11-24 --to 2026-11-23 --out "$ROOT/data-s3/e13-out" --summary-only >>"$ROOT/$LOG" 2>&1); say "E13 summary exit $?"
$NODE backtest-s3/e13-gate.js --data data-s3/e13-store --out data-s3/e13-out --runs 1000 >>"$LOG" 2>&1; say "E13 gate exit $?"
say "done"
