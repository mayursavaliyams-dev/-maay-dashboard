'use strict';
/* ═══════════════════════════════════════════════════════════════════════════
   iv-snapshot — one row per (date, underlying) of ATM implied volatility at
   15:15 IST, for every F&O stock and NIFTY / BANKNIFTY / FINNIFTY /
   MIDCPNIFTY / SENSEX.                                  (Phase 0, 2026-10-09)

   ROW
     { date, underlying, kind, atmStrike, atmCeIv, atmPeIv, atmStraddle, spot,
       expiry, ivSource, snapAt, snapIst, source, reason }
     A value nobody observed is null — NEVER 0. An IV or price that is not a
     positive finite number is stored as null. When a whole row is null,
     `reason` says why (no record that day, no chain captured, ...).

   SOURCES — FILES ONLY, so a missed day can be rebuilt from that day's files
     stocks : data/stock-options/<day>.jsonl — the latest ok record per symbol
              at or before 15:15 IST (the sweep is ~42 min, so typically 14:50).
     index  : data/warehouse/L0_raw/chain/<INST>/<day>.jsonl, written by
              warehouse-capture.js every 300 s — the latest snapshot at or before
              15:15 IST, the ATM row of that snapshot.
              FINNIFTY and MIDCPNIFTY are not captured → null rows with the reason.
              T137 (measured 2026-10-13): the capture asks the bot's
              /api/options/chain, which serves NIFTY, BANKNIFTY and SENSEX only
              ("Unknown instrument" for FINNIFTY), so CAPTURE_INSTRUMENTS alone
              cannot add them.
     universe: data/stock-universe.json, rows with f === 1 (210 F&O stocks).

   STORE — data/iv-history/iv_history.jsonl (IV_HISTORY_FILE overrides).
     Unique key date|underlying. A key already present is kept as is, EXCEPT an
     all-null row, which a later run (or the Dhan backfill) may replace with
     observed values. Appends when only new keys arrive; an atomic rewrite
     (safe-write) when an all-null row is upgraded. Each run appends one line
     to data/iv-history/runs.jsonl with saved / failed / skipped counts.

   WHEN — server.js runs it once per trading day at or after 15:15 IST (and up
   to midnight, so a server started late still records the day from files).
   `node iv-snapshot.js --day YYYY-MM-DD` rebuilds any day the files still hold.
   ═══════════════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const IST_MS = 330 * 60000;
const INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'];
const CUTOFF_MIN = 15 * 60 + 15;
// T137: the instruments the bot's /api/options/chain serves (warehouse-capture asks that route)
const CHAIN_ROUTE_SERVES = ['NIFTY', 'BANKNIFTY', 'SENSEX'];

const P = {
  history: () => process.env.IV_HISTORY_FILE || path.join(ROOT, 'data', 'iv-history', 'iv_history.jsonl'),
  runs: () => path.join(path.dirname(P.history()), 'runs.jsonl'),
  stockDir: () => process.env.IV_STOCK_OPTIONS_DIR || path.join(ROOT, 'data', 'stock-options'),
  chainDir: () => process.env.IV_CHAIN_DIR || path.join(ROOT, 'data', 'warehouse', 'L0_raw', 'chain'),
  universe: () => process.env.IV_UNIVERSE_FILE || path.join(ROOT, 'data', 'stock-universe.json'),
};

/** A positive finite number, or null. 0, negatives, NaN, '' and undefined are all "not observed". */
const pos = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
const cutoffMs = (day) => Date.parse(`${day}T00:00:00Z`) - IST_MS + CUTOFF_MIN * 60000;
const istHHMM = (ms) => new Date(ms + IST_MS).toISOString().slice(11, 16);

function emptyRow(date, underlying, kind, reason) {
  return { date, underlying, kind, atmStrike: null, atmCeIv: null, atmPeIv: null, atmStraddle: null, spot: null, expiry: null, ivSource: null, snapAt: null, snapIst: null, source: null, reason };
}
const hasValues = (r) => !!r && [r.atmCeIv, r.atmPeIv, r.atmStraddle, r.spot].some((v) => v != null);

