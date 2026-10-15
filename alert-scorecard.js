#!/usr/bin/env node
'use strict';
/**
 * alert-scorecard.js — T37: how good was every alert the alerts engine fired, measured on REAL stored premiums,
 * after costs, against a RANDOM side at the same minute. Read only, paper only: no order code, no broker call,
 * no network. Writes data/alerts-engine/scorecard.json (atomic). GET /api/alerts-engine/scorecard serves it.
 *
 *   node alert-scorecard.js                     every stored alerts-<day>.jsonl from 2026-10-09 on
 *   node alert-scorecard.js --from 2026-10-09 --to 2026-10-11 --iter 2000 --seed 20261011 --dry
 *
 * WHAT IS MEASURED (owner order 2026-10-11, STEP 2):
 *   entry alert   a P1 / P2 alert. P3 (risk of an open paper position), P4 (info) and P5 (system) are not entries:
 *                 counted, never traded.
 *   contract      the alerted contract (sym / CE|PE / strike). writersCovering → the covered contract (Phase 4 F5:
 *                 CSC → CE, PSC → PE, the writing strike). An alert with a CALL / PUT side but no strike (emaCross on
 *                 a stock, squeezeBreakout) → the ATM strike of that side at the signal minute, chosen HERE (said on
 *                 the row). heavyWriting (descriptive, no side), silentBuildup, oiWallShift → no contract: the
 *                 UNDERLYING move is measured instead (and said so). heavyWriting is signed by the writing reading
 *                 (CALL writing → down, PUT writing → up); silentBuildup / oiWallShift have no direction → unsigned.
 *   premium path  index: data/opt-candles/<day>.json (1-min OHLC); stock: data/blast-watch/min/<day>.jsonl.gz
 *                 (1-min LTP, so o = h = l = c). Missing → "unmeasured" with the reason. Never invented.
 *   trade         bt-phase4-sim.js simulate(), the Phase 4 rules unchanged: signal candle = the 1-min candle that
 *                 closed before the alert minute (the engine evaluates the minute that just closed); fill = its close
 *                 + half the measured spread (bt-phase4-data.spreadPct) + 2 ticks; path = the candles after it;
 *                 SL −30 %, partial 50 % at +40 %, target +60 %, trail (5-min close × EMA21 / Supertrend 10,3 of the
 *                 underlying, after the partial), square-off 15:15; lots = floor(₹25,000 / (fill × lot)), 0 lots →
 *                 counted "0-lot" (multiples still measured, no ₹ result); costs charges.js.
 *   multiples     max high after entry ÷ fill to square-off (independent of the exits): +40 %, 2X, 5X; minutes to
 *                 2X from the entry. SL = the simulated exit was the −30 % stop.
 *   RANDOM (B0)   same minute, same underlying, the SAME distance from spot, side drawn by a seeded coin (CE or PE —
 *                 one of the two is the alert's own contract). Each of `iter` draws gives a PF over the group's
 *                 paired alerts (both sides measured with ≥ 1 lot); B0 = the median of those PFs, p95 their 95th
 *                 percentile, pct = the percentile of the rule's own PF among them. BEATS RANDOM = PF > p95.
 *   underlying    signed % move signal close → last candle before square-off; PF = Σ gains ÷ Σ losses of the signed
 *                 moves (NOT after costs: there is no instrument); random = a random sign per alert.
 *   n < 30        "Not enough data" (no verdict).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const sw = require('./safe-write.js');

const ROOT = __dirname;
const IST = 330 * 60000;
const OPEN = 9 * 60 + 15;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minOf = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r1 = (v) => (isNum(v) ? Math.round(v * 10) / 10 : null);
const pct = (k, n) => (n > 0 ? r1((100 * k) / n) : null);
const median = (a) => { const b = a.filter(isNum).sort((x, y) => x - y); if (!b.length) return null; const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const quantile = (sorted, q) => { if (!sorted.length) return null; const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1)); return sorted[i]; };
const INDICES = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY', 'BANKEX']);

/* T132 (2026-10-13): bars 'sampled' (default, the stored minute samples) | 'official' (Dhan 1-min exchange candles from
   bt-data/official-opt-1min via tools/official-option-bars.js; the contract universe, ATM pick and mirror strike stay the
   sampled ones, so only the bars change). spotSource 'sampled' | 'official' (stock underlying: blast-watch LTP vs Dhan
   official 1-min od-forward / stock-1min; index underlying is the official bt-data 1-min in both). */
const DEFAULTS = Object.freeze({ from: '2026-10-09', to: null, iter: 2000, seed: 20261011, minN: 30, capital: 25000, tick: 0.05, slipTicks: 2, staleMin: 3, bars: 'sampled', spotSource: null });
const OUT_FILE = path.join(ROOT, 'data', 'alerts-engine', 'scorecard.json');
const OUT_FILE_OFFICIAL = path.join(ROOT, 'data', 'alerts-engine', 'scorecard-official.json');

/** T132: swap every stored series' bars for the official 1-min bars of the same contract (same universe). A contract
 *  with no official bars keeps an EMPTY path and the reason (offWhy) — never the sampled bars. → coverage counts */
