'use strict';
/* @test:unit — T19: move-watch dates follow the exchange holiday list (config/market-holidays.json via
   market-calendar.js), not the weekday calendar. Real case: Dussehra Tue 2026-10-20 — after Monday's close the
   watched session must be Wed 10-21, and a Monday-evening board meeting reacts on 10-21. Pure; no data write. */
const assert = require('assert');
const MW = require('../move-watch.js');
const CAL = require('../market-calendar.js');
const I = MW._internal;
let n = 0; const eq = (a, b, m) => { assert.strictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); n++; console.log('  ✓ ' + m); };

console.log('move-watch-holidays-t19\n');
eq(CAL.isHoliday('2026-10-20'), true, 'fixture: 2026-10-20 (Dussehra) is in the holiday list');
eq(I.defaultSession(Date.parse('2026-10-19T10:30:00Z')), '2026-10-21', 'after Monday 16:00 IST the watched session skips the Tuesday holiday → Wed 10-21');
eq(I.defaultSession(Date.parse('2026-10-20T05:30:00Z')), '2026-10-21', 'on the holiday itself (11:00 IST) the watched session is the next trading day');
eq(I.marketOpen(Date.parse('2026-10-20T05:30:00Z')), false, 'the market is not open at 11:00 IST on a holiday');
eq(I.nextWeekday('2026-10-19'), '2026-10-21', 'reaction day of a Monday meeting = Wed 10-21');
eq(I.prevWeekday('2026-10-21'), '2026-10-19', 'the session before Wed 10-21 is Mon 10-19');
eq(I.meetingRelation('2026-10-19', '2026-10-21'), 'after-meeting', 'a Monday-evening meeting moves the Wednesday session');
eq(I.addWeekdays('2026-10-16', 2), '2026-10-21', 'two sessions after Fri 10-16 = Mon 10-19, Wed 10-21');
/* unchanged outside holidays */
eq(I.nextWeekday('2026-10-09'), '2026-10-12', 'Friday → Monday (no holiday) unchanged');
eq(I.defaultSession(Date.parse('2026-10-09T03:00:00Z')), '2026-10-09', 'before the open on a normal weekday it is today');
eq(I.marketOpen(Date.parse('2026-10-09T05:00:00Z')), true, 'a normal weekday 10:30 IST is open');
console.log(`\n${n} passed`);
