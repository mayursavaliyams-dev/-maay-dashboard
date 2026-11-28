'use strict';
/**
 * ema-scanner (Step 2) — candles, indicators, verification helpers.
 * Run: node test/ema-scanner.test.js
 *
 * NEW MODULE: contract tests (unit + failure) instead of characterization — see
 * test/testing-rule.test.js "ONE HONEST AMENDMENT". Markers:
 *   @test:unit @test:integration @test:regression @test:performance
 *   @test:memory-leak @test:failure @test:rollback
 *
 * WHERE THE EXPECTED NUMBERS COME FROM
 *   - EMA / RSI: written out by hand, and Wilder's own published RSI example.
 *   - ATR, DMI/ADX, Supertrend, CHOP, EMA: test/fixtures/ema-scanner-pine-ref.json,
 *     produced by a SEPARATE Python implementation written from the Pine
 *     definitions. Two independent implementations agreeing is evidence; one
 *     implementation agreeing with itself is not. The real gate — our numbers vs
 *     tv.dhan.co on a live chart — is run by the owner with
 *     tools/ema-scanner-verify.js and is NOT claimed by this file.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log('  ✓ ' + m); };
const eq = (a, b, m) => ok(a === b, `${m} (${a} === ${b})`);
const near = (a, b, tol, m) => ok(a !== null && b !== null && Math.abs(a - b) <= tol, `${m} (${a} ≈ ${b})`);

const ROOT = path.join(__dirname, '..');
const CFGMOD = require(path.join(ROOT, 'ema-scanner', 'config.js'));
const C = require(path.join(ROOT, 'ema-scanner', 'candles.js'));
const I = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
const V = require(path.join(ROOT, 'ema-scanner', 'verify.js'));
const REF = require(path.join(__dirname, 'fixtures', 'ema-scanner-pine-ref.json'));

const RAW = JSON.parse(fs.readFileSync(CFGMOD.DEFAULT_FILE, 'utf8'));
const cfg = CFGMOD.validate(RAW);
const clone = () => JSON.parse(JSON.stringify(RAW));

/* IST wall clock → epoch ms */
const at = (day, hhmm, sec = 0) => Date.parse(`${day}T${hhmm}:00+05:30`) + sec * 1000;
/* A deterministic 1-min session: every minute from `from` to `to` (exclusive) */
function session(day, from = '09:15', to = '15:30', seed = 1, start = 100) {
  let s = seed, p = start;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const rows = [];
  for (let t = at(day, from); t < at(day, to); t += 60e3) {
    const o = p, c = Math.round((p + (rnd() - 0.49) * 0.8) * 100) / 100;
    const h = Math.round((Math.max(o, c) + rnd() * 0.3) * 100) / 100;
    const l = Math.round((Math.min(o, c) - rnd() * 0.3) * 100) / 100;
    rows.push({ ts: t, open: o, high: h, low: l, close: c, volume: 100 + Math.floor(rnd() * 900) });
    p = c;
  }
  return rows;
}
const DAY = '2026-09-25';

console.log('\nema-scanner — Step 2\n');

/* ── config ─────────────────────────────────────────────────────── @test:unit */
console.log('config');
ok(Object.isFrozen(cfg) && Object.isFrozen(cfg.indicators), 'the loaded config is frozen — nothing can change a threshold at run time');
eq(cfg._derived.openMin, 555, '09:15 is minute 555');
eq(cfg.indicators.emaSeed, 'sma', 'the shipped EMA seed is TradingView\'s (sma)');
{
  const r = clone(); delete r.indicators.emaSlow; r.verify.ohlcMatchMinPct = 'high';
  let msg = '';
  try { CFGMOD.validate(r); } catch (e) { msg = e.message; }
  ok(/indicators\.emaSlow: missing/.test(msg) && /verify\.ohlcMatchMinPct: invalid/.test(msg),
    'a bad config names EVERY bad key, not the first one — and there is no default to fall back on');
}
{
  const r = clone(); r.timeframes.signalMin = [3, 7];
  assert.throws(() => CFGMOD.validate(r), /7m does not divide/);
  ok(true, 'a timeframe that leaves a stub bar at the close is refused');
  const r2 = clone(); r2.indicators.emaFast = 21;
  assert.throws(() => CFGMOD.validate(r2), /emaFast must be shorter/);
  ok(true, 'emaFast >= emaSlow is refused');
  const r3 = clone(); r3.indicators.emaSeed = 'wilder';
  assert.throws(() => CFGMOD.validate(r3), /emaSeed/);
  ok(true, 'only the two documented EMA seeds are accepted');
}

