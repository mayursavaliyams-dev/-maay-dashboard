'use strict';
/**
 * autochart — Auto Chart Pack engine (docs/223-AUTO-CHART-PACK.md). INFO_ONLY drawing objects for a
 * chart: EMA 9/21/50 crosses (M1), confirmed pivots and a zigzag (P1), trendlines through confirmed
 * pivots (M2), Fibonacci levels from the last final swing (M3), classic floor pivots / CPR.
 *
 * POINT IN TIME, NO REPAINT
 *   compute() walks the CLOSED bars once, oldest first, and at bar i uses bars 0..i only. An object
 *   is created at the close of the bar that made it knowable and is never edited afterwards; the only
 *   later change is an appended, time-stamped state event (trendline BROKEN / EXPIRED / TOUCH, fib
 *   SUPERSEDED). `nowMs` (the API's `at`) decides which bars are closed — the scanner's closedBars()
 *   is the only door — so the answer at `at` is exactly what was knowable at `at`.
 *   test/autochart.test.js proves it: bar-by-bar replay, future-data poison, truncation.
 *
 * ONE EMA, ONE CROSS, ONE CANDLE GRID
 *   Candles: the scanner's aggregate() (09:15 anchor, slot-start stamps) and closedBars().
 *   EMA / ATR: the scanner's indicators.ema / atr with the scanner's own periods and seed.
 *   Cross: the scanner's signals.crossAt; cross time = the candle's CLOSE (docs/198 §7).
 *   Nothing here re-implements any of them.
 *
 * No broker call lives in this file. Candles come in as 1-minute bars from the caller (the mount:
 * /api/chart/candles in-process, or recorded files under bt-data/ and data/opt-candles).
 * No order code. Every object carries info: 'INFO_ONLY'.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const IND = require('./ema-scanner/indicators.js');
const CND = require('./ema-scanner/candles.js');
const SIG = require('./ema-scanner/signals.js');
const SCFG = require('./ema-scanner/config.js');

const ROOT = __dirname;
const INFO = 'INFO_ONLY';
const LAYERS = ['ema', 'pivots', 'zigzag', 'trendlines', 'fib', 'cpr'];
const DEFAULT_CFG = path.join(ROOT, 'config', 'autochart.json');

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/* ── config ─────────────────────────────────────────────────────────────────────────────────── */
function loadConfig(file) {
  const f = file || DEFAULT_CFG;
  let c;
  try { c = JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (e) { throw new Error(`autochart config unreadable (${f}): ${e.message}`); }
  const need = (cond, what) => { if (!cond) throw new Error(`autochart config (${f}): ${what}`); };
  const posInt = (v) => Number.isInteger(v) && v > 0;
  need(Array.isArray(c.timeframes) && c.timeframes.length, 'timeframes must be a non-empty list');
  need(posInt(c.pivots && c.pivots.left) && posInt(c.pivots.right), 'pivots.left/right must be positive integers');
  need(isNum(c.zigzag && c.zigzag.minSwingAtr) && c.zigzag.minSwingAtr >= 0, 'zigzag.minSwingAtr must be a number >= 0');
  const T = c.trendlines || {};
  for (const k of ['lookbackPivots', 'minSpanBars', 'maxSpanBars', 'maxAgeBars']) need(posInt(T[k]), `trendlines.${k} must be a positive integer`);
  for (const k of ['touchTolAtr', 'breakTolAtr']) need(isNum(T[k]) && T[k] >= 0, `trendlines.${k} must be a number >= 0`);
  need(Array.isArray(c.fib && c.fib.retracements) && c.fib.retracements.every(isNum), 'fib.retracements must be numbers');
  need(Array.isArray(c.fib.extensions) && c.fib.extensions.every(isNum), 'fib.extensions must be numbers');
  need(Array.isArray(c.ema && c.ema.crossPairs) && c.ema.crossPairs.length, 'ema.crossPairs must be a non-empty list');
  for (const p of c.ema.crossPairs) need(Array.isArray(p) && p.length === 2 && p.every((x) => ['fast', 'slow', 'trend'].includes(x)), 'ema.crossPairs entries are [fast|slow|trend, fast|slow|trend]');
  return c;
}

/** The scanner's config (periods, seed, ATR period, warm-up, finalize lag, session grid). */
function scannerConfig(file) { return SCFG.load(file); }

/* ── time / ids ─────────────────────────────────────────────────────────────────────────────── */
function tfSpec(key, scfg) {
  const k = String(key).toUpperCase();
  if (k === 'D') return { key: 'D', minutes: scfg._derived.closeMin - scfg._derived.openMin, label: '1D' };
  const m = parseInt(k, 10);
  if (!Number.isInteger(m) || m <= 0 || String(m) !== k) return null;
  return { key: String(m), minutes: m, label: `${m}M` };
}
const istStamp = (ms, scfg) => new Date(ms + scfg._derived.tzOffsetMs).toISOString().slice(0, 16);
const idSym = (s) => String(s).toUpperCase().replace(/[^A-Z0-9&]+/g, '-');

/* ── the engine ─────────────────────────────────────────────────────────────────────────────── */
/**
 * compute(bars, o) → every object knowable from the CLOSED bars `bars` (oldest first).
 *   o.symbol, o.tf (tfSpec), o.scfg (scanner config), o.acfg (autochart config), o.nowMs
 * Returns { objects: { ema, pivots, zigzag, trendlines, fib, cpr }, series: { [period]: number[] },
 *           asOf: {...}, internal } — `series` are the scanner's EMA series over `bars`.
 */
function compute(bars, o) {
  const S = o.scfg, A = o.acfg, n = bars.length;
  const I = S.indicators;
  const P = { fast: I.emaFast, slow: I.emaSlow, trend: I.emaTrend };
  const closes = bars.map((b) => b.c);
  const E = {};
  for (const p of new Set([P.fast, P.slow, P.trend])) E[p] = IND.ema(closes, p, I.emaSeed);
  const atr = IND.atr(bars, I.atrPeriod);
  const warmBars = S.warmup.minBars;
  const lagMs = S.candles.finalizeLagSec * 1000;
  const end = (i) => CND.barEnd(bars[i]);
  const pre = `${idSym(o.symbol)}_${o.tf.label}`;
  const st = (ms) => istStamp(ms, S);
  const anchor = (i, price) => ({ t: bars[i].t, end: end(i), price });

  const out = { ema: [], pivots: [], zigzag: [], trendlines: [], fib: [], cpr: [] };
  const L = A.pivots.left, R = A.pivots.right, T = A.trendlines;
  const piv = { HIGH: [], LOW: [] };                 // confirmed pivots, in confirm order: { c, price, obj }
  const lines = [];                                  // { obj, type, c1, p1, c2, slope }
  const zz = { cand: null, lastFinal: null, lastLeg: null };
  let fibActive = null;
  const lastCross = {};                              // pairKey -> index of the latest cross

  /* CPR state: running H/L/C of the current session day */
  let day = null, dH = null, dL = null, dC = null, dLastEnd = null;
  const cprDone = new Set();
  const sessionCloseMs = (d) => CND.istMs(d, S._derived.closeMin, S);
  const makeCpr = (d) => {
    if (cprDone.has(d) || dH === null) return;
    cprDone.add(d);
    const H = dH, Lo = dL, C = dC;
    const Pp = (H + Lo + C) / 3, BC = (H + Lo) / 2, TC = 2 * Pp - BC;
    const at = sessionCloseMs(d);
    out.cpr.push({
      id: `${pre}_CPR_${d}`, layer: 'cpr', kind: 'FLOOR_PIVOTS_CPR', info: INFO,
      basisDay: d, basis: { high: H, low: Lo, close: C, lastBarEnd: dLastEnd },
      basisComplete: dLastEnd >= at,
      appliesTo: 'the next session after basisDay',
      levels: { P: Pp, TC: Math.max(TC, BC), BC: Math.min(TC, BC), R1: 2 * Pp - Lo, S1: 2 * Pp - H,
                R2: Pp + (H - Lo), S2: Pp - (H - Lo), R3: H + 2 * (Pp - Lo), S3: Lo - 2 * (H - Pp) },
      widthPct: Pp ? (Math.abs(TC - BC) / Pp) * 100 : null,
      createdAt: at, confirmedAt: at, status: 'CONFIRMED', events: [{ type: 'CREATED', at }],
    });
  };

  const lineAt = (ln, i) => ln.p1 + ln.slope * (i - ln.c1);
  const beyond = (type, close, y, tol) => (type === 'LOW' ? close < y - tol : close > y + tol);

  const tryCreateLine = (type, p2, i) => {
    if (!isNum(atr[i])) return;
    const list = piv[type];
    let looked = 0;
    for (let j = list.length - 2; j >= 0 && looked < T.lookbackPivots; j--) {
      const p1 = list[j];
      const span = p2.c - p1.c;
      if (span < T.minSpanBars) continue;
      if (span > T.maxSpanBars) break;
      looked++;
      const slope = (p2.price - p1.price) / span;
      if (type === 'LOW' ? !(slope > 0) : !(slope < 0)) continue;     // support rises, resistance falls
      const ln = { type, c1: p1.c, p1: p1.price, c2: p2.c, slope };
      let ok = true;
      for (let k = p1.c + 1; k <= i && ok; k++) {
        const tol = T.breakTolAtr * (isNum(atr[k]) ? atr[k] : 0);
        if (beyond(type, bars[k].c, lineAt(ln, k), tol)) ok = false;
      }
      if (!ok) continue;
      let touches = 2;
      for (const q of list) {
        if (q.c <= p1.c || q.c >= p2.c || !isNum(atr[q.c])) continue;
        if (Math.abs(q.price - lineAt(ln, q.c)) <= T.touchTolAtr * atr[q.c]) touches++;
      }
      const at = end(i);
      ln.obj = {
        id: `${pre}_TL_${type === 'LOW' ? 'SUP' : 'RES'}_${st(bars[p1.c].t)}_${st(bars[p2.c].t)}`,
        layer: 'trendlines', kind: type === 'LOW' ? 'SUPPORT' : 'RESISTANCE', info: INFO,
        anchors: [{ ...anchor(p1.c, p1.price), pivotId: p1.obj.id }, { ...anchor(p2.c, p2.price), pivotId: p2.obj.id }],
        slopePerBar: slope, barsBetween: span, touchesAtCreation: touches,
        createdAt: at, confirmedAt: at, status: 'ACTIVE', events: [{ type: 'CREATED', at }],
      };
      lines.push(ln);
      out.trendlines.push(ln.obj);
      return;
    }
  };

  const feedZigzag = (p, i) => {
    if (!isNum(atr[i])) return;                        // no ATR yet → no swing threshold → not fed
    const minSwing = A.zigzag.minSwingAtr * atr[i];
    if (!zz.cand) { zz.cand = p; return; }
    if (p.type === zz.cand.type) {
      if (p.type === 'HIGH' ? p.price > zz.cand.price : p.price < zz.cand.price) zz.cand = p;
      return;
    }
    if (Math.abs(p.price - zz.cand.price) < minSwing) return;
    const at = end(i), c = zz.cand;
    const v = {
      id: `${pre}_ZZ_${c.type === 'HIGH' ? 'H' : 'L'}_${st(bars[c.c].t)}`, layer: 'zigzag', kind: 'ZIGZAG_VERTEX', info: INFO,
      type: c.type, anchor: anchor(c.c, c.price), pivotId: c.obj.id, pivotConfirmedAt: c.obj.confirmedAt,
      finalizedBy: p.obj.id, createdAt: at, confirmedAt: at, status: 'FINAL', events: [{ type: 'CREATED', at }],
    };
    out.zigzag.push(v);
    if (zz.lastFinal) {
      const a = zz.lastFinal, dir = v.anchor.price > a.anchor.price ? 'UP' : 'DOWN';
      const leg = {
        id: `${pre}_LEG_${st(a.anchor.t)}_${st(v.anchor.t)}`, layer: 'zigzag', kind: 'ZIGZAG_LEG', info: INFO,
        dir, from: { ...a.anchor, vertexId: a.id }, to: { ...v.anchor, vertexId: v.id },
        createdAt: at, confirmedAt: at, status: 'FINAL', events: [{ type: 'CREATED', at }],
      };
      out.zigzag.push(leg);
      if (fibActive) { fibActive.status = 'SUPERSEDED'; fibActive.events.push({ type: 'SUPERSEDED', at, by: `${pre}_FIB_${st(a.anchor.t)}_${st(v.anchor.t)}` }); }
      fibActive = fibLevels(leg, A.fib, pre, st);
      out.fib.push(fibActive);
    }
    zz.lastFinal = v;
    zz.cand = p;
  };

  const onPivot = (type, c, i) => {
    const price = type === 'HIGH' ? bars[c].h : bars[c].l;
    const at = end(i);
    const obj = {
      id: `${pre}_PV_${type === 'HIGH' ? 'H' : 'L'}_${st(bars[c].t)}`, layer: 'pivots', kind: type === 'HIGH' ? 'SWING_HIGH' : 'SWING_LOW', info: INFO,
      anchor: anchor(c, price), left: L, lagBars: R,
      createdAt: at, confirmedAt: at, status: 'CONFIRMED', events: [{ type: 'CREATED', at }],
    };
    out.pivots.push(obj);
    const p = { type, c, price, obj };
    /* a later same-type pivot on an ACTIVE line = TOUCH (an appended event; the line itself is unchanged).
       A pivot that touches a live line does not start a second, nearly identical line. */
    let touched = false;
    if (isNum(atr[c])) {
      for (const ln of lines) {
        if (ln.obj.status !== 'ACTIVE' || ln.type !== type || c <= ln.c2) continue;
        if (Math.abs(price - lineAt(ln, c)) <= T.touchTolAtr * atr[c]) { ln.obj.events.push({ type: 'TOUCH', at, pivotId: obj.id, price, lineAt: lineAt(ln, c) }); touched = true; }
      }
    }
    piv[type].push(p);
    if (!touched) tryCreateLine(type, p, i);
    feedZigzag(p, i);
  };

  for (let i = 0; i < n; i++) {
    const b = bars[i], at = end(i);

    /* CPR: a new session day means the previous one is over (it was knowable at its 15:30 close) */
    if (b.day !== day) { if (day !== null) makeCpr(day); day = b.day; dH = b.h; dL = b.l; dC = b.c; dLastEnd = at; }
    else { if (b.h > dH) dH = b.h; if (b.l < dL) dL = b.l; dC = b.c; dLastEnd = at; }

    /* M2 maintenance first: the bar that closes beyond a line breaks it at this bar's close */
    for (const ln of lines) {
      if (ln.obj.status !== 'ACTIVE') continue;
      const y = lineAt(ln, i);
      const tol = T.breakTolAtr * (isNum(atr[i]) ? atr[i] : 0);
      if (beyond(ln.type, b.c, y, tol)) {
        ln.obj.status = 'BROKEN';
        ln.obj.events.push({ type: 'BROKEN', at, t: b.t, close: b.c, lineAt: y });
      } else if (i - ln.c2 > T.maxAgeBars) {
        ln.obj.status = 'EXPIRED';
        ln.obj.events.push({ type: 'EXPIRED', at, t: b.t, lineAt: y, maxAgeBars: T.maxAgeBars });
      }
    }

    /* M1: EMA crosses, the scanner's definition, only after the scanner's warm-up */
    if (i + 1 >= warmBars) {
      A.ema.crossPairs.forEach((pr, k) => {
        const f = P[pr[0]], s = P[pr[1]];
        const d = SIG.crossAt(E[f], E[s], i);
        if (!d) return;
        const dir = d === 'UP' ? 'BULL' : 'BEAR';
        lastCross[`${f}x${s}`] = i;
        out.ema.push({
          id: `${pre}_${st(at)}_${dir}${k === 0 ? '' : `_E${f}x${s}`}`, layer: 'ema', kind: 'EMA_CROSS', info: INFO,
          pair: [f, s], direction: dir, crossTime: at, candle: { t: b.t, end: at },
          price: b.c, emaFast: E[f][i], emaSlow: E[s][i], gapBefore: !!b.gapBefore,
          createdAt: at, confirmedAt: at, status: 'CONFIRMED', events: [{ type: 'CREATED', at }],
        });
      });
    }

    /* P1: the pivot candidate c = i - R is decided at the close of bar i */
    const c = i - R;
    if (c - L >= 0) {
      let hi = true, lo = true;
      for (let j = c - L; j <= c + R && (hi || lo); j++) {
        if (j === c) continue;
        if (j < c) { if (bars[j].h >= bars[c].h) hi = false; if (bars[j].l <= bars[c].l) lo = false; }
        else { if (bars[j].h > bars[c].h) hi = false; if (bars[j].l < bars[c].l) lo = false; }
      }
      /* an outside bar can be both; the intrabar order is unknown, so a green bar is taken as low-then-high */
      const order = bars[c].c >= bars[c].o ? ['LOW', 'HIGH'] : ['HIGH', 'LOW'];
      for (const t of order) if ((t === 'HIGH' && hi) || (t === 'LOW' && lo)) onPivot(t, c, i);
    }
  }
  /* the last session's CPR exists once its 15:30 close has passed (+ the finalize lag) */
  if (day !== null && isNum(o.nowMs) && o.nowMs >= sessionCloseMs(day) + lagMs) makeCpr(day);

  const last = n - 1;
  const asOf = {
    lastClosed: n ? { t: bars[last].t, end: end(last) } : null,
    barsSinceCross: Object.fromEntries(Object.entries(lastCross).map(([k, i]) => [k, last - i])),
    trendlineAt: lines.filter((ln) => ln.obj.status === 'ACTIVE').map((ln) => ({ id: ln.obj.id, t: bars[last].t, price: lineAt(ln, last) })),
    activeFib: fibActive ? fibActive.id : null,
    _barsSinceCross: '0 = the cross candle is the latest closed candle (the scanner\'s barsAfter convention)',
  };
  return { objects: out, series: E, asOf, warm: n >= warmBars, warmBars };
}

/** Fibonacci levels of one final leg (pure maths, exported for the test). */
function fibLevels(leg, F, pre, st) {
  const A = leg.from.price, B = leg.to.price, range = B - A;
  const at = leg.createdAt;
  return {
    id: `${pre}_FIB_${st(leg.from.t)}_${st(leg.to.t)}`, layer: 'fib', kind: 'FIB_RETRACEMENT_EXTENSION', info: INFO,
    legId: leg.id, dir: leg.dir, from: leg.from, to: leg.to,
    levels: [
      ...F.retracements.map((r) => ({ kind: 'RETRACEMENT', ratio: r, price: B - r * range })),
      ...F.extensions.map((e) => ({ kind: 'EXTENSION', ratio: e, price: A + e * range })),
    ],
    createdAt: at, confirmedAt: at, status: 'ACTIVE', events: [{ type: 'CREATED', at }],
  };
}

/**
 * build(bars1m, q) → the API answer.
 *   q: { symbol, tf: '3'|'5'|'15'|'60'|'D', nowMs, layers?: string[], since?: ms|null,
 *        sessions?: int, candles?: bool, scfg, acfg, source? }
 * bars1m: 1-minute bars { t, o, h, l, c, v } (CND.fromDhanRows shape).
 */
function build(bars1m, q) {
  const S = q.scfg, A = q.acfg;
  const tf = tfSpec(q.tf, S);
  if (!tf) throw new Error(`bad timeframe ${q.tf}`);
  const nowMs = q.nowMs;
  /* explicit truncation: nothing that STARTS at or after `at` is even looked at */
  const pre = (bars1m || []).filter((b) => b.t < nowMs);
  const closed = CND.closedBars(CND.aggregate(pre, tf.minutes, S), nowMs, S);
  const r = compute(closed, { symbol: q.symbol, tf, scfg: S, acfg: A, nowMs });
  const layers = (q.layers && q.layers.length ? q.layers : LAYERS).filter((l) => LAYERS.includes(l));

  /* display window: created since `since`, or in the last `sessions` sessions of the data; ACTIVE objects always */
  let since = isNum(q.since) ? q.since : null;
  if (since === null) {
    const nS = Number.isInteger(q.sessions) ? q.sessions : A.output.sessions;
    const days = [...new Set(closed.map((b) => b.day))];
    since = nS > 0 && days.length > nS ? CND.istMs(days[days.length - nS], 0, S) : -Infinity;
  }
  const keep = (x) => x.createdAt >= since || x.status === 'ACTIVE';

  const body = {
    ok: true, info: INFO,
    note: 'Information only: chart drawings computed from CLOSED candles. Not a CALL/PUT, not advice, no order is ever placed.',
    symbol: q.symbol, tf: tf.key, tfMinutes: tf.minutes, at: nowMs,
    asOf: r.asOf, bars: closed.length, warm: r.warm, warmBars: r.warmBars,
    firstBar: closed.length ? closed[0].t : null, window: { since: isFinite(since) ? since : null },
    source: q.source || null, layers: {},
  };
  const I = S.indicators;
  if (layers.includes('ema')) {
    const periods = [...new Set([I.emaFast, I.emaSlow, I.emaTrend])];
    const series = {};
    for (const p of periods) series[p] = closed.map((b, i) => [b.t, r.series[p][i]]).filter((x) => x[0] >= since);
    body.layers.ema = { periods, seed: I.emaSeed, warmBars: r.warmBars, series, crosses: r.objects.ema.filter(keep) };
  }
  for (const l of ['pivots', 'zigzag', 'trendlines', 'fib', 'cpr']) if (layers.includes(l)) body.layers[l] = r.objects[l].filter(keep);
  if (q.candles) body.candles = closed.filter((b) => b.t >= since).map((b) => [b.t, b.o, b.h, b.l, b.c]);
  body.definitions = {
    timestamps: 'epoch ms. anchor.t = the candle\'s slot START (09:15 grid); anchor.end / createdAt / confirmedAt / event.at = a candle CLOSE. An object is in the answer once at >= createdAt + finalizeLagSec.',
    finalizeLagSec: S.candles.finalizeLagSec,
    pivots: `swing high: strictly above the ${A.pivots.left} bars before, >= the ${A.pivots.right} bars after; confirmed ${A.pivots.right} bars later`,
    states: 'ema/pivots/cpr CONFIRMED · zigzag FINAL · trendlines ACTIVE→BROKEN|EXPIRED (+TOUCH events) · fib ACTIVE→SUPERSEDED. Every change is an appended event with its own time.',
  };
  return body;
}

/* ── recorded candle sources (read only) ────────────────────────────────────────────────────── */
const _fileCache = new Map();                          // file -> { mtimeMs, bars }
function _cached(file, maxFiles, parse) {
  const stat = fs.statSync(file);
  const hit = _fileCache.get(file);
  if (hit && hit.mtimeMs === stat.mtimeMs) return hit.bars;
  const bars = parse(fs.readFileSync(file));
  if (_fileCache.size >= maxFiles) _fileCache.delete(_fileCache.keys().next().value);
  _fileCache.set(file, { mtimeMs: stat.mtimeMs, bars });
  return bars;
}

/**
 * Recorded 1-minute bars for a symbol, or { error }.
 *   q: { symbol, strike?, type?, nowMs }   acfg.recorded: paths relative to `root`
 * Stocks: bt-data/stock-1min/<SYM>.json.gz. Indices: bt-data/<name>-1min.json. Index options:
 * data/opt-candles/<day>.json (only acfg.recorded.optDays days up to `at`: the key has no expiry).
 */
function loadRecorded(q, acfg, scfg, root = ROOT) {
  const R = acfg.recorded, sym = String(q.symbol).toUpperCase();
  const max = R.maxCachedFiles || 6;
  if (q.strike !== undefined && q.strike !== null) {
    const dir = path.join(root, R.optDir);
    if (!fs.existsSync(dir)) return { error: `no recorded option candles (${R.optDir} missing)` };
    const atDay = new Date((isNum(q.nowMs) ? q.nowMs : Date.now()) + scfg._derived.tzOffsetMs).toISOString().slice(0, 10);
    const days = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).filter((d) => d <= atDay).sort().slice(-Math.max(1, R.optDays || 1));
    const key = `${sym}|${q.strike}|${q.type}`;
    const rows = [];
    for (const d of days) {
      const series = _cached(path.join(dir, `${d}.json`), max, (buf) => JSON.parse(buf.toString('utf8')).series || {});
      for (const r of series[key] || []) rows.push({ ts: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: null });
    }
    if (!rows.length) return { error: `no recorded candles for ${key} in ${days.join(', ') || 'any day'} (data/opt-candles holds index options only, about 40 days)` };
    return { bars: CND.fromDhanRows(rows).bars, detail: `${R.optDir} ${days.join(',')} ${key}`, kind: 'option' };
  }
  if (R.indexFiles && R.indexFiles[sym]) {
    const f = path.join(root, R.indexFiles[sym]);
    if (!fs.existsSync(f)) return { error: `recorded index file missing: ${R.indexFiles[sym]}` };
    const bars = _cached(f, max, (buf) => CND.fromDhanRows(JSON.parse(buf.toString('utf8')).map((r) =>
      ({ ts: Date.parse(r[0]), open: r[1], high: r[2], low: r[3], close: r[4], volume: null }))).bars);
    return { bars, detail: R.indexFiles[sym], kind: 'index' };
  }
  const f = path.join(root, R.stockDir, `${sym}.json.gz`);
  if (!fs.existsSync(f)) return { error: `no recorded 1-minute file for ${sym} (${R.stockDir} holds 100 F&O stocks; indices: ${Object.keys(R.indexFiles || {}).join(', ')})` };
  const bars = _cached(f, max, (buf) => CND.fromDhanRows(JSON.parse(zlib.gunzipSync(buf).toString('utf8')).bars || []).bars);
  return { bars, detail: `${R.stockDir}/${sym}.json.gz`, kind: 'equity' };
}

/** /api/chart/candles?tf=1 answer → 1-minute bars (the chart route's own broker read, nothing new). */
function fromChartCandles(d) {
  const rows = ((d && d.candles) || []).map((c) => ({ ts: c[0], open: c[1], high: c[2], low: c[3], close: c[4], volume: null }));
  return CND.fromDhanRows(rows).bars;
}

module.exports = { build, compute, fibLevels, loadConfig, scannerConfig, loadRecorded, fromChartCandles, tfSpec, LAYERS, INFO, DEFAULT_CFG };
