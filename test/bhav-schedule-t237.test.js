'use strict';
/**
 * T237 — the NSE bhavcopy catch-up runs every evening from an EXISTING S1 job (no new Task Scheduler entry).
 *
 * @test:regression
 *
 * Measured 2026-10-14 22:3x: bt-data/bhav-equity ended eq-20261012 (no 10-13 / 10-14 file) because T131's
 * "16:00 slot command" (`node tools/bhav-daily.js`) was run by nobody — schtasks has no bhav job. watchlist-fo
 * volVsAvg20 / futOiChgPct were then a 2-day change and High-Low PDH/PDL lagged a day.
 * Fix: tools/outlook.bat runs bhav-daily AFTER `outlook.js --job=evening` (OUTLOOK-EVENING, 20:00 Sun–Fri = after
 * NSE posts the day's files, normally ~19:00). Checks (static read of the bat, 0 network):
 *   1 the bhav line exists, runs only for the "evening" job, logs to its own file with errors included
 *   2 it runs AFTER outlook.js (the outlook edition is never delayed by NSE) and the bat still exits with
 *     outlook.js's code (a bhav MISSING exit 1 must not turn the outlook job red)
 *   3 the bhav tool is the holiday-aware, idempotent T131 tool (weekend/holiday runs ask NSE nothing)
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

const bat = fs.readFileSync(path.join(__dirname, '..', 'tools', 'outlook.bat'), 'utf8');
const lines = bat.split(/\r?\n/);

console.log('\n1 the bhav line');
const bhav = lines.find((l) => /tools\\bhav-daily\.js/.test(l)) || '';
ok(bhav !== '', 'outlook.bat runs tools\\bhav-daily.js');
ok(/^if \/i "%~1"=="evening" node tools\\bhav-daily\.js /.test(bhav), 'only for the evening job (early/morning/measure/fill never fetch bhav)');
ok(/>> "bt-data\\logs\\bhav-daily-evening\.log" 2>&1$/.test(bhav), 'own log, errors included');

console.log('\n2 order + exit code');
const iOutlook = lines.findIndex((l) => /^node outlook\.js --job=%~1 /.test(l));
const iRc = lines.findIndex((l) => /^set "?OUTLOOK_RC=%errorlevel%"?$/.test(l));
const iBhav = lines.indexOf(bhav);
const iExit = lines.findIndex((l) => /^exit \/b %OUTLOOK_RC%$/.test(l));
ok(iOutlook >= 0 && iRc === iOutlook + 1, 'outlook.js exit code saved on the very next line');
ok(iBhav > iRc, 'bhav runs AFTER outlook.js');
ok(iExit > iBhav, 'bat exits with outlook.js\'s code, not bhav-daily\'s');
ok(!lines.slice(iOutlook, iExit).some((l) => /^exit \/b %errorlevel%$/.test(l)), 'no leftover exit with the bhav errorlevel');

console.log('\n3 the tool');
const tool = fs.readFileSync(path.join(__dirname, '..', 'tools', 'bhav-daily.js'), 'utf8');
ok(/market-calendar/.test(tool) && /HOLIDAY/.test(tool), 'bhav-daily is holiday-aware (weekend / holiday never asked)');
ok(/NOT_YET_PUBLISHED/.test(tool), 'a not-yet-posted day has a reason and is picked up by the next run');

console.log(`\nbhav-schedule-t237: ${n} checks passed`);