/* ── averages, hand-computed ────────────────────────────────────── @test:unit */
console.log('\nEMA / RSI');
{
  const e = I.ema([1, 2, 3, 4, 5], 3, 'sma');
  ok(e[0] === null && e[1] === null && e[2] === 2 && e[3] === 3 && e[4] === 4,
    'EMA(3) sma-seed of 1..5 = —,—,2,3,4 (seed (1+2+3)/3, k=.5), same length as input');
  const f = I.ema([1, 2, 3, 4, 5], 3, 'first');
  ok(f.join() === '1,1.5,2.25,3.125,4.0625', 'EMA(3) first-seed = 1,1.5,2.25,3.125,4.0625 (server.js _emaSeries rule)');
  const W = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84,
             46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03, 46.41];
  const r = I.rsi(W, 14);
  eq(r[13], null, 'RSI(14) is null until 14 changes exist');
  near(r[14], 70.53, 0.15, 'RSI(14) matches Wilder\'s published worked example');
  near(r[16], 66.32, 0.4, 'and two bars later — Wilder smoothing, not a rolling mean');
  eq(I.rsi(new Array(20).fill(50), 14)[19], 50, 'a flat series is RSI 50, not 100');
}

/* ── Pine reference fixture ─────────────────────────────────────── @test:unit */
console.log('\nATR / DMI / ADX / Supertrend / CHOP vs the independent Pine-style reference');
{
  const bars = REF.bars.map(([o, h, l, c]) => ({ o, h, l, c }));
  const same = (a, b) => a.length === b.length && a.every((x, i) =>
    (x === null) === (b[i] === null) && (x === null || Math.abs(x - b[i]) <= 1e-9));
  ok(same(I.atr(bars, 5), REF.atr5), 'ATR(5) matches bar for bar, including where it starts');
  const d = I.dmi(bars, 5, 5);
  ok(same(d.plusDI, REF.plus) && same(d.minusDI, REF.minus), '+DI / -DI (5) match');
  ok(same(d.adx, REF.adx), 'ADX(5,5) matches — first value at bar 9, as Pine');
  const s = I.supertrend(bars, 5, 2);
  ok(same(s.line, REF.st), 'Supertrend(5,2) line matches, including the band ratchet');
  ok(s.dir.every((x, i) => (x === null ? REF.dir[i] === null : (x === 'UP' ? -1 : 1) === REF.dir[i])),
    'Supertrend direction matches, both flips included');
  ok(REF.dir.includes(-1) && REF.dir.includes(1), '(the fixture really does contain an up-run and a down-run)');
  ok(same(I.chop(bars, 5), REF.chop), 'CHOP(5) matches');
  ok(same(I.ema(bars.map((b) => b.c), 5), REF.ema5), 'EMA(5) matches');
}

/* ── candles ────────────────────────────────────────────────────── @test:unit */
console.log('\ncandles');
const rows = session(DAY);
const { bars: m1 } = C.fromDhanRows(rows);
eq(m1.length, 375, 'an index session is 375 one-minute bars');
eq(C.aggregate(m1, 3, cfg).length, 125, '→ 125 three-minute bars');
eq(C.aggregate(m1, 5, cfg).length, 75, '→ 75 five-minute bars');
const b15 = C.aggregate(m1, 15, cfg);
eq(b15.length, 25, '→ 25 fifteen-minute bars');
eq(b15[0].t, at(DAY, '09:15'), 'the first bar starts at 09:15');
eq(b15[24].t, at(DAY, '15:15'), 'the last starts at 15:15');
{
  const slot = m1.slice(15, 30);                // 09:30..09:44
  const b = b15[1];
  ok(b.o === slot[0].o && b.c === slot[14].c && b.h === Math.max(...slot.map((x) => x.h))
    && b.l === Math.min(...slot.map((x) => x.l)) && b.v === slot.reduce((a, x) => a + x.v, 0),
    '09:30 bar = first open, last close, max high, min low, summed volume of 09:30..09:44');
  ok(b15.every((x) => x.full && x.n === 15), 'every bar of a complete day is full');
}
{
  const extra = [...session(DAY, '09:08', '09:15', 3), ...rows, ...session(DAY, '15:30', '15:40', 4)];
  eq(C.aggregate(C.fromDhanRows(extra).bars, 5, cfg).length, 75, 'pre-open and post-close minutes are not in any bar');
}

/* ── regression vs candlestick-patterns.aggregate ──────────── @test:regression */
console.log('\nregression — slot-start stamping and null volume');
{
  const gap = C.fromDhanRows(rows.filter((r) => r.ts !== at(DAY, '09:15'))).bars;
  const b = C.aggregate(gap, 5, cfg)[0];
  ok(b.t === at(DAY, '09:15') && b.n === 4 && b.full === false,
    'with 09:15 missing, the first 5-min bar is STILL stamped 09:15 (n=4, not full) — the old aggregate stamps it 09:16');
  const CP = require(path.join(ROOT, 'candlestick-patterns.js'));
  const old = CP.aggregate({
    timestamp: gap.map((x) => x.t / 1000), open: gap.map((x) => x.o), high: gap.map((x) => x.h),
    low: gap.map((x) => x.l), close: gap.map((x) => x.c), volume: gap.map((x) => x.v) }, 5);
  eq(old[0].t * 1000, at(DAY, '09:16'), '(pinned: candlestick-patterns stamps the first tick — why it is not reused as-is)');
  const nv = rows.map((r, i) => (i === 7 ? { ...r, volume: null } : r));
  const bnv = C.aggregate(C.fromDhanRows(nv).bars, 5, cfg);
  ok(bnv[1].v === null && bnv[0].v !== null && bnv[2].v !== null,
    'a missing 1-min volume makes THAT bar\'s volume null, not a smaller number');
  const dup = [...rows.slice(0, 3), { ...rows[1], close: 999, high: 999 }];
  const d = C.fromDhanRows(dup).bars;
  ok(d.length === 3 && d[1].c === 999, 'a repeated minute is a revision: the later one wins, no double count');
}

