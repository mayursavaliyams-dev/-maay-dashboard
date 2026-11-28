#!/usr/bin/env node
/**
 * tools/opening-drive-forward.js — FORWARD TEST of route B3 (docs/195 pre-registration, docs/196 result,
 * docs/201 this tool) on REAL option prices. Paper / research only: no order code, no broker writes.
 *
 *   node tools/opening-drive-forward.js              process every recorded day not yet complete, print summary
 *   node tools/opening-drive-forward.js --fetch      first fetch missing 1-minute STOCK bars from Dhan (refuses
 *                                                    08:55-15:35 IST; 1500 ms gap; never mints a token)
 *   node tools/opening-drive-forward.js --fallback   symbols with no 1-minute bars are evaluated on the blast-watch
 *                                                    snapshots instead (flagged barsSrc 'blast-snapshots'); the day
 *                                                    is then marked complete
 *   node tools/opening-drive-forward.js --summary    print the running summary only
 *
 * RULE (B3, unchanged from bt-opening-drive.js): per stock per session, m = close(09:44 bar)/open(09:15 bar) - 1;
 *   |m| >= 1.5% AND volume 09:15..09:44 >= 2 x median of that window over the prior 20 sessions (>= 15 present,
 *   corporate-action reset). Buy the ATM option of the direction (CE up / PE down), near expiry (first >= D),
 *   strike nearest the 09:45 price; sell at the 15:14 close. B3s = exit when the stock touches the opposite end of
 *   the 09:15-09:44 range. Expiry day and the session before it are EXCLUDED (route D: spreads 8-22% there).
 *
 * REAL PRICES  data/blast-watch/min/<day>.jsonl.gz (blast-watch.js record()): gzip members, each line either a
 *   header {keys, o, at} (keys = 'S:<SYM>' stock spot or '<SYM>|CE|<strike>|<expiry>'; o = the day's open, null
 *   for contracts) or a row {m, t, p, v, oi} aligned to the LATEST header: m = IST minute of day of the snapshot,
 *   t = epoch ms (the second inside the minute varies 0-59), p = last traded price, v = DAY volume (cumulative),
 *   oi = open interest. A row is a SNAPSHOT of the last trade, not a bar.
 *   PRINT: a row counts as a print when the contract's day volume rose since the previous row (<= 2 minutes
 *   earlier) — so the price is a trade that happened inside that window, not a stale LTP. If v is missing on
 *   either row, a changed price counts instead (flagged how='price').
 *   ENTRY = the first print in the 09:45 minute (snapshot m = 585), else the first print within 3 minutes
 *   (m <= 588), else the trade is DROPPED and counted (noEntryPrint).
 *   EXIT = the LTP of the snapshot in the 15:14 minute (m = 914; else the last one 15:10-15:14), with its
 *   staleness (minutes since the volume last rose) recorded. STOP EXIT = the first print within 3 minutes of the
 *   stop minute, else the LTP at that point (flagged stale).
 * STOCK BARS  bt-data/stock-1min/<SYM>.json.gz when its from..to covers the day (that is also the backtest's
 *   source, so the 2x baseline is like-for-like), else this tool's own Dhan cache bt-data/od-forward-1min/<SYM>.json.gz
 *   (filled by --fetch). blast-watch also records the stock's day volume; it is reported per signal
 *   (volRatioBlast) but NOT gated on, because measured on 2026-10-05/06 for 100 names it is 1.02-1.04x the
 *   09:15-09:44 bar sum (q10-q90 0.985-1.114: pre-open volume + the part of 09:44-09:45 before the snapshot).
 * MODEL  the price the backtest would have assigned to the SAME trade: Black-Scholes (R 6.5%, calendar T to 15:30
 *   of expiry) with the PREVIOUS session's evening ATM IV held constant, on the stock price of the same snapshot as
 *   each real option print. IV source: data/stock-options/<prev session>.jsonl (last ok record, ind.atmIv), else
 *   the previous bhav-stocks file (bt-opening-drive.js optionContext, ivSrc 'bhav'). Both are kept when present.
 *   bias = model gross - real gross (positive = the backtest was optimistic).
 *
 * OUTPUT  bt-data/opening-drive-forward.jsonl — one line per trade, id = day_sym_side, never duplicated.
 *         bt-data/opening-drive-forward-days.json — per session: complete?, sources, signals, drops, exclusions.
 * GATE    need >= 30 sessions AND >= 100 trades before any verdict; then the docs/195 pass rule (mean net of 4% > 0,
 *         block-5 and block-20 bootstrap CIs above 0, positive in a majority of months, DSR >= 0.95).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const V = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-validate.js');

const DEF = {
  bwMinDir: path.join(ROOT, 'data', 'blast-watch', 'min'),
  stock1minDir: path.join(ROOT, 'bt-data', 'stock-1min'),
  cacheDir: path.join(ROOT, 'bt-data', 'od-forward-1min'),
  soDir: path.join(ROOT, 'data', 'stock-options'),
  bhavDir: path.join(ROOT, 'bt-data', 'bhav-stocks'),
  ledger: process.env.ODF_LEDGER || path.join(ROOT, 'bt-data', 'opening-drive-forward.jsonl'),
  daysFile: process.env.ODF_DAYS || path.join(ROOT, 'bt-data', 'opening-drive-forward-days.json'),
};

const TH = 0.015, VOL_MULT = 2, VOL_LOOKBACK = 20, VOL_MIN_HIST = 15, MIN_WIN_BARS = 25;
const CA_LO = 0.8, CA_HI = 1.25, LIQ = 25, R = 0.065;
const COSTS = [0.01, 0.02, 0.04], BASE = 0.04, PRINT_WAIT = 3, PREV_GAP = 2;
const GATE_SESSIONS = 30, GATE_TRADES = 100, BOOT = 2000, SEED = 201, BLOCKS = [5, 20];
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hmOf = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const M915 = 555, M940 = 580, M944 = 584, M945 = 585, M949 = 589, M1510 = 910, M1514 = 914;
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const num = (v) => { if (v === undefined || v === null) return null; const s = String(v).trim(); if (s === '') return null; const x = Number(s); return Number.isFinite(x) ? x : null; };
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
function median(a) { if (!a.length) return NaN; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
const r4 = (x) => (fin(x) ? +x.toFixed(4) : null);
const r2 = (x) => (fin(x) ? +x.toFixed(2) : null);
const pct = (x, d = 2) => (fin(x) ? (x * 100).toFixed(d) + '%' : 'n/a');

/* ── Black-Scholes, copied from bt-opening-drive.js (unchanged) ── */
const N = (x) => V.normCdf(x);
function bs(type, S, K, s, T) {
  const sq = Math.sqrt(T), d1 = (Math.log(S / K) + (R + s * s / 2) * T) / (s * sq), d2 = d1 - s * sq;
  return type === 'CE' ? S * N(d1) - K * Math.exp(-R * T) * N(d2) : K * Math.exp(-R * T) * N(-d2) - S * N(-d1);
}
function impliedVol(type, S, K, price, T) {
  if (!(price > 0) || !(T > 0)) return null;
  const intrinsic = type === 'CE' ? Math.max(0, S - K * Math.exp(-R * T)) : Math.max(0, K * Math.exp(-R * T) - S);
  if (price <= intrinsic + 1e-6 || bs(type, S, K, 5, T) < price) return null;
  let lo = 0.005, hi = 5;
  for (let i = 0; i < 70; i++) { const m = (lo + hi) / 2; if (bs(type, S, K, m, T) > price) hi = m; else lo = m; }
  return (lo + hi) / 2;
}
const T_OF = (exp, day) => (Date.parse(exp + 'T15:30:00+05:30') - Date.parse(day + 'T15:30:00+05:30')) / (365 * 86400e3);
const T_AT = (exp, day, hhmm) => (Date.parse(exp + 'T15:30:00+05:30') - Date.parse(`${day}T${hhmm}:00+05:30`)) / (365 * 86400e3);

