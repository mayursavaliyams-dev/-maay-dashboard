#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e8-refetch.js — E8 re-fetch: restore the wiped S3 inputs for the E8 one-side
 * detection re-run (owner order 2026-10-24 14:1x, path (a) of reports/s3/e8-oneside-2026-10-24-v2.md:
 * S3 re-fetches data-s3/min1 + the 2025-09+ bridge; the re-run itself stays a one-liner).
 *
 * Everything goes through backtest-s3/dhan-s3.js → the shared counter data/api-calls/<IST day>.json
 * (S3 door: 16:00–08:00 IST only, S3 cap 20,000/night, every call counted BEFORE the request, a
 * refusal → S3_STOP stop, never retried around). 0 network when a refusal occurs.
 *
 * PLAN (owner-approved scope, frozen here so later resume runs keep the same task set — resume-safe
 * = same file names asked again, never re-planned):
 *
 *  1. data-s3/min1 quarterly re-fetch (the wiped archive was fetched 2025-12 → 2026-07, 145 files,
 *     NIFTY 2017-04-03 → 2025-09, quarter-aligned windows):
 *     - NIFTY ··· FINNIFTY: quarters q0 (from each one's 2020/2021-06 data start) through 2025-Q3
 *       (the pre-bridge quarter; the last 1-min day of a start quarter is clipped to 2025-08-31,
 *       the bridge's start).
 *     - BANKNIFTY ··· SENSEX ··· MIDCPNIFTY: 2017-Q1 .. 2025-Q3 full quarters (data start
 *       2017-04-03 for all five; a start-quarter from 2017-01-01 answers with its available bars).
 *     - MIDCPNIFTY 2021-12 data start: pre-2022 quarters keep the resume file (empty = stored,
 *       not re-asked) and the report says 'no Dhan offer'.
 *     145 windows total = the wiped set re-asked, 1 call each; ~30 s/window for the 2017-2020
 *     equity-era index calls (MEASURED 2026-10-13) → 30–45 min per instrument.
 *
 *  2. Bridge refresh (bt-data/<idx>-1min.json exists on disk from 2025-09-01 → 2026-06-19 but is
 *     NOT S3's and stays unmodified): Dhan serves only the LAST 60 DAYS of 1-min history
 *     (MEASURED in fetch-options probes), so one rollingoption MONTH request per index covers
 *     2026-08 → today; an empty answer stores data-s3/e8-bridge/<SYM>.json.gz (resume-safe, counted)
 *     and the 1-min gap window 2026-06-20 → 2026-08 is UNMEASURED (counted, never guessed). 5 calls.
 *
 *     Bridge coverage: 2025-09-01 → 2026-06-19 (the file) ∪ 2026-08-01 → today (Dhan) =
 *     all E8 detector sessions from 2025-09 (K1 VWAP needs volume; the 1-min index carries volume
 *     only from 2025-09, MEASURED) — the ~2.5-month gap is a stated UNMEASURED window, and the
 *     12-year one-side PREVALENCE (which needs no volume) still runs on data-s3/min1 alone.
 *
 * Usage (foreground chunks, one tool call ≤ ~9 min; the chunk ends cleanly at --stop-at):
 *   node backtest-s3/e8-refetch.js index [--stop-at HH:MM] [--sym NIFTY] [--only quarterly|bridge]
 *   node backtest-s3/e8-refetch.js bridge [--stop-at HH:MM]
 *   node backtest-s3/e8-refetch.js plan    (no Dhan, prints the task set + what is already stored)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const S = require('./dhan-s3.js');
const { pieces, sideOf, joinSides } = require('./fetch-options.js');

const ROOT = path.join(__dirname, '..');
const MIN1 = path.join(ROOT, 'data-s3', 'min1');
const BRIDGE = path.join(ROOT, 'data-s3', 'e8-bridge');

/* The wiped set (data-s3/min1, as of the 2026-10-24 wipe; 145 windows): quarter-aligned.
   Starts: NIFTY 2017-04-03, BANKNIFTY/FINNIFTY/SENSEX 2021-06-25, MIDCPNIFTY 2021-12-30
   (the Dhan 1-min data starts MEASURED 2026-10-13: probes NIFTY 2017-04-03, BANKNIFTY/FINNIFTY/
   SENSEX 2021-06-25, MIDCPNIFTY 2021-12-30; re-asked here = the same windows, resume-safe). */
const ID = { NIFTY: 13, BANKNIFTY: 25, FINNIFTY: 27, MIDCPNIFTY: 442, SENSEX: 51 };
/* START quarter per symbol: the wiped archive was fetched in 2025-12 → 2026-07 and the
   quarter windows are 2017-Q1 (NIFTY) and 2021-Q3/Q4 (the others). The Dhan 1-min data start
   for each is noted in the docstring; quarters before the data start answer EMPTY and are
   stored as such (resume-safe, counted not 0). */
/* START [year, quarter] = the quarter CONTAINING the Dhan 1-min data start (MEASURED 2026-10-13):
   NIFTY 2017-04-03 -> 2017-Q1; BANKNIFTY / FINNIFTY / SENSEX 2021-06-25 -> 2021-Q2; MIDCPNIFTY
   2021-12-30 -> 2021-Q4. Quarters before the data start answer EMPTY and are stored as such
   (resume-safe, counted not 0). */
const START = { NIFTY: [2017, 1], BANKNIFTY: [2021, 2], FINNIFTY: [2021, 2], SENSEX: [2021, 2], MIDCPNIFTY: [2021, 4] };
const END_Q = '2025-Q3'; /* pre-bridge quarter; the bridge is 2025-09 → today */
const Q3_2025_FROM = '2025-07-01';

/* ── quarter [from,to] windows; 2025-Q3 clips at the bridge start ── */
function qWindow(y, n) {
  const m0 = (n - 1) * 3 + 1;
  const from = new Date(Date.UTC(y, m0 - 1, 1)).toISOString().slice(0, 10);
  let to = new Date(Date.UTC(y, m0 + 2, 0)).toISOString().slice(0, 10);
  if (n === 3 && y === 2025) to = '2025-08-31';
  return [from, to];
}
/** start quarter for each symbol (data starts MEASURED 2026-10-13) → list of [y, q] */
function quartersOf(sym) {
  const out = [];
  let [y, n] = START[sym]; /* [year, quarter] */
  for (;;) { out.push([y, n]); if (y === 2025 && n === 3) break; n++; if (n > 4) { n = 1; y++; } }
  return out;
}
const min1File = (sym, y, n) => { const [a, b] = qWindow(y, n); return path.join(MIN1, sym, a + '_' + b + '.json.gz'); };
const bridgeFile = (sym) => path.join(BRIDGE, sym + '.json.gz');
const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
/* 2026-08 → today in one rollingoption MONTH window (Dhan serves only the last 60 days, MEASURED) */
const bridgeWindow = () => [ '2026-08-01', todayIst() ];

/** shift a YYYY-MM-DD by n days */
function shiftDays(d, n) { return new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10); }

/** 90-day [from,to] pieces of a window (the Dhan intraday 90-day limit, MEASURED 2026-10-24 19:2x) */
function piecesWindows(from, to) {
  const out = [];
  for (;;) {
    const b = shiftDays(from, 89);
    if (b >= to) { out.push([from, to]); break; }
    out.push([from, b]);
    from = nextDay(b);
  }
  return out;
}
function writeGzAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(obj)));
  fs.renameSync(tmp, file);
}
function compact(json) {
  const d = json && (json.data || json);
  const t = (d && d.timestamp) || [];
  return { bars: t.length, t, o: d.open || [], h: d.high || [], l: d.low || [], c: d.close || [], v: d.volume || [], oi: d.open_interest || d.oi || [] };
}
function nextDay(d) { return new Date(Date.parse(d + 'T00:00:00Z') + 86400e3).toISOString().slice(0, 10); }

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const MODE = args[0] || 'index';
const SYM = opt('--sym', null);
const ONLY = opt('--only', null);
const STOP_AT = opt('--stop-at', null);
const DRY = args.includes('--dry') || MODE === 'plan';
async function fetchQuarter(sym, y, n, stats) {
  const file = min1File(sym, y, n);
  if (fs.existsSync(file)) { stats.skipped++; return; }
  if (S.pastStopAt(STOP_AT)) { stats.stoppedAt = STOP_AT; return; }
  if (DRY) { stats.asked++; return; }
  stats.asked++;
  const [a, b] = qWindow(y, n);
  const askWin = (fa, fb, tag) => S.post('/v2/charts/intraday', { securityId: String(ID[sym]), exchangeSegment: 'IDX_I',
    instrument: 'INDEX', interval: '1', oi: false, fromDate: fa, toDate: nextDay(fb) }, { key: 's3|e8|min1|' + sym + '|' + tag, sym });
  let r = await askWin(a, b, y + '-Q' + n);
  if (r.ok) {
    const z = compact(r.json);
    writeGzAtomic(file, { sym, securityId: String(ID[sym]), from: a, to: b, interval: 1, fetchedAt: new Date().toISOString(), ...z });
    if (z.bars) { stats.ok++; stats.bars = (stats.bars || 0) + z.bars; } else stats.empty++;
    return;
  }
  /* the quarter ask is a 90-day-limit 400 -> re-ask in 90-day pieces, stored under each piece own
     [from,to] name (resume-safe; a stored piece is skipped on resume). The quarter file stays
     ABSENT - the pieces ARE the data. */
  if (r.status === 400 && /90 days/i.test(String(r.error))) {
    for (const [fa, fb] of piecesWindows(a, b)) {
      if (S.pastStopAt(STOP_AT)) { stats.stoppedAt = STOP_AT; return; }
      const pf = path.join(MIN1, sym, fa + '_' + fb + '.json.gz');
      if (fs.existsSync(pf)) { stats.skipped++; continue; }
      stats.asked++;
      const p = await askWin(fa, fb, y + '-Q' + n + '|' + fa);
      if (!p.ok) {
        if (p.status === 429 || p.rate) { console.log('  ' + sym + ' ' + fa + ' rate limit, back off 60 s'); await new Promise((w) => setTimeout(w, 60000)); }
        stats.failed++;
        console.log('  ' + sym + ' ' + y + '-Q' + n + ' piece ' + fa + ' FAILED ' + p.status + ' ' + String(p.error).slice(0, 100));
        break;
      }
      const z = compact(p.json);
      writeGzAtomic(pf, { sym, securityId: String(ID[sym]), from: fa, to: fb, interval: 1, fetchedAt: new Date().toISOString(), pieces: true, ...z });
      if (z.bars) { stats.ok++; stats.bars = (stats.bars || 0) + z.bars; } else stats.empty++;
    }
    return;
  }
  if (r.status === 429 || r.rate) { console.log('  ' + sym + ' ' + y + '-Q' + n + ' rate limit, back off 60 s'); await new Promise((w) => setTimeout(w, 60000)); }
  stats.failed++;
  console.log('  ' + sym + ' ' + y + '-Q' + n + ' FAILED ' + r.status + ' ' + String(r.error).slice(0, 120));
}