/* ── closed bars only ─────────────────────────────────────────────── @test:unit */
console.log('\nclosed bars');
{
  const b3 = C.aggregate(m1, 3, cfg);
  ok(!C.isClosed(b3[0], at(DAY, '09:18', 4), cfg), '09:15-09:18 bar is NOT closed at 09:18:04 (lag 5 s)');
  ok(C.isClosed(b3[0], at(DAY, '09:18', 5), cfg), '…and is closed at 09:18:05');
  eq(C.closedBars(b3, at(DAY, '10:00', 10), cfg).length, 15, 'at 10:00:10, fifteen 3-min bars are closed');
}

/* ── ORB and warmup plan ──────────────────────────────────────────── @test:unit */
console.log('\nORB / warmup');
{
  const o = C.orb(m1, DAY, cfg);
  ok(o.high === Math.max(...m1.slice(0, 3).map((x) => x.h)) && o.low === Math.min(...m1.slice(0, 3).map((x) => x.l))
    && o.complete && o.n === 3, 'ORB = high/low of 09:15, 09:16, 09:17 — complete');
  eq(C.orb(m1, '2026-09-24', cfg), null, 'no bars that day → null, not zeros');
  const p = C.warmupPlan(cfg, 'equity');
  ok(p.perTf[15].barsPerDay === 24 && p.perTf[15].tradingDays === 9,
    'equity 15-min: 24 bars a day (Dhan stops at 15:15) → 9 trading days for 200 bars');
  eq(C.warmupPlan(cfg, 'index').perTf[15].barsPerDay, 25, 'index 15-min: 25 bars a day');
}

/* ── VWAP and relative volume ─────────────────────────────────────── @test:unit */
console.log('\nVWAP / volume');
{
  const bars = [
    { day: 'A', h: 12, l: 8, c: 10, v: 100 },   // tp 10
    { day: 'A', h: 22, l: 18, c: 20, v: 300 },  // tp 20 → (1000+6000)/400 = 17.5
    { day: 'B', h: 6, l: 4, c: 5, v: 10 },      // new day → 5
  ];
  const w = I.vwap(bars, 'hlc3');
  ok(w[0] === 10 && w[1] === 17.5 && w[2] === 5, 'session VWAP (hlc3) by hand: 10, 17.5, then resets to 5 on a new day');
  const w2 = I.vwap([bars[0], { ...bars[1], v: null }, { ...bars[1] }, bars[2]], 'hlc3');
  ok(w2[1] === null && w2[2] === null && w2[3] === 5, 'a null volume blanks the rest of that day\'s VWAP; the next day recovers');
  const vb = [10, 10, 10, 40].map((v) => ({ v }));
  const vol = I.volume(vb, 3);
  ok(vol.avgPrev[3] === 10 && vol.rel[3] === 4, 'relVol = 40 / avg(previous 3) = 4 — the spike is not in its own average');
}

/* ── failure paths ────────────────────────────────────────────── @test:failure */
console.log('\nfailure');
{
  const bad = [{ ts: at(DAY, '09:15'), open: 0, high: 1, low: 1, close: 1 },
               { ts: at(DAY, '09:16'), open: 'x', high: 1, low: 1, close: 1 },
               { ts: null, open: 1, high: 1, low: 1, close: 1 }, null, rows[0]];
  const r = C.fromDhanRows(bad);
  ok(r.bars.length === 1 && r.dropped === 4, 'zero, non-numeric, timeless and null rows are dropped and COUNTED');
  assert.throws(() => C.aggregate(m1, 0, cfg), /bad timeframe/); ok(true, 'timeframe 0 throws');
  assert.throws(() => I.ema([1, 2], 2, 'x'), /unknown seed/); ok(true, 'an unknown EMA seed throws');
  ok(C.aggregate([], 5, cfg).length === 0 && I.computeAll([], cfg).last.emaFast === null, 'empty input → empty bars, null values');
  const gapE = I.ema([1, 2, 3, null, 5, 6, 7], 3);
  ok(gapE[3] === null && gapE[4] === null && gapE[6] === 6, 'a hole in the input restarts the EMA instead of carrying across it');
  const flat = new Array(30).fill(0).map(() => ({ h: 5, l: 5, c: 5 }));
  ok(I.chop(flat, 14)[29] === null, 'CHOP over a zero range is null, not Infinity');
  const dz = I.dmi(flat, 14, 14);
  ok(dz.plusDI[29] === null, 'DMI with zero true range is null, not NaN');
}