/* ═════════════ the recording ═════════════ */
function parseKey(k) {
  if (k.startsWith('S:')) return { sym: k.slice(2), stock: true };
  const [sym, type, strike, exp] = k.split('|');
  return { sym, type, strike: Number(strike), exp, stock: false };
}
/** gzip (possibly many members) -> { rows, open, keys, series(key) } */
function parseRecording(buf) {
  const text = zlib.gunzipSync(buf).toString();
  let idx = null, bad = 0, headers = 0;
  const open = new Map(), all = new Set(), rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let x; try { x = JSON.parse(line); } catch (_) { bad++; continue; }
    if (Array.isArray(x.keys)) {
      headers++; idx = new Map(x.keys.map((k, i) => [k, i]));
      x.keys.forEach((k, i) => { all.add(k); const o = x.o && x.o[i]; if (fin(o) && o > 0 && !open.has(k)) open.set(k, o); });
      continue;
    }
    if (!idx || !Array.isArray(x.p) || !fin(x.m)) continue;
    rows.push({ m: x.m, t: x.t, p: x.p, v: Array.isArray(x.v) ? x.v : null, idx });
  }
  rows.sort((a, b) => a.t - b.t);
  const cache = new Map();
  function series(key) {
    if (cache.has(key)) return cache.get(key);
    const s = [];
    for (const r of rows) { const i = r.idx.get(key); if (i === undefined) continue; const p = r.p[i]; if (!fin(p) || p <= 0) continue; s.push({ m: r.m, t: r.t, p, v: r.v && fin(r.v[i]) ? r.v[i] : null }); }
    cache.set(key, s); return s;
  }
  const contracts = new Map();     // sym -> [{type, strike, exp, key}]
  for (const k of all) { const q = parseKey(k); if (q.stock) continue; let a = contracts.get(q.sym); if (!a) { a = []; contracts.set(q.sym, a); } a.push({ ...q, key: k }); }
  const stocks = [...all].filter((k) => k.startsWith('S:')).map((k) => k.slice(2)).sort();
  return { rows, open, keys: all, contracts, stocks, series, bad, headers };
}
/** was row j of a series a trade (volume rose since the previous row <= 2 minutes earlier)? */
function isPrint(ser, j) {
  const r = ser[j], prev = j > 0 ? ser[j - 1] : null;
  if (!prev || r.m - prev.m > PREV_GAP) return null;
  if (fin(r.v) && fin(prev.v)) return r.v > prev.v ? 'volume' : null;
  return r.p !== prev.p ? 'price' : null;
}
/** first print in minute fromM .. fromM + wait */
function printFrom(ser, fromM, wait = PRINT_WAIT) {
  for (let j = 0; j < ser.length; j++) {
    const r = ser[j]; if (r.m < fromM) continue; if (r.m > fromM + wait) break;
    const how = isPrint(ser, j); if (how) return { p: r.p, m: r.m, t: r.t, waited: r.m - fromM, how };
  }
  return null;
}
/** last snapshot with lo <= m <= hi, plus minutes since the volume last rose */
function ltpAt(ser, hi, lo) {
  let j = -1; for (let k = 0; k < ser.length; k++) { if (ser[k].m > hi) break; if (ser[k].m >= lo) j = k; }
  if (j < 0) return null;
  let s = j; while (s >= 0 && !isPrint(ser, s)) s--;
  return { p: ser[j].p, m: ser[j].m, t: ser[j].t, staleMin: s >= 0 ? ser[j].m - ser[s].m : null };
}
const spotAt = (ser, m) => { const r = ser.find((x) => x.m === m) || ltpAt(ser, m, m - 3); return r ? r.p : null; };

