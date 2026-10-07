#!/usr/bin/env node
'use strict';
/**
 * tools/ema-scanner-backtest.js — the EMA 9/21 scanner over past days, through the
 * SAME engine the live page uses (candles → indicators → signals → gates → score).
 *
 *   node tools/ema-scanner-backtest.js --data bt-data.json [--out dir]
 *   node tools/ema-scanner-backtest.js --dhan --days 60 [--symbols A,B] [--out dir]
 *   node tools/ema-scanner-backtest.js --dhan --from 2017-07-01 --cache data/ema-scanner/backtest/cache --out data/ema-scanner/backtest/dhan-9y
 *
 * INPUT (--data): { symbols: { SYM: { kind: 'equity'|'index',
 *     m5: [[epochMs,o,h,l,c,v],...],   5-minute bars, slot start
 *     m1: [[epochMs,o,h,l,c,v],...],   1-minute bars (for the 3-minute timeframe)
 *     d:  [['YYYY-MM-DD',o,h,l,c,v],...] } } }
 * --dhan builds the same thing from dhan-history (existing token, paced chart lane).
 *
 * WHAT IS MEASURED — the underlying, not the option
 *   Option intraday history for expired contracts does not exist (docs/184 §4), so no
 *   option P&L is claimed. For every cross the tool records:
 *     move3 / move6   % move of the underlying 3 and 6 closed bars later, signed in the
 *                     cross direction (+ = went the cross's way)
 *     hold            enter at the NEXT bar's open (the signal is known only at the
 *                     close), exit at the next bar's open after the opposite cross on the
 *                     same timeframe, or at the last bar that ends by 15:15. Signed %.
 *   No charges, no slippage, no option decay — so these numbers are BETTER than any
 *   option result could be. A filter that cannot beat "all crosses" here cannot beat
 *   it in options.
 *
 * GATES THAT CANNOT BE KNOWN FOR PAST DAYS
 *   The F&O ban list and the results calendar were not archived day by day, so those
 *   two gates run as 'warn' (unknown, not blocking). Every other gate runs as live.
 */

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CFGMOD = require(path.join(ROOT, 'ema-scanner', 'config.js'));
const C = require(path.join(ROOT, 'ema-scanner', 'candles.js'));
const I = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
const S = require(path.join(ROOT, 'ema-scanner', 'signals.js'));
const R = require(path.join(ROOT, 'ema-scanner', 'report.js'));

const args = (() => { const a = {}; const v = process.argv; for (let i = 2; i < v.length; i++) if (v[i].startsWith('--')) a[v[i].slice(2)] = v[i + 1] && !v[i + 1].startsWith('--') ? v[++i] : true; return a; })();
const raw = JSON.parse(fs.readFileSync(CFGMOD.DEFAULT_FILE, 'utf8'));
raw.gates.banListUnknown = 'warn';
raw.gates.eventDayUnknown = 'warn';
const cfg = CFGMOD.validate(raw);
const MIN = 60e3;
const r3 = (v) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);

/* rows → tf bars with slot-start t (the file's 5-min bars are already slots) */
function barsFromSlots(rows, tf) {
  return rows.map(([t, o, h, l, c, v]) => ({ t, tf, day: C.istParts(t, cfg).day, o, h, l, c, v: Number.isFinite(v) ? v : null, n: tf, full: true }))
    .filter((b) => { const m = C.istParts(b.t, cfg).minOfDay; return m >= cfg._derived.openMin && m < cfg._derived.closeMin && b.o > 0 && b.c > 0; });
}
/* 5-min bars → 15-min bars, same 09:15 anchor; a 15-min slot is full only with all three */
function regroup(bars, tf) {
  const out = [];
  let cur = null;
  for (const b of bars) {
    const p = C.istParts(b.t, cfg);
    const t = C.istMs(p.day, cfg._derived.openMin + Math.floor((p.minOfDay - cfg._derived.openMin) / tf) * tf, cfg);
    if (!cur || cur.t !== t) { cur = { t, tf, day: p.day, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, n: b.n }; out.push(cur); }
    else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v = cur.v === null || b.v === null ? null : cur.v + b.v; cur.n += b.n; }
  }
  for (const b of out) b.full = b.n === tf;
  return out;
}