function applyOfficial(store, OB, day) {
  const cov = { index: { contracts: 0, official: 0 }, stock: { contracts: 0, official: 0 } };
  for (const arr of store.by.values()) for (const s of arr) {
    const part = INDICES.has(s.sym) ? cov.index : cov.stock;
    part.contracts++;
    const off = OB.get(s.sym, s.type, s.strike, s.expiry);
    if (off && off.length) { s.bars = off.map((b) => ({ t: b.t, m: minOf(b.t), o: b.o, h: b.h, l: b.l, c: b.c })); s.src = 'Dhan official 1-min OHLC'; s.offWhy = null; part.official++; }
    else { s.bars = []; s.src = 'official (none)'; s.offWhy = OB.missingWhy(s.sym, s.type, s.strike, s.expiry); }
  }
  for (const p of [cov.index, cov.stock]) p.pct = p.contracts ? r1((100 * p.official) / p.contracts) : null;
  return cov;
}

/* ── the owner's exit numbers (config/option-system.json — the Phase 4 simulator reads the same keys) ── */
function exitConfig() {
  const OC = require('./option-config.js').load();
  const t = OC.option_trade, s = OC.session;
  const hhmm = (x) => { const [h, m] = String(x).split(':').map(Number); return h * 60 + m; };
  return {
    slipTicks: t.slippage_ticks,
    cfg: { slPct: t.sl_pct, targetPct: t.target_pct, partialPct: t.partial_book_pct, partialQtyPct: t.partial_book_qty_pct, squareOffMin: hhmm(s.square_off), tfMin: 1 },
    trail: { ema: (OC.ema && OC.ema.slow) || 21, stLen: (OC.indicators && OC.indicators.supertrend_period) || 10, stMult: (OC.indicators && OC.indicators.supertrend_mult) || 3 },
  };
}

/* ════════════════════════════════════════════ data (read only) ════════════════════════════════════════════ */

/** alerts-<day>.jsonl days on disk (quarantine files excluded), from ≤ day ≤ to */
function alertDays(dir, from, to) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return names.map((f) => /^alerts-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(f)).filter(Boolean).map((m) => m[1])
    .filter((d) => (!from || d >= from) && (!to || d <= to)).sort();
}
function readAlerts(dir, day) {
  const f = path.join(dir, `alerts-${day}.jsonl`);
  const rows = []; let bad = 0;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let o = null; try { o = JSON.parse(line); } catch (e) { bad++; continue; }
    if (o && o.rule && isNum(o.at)) rows.push(o); else bad++;
  }
  return { rows, bad };
}

/** a store of 1-min premium series: key SYM|TYPE|strike → [{ expiry, src, bars }] */
function newStore() {
  const by = new Map();
  return {
    by,
    add(sym, type, strike, expiry, src, bars) { const k = `${sym}|${type}|${strike}`; let a = by.get(k); if (!a) { a = []; by.set(k, a); } a.push({ sym, type, strike, expiry: expiry || null, src, bars }); },
    get(sym, type, strike, expiry) { const a = by.get(`${sym}|${type}|${strike}`); if (!a) return null; return (expiry && a.find((x) => x.expiry === expiry)) || a.find((x) => !x.expiry) || a[0]; },
    strikes(sym, type) { const out = []; for (const [k, a] of by) { const [s, t, ks] = k.split('|'); if (s === sym && t === type && a.length) out.push(Number(ks)); } return out.sort((x, y) => x - y); },
  };
}

/** index options: data/opt-candles/<day>.json series "INST|strike|TYPE" → [[t, o, h, l, c], …] */
function loadIndexOptions(store, dir, day) {
  const f = path.join(dir, `${day}.json`);
  const j = sw.readJsonSync(f, { fallback: null });
  if (!j || !j.series || typeof j.series !== 'object') return { ok: false, file: path.basename(f), contracts: 0 };
  let n = 0;
  for (const [k, arr] of Object.entries(j.series)) {
    const [sym, ks, type] = k.split('|'); const strike = Number(ks);
    if (!sym || !isNum(strike) || (type !== 'CE' && type !== 'PE') || !Array.isArray(arr)) continue;
    const bars = [];
    for (const b of arr) { if (!Array.isArray(b) || !isNum(b[0]) || !(b[4] > 0)) continue; bars.push({ t: b[0], m: minOf(b[0]), o: b[1], h: b[2], l: b[3], c: b[4] }); }
    bars.sort((x, y) => x.t - y.t);
    if (bars.length) { store.add(sym, type, strike, null, 'opt-candles 1-min OHLC', bars); n++; }
  }
  return { ok: true, file: path.basename(f), contracts: n };
}

/** stock options + stock spot: data/blast-watch/min/<day>.jsonl.gz (a `keys` line, then {m, p[]} per minute) */
function loadStockMinutes(store, spots, dir, day) {
  const f = path.join(dir, `${day}.jsonl.gz`);
  let buf; try { buf = fs.readFileSync(f); } catch (e) { if (e.code === 'ENOENT') return { ok: false, file: path.basename(f), contracts: 0 }; throw e; }
  const text = zlib.gunzipSync(buf).toString('utf8');
  const base = dayStart(day);
  const ser = new Map(); let keys = [];
  for (const line of text.split('\n')) {
    if (!line) continue; let x; try { x = JSON.parse(line); } catch (e) { continue; }   // a torn last minute is skipped, counted nowhere else
    if (Array.isArray(x.keys)) { keys = x.keys; continue; }
    if (!Array.isArray(x.p) || !isNum(x.m)) continue;
    for (let j = 0; j < keys.length && j < x.p.length; j++) {
      const p = x.p[j]; if (!(isNum(p) && p > 0)) continue;
      let s = ser.get(keys[j]); if (!s) { s = []; ser.set(keys[j], s); }
      if (s.length && s[s.length - 1].m === x.m) continue;
      s.push({ t: base + x.m * 60e3, m: x.m, o: p, h: p, l: p, c: p });
    }
  }
  let n = 0;
  for (const [k, bars] of ser) {
    bars.sort((a, b) => a.t - b.t);
    if (k.startsWith('S:')) { const sym = k.slice(2); if (!spots.has(sym)) spots.set(sym, bars); continue; }
    const [sym, type, ks, exp] = k.split('|'); const strike = Number(ks);
    if (!sym || !isNum(strike) || (type !== 'CE' && type !== 'PE')) continue;
    store.add(sym, type, strike, exp || null, 'blast-watch 1-min LTP', bars); n++;
  }
  return { ok: true, file: path.basename(f), contracts: n };
}