/* ═════════════ stock 1-minute bars ═════════════ */
function readBarsFile(file, minDay) {
  let d; try { d = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString()); } catch (_) { return null; }
  if (!d || !Array.isArray(d.bars)) return null;
  const byDay = new Map();
  for (const b of d.bars) {
    if (!b || !b.day || !b.time || !(b.open > 0) || !(b.close > 0) || (minDay && b.day < minDay)) continue;
    let a = byDay.get(b.day); if (!a) { a = []; byDay.set(b.day, a); }
    a.push({ m: mins(b.time), o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume || 0, ts: b.ts });
  }
  for (const a of byDay.values()) a.sort((x, y) => x.m - y.m);
  const ranges = Array.isArray(d.fetched) ? d.fetched : d.from && d.to ? [[d.from, d.to]] : [];
  return { sym: d.sym, ranges, byDay, raw: d };
}
function makeBarStore(opts, minDay) {
  const S1 = new Map(), C = new Map();
  const get = (map, dir, sym) => { if (!map.has(sym)) { const f = path.join(dir, `${sym}.json.gz`); map.set(sym, fs.existsSync(f) ? readBarsFile(f, minDay) : null); } return map.get(sym); };
  const inRanges = (rs, d) => rs.some(([a, b]) => d >= a && d <= b);
  return {
    /** { bars|null, src } or null when no source covers the day */
    day(sym, d) {
      const a = get(S1, opts.stock1minDir, sym);
      if (a && inRanges(a.ranges, d)) return { bars: a.byDay.get(d) || null, src: 'stock-1min' };
      const c = get(C, opts.cacheDir, sym);
      if (c && inRanges(c.ranges, d)) return { bars: c.byDay.get(d) || null, src: 'dhan-cache' };
      return null;
    },
    inBtUniverse(sym) { return !!get(S1, opts.stock1minDir, sym); },
    forget(sym) { C.delete(sym); },
  };
}

/* opening window and the day's path — bt-opening-drive.js summarise(), same fallbacks */
function summarise(bars) {
  if (!bars || !bars.length) return { st: 'noBars' };
  const b915 = bars.find((b) => b.m === M915);
  if (!b915) return { st: 'no0915' };
  const win = bars.filter((b) => b.m >= M915 && b.m <= M944);
  if (win.length < MIN_WIN_BARS) return { st: 'thinWindow' };
  const last944 = win[win.length - 1];
  if (last944.m < M940) return { st: 'no0944' };
  let vol = 0, hi = -Infinity, lo = Infinity;
  for (const b of win) { vol += b.v; if (b.h > hi) hi = b.h; if (b.l < lo) lo = b.l; }
  const o = b915.o, m = last944.c / o - 1;
  return { st: 'ok', o, c944: last944.c, m, vol, hi, lo, after: bars.filter((b) => b.m >= M945 && b.m <= M1514), lastClose: bars[bars.length - 1].c };
}
/* B1 stop walk from bt-opening-drive.js: a bar opening through the stop exits at that minute, a touch at the next */
function stopWalk(path_, dir, lo, hi, fromM) {
  const stop = dir > 0 ? lo : hi;
  for (const b of path_) {
    if (b.m < fromM) continue;
    if (dir > 0) { if (b.o <= stop) return { hit: true, m: b.m, gap: true, level: stop }; if (b.l <= stop) return { hit: true, m: b.m + 1, gap: false, level: stop }; }
    else { if (b.o >= stop) return { hit: true, m: b.m, gap: true, level: stop }; if (b.h >= stop) return { hit: true, m: b.m + 1, gap: false, level: stop }; }
  }
  return { hit: false, level: stop };
}
/* prior-20-session window-volume median, with the corporate-action reset */
function baseline(store, sym, day, cal) {
  const prior = []; let d = day;
  for (let i = 0; i < VOL_LOOKBACK; i++) { d = cal.prevTradingDay(d); prior.unshift(d); }
  const vols = [], uncovered = []; let prevClose = null;
  for (const pd of prior) {
    const x = store.day(sym, pd);
    if (!x) { uncovered.push(pd); continue; }
    const bars = x.bars; if (!bars || !bars.length) continue;
    if (prevClose && bars[0].m === M915) { const ratio = bars[0].o / prevClose; if (ratio < CA_LO || ratio > CA_HI) vols.length = 0; }
    prevClose = bars[bars.length - 1].c;
    const s = summarise(bars); if (s.st === 'ok') vols.push(s.vol);
  }
  const x = store.day(sym, day);
  if (x && x.bars && x.bars.length && prevClose && x.bars[0].m === M915) { const ratio = x.bars[0].o / prevClose; if (ratio < CA_LO || ratio > CA_HI) vols.length = 0; }
  return { med: vols.length >= VOL_MIN_HIST ? median(vols) : null, n: vols.length, uncovered, from: prior[0] };
}
/* bars synthesised from blast-watch snapshots (fallback only; one price per minute, so the range is understated) */
function snapshotBars(rec, sym) {
  const ser = rec.series('S:' + sym), open = rec.open.get('S:' + sym);
  if (!ser.length || !(open > 0)) return null;
  const bars = [{ m: M915, o: open, h: open, l: open, c: open, v: 0 }];
  let prevV = null;
  for (const r of ser) { const m = r.m - 1; if (m < M915) continue; const v = fin(r.v) ? (prevV === null ? r.v : Math.max(0, r.v - prevV)) : 0; if (fin(r.v)) prevV = r.v; const b = bars.find((x) => x.m === m); if (b) { b.c = r.p; b.h = Math.max(b.h, r.p); b.l = Math.min(b.l, r.p); b.v += v; } else bars.push({ m, o: r.p, h: r.p, l: r.p, c: r.p, v }); }
  return bars.sort((a, b) => a.m - b.m);
}

