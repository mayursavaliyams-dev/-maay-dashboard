'use strict';
/**
 * autochart — Auto Chart Pack (docs/223-AUTO-CHART-PACK.md). INFO_ONLY chart objects, point in time.
 * Fixtures are generated in memory; the one real-data block READS bt-data/stock-1min (no broker call)
 * and is skipped when the file is absent. Nothing under data/ is written.
 * Categories: @test:unit @test:integration @test:regression @test:no-repaint
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const AC = require(path.join(ROOT, 'autochart.js'));
const { mount, epochMs } = require(path.join(ROOT, 'autochart.mount.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); console.log('  ✓ ' + m); pass++; };
const near = (a, b, m, tol = 1e-9) => { assert.ok(Math.abs(a - b) <= tol, `${m} (${a} vs ${b})`); console.log('  ✓ ' + m); pass++; };

const SCFG = AC.scannerConfig();
const ACFG = AC.loadConfig();
const LAG = SCFG.candles.finalizeLagSec * 1000;
const IST = SCFG._derived.tzOffsetMs;
const OPEN = SCFG._derived.openMin, CLOSE = SCFG._derived.closeMin;
const M5 = 5 * 60e3;

/* Trading days from `start` (weekdays only). */
function weekdays(start, n) {
  const out = [];
  for (let d = Date.parse(start + 'T00:00:00Z'); out.length < n; d += 86400e3) {
    const w = new Date(d).getUTCDay();
    if (w !== 0 && w !== 6) out.push(new Date(d).toISOString().slice(0, 10));
  }
  return out;
}
const slotMs = (day, m) => Date.parse(day + 'T00:00:00Z') - IST + m * 60e3;

/** 5-minute bar specs [o,h,l,c] → 1-minute bars (five identical minutes per slot), 75 slots a day. */
function from5m(specs, startDay = '2026-09-01') {
  const days = weekdays(startDay, Math.ceil(specs.length / 75) + 1);
  const out = [];
  specs.forEach(([o, h, l, c], j) => {
    const day = days[Math.floor(j / 75)], slot = j % 75;
    for (let k = 0; k < 5; k++) out.push({ t: slotMs(day, OPEN + slot * 5 + k), o, h, l, c, v: null });
  });
  return out;
}

/** A seeded random walk of 1-minute bars with trend regimes — enough crosses, swings, lines, breaks. */
function walk(nDays, seed = 7, start = '2026-09-01', p0 = 1000) {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const out = [];
  let p = p0, drift = 0;
  for (const day of weekdays(start, nDays)) {
    for (let m = OPEN; m < CLOSE; m++) {
      if (m % 45 === 0) drift = (rnd() - 0.5) * 0.6;
      const o = p, c = Math.max(1, p + drift + (rnd() - 0.5) * 2.4);
      const h = Math.max(o, c) + rnd() * 0.8, l = Math.min(o, c) - rnd() * 0.8;
      out.push({ t: slotMs(day, m), o: +o.toFixed(2), h: +h.toFixed(2), l: +l.toFixed(2), c: +c.toFixed(2), v: 100 });
      p = c;
    }
  }
  return out;
}

const run = (bars1m, nowMs, extra = {}) => AC.build(bars1m, { symbol: 'TEST', tf: '5', nowMs, scfg: SCFG, acfg: ACFG, sessions: 0, ...extra });
const all = (body) => {
  const L = body.layers, list = [];
  if (L.ema) list.push(...L.ema.crosses);
  for (const k of ['pivots', 'zigzag', 'trendlines', 'fib', 'cpr']) if (L[k]) list.push(...L[k]);
  return list;
};
const core = (o) => { const { status, events, ...rest } = o; return rest; };
const STATE_OF = { CREATED: null, TOUCH: null, BROKEN: 'BROKEN', EXPIRED: 'EXPIRED', SUPERSEDED: 'SUPERSEDED' };

console.log('autochart');