/* ════════════════════════════════════════════ pure helpers (tested) ════════════════════════════════════════════ */

/** score bucket of an alert: its 1-10 score / strength (alerts-engine alertScore) */
function scoreBucket(score) {
  if (!isNum(score)) return 'no score';
  if (score < 5) return '1-4';
  if (score < 7) return '5-6';
  if (score < 9) return '7-8';
  return '9-10';
}
/** the underlying symbol an alert is about */
function symOf(a) {
  if (a.contract && a.contract.sym) return a.contract.sym;
  const s = String(a.subject || '').trim().split(/\s+/)[0];
  return s && /^[A-Z0-9&_-]+$/.test(s) ? s : null;
}
/**
 * what an alert names → { kind: 'contract' | 'side' | 'underlying' | 'none', type, strike, expiry, dir, basis }
 *   contract    sym / CE|PE / strike given (writersCovering: the covered contract)
 *   side        CALL / PUT, no strike → the ATM strike of that side is picked at the signal minute
 *   underlying  no side, no strike → the underlying move (dir +1 / −1 / null)
 */
function legOf(a) {
  const f = a.fields || {};
  const c = a.contract;
  if (c && (c.type === 'CE' || c.type === 'PE') && isNum(Number(c.strike)) && c.strike !== null) return { kind: 'contract', type: c.type, strike: Number(c.strike), expiry: c.expiry || null, dir: null, basis: 'the alerted contract' };
  const w = f.writing;
  if (a.rule === 'writersCovering' && w && (w.type === 'CE' || w.type === 'PE') && isNum(w.strike)) return { kind: 'contract', type: w.type, strike: w.strike, expiry: null, dir: null, basis: 'the covered contract (Phase 4 F5: CSC → CE, PSC → PE)' };
  const side = String(f.side || '');
  if (side === 'CALL' || side === 'PUT') return { kind: 'side', type: side === 'CALL' ? 'CE' : 'PE', strike: null, expiry: (c && c.expiry) || null, dir: side === 'CALL' ? 1 : -1, basis: 'side without a strike → ATM of that side picked by the scorecard' };
  if (a.rule === 'heavyWriting' && w && (w.cls === 'CW' || w.cls === 'PW')) return { kind: 'underlying', type: null, strike: null, expiry: null, dir: w.cls === 'CW' ? -1 : 1, basis: 'no side (descriptive) → underlying move, signed by the writing reading (CALL writing → down, PUT writing → up)' };
  return { kind: 'underlying', type: null, strike: null, expiry: null, dir: null, basis: 'no side, no strike → underlying move (unsigned)' };
}
/** the latest bar with m ≤ sigM and m ≥ sigM − stale (bars sorted by time) */
function barAtOrBefore(bars, sigM, stale) {
  let sig = null;
  for (const b of bars) { if (b.m > sigM) break; if (b.m >= sigM - stale) sig = b; }
  return sig;
}
/** the strike grid step of a sorted strike list (the smallest gap that occurs at least twice, else the smallest) */
function stepOf(strikes) {
  const gaps = new Map();
  for (let i = 1; i < strikes.length; i++) { const g = r2(strikes[i] - strikes[i - 1]); if (g > 0) gaps.set(g, (gaps.get(g) || 0) + 1); }
  const all = [...gaps.keys()].sort((a, b) => a - b);
  return all.find((g) => gaps.get(g) >= 2) || all[0] || null;
}
/** the stored strike nearest to `target`, within half a step (else null: outside the stored ladder) */
function nearestStrike(strikes, target) {
  if (!strikes.length || !isNum(target)) return null;
  const step = stepOf(strikes);
  let best = null;
  for (const k of strikes) if (best === null || Math.abs(k - target) < Math.abs(best - target)) best = k;
  if (step && Math.abs(best - target) > step / 2 + 1e-9) return null;
  if (!step && Math.abs(best - target) > 1e-9) return null;
  return best;
}
/** the same distance from spot on the other side: CE K ↔ PE (2S − K) */
const mirrorTarget = (spot, strike) => 2 * spot - strike;
/** profit factor; Infinity when there are wins and no losses; null when there is nothing */
function pf(xs) {
  let w = 0, l = 0; for (const x of xs) { if (x > 0) w += x; else l -= x; }
  if (l > 0) return w / l;
  return w > 0 ? Infinity : null;
}
const pfOut = (v) => (v === Infinity ? 'inf' : r2(v));
/**
 * the random-side bootstrap. pairs: [[own, other], …] (₹ or signed %), the rule's own result is pairs[i][0].
 * Each draw picks one of the two per pair with a seeded coin → a PF. → { ownPF, b0, p95, pct, beats, iter }
 */
function randomSide(pairs, { iter = 2000, seed = 1 } = {}) {
  const SIM = require('./bt-phase4-sim.js');
  const rnd = SIM.mulberry32(seed);
  const ownPF = pf(pairs.map((p) => p[0]));
  const draws = [];
  for (let k = 0; k < iter; k++) { const xs = pairs.map((p) => (rnd() < 0.5 ? p[0] : p[1])); const v = pf(xs); draws.push(v === null ? 0 : v); }
  draws.sort((a, b) => a - b);
  const o = ownPF === null ? 0 : ownPF;
  let below = 0, eq = 0; for (const d of draws) { if (d < o) below++; else if (d === o) eq++; }
  const p95 = quantile(draws, 0.95);
  return { ownPF, b0: quantile(draws, 0.5), p95, pct: r1((100 * (below + eq / 2)) / draws.length), beats: o > p95, iter };
}