async function fetchBridge(sym, stats) {
  const file = bridgeFile(sym);
  if (fs.existsSync(file)) { stats.skipped++; return; }
  if (S.pastStopAt(STOP_AT)) { stats.stoppedAt = STOP_AT; return; }
  if (DRY) { stats.asked++; return; }
  stats.asked++;
  const [from, to] = bridgeWindow();
  const ask = (a, b) => S.post('/v2/charts/rollingoption', { exchangeSegment: sym === 'SENSEX' ? 'BSE_FNO' : 'NSE_FNO',
    interval: '1', securityId: String(ID[sym]), instrument: 'OPTIDX', expiryFlag: 'MONTH', expiryCode: 1,
    strike: 'ATM', drvOptionType: 'CALL', requiredData: ['open', 'high', 'low', 'close', 'iv', 'volume', 'oi', 'spot', 'strike'],
    fromDate: a, toDate: b }, { key: 's3|e8|bridge|' + sym, sym });
  let r = await ask(from, to);
  let z = null;
  if (!r.ok && (r.status === 504 || r.status === 400) && pieces(from, to, 3).length > 1) {
    const parts = [];
    for (const [a, b] of pieces(from, to, 3)) {
      const p = await ask(a, b);
      if (p.ok) { parts.push(sideOf(p.json, 'CE')); continue; }
      if ((p.status !== 504 && p.status !== 400) || a === b) { r = p; break; }
      for (const [c] of pieces(a, b, 1)) { const q = await ask(c, c); if (!q.ok) { r = q; break; } parts.push(sideOf(q.json, 'CE')); }
      if (!r.ok && r.status !== 200) break;
    }
    if (parts.length) z = parts.reduce((x, y) => joinSides(x, y));
  } else if (r.ok) z = sideOf(r.json, 'CE');
  if (!z) { stats.failed++; console.log('  ' + sym + ' bridge FAILED ' + r.status + ' ' + String(r.error).slice(0, 120)); return; }
  writeGzAtomic(file, { sym, from, to, fetchedAt: new Date().toISOString(), ...z });
  if (z.bars) { stats.ok++; stats.bars = (stats.bars || 0) + z.bars; } else stats.empty++;
}
async function main() {
  if (MODE === 'plan') { printPlan(); return; }
  if (MODE !== 'index' && MODE !== 'bridge') { console.log('usage: plan | index [--sym X] [--only quarterly|bridge] [--stop-at HH:MM] | bridge [--stop-at HH:MM]'); return; }
  S.init(MODE === 'index' ? 'e8-min1' : 'e8-bridge');
  const stats = { mode: MODE, dry: DRY, asked: 0, ok: 0, empty: 0, failed: 0, skipped: 0, bars: 0 };
  const syms = SYM ? [SYM] : Object.keys(ID);
  for (const sym of syms) {
    if (ONLY !== 'bridge') {
      for (const [y, n] of quartersOf(sym)) { if (S.pastStopAt(STOP_AT)) { stats.stoppedAt = STOP_AT; break; } await fetchQuarter(sym, y, n, stats); }
    }
    /* a single-symbol index chunk also asks that symbol bridge last (one extra call, same gate);
       the 5-symbol index mode does NOT mix bridge into the same chunk */
    if ((MODE === 'bridge' || (MODE === 'index' && ONLY === 'bridge')) || (MODE === 'index' && SYM && ONLY !== 'quarterly')) {
      if (S.pastStopAt(STOP_AT)) { stats.stoppedAt = STOP_AT; break; }
      await fetchBridge(sym, stats);
    }
  }
  if (stats.stoppedAt) console.log('STOP-AT ' + stats.stoppedAt + ' IST - resumes from the stored files next chunk');
  console.log('FINAL', JSON.stringify(stats));
}
function printPlan() {
  let tot = 0, stored = 0;
  for (const sym of Object.keys(ID)) {
    const qs = quartersOf(sym);
    const s = qs.filter(([y, n]) => fs.existsSync(min1File(sym, y, n))).length;
    tot += qs.length; stored += s;
    const [fa, fb] = qWindow(qs[0][0], qs[0][1]);
    const [la, lb] = qWindow(qs[qs.length - 1][0], qs[qs.length - 1][1]);
    console.log(sym + ': ' + qs.length + ' quarters (' + fa + ' → ' + lb + '), stored ' + s + '; bridge ' + (fs.existsSync(bridgeFile(sym)) ? 'stored' : '1 call'));
  }
  console.log('TOTAL: ' + tot + ' quarterly + ' + Object.keys(ID).length + ' bridge calls; stored so far ' + stored + ' (0 Dhan, plan)');
}
if (require.main === module) main().catch((e) => {
  if (e && (e.code === 'S3_STOP' || e.code === 'STOP')) { console.log('STOP:', e.message, '- resumes from the stored files next run'); return; }
  console.error(e); process.exitCode = 1;
});
module.exports = { ID, START, qWindow, quartersOf, min1File, bridgeFile, bridgeWindow, fetchQuarter, fetchBridge, piecesWindows, shiftDays };
