'use strict';
/* @test:unit @test:integration @test:failure @test:performance @test:memory-leak @test:regression — new module (29-09-2026): contract tests, no characterization (nothing prior to pin) */
/* ema-cross: EMA 9/21/50 new alignment on 5-min candles, simulated clock + fake Dhan history/quotes. */
const assert = require('assert'); const path = require('path'); const os = require('os'); const fs = require('fs');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const DAY = '2026-10-01';
const at = (d, hh, mm, ss = 0) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`);
let clock = at(DAY, 8, 0);
const realNow = Date.now; Date.now = () => clock;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OPEN = at(DAY, 9, 15);

/* price paths: every instrument falls into today (not aligned), then today AAA and its CE
   rise 1.5 a minute (a new alignment somewhere after the open); the PE never trades */
const path1 = (ts) => (ts < OPEN ? 1000 + (OPEN - ts) / 60e3 * 0.1 : 1000 + ((ts - OPEN) / 60e3) * 1.5);
const IDS = { AAA: '1000', 'AAA|CE': '5001', 'AAA|PE': '5002' };
const byId = { '1000': 'AAA', '5001': 'AAA|CE', '5002': 'AAA|PE' };
const calls = { intraday: 0, quote: 0 };
let failId = null, rateOnce = null;
function minuteRows(id, from, to) {
  const rows = []; if (byId[id] === 'AAA|PE') return rows;
  for (let d = Date.parse(from + 'T00:00:00Z'); d <= Date.parse(to + 'T00:00:00Z'); d += 86400e3) {
    const day = new Date(d).toISOString().slice(0, 10), wd = new Date(d).getUTCDay(); if (wd === 0 || wd === 6) continue;
    for (let t = at(day, 9, 15); t < at(day, 15, 30); t += 60e3) { if (t + 60e3 > clock) break; const p = path1(t); rows.push({ ts: t, open: p, high: p + 0.5, low: p - 0.5, close: p, volume: 10 }); }
  }
  return rows;
}
const mkHist = () => ({
  resolve: (s) => (s === 'AAA' ? { securityId: '1000', segment: 'NSE_EQ' } : null),
  resolveOption: (s, { strike, type }) => (s === 'AAA' && strike === 1000 ? { securityId: IDS['AAA|' + type], segment: 'NSE_FNO', instrument: 'OPTSTK' } : null),
  intraday: async (idObj, { from, to }) => { calls.intraday++; await sleep(1); if (idObj.securityId === failId) throw new Error('boom'); if (idObj.securityId === rateOnce) { rateOnce = null; throw new Error('/v2/charts/intraday 429: Too many requests on server from single user breaching rate limits'); } return minuteRows(idObj.securityId, from, to); },
});
const quoteBatch = async (seg, list) => {
  calls.quote++; const o = {};
  for (const id of list) {
    const m = Math.max(0, (clock - OPEN) / 60e3);
    if (byId[id] === 'AAA|PE') o[id] = { last_price: 50, volume: 0, ohlc: { close: 50 } };
    else o[id] = { last_price: path1(clock), volume: Math.round(m * 100), ohlc: { close: 1000 } };
  }
  return o;
};
const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exc-'));
const cfgFile = path.join(cfgDir, 'wl.json');
fs.writeFileSync(cfgFile, JSON.stringify({ expiry: '2026-10-27', lists: [{ list: '01 TEST', stocks: [{ symbol: 'AAA', strikes: [1000, 1010] }] }] }));
/* T77: the stock's FINAL 5-min bars come from the EMA scanner's door (C.finalAt on a CandleBuilder of exchange 1-min
   minutes read by `clock`) — here a real CandleBuilder fed from the same fake exchange */
const CND = require('../ema-scanner/candles.js'); const SCFG = require('../ema-scanner/config.js').load();
const finalSource = { finalAt: (sym, tf, b, T) => {
  if (sym !== 'AAA') return { state: 'WAIT', reason: 'NO FINAL SOURCE' };
  const B = new CND.CandleBuilder(SCFG, sym); B.upsert1m(minuteRows('1000', '2026-09-28',new Date(T + 5.5 * 3600e3).toISOString().slice(0, 10)), { settledBy: T });
  return CND.finalAt(B, tf, b, T);
} };
const mount = (dir, hist, upstox) => require('../ema-cross.js')(null, { dir, hist: hist || mkHist(), quoteBatch, cfgFile, noTimer: true, upstox: upstox === undefined ? null : upstox, finalSource });
const X = require('../ema-cross.js');

(async () => {
  console.log('ema-cross\n');
  /* ── pure ── */
  const closes = []; for (let i = 0; i < 150; i++) closes.push(200 - i * 0.5); for (let i = 0; i < 60; i++) closes.push(125 + i * 1.2);
  const cr = X.crossings(closes);
  ok(cr.out.length === 1, 'one new alignment in a fall-then-rise series');
  ok(cr.out[0].i > 150 && cr.e9[cr.out[0].i] > cr.e21[cr.out[0].i] && cr.e21[cr.out[0].i] > cr.e50[cr.out[0].i], 'at the crossing EMA9 > EMA21 > EMA50');
  ok(cr.out[0].what.length >= 1 && cr.out[0].what.every((w) => ['x921', 'x2150', 'p50'].includes(w)), `the part that flipped is named (${cr.out[0].what})`);
  const flat = X.crossings(new Array(120).fill(100));
  ok(flat.out.length === 0, 'flat prices: EMAs equal, never "aligned", no alert');
  const bars = X.to5m([{ ts: at(DAY, 9, 15), open: 1, high: 2, low: 0.5, close: 1.5 }, { ts: at(DAY, 9, 19), open: 1.5, high: 3, low: 1, close: 2.5 }, { ts: at(DAY, 9, 20), open: 2.5, high: 2.6, low: 2, close: 2.2 }, { ts: at(DAY, 8, 59), open: 9, high: 9, low: 9, close: 9 }]);
  ok(bars.length === 2 && bars[0].c === 2.5 && bars[0].h === 3 && bars[0].l === 0.5 && bars[1].c === 2.2, '1-min rows → 5-min candles 09:15-09:20, 09:20-09:25; pre-open ignored');

  /* ── live day from 08:00 ── */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exd-'));
  let ex = mount(dir);
  const run = async (to, step = 3000) => { while (clock < to) { clock += step; await ex.tick(); } await sleep(40); };
  await run(at(DAY, 8, 1));
  ok(ex.S.items.size === 3, '1 stock + its resolvable contracts (1000 CE / PE); 1010 not resolved');
  ok(ex.S.unresolved.includes('AAA 1010 CE') && ex.S.unresolved.includes('AAA 1010 PE'), 'unresolved contracts are listed, never guessed');
  await run(at(DAY, 8, 5));
  const s = ex.S.items.get('S:AAA'), ce = ex.S.items.get('AAA|CE|1000|2026-10-27'), pe = ex.S.items.get('AAA|PE|1000|2026-10-27');
  ok(s.past && s.past.length === 3 * 75, 'warm-up: 3 past sessions × 75 five-minute candles');
  ok(ex.W.queue.length === 0 && ex.W.done === 3, 'warm-up finished before the open (stock first)');
  ok(fs.existsSync(path.join(dir, 'warm', 'stock-1000.json')) && fs.existsSync(path.join(dir, 'warm', 'opt-5001.json')), 'history cached in the shared warm/ files');
  await run(at(DAY, 9, 20, 3));
  ok(s.cand.size === 1 && ex.S.closed.has(OPEN), 'first 5-min candle closed at 09:20');
  ok(s.state === false && ex.S.alerts.length === 0, 'still falling trend on the first candle: not aligned, no alert');
  await run(at(DAY, 11, 0, 9));          // T77: the 10:55-11:00 alignment is decided once FINAL (11:00:05 = close + 5 s lag), not at 11:00:01.5
  const aS = ex.S.alerts.filter((a) => a.key === 'S:AAA'), aC = ex.S.alerts.filter((a) => a.key === ce.key);
  /* T77: the stock on its FINAL bar; the CE has no exchange source intraday → its sampled candles never alert (was: 1 each) */
  ok(aS.length === 1 && aC.length === 0 && aS[0].final === true, 'exactly one alert for the stock, on a FINAL bar (a new alignment, then it stays aligned); none for the CE (sampled only)');
  ok(ex.S.final.heldProvisional >= 1, `the CE's sampled alignment is held, not emitted (heldProvisional ${ex.S.final.heldProvisional})`);
  ok(ex.S.alerts.every((a) => !a.fromHistory && a.list === '01 TEST'), 'live alerts, with the watchlist name');
  const a = aS[0];
  ok(a.ema9 > a.ema21 && a.ema21 > a.ema50 && a.close > a.ema50, `alert numbers obey the rule (close ${a.close}, EMA ${a.ema9}/${a.ema21}/${a.ema50})`);
  ok(/^\d\d:\d\d$/.test(a.time) && a.at % 300e3 === 0, `alert time is a 5-min candle close (${a.time})`);
  ok(pe.cand.size === 0 && !ex.S.alerts.some((x) => x.key === pe.key), 'PE never traded (volume 0): no candles, no alert');
  ok(pe.todayRead === true, 'PE with day volume 0 at its first price: nothing to read from the broker (not left waiting in a "hole")');
  ok(s.state === true && ex.S.alignedNow >= 2, 'aligned-now count');
  const v = ex.view();
  ok(v.alerts.length === 1 && v.alerts[0].ltp > 0 && v.alerts.every((x) => x.stillAligned === true), 'view: LTP now and "still aligned" added');
  ok(v.counts.stocks === 1 && v.counts.contracts === 2 && v.counts.unresolved === 2, 'view counts');
  const liveTime = a.time;
  /* 30-09 additions for ema-x: close listener, provider + last tick time on each candle */
  const heard = []; ex.onClose((b, d) => heard.push([b, d]));
  await run(at(DAY, 11, 10, 3));
  ok(heard.length === 2 && heard[0][0] === at(DAY, 11, 0) && heard[1][0] === at(DAY, 11, 5) && heard[0][1] === DAY, 'onClose: told once per closed 5-min bucket (11:00, 11:05), after the candles are final');
  const lastC = s.cand.get(at(DAY, 11, 5));
  ok(lastC && lastC.provider === 'dhan-rest' && lastC.lastTickAt > at(DAY, 11, 5) && lastC.lastTickAt < at(DAY, 11, 10), `a sampled candle records its provider (${lastC && lastC.provider}) and last tick time`);
  ok(typeof ex.seriesOf === 'function' && ex.seriesOf(s, DAY).length === s.past.length + s.cand.size, 'seriesOf exported: past sessions + today');

  /* ── restart the same day: alerts restored, not duplicated ── */
  ex.S.savedAt = 0; clock += 3000; await ex.tick();
  delete require.cache[require.resolve('../ema-cross.js')];
  ex = require('../ema-cross.js')(null, { dir, hist: mkHist(), quoteBatch, cfgFile, noTimer: true });
  clock += 3000; await ex.tick(); await sleep(60); clock += 3000; await ex.tick(); await sleep(60);
  ok(ex.S.alerts.length === 1, 'restart: the alert restored');
  await run(at(DAY, 11, 20, 3));
  ok(ex.S.alerts.length === 1 &&ex.S.items.get('S:AAA').todayRead === true, 'restart mid-day: today re-read from Dhan, the same alerts are not repeated');

  /* ── today's candles are saved; a restart restores them (no broker re-read) ── */
  ok(fs.existsSync(path.join(dir, `ema-cross-candles-${DAY}.json`)), 'today\'s closed candles saved to disk');
  delete require.cache[require.resolve('../ema-cross.js')];
  const ex3 = require('../ema-cross.js')(null, { dir, hist: mkHist(), quoteBatch, cfgFile, noTimer: true, upstox: null });
  const before3 = calls.intraday; clock += 3000; await ex3.tick(); await sleep(60);
  const s3 = ex3.S.items.get('S:AAA');
  { const rc = [...s3.cand.values()].find((c) => c.h > c.l); ok(!!rc && rc.o >= rc.l && rc.c <= rc.h, 'restart: restored candles keep open/high/low, not only the close'); }
  ok(s3.cand.size >= 20 && s3.todayRead === true && ex3.S.notes.some((x) => /restored today's candles/.test(x)), `restart: ${s3.cand.size} candles restored from disk, marked read`);
  ok(calls.intraday - before3 <= 3, 'restart: only the past-sessions cache is touched — no whole-day broker re-read');
  ok(ex3.S.notes.some((x) => /gap under 10 min — not re-read/.test(x)), 'restart within 10 min: no Upstox refill of 3000 instruments (its budget is kept for confirms)');

  /* ── late start in a fresh folder: the day's alignment found in Dhan's candles, marked history ── */
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'exd2-'));
  clock = at(DAY, 12, 0); ex = mount(dir2);
  await run(at(DAY, 12, 1)); await sleep(80); await run(at(DAY, 12, 2));
  const h = ex.S.alerts.filter((x) => x.key === 'S:AAA');
  ok(h.length === 1 && h[0].fromHistory === true && h[0].exact === true, 'late start: the earlier alignment is shown as history (exact Dhan candle)');
  ok(h[0].time === liveTime, `history and live agree on the candle (${h[0].time})`);

  /* ── failure: a history error never stops the module; 3 tries then left alone ── */
  const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'exd3-'));
  failId = '5001'; clock = at(DAY, 8, 30); ex = mount(dir3);
  for (let k = 0; k < 10; k++) { clock += 3000; await ex.tick(); await sleep(15); }
  const bad = ex.S.items.get('AAA|CE|1000|2026-10-27');
  ok(bad.warmFails === 3 && !bad.past && ex.W.failed === 3 && /boom/.test(ex.W.lastError), 'a failing contract: 3 tries, error shown, no alert (no history)');
  ok(ex.S.items.get('S:AAA').past !== null, 'the others still warmed');
  failId = null;

  /* ── evening cache: tomorrow's warm-up reads disk, not Dhan ── */
  const dir4 = fs.mkdtempSync(path.join(os.tmpdir(), 'exd4-'));
  clock = at(DAY, 16, 0); ex = mount(dir4);
  for (let k = 0; k < 3; k++) { clock += 3000; await ex.tick(); await sleep(30); }
  const c1 = JSON.parse(fs.readFileSync(path.join(dir4, 'warm', 'stock-1000.json'), 'utf8'));
  ok(ex.E.done === 3 && c1.lastDay === DAY && c1.rows.length === 3 * 375, 'evening: today added to the cache (3 sessions kept for tomorrow)');
  const before = calls.intraday; clock = at('2026-10-05', 8, 0); ex = mount(dir4);   // 02-10 is an NSE holiday: the next session is Monday 05-10
  for (let k = 0; k < 4; k++) { clock += 3000; await ex.tick(); await sleep(20); }
  ok(calls.intraday === before && ex.W.cache >= 2 && ex.S.items.get('S:AAA').past.length === 225, 'next morning: warm-up from the cache, no Dhan request');

  /* ── Dhan 429 (account rate limit): pause, re-queue, never counted as failed ── */
  const dir8 = fs.mkdtempSync(path.join(os.tmpdir(), 'exd8-'));
  rateOnce = '5001'; clock = at(DAY, 16, 0); ex = mount(dir8);
  for (let k = 0; k < 3; k++) { clock += 3000; await ex.tick(); await sleep(30); }
  ok(ex.E.lanes.dhan.rateHits === 1 && ex.E.failed === 0 && ex.E.queue.length >= 1 && ex.E.lanes.dhan.pauseUntil > clock, 'evening 429: the Dhan lane paused 2 min, instrument put back, not failed');
  clock += 121e3; for (let k = 0; k < 3; k++) { clock += 3000; await ex.tick(); await sleep(30); }
  ok(ex.E.queue.length === 0 && ex.E.done === 3 && ex.E.failed === 0, 'after the pause the rest is cached');
  rateOnce = '1000'; clock = at('2026-10-05', 8, 30); const dir9 = fs.mkdtempSync(path.join(os.tmpdir(), 'exd9-')); ex = mount(dir9);
  for (let k = 0; k < 4; k++) { clock += 3000; await ex.tick(); await sleep(30); }
  ok(ex.W.rateHits === 1 && ex.W.failed === 0 && ex.S.items.get('S:AAA').warmFails === 0, 'morning 429: paused, no failure counted');
  clock += 121e3; for (let k = 0; k < 4; k++) { clock += 3000; await ex.tick(); await sleep(30); }
  ok(ex.S.items.get('S:AAA').past !== null && ex.W.queue.length === 0, 'morning: warmed after the pause');

  /* ── evening with Upstox: two lanes share the queue; an instrument Upstox cannot map goes to Dhan ── */
  const upCalls = { n: 0 };
  const fakeUp = { enabled: () => true, intraday1m: async (desc, from, to) => {
    upCalls.n++; await sleep(1);
    if (desc.kind === 'option' && desc.type === 'PE') throw Object.assign(new Error('not in Upstox master'), { code: 'UPSTOX_UNMAPPED' });
    const id = desc.kind === 'equity' ? '1000' : IDS['AAA|' + desc.type];
    return minuteRows(id, from, to).map((r) => ({ ...r, day: from }));
  } };
  const dir10 = fs.mkdtempSync(path.join(os.tmpdir(), 'exd10-'));
  const dBefore = calls.intraday; clock = at(DAY, 16, 0); ex = mount(dir10, undefined, fakeUp);
  for (let k = 0; k < 4; k++) { clock += 3000; await ex.tick(); await sleep(40); }
  const src = (f) => JSON.parse(fs.readFileSync(path.join(dir10, 'warm', f), 'utf8'));
  ok(ex.E.done === 3 && ex.E.queue.length === 0 && ex.E.failed === 0, 'evening with 2 lanes: all 3 cached');
  ok(upCalls.n >= 1 && ex.E.lanes.upstox.done >= 1 && ex.E.lanes.dhan.done >= 1, `both lanes worked (upstox ${ex.E.lanes.upstox.done}, dhan ${ex.E.lanes.dhan.done})`);
  ok(src('opt-5002.json').src === 'dhan', 'the PE Upstox could not map was read from Dhan');
  ok(src('stock-1000.json').rows.length === 3 * 375 && calls.intraday > dBefore, 'Upstox rows land in the same cache shape (3 sessions)');
  const v10 = ex.view(); ok(v10.evening.upstox === true && v10.evening.lanes.upstox.done >= 1, 'view shows the Upstox lane');

  /* ── night (00:00–08:00): the previous session is cached; Monday night → Friday ── */
  const dir6 = fs.mkdtempSync(path.join(os.tmpdir(), 'exd6-'));
  clock = at('2026-10-02', 2, 0); ex = mount(dir6);
  for (let k = 0; k < 3; k++) { clock += 3000; await ex.tick(); await sleep(30); }
  const c6 = JSON.parse(fs.readFileSync(path.join(dir6, 'warm', 'stock-1000.json'), 'utf8'));
  ok(ex.E.day === DAY && c6.lastDay === DAY && ex.S.alerts.length === 0, 'night 02:00: the previous session (01-10) cached, no alert work');
  const dir7 = fs.mkdtempSync(path.join(os.tmpdir(), 'exd7-'));
  clock = at('2026-10-05', 1, 0); ex = mount(dir7);
  for (let k = 0; k < 3; k++) { clock += 3000; await ex.tick(); await sleep(30); }
  ok(ex.E.day === '2026-10-01', 'Monday night caches the last session (Friday 02-10 was an NSE holiday → Thursday 01-10)');

  /* ── performance: 3150 instruments evaluated on one candle ── */
  const big = { expiry: '2026-10-27', lists: [{ list: 'BIG', stocks: [] }] };
  for (let i = 0; i < 210; i++) big.lists[0].stocks.push({ symbol: 'S' + i, strikes: [1, 2, 3, 4, 5, 6, 7] });
  const bigCfg = path.join(cfgDir, 'big.json'); fs.writeFileSync(bigCfg, JSON.stringify(big));
  let nid = 1;
  const bh = { resolve: () => ({ securityId: String(nid++), segment: 'NSE_EQ' }), resolveOption: () => ({ securityId: String(nid++), segment: 'NSE_FNO', instrument: 'OPTSTK' }), intraday: async () => [] };
  clock = at(DAY, 10, 0);
  const B = require('../ema-cross.js')(null, { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'exd5-')), hist: bh, quoteBatch, cfgFile: bigCfg, noTimer: true });
  await B.tick();                                    // builds the 3150 instruments B.W.queue = []; B.W.qmap.clear();
  const past = []; for (let i = 0; i < 225; i++) past.push({ t: at('2026-09-30', 9, 15) + i * 300e3, o: 1, h: 1, l: 1, c: 100 - i * 0.1, day: '2026-09-30' });
  for (const it of B.S.items.values()) { it.past = past; it.liveFrom = OPEN; for (let k = 0; k < 5; k++) it.cand.set(OPEN + k * 300e3, { t: OPEN + k * 300e3, o: 1, h: 1, l: 1, c: 80 + k * 3 }); }
  const t0 = Date.now; Date.now = realNow; const T = realNow(); B.evaluate(OPEN + 4 * 300e3, DAY); const ms = realNow() - T; Date.now = t0;
  ok(B.S.items.size === 3150, '3150 instruments (210 stocks + 2940 contracts)');
  ok(ms < 2500, `one candle's evaluation for all 3150 in ${ms} ms (< 2500)`);

  /* ── memory: a new day clears the day's alerts and candles ── */
  /* T77: evaluate() is the provisional pass — its crosses are held (counted), not alerts */
  const heapN = B.S.final.heldProvisional;
  clock = at('2026-10-05', 8, 0); await B.tick();
  ok(heapN > 0 && B.S.final.heldProvisional === 0 && B.S.alerts.length === 0 && B.S.alertIds.size === 0 && [...B.S.items.values()].every((it) => it.cand.size === 0), `new day: ${heapN} held crosses, alerts and all candles released`);

  Date.now = realNow;
  console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { Date.now = realNow; console.error(e); process.exit(1); });