/* ════════════════════════════════════════════ the trail (underlying 5-min) ════════════════════════════════════════════ */

function trailMaker(spotRowsAllDays, day, P) {
  const AE = require('./alerts-engine.js');
  const base5 = new Map();
  for (const r of spotRowsAllDays) {
    const d = ymd(r.t); const off = r.m - OPEN; if (off < 0) continue;
    const start = dayStart(d) + (OPEN + Math.floor(off / 5) * 5) * 60e3;
    let b = base5.get(start); if (!b) { b = { t: start, h: r.h, l: r.l, c: r.c }; base5.set(start, b); }
    else { if (r.h > b.h) b.h = r.h; if (r.l < b.l) b.l = r.l; b.c = r.c; }
  }
  const u5 = [...base5.values()].sort((a, b) => a.t - b.t);
  const idx = new Map(u5.map((b, i) => [b.t, i]));
  const ema = AE.emaSeries(u5.map((b) => b.c), P.ema);
  const st = AE.supertrend(u5, P.stLen, P.stMult) || [];
  const d0 = dayStart(day);
  return (type) => (bar) => {
    const end = bar.m + 1; if ((end - OPEN) % 5 !== 0) return false;     // only on a 5-min close
    const i = idx.get(d0 + (end - 5) * 60e3); if (i === undefined || i < P.ema) return false;
    const c = u5[i].c, e = ema[i], d = st[i];
    const emaX = isNum(e) ? (type === 'CE' ? c < e : c > e) : false;
    const stX = d ? (type === 'CE' ? d === -1 : d === 1) : false;
    return emaX || stX;
  };
}

/* ════════════════════════════════════════════ one trade ════════════════════════════════════════════ */

function tradeOn(series, a, ctx, refPx = null) {
  const SIM = require('./bt-phase4-sim.js');
  const M = minOf(a.at);
  const sig = barAtOrBefore(series.bars, M, ctx.staleMin);
  const useAlert = isNum(refPx) && refPx > 0;
  if (!sig && !useAlert) return { measured: false, why: `no premium in the ${ctx.staleMin + 1} minutes up to the alert` };
  const ref = useAlert ? refPx : sig.c;
  const pathBars = series.bars.filter((b) => b.m > M);
  const spot = ctx.spotAt(M);
  const step = ctx.step;
  const otm = isNum(spot) && step ? Math.max(0, Math.round((series.type === 'CE' ? series.strike - spot : spot - series.strike) / step)) : 0;
  const expiry = series.expiry || ctx.expiry;
  const calDte = expiry ? Math.round((Date.parse(expiry) - Date.parse(ctx.day)) / 86400e3) : null;
  const sp = ctx.DATA.spreadPct(ctx.sym, { otmSteps: otm, calendarDte: calDte, tradingDte: expiry ? ctx.DATA.sessionsTo(ctx.day, expiry) : null });
  if (!isNum(sp.pct)) return { measured: false, why: 'no measured spread for the symbol' };
  if (!(ctx.lot > 0)) return { measured: false, why: 'lot size unknown' };
  const args = { path: pathBars, ref, half: sp.pct / 200, tick: ctx.tick, slipTicks: ctx.slipTicks, lot: ctx.lot, capital: ctx.capital, cfg: ctx.cfg, trail: ctx.trail(series.type), entryMs: dayStart(ctx.day) + (M + 1) * 60e3 };
  const r = SIM.simulate(args);
  const zeroLot = !!(r.skipped && /^0-lot/.test(r.skipped));
  const m = zeroLot ? SIM.simulate({ ...args, capital: 1e15 }) : r;     // the multiples do not depend on the lots
  if (m.skipped) return { measured: false, why: m.skipped };
  return {
    measured: true, src: series.src, type: series.type, strike: series.strike, alertHm: hm(M), refFrom: useAlert ? 'the premium on the alert' : `stored price ${hm(sig.m)}`, ref: r2(ref), storedAtAlert: sig ? r2(sig.c) : null, fill: m.fill, spreadPct: r2(sp.pct), otmSteps: otm,
    // Preserve what was actually priced; ctx.expiry is an intended-contract fallback, not series identity evidence.
    expiry: series.expiry || null, measuredExpirySource: series.expiry ? 'selected-series' : null,
    entryAt: args.entryMs, exitAt: isNum(m.exitAt) ? m.exitAt : null, chargesRs: zeroLot ? null : r2(r.chargesRs),
    lots: zeroLot ? 0 : r.lots, zeroLot, netRs: zeroLot ? null : r2(r.netRs), exitWhy: m.exitWhy,
    maxMult: r2(m.maxMult), reached40: m.maxMult >= 1.4 - 1e-9, sl: /^SL/.test(String(m.exitWhy || '')), reached2x: m.reached2x, reached5x: m.reached5x, min2x: m.min2x,
  };
}

