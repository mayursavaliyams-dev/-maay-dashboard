#!/usr/bin/env bash
# backtest-s3/e13-chunks.sh — E13 kit run in MONTHLY DATE CHUNKS (kit strategies.js imported/run READ-ONLY, unchanged).
# Why: strategies.js caches every parsed FO bhav day (bhavCache) for the whole range -> V8 OOM on 12 months. A one-month
# --from/--to per process keeps the cache small; the kit's own k >= 21 prior-session rule uses the whole store, so results
# are identical to one long run. Chunk sig files are merged, then --summary-only and backtest-s3/e13-gate.js. 0 network.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT" || exit 1
# E13_STORE / E13_OUT override (v2 store = late-start stock-days left out, see e13-store.js). own output dir: data-s3/e13-out holds the unattended run's --part files
OUT="$ROOT/${E13_OUT:-data-s3/e13-out-chunked}"; LOG="$ROOT/data-s3/logs/e13-chunks-$(date +%Y%m%d-%H%M).log"; mkdir -p "$OUT/chunks" "$OUT/sig" data-s3/logs
say() { echo "$(date '+%F %T') $*" | tee -a "$LOG"; }
KIT="$ROOT/vendor/oneside-kit/tools/daily"; STORE="$ROOT/${E13_STORE:-data-s3/e13-store}"
CHUNKS="2025-11-24:2025-11-30 2025-12-01:2025-12-31 2026-01-01:2026-01-31 2026-02-01:2026-02-28 2026-03-01:2026-03-31 2026-04-01:2026-04-30 2026-05-01:2026-05-31 2026-06-01:2026-06-30 2026-07-01:2026-07-31 2026-08-01:2026-08-31 2026-09-01:2026-09-30 2026-10-01:2026-10-31 2026-11-01:2026-11-23"
say "start: $(echo $CHUNKS | wc -w) chunks, 3 at a time"
run1() { local a=${1%%:*} b=${1##*:}; [ -s "$OUT/chunks/$a/sig/part1of1.json" ] && { say "chunk $a cached"; return; }
  (cd "$KIT" && node --max-old-space-size=6144 strategies.js --data "$STORE" --from "$a" --to "$b" --out "$OUT/chunks/$a" > "$ROOT/data-s3/logs/e13-chunk-$a.log" 2>&1)
  say "chunk $a..$b exit $? sig $(ls -s "$OUT/chunks/$a/sig/part1of1.json" 2>/dev/null)"; }
n=0; for c in $CHUNKS; do run1 "$c" & n=$((n+1)); [ $((n % 3)) -eq 0 ] && wait; done; wait
ok=1; for c in $CHUNKS; do a=${c%%:*}; if [ -s "$OUT/chunks/$a/sig/part1of1.json" ]; then cp "$OUT/chunks/$a/sig/part1of1.json" "$OUT/sig/chunk-$a.json"; else ok=0; say "MISSING chunk $a"; fi; done
[ $ok -eq 1 ] || { say "stopped: a chunk failed (see data-s3/logs/e13-chunk-*.log)"; exit 1; }
(cd "$KIT" && node --max-old-space-size=8192 strategies.js --data "$STORE" --from 2025-11-24 --to 2026-11-23 --out "$OUT" --summary-only >> "$LOG" 2>&1); say "summary exit $?"
node --max-old-space-size=8192 backtest-s3/e13-gate.js --data "$STORE" --out "$OUT" --runs 1000 >> "$LOG" 2>&1; say "gate exit $?"
say "done"