/* ═════════════ previous evening: IV, expiry, strike grid ═════════════ */
function lastStockOptions(soDir, day) {
  const f = path.join(soDir, `${day}.jsonl`); const out = new Map();
  if (!fs.existsSync(f)) return out;
  for (const l of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!l) continue; let x; try { x = JSON.parse(l); } catch (_) { continue; }
    if (!x || !x.ok || !x.symbol || !x.ind) continue;
    const p = out.get(x.symbol); if (!p || x.at > p.at) out.set(x.symbol, x);
  }
  return out;
}
function loadBhav(bhavDir, day) {
  const f = path.join(bhavDir, `stk-${day.replace(/-/g, '')}.csv.gz`); if (!fs.existsSync(f)) return null;
  const lines = zlib.gunzipSync(fs.readFileSync(f)).toString().split('\n');
  const h = lines[0].trim().split(','), ix = Object.fromEntries(h.map((k, i) => [k, i])), by = new Map();
  for (let i = 1; i < lines.length; i++) {
    const L = lines[i].trim(); if (!L) continue; const c = L.split(','); const t = c[ix.type]; if (t !== 'CE' && t !== 'PE') continue;
    let a = by.get(c[ix.sym]); if (!a) { a = []; by.set(c[ix.sym], a); }
    a.push({ exp: c[ix.expiry], k: num(c[ix.strike]), type: t, close: num(c[ix.close]), vol: num(c[ix.vol]), under: num(c[ix.under]), src: c[ix.underSrc] });
  }
  return by;
}
/* bt-opening-drive.js optionContext: the backtest's own IV (bhav close of the ATM legs that traded >= 25) */
function bhavContext(rows, prevDay, D) {
  if (!rows || !rows.length) return null;
  let near = null; for (const r of rows) if (r.exp >= D && (near === null || r.exp < near)) near = r.exp;
  if (!near) return null;
  const nr = rows.filter((r) => r.exp === near && r.k !== null), S0 = rows.find((r) => r.under > 0);
  if (!S0 || S0.src === 'future') return null;
  const strikes = [...new Set(nr.map((r) => r.k))].sort((a, b) => a - b); if (!strikes.length) return null;
  let atm = strikes[0]; for (const k of strikes) if (Math.abs(k - S0.under) < Math.abs(atm - S0.under)) atm = k;
  const ivs = [];
  for (const type of ['CE', 'PE']) { const L = nr.find((r) => r.k === atm && r.type === type); if (!L || !(L.vol >= LIQ) || !(L.close > 0)) continue; const s = impliedVol(type, S0.under, atm, L.close, T_OF(near, prevDay)); if (s !== null) ivs.push(s); }
  return { exp: near, strikes, sigma: ivs.length ? mean(ivs) : null };
}
const nearestStrike = (grid, S) => { let K = grid[0]; for (const k of grid) if (Math.abs(k - S) < Math.abs(K - S)) K = k; return K; };

/* ═════════════ one session ═════════════ */
/**
 * ctx: { rec, store, cal, so (Map sym->record, prev session), bhav (Map|null), fallback }
 * returns { trades, signals, excluded, drops, pending, counts }
 */