function underlyingOn(spotBars, a, dir, ctx) {
  const M = minOf(a.at);
  const sig = spotBars ? barAtOrBefore(spotBars, M, ctx.staleMin) : null;
  if (!sig) return { measured: false, why: spotBars ? `no underlying price in the ${ctx.staleMin + 1} minutes up to the alert` : 'no underlying minute prices stored' };
  const after = spotBars.filter((b) => b.m > M && b.m + 1 <= ctx.cfg.squareOffMin);
  if (!after.length) return { measured: false, why: 'no underlying candle after the alert before square-off' };
  let hi = -Infinity, lo = Infinity; for (const b of after) { if (b.h > hi) hi = b.h; if (b.l < lo) lo = b.l; }
  const close = after[after.length - 1].c;
  const move = (100 * (close - sig.c)) / sig.c;
  return { measured: true, sigHm: hm(sig.m), ref: sig.c, movePct: r2(move), absMovePct: r2(Math.abs(move)), upPct: r2((100 * (hi - sig.c)) / sig.c), downPct: r2((100 * (lo - sig.c)) / sig.c), dir, signedPct: dir ? r2(dir * move) : null };
}

/** T72: an exit warning on an open paper leg → { measured, ref, atSquareOff, holdPct (signed by long/short), warningRight } */
function exitWarnOn(series, a, short, ctx) {
  const M = minOf(a.at);
  const sig = barAtOrBefore(series.bars, M, ctx.staleMin);
  if (!sig) return { measured: false, why: `no premium in the ${ctx.staleMin + 1} minutes up to the warning` };
  const after = series.bars.filter((b) => b.m > M && b.m + 1 <= ctx.cfg.squareOffMin);
  if (!after.length) return { measured: false, why: 'no premium after the warning before square-off' };
  const last = after[after.length - 1].c;
  const hold = (100 * (short ? sig.c - last : last - sig.c)) / sig.c;
  return { measured: true, warnHm: hm(M), ref: sig.c, atSquareOff: last, holdPct: r2(hold), warningRight: hold < 0 };
}

/* ════════════════════════════════════════════ build ════════════════════════════════════════════ */

