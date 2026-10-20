'use strict';
/** test/s3/lake-fetch.test.js — backtest-s3/lake/fetch-archives.js pure checks (T250 --stop-at; offline, 0 network). */
const assert = require('assert');
const F = require('../../backtest-s3/lake/fetch-archives.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const at = (s) => Date.parse(s + '+05:30');

ok(F.deadlineOf(null, at('2026-10-19T08:30:00')) === Infinity && F.deadlineOf('', at('2026-10-19T08:30:00')) === Infinity, 'no --stop-at → never stops');
ok(F.deadlineOf('09:00', at('2026-10-19T08:30:00')) === at('2026-10-19T09:00:00'), 'morning: 08:30 with 09:00 → today 09:00');
ok(F.deadlineOf('00:30', at('2026-10-18T23:30:00')) === at('2026-10-19T00:30:00'), 'across midnight: 23:30 with 00:30 → next day 00:30');
ok(F.deadlineOf('09:00', at('2026-10-19T09:05:00')) === at('2026-10-19T09:05:00'), 'stop time just passed (09:05 with 09:00) → now, asks nothing');
ok(F.deadlineOf('09:00', at('2026-10-19T09:00:00')) === at('2026-10-19T09:00:00'), 'exactly at the stop time → now');
ok(F.deadlineOf('07:50', at('2026-10-19T00:10:00')) === at('2026-10-19T07:50:00'), 'night chunk: 00:10 with 07:50 → same day 07:50');

ok(F.url('fo', '2017-11-13') === 'https://nsearchives.nseindia.com/content/historical/DERIVATIVES/2017/NOV/fo13NOV2017bhav.csv.zip', 'legacy fo URL');
ok(F.url('fo', '2024-07-08') === 'https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_20240708_F_0000.csv.zip', 'UDiFF fo URL from 2024-07-08');
ok(F.url('poi', '2017-11-13') === 'https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_13112017.csv', 'poi URL');
ok(F.weekend('2017-11-11') && !F.weekend('2017-11-13'), 'weekend check');
ok(F.skip(true, undefined) && F.skip(true, 404, true), 'stored file → never asked again, even with --reask');
ok(F.skip(false, 404) && F.skip(false, 'empty-200'), 'recorded absent → skipped without --reask');
ok(!F.skip(false, 404, true) && !F.skip(false, undefined) && !F.skip(false, undefined, true), '--reask asks a recorded absent day; a new day is asked either way');
console.log(`lake-fetch: ${n}/${n} passed`);
