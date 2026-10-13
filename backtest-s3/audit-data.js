#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/audit-data.js — data-quality audit of what the night chain has fetched so far (0 Dhan calls, read only).
 * Why: the T190 final run and the squeeze/H2 options re-run read these files as they are; a bad bar, a duplicate
 * minute with two prices, or an UNADJUSTED split (EMA/ATR state in core.js carries across days, data.js adjusts
 * nothing) would silently change trades. This measures it before the final run; it changes nothing.
 *   underlying  data-s3/min1/<SYM>/*.json.gz   (raw Dhan files, before data.js merges them)
 *   options     data-s3/ro1/<IDX>/*.json.gz    (rollingoption ATM±3 CE/PE)
 *   node backtest-s3/audit-data.js [--sym A,B] [--no-options] [--out reports/s3/data-quality-<day>.md]
 * Window = the files on disk when it runs (the chain may still be adding files; a file that cannot be read yet is
 * counted as `unreadable`, never as empty).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const CAL = require('./calendar-s3.js');
const ROOT = path.join(__dirname, '..');
const DS3 = path.join(ROOT, 'data-s3');
const IST_S = 19800;
const INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'];
const SESSION = [9 * 60 + 15, 15 * 60 + 29];   // first and last 1-min bar start, IST minutes
const SHORT_DAY = 300;                          // a normal session has 375 one-minute bars
const GAP_SUSPECT = 0.15;                       // |open ÷ previous close − 1| ≥ 15 % → suspected corporate action
const INTRA_JUMP = 0.10;                        // one-minute close-to-close move ≥ 10 %
const HOLE_DAYS = 7;                            // > 7 calendar days between sessions = missing data, not a weekend/holiday
/* price ratios of the usual splits / bonuses: 1:2 split 0.5, 1:5 0.2, 1:10 0.1, bonus 1:1 0.5, 1:2 0.667, 1:4 0.8, 3:1? 0.25 */
const STD_RATIOS = [0.1, 0.2, 0.25, 1 / 3, 0.5, 2 / 3, 0.8];

