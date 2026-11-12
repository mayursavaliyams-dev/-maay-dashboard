#!/bin/sh
# Owner 2026-11-13 "Yes, after close": wait for 15:40 IST, then fetch the two missing 1-minute days, replay, miss study.
cd C:/Users/Admin/Downloads/Expiry-Friday-5x || exit 1
while [ "$(date +%H%M)" -lt 1540 ]; do sleep 60; done
echo "start $(date)"
node tools/one-side-backtest.js fetch --from 2026-10-28 --to 2026-10-28
node tools/one-side-backtest.js fetch --from 2026-11-13 --to 2026-11-13
node tools/one-side-backtest.js run --from 2026-10-13 --to 2026-11-13
node tools/one-side-miss.js --from 2026-10-13 --to 2026-11-13
echo "end $(date)"