/* ── @test:unit — INFO_ONLY everywhere, never a CALL/PUT ─────────────────────────────────────── */
console.log('\nINFO_ONLY');
const W = walk(7);
const lastT = W[W.length - 1].t + 60e3 + LAG;
const FULL = run(W, lastT);
{
  const objs = all(FULL);
  ok(objs.length > 50, `the 7-day walk yields objects (${objs.length})`);
  ok(objs.every((o) => o.info === 'INFO_ONLY'), 'every object carries info: INFO_ONLY');
  ok(FULL.info === 'INFO_ONLY', 'the answer itself carries info: INFO_ONLY');
  const { note, ...rest } = FULL;
  ok(!/\b(CALL|PUT|BUY|SELL)\b/.test(JSON.stringify(rest)), 'no CALL / PUT / BUY / SELL anywhere in the payload (outside the disclaimer note)');
  ok(objs.every((o) => typeof o.createdAt === 'number' && o.createdAt === o.confirmedAt), 'every object has createdAt === confirmedAt (nothing provisional is returned)');
  const ids = objs.map((o) => o.id);
  eq(new Set(ids).size, ids.length, 'no duplicate ids');
  const L = FULL.layers;
  ok(L.ema.crosses.length > 0 && L.pivots.length > 0 && L.zigzag.length > 0 && L.trendlines.length > 0 && L.fib.length > 0 && L.cpr.length > 0,
    `every layer is populated (crosses ${L.ema.crosses.length}, pivots ${L.pivots.length}, zigzag ${L.zigzag.length}, lines ${L.trendlines.length}, fib ${L.fib.length}, cpr ${L.cpr.length})`);
}

/* ── @test:no-repaint — feed closed bars one by one ──────────────────────────────────────────── */
console.log('\nno-repaint replay (bar by bar)');
{
  const ends = [];
  for (const day of weekdays('2026-09-01', 7)) for (let s = 0; s < 75; s++) ends.push(slotMs(day, OPEN + s * 5) + M5);
  let prev = null, prevEnd = null, steps = 0, newObjs = 0, newEvents = 0, viol = [];
  const seenStates = new Set();
  for (const e of ends) {
    const body = run(W, e + LAG);
    const cur = new Map(all(body).map((o) => [o.id, o]));
    if (prev) {
      for (const [id, p] of prev) {
        const c = cur.get(id);
        if (!c) { viol.push(`${id} disappeared at ${e}`); continue; }
        try { assert.deepStrictEqual(core(c), core(p)); } catch (_) { viol.push(`${id} core changed at ${e}`); }
        try { assert.deepStrictEqual(c.events.slice(0, p.events.length), p.events); } catch (_) { viol.push(`${id} history rewritten at ${e}`); }
        const added = c.events.slice(p.events.length);
        for (const ev of added) {
          newEvents++;
          if (ev.at !== e) viol.push(`${id} event ${ev.type} stamped ${ev.at}, not its own bar close ${e}`);
        }
        const stateEv = [...c.events].reverse().find((ev) => STATE_OF[ev.type]);
        if (stateEv && c.status !== STATE_OF[stateEv.type]) viol.push(`${id} status ${c.status} != last state event ${stateEv.type}`);
        if (!added.length && c.status !== p.status) viol.push(`${id} status changed without an event`);
      }
      for (const [id, c] of cur) {
        if (prev.has(id)) continue;
        newObjs++;
        if (!(c.createdAt > prevEnd && c.createdAt <= e)) viol.push(`${id} appeared at ${e} but createdAt ${c.createdAt} was knowable earlier/later`);
      }
    }
    for (const o of cur.values()) seenStates.add(o.status);
    prev = cur; prevEnd = e; steps++;
  }
  ok(steps === 525, `replayed ${steps} closed 5-minute bars`);
  ok(newObjs > 100 && newEvents > 10, `objects appeared over time (${newObjs}) and state events were appended (${newEvents})`);
  ok(['BROKEN', 'SUPERSEDED', 'CONFIRMED', 'FINAL', 'ACTIVE'].every((s) => seenStates.has(s)), `the replay saw every state (${[...seenStates].join(', ')})`);
  eq(viol.slice(0, 5), [], 'ZERO repaints: no object disappeared, moved, changed its core, rewrote its history or appeared late; every event carries its own bar-close time');
}