function processDay(day, ctx) {
  const { rec, store, cal } = ctx;
  const prevDay = cal.prevTradingDay(day), nextDay = cal.nextTradingDay(day);
  const out = { day, prevDay, trades: [], signals: [], excluded: [], drops: {}, pending: [], counts: { stocks: rec.stocks.length, evaluated: 0, barsSrc: {}, noBaseline: 0, notOk: {} } };
  const drop = (why, s) => { (out.drops[why] = out.drops[why] || []).push(s); };
  for (const sym of rec.stocks) {
    let src = store.day(sym, day), bars, barsSrc;
    const base = baseline(store, sym, day, cal);
    if (!src || base.uncovered.length) {
      if (!ctx.fallback) { out.pending.push(sym); continue; }
    }
    if (src && src.bars && src.bars.length) { bars = src.bars; barsSrc = src.src; }
    else if (ctx.fallback) { bars = snapshotBars(rec, sym); barsSrc = 'blast-snapshots'; }
    else { out.counts.notOk.noBars = (out.counts.notOk.noBars || 0) + 1; continue; }   // a source covers the day and has no bar (suspended / not traded)
    out.counts.barsSrc[barsSrc] = (out.counts.barsSrc[barsSrc] || 0) + 1;
    const s = summarise(bars);
    if (s.st !== 'ok') { out.counts.notOk[s.st] = (out.counts.notOk[s.st] || 0) + 1; continue; }
    if (base.med === null) { out.counts.noBaseline++; continue; }
    out.counts.evaluated++;
    const volRatio = s.vol / base.med;
    if (!(Math.abs(s.m) >= TH && volRatio >= VOL_MULT)) continue;
    const dir = s.m > 0 ? 1 : -1, type = dir > 0 ? 'CE' : 'PE', id = `${day}_${sym}_${type}`;
    const sSer = rec.series('S:' + sym);
    const blastV = (sSer.find((r) => r.m === M944) || {}).v;
    const sig = { id, day, sym, side: type, dir, move: r4(s.m), volRatio: r2(volRatio), volRatioBlast: fin(blastV) ? r2(blastV / base.med) : null, baselineN: base.n, barsSrc,
      inBtUniverse: store.inBtUniverse(sym), o915: s.o, c944: s.c944, rangeLo: s.lo, rangeHi: s.hi };
    out.signals.push(sig);
    /* near expiry among the recorded contracts; the previous evening must not know a nearer one */
    const cons = rec.contracts.get(sym) || [];
    const exps = [...new Set(cons.map((c) => c.exp))].filter((e) => e >= day).sort();
    const so = ctx.so && ctx.so.get(sym), soExp = so && so.ind.expiry && so.ind.expiry.v;
    const bctx = ctx.bhav ? bhavContext(ctx.bhav.get(sym), prevDay, day) : null;
    const exp = exps[0];
    if (!exp) { drop('noRecordedContracts', sym); continue; }
    const nearer = [soExp, bctx && bctx.exp].filter((e) => e && e >= day && e < exp);
    if (nearer.length) { drop('nearExpiryNotRecorded', sym); continue; }
    const expAdj = day === exp ? 'expiryDay' : nextDay === exp ? 'dayBefore' : null;
    if (expAdj) { out.excluded.push({ ...sig, exp, expAdj }); continue; }
    /* strike nearest the 09:45 price on the exchange grid */
    const s945 = spotAt(sSer, M945);
    const spot945 = fin(s945) ? s945 : (s.after.find((b) => b.m >= M945 && b.m <= M949) || {}).o;
    if (!fin(spot945)) { drop('no0945Spot', sym); continue; }
    let grid = null, gridSrc = null;
    if (so && soExp === exp && Array.isArray(so.strikes) && so.strikes.length) { grid = so.strikes.map((r) => Number(r[0])).filter(fin).sort((a, b) => a - b); gridSrc = 'stock-options'; }
    else if (bctx && bctx.exp === exp) { grid = bctx.strikes; gridSrc = 'bhav'; }
    else { grid = [...new Set(cons.filter((c) => c.exp === exp).map((c) => c.strike))].sort((a, b) => a - b); gridSrc = 'recorded'; }
    const K = nearestStrike(grid, spot945);
    const con = cons.find((c) => c.exp === exp && c.type === type && c.strike === K);
    if (!con) { drop('strikeNotRecorded', `${sym} ${K}${type}`); continue; }
    const oSer = rec.series(con.key);
    const en = printFrom(oSer, M945);
    if (!en) { drop('noEntryPrint', `${sym} ${K}${type}`); continue; }
    const ex = ltpAt(oSer, M1514, M1510);
    if (!ex) { drop('noExitPrice', `${sym} ${K}${type}`); continue; }
    const spotIn = spotAt(sSer, en.m), spotOut = spotAt(sSer, ex.m);
    const gross = ex.p / en.p - 1;
    /* stop variant */
    const st = stopWalk(s.after, dir, s.lo, s.hi, en.m);
    let stop = { hit: false, level: st.level, p: ex.p, m: ex.m, spot: spotOut, stale: null };
    if (st.hit && st.m <= M1514) {
      const sp = printFrom(oSer, st.m);
      const sx = sp || ltpAt(oSer, Math.min(st.m + PRINT_WAIT, M1514), st.m - 1) || ex;
      stop = { hit: true, gap: st.gap, at: hmOf(st.m), level: st.level, p: sx.p, m: sx.m, spot: spotAt(sSer, sx.m), stale: !sp };
    }
    const grossStop = stop.p / en.p - 1;
    /* the model the backtest would have used */
    const model = (sigma, ivSrc) => {
      if (!fin(sigma) || !(sigma > 0) || !fin(spotIn) || !fin(spotOut)) return null;
      const T1 = T_AT(exp, day, hmOf(en.m)), T2 = Math.max(T_AT(exp, day, hmOf(ex.m)), 1e-7), T3 = Math.max(T_AT(exp, day, hmOf(stop.m)), 1e-7);
      const v1 = bs(type, spotIn, K, sigma, T1), v2 = bs(type, spotOut, K, sigma, T2), v3 = fin(stop.spot) ? bs(type, stop.spot, K, sigma, T3) : null;
      if (!(v1 > 0.05)) return { ivSrc, iv: r4(sigma), st: 'premiumTooSmall' };
      const g = v2 / v1 - 1, gs = fin(v3) ? v3 / v1 - 1 : null;
      return { ivSrc, iv: r4(sigma), entry: r2(v1), exit: r2(v2), gross: r4(g), bias: r4(g - gross), entryBias: r4(v1 / en.p - 1), exitStop: r2(v3), grossStop: r4(gs), biasStop: fin(gs) ? r4(gs - grossStop) : null };
    };
    const soIv = so && so.ind.atmIv && fin(so.ind.atmIv.v) && so.ind.atmIv.v > 0 ? so.ind.atmIv.v / 100 : null;
    const mSO = model(soIv, 'stock-options'), mBhav = model(bctx && bctx.sigma, 'bhav');
    const net = Object.fromEntries(COSTS.map((c) => [String(c), r4(gross - c)]));
    const netStop = Object.fromEntries(COSTS.map((c) => [String(c), r4(grossStop - c)]));
    out.trades.push({ ...sig, exp, K, gridSrc, key: con.key, spot945, spotIn, spotOut, stockGross: fin(spotIn) && fin(spotOut) ? r4(dir * (spotOut / spotIn - 1)) : null,
      entry: { p: en.p, at: hmOf(en.m), waited: en.waited, how: en.how }, exit: { p: ex.p, at: hmOf(ex.m), staleMin: ex.staleMin },
      gross: r4(gross), net, stop: { hit: stop.hit, gap: stop.gap || false, at: stop.at || null, level: stop.level, p: stop.p, exitAt: hmOf(stop.m), stale: stop.stale, gross: r4(grossStop), net: netStop },
      model: mSO && mSO.gross !== undefined ? mSO : mBhav, modelSO: mSO, modelBhav: mBhav, tool: 'tools/opening-drive-forward.js', v: 1 });
  }
  return out;
}