function build(opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const AE = require('./alerts-engine.js');
  const DATA = opts.DATA || require('./bt-phase4-data.js');
  const X = opts.exit || exitConfig();
  const dirs = { alerts: o.alertsDir || path.join(ROOT, 'data', 'alerts-engine'), optCandles: o.optCandlesDir || path.join(ROOT, 'data', 'opt-candles'), blastMin: o.blastMinDir || path.join(ROOT, 'data', 'blast-watch', 'min') };
  const days = alertDays(dirs.alerts, o.from, o.to);
  const official = o.bars === 'official';
  const spotSource = o.spotSource || (official ? 'official' : 'sampled');
  const OB = official ? (o.officialLoader || require('./tools/official-option-bars.js').loader) : null;
  const rows = [], dayInfo = [];
  for (const day of days) {
    const { rows: alerts, bad } = readAlerts(dirs.alerts, day);
    const store = newStore(), spotsBlast = new Map();
    const ix = loadIndexOptions(store, dirs.optCandles, day);
    const st = loadStockMinutes(store, spotsBlast, dirs.blastMin, day);
    let trading = null; try { trading = require('./market-calendar.js').isTradingDay(day); } catch (e) { trading = null; }
    const offDay = official ? OB(day) : null;
    const officialCoverage = official ? { file: offDay.ok, why: offDay.ok ? null : offDay.why, ...applyOfficial(store, offDay, day) } : null;
    dayInfo.push({ day, alerts: alerts.length, badLines: bad, tradingDay: trading, indexPremiums: ix, stockPremiums: st, ...(official ? { officialCoverage } : {}) });
    const spotCache = new Map(), trailCache = new Map();
    const spotOf = (sym) => {
      if (spotCache.has(sym)) return spotCache.get(sym);
      let all = [];
      try {
        const m = DATA.loadSpot1m(sym);
        const ks = [...m.keys()].filter((d) => d <= day).sort().slice(-6);
        for (const d of ks) for (const r of m.get(d)) all.push({ t: r.ts, m: r.m, o: r.open, h: r.high, l: r.low, c: r.close });
      } catch (e) { all = []; }
      let todays = all.filter((r) => ymd(r.t) === day);
      let src = 'bt-data 1-min (Phase 4 loader)';
      if (spotSource !== 'official' && !INDICES.has(sym) && spotsBlast.has(sym)) { todays = spotsBlast.get(sym); all = all.filter((r) => ymd(r.t) !== day).concat(todays); src = 'blast-watch spot LTP'; }
      const v = { todays, all, src };
      spotCache.set(sym, v); return v;
    };
    const trailOf = (sym) => { if (!trailCache.has(sym)) trailCache.set(sym, trailMaker(spotOf(sym).all, day, X.trail)); return trailCache.get(sym); };
    for (const a of alerts) {
      const rule = AE.RULE[a.rule];
      const score = AE.alertScore(a);
      const row = { id: a.id, day, hm: a.hm, rule: a.rule, family: rule ? rule.family : null, priority: a.priority, tag: a.tag || null, score, bucket: scoreBucket(score),
        held: a.held || null, infoOnly: !!a.infoOnly, sym: symOf(a), leg: null, own: null, rnd: null, und: null, why: null };
      if (a.priority !== 'P1' && a.priority !== 'P2') {
        row.why = `${a.priority}: not an entry alert (${a.priority === 'P3' ? 'risk / exit of an open paper position' : a.priority === 'P4' ? 'information' : 'system'})`;
        /* T72 rule 40 (§8 #19): an exit warning is measured by what HOLDING ON did — the warned contract's premium
           from the warning to square-off, signed by the position (long / short). warningRight = holding on lost. */
        if (a.rule === 'revAgainstOpen' && a.contract && (a.contract.type === 'CE' || a.contract.type === 'PE') && isNum(Number(a.contract.strike))) {
          const ser = store.get(a.contract.sym, a.contract.type, Number(a.contract.strike), a.contract.expiry || null);
          row.exit = ser && !ser.bars.length && ser.offWhy ? { measured: false, why: ser.offWhy } : ser ? exitWarnOn(ser, a, /SHORT/i.test(String((a.fields || {}).side || '')), { staleMin: o.staleMin, cfg: X.cfg })
            : { measured: false, why: `${a.contract.sym} ${a.contract.strike} ${a.contract.type} not in the stored minute premiums` };
        }
        rows.push(row); continue;
      }
      const leg = legOf(a); row.leg = { kind: leg.kind, basis: leg.basis };
      const sym = row.sym;
      if (!sym) { row.why = 'no symbol on the alert'; rows.push(row); continue; }
      const sp = spotOf(sym);
      const spotAt = (m) => { const b = barAtOrBefore(sp.todays, m, o.staleMin); return b ? b.c : null; };
      const sigM = minOf(a.at);
      const lot = DATA.lotOn(sym, day).lot;
      const expiry = leg.expiry || (DATA.expiryOn(sym, day) || {}).expiry || null;
      if (leg.kind === 'contract' || leg.kind === 'side') {
        let type = leg.type, strike = leg.strike;
        const strikesOwn = store.strikes(sym, type);
        const spot = spotAt(sigM);
        if (leg.kind === 'side') { strike = isNum(spot) ? nearestStrike(strikesOwn, spot) : null; row.leg.atm = strike; row.leg.spot = r2(spot); }
        let ser = isNum(strike) ? store.get(sym, type, strike, leg.expiry) : null;
        /* official: a contract NAMED on the alert but absent from the sampled ladder is priced when its official bars exist */
        if (!ser && official && leg.kind === 'contract' && isNum(strike)) {
          const off = offDay.get(sym, type, strike, leg.expiry);
          /* not added to the store: the strike ladder (ATM / mirror picks of later alerts) stays the sampled one */
          if (off && off.length) ser = { sym, type, strike, expiry: leg.expiry || null, src: 'Dhan official 1-min OHLC (named contract, not in the sampled ladder)', bars: off.map((b) => ({ t: b.t, m: minOf(b.t), o: b.o, h: b.h, l: b.l, c: b.c })) };
        }
        const ctxBase = { day, sym, DATA, lot, capital: o.capital, tick: o.tick, slipTicks: o.slipTicks ?? X.slipTicks, cfg: X.cfg, staleMin: o.staleMin, spotAt, expiry, trail: trailOf(sym) };
        if (!ser) row.own = { measured: false, why: leg.kind === 'side' && !isNum(spot) ? 'no underlying price at the alert to find ATM' : `${sym} ${strike ?? 'ATM'} ${type} not in the stored minute premiums (${INDICES.has(sym) ? 'data/opt-candles' : 'blast-watch ladder'})` };
        else if (!ser.bars.length && ser.offWhy) row.own = { measured: false, why: ser.offWhy };
        else row.own = tradeOn(ser, a, { ...ctxBase, step: stepOf(strikesOwn) }, leg.kind === 'contract' && a.fields && isNum(a.fields.premium) ? a.fields.premium : null);
        /* the random side: same minute, same distance from spot, the other type (the coin may also pick the own leg) */
        const other = type === 'CE' ? 'PE' : 'CE';
        const strikesOther = store.strikes(sym, other);
        const mk = isNum(spot) && isNum(strike) ? nearestStrike(strikesOther, mirrorTarget(spot, strike)) : null;
        const serO = isNum(mk) ? store.get(sym, other, mk, leg.expiry) : null;
        row.rnd = serO && !serO.bars.length && serO.offWhy ? { measured: false, why: serO.offWhy, mirrorOf: `${strike} ${type} @ spot ${r2(spot)}` } : serO ? { ...tradeOn(serO, a, { ...ctxBase, step: stepOf(strikesOther) }), mirrorOf: `${strike} ${type} @ spot ${r2(spot)}` }
          : { measured: false, why: !isNum(spot) ? 'no underlying price at the alert (distance from spot unknown)' : `mirror ${other} near ${r2(mirrorTarget(spot, strike))} not stored` };
        if (!row.own.measured) row.why = row.own.why;
      } else {
        row.und = underlyingOn(sp.todays.length ? sp.todays : null, a, leg.dir, { staleMin: o.staleMin, cfg: X.cfg });
        if (!row.und.measured) row.why = row.und.why;
      }
      rows.push(row);
    }
  }
  const res = summarise(rows, dayInfo, o, X);
  res.bars = official ? 'official' : 'sampled';
  res.spotSource = spotSource;
  if (official) {
    res.method.premiumSources = { index: 'Dhan official 1-min OHLC (bt-data/official-opt-1min, tools/official-option-bars.js); contract universe = data/opt-candles keys', stock: 'Dhan official 1-min OHLC (same file); contract universe = blast-watch ladder keys', missing: 'a contract with no official bars is UNMEASURED with the reason — never priced on sampled bars' };
    res.method.underlyingSources = { index: 'bt-data/<index>-1min.json (Dhan official)', stock: 'Dhan official 1-min (bt-data/od-forward-1min, stock-1min, phase4 spot1m; equity ends 15:14)' };
    const c = { index: { contracts: 0, official: 0 }, stock: { contracts: 0, official: 0 } };
    for (const d of dayInfo) if (d.officialCoverage) for (const p of ['index', 'stock']) { c[p].contracts += d.officialCoverage[p].contracts; c[p].official += d.officialCoverage[p].official; }
    for (const p of ['index', 'stock']) c[p].pct = c[p].contracts ? r1((100 * c[p].official) / c[p].contracts) : null;
    res.officialCoverage = c;
  }
  return res;
}