/* ── CandleBuilder, live ─────────────────────────────────────────── @test:unit */
console.log('\nCandleBuilder');
{
  const cb = new C.CandleBuilder(cfg, 'TEST');
  cb.onTick({ ts: at(DAY, '09:15', 1), ltp: 100, dayVolume: 1000 });
  cb.onTick({ ts: at(DAY, '09:15', 30), ltp: 101, dayVolume: 1500 });
  cb.onTick({ ts: at(DAY, '09:16', 2), ltp: 99, dayVolume: 1700 });
  cb.onTick({ ts: at(DAY, '09:16', 40), ltp: 99.5, dayVolume: 2000 });
  const b = cb.bars1m();
  ok(b[0].v === null, 'the first minute of the day has no known starting volume → null, not the day total');
  ok(b[1].o === 99 && b[1].h === 99.5 && b[1].c === 99.5 && b[1].v === 500 && b[1].src === 'tick',
    '09:16 from ticks: o 99, h 99.5, c 99.5, volume 2000-1500 = 500');
  cb.upsert1m({ ts: at(DAY, '09:16'), open: 99.1, high: 99.9, low: 98.8, close: 99.4, volume: 510 });
  const r = cb.bars1m()[1];
  ok(r.src === 'rest' && r.c === 99.4 && r.v === 510, 'a REST bar replaces the tick-built one');
  cb.onTick({ ts: at(DAY, '09:16', 50), ltp: 120, dayVolume: 2100 });
  eq(cb.bars1m()[1].h, 99.9, 'a later tick never overwrites a REST bar');
  cb.onTick({ ts: at(DAY, '09:10'), ltp: 100 });
  eq(cb.stats.tickIgnored, 2, 'pre-open ticks are ignored and counted');
  near(cb.ageSec(at(DAY, '09:18')), 60, 1e-9, 'age = seconds since the newest minute ended (for STALE)');
}

/* ── integration: rows → builder → closed bars → indicators ─── @test:integration */
console.log('\nintegration');
// 14-Sep is Ganesh Chaturthi; ten-session fixture must use actual trading days.
const days = ['2026-09-11', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18',
  '2026-09-21', '2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25'];
let px = 100;
const allRows = [];
days.forEach((d, i) => { const s = session(d, '09:15', '15:15', 11 + i, px); px = s[s.length - 1].close; allRows.push(...s); });
{
  const cb = new C.CandleBuilder(cfg, 'EQ');
  cb.upsert1m(allRows);
  const now = at('2026-09-25', '15:40');
  const b15 = cb.build(15, now);
  eq(b15.length, 240, '10 equity days × 24 fifteen-minute bars = 240 closed bars — past days come from the archive');
  ok(cb.size() <= cfg.candles.maxBars1mPerSymbol && cb.archivedCount(15) > 0, 'while only the recent days are held as 1-min bars');
  const direct = C.aggregate(C.fromDhanRows(allRows).bars, 15, cfg);
  ok(JSON.stringify(direct) === JSON.stringify(b15), 'archive + live is IDENTICAL to aggregating all 10 days at once');
  const few = I.computeAll(b15.slice(0, 150), cfg);
  ok(!few.warm && few.last.emaFast === null && few.last.adx === null && few.last.vwap !== null,
    'below 200 bars: warm=false, EMA/ADX shown as null ("—"); VWAP (daily reset) still shown');
  const all = I.computeAll(b15, cfg);
  ok(all.warm && ['emaFast', 'emaSlow', 'emaTrend', 'rsi', 'atr', 'adx', 'plusDI', 'minusDI', 'stLine', 'chop', 'vwap', 'relVol']
    .every((k) => typeof all.last[k] === 'number' && Number.isFinite(all.last[k])) && ['UP', 'DOWN'].includes(all.last.stDir),
  'at 240 bars every indicator has a finite value');
  const forming = cb.build(15, at('2026-09-25', '10:05'));
  ok(forming[forming.length - 1].t === at('2026-09-25', '09:45'), 'at 10:05 the 10:00 bar is forming and is NOT returned');
}

/* ── replay / no repaint ──────────────────────────────────────── @test:regression */
console.log('\nreplay — no look-ahead, no repaint');
{
  const b5 = C.aggregate(C.fromDhanRows(allRows).bars, 5, cfg).slice(0, 320);
  const off = V.replayCheck(b5, (bs) => I.computeAll(bs, cfg), { from: 0, step: 7 });
  ok(off.length === 0, `every indicator at bar i is identical whether computed from bars[0..i] or the full series${off.length ? ' — ' + JSON.stringify(off[0]) : ''}`);

  /* Bars: minute-by-minute feed; once a bar is closed it never changes later. */
  const cb = new C.CandleBuilder(cfg, 'R');
  const dayRows = session('2026-09-25');
  const frozen = new Map();
  let changed = 0;
  for (const r of dayRows) {
    cb.upsert1m(r);
    const now = r.ts + 60e3 + cfg.candles.finalizeLagSec * 1000;
    for (const b of cb.build(5, now)) {
      const k = JSON.stringify(b);
      if (frozen.has(b.t) && frozen.get(b.t) !== k) changed++;
      frozen.set(b.t, k);
    }
  }
  ok(changed === 0 && frozen.size === 75, 'fed minute by minute, a 5-min bar never changes after it is returned as closed (75 bars)');
}