/* ── @test:no-repaint — future-data poison ───────────────────────────────────────────────────── */
console.log('\nfuture-data poison');
{
  const Ts = [];
  for (const day of weekdays('2026-09-01', 7).slice(2)) for (const m of [OPEN + 17, OPEN + 133, CLOSE - 1]) Ts.push(slotMs(day, m) + 37e3);
  let fails = 0;
  for (const T of Ts) {
    const clean = run(W, T);
    const cut = clean.asOf.lastClosed.end;
    const poisoned = W.map((b, k) => (b.t < cut ? b : { ...b, o: b.o * 3, h: b.h * 3 + (k % 7) * 50, l: b.l * 0.2, c: (k % 2 ? b.c * 3 : b.c * 0.3) }));
    try { assert.deepStrictEqual(run(poisoned, T), clean); } catch (_) { fails++; }
  }
  eq(fails, 0, `${Ts.length} decision times: rewriting every bar after the last closed candle changes nothing at T`);
}

/* ── @test:no-repaint — truncation ───────────────────────────────────────────────────────────── */
console.log('\ntruncation');
{
  let fails = 0, n = 0;
  for (const day of weekdays('2026-09-01', 7).slice(1)) {
    for (const m of [OPEN + 5, OPEN + 61, OPEN + 200, CLOSE]) {
      const T = slotMs(day, m) + LAG + 1;
      const full = run(W, T);
      const a = run(W.filter((b) => b.t < T), T);
      const b2 = run(W.filter((b) => b.t < full.asOf.lastClosed.end), T);
      try { assert.deepStrictEqual(a, full); assert.deepStrictEqual(b2, full); } catch (_) { fails++; }
      n++;
    }
  }
  eq(fails, 0, `${n} cut points: data ending at T (or at the last closed candle) gives the identical answer at T`);
}

/* ── @test:unit — `at` is exact ──────────────────────────────────────────────────────────────── */
console.log('\nat = exactly what was knowable');
{
  const sample = all(FULL).filter((o, k) => k % 5 === 0).slice(0, 40);
  let bad = 0;
  for (const o of sample) {
    const before = new Set(all(run(W, o.createdAt + LAG - 1)).map((x) => x.id));
    const after = new Set(all(run(W, o.createdAt + LAG)).map((x) => x.id));
    if (before.has(o.id) || !after.has(o.id)) bad++;
  }
  eq(bad, 0, `${sample.length} objects: absent 1 ms before createdAt + ${LAG / 1000}s finalize lag, present at it`);
}

/* ── @test:unit — pivot confirmation lag ─────────────────────────────────────────────────────── */
console.log('\npivot confirmation lag');
{
  const R = ACFG.pivots.right;
  const specs = Array.from({ length: 40 }, () => [100, 101, 99, 100]);
  specs[10] = [100, 100.5, 95, 97];
  const B = from5m(specs);
  const end = (j) => B[j * 5].t + M5;
  const lows = (at) => run(B, at).layers.pivots.filter((p) => p.kind === 'SWING_LOW');
  eq(lows(end(10 + R - 1) + LAG).length, 0, `not known when bar ${10 + R - 1} closes (${R - 1} bars after the swing)`);
  const got = lows(end(10 + R) + LAG);
  eq(got.length, 1, `known exactly when bar ${10 + R} closes (${R} bars after the swing)`);
  const p = got[0];
  ok(p.anchor.t === B[50].t && p.anchor.price === 95, 'anchor = the swing candle (slot start) at its low');
  ok(p.confirmedAt === end(10 + R) && p.createdAt === p.confirmedAt && p.lagBars === R, `confirmedAt = close of the confirming candle; lagBars ${R}`);
  ok(run(B, end(39) + LAG).layers.pivots.filter((x) => x.kind === 'SWING_HIGH').length === 0, 'a flat run of equal highs is not a swing high (strict on the left)');
}