// T46: torn lines are counted and named, never silently skipped
function readLines(file) {
  let txt; try { txt = fs.readFileSync(file, 'utf8'); } catch (_) { return null; }
  const out = [];
  let bad = 0, lastBad = null;
  for (const l of txt.split('\n')) {
    if (!l.trim()) continue;
    try { out.push(JSON.parse(l)); }
    catch (e) { bad++; lastBad = path.basename(file) + ': ' + e.message; }
  }
  readLines.lastBadLine = lastBad;
  readLines.badLines = bad;
  return out;
}

function universe() {
  let j;
  try { j = require('./safe-write.js').readJsonSync(P.universe(), { fallback: null }); }
  catch (e) { console.warn('[iv-snapshot] universe unreadable (' + e.message + ') — no F&O symbols'); return []; }
  if (!j) return [];
  return (j.stocks || []).filter((r) => r && r.f === 1).map((r) => String(r.s).toUpperCase()).sort();
}

/** stock rows from data/stock-options/<day>.jsonl */
function stockRows(day, symbols = universe()) {
  const file = path.join(P.stockDir(), `${day}.jsonl`);
  const recs = readLines(file);
  const cut = cutoffMs(day);
  const latest = new Map();
  for (const r of recs || []) {
    if (!r || !r.ok || !r.symbol || !Number.isFinite(r.at) || r.at > cut) continue;
    const s = String(r.symbol).toUpperCase();
    const prev = latest.get(s);
    if (!prev || r.at > prev.at) latest.set(s, r);
  }
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  return symbols.map((sym) => {
    if (!recs) return emptyRow(day, sym, 'stock', `no ${rel}`);
    const r = latest.get(sym);
    if (!r) return emptyRow(day, sym, 'stock', `no ok record at or before 15:15 IST in ${rel}`);
    const ind = r.ind || {};
    const v = (k) => (ind[k] && 'v' in ind[k] ? ind[k].v : null);
    const ce = pos(v('atmCeLtp')), pe = pos(v('atmPeLtp'));
    const row = {
      date: day, underlying: sym, kind: 'stock',
      atmStrike: pos(v('atmStrike')), atmCeIv: r2(pos(v('atmIvCe'))), atmPeIv: r2(pos(v('atmIvPe'))),
      atmStraddle: ce != null && pe != null ? r2(ce + pe) : null,
      spot: pos(v('spot')), expiry: v('expiry') || null,
      ivSource: ind.atmIvCe && ind.atmIvCe.src ? `stock-options: ${ind.atmIvCe.src}` : 'stock-options',
      snapAt: new Date(r.at).toISOString(), snapIst: istHHMM(r.at), source: rel, reason: null,
    };
    if (!hasValues(row)) row.reason = 'record present but every ATM field was missing or non-positive';
    return row;
  });
}

function noCaptureReason(inst) {
  return CHAIN_ROUTE_SERVES.includes(inst)
    ? `no chain captured for ${inst} (warehouse-capture CAPTURE_INSTRUMENTS does not include it)`
    : `no chain captured for ${inst} (the bot's /api/options/chain serves NIFTY, BANKNIFTY and SENSEX only, so warehouse-capture cannot capture it)`;
}

/** index rows from the warehouse chain capture */
function indexRows(day, insts = INDICES) {
  const cut = cutoffMs(day);
  return insts.map((inst) => {
    const file = path.join(P.chainDir(), inst, `${day}.jsonl`);
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    const snaps = readLines(file);
    if (!snaps) return emptyRow(day, inst, 'index', fs.existsSync(path.join(P.chainDir(), inst)) ? `no chain file ${rel}` : noCaptureReason(inst));
    let best = null;
    for (const s of snaps) if (s && s.kind === 'chain' && Number.isFinite(s.ts) && s.ts <= cut && (!best || s.ts > best.ts)) best = s;
    if (!best) return emptyRow(day, inst, 'index', `no chain snapshot at or before 15:15 IST in ${rel}`);
    const atmK = pos(best.atm);
    const row0 = (best.strikes || []).find((x) => x && Number(x.k) === atmK);
    const ce = row0 && row0.ce, pe = row0 && row0.pe;
    const ceL = pos(ce && ce.ltp), peL = pos(pe && pe.ltp);
    const srcs = [ce && ce.ivSource, pe && pe.ivSource].filter(Boolean);
    const row = {
      date: day, underlying: inst, kind: 'index', atmStrike: atmK,
      atmCeIv: r2(pos(ce && ce.iv)), atmPeIv: r2(pos(pe && pe.iv)),
      atmStraddle: ceL != null && peL != null ? r2(ceL + peL) : null,
      spot: pos(best.spot), expiry: best.expiry || null,
      ivSource: srcs.length ? `chain(${best.source || '?'}): ${[...new Set(srcs)].join('/')}` : null,
      snapAt: new Date(best.ts).toISOString(), snapIst: istHHMM(best.ts), source: rel, reason: null,
    };
    if (!row0) row.reason = `ATM strike ${atmK} not in the snapshot's strikes`;
    else if (!hasValues(row)) row.reason = 'ATM row present but every field was missing or non-positive';
    return row;
  });
}

