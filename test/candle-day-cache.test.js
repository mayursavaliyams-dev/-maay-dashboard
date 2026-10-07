'use strict';
/* @test:unit @test:regression — 03-10-2026: finished days' candles asked from Dhan once (Data Panel measured
   444 candle calls in 3.5 min on a Saturday, 60% re-asking 15 past days every 30 s). */
const assert = require('assert');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const CDC = require('../candle-day-cache.js');
const DhanConnector = require('../dhan-connector.js');
const at = (d, hh, mm) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
console.log('candle-day-cache\n');

let clock = at('2026-10-03', 12, 0);                       // Saturday
const C = CDC.create({ now: () => clock });
const b = (from, to, extra = {}) => ({ securityId: '13', exchangeSegment: 'IDX_I', instrument: 'INDEX', interval: '1', fromDate: from, toDate: to, ...extra });
const v = { timestamp: [1], open: [1], high: [1], low: [1], close: [1], volume: [1] };

ok(C.closedDay(b('2026-10-03', '2026-10-03')) && C.closedDay(b('2026-10-02', '2026-10-02')) && !C.closedDay(b('2026-10-01', '2026-10-01')), 'Saturday and Gandhi Jayanti are not asked; Thursday is');
ok(!C.closedDay(b('2026-11-08', '2026-11-08')), 'the Diwali Muhurat Sunday (special session) is still asked');
ok(C.validUntil(b('2026-09-30', '2026-09-30')) === Infinity, 'a finished day is kept for good');
ok(C.validUntil(b('2026-09-28', '2026-10-03')) === at('2026-10-05', 9, 0), 'a range reaching a Saturday is kept until 09:00 of the next session (Monday)');
C.put('/charts/intraday', b('2026-09-30', '2026-09-30'), v);
ok(C.get('/charts/intraday', b('2026-09-30', '2026-09-30')) === v && C.get('/charts/intraday', b('2026-09-29', '2026-09-29')) === null, 'kept answer served; a different day is a miss');
ok(C.get('/charts/intraday', b('2026-09-30', '2026-09-30', { interval: '5' })) === null, 'the interval is part of the key');

clock = at('2026-10-05', 10, 0);                           // Monday, session running
ok(C.validUntil(b('2026-10-05', '2026-10-05')) === 0 && !C.put('/charts/intraday', b('2026-10-05', '2026-10-05'), v), 'today during the session is never kept (it changes)');
clock = at('2026-10-05', 8, 30);
ok(C.validUntil(b('2026-10-01', '2026-10-05')) === at('2026-10-05', 9, 14), 'before the open: kept only until 09:14');
C.put('/charts/intraday', b('2026-10-01', '2026-10-05'), v); clock = at('2026-10-05', 9, 20);
ok(C.get('/charts/intraday', b('2026-10-01', '2026-10-05')) === null, 'after 09:14 that range is asked again');
const small = CDC.create({ now: () => at('2026-10-03', 12, 0), maxEntries: 3 });
for (const d of ['2026-09-21', '2026-09-22', '2026-09-23', '2026-09-24']) small.put('/p', b(d, d), v);
ok(small.stats().entries === 3 && small.get('/p', b('2026-09-21', '2026-09-21')) === null, 'memory is capped: the oldest-used entry goes first');

/* inside the connector: the second ask for a finished day never reaches Dhan */
(async () => {
  const shared = CDC.shared(); shared._map.clear();
  const D = new DhanConnector({});
  let posts = 0;
  D._post = async () => { posts++; return { data: { timestamp: [1, 2], open: [1, 2], high: [1, 2], low: [1, 2], close: [1, 2], volume: [5, 6] } }; };
  D._serialiseData = (fn) => fn();
  D._dataLaneRefusing = () => false;
  const r1 = await D._clientPost('/v2/charts/intraday', b('2026-09-30', '2026-09-30'));
  r1.close.push(99);                                        // a caller changing its copy must not change the kept one
  const r2 = await D._clientPost('/v2/charts/intraday', b('2026-09-30', '2026-09-30'));
  ok(posts === 1 && r2.close.length === 2 && r2.timestamp.length === 2, 'connector: the second ask for a finished day is served from memory (1 Dhan call, untouched copy)');
  const r3 = await D._clientPost('/v2/charts/intraday', b('2026-10-04', '2026-10-04'));
  ok(posts === 1 && r3.timestamp.length === 0, 'connector: a Sunday is answered empty without asking Dhan');
  D._post = async () => { posts++; throw new Error('boom'); };
  await D._clientPost('/v2/charts/intraday', b('2026-09-29', '2026-09-29')); await D._clientPost('/v2/charts/intraday', b('2026-09-29', '2026-09-29'));
  ok(posts === 3, 'connector: a failed answer is never kept (asked again)');
  /* 03-10: a range made only of closed days (Fri holiday + Sat) is not asked; one trading day in it is */
  ok(C.noTradingDayIn('2026-10-02', '2026-10-04') && !C.noTradingDayIn('2026-10-01', '2026-10-03') && !C.noTradingDayIn('2026-11-07', '2026-11-08'), 'range: Fri holiday..Sun has no trading day; Thu..Sat has; Sat..Muhurat Sunday has');
  /* identical requests at the same time share ONE Dhan call, and each caller gets its own arrays */
  shared._map.clear(); posts = 0; let release; const gate = new Promise((r) => { release = r; });
  D._post = async () => { posts++; await gate; return { data: { timestamp: [7], open: [1], high: [1], low: [1], close: [1], volume: [1] } }; };
  const ps = [1, 2, 3].map(() => D._clientPost('/v2/charts/intraday', b('2026-09-24', '2026-09-24')));
  release(); const rs = await Promise.all(ps); rs[0].close.push(5);
  ok(posts === 1 && rs[1].close.length === 1 && rs[2].timestamp[0] === 7 && shared.stats().sharedInFlight === 2, 'connector: 3 identical asks in flight → 1 Dhan call, separate copies');
  /* dhan-history: a window of only closed days is skipped, a trading day is still asked */
  const DH = require('../dhan-history.js'); const H = new DH({}); let hp = 0;
  H._post = async () => { hp++; return { data: { timestamp: [], open: [], high: [], low: [], close: [], volume: [] } }; };
  const id = { securityId: '1', segment: 'NSE_FNO', instrument: 'OPTSTK' };
  await H._intradayDhan(id, { interval: '1', f: '2026-10-02', t: '2026-10-03', oi: false });
  ok(hp === 0 && H._stats.closedSkipped === 1, 'dhan-history: "Fri holiday + Sat" range is not sent to Dhan');
  await H._intradayDhan(id, { interval: '1', f: '2026-09-30', t: '2026-10-03', oi: false });
  ok(hp === 1, 'dhan-history: a range with a trading day in it is still asked (once)');
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