/* ── @test:unit — trendline rules ────────────────────────────────────────────────────────────── */
console.log('\ntrendlines');
const bg = () => Array.from({ length: 120 }, () => [107, 110, 104, 108]);
const lineOf = (B, at) => run(B, at).layers.trendlines.filter((l) => l.kind === 'SUPPORT');
{
  const specs = bg();
  specs[20] = [107, 110, 100, 108];
  specs[40] = [107, 110, 102, 108];
  specs[60] = [107, 110, 104 - 0.0001, 108];          // on the line (100 + 0.1 x 40 = 104) → TOUCH
  const B = from5m(specs);
  const end = (j) => B[j * 5].t + M5;
  eq(lineOf(B, end(44) + LAG).length, 0, 'one swing low is not a line (needs 2 touches)');
  const born = lineOf(B, end(45) + LAG);
  eq(born.length, 1, 'two rising swing lows → one SUPPORT line, created when the 2nd low is confirmed');
  const L0 = born[0];
  ok(L0.createdAt === end(45) && L0.anchors[0].price === 100 && L0.anchors[1].price === 102, 'anchors = the two confirmed lows; createdAt = the 2nd low\'s confirmation close');
  near(L0.slopePerBar, 0.1, 'slope = 2 / 20 bars = 0.1 per bar');
  const later = lineOf(B, end(119) + LAG);
  eq(later.length, 1, 'the low ON the line is a TOUCH, not a second line');
  const Lx = later[0];
  eq(Lx.events.map((e) => e.type), ['CREATED', 'TOUCH', 'BROKEN'], 'history: CREATED → TOUCH → BROKEN, append-only');
  const tEv = Lx.events[1], bEv = Lx.events[2];
  ok(tEv.at === end(65), 'the TOUCH is stamped when that low was confirmed (bar 65 close)');
  ok(bEv.at === end(101) && bEv.close === 108 && Math.abs(bEv.lineAt - 108.1) < 1e-9 && Lx.status === 'BROKEN',
    'BROKEN at the first CLOSE below the line (bar 101: 108 < 108.1), stamped with that candle\'s close');
  eq(core(Lx), core(L0), 'the broken line keeps its anchors and slope — it stays as history');
  ok(lineOf(B, end(100) + LAG)[0].status === 'ACTIVE', 'still ACTIVE one bar before (a touch from above is not a break)');
}
{
  const specs = bg();
  specs[20] = [107, 110, 102, 108];
  specs[40] = [107, 110, 100, 108];
  eq(lineOf(from5m(specs), from5m(specs)[119 * 5].t + M5 + LAG).length, 0, 'falling lows make no SUPPORT line (a support trendline must rise)');
}
{
  const specs = bg();
  specs[20] = [107, 110, 100, 108];
  specs[40] = [107, 110, 102, 108];
  specs[43] = [107, 110, 102.1, 102.2];                // closes below the line (102.3) but is not itself a swing low
  const B = from5m(specs);
  eq(lineOf(B, B[60 * 5].t + M5 + LAG).length, 0, 'a CLOSE beyond the line before it is confirmed → the line is never created');
}
{
  const specs = Array.from({ length: 120 }, () => [103, 106, 100, 102]);
  specs[20] = [103, 112, 100, 102];
  specs[40] = [103, 110, 100, 102];
  const B = from5m(specs);
  const res = run(B, B[60 * 5].t + M5 + LAG).layers.trendlines.filter((l) => l.kind === 'RESISTANCE');
  ok(res.length === 1 && res[0].slopePerBar < 0 && res[0].anchors[0].price === 112, 'two falling swing highs → one RESISTANCE line (mirror rule)');
}