/* ═════════════ ledger ═════════════ */
function readLedger(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
}
function appendTrades(file, trades) {
  const have = new Set(readLedger(file).map((t) => t.id));
  const fresh = []; for (const t of trades) if (!have.has(t.id)) { have.add(t.id); fresh.push(t); }
  if (fresh.length) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, fresh.map((t) => JSON.stringify({ ...t, writtenAt: new Date().toISOString() })).join('\n') + '\n'); }
  return fresh.length;
}
function readDays(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return {}; } }
function writeDays(file, obj) { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj, null, 1)); fs.renameSync(tmp, file); }

/* ═════════════ statistics (docs/195 pass rule) ═════════════ */
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function quantile(sorted, p) { const n = sorted.length; if (!n) return NaN; const h = (n - 1) * p, f = Math.floor(h); return f + 1 < n ? sorted[f] + (h - f) * (sorted[f + 1] - sorted[f]) : sorted[f]; }
function passRule(trades, sessions, key) {
  const nD = sessions.length, pos = new Map(sessions.map((d, i) => [d, i])), sumD = new Float64Array(nD), nDay = new Float64Array(nD);
  for (const t of trades) { const k = pos.get(t.day); if (k === undefined) continue; sumD[k] += key(t); nDay[k]++; }
  const rng = mulberry32(SEED), ci = {};
  for (const Lb of BLOCKS) {
    const res = [];
    for (let b = 0; b < BOOT; b++) { let s = 0, n = 0, c = 0; while (c < nD) { const s0 = Math.floor(rng() * nD); for (let k = 0; k < Lb && c < nD; k++, c++) { const j = (s0 + k) % nD; s += sumD[j]; n += nDay[j]; } } if (n) res.push(s / n); }
    const srt = res.sort((x, y) => x - y); ci[Lb] = [quantile(srt, 0.025), quantile(srt, 0.975)];
  }
  const series = []; for (let k = 0; k < nD; k++) if (nDay[k]) series.push(sumD[k] / nDay[k]);
  const dsr = series.length >= 4 ? V.deflatedSharpe(series, 2) : null;
  const by = {}; for (const t of trades) { const mo = t.day.slice(0, 7); (by[mo] = by[mo] || []).push(key(t)); }
  const ms = Object.values(by).map(mean), m = mean(trades.map(key)), why = [];
  if (!(m > 0)) why.push('mean <= 0');
  for (const Lb of BLOCKS) if (!(ci[Lb][0] > 0)) why.push(`b${Lb} CI lower <= 0`);
  if (!(ms.filter((x) => x > 0).length > ms.length / 2)) why.push('positive months not a majority');
  if (!(dsr && dsr.dsr >= 0.95)) why.push(`DSR ${dsr ? r4(dsr.dsr) : 'n/a'} < 0.95`);
  return { mean: m, ci, dsr: dsr && dsr.dsr, months: ms.length, monthsPositive: ms.filter((x) => x > 0).length, pass: !why.length, why };
}