function hold(bars, i, dir, fast, slow) {
  const sq = cfg._derived.squareOffMin;
  if (i + 1 >= bars.length || bars[i + 1].day !== bars[i].day) return null;       // no next bar today
  const entry = bars[i + 1].o;
  let exitPx = null, why = null;
  for (let k = i + 1; k < bars.length && bars[k].day === bars[i].day; k++) {
    const endMin = C.istParts(C.barEnd(bars[k]), cfg).minOfDay;
    if (endMin > sq) { exitPx = bars[k].o; why = 'SQUARE_OFF'; break; }
    const x = S.crossAt(fast, slow, k);
    if (k > i && x && x !== dir) {
      if (k + 1 < bars.length && bars[k + 1].day === bars[i].day) { exitPx = bars[k + 1].o; why = 'REVERSE_CROSS'; }
      else { exitPx = bars[k].c; why = 'REVERSE_CROSS(last bar)'; }
      break;
    }
    exitPx = bars[k].c; why = 'DAY_END';
  }
  const sign = dir === 'UP' ? 1 : -1;
  return { entry, exit: exitPx, why, pct: r3((sign * (exitPx - entry) / entry) * 100) };
}

function runSymbol(sym, rec) {
  const out = [];
  const m5 = barsFromSlots(rec.m5 || [], 5);
  const m15 = regroup(m5, 15);
  const m1 = C.fromDhanRows((rec.m1 || []).map(([ts, o, h, l, c, v]) => ({ ts, open: o, high: h, low: l, close: c, volume: v }))).bars;
  const m3 = C.aggregate(m1, 3, cfg);
  const daily = (rec.d || []).map(([day, , , , close]) => ({ day, close }));
  const byTf = { 3: m3, 5: m5, 15: m15 };
  for (const tf of cfg.timeframes.signalMin) {
    const bars = byTf[tf];
    if (!bars || bars.length < 2) continue;
    const full = I.computeAll(bars, cfg);                 // replay-tested: value at i uses bars[0..i] only
    const eng = new S.SignalEngine(cfg);
    const dayCache = new Map();
    for (let i = 1; i < bars.length; i++) {
      if (!S.crossAt(full.series.emaFast, full.series.emaSlow, i)) continue;
      const prefix = bars.slice(0, i + 1);
      const ind = { series: full.series, warm: i + 1 >= cfg.warmup.minBars, bars: i + 1, last: {} };
      const end = C.barEnd(bars[i]);
      const d = bars[i].day;
      if (!dayCache.has(d)) dayCache.set(d, S.dailyContext(daily, d, cfg));
      const r = eng.onBars({ symbol: sym, kind: rec.kind, tf, bars: prefix, ind, t15: S.trendContext(m15, end, cfg),
        daily: dayCache.get(d), nowMs: end + cfg.candles.finalizeLagSec * 1000, ctx: { banned: null, eventToday: null } });
      if (!r) continue;
      const c = r.card;
      const o = R.measure(c, bars, cfg);
      const h = hold(bars, i, c.cross, full.series.emaFast, full.series.emaSlow);
      out.push({ symbol: sym, kind: rec.kind, tf, day: d, time: new Date(c.barT + cfg._derived.tzOffsetMs).toISOString().slice(11, 16),
        cross: c.cross, leg: c.leg, state: c.state, score: c.score === null ? null : Math.round(c.score), coverage: Math.round(c.coveragePct),
        blockedBy: c.blockedBy.join('|'), close: c.close,
        move3: o[3] ? o[3].movePct : null, move6: o[6] ? o[6].movePct : null, mfe6: o[6] ? o[6].mfePct : null, mae6: o[6] ? o[6].maePct : null,
        holdPct: h ? h.pct : null, holdExit: h ? h.why : null });
    }
  }
  return out;
}

function stats(list, key) {
  const xs = list.map((x) => x[key]).filter(Number.isFinite);
  if (!xs.length) return { n: list.length, measured: 0 };
  const pos = xs.filter((x) => x > 0), neg = xs.filter((x) => x < 0);
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, xs.length - 1));
  return { n: list.length, measured: xs.length, avgPct: r3(mean), hitPct: r3((100 * pos.length) / xs.length),
    pf: neg.length ? r3(pos.reduce((a, b) => a + b, 0) / -neg.reduce((a, b) => a + b, 0)) : null,
    t: xs.length > 1 && sd > 0 ? r3(mean / (sd / Math.sqrt(xs.length))) : null };
}

/* Dhan mode streams ONE symbol at a time (fetch → run → drop), so nine years of
   minute bars for 212 symbols never sit in memory together. Each symbol's fetched bars
   are cached under --cache, so a stopped run resumes without re-asking Dhan.
   Dhan's minute history starts in mid-2017 (docs/184); --from earlier than that just
   returns nothing for the missing years. */