/* ── @test:unit — Fibonacci maths ────────────────────────────────────────────────────────────── */
console.log('\nfib maths');
{
  const st = (ms) => String(ms);
  const up = AC.fibLevels({ id: 'L', dir: 'UP', from: { t: 1, price: 100 }, to: { t: 2, price: 200 }, createdAt: 9 }, ACFG.fib, 'X', st);
  const lv = (f, kind, r) => f.levels.find((x) => x.kind === kind && x.ratio === r).price;
  near(lv(up, 'RETRACEMENT', 0), 200, 'up leg 100→200: 0% = 200 (B)');
  near(lv(up, 'RETRACEMENT', 0.382), 161.8, 'up leg: 38.2% = 161.8');
  near(lv(up, 'RETRACEMENT', 0.5), 150, 'up leg: 50% = 150');
  near(lv(up, 'RETRACEMENT', 0.618), 138.2, 'up leg: 61.8% = 138.2');
  near(lv(up, 'RETRACEMENT', 1), 100, 'up leg: 100% = 100 (A)');
  near(lv(up, 'EXTENSION', 1.618), 261.8, 'up leg: 161.8% extension = 261.8');
  near(lv(up, 'EXTENSION', 2.618), 361.8, 'up leg: 261.8% extension = 361.8');
  const dn = AC.fibLevels({ id: 'L', dir: 'DOWN', from: { t: 1, price: 200 }, to: { t: 2, price: 100 }, createdAt: 9 }, ACFG.fib, 'X', st);
  near(lv(dn, 'RETRACEMENT', 0.618), 161.8, 'down leg 200→100: 61.8% = 161.8');
  near(lv(dn, 'EXTENSION', 1.618), 38.2, 'down leg: 161.8% extension = 38.2');
  ok(up.createdAt === 9 && up.status === 'ACTIVE' && up.info === 'INFO_ONLY', 'a fib is created with its leg and starts ACTIVE');
  const fibs = FULL.layers.fib;
  ok(fibs.filter((f) => f.status === 'ACTIVE').length === 1 && fibs.slice(0, -1).every((f) => f.status === 'SUPERSEDED' && f.events[1].at > f.createdAt),
    'only the last final swing\'s fib is ACTIVE; each earlier one is SUPERSEDED at the next leg\'s time');
  const legs = FULL.layers.zigzag.filter((z) => z.kind === 'ZIGZAG_LEG');
  ok(fibs.every((f) => legs.some((l) => l.id === f.legId && l.createdAt === f.createdAt)), 'every fib sits on a FINAL zigzag leg and is born with it');
  const verts = FULL.layers.zigzag.filter((z) => z.kind === 'ZIGZAG_VERTEX');
  ok(verts.every((v, k) => k === 0 || v.type !== verts[k - 1].type), 'zigzag vertices alternate high / low');
  ok(verts.every((v) => v.createdAt > v.pivotConfirmedAt), 'a vertex is FINAL only after the opposite pivot confirms it (later than its own pivot)');
}

/* ── @test:unit — floor pivots / CPR ─────────────────────────────────────────────────────────── */
console.log('\nCPR');
{
  const specs = Array.from({ length: 150 }, () => [100, 100, 100, 100]);
  specs[3] = [100, 110, 100, 100];
  specs[9] = [100, 100, 90, 100];
  specs[74] = [100, 105, 100, 105];
  const B = from5m(specs);
  const day1Close = slotMs(weekdays('2026-09-01', 1)[0], CLOSE);
  eq(run(B, day1Close + LAG - 1).layers.cpr.length, 0, 'not known before the basis session\'s 15:30 close (+ lag)');
  const c = run(B, day1Close + LAG).layers.cpr;
  eq(c.length, 1, 'known at the basis session close');
  const L = c[0].levels;
  near(L.P, (110 + 90 + 105) / 3, 'P = (H+L+C)/3 = 101.667');
  near(L.BC, 100, 'BC = (H+L)/2 = 100');
  near(L.TC, 2 * L.P - 100, 'TC = 2P - BC = 103.333');
  near(L.R1, 2 * L.P - 90, 'R1 = 2P - L');
  near(L.S1, 2 * L.P - 110, 'S1 = 2P - H');
  near(L.R2, L.P + 20, 'R2 = P + (H-L)'); near(L.S2, L.P - 20, 'S2 = P - (H-L)');
  near(L.R3, 110 + 2 * (L.P - 90), 'R3 = H + 2(P-L)'); near(L.S3, 90 - 2 * (110 - L.P), 'S3 = L - 2(H-P)');
  ok(c[0].createdAt === day1Close && c[0].basisComplete === true, 'createdAt = the 15:30 close; a full session is basisComplete');
  eq(run(B, B[B.length - 1].t + M5 + LAG).layers.cpr[0], c[0], 'the next day\'s bars do not change it');
}

