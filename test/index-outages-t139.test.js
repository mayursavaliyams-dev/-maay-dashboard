'use strict';
/**
 * T139 — index-outages.js: per-index chain outages of the IST day (S2 MAILBOX 00:31). Injected clock, no network,
 * no server. @test:unit @test:boundary @test:failure
 */
const assert = require('assert');
const { IndexOutages } = require('../index-outages.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const at = (d, hh, mm, ss = 0) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`);
const D = '2026-10-13';

{
  const O = new IndexOutages({ staleSec: 15, now: () => at(D, 10, 0) });
  // NIFTY every 5 s from 09:14, then one 40-s gap at 09:30, then fine
  let t = at(D, 9, 14);
  for (; t <= at(D, 9, 30); t += 5000) O.note('nifty', t);
  t = at(D, 9, 30, 40); O.note('NIFTY', t);
  for (t += 5000; t <= at(D, 9, 59, 55); t += 5000) O.note('NIFTY', t);
  const v = O.view(at(D, 10, 0));
  const N = v.byIndex.NIFTY;
  ok(v.day === D && v.staleSec === 15 && /15 s/.test(v.rule), 'view names the day, the 15 s rule and how rows/count work');
  ok(N.count === 1 && N.rows.length === 1, 'arrivals every 5 s = no outage; one 40-s gap = exactly one outage');
  const r = N.rows[0];
  ok(r.at === new Date(at(D, 9, 30, 15)).toISOString() && r.durationSec === 25 && r.gapSec === 40,
    'the outage starts when the chain became stale (09:30:00 + 15 s) and lasts 25 s of a 40-s gap');
  ok(/no chain for 40 s/.test(r.reason), 'reason says how long no chain came');
  ok(N.open === null && N.truncated === false, 'fresh now → no open outage; nothing truncated');
  ok(N.lastChainAt === new Date(at(D, 9, 59, 55)).toISOString() && N.arrivals > 300, 'last chain time + arrival count');
  ok(!('BANKNIFTY' in v.byIndex), 'an index that never arrived is absent (not a zero row)');
}
{
  // pre-open idle cadence: arrivals 09:00 and 09:13, then 09:16 → only 09:15–09:16 counts (session clip)
  const O = new IndexOutages({ now: () => at(D, 9, 20) });
  O.note('SENSEX', at(D, 9, 0)); O.note('SENSEX', at(D, 9, 13)); O.note('SENSEX', at(D, 9, 16));
  const S = O.view(at(D, 9, 16, 5)).byIndex.SENSEX;
  ok(S.count === 1 && S.rows[0].at === new Date(at(D, 9, 15)).toISOString() && S.rows[0].durationSec === 60,
    'a 09:13 → 09:16 gap counts only from 09:15 (the session), 60 s; the 09:00 → 09:13 pre-open gap is not an outage');
  // stale NOW: open outage, not counted yet
  const S2 = O.view(at(D, 9, 17)).byIndex.SENSEX;
  ok(S2.count === 1 && S2.open && S2.open.to === null && S2.open.durationSec === 45 && /no chain for 60 s/.test(S2.open.reason),
    'stale now (60 s since 09:16) → open outage from 09:16:15, 45 s so far, not in the count');
  // after the close nothing is stale
  ok(O.view(at(D, 15, 45)).byIndex.SENSEX.open === null, 'after 15:30 there is no open outage (session clip)');
}
{
  // first arrival of the day late, previous arrival yesterday → stale from 09:15
  const O = new IndexOutages({ now: () => at(D, 9, 30) });
  O.note('BANKNIFTY', at('2026-10-12', 15, 29));
  O.note('BANKNIFTY', at(D, 9, 15, 50));
  const B = O.view(at(D, 9, 16)).byIndex.BANKNIFTY;
  ok(B.count === 1 && B.rows[0].at === new Date(at(D, 9, 15)).toISOString() && B.rows[0].durationSec === 50, 'yesterday’s last chain + today’s first at 09:15:50 → outage 09:15 → 09:15:50 (50 s)');
  // day roll resets counts
  O.note('BANKNIFTY', at('2026-10-14', 9, 14, 30));                   // pre-open arrival on the next day
  const B2 = O.view(at('2026-10-14', 9, 14, 40)).byIndex.BANKNIFTY;
  ok(B2.count === 0 && B2.rows.length === 0 && B2.arrivals === 1 && B2.open === null, 'a new IST day starts from zero (pre-open arrival, nothing stale yet)');
}
{
  // bounded rows, exact count; cause annotation; bad input
  const O = new IndexOutages({ keep: 3, now: () => at(D, 11, 0), causeOf: (inst) => (inst === 'NIFTY' ? 'chain lane busy with the stock sweep' : null) });
  let t = at(D, 10, 0);
  for (let i = 0; i < 6; i++) { O.note('NIFTY', t); t += 30e3; }
  const N = O.view(at(D, 10, 2, 40)).byIndex.NIFTY;
  ok(N.count === 5 && N.rows.length === 3 && N.truncated === true, '5 outages, rows keep the newest 3, count stays exact, truncated true');
  ok(/chain lane busy/.test(N.rows[0].reason), 'the lane cause is appended to the reason when causeOf gives one');
  ok(O.note('', t) === null && O.note('NIFTY', NaN) === null && O.note('NIFTY', t - 120e3) === null, 'no index / no time / an older arrival → nothing recorded');
  const thrower = new IndexOutages({ causeOf: () => { throw new Error('boom'); } });
  thrower.note('NIFTY', at(D, 10, 0)); const row = thrower.note('NIFTY', at(D, 10, 1));
  ok(row && /cause unknown \(boom\)/.test(row.reason), 'a throwing causeOf never breaks the count — the reason says cause unknown');
}
console.log(`\nindex-outages-t139: ${n} passed`);
