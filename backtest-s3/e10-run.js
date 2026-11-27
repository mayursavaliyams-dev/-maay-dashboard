'use strict';
/* E10 runner, step 1 (S3 2026-11-27 20:4x IST): V0 = current EMA 9/21 5-min cross, SIGNAL EXTRACTION ONLY.
   Pre-registration: backtest-s3/STRATEGY-S3-E10.md (frozen; sections 1-11). No outcome, precision or PF is read here;
   later steps add V1..V6 and the frozen metrics/gate. Source = data-s3/e13-store-v2/bars1m/<SYM>/<YYYY-MM-DD>.json
   (UNDERLYING 1m, 2025-10-13..2026-11-23). EMA warm-up = 20 prior sessions of the same stock (same as E11 B3).
   V0 reuses e11-run.js emaCross5m (kit Ema, read-only). Output: data-s3/e10/v0-<day>.json checkpoint per day
   (rerun skips a day whose checkpoint exists). 0 Dhan calls, no network. */
const fs = require('fs');
const path = require('path');
const K = require('../vendor/oneside-kit');
const { emaCross5m } = require('./e11-run');

const ROOT = path.join(__dirname, '..');
const STORE = path.join(ROOT, 'data-s3', 'e13-store-v2', 'bars1m');
const OUT = path.join(ROOT, 'data-s3', 'e10');
const WARM = 20;
// F&O STOCKS ONLY (prereg section 2): the store also holds index folders (BUILD.json index NIFTY/BANKNIFTY) -> excluded.
const INDICES = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX', 'NIFTYNXT50']);

function sessionBars(raw) {
  return (raw || []).filter((b) => K.istHHMM(b.t) >= 915 && K.istHHMM(b.t) < 1530).sort((a, b) => a.t - b.t);
}
function stockDays(store, sym) {
  return fs.readdirSync(path.join(store, sym)).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort();
}
function readDay(store, sym, day) {
  return sessionBars(JSON.parse(fs.readFileSync(path.join(store, sym, day + '.json'), 'utf8')));
}
/* V0 events of one stock-day; null when fewer than WARM prior sessions exist (stated, not filled). */
function v0StockDay(store, sym, day, daysOfSym) {
  const idx = daysOfSym.indexOf(day);
  if (idx < WARM) return null;
  const prior = daysOfSym.slice(idx - WARM, idx).map((d) => readDay(store, sym, d));
  const bars = readDay(store, sym, day);
  return emaCross5m(prior, bars).map((e) => {
    const b = bars.find((x) => x.t === e.t);
    return { symbol: sym, t: e.t, hhmm: K.istHHMM(e.t), dir: e.dir, entry: b ? b.c : null };
  });
}
/* V1 (prereg section 3, PROVISIONAL, S3 2026-11-27 21:2x): V0 + intrabar trigger price. After each CLOSED 5-min bucket
   the kit K.crossTrigger(fast, slow) gives the price at which the NEXT 5-min close would flip the EMA 9/21 sign. Inside
   that next bucket, the first 1m bar whose CLOSE reaches the price on the trigger side fires (observable at that 1m
   close -> no look-ahead; 1m high/low are NOT used). Max one event per bucket; the bucket's own 5-min close is NOT
   required to confirm (false triggers stay in, that is what precision will measure). Entry = that 1m close. */
function v1Cross5m(priorSessions, dayBars) {
  const { fiveMinCloses } = require('./e11-run');
  const fast = new K.Ema(9), slow = new K.Ema(21);
  for (const s of priorSessions || []) for (const x of fiveMinCloses(s)) { fast.update(x.c); slow.update(x.c); }
  const byK = new Map();
  for (const b of dayBars) {
    const hm = K.istHHMM(b.t), m = Math.floor(hm / 100) * 60 + (hm % 100);
    if (m < 555) continue;
    const k = Math.floor((m - 555) / 5);
    if (!byK.has(k)) byK.set(k, []);
    byK.get(k).push(b);
  }
  const ev = [];
  for (const k of [...byK.keys()].sort((a, b) => a - b)) {
    const tr = K.crossTrigger(fast, slow);
    if (tr && tr.side && Number.isFinite(tr.price)) {
      const hit = byK.get(k).find((b) => (tr.side === 'UP' ? b.c >= tr.price : b.c <= tr.price));
      if (hit) ev.push({ t: hit.t, dir: tr.side === 'UP' ? 1 : -1, trigger: tr.price, entry: hit.c });
    }
    const last = byK.get(k)[byK.get(k).length - 1];
    fast.update(last.c); slow.update(last.c);
  }
  return ev;
}
function v1StockDay(store, sym, day, daysOfSym) {
  const idx = daysOfSym.indexOf(day);
  if (idx < WARM) return null;
  const prior = daysOfSym.slice(idx - WARM, idx).map((d) => readDay(store, sym, d));
  return v1Cross5m(prior, readDay(store, sym, day)).map((e) => ({ symbol: sym, t: e.t, hhmm: K.istHHMM(e.t), dir: e.dir, trigger: e.trigger, entry: e.entry }));
}
/* Exit helper (prereg section 4 + section 12 operational reading, S3 2026-11-27 21:4x, written BEFORE any outcome read):
   "trail the rest" = the E5 section 4 convention already coded in e5opt-sim.optionTrade: the rest exits at the first
   later 5-min close (entry timeframe) that closes beyond EMA21 against the position. Returns those IST minute-of-day
   values (the minute of the bucket's last 1m bar) strictly AFTER entryT, for optionTrade's e21x list. EMA21 warmed on
   the same prior sessions as the signal. No look-ahead: each value uses closes up to that bucket only. */