/* ── @test:regression — M1 is the scanner's EMA and the scanner's cross ──────────────────────── */
console.log('\nEMA = the scanner\'s');
{
  const IND = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
  const SIG = require(path.join(ROOT, 'ema-scanner', 'signals.js'));
  const CND = require(path.join(ROOT, 'ema-scanner', 'candles.js'));
  const bars = CND.closedBars(CND.aggregate(W, 5, SCFG), lastT, SCFG);
  const I = SCFG.indicators;
  const f = IND.ema(bars.map((b) => b.c), I.emaFast, I.emaSeed), s = IND.ema(bars.map((b) => b.c), I.emaSlow, I.emaSeed);
  eq(FULL.layers.ema.series[I.emaFast].map((x) => x[1]), f, `EMA${I.emaFast} series = indicators.ema(seed '${I.emaSeed}') exactly`);
  const want = [];
  for (let i = SCFG.warmup.minBars - 1; i < bars.length; i++) { const d = SIG.crossAt(f, s, i); if (d) want.push(`${d === 'UP' ? 'BULL' : 'BEAR'}@${CND.barEnd(bars[i])}`); }
  const got = FULL.layers.ema.crosses.filter((x) => x.pair[0] === I.emaFast && x.pair[1] === I.emaSlow).map((x) => `${x.direction}@${x.crossTime}`);
  eq(got, want, `the ${I.emaFast}/${I.emaSlow} crosses are exactly signals.crossAt's, after the ${SCFG.warmup.minBars}-bar warm-up (${got.length})`);
  const x0 = FULL.layers.ema.crosses[0];
  ok(x0.crossTime === x0.candle.end && x0.candle.end === x0.candle.t + M5, 'cross time = the candle CLOSE (docs/198 §7)');
  ok(FULL.layers.ema.crosses.filter((x) => x.pair[1] === I.emaSlow).every((x) => /^TEST_5M_\d{4}-\d{2}-\d{2}T\d{2}:\d{2}_(BULL|BEAR)$/.test(x.id)), 'scanner-pair ids follow docs/198 §33 (SYMBOL_5M_<close IST>_BULL|BEAR)');
  ok(FULL.layers.ema.crosses.every((x) => x.createdAt >= CND.barEnd(bars[SCFG.warmup.minBars - 1])), 'no cross inside the warm-up');
}

