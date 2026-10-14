@echo off
REM Opening-drive (Route B3) forward test on real option prices - docs/201.
REM Runs weekdays 15:45 IST via Task Scheduler; idempotent; refuses Dhan 08:55-15:35.
cd /d "%~dp0.."
if not exist "bt-data\logs" mkdir "bt-data\logs"
set DHAN_TOKEN_REFRESH_BEFORE_H=0.4
REM refresh the public Dhan contract master (no token) so the next ladder uses today's listings
node -e "require('./dhan-contracts').refresh().then(a=>console.log('contract master',a.builtAt)).catch(e=>console.log('contract master FAILED',e.message))" >> "bt-data\logs\opening-drive-forward.log" 2>&1
REM T137 (docs/213 addendum 10-13): FINNIFTY + MIDCPNIFTY IV for today - the 15:15 job cannot capture their chain;
REM 4 counted Dhan calls (S1 tools share), 0 when the day is already done; refuses 08:55-15:35
REM runs BEFORE the long forward fetch: on 10-14 that fetch was killed at 191/213 and this line never ran
node tools\iv-backfill-dhan.js --yes-call-dhan --only FINNIFTY,MIDCPNIFTY --days 1 --max-calls 4 >> "bt-data\logs\iv-backfill-evening.log" 2>&1
node tools\opening-drive-forward.js --fetch >> "bt-data\logs\opening-drive-forward.log" 2>&1