function groupStats(list, o, seedSalt) {
  const entry = list.filter((r) => r.priority === 'P1' || r.priority === 'P2');
  const own = entry.filter((r) => r.own && r.own.measured).map((r) => r.own);
  const und = entry.filter((r) => r.und && r.und.measured);
  const unmeasured = entry.filter((r) => !(r.own && r.own.measured) && !(r.und && r.und.measured)).length;
  const withLots = own.filter((x) => isNum(x.netRs));
  const pairs = entry.filter((r) => r.own && r.own.measured && isNum(r.own.netRs) && r.rnd && r.rnd.measured && isNum(r.rnd.netRs)).map((r) => [r.own.netRs, r.rnd.netRs]);
  const n = own.length;
  const s = {
    alerts: list.length, entryAlerts: entry.length, measuredPremium: n, measuredUnderlying: und.length, unmeasured,
    zeroLot: own.filter((x) => x.zeroLot).length,
    pct40: pct(own.filter((x) => x.reached40).length, n), pctSL: pct(own.filter((x) => x.sl).length, n),
    pct2x: pct(own.filter((x) => x.reached2x).length, n), pct5x: pct(own.filter((x) => x.reached5x).length, n),
    medianMin2x: r1(median(own.filter((x) => x.reached2x).map((x) => x.min2x))), medianMaxMult: r2(median(own.map((x) => x.maxMult))),
    trades: withLots.length, netRs: withLots.length ? Math.round(withLots.reduce((t, x) => t + x.netRs, 0)) : null, pf: withLots.length ? pfOut(pf(withLots.map((x) => x.netRs))) : null,
    paired: pairs.length, random: null, underlying: null, verdict: null,
  };
  if (pairs.length) { const R = randomSide(pairs, { iter: o.iter, seed: o.seed + seedSalt }); s.random = { pairedPF: pfOut(R.ownPF), b0: pfOut(R.b0), p95: pfOut(R.p95), pct: R.pct, beats: R.beats, iter: R.iter }; }
  if (und.length) {
    const signed = und.filter((r) => isNum(r.und.signedPct));
    const u = { n: und.length, medianAbsMovePct: r2(median(und.map((r) => r.und.absMovePct))), medianUpPct: r2(median(und.map((r) => r.und.upPct))), medianDownPct: r2(median(und.map((r) => r.und.downPct))), signed: signed.length, pf: null, random: null };
    if (signed.length) { const R = randomSide(signed.map((r) => [r.und.signedPct, -r.und.signedPct]), { iter: o.iter, seed: o.seed + seedSalt + 7 }); u.pf = pfOut(R.ownPF); u.random = { b0: pfOut(R.b0), p95: pfOut(R.p95), pct: R.pct, beats: R.beats, iter: R.iter }; }
    s.underlying = u;
  }
  /* T72: exit warnings (rule revAgainstOpen, P3) — right = holding on to square-off lost money */
  const ex = list.filter((r) => r.exit && r.exit.measured);
  if (ex.length) {
    const right = ex.filter((r) => r.exit.warningRight).length;
    s.exitWarnings = { n: ex.length, right, pctRight: pct(right, ex.length), medianHoldPct: r2(median(ex.map((r) => r.exit.holdPct))),
      verdict: ex.length >= o.minN ? null : `Not enough data (n=${ex.length})`, basis: 'warned leg premium, warning → square-off, signed by long / short; right = holding on lost' };
  }
  /* the verdict: premium pairs first (after costs), else the signed underlying move (gross, labelled) */
  if (s.paired >= o.minN) s.verdict = { basis: 'premium PF after costs vs random side', n: s.paired, beatsRandom: s.random.beats, pf: s.random.pairedPF, b0: s.random.b0, p95: s.random.p95, pct: s.random.pct };
  else if (s.underlying && s.underlying.signed >= o.minN) s.verdict = { basis: 'underlying signed move PF (gross, no instrument) vs random sign', n: s.underlying.signed, beatsRandom: s.underlying.random.beats, pf: s.underlying.pf, b0: s.underlying.random.b0, p95: s.underlying.random.p95, pct: s.underlying.random.pct };
  else s.verdict = { basis: 'Not enough data', n: Math.max(s.paired, s.underlying ? s.underlying.signed : 0), beatsRandom: null, note: `n < ${o.minN}` };
  return s;
}