async function* fromDhan({ days, from, only, cache }) {
  try { require('dotenv').config({ path: path.join(ROOT, '.env') }); } catch (_) { /* optional */ }
  const H = new (require(path.join(ROOT, 'dhan-history.js')))();
  const today = new Date(Date.now() + cfg._derived.tzOffsetMs).toISOString().slice(0, 10);
  const minus = (n) => new Date(Date.parse(today + 'T00:00:00Z') - n * 86400e3).toISOString().slice(0, 10);
  const start = from || minus(Math.ceil(days * 1.5));
  const list = only || [...new Set(['NIFTY', 'BANKNIFTY', ...H.symbols()])];
  if (cache) fs.mkdirSync(cache, { recursive: true });
  for (const s of list) {
    const cf = cache ? path.join(cache, `${s.replace(/[^A-Z0-9_-]/gi, '_')}-${start}-${today}.json`) : null;
    if (cf && fs.existsSync(cf)) { yield [s, JSON.parse(fs.readFileSync(cf, 'utf8'))]; continue; }
    const id = H.resolve(s); if (!id) { console.error(`dhan ${s}: unresolved`); continue; }
    try {
      const m1 = await H.intraday(id, { interval: '1', from: start, to: today });
      const bars1 = C.fromDhanRows(m1).bars;
      const m5 = C.aggregate(bars1, 5, cfg).map((b) => [b.t, b.o, b.h, b.l, b.c, b.v]);
      const d = await H.daily(id, { from: minus(Math.ceil((Date.parse(today) - Date.parse(start)) / 86400e3) + 420), to: today });
      /* 3-minute bars need the 1-min series; keep only the last 30 days of it, the 3m
         test is a recent-period check and nine years of 1-min would not fit in memory. */
      const cut = Date.parse(minus(30));
      const rec = { kind: id.kind, m5, m1: bars1.filter((b) => b.t >= cut).map((b) => [b.t, b.o, b.h, b.l, b.c, b.v]), d: d.map((r) => [r.day, r.open, r.high, r.low, r.close, r.volume]) };
      if (cf) fs.writeFileSync(cf, JSON.stringify(rec));
      console.error(`dhan ${s}: ${bars1.length} 1-min bars from ${start}`);
      yield [s, rec];
    } catch (e) { console.error(`dhan ${s}: ${e.message}`); if (e.code === 'NO_TOKEN') return; }
  }
}

async function main() {
  const t0 = Date.now();
  const all = [];
  let nSym = 0, meta = {};
  if (args.dhan) {
    for await (const [sym, rec] of fromDhan({ days: Number(args.days) || 60, from: args.from || null,
      only: args.symbols ? String(args.symbols).split(',') : null, cache: args.cache ? path.resolve(args.cache) : null })) {
      all.push(...runSymbol(sym, rec)); nSym++;
    }
    meta = { source: 'dhan-history', fetchedAt: new Date().toISOString() };
  } else {
    const data = JSON.parse(fs.readFileSync(path.resolve(args.data), 'utf8'));
    for (const [sym, rec] of Object.entries(data.symbols || {})) { all.push(...runSymbol(sym, rec)); nSym++; }
    meta = { source: data.source || null, fetchedAt: data.fetchedAt || null };
  }
  const states = ['ELIGIBLE', 'WATCH', 'BLOCKED'];
  const summary = { ...meta, symbols: nSym, crosses: all.length, ms: Date.now() - t0, byTf: {} };
  for (const tf of cfg.timeframes.signalMin) {
    const L = all.filter((x) => x.tf === tf);
    const days = [...new Set(L.map((x) => x.day))].sort();
    summary.byTf[tf] = { days: days.length, from: days[0] || null, to: days[days.length - 1] || null, all: {}, byState: {} };
    for (const k of ['move3', 'move6', 'holdPct']) summary.byTf[tf].all[k] = stats(L, k);
    for (const s of states) { summary.byTf[tf].byState[s] = {}; for (const k of ['move3', 'move6', 'holdPct']) summary.byTf[tf].byState[s][k] = stats(L.filter((x) => x.state === s), k); }
  }
  const outDir = path.resolve(args.out || '.');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'bt-crosses.json'), JSON.stringify(all));
  fs.writeFileSync(path.join(outDir, 'bt-summary.json'), JSON.stringify(summary, null, 1));
  console.log(JSON.stringify(summary, null, 1));
}

main().catch((e) => { console.error(e); process.exit(1); });