/* ── verify helpers ──────────────────────────────────────────────── @test:unit */
console.log('\nverify');
{
  const built = C.aggregate(m1, 5, cfg);
  const ref = built.map((b) => ({ ...b }));
  const same = V.compareBars(built, ref, cfg);
  ok(same.pass && same.ohlcPct === 100 && same.volPct === 100 && same.common === 75, 'identical bars: 100% / 100%, pass');
  const ref2 = ref.map((b, i) => (i === 3 ? { ...b, h: b.h + 0.05 } : i === 5 ? { ...b, v: Math.round(b.v * 1.03) } : b));
  const r2 = V.compareBars(built, ref2, cfg);
  ok(r2.mismatches.length === 2 && r2.ohlcMatched === 74 && r2.volMatched === 74, 'one tick off in a high and 3% off in a volume are both caught');
  ok(!r2.pass, '74/75 = 98.7% is below the 99% gate → fail');
  const r3 = V.compareBars(built.slice(0, 70), ref, cfg);
  ok(r3.onlyRef.length === 5 && r3.common === 70, 'slots only Dhan has are listed, not hidden');
  const r4 = V.compareBars([], ref, cfg);
  ok(!r4.pass && /nothing was compared/.test(r4.reason), 'nothing in common is a failure with a reason, not a pass');
  const ci = V.compareIndicators({ emaFast: 100.05, emaSlow: 99 }, [{ key: 'emaFast', value: 100 }, { key: 'emaSlow', value: 100 }, { key: 'adx', value: null }], cfg);
  ok(ci.rows[0].ok === true && ci.rows[1].ok === false && ci.rows[2].ok === null && !ci.pass && ci.judged === 2,
    'indicator gate: 0.05% passes, 1% fails, a missing TV value is not judged');
}

/* ── performance ─────────────────────────────────────────────── @test:performance */
console.log('\nperformance (generous, order-of-magnitude bounds — not tuned to this machine)');
{
  const t0 = Date.now();
  const base = C.fromDhanRows(allRows).bars;
  for (let s = 0; s < 210; s++) {
    for (const tf of cfg.timeframes.signalMin) I.computeAll(C.aggregate(base, tf, cfg), cfg);
  }
  const ms = Date.now() - t0;
  ok(ms < 30000, `210 symbols × 3 timeframes × 10 days aggregated + all indicators in ${ms} ms (bound 30 s)`);
}

/* ── memory ──────────────────────────────────────────────────── @test:memory-leak */
console.log('\nmemory');
{
  const cb = new C.CandleBuilder(cfg, 'M');
  const max = cfg.candles.maxBars1mPerSymbol;
  const many = [];
  for (let d = 0; d < 30; d++) many.push(...session(`2026-08-${String(d + 1).padStart(2, '0')}`, '09:15', '15:30', d + 50));
  for (let i = 0; i < many.length; i += 500) cb.upsert1m(many.slice(i, i + 500));
  ok(many.length > max * 4, `fed ${many.length} minutes (> 4× the cap)`);
  ok(cb.size() <= max && cb.size() > max - 375, `the builder holds ${cb.size()} 1-min bars (cap ${max}) — oldest whole days dropped`);
  ok(cfg.timeframes.signalMin.every((tf) => cb.archivedCount(tf) <= cfg.candles.maxBarsPerTf), 'every archive is at or below maxBarsPerTf');
  ok(cb._minuteStartCum.size <= max, 'its tick bookkeeping is trimmed with it');
  if (global.gc) {
    global.gc(); const h0 = process.memoryUsage().heapUsed;
    for (let k = 0; k < 5; k++) for (let i = 0; i < many.length; i += 500) cb.upsert1m(many.slice(i, i + 500));
    global.gc(); const h1 = process.memoryUsage().heapUsed;
    ok(h1 - h0 < 20e6, `heap grew ${((h1 - h0) / 1e6).toFixed(1)} MB over 5 more passes (bound 20 MB)`);
  } else {
    console.log('  · heap check skipped — run with --expose-gc to include it; the size cap above is the structural check');
  }
}