const istDate = (t) => new Date((t + IST_S) * 1000).toISOString().slice(0, 10);
const istMin = (t) => { const d = new Date((t + IST_S) * 1000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const fin = (x) => typeof x === 'number' && Number.isFinite(x);

/** nearest usual split/bonus ratio within 3 % (relative), else null */
function nearestStd(ratio) {
  let best = null;
  for (const r of STD_RATIOS) if (Math.abs(ratio / r - 1) <= 0.03 && (!best || Math.abs(ratio / r - 1) < Math.abs(ratio / best - 1))) best = r;
  return best === null ? null : Math.round(best * 1000) / 1000;
}

/** one bar's OHLC defects: 'nonPositive' | 'badOHLC' | null */
function barDefect(b) {
  if (![b.o, b.h, b.l, b.c].every(fin) || Math.min(b.o, b.h, b.l, b.c) <= 0) return 'nonPositive';
  if (b.h < Math.max(b.o, b.c) || b.l > Math.min(b.o, b.c) || b.h < b.l) return 'badOHLC';
  return null;
}

/**
 * Merge raw files the way data.js does (later file wins) but COUNT what merging hides: the same minute in two files
 * with a different close = conflict. files = [{ t[], o[], h[], l[], c[] }] in file-name order.
 */
function mergeRaw(files) {
  const byT = new Map(); let dup = 0, conflict = 0;
  for (const z of files) for (let i = 0; i < (z.t || []).length; i++) {
    const b = { t: z.t[i], o: z.o[i], h: z.h[i], l: z.l[i], c: z.c[i] };
    const old = byT.get(b.t);
    if (old) { dup++; if (old.c !== b.c) conflict++; }
    byT.set(b.t, b);
  }
  return { bars: [...byT.values()].sort((a, b) => a.t - b.t), dup, conflict };
}

/** audit sorted unique bars of one symbol → counts + the suspected corporate-action gaps */
function auditBars(bars) {
  const r = { bars: bars.length, days: 0, nonPositive: 0, badOHLC: 0, preOpen: 0, postClose: 0, shortDays: 0, intraJumps: 0, gaps: [], holes: [], weekend: [], first: null, last: null };
  let day = null, nDay = 0, prevC = null, prevDayC = null, dayFirst = null, dayLast = null;
  const hhmm = (t) => { const m = istMin(t); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  const closeDay = () => {
    if (day === null) return;
    r.days++; if (nDay < SHORT_DAY) r.shortDays++;
    if (CAL.isWeekend(day)) r.weekend.push({ date: day, bars: nDay, from: hhmm(dayFirst), to: hhmm(dayLast), mock: CAL.isMockSession(day) });
  };
  for (const b of bars) {
    const d = istDate(b.t);
    const bad = barDefect(b);
    if (bad) { r[bad]++; continue; }
    const m = istMin(b.t);
    if (m < SESSION[0]) r.preOpen++; else if (m > SESSION[1]) r.postClose++;
    if (d !== day) {
      closeDay();
      if (prevDayC !== null) {
        const ratio = b.o / prevDayC, calDays = Math.round((Date.parse(d) - Date.parse(day)) / 86400e3);
        if (calDays > HOLE_DAYS) r.holes.push({ from: day, to: d, calDays });
        /* mockPrev: the previous session is a weekend mock/test date (fake prices) → the ratio is not a corporate-action signal */
        if (Math.abs(ratio - 1) >= GAP_SUSPECT) r.gaps.push({ date: d, prevDate: day, calDays, hole: calDays > HOLE_DAYS, mockPrev: CAL.isMockSession(day), prevClose: prevDayC, open: b.o, ratio: Math.round(ratio * 10000) / 10000, std: nearestStd(ratio) });
      }
      day = d; nDay = 0; prevC = null; dayFirst = b.t;
      if (r.first === null) r.first = d;
    }
    nDay++; dayLast = b.t;
    if (prevC !== null && Math.abs(b.c / prevC - 1) >= INTRA_JUMP) r.intraJumps++;
    prevC = b.c; prevDayC = b.c; r.last = d;
  }
  closeDay();
  return r;
}

/** one rollingoption file → counts (strike/spot sanity: |strike − spot| ÷ spot > 5 % is not ATM±3) */
function auditOption(z) {
  const r = { bars: z.bars || 0, nonPositive: 0, badOHLC: 0, outOfSession: 0, dupT: 0, noSpot: 0, noStrike: 0, farStrike: 0 };
  const seen = new Set();
  for (let i = 0; i < (z.t || []).length; i++) {
    const b = { t: z.t[i], o: z.o[i], h: z.h[i], l: z.l[i], c: z.c[i] };
    if (seen.has(b.t)) r.dupT++; seen.add(b.t);
    const bad = barDefect(b); if (bad) r[bad]++;
    const m = istMin(b.t); if (m < SESSION[0] || m > SESSION[1]) r.outOfSession++;
    const s = z.spot && z.spot[i], k = z.strike && z.strike[i];
    if (!(fin(s) && s > 0)) r.noSpot++;
    if (!(fin(k) && k > 0)) r.noStrike++;
    if (fin(s) && s > 0 && fin(k) && k > 0 && Math.abs(k - s) / s > 0.05) r.farStrike++;
  }
  return r;
}

function readGz(f) { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString()); } catch (_) { return null; } }
const listGz = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.json.gz')).sort() : []);

function auditUnderlying(sym) {
  const dir = path.join(DS3, 'min1', sym);
  const files = []; let unreadable = 0, empty = 0;
  for (const f of listGz(dir)) { const z = readGz(path.join(dir, f)); if (!z) { unreadable++; continue; } if (!z.bars) { empty++; continue; } files.push(z); }
  const m = mergeRaw(files);
  return { sym, files: files.length + empty + unreadable, empty, unreadable, dup: m.dup, conflict: m.conflict, ...auditBars(m.bars) };
}

function auditOptions(idx) {
  const dir = path.join(DS3, 'ro1', idx);
  const tot = { idx, files: 0, empty: 0, unreadable: 0, bars: 0, nonPositive: 0, badOHLC: 0, outOfSession: 0, dupT: 0, noSpot: 0, noStrike: 0, farStrike: 0 };
  for (const f of listGz(dir)) {
    tot.files++;
    const z = readGz(path.join(dir, f)); if (!z) { tot.unreadable++; continue; } if (!z.bars) { tot.empty++; continue; }
    const r = auditOption(z); for (const k of Object.keys(r)) tot[k] += r[k];
  }
  return tot;
}

const pct = (a, b) => (b ? `${(Math.round((a / b) * 10000) / 100).toFixed(2)} %` : '—');
const fmt = (x) => Number(x).toLocaleString('en-IN');

function report(und, opts, at) {
  const L = [];
  L.push(`# S3 data-quality audit — ${at} IST`, '');
  L.push('Window: the files in data-s3/min1 and data-s3/ro1 at the time above (the night chain is still adding files; a file it is writing counts as `unreadable`). 0 Dhan calls. Nothing is changed or excluded by this audit.', '');
  L.push(`Checks: bar with a price ≤ 0 or missing; OHLC broken (high < max(open, close), low > min(open, close)); bar start outside 09:15–15:29 IST; day with < ${SHORT_DAY} one-minute bars; one-minute move ≥ ${INTRA_JUMP * 100} %; the same minute in two raw files (conflict = different close); overnight gap ≥ ${GAP_SUSPECT * 100} % (open ÷ previous close), marked with the nearest usual split/bonus ratio within 3 %.`, '');
  const T = und.reduce((a, r) => { for (const k of ['files', 'empty', 'unreadable', 'bars', 'days', 'nonPositive', 'badOHLC', 'preOpen', 'postClose', 'shortDays', 'intraJumps', 'dup', 'conflict']) a[k] = (a[k] || 0) + r[k]; const og = r.gaps.filter((g) => !g.hole); a.gaps += og.length; a.std += og.filter((g) => g.std !== null).length; a.holes += r.holes.length; if (r.holes.length) a.holeSyms++; return a; }, { gaps: 0, std: 0, holes: 0, holeSyms: 0 });
  L.push('## Underlying 1-min (raw files)', '');
  L.push(`Symbols ${und.length} · files ${fmt(T.files || 0)} (empty ${fmt(T.empty || 0)}, unreadable ${fmt(T.unreadable || 0)}) · bars ${fmt(T.bars || 0)} · sessions ${fmt(T.days || 0)}`, '');
  L.push('| Check | Count | Share |', '|---|---|---|');
  L.push(`| price ≤ 0 / missing | ${fmt(T.nonPositive || 0)} | ${pct(T.nonPositive || 0, T.bars)} of bars |`);
  L.push(`| OHLC broken | ${fmt(T.badOHLC || 0)} | ${pct(T.badOHLC || 0, T.bars)} of bars |`);
  L.push(`| before 09:15 | ${fmt(T.preOpen || 0)} | ${pct(T.preOpen || 0, T.bars)} of bars |`);
  L.push(`| after 15:29 | ${fmt(T.postClose || 0)} | ${pct(T.postClose || 0, T.bars)} of bars |`);
  L.push(`| one-minute move ≥ ${INTRA_JUMP * 100} % | ${fmt(T.intraJumps || 0)} | ${pct(T.intraJumps || 0, T.bars)} of bars |`);
  L.push(`| short session (< ${SHORT_DAY} bars) | ${fmt(T.shortDays || 0)} | ${pct(T.shortDays || 0, T.days)} of sessions |`);
  L.push(`| same minute in 2 files | ${fmt(T.dup || 0)} | conflicts (different close) ${fmt(T.conflict || 0)} |`);
  L.push(`| overnight gap ≥ ${GAP_SUSPECT * 100} % (sessions ≤ ${HOLE_DAYS} days apart) | ${fmt(T.gaps)} | at a usual split/bonus ratio: ${fmt(T.std)} |`);
  L.push(`| data hole (> ${HOLE_DAYS} calendar days between sessions) | ${fmt(T.holes)} | in ${fmt(T.holeSyms)} symbols |`, '');
  L.push('Bars after 15:29: every consumer drops them — core.js buckets only 09:15–15:29; bt-squeeze-60d routeCandles gives 75 five-minute candles a day (checked with 405 minutes in); squeeze.js outcome / h2Events read minutes ≤ 15:29. MEASURED: squeeze study A re-run with those bars removed = identical n, PF, random percentile and DSR for all 4 rows (data-s3/out/squeeze-A-2026-10-13-session).', '');
  const gaps = und.flatMap((r) => r.gaps.filter((g) => !g.hole).map((g) => ({ sym: r.sym, ...g })));
  const holes = und.flatMap((r) => r.holes.map((h) => ({ sym: r.sym, ...h })));
  L.push(`### Overnight gaps ≥ ${GAP_SUSPECT * 100} % (${gaps.length})`, '');
  L.push('A gap at a usual ratio is most likely an UNADJUSTED split/bonus: price is not adjusted (data.js), and core.js carries EMA 9…200 and ATR across days, so that day and the next ~1–2 sessions see EMAs far from price. Other gaps can be real (results, events). A previous session marked (MOCK) is a weekend mock/test date with fake prices — that gap says nothing about a corporate action.', '');
  if (gaps.length) {
    L.push('| Symbol | Date | Previous session | Prev close | Open | Ratio | Usual ratio |', '|---|---|---|---|---|---|---|');
    for (const g of gaps) L.push(`| ${g.sym} | ${g.date} | ${g.prevDate}${g.mockPrev ? ' (MOCK)' : ''} | ${g.prevClose} | ${g.open} | ${g.ratio} | ${g.std === null ? '—' : g.std} |`);
    L.push('');
  }
  L.push(`### Data holes > ${HOLE_DAYS} calendar days (${holes.length})`, '');
  L.push('Missing windows inside the range of a symbol (the chain may still be filling them, or Dhan returned empty). A price jump across a hole is NOT a split signal and is not listed above.', '');
  if (holes.length) {
    L.push('| Symbol | Last session before | First session after | Calendar days |', '|---|---|---|---|');
    for (const h of holes) L.push(`| ${h.sym} | ${h.from} | ${h.to} | ${h.calDays} |`);
    L.push('');
  }
  const wk = new Map();
  for (const r of und) for (const w of r.weekend) { if (!wk.has(w.date)) wk.set(w.date, { mock: w.mock, syms: 0, hours: new Set() }); const e = wk.get(w.date); e.syms++; e.hours.add(`${w.from}–${w.to}`); }
  const wDates = [...wk.keys()].sort(), nMock = wDates.filter((d) => wk.get(d).mock).length;
  L.push(`### Weekend sessions (${wDates.length} dates: ${nMock} mock / test, ${wDates.length - nMock} real)`, '');
  L.push('Real = a listed exchange special session (backtest-s3/calendar-s3.js: Budget days, DR-site sessions, Muhurat); every other weekend date is MOCK / test data (odd hours, prices that do not join the sessions around them). The frozen runs keep them; `S3_DROP_MOCK=1` drops them (sensitivity).', '');
  if (wDates.length) {
    L.push('| Date | Day | Kind | Symbols | Hours seen (first–last bar) |', '|---|---|---|---|---|');
    for (const d of wDates) { const e = wk.get(d); const hrs = [...e.hours]; L.push(`| ${d} | ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${d}T00:00:00Z`).getUTCDay()]} | ${e.mock ? 'MOCK' : `real — ${CAL.REAL_WEEKEND.get(d)}`} | ${e.syms} | ${hrs.slice(0, 3).join(', ')}${hrs.length > 3 ? ` (+${hrs.length - 3})` : ''} |`); }
    L.push('');
  }
  L.push('### Per symbol', '', '| Symbol | First | Last | Sessions | Bars | Short sessions | After 15:29 | Broken OHLC | Conflicts | Gaps ≥ 15 % | Holes |', '|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of und) L.push(`| ${r.sym} | ${r.first || '—'} | ${r.last || '—'} | ${fmt(r.days)} | ${fmt(r.bars)} | ${fmt(r.shortDays)} | ${fmt(r.postClose)} | ${fmt(r.badOHLC + r.nonPositive)} | ${fmt(r.conflict)} | ${r.gaps.filter((g) => !g.hole).length} | ${r.holes.length} |`);
  L.push('');
  if (opts) {
    L.push('## Index options 1-min (rollingoption ATM±3, raw files)', '');
    L.push('| Index | Files | Empty | Unreadable | Bars | Price ≤ 0 | Broken OHLC | Outside session | Dup minute | No spot | No strike | Strike > 5 % from spot |', '|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const o of opts) L.push(`| ${o.idx} | ${fmt(o.files)} | ${fmt(o.empty)} | ${fmt(o.unreadable)} | ${fmt(o.bars)} | ${fmt(o.nonPositive)} | ${fmt(o.badOHLC)} | ${fmt(o.outOfSession)} | ${fmt(o.dupT)} | ${fmt(o.noSpot)} | ${fmt(o.noStrike)} | ${fmt(o.farStrike)} |`);
    L.push('');
  }
  return L.join('\n');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const at = new Date(Date.now() + IST_S * 1000).toISOString().slice(0, 16).replace('T', ' ');
  const syms = opt('--sym', null) ? opt('--sym').split(',') : fs.readdirSync(path.join(DS3, 'min1')).filter((x) => fs.statSync(path.join(DS3, 'min1', x)).isDirectory()).sort();
  const und = [];
  for (const s of syms) { const r = auditUnderlying(s); und.push(r); process.stdout.write(`${s} ${r.bars} bars, gaps ${r.gaps.length}\n`); }
  const opts = args.includes('--no-options') ? null : (fs.existsSync(path.join(DS3, 'ro1')) ? fs.readdirSync(path.join(DS3, 'ro1')).filter((x) => INDICES.includes(x)).sort().map(auditOptions) : []);
  const out = opt('--out', path.join('reports', 's3', `data-quality-${at.slice(0, 10)}.md`));
  fs.writeFileSync(path.join(ROOT, out), report(und, opts, at) + '\n');
  fs.writeFileSync(path.join(ROOT, out.replace(/\.md$/, '.json')), JSON.stringify({ at, und, opts }, null, 1));
  console.log(`wrote ${out}`);
}

module.exports = { auditBars, auditOption, mergeRaw, barDefect, nearestStd, report };