function summary(trades, days) {
  const sessions = Object.keys(days).filter((d) => days[d].complete).sort();
  const L = [];
  const line = (lab, T) => {
    if (!T.length) return `${lab.padEnd(22)} n 0`;
    const g = T.map((t) => t.gross), bias = T.map((t) => t.model && fin(t.model.bias) ? t.model.bias : null).filter(fin), eb = T.map((t) => t.model && fin(t.model.entryBias) ? t.model.entryBias : null).filter(fin);
    const gs = T.map((t) => t.stop.gross);
    return `${lab.padEnd(22)} n ${String(T.length).padStart(3)}  gross ${pct(mean(g)).padStart(8)}  net 1% ${pct(mean(g) - 0.01).padStart(8)} 2% ${pct(mean(g) - 0.02).padStart(8)} 4% ${pct(mean(g) - 0.04).padStart(8)}  hit(gross>0) ${pct(g.filter((x) => x > 0).length / g.length, 0).padStart(4)} hit(net4>0) ${pct(g.filter((x) => x > 0.04).length / g.length, 0).padStart(4)}` +
      `  | stop: gross ${pct(mean(gs))} net4 ${pct(mean(gs) - 0.04)}  | model ${pct(mean(T.map((t) => t.model && fin(t.model.gross) ? t.model.gross : NaN).filter(fin)))} model-real ${pct(mean(bias))} (n ${bias.length}) entry premium model/real-1 ${pct(mean(eb))}`;
  };
  L.push('B3 forward test — REAL option prints (paper, research only)');
  L.push(`sessions complete ${sessions.length}${sessions.length ? ` (${sessions[0]} .. ${sessions[sessions.length - 1]})` : ''}  trades ${trades.length}  ` +
    `signals ${sessions.reduce((s, d) => s + (days[d].signals || 0), 0)}  excluded (expiry day / day before) ${sessions.reduce((s, d) => s + (days[d].excluded || []).length, 0)}  ` +
    `dropped ${sessions.reduce((s, d) => s + Object.values(days[d].drops || {}).reduce((a, x) => a + x.length, 0), 0)}`);
  L.push(line('ALL', trades));
  L.push(line('backtest universe(100)', trades.filter((t) => t.inBtUniverse)));
  L.push(line('up / CE', trades.filter((t) => t.dir > 0)));
  L.push(line('down / PE', trades.filter((t) => t.dir < 0)));
  L.push('by day:');
  for (const d of Object.keys(days).sort()) {
    const x = days[d], T = trades.filter((t) => t.day === d);
    L.push(line(`  ${d}${x.complete ? '' : ' (INCOMPLETE)'}`, T) + `   [signals ${x.signals || 0}, excluded ${(x.excluded || []).length}, drops ${JSON.stringify(Object.fromEntries(Object.entries(x.drops || {}).map(([k, v]) => [k, v.length])))}]`);
  }
  if (sessions.length >= GATE_SESSIONS && trades.length >= GATE_TRADES) {
    for (const [lab, key] of [['B3 net of 4%', (t) => t.gross - BASE], ['B3s net of 4%', (t) => t.stop.gross - BASE]]) {
      const p = passRule(trades.filter((t) => days[t.day] && days[t.day].complete), sessions, key);
      L.push(`GATE REACHED — ${lab}: mean ${pct(p.mean)} b5 [${pct(p.ci[5][0])}, ${pct(p.ci[5][1])}] b20 [${pct(p.ci[20][0])}, ${pct(p.ci[20][1])}] DSR ${r4(p.dsr)} months+ ${p.monthsPositive}/${p.months} -> ${p.pass ? 'PASS -> independent review (docs/195 step 8)' : 'FAIL (' + p.why.join('; ') + ')'}`);
    }
  } else {
    L.push(`GATE: NOT REACHED — ${sessions.length}/${GATE_SESSIONS} sessions, ${trades.length}/${GATE_TRADES} trades. need >= 30 sessions / >= 100 trades before any verdict (docs/195 pass rule: mean net of 4% > 0, block-5 and block-20 CIs above 0, majority of months positive, DSR >= 0.95). The numbers above are NOT evidence either way.`);
  }
  return L.join('\n');
}

/* ═════════════ Dhan fetch (after 15:35 only) ═════════════ */
const istNow = () => new Date(Date.now() + 5.5 * 3600e3);
function marketWindow() { const d = istNow(); if (d.getUTCDay() === 0 || d.getUTCDay() === 6) return false; const m = d.getUTCHours() * 60 + d.getUTCMinutes(); return m >= 8 * 60 + 55 && m < 15 * 60 + 35; }
async function fetchMissing(needs, opts, log, deps = {}) {
  const inMarket = deps.marketWindow || marketWindow;
  if (inMarket()) { log('fetch: market window 08:55-15:35 IST — NOT fetching (the bot owns the Dhan lane); re-run after 15:35'); return { skipped: true }; }
  let hist = deps.hist;
  if (!hist) {
    process.env.DHAN_CHART_MIN_GAP_MS = '1500';
    process.env.DHAN_TOKEN_REFRESH_BEFORE_H = '0.4';
    const DhanHistory = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/dhan-history.js');
    hist = new DhanHistory({}); hist.noUpstoxFallback = true;
  }
  fs.mkdirSync(opts.cacheDir, { recursive: true });
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const tally = { done: 0, failed: 0, bars: 0 }; let refused = 0;
  for (const [sym, [from, to]] of needs) {
    if (inMarket()) { log('fetch: market window reached — stopping'); break; }
    try {
      const bars = await hist.intraday(sym, { interval: '1', from, to });
      const f = path.join(opts.cacheDir, `${sym}.json.gz`);
      let prev = null; try { prev = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString()); } catch (_) {}
      const byTs = new Map(); for (const b of (prev && prev.bars) || []) byTs.set(b.ts, b); for (const b of bars || []) byTs.set(b.ts, b);
      const fetched = [...((prev && prev.fetched) || []), [from, to]];
      fs.writeFileSync(f, zlib.gzipSync(JSON.stringify({ sym, fetched, fetchedAt: new Date().toISOString(), source: 'dhan-history.intraday 1m', bars: [...byTs.values()].sort((a, b) => a.ts - b.ts) })));
      tally.done++; tally.bars += (bars || []).length; refused = 0;
      log(`  ${sym.padEnd(12)} ${from}..${to} ${(bars || []).length} bars (${tally.done}/${needs.size})`);
    } catch (e) {
      tally.failed++; log(`  ${sym.padEnd(12)} FAILED ${e.code || ''} ${String(e.message).slice(0, 120)}`);
      // the shared counter (api-calls.js) refused (DAY_LIMIT / SHARE / OUTSIDE_WINDOW) or there is no token: both hold for
      // every later symbol too → stop at once (10-13 15:4x run: 155 budget refusals + 58 NO_TOKEN, one per symbol);
      // the next run resumes from the same needs
      if (e.code === 'DHAN_BUDGET' || e.code === 'NO_TOKEN') { tally.stopped = e.code === 'DHAN_BUDGET' ? ((e.budget && e.budget.code) || 'DHAN_BUDGET') : 'NO_TOKEN'; log(`fetch: ${tally.stopped} — stopping after ${tally.done + tally.failed} of ${needs.size}; re-run when it clears`); break; }
      if (e.code === 'DHAN_RATE' || /429|rate/i.test(e.message)) { if (++refused >= 5) { log('fetch: 5 refusals in a row — stopping'); break; } await sleep(60000); }
    }
  }
  log(`fetch: done ${tally.done}, failed ${tally.failed}, bars ${tally.bars}`);
  return tally;
}