/* ── rollback ────────────────────────────────────────────────────── @test:rollback */
console.log('\nrollback');
{
  /* The scanner lives in its own files. An existing file may mention it ONLY at a
     registration site, and each site is named here with how it is removed:
       server.js              between the installer's two marker lines
                              (node tools/ema-scanner-install.js --revert)
       public/js/rail.js      one nav line
       test/testing-rule.test.js  the GOVERNED lines
     Anything else referencing ema-scanner is an unlisted dependency and fails here —
     so deleting the scanner's own files plus these lines is a complete rollback. */
  /* tools/no-repaint-verify.js + test/no-repaint.test.js (2026-10-09, docs/199): the scanner's
     no-repaint protocol harness and its guard — the scanner's own files, removed with it */
  const OWN = /^(ema-scanner[\\/]|config[\\/]ema-scanner\.json$|tools[\\/]ema-scanner-(verify|install|backtest|backtest-daily)\.js$|tools[\\/]no-repaint-verify\.js$|tools[\\/]ema-scan[\\/]|test[\\/]ema-scanner|test[\\/]no-repaint\.test\.js$|docs[\\/]EMA-SCANNER|public[\\/]ema-scanner\.html$)/;
  /* iv-oi-ema.js + its test (docs/212): the Phase 1 page READS the scanner (board / symbol routes, cards and IV
     files) and is removed with its own files — deleting them leaves the scanner untouched */
  const SITES = { 'server.js': 1 /* T79: one read-only ws-bars peek() in /api/feed/index-chains (outside the mount block) */, [path.join('public', 'js', 'rail.js')]: 1, [path.join('test', 'testing-rule.test.js')]: 3,
    /* Gate 1 A3 (owner 2026-10-28): the EMA-80 restore touched these display files —
       named here so a future regression test doesn't silently allow a new reference. */
    'ema-x-engine.js': 1, [path.join('public', 'js', 'autochart-pack.js')]: 1, [path.join('test', 'click-to-chart-headless.test.js')]: 7,
    /* master-trades.js names 'ema-scanner-paper' as a book id in its normalizer table
       and source-file mapping — read-only references to the paper ledger, not the
       scanner engine. Named here so a new EMA-scanner reference in that file is caught. */
    'master-trades.js': 2,
    'iv-oi-ema.js': 12, [path.join('test', 'iv-oi-ema.test.js')]: 3,
    /* research that drives the scanner's own code (docs/208-209, docs/211) and the read-only risk view (docs/213):
       they READ the scanner, never register it — counted here so a new reference still has to be named */
    'bt-ema-scanner-12m.js': 18, 'bt-reversal-wf.js': 1, 'reversal-engine.js': 5,
    [path.join('test', 'reversal-engine.test.js')]: 3, 'risk-module.js': 2,
    /* Phase 2 / Phase 4 tools (2026-10-09): they READ the scanner's candles, indicators, config and warm cache
       (tv.dhan.co export, 15-min ATR for the 2X/5X candidate replay, the T1 result file name) — never register it */
    [path.join('tools', 'phase2-compare.js')]: 10, [path.join('test', 'phase2-compare.test.js')]: 3,
    'bt-candidate-hitrate.js': 3, [path.join('tools', 'phase4-family-table.js')]: 2,
    /* Monday readiness check (2026-10-09 evening): loads the scanner's config to validate it, read-only, never registers */
    [path.join('tools', 'monday-preflight.js')]: 1,
    /* Phase 4 real-premium backtest (docs/218, 2026-10-09 night): drives the scanner's own config / candles /
       indicators / signals over historical 1-min bars (the bt-ema-scanner-12m.js replay) — read only, never registers */
    'bt-phase4.js': 6,
    /* System Map page (docs/219, 2026-10-10): draws the scanner box and reads /api/ema-scanner/board?limit=1 for its status light — read only */
    [path.join('public', 'js', 'system-map.js')]: 5,
    /* Auto Chart Pack (docs/223, 2026-10-10 night): reuses the scanner's indicators / candles / signals.crossAt /
       config so the chart's EMA and crosses are the scanner's own — read only, never registers */
    'autochart.js': 4, [path.join('test', 'autochart.test.js')]: 3,
    /* T49 (S2, 2026-10-11): the drawer's EMA ribbon test compares against ema-scanner/indicators.js as the reference — read only */
    [path.join('test', 'ui-autochart.test.js')]: 1,
    /* High-Low zones backtest (docs/222, 2026-10-10 night): reads the scanner's indicators (EMA21 + Supertrend for the
       docs/218 trail exit, as bt-phase4.js) — read only, never registers */
    'bt-highlow.js': 1,
    /* T155 (2026-10-13): squeeze-breakout 60-day backtest uses the scanner's indicators for the Phase 4 trail exit, as bt-phase4.js — read only */
    'bt-squeeze-60d.js': 2,
    /* T47 Phase 2 verify (2026-10-12): compares the scanner's live cards / candles against official 1-min — read only, never registers */
    [path.join('tools', 'phase2-verify-day.js')]: 14,   // + T78 (2026-10-12): --only ws-bars reads data/ema-scanner/ws-bars/<day>-1m.jsonl.gz (read only)
    /* T79 (2026-10-12): /api/feed/index-chains READS ws-bars peek().segmentCoverage() (per-segment WS option coverage); the
       T78 / T79 tests check that read and the ws-bars router with a fake feed — read only, never register */
    /* dhan-feed-pool (26-11): checks ws-bars breaks only a closed shard's candles — read only, never registers */
    [path.join('test', 'dhan-feed-pool.test.js')]: 1,
    [path.join('test', 'chain-arrival-recorder.test.js')]: 3, [path.join('test', 'bars-labels.test.js')]: 1,
    /* T77 (2026-10-12): ema-cross decides its stock crosses on the scanner's FINAL bars — it READS the scanner's
       finalize lag (config) and its peek() door (candles.finalAt on the scanner's own builders); never registers.
       Without the scanner, ema-cross fails closed (WAIT "NO FINAL SOURCE", no stock alert). Its tests drive the same door. */
    'ema-cross.js': 4, [path.join('test', 'ema-cross.test.js')]: 1, [path.join('test', 'ema-cross-final.test.js')]: 2,
    /* T83/T84 (2026-10-12): ema-cross also READS the WebSocket close grace (config) and hands its stock ladder contracts to the
       scanner's ws-bars router (peek: registerOptions / reconcileKey — candle building stays in candles.js); alerts-engine READS
       the FINAL 1-min option closes through ws-bars peek(). Neither registers a scanner. */
    'alerts-engine.js': 1, [path.join('test', 'ws-candles.test.js')]: 3,
    /* T44 (2026-10-12): the unified paper-books view READS the scanner's paper-book.json ledger (one BOOKS row, the same
       file risk-module.js reads) — read only, never registers */
    'paper-books.js': 1,
    /* S2 (2026-10-12): latency/WS-health panel helpers read /api/ema-scanner health.ws — read only, never registers */
    [path.join('public', 'js', 'ema-latency.js')]: 2, [path.join('test', 'ui-ema-latency.test.js')]: 4,
    /* S2 T57 (2026-10-12): the paper-books page test names the scanner's paper-book source — read only */
    [path.join('test', 'ui-paper-books.test.js')]: 1,
    /* S1 T130 (2026-10-13): the paper risk gate suite checks that the scanner's paper book calls the gate — reads source only */
    [path.join('test', 'paper-gate.test.js')]: 1,
    /* S1 T152 (2026-10-13, docs/247): the depth / OI / IV collector READS ws-bars peek() (routes + opts = what is already
       streamed) to pick its scope, and writes its own <day>-oi-iv-1m.jsonl.gz next to the ws-bars files — never registers */
    'collect-depth-oi-iv.js': 2,
    /* S2 T139/T141 (2026-10-12): the bars-chip page test names ema-scanner.html in its page list — read only (found failing
       at HEAD by S1 during T130, 2026-10-13) */
    [path.join('test', 'ui-bars-chip.test.js')]: 1,
    /* S1 T170 (2026-10-13, docs/250): the WS-hole characterization test drives the scanner's real CandleBuilder + config — read only, never registers */
    [path.join('test', 'ws-hole-t170.test.js')]: 2,
    /* S1 T175 (2026-10-13): the IV-reason characterization test stubs the /api/ema-scanner board + symbol routes for iv-oi-ema — read only, never registers */
    [path.join('test', 'iv-pct-why-t175.test.js')]: 2,
    /* S1 T177 (2026-10-13): the expiry test reads ivoi.js / index.js source to pin the OI leg's securityId — read only, never registers */
    [path.join('test', 'contract-expiry-t177.test.js')]: 1,
    /* S1 T197 (2026-10-13, docs/257): the reversal price-basis test uses the scanner's candles.js istMs for synthetic minutes — read only, never registers */
    [path.join('test', 'reversal-basis-t197.test.js')]: 2,
    /* S1 T183 (2026-10-13, docs/255): Running Strikes READS ws-bars peek() (opts + their builders' wsFinal answers) and the
       scanner config's close grace; the replay tool reads data/ema-scanner/ws-bars/<day>-1m.jsonl.gz — read only, never registers */
    'running-strikes.mount.js': 2,
    [path.join('tools', 'running-strikes-replay.js')]: 2,
    /* S1 2026-10-14 (docs/258 §6): WS switch steps A + C — the mismatch report reads ws-bars' reconcile / late-tick / 1m logs;
       the L1 replay drives the scanner's own config / candles / indicators / signals offline on two bar sets — read only, never registers */
    [path.join('tools', 'ws-mismatch-report.js')]: 2,
    [path.join('tools', 'l1-replay.js')]: 7,
    [path.join('test', 'ws-switch-gates.test.js')]: 2,
    /* S1 2026-10-13 (docs/258): the results-day reaction ladder READS ws-bars peek() (routes + opts) and ADDS ATM ±N option builders through its registerOptions — the same door ema-cross uses, never a second router */
    'reaction-ladder.js': 1,
    /* watchlist-fo (owner 2026-10-14, docs/259): READS the scanner door's board() + cards() (read-only views added for it) */
    'watchlist-fo.js': 1,
    /* subscription-manager (owner 2026-10-14, docs/260): ADDS / DROPS option builders only through ws-bars registerOptions / unregisterOptions — the ladder's own doors */
    'subscription-manager.js': 1,
    /* T247 (owner 2026-10-15, docs/learning/STOCK-LEARNING.md): the NIFTY-context test builds real CandleBuilder / WsBars inputs offline — read only, never registers */
    [path.join('test', 'stock-learning-context.test.js')]: 2,
    /* Stock Paper one-direction observation reads held FINAL candles and shared indicators only; never registers a scanner. */
    'stock-paper-movement.js': 4, [path.join('test', 'stock-paper-movement.test.js')]: 3,
    // Session bounds only: no scanner registration, network, subscription or order door.
    'stock-paper-alerts.js': 1, 'stock-paper-engine.js': 1,
    // Held scanner status/summary only; the readiness report never starts it.
    'bot-readiness.js': 5,
    /* S3 backtest tools read the scanner's indicators module by path (read-only, never registers) */
    [path.join('tools', 'bt-ema-st-12y.js')]: 3, [path.join('tools', 'bt-ema-vix-split.js')]: 1,
    /* perf-debt tool (2026-10-15): converts unvalidated reads to safe-write in named runtime files; the PLAN strings name ema-scanner/ modules — tooling only, never registers */
    [path.join('tools', 'perf-debt-fix.js')]: 9,
    /* deep-research report (10-22, T134-era DR batch): reads data/ema-scanner/iv-history + stored OI/IV files by path, write-its-own-.md — read-only, never registers the scanner */
    [path.join('tools', 'dr-10-stock-report.js')]: 1, /* T46 batch 4 fix tool: names the 5 tier-4 files (candles.js included) */
    [path.join('tools', 't46-batch4-fix.js')]: 2,
    /* 11-24 ratchet cleanup (ORDER-1735): study/report/coverage tools, their tests, three static pages and movement-tracker.js. Each only READS the scanner (GET /api/ema-scanner*, held data/ema-scanner files) or names it in prose - none registers, mounts or subscribes. Counts are exact so a new reference still fails. */
    /* 2026-11-28 (owner features #4 + T306): Stock 360 reads GET /api/ema-scanner/symbol/:sym (read only, one line) and its
       static test names that URL; the Bot Guide builder cites config/ema-scanner.json as a source line (2 lines, text only).
       Removed with the page / the builder. */
    [path.join('public', 'stock-360.html')]: 1, [path.join('test', 'stock-360.test.js')]: 1, [path.join('tools', 'bot-guide-build.js')]: 2,
    [path.join('movement-tracker.js')]: 2, [path.join('public', 'stock-gap-ema-study.html')]: 1, [path.join('public', 'stock-weekly-backtest.html')]: 441, [path.join('public', 'verify-panel.html')]: 7, [path.join('test', 'census-publication-wiring.test.js')]: 2, [path.join('test', 'one-side-coverage.test.js')]: 1, [path.join('test', 'stock-gap-ema-study.test.js')]: 2, [path.join('test', 'stock-weekly-inputs.test.js')]: 5, [path.join('test', 'stock-weekly-report.test.js')]: 2, [path.join('tools', 'daily-oi-archive.js')]: 2, [path.join('tools', 'dr-success-rate.js')]: 1, [path.join('tools', 'dr-success-rate2.js')]: 1, [path.join('tools', 'dr-success-rate3.js')]: 1, [path.join('tools', 'dr-watch-v3.js')]: 2, [path.join('tools', 'one-side-12m-validate.js')]: 3, [path.join('tools', 'one-side-backtest.js')]: 4, [path.join('tools', 'one-side-coverage.js')]: 8, [path.join('tools', 'one-side-miss.js')]: 3, [path.join('tools', 'stock-gap-ema-study.js')]: 3, [path.join('tools', 'stock-gap-ema.js')]: 3, [path.join('tools', 'stock-weekly-inputs.js')]: 1, [path.join('tools', 'stock-weekly-replay.js')]: 2, [path.join('tools', 'stock-weekly-report.js')]: 3 };
  const offenders = [];
  const walk = (dir, rel = '') => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['node_modules', '.git', 'data', 'backups', 'deprecated', 'dist'].includes(e.name)) continue;
      const r = path.join(rel, e.name);
      if (e.isDirectory()) { if (['public', 'test', 'tools', 'scripts'].includes(e.name) || rel) walk(path.join(dir, e.name), r); continue; }
      if (!/\.(js|html)$/.test(e.name) || OWN.test(r)) continue;
      let src = fs.readFileSync(path.join(dir, e.name), 'utf8');
      if (r === 'server.js') src = src.replace(/\/\* >>> ema-scanner mount[\s\S]*?<<< ema-scanner mount <<< \*\//, '');
      const lines = src.split('\n').filter((l) => /ema-scanner|EMA_SCANNER/.test(l)).length;
      const allowed = Object.prototype.hasOwnProperty.call(SITES, r) ? SITES[r] : 0;
      if (lines > allowed) offenders.push(`${r} (${lines} lines, ${allowed} allowed)`);
    }
  };
  walk(ROOT);
  ok(offenders.length === 0, `only the named registration sites reference ema-scanner${offenders.length ? ': ' + offenders.join(', ') : ''}`);

  const tmp = path.join(os.tmpdir(), `ema-cfg-${process.pid}.json`);
  fs.writeFileSync(tmp, '{ "version": 1 ');
  let msg = '';
  try { CFGMOD.reset(); CFGMOD.load(tmp); } catch (e) { msg = e.message; }
  fs.unlinkSync(tmp);
  ok(/unreadable/.test(msg) && msg.includes(tmp), 'a broken or removed config stops the scanner with the file named — never a silent default');
  CFGMOD.reset();
  ok(CFGMOD.load() === CFGMOD.load(), 'the shipped config loads and is cached');
}

console.log(`\n${n} assertions passed`);