function summarise(rows, dayInfo, o, X) {
  const AE = require('./alerts-engine.js');
  const by = (keyFn) => { const m = new Map(); for (const r of rows) { const k = keyFn(r); if (k === null || k === undefined) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; };
  let salt = 0;
  const table = (m) => [...m.entries()].map(([k, list]) => ({ key: k, ...groupStats(list, o, ++salt * 101) })).sort((a, b) => b.alerts - a.alerts);
  const byRule = table(by((r) => r.rule)).map((g) => { const R = AE.RULE[g.key]; return { ...g, priority: R ? R.p : null, family: R ? R.family : null }; });
  const all = groupStats(rows, o, 0);
  const reasons = {};
  for (const r of rows) if ((r.priority === 'P1' || r.priority === 'P2') && r.why) { const k = r.why.replace(/^\S+ [\d.]+ (CE|PE) not in/, '<contract> not in').replace(/mirror (CE|PE) near [\d.]+/, 'mirror near <strike>'); reasons[k] = (reasons[k] || 0) + 1; }
  const judged = byRule.filter((g) => g.verdict && g.verdict.beatsRandom !== null);
  const infoOnly = byRule.filter((g) => g.priority !== 'P3' && g.priority !== 'P4' && g.priority !== 'P5' && g.verdict && g.verdict.beatsRandom === false)
    .map((g) => ({ rule: g.key, priority: g.priority, n: g.verdict.n, pf: g.verdict.pf, b0: g.verdict.b0, p95: g.verdict.p95, pct: g.verdict.pct, basis: g.verdict.basis }));
  return {
    ok: true, builtAt: new Date().toISOString(), days: dayInfo,
    method: {
      capitalPerAlertRs: o.capital, costs: 'charges.js round trip (bt-phase4-sim chargesFor) + half the measured spread each side + ' + (o.slipTicks ?? X.slipTicks) + ' ticks each side',
      exits: X.cfg, trail: X.trail, entry: 'reference = the premium the alert carried (fields.premium) for the alerted contract, else the last stored price at the alert minute (≤ ' + o.staleMin + ' min stale; index 1-min candle of the alert minute = ≤ 40 s look-ahead on the reference only, both sides alike); fill = reference + half spread + ticks (rounded up); path = candles AFTER the alert minute',
      random: `same minute, same underlying, same distance from spot, side by a seeded coin (seed ${o.seed}), ${o.iter} draws; B0 = median PF of the draws; beats random = PF > p95`,
      minN: o.minN, notEnough: `n < ${o.minN} → "Not enough data"`,
      premiumSources: { index: 'data/opt-candles/<day>.json (1-min OHLC)', stock: 'data/blast-watch/min/<day>.jsonl.gz (1-min LTP; o=h=l=c)' },
      underlying: 'alerts with no side and no strike: % move signal close → last candle before square-off; heavyWriting signed by the writing reading; PF gross (no instrument)',
      caveats: ['alerts on the same contract at several milestone levels are counted once each (overlapping)', 'one trading day (2026-10-09) holds every entry alert so far: all results are ONE session', '2X / 5X / +40% are on 1-min highs (stock: LTP) to square-off, independent of the exits'],
    },
    headline: { alerts: all.alerts, entryAlerts: all.entryAlerts, measuredPremium: all.measuredPremium, measuredUnderlying: all.measuredUnderlying, unmeasured: all.unmeasured,
      zeroLot: all.zeroLot, pct40: all.pct40, pctSL: all.pctSL, pct2x: all.pct2x, pct5x: all.pct5x, medianMin2x: all.medianMin2x, trades: all.trades, netRs: all.netRs, pf: all.pf,
      random: all.random, rulesJudged: judged.length, rulesBeatRandom: judged.filter((g) => g.verdict.beatsRandom).length },
    all, byRule, byFamily: table(by((r) => r.family)), byPriority: table(by((r) => r.priority)), byScoreBucket: table(by((r) => (r.priority === 'P1' || r.priority === 'P2' ? r.bucket : null))),
    unmeasuredReasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([why, n]) => ({ why, n })),
    infoOnlyCandidates: infoOnly,
    rows,
  };
}

function write(res, file = OUT_FILE) { fs.mkdirSync(path.dirname(file), { recursive: true }); sw.writeJsonSync(file, res, { pretty: 1 }); return file; }

/** what the API serves: the saved scorecard (rows only with ?rows=1) */
function readSaved(file = OUT_FILE, { rows = false } = {}) {
  const j = sw.readJsonSync(file, { fallback: null });
  if (!j) return { ok: false, error: 'NOT_BUILT', note: 'run: node alert-scorecard.js (writes data/alerts-engine/scorecard.json)' };
  if (!rows) { const { rows: _r, ...rest } = j; return { ...rest, rowsOmitted: Array.isArray(_r) ? _r.length : 0 }; }
  return j;
}

module.exports = { build, write, readSaved, summarise, groupStats, randomSide, pf, legOf, symOf, scoreBucket, stepOf, nearestStrike, mirrorTarget, barAtOrBefore, tradeOn, underlyingOn, exitWarnOn, trailMaker, alertDays, loadIndexOptions, loadStockMinutes, newStore, applyOfficial, DEFAULTS, OUT_FILE, OUT_FILE_OFFICIAL };

if (require.main === module) {
  const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
  const bars = arg('bars', 'sampled') === 'official' ? 'official' : 'sampled';
  const res = build({ from: arg('from', DEFAULTS.from), to: arg('to', null), iter: Number(arg('iter', DEFAULTS.iter)), seed: Number(arg('seed', DEFAULTS.seed)), bars });
  if (!process.argv.includes('--dry')) console.log('written', write(res, bars === 'official' ? OUT_FILE_OFFICIAL : OUT_FILE));
  const h = res.headline;
  console.log(JSON.stringify({ headline: h, infoOnlyCandidates: res.infoOnlyCandidates, unmeasuredReasons: res.unmeasuredReasons.slice(0, 8) }, null, 1));
  for (const g of res.byRule) console.log([g.key, g.priority, g.alerts, g.entryAlerts, 'prem', g.measuredPremium, 'und', g.measuredUnderlying, 'um', g.unmeasured, '0lot', g.zeroLot, '40%', g.pct40, 'SL', g.pctSL, '2x', g.pct2x, '5x', g.pct5x, 'PF', g.pf, 'paired', g.paired, g.random ? `B0 ${g.random.b0} p95 ${g.random.p95} pct ${g.random.pct}` : '', g.underlying ? `UND pf ${g.underlying.pf} ${g.underlying.random ? 'pct ' + g.underlying.random.pct : ''}` : '', '=>', g.verdict.basis, g.verdict.beatsRandom].join(' '));
}