function loadHistory(file = P.history()) {
  const m = new Map();
  for (const r of readLines(file) || []) if (r && r.date && r.underlying) m.set(`${r.date}|${r.underlying}`, r);
  return m;
}

/** Merge rows into the store. Returns { added, upgraded, kept }. */
function store(rows, file = P.history()) {
  const have = loadHistory(file);
  const add = [], out = { added: 0, upgraded: 0, kept: 0 };
  let rewrite = false;
  for (const r of rows) {
    const k = `${r.date}|${r.underlying}`;
    const old = have.get(k);
    if (!old) { have.set(k, r); add.push(r); out.added++; }
    else if (!hasValues(old) && hasValues(r)) { have.set(k, r); rewrite = true; out.upgraded++; }
    else out.kept++;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (rewrite) {
    const all = [...have.values()].sort((a, b) => (a.date === b.date ? (a.underlying < b.underlying ? -1 : 1) : (a.date < b.date ? -1 : 1)));
    require('./safe-write.js').writeFileAtomicSync(file, all.map((r) => JSON.stringify(r)).join('\n') + '\n');
  } else if (add.length) {
    fs.appendFileSync(file, add.map((r) => JSON.stringify(r)).join('\n') + '\n');
  }
  return out;
}

/** Build and store one day. Never throws for missing data — that is a null row. */
function runForDay(day, { log = console, now = Date.now(), trigger = 'manual' } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) throw new Error(`bad day ${day}`);
  const rows = [...indexRows(day), ...stockRows(day)];
  const saved = rows.filter(hasValues).length;
  const failed = rows.length - saved;
  const st = store(rows);
  const run = {
    at: new Date(now).toISOString(), day, trigger, rows: rows.length, saved, failed,
    added: st.added, upgraded: st.upgraded, keptExisting: st.kept,
    indices: Object.fromEntries(rows.filter((r) => r.kind === 'index').map((r) => [r.underlying, hasValues(r) ? 'ok' : r.reason])),
    failedStocks: rows.filter((r) => r.kind === 'stock' && !hasValues(r)).map((r) => r.underlying).slice(0, 50),
  };
  try { fs.mkdirSync(path.dirname(P.runs()), { recursive: true }); fs.appendFileSync(P.runs(), JSON.stringify(run) + '\n'); }
  catch (e) { log?.warn?.(`[iv-snapshot] run log append failed: ${e.message}`); }
  log?.log?.(`[iv-snapshot] ${day}: ${rows.length} underlyings — saved ${saved}, failed (null) ${failed}; stored +${st.added} new, ${st.upgraded} upgraded, ${st.kept} already present`);
  return { ...run, rowsData: rows };
}

/** The in-server trigger: true when `now` is a trading day at/after 15:15 IST. */
function due(now = Date.now(), calendar = require('./market-calendar.js')) {
  const ist = new Date(now + IST_MS);
  const day = ist.toISOString().slice(0, 10);
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return { due: mins >= CUTOFF_MIN && calendar.isTradingDay(day), day };
}

module.exports = { runForDay, stockRows, indexRows, store, loadHistory, due, universe, pos, hasValues, INDICES, P, cutoffMs };

if (require.main === module) {
  const a = process.argv.slice(2);
  const i = a.indexOf('--day');
  const day = i >= 0 ? a[i + 1] : new Date(Date.now() + IST_MS).toISOString().slice(0, 10);
  const r = runForDay(day, { trigger: 'cli' });
  console.log(JSON.stringify({ day: r.day, rows: r.rows, saved: r.saved, failed: r.failed, added: r.added, upgraded: r.upgraded, indices: r.indices }, null, 2));
}