function trailMinutes(priorSessions, dayBars, dir, entryT) {
  const { fiveMinCloses } = require('./e11-run');
  const e21 = new K.Ema(21);
  for (const s of priorSessions || []) for (const x of fiveMinCloses(s)) e21.update(x.c);
  const out = [];
  for (const x of fiveMinCloses(dayBars)) {
    e21.update(x.c);
    if (x.t <= entryT || e21.value === null) continue;
    if (dir > 0 ? x.c < e21.value : x.c > e21.value) {
      const hm = K.istHHMM(x.t);
      out.push(Math.floor(hm / 100) * 60 + (hm % 100));
    }
  }
  return out;
}
/* Option premiums for the section 4 exits (2026 only, section 10). Reads the backfill cache single-day ATM file
   <cacheRoot>/<SYM>/<YYYY>/<SYM>_<CE|PE>_ATM_<day>_<day>.json.gz (columnar t[s]/o/h/l/c/strike, Dhan rollingoption
   off 0 = rolling ATM) into the optionTrade shape: Map(IST minute-of-day -> Map(strike -> {o,h,l,c})).
   Missing file / status not DATA -> null (unmeasured, never filled). Multi-day chunk files are not read (stated). */
const OPT_CACHE = path.join(ROOT, 'bt-data', 'stock-paper-1m-20261020', 'cache');
function loadOptionDay(sym, type, day, cacheRoot = OPT_CACHE) {
  const f = path.join(cacheRoot, sym, day.slice(0, 4), `${sym}_${type}_ATM_${day}_${day}.json.gz`);
  if (!fs.existsSync(f)) return null;
  const j = JSON.parse(require('zlib').gunzipSync(fs.readFileSync(f)).toString('utf8'));
  if (j.status !== 'DATA' || !Array.isArray(j.t)) return null;
  const D = new Map();
  for (let i = 0; i < j.t.length; i++) {
    const hm = K.istHHMM(j.t[i] * 1000), m = Math.floor(hm / 100) * 60 + (hm % 100);
    if (!D.has(m)) D.set(m, new Map());
    D.get(m).set(j.strike[i], { o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i] });
  }
  return D;
}
/* One event through the section 4 exits on real option premiums. Signal = 1m bar starting at ev.t, known at its CLOSE ->
   fill at the OPEN of the next minute (m0 = event minute + 1; no look-ahead). LONG -> CE, SHORT -> PE, contract = the
   rolling-ATM strike printed at m0, held fixed (E5 convention). Returns optionTrade's result or { unmeasured }. */
function eventOptionTrade(ev, priorSessions, dayBars, day, cacheRoot = OPT_CACHE) {
  const S = require('./e5opt-sim');
  const D = loadOptionDay(ev.symbol, ev.dir > 0 ? 'CE' : 'PE', day, cacheRoot);
  if (!D) return { unmeasured: 'no option 1m file for that stock-day' };
  const hm = K.istHHMM(ev.t), m0 = Math.floor(hm / 100) * 60 + (hm % 100) + 1;
  if (m0 >= S.SQ) return { unmeasured: 'entry at/after 15:15 square-off' };
  const row = D.get(m0);
  if (!row || row.size === 0) return { unmeasured: 'no premium at the fill minute' };
  const strike = [...row.keys()][0];
  return S.optionTrade(D, strike, m0, trailMinutes(priorSessions, dayBars, ev.dir, ev.t));
}
/* Underlying outcome (prereg section 14, written BEFORE any outcome read): E11 convention. ATR = oneside/scanner
   buildCtx atr on 15 prior daily rows from the prior 1m sessions; firstTouch +/-0.5 ATR from the event bar close,
   later bars same day. 1 = target first, 0 = stop first, null = unresolved / no ATR / event bar not found. */