/* ── @test:integration — the HTTP surface ────────────────────────────────────────────────────── */
console.log('\n/api/autochart');
(async () => {
  const routes = {};
  const app = { get: (p, h) => { routes[p] = h; } };
  const call = (p, query) => new Promise((resolve) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
    routes[p]({ query }, res);
  });
  const fetched = [];
  mount(app, {
    now: () => lastT,
    loadRecorded: () => ({ bars: W, detail: 'fixture', kind: 'index' }),
    fetch: async (p) => { fetched.push(p); return { ok: true, kind: 'index', source: 'fake', candles: W.map((b) => [b.t, b.o, b.h, b.l, b.c]) }; },
  });
  ok(typeof routes['/api/autochart'] === 'function' && typeof routes['/api/autochart/config'] === 'function', 'mounts /api/autochart and /api/autochart/config');
  eq((await call('/api/autochart', { tf: '5' })).code, 400, 'no symbol → 400');
  eq((await call('/api/autochart', { symbol: 'NIFTY', tf: '7' })).code, 400, 'tf 7 → 400');
  eq((await call('/api/autochart', { symbol: 'NIFTY', tf: '5', layers: 'ema,calls' })).code, 400, 'unknown layer → 400');
  eq((await call('/api/autochart', { symbol: 'NIFTY', tf: '5', at: 'soon' })).code, 400, 'non-numeric at → 400');
  const live = await call('/api/autochart', { symbol: 'NIFTY', tf: '5', sessions: '0' });
  ok(live.body.ok && live.body.source.kind === 'live' && /\/api\/chart\/candles\?symbol=NIFTY&tf=1&days=15$/.test(fetched[0]), 'no `at` → the existing chart route, 1-minute, 15 days (no new broker path)');
  eq(all(live.body).map((o) => o.id.replace(/^NIFTY_/, 'TEST_')), all(FULL).map((o) => o.id), 'live answer = the engine on the same bars');
  const atS = Math.floor(slotMs(weekdays('2026-09-01', 7)[4], OPEN + 100) / 1000);
  const a1 = await call('/api/autochart', { symbol: 'NIFTY', tf: '5', at: String(atS), layers: 'pivots,cpr', sessions: '0' });
  const a2 = await call('/api/autochart', { symbol: 'NIFTY', tf: '5', at: String(atS * 1000), layers: 'pivots,cpr', sessions: '0' });
  ok(a1.body.source.kind === 'recorded', 'a replay `at` that the recorded files cover → recorded source (fixed history start)');
  eq(Object.keys(a1.body.layers).sort(), ['cpr', 'pivots'], 'layers= returns only the layers asked for');
  eq(a1.body.layers, a2.body.layers, 'at in seconds = at in milliseconds');
  ok(a1.body.asOf.lastClosed.end <= atS * 1000 - LAG, 'nothing after `at` is used');
  const cfg = await call('/api/autochart/config', {});
  ok(cfg.body.ok && cfg.body.fromScanner.emaPeriods.join() === '9,21,50', 'config reports the EMA periods it borrows from the scanner (9/21/50)');
  eq(epochMs('1791351600'), 1791351600000, 'epochMs: seconds → ms');

  /* ── @test:regression — real recorded bars (read only; skipped when absent) ──────────────── */
  console.log('\nreal recorded data (bt-data/stock-1min/RELIANCE)');
  const r = AC.loadRecorded({ symbol: 'RELIANCE' }, ACFG, SCFG);
  if (r.error) { console.log('  - skipped: ' + r.error); }
  else {
    const days = [...new Set(r.bars.map((b) => new Date(b.t + IST).toISOString().slice(0, 10)))].slice(-12);
    const bars = r.bars.filter((b) => new Date(b.t + IST).toISOString().slice(0, 10) >= days[0]);
    const runR = (b, at) => AC.build(b, { symbol: 'RELIANCE', tf: '5', nowMs: at, scfg: SCFG, acfg: ACFG, sessions: 0 });
    const ends = [];
    for (const d of days.slice(-2)) for (let s2 = 0; s2 < 75; s2++) ends.push(slotMs(d, OPEN + s2 * 5) + M5);
    let prev = null, viol = 0, poisonFails = 0, k = 0;
    for (const e of ends) {
      const body = runR(bars, e + LAG);
      const cur = new Map(all(body).map((o) => [o.id, o]));
      if (prev) for (const [id, p] of prev) {
        const c = cur.get(id);
        try { assert.deepStrictEqual(core(c), core(p)); assert.deepStrictEqual(c.events.slice(0, p.events.length), p.events); } catch (_) { viol++; }
      }
      if (k++ % 25 === 0) {
        const cut = body.asOf.lastClosed.end;
        const pz = bars.map((b) => (b.t < cut ? b : { ...b, h: b.h * 2, l: b.l / 2, c: b.c * (b.t % 2 ? 1.7 : 0.4) }));
        try { assert.deepStrictEqual(runR(pz, e + LAG), body); } catch (_) { poisonFails++; }
      }
      prev = cur;
    }
    eq(viol, 0, `RELIANCE, ${ends.length} closed 5-minute bars over the last 2 recorded sessions: zero repaints (${prev.size} objects)`);
    eq(poisonFails, 0, 'RELIANCE: future-data poison at 6 decision times changes nothing');
  }

  console.log(`\n${pass} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
