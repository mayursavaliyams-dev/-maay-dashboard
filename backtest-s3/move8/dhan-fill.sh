#!/usr/bin/env bash
# move8: fill the events whose symbol had no Dhan id before (extra-ids.json), 'all' then 'ctrl'. Resumable; S3 door decides.
cd "$(dirname "$0")/../.." || exit 1
LOG=data-s3/logs/move8-dhan-fill.log
node backtest-s3/move8/dhan-events.js --set all  >> $LOG 2>&1; echo "$(date '+%F %T') all exit $?" >> $LOG
node backtest-s3/move8/dhan-events.js --set ctrl >> $LOG 2>&1; echo "$(date '+%F %T') ctrl exit $?" >> $LOG
echo "$(date '+%F %T') fill done" >> $LOG