/* ═════════════ main ═════════════ */
async function run(argv = process.argv.slice(2), opts = DEF, deps = {}) {
  const log = deps.log || console.log;
  const cal = deps.cal || require('C:/Users/Admin/Downloads/Expiry-Friday-5x/market-calendar.js');
  const flags = new Set(argv);
  let days = readDays(opts.daysFile);
  if (flags.has('--summary')) { log(summary(readLedger(opts.ledger), days)); return; }
  const now = istNow(), today = now.toISOString().slice(0, 10), nowM = now.getUTCHours() * 60 + now.getUTCMinutes();
  const recorded = (fs.existsSync(opts.bwMinDir) ? fs.readdirSync(opts.bwMinDir) : []).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl\.gz$/.test(f)).map((f) => f.slice(0, 10)).sort();
  const pending = recorded.filter((d) => !(days[d] && days[d].complete) && !(d === today && nowM < 15 * 60 + 35 && !deps.ignoreClock));
  if (!pending.length) log('no recorded session pending');
  const minDay = pending.length ? (() => { let d = pending[0]; for (let i = 0; i < VOL_LOOKBACK + 2; i++) d = cal.prevTradingDay(d); return d; })() : null;
  let store = makeBarStore(opts, minDay);
  const recs = new Map();
  for (const day of pending) recs.set(day, parseRecording(fs.readFileSync(path.join(opts.bwMinDir, `${day}.jsonl.gz`))));

  if (flags.has('--fetch') && pending.length) {
    const needs = new Map();
    for (const day of pending) {
      for (const sym of recs.get(day).stocks) {
        const want = [day]; let d = day; for (let i = 0; i < VOL_LOOKBACK; i++) { d = cal.prevTradingDay(d); want.push(d); }
        const miss = want.filter((x) => !store.day(sym, x)).sort();
        if (!miss.length) continue;
        const cur = needs.get(sym); const a = cur ? [cur[0] < miss[0] ? cur[0] : miss[0], cur[1] > miss[miss.length - 1] ? cur[1] : miss[miss.length - 1]] : [miss[0], miss[miss.length - 1]];
        needs.set(sym, a);
      }
    }
    log(`fetch: ${needs.size} symbols need 1-minute bars from Dhan`);
    if (needs.size) { await (deps.fetchMissing || fetchMissing)(needs, opts, log); store = makeBarStore(opts, minDay); }
  }

  let appended = 0;
  for (const day of pending) {
    const rec = recs.get(day), prevDay = cal.prevTradingDay(day);
    const so = lastStockOptions(opts.soDir, prevDay), bhav = loadBhav(opts.bhavDir, prevDay);
    const r = processDay(day, { rec, store, cal, so, bhav, fallback: flags.has('--fallback') });
    appended += appendTrades(opts.ledger, r.trades);
    const complete = r.pending.length === 0;
    days[day] = { complete, processedAt: new Date().toISOString(), prevDay, ivSource: so.size ? `data/stock-options/${prevDay}.jsonl (bhav ${bhav ? 'also' : 'absent'})` : bhav ? `bt-data/bhav-stocks/stk-${prevDay.replace(/-/g, '')} (no stock-options file)` : 'NONE',
      recording: { rows: rec.rows.length, headers: rec.headers, badLines: rec.bad, stocks: rec.stocks.length }, counts: r.counts, pendingSymbols: r.pending,
      signals: r.signals.length, trades: r.trades.map((t) => t.id), excluded: r.excluded.map((x) => ({ id: x.id, expAdj: x.expAdj, move: x.move, volRatio: x.volRatio })), drops: r.drops };
    log(`${day}: stocks ${rec.stocks.length}, evaluated ${r.counts.evaluated}, bars ${JSON.stringify(r.counts.barsSrc)}, pending (need --fetch after 15:35) ${r.pending.length}, signals ${r.signals.length}, trades ${r.trades.length}, excluded ${r.excluded.length}, drops ${JSON.stringify(Object.fromEntries(Object.entries(r.drops).map(([k, v]) => [k, v.length])))}${complete ? '' : '  -> INCOMPLETE, will be re-run'}`);
  }
  writeDays(opts.daysFile, days);
  log(`ledger: +${appended} trade line(s) -> ${opts.ledger}\n`);
  log(summary(readLedger(opts.ledger), days));
}

module.exports = { parseRecording, isPrint, printFrom, ltpAt, summarise, stopWalk, baseline, processDay, makeBarStore, appendTrades, readLedger, bhavContext, nearestStrike, bs, summary, passRule, run, DEF, marketWindow, fetchMissing };

if (require.main === module) run().catch((e) => { console.error(e); process.exit(1); });
