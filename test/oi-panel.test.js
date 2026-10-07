'use strict';
/* @test:unit — new module (03-10-2026): OI Panel — build-up per F&O stock from NSE's bhavcopy (fixture: 3 stocks cut
   from the real 01-10-2026 file), PCR, support / resistance on the right side of the price, 1–10, +/−, CALL/PUT/WAIT. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const OP = require('../oi-panel.js'); const ER = require('../expiry-roll.js');
console.log('oi-panel\n');
ok(OP.build(2, 5) === 'LONG BUILD-UP' && OP.build(-2, 5) === 'SHORT BUILD-UP' && OP.build(2, -5) === 'SHORT COVERING' && OP.build(-2, -5) === 'LONG UNWINDING' && OP.build(2, 0.4) === 'NO CLEAR BUILD-UP', 'the four build-ups (OI change under 1% = no clear build-up)');
let s = OP.scoreOf({ buildUp: 'SHORT BUILD-UP', oiChgPct: 13.8, priceChg: -2.4, peAdded: 100, ceAdded: 500 });
ok(s.score === 9 && s.sign === '−' && s.side === 'PUT', 'short build-up, OI +13.8%, price −2.4%, more CALL writing → 9, −, PUT');
s = OP.scoreOf({ buildUp: 'LONG BUILD-UP', oiChgPct: 2, priceChg: 1, peAdded: 100, ceAdded: 500 });
ok(s.score === 4 && s.side === 'WAIT' && /disagree/.test(s.why), 'long build-up but the options disagree → 4, WAIT');
ok(OP.scoreOf({ buildUp: 'NO CLEAR BUILD-UP', oiChgPct: 0.2, priceChg: 3 }).side === 'WAIT', 'no clear build-up → WAIT');
const csv = ER.unzipFirst(fs.readFileSync(path.join(__dirname, 'fixtures', 'fo-bhav-20261001-oi-3stocks.csv.zip')));
const rows = OP.eodFromBhav(csv, '2026-10-01');
const R = rows.find((r) => r.symbol === 'RELIANCE'), F = rows.find((r) => r.symbol === 'FORCEMOT');
ok(rows.length === 3 && R.buildUp === 'SHORT BUILD-UP' && R.oiChgPct === 1.6 && R.priceChg === -1.34 && R.pcr === 0.7, 'RELIANCE 01-10 from the real bhavcopy: price −1.34%, futures OI +1.6% → short build-up, PCR 0.70');
ok(R.support === 1150 && R.resistance === 1200 && R.support <= R.underlying && R.resistance >= R.underlying, 'support (most PUT OI) below the price, resistance (most CALL OI) above it: 1150 / 1200');
ok(F.side === 'PUT' && F.score === 9 && rows[0].symbol === 'FORCEMOT', 'FORCEMOT: short build-up, OI +13.8% → 9, PUT, ranked first');
ok(rows.every((r) => r.score >= 1 && r.score <= 10 && ['+', '−', '±'].includes(r.sign) && ['CALL', 'PUT', 'WAIT'].includes(r.side)), 'every row: 1–10, +/−, CALL/PUT/WAIT');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oip-')); let asked = [];
  const P = OP.create({ dir, now: () => Date.parse('2026-10-03T12:00:00+05:30'), bhav: async (d) => { asked.push(d); if (d === '2026-10-01') return csv; throw new Error('HTTP 404'); } });
  await P.loadEod(); const v = P.view({});
  ok(v.eod.day === '2026-10-01' && v.rows.length === 3 && asked.join() === '2026-10-01' && fs.existsSync(path.join(dir, 'eod-2026-10-01.json')), 'Saturday: the last session (01-10; 02-10 holiday) is read once and kept on disk');
  ok(P.view({ build: 'short build-up' }).rows.length === v.eod.counts['SHORT BUILD-UP'], 'filter by build-up');
  await P.loadLive(); ok(P.view({ view: 'live' }).live.error && /market closed/.test(P.view({ view: 'live' }).live.error), 'live view outside market hours says so (no stale numbers)');
  /* scorecard: the next session decides; the edge is against the market that day, not against 50% */
  const D = [{ symbol: 'A', sign: '+', side: 'CALL', score: 8, buildUp: 'LONG BUILD-UP' }, { symbol: 'B', sign: '−', side: 'PUT', score: 9, buildUp: 'SHORT BUILD-UP' }, { symbol: 'C', sign: '±', side: 'WAIT', score: 2, buildUp: 'NO CLEAR BUILD-UP' }];
  const N1 = [{ symbol: 'A', priceChg: -1, gapPct: 0.5 }, { symbol: 'B', priceChg: -2, gapPct: -1 }, { symbol: 'C', priceChg: 3, gapPct: 1 }, { symbol: 'D', priceChg: -1 }];
  const o = OP.outcomeOf(D, N1, '2026-10-01', '2026-10-05');
  ok(o.rows.length === 3 && o.rows.find((r) => r.symbol === 'A').hit === false && o.rows.find((r) => r.symbol === 'B').hit === true && o.rows.find((r) => r.symbol === 'C').hit === null && o.baseUpPct === 25, 'next session: CALL A fell (wrong), PUT B fell (right), ± C not checked; 1 of 4 stocks rose that day');
  const sc = OP.scorecard([o]);
  ok(sc.all.n === 2 && sc.all.hitPct === 50 && sc.side.CALL.hitPct === 0 && sc.side.PUT.hitPct === 100 && sc.side.CALL.marketPct === 25 && sc.side.PUT.marketPct === 75 && sc.side.PUT.edgePts === 25, 'scorecard by side with the market baseline: PUT 100% vs 75% → +25 pts edge');
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'oisc-'));
  const P2 = OP.create({ dir: dir2, noTimer: true, sleep: async () => {}, scSessions: 3, now: () => Date.parse('2026-10-03T12:00:00+05:30'), bhav: async (d) => { if (d === '2026-10-01') return csv; throw new Error('HTTP 404'); } });
  await P2.loadEod(); const s2 = await P2.buildScorecard();
  ok(s2 && s2.sessions === 0 && P2.view({ view: 'score' }).scorecard, 'with only one session on file there is nothing to check yet (0 sessions) — no number is made up');
  const src = fs.readFileSync(path.join(__dirname, '..', 'oi-panel.js'), 'utf8'); ok(!/placeOrder|\/orders/i.test(src), 'no order code (read only)');
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
