#!/usr/bin/env bash
# backtest-s3/night-1840.sh — ORDER-1840 (owner-approved ONE detached job). Runs from checkpoint, in order:
#   E12b (runs 1000) -> E13 (already DONE 082c104fd: logged, not re-run) -> E16 (pre-reg cde6ea496) -> E15 (V1..V3, DECIDE then BUILD)
# Pause: never runs 08:45-15:40 local (IST) time; a step running at 08:45 is stopped (checkpoints keep finished days) and resumes at 15:40.
# 0 Dhan calls, 0 network: data-s3/e14 cache only. Never touches server code, config, data/oneside-store writes, or orders.
# Status: one "STATUS" line every 10 min in the log (the runner only READS this log). Lock: data-s3/ckpt/night-1840.lock
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT" || exit 1
mkdir -p data-s3/logs data-s3/ckpt
LOG="$ROOT/data-s3/logs/night-$(date +%Y%m%d-%H%M).log"
say() { echo "$(date '+%F %T') $*" | tee -a "$LOG"; }
LOCK="data-s3/ckpt/night-1840.lock"
if [ -s "$LOCK" ] && kill -0 "$(cat "$LOCK")" 2>/dev/null; then echo "another night-1840 is running (pid $(cat "$LOCK"))"; exit 1; fi
echo $$ > "$LOCK"
NODE="node --max-old-space-size=8192"
WIN=247   # window sessions 2025-11-24..2026-11-23 (E13 count)
CK12="data-s3/ckpt/e12b-2025-11-24_2026-11-23-r1000.jsonl"; CK16="data-s3/ckpt/e16-2025-11-24_2026-11-23-r1000.jsonl"
days() { [ -f "$1" ] && grep -c '"k":"day"' "$1" || echo 0; }
lanes() { [ -f "$1" ] && grep -cE '"k":"(lane|set)"' "$1" || echo 0; }
e15done() { ls reports/s3/e14-early915-E15-$1-$2-*.json >/dev/null 2>&1; }
status() {
  local e15=0; for v in V1 V2 V3; do for w in 2026-05-25_2026-11-23 2025-11-24_2026-05-22; do e15done $v $w && e15=$((e15+1)); done; done
  say "STATUS step=$STEP e12b days $(days $CK12)/$WIN ($(( $(days $CK12) * 100 / WIN ))%) lanes $(lanes $CK12)/18 | e16 days $(days $CK16)/$WIN lanes $(lanes $CK16)/10 | e15 runs $e15/6"
}
paused() { local hm=$((10#$(date +%H%M))); [ $hm -ge 845 ] && [ $hm -lt 1540 ]; }
waitopen() { if paused; then say "PAUSED (08:45-15:40 rule); checkpoint kept; resume 15:40"; while paused; do sleep 60; done; say "RESUMED"; fi; }
others12b() { powershell.exe -NoProfile -Command "@(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { \$_.CommandLine -match 'e12b-run' }).Count" 2>/dev/null | tr -d '\r'; }
# run one node command; stop it at 08:45; returns node exit code, or 99 if stopped by the pause rule
runstep() {
  waitopen
  say "run: $*"
  ( $NODE "$@" >> "$LOG" 2>&1 ) & local pid=$! last=$(date +%s)
  while kill -0 $pid 2>/dev/null; do
    sleep 30
    if paused; then
      local wp; wp=$(cat /proc/$pid/winpid 2>/dev/null)
      kill $pid 2>/dev/null; [ -n "$wp" ] && taskkill //F //T //PID "$wp" >/dev/null 2>&1
      wait $pid 2>/dev/null; say "stopped by 08:45 rule: $1"; return 99
    fi
    [ $(( $(date +%s) - last )) -ge 600 ] && { status; last=$(date +%s); }
  done
  wait $pid; local rc=$?; say "exit $rc: $1"; return $rc
}
say "start ORDER-1840 night job pid $$ (BelowNormal set by launcher)"
# ---- E12b ----
STEP=E12b
while n12=$(others12b); [ "${n12:-0}" != "0" ]; do say "waiting: another e12b-run process is active (runner pass); no second copy"; sleep 60; done
status
while :; do
  runstep backtest-s3/e12b-run.js --runs 1000; rc=$?
  [ $rc -eq 0 ] && break
  [ $rc -eq 99 ] && continue
  say "E12b failed rc $rc; retry once in 60 s"; sleep 60; runstep backtest-s3/e12b-run.js --runs 1000 && break
  say "E12b failed twice; moving on (see log)"; break
done
# ---- E13 ----
STEP=E13; say "E13: already DONE in 082c104fd (reports/s3/E13-result.md, 13/13 NO EDGE, monthly chunks on data-s3/e13-store-v2) — not re-run"
# ---- E16 ----
STEP=E16; [ -f reports/s3/E16-PREREG.md ] || { say "E16 pre-registration missing — E16 NOT run"; }
if [ -f reports/s3/E16-PREREG.md ]; then
  while :; do
    runstep backtest-s3/e16-run.js --runs 1000; rc=$?
    [ $rc -eq 0 ] && break; [ $rc -eq 99 ] && continue
    say "E16 failed rc $rc; retry once in 60 s"; sleep 60; runstep backtest-s3/e16-run.js --runs 1000 && break
    say "E16 failed twice; moving on"; break
  done
fi
# ---- E15 (DECIDE window gates; BUILD = reference) ----
STEP=E15
for v in V1 V2 V3; do
  for w in 2026-05-25:2026-11-23 2025-11-24:2026-05-22; do
    a=${w%%:*}; b=${w##*:}
    while ! e15done $v "${a}_${b}"; do
      runstep backtest-s3/e14-run.js --variant $v --from $a --to $b --runs 1000 --no-t7; rc=$?
      [ $rc -eq 99 ] && continue
      e15done $v "${a}_${b}" || { say "E15 $v $a..$b failed rc $rc; moving on"; break; }
    done
  done
done
STEP=END; status; say "ALL DONE"
mv "$LOCK" "$LOCK.done-$(date +%Y%m%d-%H%M)" 2>/dev/null || true   # archived, not deleted
