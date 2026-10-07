'use strict';
/**
 * stock-options + stock-moments — the per-stock option structure and the
 * line-by-line moment.
 * Run: node test/stock-options.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 *
 * docs/155. The rules under test are the ones that make the structure honest:
 * every indicator names its source; null never becomes zero; a delta needs two
 * records from the same day; a moment needs price, volume AND the stock's own
 * options, and says UNEXPLAINED when no catalyst exists rather than inventing one.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SO = require(path.join(ROOT, 'stock-options.js'));
const SM = require(path.join(ROOT, 'stock-moments.js'));
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('stock-options + stock-moments\n');

(async () => {

const row = (k, spot, ce, pe, civ, piv) => ({ strike_price: k, underlying_spot_price: spot,
  call_options: { market_data: { ltp: 5, oi: ce.oi, prev_oi: ce.prev, volume: ce.vol }, option_greeks: { iv: civ } },
  put_options:  { market_data: { ltp: 5, oi: pe.oi, prev_oi: pe.prev, volume: pe.vol }, option_greeks: { iv: piv } } });
const T0 = Date.UTC(2026, 8, 15, 5, 0, 0);   // 10:30 IST
const chain = { ok: true, expiry: '2026-09-29', rows: [
  row(1200, 1239, { oi: 1000, prev: 900, vol: 100 }, { oi: 4000, prev: 4100, vol: 300 }, 22, 26),
  row(1240, 1239, { oi: 2000, prev: 1800, vol: 500 }, { oi: 2500, prev: 2400, vol: 400 }, 24.4, 24.8),
  row(1300, 1239, { oi: 15090000, prev: 13858500, vol: 13205000 }, { oi: 3000, prev: 3000, vol: 50 }, 24.41, 25),
] };

console.log('  §1 — every indicator names its source');
const rec = SO.buildRecord('RELIANCE', chain, null, { now: T0, master: { sector: 'Oil', lot_size_current: '500', fo_ban_today: 'N' } });
ok(rec.ok && rec.strikes.length === 3, 'a chain becomes a record with its strikes');
ok(Object.values(rec.ind).every((x) => typeof x.src === 'string' && x.src.length > 5), 'every indicator carries a `src` string');
ok(rec.ind.spot.v === 1239 && /underlying_spot_price/.test(rec.ind.spot.src), 'spot comes from the chain row and says so');
ok(rec.ind.atmStrike.v === 1240, 'ATM is the listed strike nearest the spot (1240 for 1239), not the middle row');
ok(rec.ind.atmIv.v === 24.6, 'ATM IV is the mean of call and put IV at that strike');
ok(rec.ind.pcrOi.v === Math.round(((4000 + 2500 + 3000) / (1000 + 2000 + 15090000)) * 100) / 100, 'PCR(OI) is total put OI over total call OI');
ok(rec.ind.ceOiChgDay.v === (1000 - 900) + (2000 - 1800) + (15090000 - 13858500), 'day OI change uses the vendor prev_oi, summed');
ok(typeof rec.ind.maxPain.v === 'number' && /argmin/.test(rec.ind.maxPain.src), 'max pain is computed and its formula is named');
ok(rec.master.lot === 500 && rec.master.banToday === false && /stock_master/.test(rec.master.src), 'master context is attached with its source');
ok(rec.delta === null, 'the first record of the day has no delta — there is nothing to compare');

console.log('\n  §2 — null is not zero');
{
  const c2 = { ok: true, expiry: '2026-09-29', rows: [row(1200, null, { oi: null, prev: null, vol: null }, { oi: null, prev: null, vol: null }, null, null)] };
  const r = SO.buildRecord('X', c2, null, { now: T0 });
  ok(r.ind.ceOi.v === null && r.ind.pcrOi.v === null && r.ind.atmStrike.v === null && r.ind.maxPain.v === null,
    'all-null OI gives null totals, null PCR, no ATM without a spot, and no max pain — never 0');
  const c3 = { ok: true, expiry: '2026-09-29', rows: [row(1200, 1210, { oi: 0, prev: 0, vol: 0 }, { oi: 0, prev: 0, vol: 0 }, 20, 20)] };
  const r3 = SO.buildRecord('Y', c3, null, { now: T0 });
  ok(r3.ind.ceOi.v === 0 && r3.ind.pcrOi.v === null, 'a real 0 OI is kept as 0, and a PCR over zero call OI is null, not Infinity');
}

console.log('\n  §3 — deltas need two records from the same day');
const chain2 = { ...chain, rows: chain.rows.map((r) => ({ ...r, call_options: { ...r.call_options, market_data: { ...r.call_options.market_data, oi: r.call_options.market_data.oi * 1.2, volume: r.call_options.market_data.volume * 2 } } })) };
const rec2 = SO.buildRecord('RELIANCE', chain2, rec, { now: T0 + 15 * 60e3 });
ok(rec2.delta && rec2.delta.ceOiPct === 20 && /15 min earlier/.test(rec2.delta.src), 'the second record carries ΔOI +20% and names the interval');
const recNextDay = SO.buildRecord('RELIANCE', chain2, rec, { now: T0 + 24 * 3600e3 });
ok(recNextDay.delta === null, 'a previous record from another day gives no delta');

console.log('\n  §4 — the store sweeps in bounded batches and keeps the last good record');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'so-'));
  let calls = 0;
  const fake = { getFull: async (s) => { calls++; return s === 'BAD' ? { ok: false, reason: 'HTTP_503', rows: [] } : chain; } };
  const uni = new Map([['A', { s: 'A', f: 1 }], ['B', { s: 'B', f: 1 }], ['BAD', { s: 'BAD', f: 1 }], ['NOTFO', { s: 'NOTFO', f: 0 }]]);
  let t = T0; const st = new SO.StockOptionsStore({ chain: fake, universe: uni, dir: tmp, perTick: 2, now: () => t });
  const t1 = await st.tick();
  ok(t1.processed === 2 && t1.remaining === 1 && calls === 2, 'a tick processes `perTick` symbols and leaves the rest queued; non-F&O symbols are never swept');
  t += 60e3; const t2 = await st.tick();
  ok(t2.processed === 1 && st.latest.get('BAD').ok === false && st.latest.get('BAD').reason === 'HTTP_503', 'a failed chain is recorded as a failure with its reason');
  t += 60e3; await st.tick();
  ok(st.status().sweeps === 1 && st.status().lastSweepMs > 0, 'completing the queue counts one sweep and times it');
  const lines = fs.readFileSync(path.join(tmp, `${SO.istDate(T0)}.jsonl`), 'utf8').trim().split('\n');
  /* Four lines, not three: tick 1 wrote A and B, tick 2 wrote nothing (BAD
     failed), and tick 3 began the NEXT sweep and wrote A and B again. The first
     version of this assertion expected 3 and was wrong about the fixture, not
     about the store. */
  ok(lines.length === 4 && !JSON.parse(lines[0]).master && Array.isArray(JSON.parse(lines[0]).strikes[0]),
    'each good record is appended as one JSON line, without the master lookup, with strikes as compact arrays');
  await st.refresh('BAD'); // fails again
  st.chain.getFull = async () => chain; await st.refresh('BAD'); // now good
  st.chain.getFull = async () => ({ ok: false, reason: 'HTTP_429', rows: [] }); await st.refresh('BAD');
  const b = st.latest.get('BAD');
  ok(b.ok === true && b.lastAttemptFailed === 'HTTP_429', 'a later failure does NOT erase the last good record — it is noted beside it');
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log('\n  §5 — a moment is three measured things, or it is not a moment');
{
  const quote = { changePct: -4.2, volumeRatio: 2.1, marketState: 'REGULAR', at: new Date(T0).toISOString() };
  const m = SM.assess({ symbol: 'RELIANCE', record: rec2, quote, catalysts: [], now: T0 + 16 * 60e3 });
  ok(m.verdict === 'MOMENT' && m.lines.filter((l) => l.status === 'HIT').length === 3, 'price −4.2%, volume 2.1×, ΔOI +20% → MOMENT with three HIT lines');
  ok(m.lines.every((l) => typeof l.src === 'string' && l.rule), 'every line names its source and its rule');
  const cat = m.lines.find((l) => l.kind === 'catalyst');
  ok(cat.status === 'NONE' && /UNEXPLAINED/.test(cat.measured), 'with no catalyst the moment says UNEXPLAINED — it does not invent a reason');
  ok(m.explained === false && m.catalystTier === null, 'and `explained` is false');
}
{
  const quote = { changePct: -4.2, volumeRatio: 2.1, at: new Date(T0).toISOString() };
  const cats = [{ id: 'nsefiling:1', symbols: ['RELIANCE'], eventType: 'ORDER / DEAL', title: 'RELIANCE — Bagging/Receiving of orders/contracts', tier: 'A1', source: 'NSE corporate announcements', at: new Date(T0 - 3600e3).toISOString() }];
  const m = SM.assess({ symbol: 'RELIANCE', record: rec2, quote, catalysts: cats, now: T0 + 16 * 60e3 });
  ok(m.explained && m.catalystTier === 'A1' && m.lines.find((l) => l.kind === 'catalyst').status === 'FOUND', 'a filing inside the window is attached as the catalyst line, with tier A1');
  const stale = SM.assess({ symbol: 'RELIANCE', record: rec2, quote, catalysts: [{ ...cats[0], at: new Date(T0 - 48 * 3600e3).toISOString() }], now: T0 });
  ok(!stale.explained, 'a catalyst outside the 24h window does not count');
}
{
  const m = SM.assess({ symbol: 'RELIANCE', record: rec, quote: { changePct: -4.2, volumeRatio: 2.1, at: new Date(T0).toISOString() }, catalysts: [], now: T0 });
  ok(m.verdict === 'WATCH_UNCONFIRMED' && m.lines.find((l) => l.kind === 'options').status === 'UNEVALUABLE',
    'price and volume moved but the options have only one record → WATCH_UNCONFIRMED, not MOMENT and not NONE');
  const q0 = SM.assess({ symbol: 'RELIANCE', record: rec2, quote: null, catalysts: [], now: T0 });
  ok(q0.verdict === 'UNEVALUABLE', 'no quote at all → UNEVALUABLE');
  const flat = SM.assess({ symbol: 'RELIANCE', record: rec2, quote: { changePct: 0.4, volumeRatio: 0.8, at: new Date(T0).toISOString() }, catalysts: [], now: T0 });
  ok(flat.verdict === 'NONE', 'a quiet stock is NONE');
}
{
  const records = new Map([['RELIANCE', rec2]]); const quotes = new Map([['RELIANCE', { changePct: -4.2, volumeRatio: 2.1, at: new Date(T0).toISOString() }], ['TCS', { changePct: 0.1, volumeRatio: 0.9, at: new Date(T0).toISOString() }]]);
  const all = SM.assessAll({ records, quotes, candidates: [], now: T0 + 16 * 60e3 });
  ok(all.length === 2 && all[0].symbol === 'RELIANCE' && all[0].verdict === 'MOMENT' && all[1].verdict === 'NONE', 'assessAll ranks MOMENT first');
}
console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
