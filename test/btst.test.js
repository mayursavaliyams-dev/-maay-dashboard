'use strict';
/* @test:unit @test:integration @test:failure @test:memory-leak — new module (30-09-2026): contract tests, no characterization (nothing prior to pin) */
/* btst: the 7 BTST rules per contract (true/false/null), CALL/PUT only at 7/7, WAIT otherwise; OI change vs the
   previous session's snapshot; VWAP from the feed's average traded price; volume vs past sessions; the event file
   (rule 7, with lean); 15:05 pick saved + notified once; next-session outcome; 2940 contracts fast; no order code. */
const assert = require('assert'); const os = require('os'); const fs = require('fs'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const B = require('../btst.js');
const IST = 5.5 * 3600e3;
const at = (day, hh, mm) => Date.parse(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);

const ALL = { stockRangePos: 0.9, stockLtp: 105, stockVwap: 102, ltp: 12, vwap: 11, volRatio: 3, chgPct: 20, oiChgPct: 25, breadth: 0.7, banned: false, event: { id: 'B02' }, otmPct: 1, daysToExpiry: 15 };

(async () => {
  console.log('btst\n');
  /* judge */
  let j = B.judge({ ...ALL, type: 'CE' });
  ok(j.side === 'CALL' && j.passes === 7 && j.score === 10 && j.dir === '+', 'CE with all 7 rules true → CALL, score 10, +');
  j = B.judge({ ...ALL, type: 'CE', oiChgPct: null });
  ok(j.side === 'WAIT' && j.passes === 6 && j.unknown === 1 && j.checks.oi === null, 'one rule without data (OI) → null, not a pass → WAIT (never a guess)');
  j = B.judge({ ...ALL, type: 'PE', stockRangePos: 0.1, stockLtp: 98, stockVwap: 102, breadth: 0.3 });
  ok(j.side === 'PUT' && j.dir === '−' && j.passes === 7, 'PE mirror: stock near the low, below VWAP, weak breadth, PE premium + OI up → PUT, −');
  j = B.judge({ ...ALL, type: 'CE', event: { id: 'B02', lean: '-' } });
  ok(j.checks.event === false && j.side === 'WAIT', 'an event leaning − fails rule 7 for a CE (no CALL against the lean)');
  j = B.judge({ ...ALL, type: 'CE', event: null });
  ok(j.checks.event === true && j.passes === 7 && j.side === 'CALL', '05-10 fix: no scheduled event tonight → nothing against the trade → rule 7 passes (was: false → WAIT on every normal night)');
  /* measured filters (BTST deep research, 554 days): 5+ sessions to expiry, ATM to 3% OTM; trades shown, not blocking */
  j = B.judge({ ...ALL, type: 'CE', daysToExpiry: 4 });
  ok(j.passes === 7 && j.side === 'WAIT' && j.fit.dte === false && /4 session/.test(j.fitWhy), '7/7 but only 4 sessions to expiry → WAIT, reason shown');
  j = B.judge({ ...ALL, type: 'CE', otmPct: 4.2 });
  ok(j.side === 'WAIT' && j.fit.strike === false && /4.2% OTM/.test(j.fitWhy), '7/7 but strike 4.2% OTM → WAIT');
  j = B.judge({ ...ALL, type: 'PE', stockRangePos: 0.1, stockLtp: 98, stockVwap: 102, breadth: 0.3, otmPct: -3.5 });
  ok(j.side === 'WAIT' && j.fit.strike === false && /3.5% ITM/.test(j.fitWhy), '7/7 PUT but 3.5% ITM → WAIT');
  j = B.judge({ ...ALL, type: 'CE', otmPct: 0, daysToExpiry: 5, trades: 400 });
  ok(j.side === 'CALL' && j.fit.trades === false && /400 trades/.test(j.fitWhy), 'ATM, exactly 5 sessions left → CALL; 400 trades is shown but does not block');
  j = B.judge({ ...ALL, type: 'CE', daysToExpiry: null });
  ok(j.side === 'WAIT' && j.fit.dte === null, 'days to expiry unknown → WAIT (never a guess)');
  ok(/next session's open/.test(B.SELL_AT) && B.DEFAULTS.minDte === 5 && B.DEFAULTS.otmMax === 3 && B.DEFAULTS.minTrades === 1000, 'sell-at-open reminder and the measured defaults are exported');
  ok(B.nextSession('2026-10-01', ['2026-10-02']) === '2026-10-05' && B.nextSession('2026-11-23', ['2026-11-24']) === '2026-11-25', 'next session skips holidays and weekends (01-10 → 05-10)');
  ok(B.tradingDaysLeft('2026-10-16', '2026-10-27', ['2026-10-20']) === 6, 'trading days to the 27-10 expiry from 16-10 = 6 (Dussehra skipped)');

  /* scan over a fake ema-cross */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'btst-'));
  const DAY = '2026-10-06';
  const items = new Map();
  const quotes = { NSE_EQ: {}, NSE_FNO: {} };
  const pastBars = (vPerDay) => ['2026-10-01', '2026-10-05'].flatMap((d) => [{ t: at(d, 9, 15), c: 10, v: vPerDay / 2, day: d }, { t: at(d, 9, 20), c: 10, v: vPerDay / 2, day: d }]);
  for (let i = 0; i < 25; i++) {
    const sym = i === 0 ? 'HDFCBANK' : i === 1 ? 'BAJFINANCE' : 'S' + i;
    const id = String(1000 + i);
    items.set('S:' + sym, { key: 'S:' + sym, kind: 'STOCK', sym, securityId: id, segment: 'NSE_EQ', ltp: null, prevClose: null, cand: new Map(), past: [] });
    const upDay = i < 18;
    quotes.NSE_EQ[id] = { last_price: upDay ? 109 : 91, ohlc: { close: 100, high: 110, low: 90 }, atp: 100, volume: 1e6 };
  }
  const addC = (sym, type, strike, sid, q, pastV) => {
    const key = `${sym}|${type}|${strike}|2026-10-27`;
    items.set(key, { key, kind: type, type, sym, strike, expiry: '2026-10-27', securityId: sid, segment: 'NSE_FNO', ltp: q.last_price, prevClose: q.ohlc.close, cand: new Map(), past: pastBars(pastV), cumEnd: null, snap: null });
    quotes.NSE_FNO[sid] = q; return key;
  };
  const kGood = addC('HDFCBANK', 'CE', 110, '9001', { last_price: 12, ohlc: { close: 10, high: 12.5, low: 9 }, atp: 11, volume: 30000, oi: 5000 }, 10000);
  const kLean = addC('BAJFINANCE', 'CE', 105, '9002', { last_price: 12, ohlc: { close: 10, high: 12.5, low: 9 }, atp: 11, volume: 30000, oi: 5000 }, 10000);
  const kNoPast = addC('HDFCBANK', 'CE', 112, '9003', { last_price: 8, ohlc: { close: 7, high: 8.2, low: 6 }, atp: 7.5, volume: 20000, oi: 3000 }, 0);
  const kItm = addC('HDFCBANK', 'CE', 100, '9005', { last_price: 12, ohlc: { close: 10, high: 12.5, low: 9 }, atp: 11, volume: 30000, oi: 5000 }, 10000);
  const kIlliq = addC('HDFCBANK', 'PE', 90, '9004', { last_price: 0.5, ohlc: { close: 0.6, high: 0.7, low: 0.4 }, atp: 0.5, volume: 10, oi: 100 }, 1000);
  fs.writeFileSync(path.join(dir, 'oi-2026-10-05.json'), JSON.stringify({ at: 'x', oi: { [kGood]: 4000, [kLean]: 4000, [kNoPast]: 2900, [kItm]: 4000 } }));
  const EX = { S: { items } };
  const feed = { take: (seg, ids) => { const out = {}, need = []; for (const id of ids) (quotes[seg] && quotes[seg][id] ? (out[id] = quotes[seg][id]) : need.push(id)); return { out, need }; } };
  let T = at(DAY, 14, 45); const sent = [];
  const X = B({ get() {}, post() {} }, { EX, dir, now: () => T, noTimer: true, futOi: async () => ({ ok: false, error: 'not read in this test', map: new Map() }), feeds: () => [['dhan', feed]], notify: (t) => sent.push(t),
                banList: async () => ({ ok: true, symbols: ['S24'] }), cfgFile: path.join(__dirname, '..', 'config', 'btst-events.json') });
  await X.scan();
  const row = (k) => X.S.rows.find((r) => r.key === k);
  ok(X.S.breadth.known === 25 && X.S.breadth.share === 0.72, 'breadth: 18 of 25 stocks up = 0.72');
  const g = row(kGood);
  ok(g.vwap === 11 && g.stockVwap === 100 && g.stockRangePos === 0.95, 'VWAP = the feed\'s average traded price (contract and stock); range position of the stock 0.95');
  ok(g.volRatio === 3 && g.avgVolume === 10000, 'volume ratio vs the past sessions on disk: 30000 / 10000 = 3');
  ok(g.oiChgPct === 25 && /previous session 2026-10-05/.test(X.S.notes.join(' ')), 'OI change vs the previous session\'s 15:25 snapshot: 4000 → 5000 = +25%');
  ok(g.event && g.event.id === 'B02' && g.side === 'CALL' && g.passes === 7 && g.moneyness === 'ATM' && g.otmPct === 0.92 && g.daysToExpiry === 14, 'HDFCBANK 110 CE on 06-10 (RBI night, B02): 7/7, 0.92% OTM, 14 sessions left (Dussehra skipped) → CALL');
  ok(row(kItm).passes === 7 && row(kItm).side === 'WAIT' && /ITM/.test(row(kItm).fitWhy) && X.S.counts.sevenButFilter >= 1, 'HDFCBANK 100 CE: 7/7 but 8.26% ITM → WAIT with the reason; counted as "7/7 but filter"');
  ok(X.S.notes[0] === B.SELL_AT && /5\+ sessions/.test(X.S.notes[1]), 'the notes start with the sell-at-open reminder and the measured filters');
  ok(row(kLean).side === 'WAIT' && row(kLean).checks.event === false, 'BAJFINANCE CE on the RBI night: B02 leans − for NBFCs → rule 7 fails → WAIT');
  ok(row(kNoPast).volRatio === null && row(kNoPast).checks.volume === null && row(kNoPast).side === 'WAIT', 'no past volume on disk → volume rule null → WAIT');
  ok(row(kIlliq).liquid === false && !X.view({}).rows.some((r) => r.key === kIlliq), 'a ₹0.5 premium / 10-share contract is marked illiquid and hidden by default');
  ok(X.S.rows[0].key === kGood, 'ranking: CALL/PUT first, then rules passed');
  ok(fs.existsSync(path.join(dir, `oi-first-${DAY}.json`)) === false, 'fewer than 50 OI values → no "first snapshot" file (a partial feed never becomes the reference)');
  ok(!fs.existsSync(path.join(dir, `picks-${DAY}.json`)) && sent.length === 0, 'before 15:05: preview only — nothing saved, nothing sent');

  T = at(DAY, 15, 6); await X.scan();
  const P = JSON.parse(fs.readFileSync(path.join(dir, `picks-${DAY}.json`), 'utf8'));
  ok(P.exitDay === '2026-10-07' && P.picks.some((p) => p.key === kGood && p.side === 'CALL'), 'at 15:05 the pick is saved: exit session 07-10, HDFCBANK 110 CE CALL');
  ok(P.sellAt === B.SELL_AT && P.picks.find((p) => p.key === kGood).otmPct === 0.92, 'the saved pick carries the sell-at-open line and the strike distance');
  ok(sent.length === 1 && /Alert only — no order/.test(sent[0]) && /next session's open/.test(sent[0]) && /14 sessions left/.test(sent[0]), 'one alert at the pick: sessions left, sell at the open, alert only');
  T = at(DAY, 15, 7); await X.scan();
  ok(sent.length === 1, 'the next scans the same day do not alert again');

  /* next session: outcome */
  T = at('2026-10-07', 9, 21); items.get(kGood).ltp = 15;
  X.outcome();
  const P2 = JSON.parse(fs.readFileSync(path.join(dir, `picks-${DAY}.json`), 'utf8'));
  ok(P2.outcome['09:20'] && P2.outcome['09:20'][kGood].pct === 25 && !P2.outcome['09:45'], 'next session 09:20: the pick\'s gap is recorded (12 → 15 = +25%); 09:45 not yet');

  /* scale: 2940 contracts */
  const big = new Map(items); const bq = { NSE_EQ: quotes.NSE_EQ, NSE_FNO: { ...quotes.NSE_FNO } };
  for (let i = 0; i < 2940; i++) { const sid = String(20000 + i), key = `S${i % 25}|CE|${i}|2026-10-27`; big.set(key, { key, kind: 'CE', type: 'CE', sym: 'S' + (i % 25), strike: 100 + (i % 20), expiry: '2026-10-27', securityId: sid, segment: 'NSE_FNO', ltp: 5, prevClose: 4, cand: new Map(), past: pastBars(1000) }); bq.NSE_FNO[sid] = { last_price: 5, ohlc: { close: 4, high: 6, low: 3 }, atp: 4.5, volume: 2000, oi: 100 + i }; }
  const feed2 = { take: (seg, ids) => { const out = {}, need = []; for (const id of ids) (bq[seg] && bq[seg][id] ? (out[id] = bq[seg][id]) : need.push(id)); return { out, need }; } };
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'btst2-'));
  T = at('2026-10-08', 9, 21);
  const Y = B(null, { EX: { S: { items: big } }, dir: dir2, now: () => T, noTimer: true, futOi: async () => ({ ok: false, error: 'not read in this test', map: new Map() }), feeds: () => [['dhan', feed2]], cfgFile: path.join(__dirname, '..', 'config', 'btst-events.json') });
  const t0 = Date.now(); await Y.scan(); const ms = Date.now() - t0;
  ok(Y.S.counts.contracts === 2945 && ms < 3000, `2940+ contracts scanned in ${ms} ms (< 3 s)`);
  ok(fs.existsSync(path.join(dir2, 'oi-first-2026-10-08.json')), 'with a full feed, today\'s first OI snapshot is written (the reference when no previous session was saved)');

  const src = fs.readFileSync(path.join(__dirname, '..', 'btst.js'), 'utf8');
  ok(!/placeOrder|place_order|\/orders|PlaceOrder|place-guarded/i.test(src), 'no order code in btst.js (alert only)');
  console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
