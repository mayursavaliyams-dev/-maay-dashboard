'use strict';
/* @test:unit @test:regression — 02-10-2026 (Gandhi Jayanti): the bot said MARKET_OPEN on an NSE holiday.
   One list (config/market-holidays.json) now feeds server.js getMarketSession and every scanner. */
const assert = require('assert'); const fs = require('fs'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const M = require('../market-calendar.js');
const at = (d, hh, mm) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
console.log('market-calendar\n');
ok(M.isHoliday('2026-10-02') && M.holidayName(at('2026-10-02', 11, 0)) === 'Mahatma Gandhi Jayanti', '02-10-2026 is an NSE holiday (Mahatma Gandhi Jayanti)');
ok(!M.isTradingDay('2026-10-02') && M.isTradingDay('2026-10-01') && !M.isTradingDay('2026-10-03'), 'trading day: Thursday yes, holiday Friday no, Saturday no');
ok(M.nextTradingDay('2026-10-01') === '2026-10-05' && M.prevTradingDay('2026-10-05') === '2026-10-01', 'next session after 01-10 is Monday 05-10; previous of 05-10 is 01-10');
ok(M.nextTradingDay('2026-11-09') === '2026-11-11' && M.isHoliday('2026-12-25'), 'Diwali Balipratipada 10-11 skipped; Christmas listed');
const L = M.list(); ok(L.holidays.length >= 16 && L.holidays.every((h) => /^\d{4}-\d{2}-\d{2}$/.test(h.date) && h.name), 'every listed holiday has a date and a name');
ok(L.holidays.every((h) => { const w = new Date(h.date + 'T00:00:00Z').getUTCDay(); return w !== 0 && w !== 6; }), 'every listed holiday is a weekday (weekends are closed anyway)');
ok(M.today(at('2026-10-02', 11, 0)).tradingDay === false && M.today(at('2026-10-02', 11, 0)).next === '2026-10-05', 'today(): holiday, next session shown');

/* server.js getMarketSession (the function the dashboard's MARKET_OPEN came from), run from its own source */
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').replace(/\r\n/g, '\n');
const body = /function getMarketSession\(now = new Date\(\)\) \{[\s\S]*?\n\}\n/.exec(src)[0];
const getMarketSession = new Function('require', 'IST_OFFSET_MIN', 'MARKET_OPEN_MIN', 'MARKET_CLOSE_MIN', body + '\nreturn getMarketSession;')((p) => require(path.join(__dirname, '..', p)), 330, 555, 930);
const g = getMarketSession(new Date(at('2026-10-02', 11, 0)));
ok(g.status === 'MARKET_CLOSED_HOLIDAY' && g.tradingDay === false && g.inMarketHours === false && g.holiday === 'Mahatma Gandhi Jayanti', 'server: 02-10 11:00 → MARKET_CLOSED_HOLIDAY, not in market hours');
ok(getMarketSession(new Date(at('2026-10-01', 11, 0))).status === 'MARKET_OPEN' && getMarketSession(new Date(at('2026-10-03', 11, 0))).status === 'MARKET_CLOSED_WEEKEND', 'server: a normal Thursday is MARKET_OPEN; Saturday stays MARKET_CLOSED_WEEKEND');

/* the scanners: global-market phase, upstox / live connector */
const GM = fs.readFileSync(path.join(__dirname, '..', 'global-market.js'), 'utf8');
ok(/isHol_\(day\)\) return `HOLIDAY/.test(GM), 'global-market phase names the holiday instead of LIVE');
console.log(`\n${n} assertions passed`);
