'use strict';
/** test/s3/e8-refetch.test.js — backtest-s3/e8-refetch.js: offline checks on the quarter/bridge
 *  window math, the resume-safe file naming, and the frozen task set. 0 Dhan calls, 0 network.
 *  (The actual fetch chunks go through the shared counter gate and are exercised by the scheduled
 *  S3-LOOP runs, not by this test.) */
const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const R = require(path.join(ROOT, 'backtest-s3', 'e8-refetch.js'));

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

/* quarter window math: qWindow returns [from, to] calendar dates; 2025-Q3 clips at bridge start */
ok(R.qWindow(2017, 1).join(',') === '2017-01-01,2017-03-31', 'qWindow 2017-Q1 = 2017-01-01 to 2017-03-31');
ok(R.qWindow(2017, 2).join(',') === '2017-04-01,2017-06-30', 'qWindow 2017-Q2 = 2017-04-01 to 2017-06-30');
ok(R.qWindow(2021, 3).join(',') === '2021-07-01,2021-09-30', 'qWindow 2021-Q3 = 2021-07-01 to 2021-09-30');
ok(R.qWindow(2021, 4).join(',') === '2021-10-01,2021-12-31', 'qWindow 2021-Q4 = 2021-10-01 to 2021-12-31');
ok(R.qWindow(2025, 2).join(',') === '2025-04-01,2025-06-30', 'qWindow 2025-Q2 = 2025-04-01 to 2025-06-30');
ok(R.qWindow(2025, 3).join(',') === '2025-07-01,2025-08-31', 'qWindow 2025-Q3 clips at the bridge start 2025-08-31');

/* quartersOf: all quarters from START[sym] through 2025-Q3, inclusive */
ok(R.quartersOf('NIFTY').length === 35, 'NIFTY: 35 quarters (2017-Q1 through 2025-Q3)');
ok(R.quartersOf('BANKNIFTY').length === 18, 'BANKNIFTY: 18 quarters (2021-Q2 through 2025-Q3)');
ok(R.quartersOf('FINNIFTY').length === 18, 'FINNIFTY: 18 quarters (2021-Q2 through 2025-Q3)');
ok(R.quartersOf('MIDCPNIFTY').length === 16, 'MIDCPNIFTY: 16 quarters (2021-Q4 through 2025-Q3)');
ok(R.quartersOf('SENSEX').length === 18, 'SENSEX: 18 quarters (2021-Q2 through 2025-Q3)');
ok(R.quartersOf('NIFTY')[0].join(',') === '2017,1', 'NIFTY first quarter key = [2017,1]');
ok(R.quartersOf('NIFTY')[34].join(',') === '2025,3', 'NIFTY last quarter key = [2025,3] (clips at 2025-08-31)');
ok(R.quartersOf('BANKNIFTY')[0].join(',') === '2021,2', 'BANKNIFTY first quarter key = [2021,2]');
ok(R.quartersOf('MIDCPNIFTY')[0].join(',') === '2021,4', 'MIDCPNIFTY first quarter key = [2021,4]');

/* bridge window (Dhan serves only the last 60 days of 1-min, MEASURED 10-13) */
const [bFrom, bTo] = R.bridgeWindow();
ok(bFrom === '2026-08-01', 'bridge window starts 2026-08-01');
ok(typeof bTo === 'string' && bTo.length === 10, 'bridge window end is a YYYY-MM-DD string');
ok(bTo >= bFrom, 'bridge window end is not before the start');

/* resume-safe file names: a stored .json.gz is never re-asked */
const nf = R.min1File('NIFTY', 2017, 1);
ok(nf.includes('data-s3') && nf.includes('min1') && nf.endsWith('.json.gz'), 'min1File path under data-s3/min1, ends .json.gz');
ok(nf.includes('2017-01-01_2017-03-31'), 'min1File encodes the quarter window in its name');
const bf = R.bridgeFile('BANKNIFTY');
ok(bf.includes('data-s3') && bf.includes('e8-bridge') && bf.endsWith('.json.gz'), 'bridgeFile path under data-s3/e8-bridge, ends .json.gz');

/* the bridge window never overlaps the last quarterly window (no double-counting) */
ok(bFrom >= R.qWindow(2025, 3)[1], 'bridge start is after the last quarterly window end');

/* ID map: the five index security ids used by the fetch */
ok(R.ID.NIFTY === 13 && R.ID.BANKNIFTY === 25 && R.ID.FINNIFTY === 27, 'index security ids correct');
ok(R.ID.MIDCPNIFTY === 442 && R.ID.SENSEX === 51, 'MIDCPNIFTY + SENSEX ids correct');

console.log(`e8-refetch: ${n} checks passed, 0 Dhan calls, 0 network`);

/* 90-day piece ladder (Dhan intraday 90-day limit, MEASURED 2026-10-24 19:2x):
   piecesWindows cuts a quarter into [from, +89d] windows, last piece ending at the
   quarter's own end; sub-90-day windows are unchanged (resume-safe, 0 Dhan). */
ok(JSON.stringify(R.piecesWindows('2017-01-01','2017-03-31')) === JSON.stringify([['2017-01-01','2017-03-31']]), 'piecesWindows: 90-day quarter is a single piece');
ok(JSON.stringify(R.piecesWindows('2025-10-01','2025-12-31')) === JSON.stringify([['2025-10-01','2025-12-29'],['2025-12-30','2025-12-31']]), 'piecesWindows: 91-day quarter cuts into 89 + 2');
ok(R.piecesWindows('2025-07-01','2025-08-31').length === 1, 'piecesWindows: clipped 2025-Q3 stays one piece');
ok(R.shiftDays('2017-04-01', 89) === '2017-06-29', 'shiftDays: 89-day step');
ok(R.shiftDays('2017-06-30', 0) === '2017-06-30', 'shiftDays: 0-day step');
ok(R.piecesWindows('2017-04-01','2017-06-29').every(([a,b]) => a <= b), 'piecesWindows: pieces never inverted');
