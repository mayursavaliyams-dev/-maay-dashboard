'use strict';
/* @test:regression @test:unit @test:integration @test:failure @test:performance — new module (29-09-2026): contract tests, no characterization (nothing prior to pin) */
/* option-strategy: ORB + EMA 9/21/50/200 + Supertrend(10,3) + 2X, on top of option-orb.
   Simulated clock, fake Dhan history (past sessions) and fake live quotes. */
const assert = require('assert'); const path = require('path'); const os = require('os'); const fs = require('fs');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const DAY = '2026-10-01';                                  // Thursday; past sessions 28, 29, 30 Sep
const at = (d, hh, mm, ss = 0) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`);
let clock = at(DAY, 8, 0); const realNow = Date.now; Date.now = () => clock;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TA = require('../ta.js');

const STOCKS = ['AAA', 'BBB'];
const ids = new Map(), byId = new Map(); let next = 70000;
const optId = (sym, exp, k, type) => { const key = `${sym}|${exp}|${k}|${type}`; if (!ids.has(key)) { ids.set(key, String(next)); byId.set(String(next), { sym, exp, k, type }); next++; } return ids.get(key); };
const PAST = ['2026-09-28', '2026-09-29', '2026-09-30'];
/* 1-min premium / stock value at time t for a contract */
function model(c, t) {
  const d = new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10);
  if (!c) return null;
  if (c.stock) {                                                   // AAA trending up, BBB trending down
    const f = (t - at(PAST[0], 9, 15)) / (at(DAY, 9, 15) - at(PAST[0], 9, 15));   // 0 → 1 at today's open
    return { p: Math.round((c.stock === 'AAA' ? 990 + 10 * f : 1010 - 10 * f) * 100) / 100, v: 1000 };
  }
  const hot = c.sym === 'AAA' && c.k === 1000 && c.type === 'CE';
  const young = c.sym === 'AAA' && c.k === 990 && c.type === 'CE';
  if (young && d < '2026-09-30') return null;                      // listed recently: only one past session
  if (d < DAY) return { p: 20 + Math.sin(t / 7e5) * 0.1, v: 100 };
  const m = (t - at(DAY, 9, 15)) / 60e3;
  if (!hot && !young) return { p: 20, v: 100 };
  if (m < 3) return { p: 20, v: 100, hi: 20.5, lo: 19.5 };
  if (m < 6) return { p: 20.2, v: 100 };
  if (m < 9) return { p: 23, v: 1000 };
  if (m < 12) return { p: 24.5, v: 400 };
  return { p: 24, v: 100 };
}
const rowsFor = (c, from, to) => {
  const out = [];
  for (const d of PAST.concat([DAY])) {
    if (d < from || d > to) continue;
    for (let t = at(d, 9, 15); t < at(d, 15, 30); t += 60e3) {
      if (d === DAY && t + 60e3 > clock) break;
      const x = model(c, t); if (!x) continue;
      out.push({ ts: t, day: d, open: x.p, high: x.hi ?? x.p + 0.05, low: x.lo ?? x.p - 0.05, close: x.p, volume: x.v });
    }
  }
  return out;
};
const calls = { intraday: 0 };
const hist = {
  resolve: (s) => (STOCKS.includes(s) ? { securityId: String(1000 + STOCKS.indexOf(s)), segment: 'NSE_EQ' } : null),
  expiries: () => ['2026-10-27'],
  strikes: () => { const a = []; for (let k = 950; k <= 1050; k += 10) a.push(k); return a; },
  resolveOption: (sym, o) => ({ securityId: optId(sym, o.expiry, o.strike, o.type), segment: 'NSE_FNO', instrument: 'OPTSTK', lot: 500 }),
  intraday: async (idObj, { from, to }) => {
    calls.intraday++; await sleep(1);
    const sid = idObj.securityId;
    if (Number(sid) < 2000) return rowsFor({ stock: STOCKS[Number(sid) - 1000] }, from, to);
    return rowsFor(byId.get(String(sid)), from, to);
  },
};
/* live quotes: the day's cumulative volume and the day high/low, from the same model */
const quoteBatch = async (seg, list) => {
  const o = {};
  for (const id of list) {
    const c = Number(id) < 2000 ? { stock: STOCKS[Number(id) - 1000] } : byId.get(String(id));
    const x = model(c, clock); if (!x) continue;
    let cum = 0, hi = -Infinity, lo = Infinity;
    for (let t = at(DAY, 9, 15); t <= clock; t += 60e3) { const y = model(c, t); if (!y) continue; cum += y.v * Math.min(1, (clock - t) / 60e3); hi = Math.max(hi, y.hi ?? y.p); lo = Math.min(lo, y.lo ?? y.p); }
    o[id] = { last_price: x.p, volume: Math.round(cum), ohlc: { high: hi, low: lo, close: 20 }, depth: { buy: [{ price: x.p - 0.05 }], sell: [{ price: x.p + 0.05 }] }, oi: 1000 };
  }
  return o;
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ostr-'));
const routes = {}; const app = { get: (p, f) => (routes['GET ' + p] = f), post: (p, f) => (routes['POST ' + p] = f) };
const call = (m, p, body) => new Promise((res) => routes[`${m} ${p}`]({ query: {}, body, socket: { remoteAddress: '127.0.0.1' } }, { json: res, status: () => ({ json: res }) }));
const notes = [];

(async () => {
  console.log('option-strategy\n');
  const orb = require('../option-orb.js')(app, { dir, universe: () => STOCKS, quoteBatch, hist, noTimer: true, isLoopback: () => true });
  orb.SET.indices = false;
  const strat = require('../option-strategy.js')(app, { orb, dir, noTimer: true, isLoopback: () => true, notify: (t) => notes.push(t) });
  /* 09:14: contracts picked; warm-up reads 3 past sessions per contract and per stock */
  clock = at(DAY, 9, 14, 10); await orb.tick(); await strat.tick();
  ok(strat.W.stockHist.size === 2 && strat.W.done <= 20, `the 2 stocks are warmed in the first batch, before the contracts (their trend gates every option signal; ${strat.W.queue.length} contracts still queued)`);
  for (let k = 0; k < 5 && strat.W.queue.length; k++) await strat.runJobs(DAY);
  { const I = strat._internals; const vb = []; for (let k = 0; k < 30; k++) vb.push({ t: k, o: 1, h: 1, l: 1, c: 1, v: k === 25 ? null : 100 });
    const ind = I.indicators(vb, { ...strat.SET }); ok(ind.volAvg[27] === 100 && ind.volAvg[26] === 100, 'one candle of unknown volume (after a restart) does not blank the 20-candle volume average'); }
  ok(strat.W.hist.size === orb.S.legs.size && strat.W.stockHist.size === 2, `warm-up: ${strat.W.hist.size} contracts + 2 stocks from past sessions`);
  const hotKey = [...orb.S.legs.values()].find((l) => l.sym === 'AAA' && l.strike === 1000 && l.type === 'CE').key;
  ok(strat.W.hist.get(hotKey).length === 375, '3 past sessions = 375 closed 3-min candles (EMA200 needs 200)');
  const callsBefore = calls.intraday;

  /* the live session */
  const run = async (to) => { while (clock < to) { clock += 2000; await orb.tick(); } await sleep(20); };
  await run(at(DAY, 9, 24, 4));
  const S = strat.S;
  const g = S.signals.find((x) => x.key === hotKey);
  ok(g && g.time === '09:24', 'AAA 1000 CE: all conditions on the 09:21–09:24 candle → signal at 09:24 (the first aligned candle)');
  ok(S.signals.filter((x) => x.symbol === 'AAA' && x.type === 'CE').length === 1, 'nothing earlier: the 09:18–09:21 candle was inside the ORB');
  ok(g.entry === 23 && g.x2 === 46 && g.sl === Math.max(g.ema50, 19.5) && g.sl < g.entry, `entry 23, 2X 46, SL = max(EMA50 ${g.ema50}, ORB low 19.5) = ${g.sl}`);
  ok(g.t1 === Math.round((g.entry + (g.entry - g.sl)) * 100) / 100 && g.lots === 2 && g.rsAt2x === 23000, `T1 ${g.t1} (1R); lots = min(2, floor(25000 / (23 × 500))) = 2; ₹ at 2X ${g.rsAt2x}`);
  ok(g.ema200 !== null && g.ema9 > g.ema21 && g.stock.close > g.stock.ema200, 'EMA200 known; EMA9 > EMA21; stock above its EMA200 (CE trend)');
  ok(g.score >= 1 && g.score <= 10 && g.star === true, `score ${g.score}/10 and ⭐ best for AAA CE`);
  ok(g.delaySec !== null && g.delaySec <= 3, `shown ${g.delaySec} s after the candle closed`);
  ok(notes.length === 1 && /AAA 1000 CE BUY 09:24/.test(notes[0]), 'one Telegram-style note for the signal');
  const young = [...orb.S.legs.values()].find((l) => l.sym === 'AAA' && l.strike === 990 && l.type === 'CE');
  ok(!S.signals.some((x) => x.key === young.key), 'a contract with one past session (125 candles): EMA200 unknown → NO signal, even though its premium broke out');
  ok(S.near.some((x) => x.key === young.key && x.missing.includes('ema200?')), '…and it is listed under "near" with ema200? as the missing piece');
  ok(!S.signals.some((x) => x.symbol === 'BBB'), 'BBB (flat premium, stock falling): no signal');
  await sleep(30);
  ok(g.confirm === 'confirmed' && calls.intraday > callsBefore, "background re-read of Dhan's exact candles: confirmed");
  /* both brokers busy during a confirmation: waits and asks again, never a final "failed" */
  { const real = hist.intraday; hist.intraday = async () => { throw Object.assign(new Error('Dhan refusing and Upstox budget used'), { code: 'DHAN_RESTING' }); };
    g.confirm = 'pending'; strat.S.confirmQ.push(g.key); await strat.runJobs(DAY);
    ok(g.confirm === 'waiting for broker' && strat.S.confirmLater.length === 1, 'brokers busy: the confirmation waits (asked again in a minute), not "confirm failed"');
    hist.intraday = real; clock += 61e3; await strat.tick(); await sleep(20);
    ok(g.confirm === 'confirmed' && strat.S.confirmLater.length === 0, 'a minute later: asked again and confirmed'); clock -= 61e3; }
  /* restart the same day: signals restored, an unconfirmed one asked again */
  { g.confirm = 'waiting for broker'; strat.saveSignals(); const nSig = strat.S.signals.length;
    delete require.cache[require.resolve('../option-strategy.js')];
    const s2 = require('../option-strategy.js')(null, { orb, dir, noTimer: true, isLoopback: () => true });
    await s2.tick(); await sleep(30);
    ok(s2.S.byKey.get(g.key).confirm !== 'cancelled', 'right after the restart (stock history not warmed yet) it is not cancelled');
    for (let k = 0; k < 5 && s2.W.queue.length; k++) await s2.runJobs(DAY);
    clock += 61e3; await s2.tick(); await sleep(30); clock -= 61e3;
    const g2 = s2.S.byKey.get(g.key);
    ok(s2.S.signals.length === nSig && g2 && g2.confirm === 'confirmed', `restart: ${nSig} signal(s) restored; the one waiting for the broker was checked again (${g2 && g2.confirm})`); }

  /* trailing stop from the Supertrend, then the outcome */
  await run(at(DAY, 9, 36, 4));
  ok(g.trail >= g.sl, `trail only rises (SL ${g.sl} → trail ${g.trail})`);
  ok(g.outcome && ['OPEN', 'TRAIL SL', 'SL'].includes(g.outcome.kind), `outcome tracked: ${g.outcome.kind} ${g.outcome.at}`);

  /* pure rule checks */
  const { checkBar, indicators } = strat._internals;
  const bars = strat.W.hist.get(hotKey).slice(); const I = indicators(bars, strat.SET);
  const ck = checkBar(bars, I, 50, { orb: { h: 99, l: 1 }, stockTrend: true }, strat.SET);
  ok(!ck.pass && ck.missing.includes('orb'), 'a close below the ORB high fails the ORB condition');
  const ck2 = checkBar(bars, I, 150, { orb: { h: 1, l: 0 }, stockTrend: true }, strat.SET);
  ok(!ck2.pass && ck2.unknown.includes('ema200'), 'bar 150 (fewer than 200 bars): EMA200 unknown → no pass');
  const ck3 = checkBar(bars, I, bars.length - 1, { orb: { h: 1, l: 0 }, stockTrend: false }, strat.SET);
  ok(ck3.missing.includes('stockTrend'), 'the stock disagreeing with the side blocks the signal');
  ok(TA.ema(bars.map((b) => b.c), 200)[bars.length - 1] === I.ema200[bars.length - 1], 'EMA200 equals ta.js on the same series');

  /* routes */
  const r1 = await call('GET', '/api/orb-scanner/strategy');
  ok(r1.ok && r1.signals.length >= 1 && r1.warm.warm === orb.S.legs.size, 'GET /api/orb-scanner/strategy: signals + warm-up status');
  const r2 = await new Promise((res) => routes['GET /api/orb-scanner/strategy/chart']({ query: { key: hotKey } }, { json: res }));
  ok(r2.ok && r2.bars.length === 250 && r2.bars[r2.bars.length - 1].length === 12, 'chart route: 250 bars with EMA9/21/50/200 and Supertrend');
  const r3 = await call('POST', '/api/orb-scanner/strategy/study', { days: 3 });
  ok(r3.ok && r3.result.variants.full && r3.result.variants.stockTrendOnly && r3.result.variants.tf5, 'study: full / stock-trend-only / 5-min variants');
  const r4 = await call('POST', '/api/orb-scanner/strategy/settings', { volX: 99 });
  ok(!r4.ok, 'settings: out-of-range value refused');

  /* next day: only the missing day is read */
  const c0 = calls.intraday;
  const strat2 = require('../option-strategy.js')(null, { orb, dir, noTimer: true });
  await strat2.warmOne('opt', hotKey, {}, { securityId: orb.S.legs.get(hotKey).securityId }, DAY);
  ok(calls.intraday === c0, 'warm cache reused (no broker call for a day already cached)');

  /* 2026-09-30: Upstox first for past candles; a Dhan 429 pauses the warm-up, never drops the item */
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ostr2-'));
  const up = { calls: 0, enabled: () => true, intraday1m: async (desc, from, to) => { up.calls++; if (desc.kind === 'option' && desc.type === 'PE') throw Object.assign(new Error('not mapped'), { code: 'UPSTOX_UNMAPPED' });
    const sid = desc.kind === 'option' ? optId(desc.symbol, desc.expiry, desc.strike, desc.type) : String(1000 + STOCKS.indexOf(desc.symbol));
    return (Number(sid) < 2000 ? rowsFor({ stock: desc.symbol }, from, to) : rowsFor(byId.get(String(sid)), from, to)); } };
  const orbX = require('../option-orb.js')(null, { dir: dir2, universe: () => STOCKS, quoteBatch, hist, noTimer: true });
  orbX.SET.indices = false;
  const sx = require('../option-strategy.js')(null, { orb: orbX, dir: dir2, noTimer: true, upstox: up });
  clock = at('2026-10-01', 9, 14, 10); await orbX.tick(); await sx.tick();
  for (let k = 0; k < 6 && sx.W.queue.length; k++) await sx.runJobs('2026-10-01');
  ok(sx.W.source.upstox >= 1 && up.calls >= 1 && sx.W.hist.size === orbX.S.legs.size, `Upstox served past candles first (${sx.W.source.upstox}); the rest fell back to Dhan (${sx.W.source.dhan})`);
  const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'ostr3-'));
  const orbY = require('../option-orb.js')(null, { dir: dir3, universe: () => STOCKS, quoteBatch, hist: { ...hist, intraday: async () => { throw new Error('/v2/charts/intraday 429: Too many requests'); } }, noTimer: true });
  orbY.SET.indices = false;
  const sy = require('../option-strategy.js')(null, { orb: orbY, dir: dir3, noTimer: true, upstox: null });
  await orbY.tick(); await sy.tick();
  const q0 = sy.W.queue.length;
  await sy.runJobs('2026-10-01');
  ok(sy.W.failed === 0 && sy.W.rateHits === 1 && sy.W.queue.length === q0 && sy.W.pauseUntil > Date.now(), 'Dhan 429: item put back, warm-up paused 2 min, nothing counted failed');
  await sy.runJobs('2026-10-01');
  ok(sy.W.rateHits === 1, 'no broker call while paused');
  Date.now = realNow; console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { Date.now = realNow; console.error(e); process.exit(1); });
