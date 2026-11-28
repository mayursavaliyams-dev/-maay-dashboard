#!/usr/bin/env bash
# move8 Dhan event fetch (owner 2026-11-28): waits for the S3 window (16:00 IST), then news set (98 events), then all set (979).
# Resumable; the S3 door + shared counter decide every call. Log: data-s3/logs/move8-dhan-<date>.log
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$ROOT" || exit 1
LOG="data-s3/logs/move8-dhan-$(date +%Y%m%d).log"
say() { echo "$(date '+%F %T') $*" >> "$LOG"; }
while [ "$((10#$(date +%H%M)))" -lt 1601 ] && [ "$((10#$(date +%H%M)))" -ge 800 ]; do sleep 60; done
say "window open"
node backtest-s3/move8/dhan-events.js --set news >> "$LOG" 2>&1; say "news exit $?"
node backtest-s3/move8/dhan-events.js --set all  >> "$LOG" 2>&1; say "all exit $?"
say "done"