function underlyingOutcome(ev, priorSessions, dayBars) {
  const { dailyFrom1m, firstTouch } = require('./e11-run');
  const SC = require('../oneside/scanner');
  const ctx = SC.buildCtx({ priorSessions, daily15: priorSessions.slice(-15).map(dailyFrom1m).filter(Boolean), sector: null });
  const i = dayBars.findIndex((b) => b.t === ev.t);
  if (i < 0) return null;
  return firstTouch(dayBars, i, ev.dir, ctx.atr);
}
/* Same move (section 14): first V0 event of the same stock/dir at or after the variant event within 30 min.
   Returns minutes earlier (V0 t - variant t) or null when unmatched. v0Rows = V0 events of the same day. */
const MATCH_MS = 30 * 60e3;
function minutesEarlier(ev, v0Rows) {
  let best = null;
  for (const r of v0Rows) {
    if (r.symbol !== ev.symbol || r.dir !== ev.dir || r.t < ev.t || r.t - ev.t > MATCH_MS) continue;
    if (best === null || r.t < best.t) best = r;
  }
  return best === null ? null : (best.t - ev.t) / 60e3;
}
/* Outcomes of one day's checkpointed events (section 14 underlying + section 4/12 option where a file exists).
   Reads data-s3/e10/<v>-<day>.json (and v0-<day>.json for minutesEarlier when variant != V0). Pure join, no tuning. */
function outcomesDay(day, variant = 'V0', store = STORE, outDir = OUT, cacheRoot = OPT_CACHE) {
  const ck = (v) => JSON.parse(fs.readFileSync(path.join(outDir, v.toLowerCase() + '-' + day + '.json'), 'utf8'));
  const evs = ck(variant).rows;
  const v0 = variant === 'V0' ? null : ck('V0').rows;
  const bySym = new Map();
  for (const e of evs) { if (!bySym.has(e.symbol)) bySym.set(e.symbol, []); bySym.get(e.symbol).push(e); }
  const rows = [];
  for (const [sym, list] of bySym) {
    const ds = stockDays(store, sym), idx = ds.indexOf(day);
    const prior = ds.slice(idx - WARM, idx).map((d) => readDay(store, sym, d));
    const bars = readDay(store, sym, day);
    for (const e of list) {
      const o = eventOptionTrade(e, prior, bars, day, cacheRoot);
      rows.push({ symbol: sym, t: e.t, hhmm: e.hhmm, dir: e.dir, out: underlyingOutcome(e, prior, bars),
        minEarlier: v0 ? minutesEarlier(e, v0) : null,
        opt: o.unmeasured ? { unmeasured: o.unmeasured } : { pnlRs: o.pnlRs, why: o.why } });
    }
  }
  return { day, variant, events: rows.length, rows };
}
function runDay(day, store = STORE, variant = 'V0') {
  const syms = fs.readdirSync(store).filter((s) => !INDICES.has(s) && fs.statSync(path.join(store, s)).isDirectory()).sort();
  const rows = [];
  let stocks = 0, noWarm = 0;
  for (const s of syms) {
    const ds = stockDays(store, s);
    if (!ds.includes(day)) continue;
    stocks++;
    const ev = (variant === 'V1' ? v1StockDay : v0StockDay)(store, s, day, ds);
    if (ev === null) { noWarm++; continue; }
    rows.push(...ev);
  }
  return { day, variant, kitVersion: K.VERSION, stocks, noWarm, events: rows.length, rows };
}
function main() {
  const args = process.argv.slice(2);
  const from = args[0], to = args[1] || args[0], maxDays = Number(args[2] || 5);
  const variant = (args[3] || 'V0').toUpperCase();
  const outMode = args[4] === 'OUT';
  if (!from || !['V0', 'V1'].includes(variant)) { console.log('usage: node backtest-s3/e10-run.js <from YYYY-MM-DD> [to] [maxDays=5] [V0|V1] [OUT]'); return; }
  fs.mkdirSync(OUT, { recursive: true });
  const all = stockDays(STORE, '360ONE').filter((d) => d >= from && d <= to);
  let done = 0;
  for (const d of all) {
    const f = path.join(OUT, (outMode ? 'out-' : '') + variant.toLowerCase() + '-' + d + '.json');
    if (fs.existsSync(f)) continue;
    if (outMode && !fs.existsSync(path.join(OUT, variant.toLowerCase() + '-' + d + '.json'))) continue;
    if (done >= maxDays) break;
    const t0 = Date.now();
    const r = outMode ? outcomesDay(d, variant) : runDay(d, STORE, variant);
    fs.writeFileSync(f, JSON.stringify(r));
    console.log(d, variant, outMode ? 'OUT' : '', 'stocks', r.stocks, 'noWarm', r.noWarm, 'events', r.events, ((Date.now() - t0) / 1000).toFixed(1) + 's');
    done++;
  }
}
if (require.main === module) main();
module.exports = { sessionBars, stockDays, v0StockDay, v1Cross5m, v1StockDay, trailMinutes, loadOptionDay, eventOptionTrade, underlyingOutcome, minutesEarlier, outcomesDay, runDay, WARM, INDICES };
