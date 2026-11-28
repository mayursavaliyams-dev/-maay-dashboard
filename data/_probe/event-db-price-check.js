'use strict';
// read-only verification of the price load (no writes)
const path = require('path');
const dbm = require(path.join(__dirname, '..', '..', 'event-db', 'db'));
const uni = require(path.join(__dirname, '..', '..', 'event-db', 'universe'));
const db = dbm.open(undefined, { readOnly: true });
const q = (s, ...a) => db.prepare(s).all(...a);
console.log('integrity', q('PRAGMA integrity_check')[0]);
console.log('perYear', q("SELECT substr(trade_date,1,4) y, COUNT(*) sessions FROM trading_day GROUP BY y").map((r) => r.y + ':' + r.sessions).join(' '));
console.log('rowsPerDay min/max', q('SELECT MIN(n) mn, MAX(n) mx FROM (SELECT COUNT(*) n FROM price_daily GROUP BY trade_date)')[0]);
console.log('thinDays', q('SELECT trade_date, COUNT(*) n FROM price_daily GROUP BY trade_date HAVING n < 100'));
const days = q('SELECT trade_date d FROM trading_day ORDER BY d').map((r) => r.d);
const gaps = [];
for (let i = 1; i < days.length; i++) { const g = (Date.parse(days[i]) - Date.parse(days[i - 1])) / 86400e3; if (g > 5) gaps.push(days[i - 1] + ' -> ' + days[i] + ' (' + g + 'd)'); }
console.log('gaps>5d', gaps);
console.log('suspectsPerYear', q("SELECT substr(ex_date,1,4) y, COUNT(*) n FROM corporate_action WHERE kind='SUSPECT_RAW_GAP' GROUP BY y").map((r) => r.y + ':' + r.n).join(' '));
console.log('suspect down<=-33%', q("SELECT COUNT(*) n FROM corporate_action c JOIN price_daily p ON p.symbol_id=c.symbol_id AND p.trade_date=c.ex_date WHERE c.kind='SUSPECT_RAW_GAP' AND p.close/p.prev_close <= 0.67")[0]);
console.log('nullPrevClose', q('SELECT COUNT(*) n FROM price_daily WHERE prev_close IS NULL OR prev_close <= 0')[0]);
for (const [s, d] of [['RELIANCE', '2015-06-15'], ['YESBANK', '2019-01-10'], ['YESBANK', '2021-06-01'], ['PAYTM', '2020-01-06'], ['RELIANCE', '2026-11-11'], ['RELIANCE', '2014-08-01']]) console.log('inFnoOn', s, d, uni.inFnoOn(db, s, d));
console.log('size', require('fs').statSync(dbm.DEFAULT_FILE).size);
db.close();
