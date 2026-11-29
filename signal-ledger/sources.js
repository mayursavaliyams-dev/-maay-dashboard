'use strict';
/* signal-ledger/sources.js — NON-INVASIVE adapters: read what each scanner already persisted, return unified signal rows.
   Owner 26-11-2026: "every scanner's alert — when did it first come, and how many were right".
   A row: { source, key, symbol, kind: 'stock'|'index', dir: +1|-1|0, at: epoch ms (the earliest moment the bot KNEW it),
            detail: short text, contract?: {sym,type,strike,expiry} }
   dir 0 = non-directional ("માહિતી", never scored). Nothing here calls a broker or edits a scanner. */
const fs = require('fs');
const path = require('path');

const IDX = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX', 'NIFTYNXT50']);
const kindOf = (s) => (IDX.has(String(s).toUpperCase()) ? 'index' : 'stock');
const readLines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) { return []; } };
const readJson = (f) => require('../safe-write').readJsonSync(f, { fallback: null });
const istHM = (ms) => new Date(ms + 330 * 60e3).toISOString().slice(11, 16);
const dayMs = (day, hh, mm) => Date.parse(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);

/* 1. ONE-SIDE scanner: data/continuous/<day>-alerts.jsonl (every STARTING/RUNNING decision, phone lane or screen only) */
function oneSide(dataDir, day) {
  return readLines(path.join(dataDir, 'continuous', `${day}-alerts.jsonl`))
    .filter((a) => a.type === 'alert' && a.symbol && (a.dir === 1 || a.dir === -1) && Number.isFinite(a.closeT))
    .map((a) => ({ source: 'ONE-SIDE', key: a.symbol, symbol: a.symbol, kind: kindOf(a.symbol), dir: a.dir,
      at: Number.isFinite(a.seenAt) ? a.seenAt : a.closeT, detail: `${a.state || ''}${a.lane ? ' · ' + a.lane : ' · screen'}${a.sent ? ' · sent' : ''}` }));
}

/* 2. EARLY 9:15: data/early915/<day>.jsonl — the 09:30 result rows WATCH CALL / WATCH PUT (signal known at 09:30) */
function early915(dataDir, day) {
  const out = [];
  for (const r of readLines(path.join(dataDir, 'early915', `${day}.jsonl`))) {
    if (r.type !== 'result' || !Array.isArray(r.rows)) continue;
    const at = Number.isFinite(Date.parse(r.at)) ? Math.max(Date.parse(r.at), dayMs(day, 9, 30)) : dayMs(day, 9, 30);
    for (const x of r.rows) {
      if (!x.symbol) continue;
      const watch = /CALL/.test(x.result || '') ? 1 : /PUT/.test(x.result || '') ? -1 : 0;
      if (watch) { out.push({ source: 'EARLY 9:15 WATCH', key: x.symbol, symbol: x.symbol, kind: kindOf(x.symbol), dir: watch, at, detail: x.result }); continue; }
      /* a candidate (all A-checks passed, side known) that ended WAIT: scored separately, at the minute it became a candidate */
      const side = x.side === 'UP' ? 1 : x.side === 'DOWN' ? -1 : 0;
      if (!x.candidate || !side) continue;
      const m = /^(\d{2}):(\d{2})$/.exec(String(x.firstCandidateAt || ''));
      const cAt = m ? dayMs(day, Number(m[1]), Number(m[2])) + 60e3 : at;   // the candidate minute's bar closes 1 min later
      out.push({ source: 'EARLY 9:15 candidate', key: x.symbol, symbol: x.symbol, kind: kindOf(x.symbol), dir: side, at: cAt, detail: `${x.result || 'WAIT'} · score ${x.score ?? '—'}` });
    }
  }
  return out;
}

/* 3. alerts-engine (the 2940-contract alerts): data/alerts-engine/alerts-<day>.jsonl — rows that were DELIVERED and carry a
   CALL/PUT side. Verified on the UNDERLYING (CALL → up) — option premium bars are not held for most contracts. */
function alertsEngine(dataDir, day) {
  const out = [];
  for (const a of readLines(path.join(dataDir, 'alerts-engine', `alerts-${day}.jsonl`))) {
    if (!a.contract || !a.contract.sym || !Array.isArray(a.delivered) || !a.delivered.length) continue;
    const side = a.fields && a.fields.side;
    const dir = side === 'CALL' ? 1 : side === 'PUT' ? -1 : 0;
    const c = a.contract;
    out.push({ source: `ALERT ${a.rule}`, key: `${c.sym}|${c.type || ''}|${c.strike || ''}|${c.expiry || ''}`, symbol: c.sym, kind: kindOf(c.sym), dir,
      at: a.at, detail: a.title || a.rule, contract: { sym: c.sym, type: c.type, strike: c.strike, expiry: c.expiry } });
  }
  return out;
}

/* 4. Stock Paper SuperTrend + EMA: the bot inbox keeps them (id "stock-paper-supertrend-ema:SYM:DAY:candleMs:UP|DOWN").
   Only what is still in the 500-row inbox can be read — older days are "ડેટા મળ્યો નથી", not invented. */
function supertrendEma(dataDir, day) {
  /* since 30-11 every delivered alert is also in the day log stock-paper-supertrend-log/<day>.jsonl (stock-paper-alerts.js);
     older days only in the inbox. Both are read, one row per alert id. */
  const out = [], seen = new Set();
  for (const a of readLines(path.join(dataDir, 'stock-paper-supertrend-log', `${day}.jsonl`))) {
    const at = Date.parse(a.at), p = typeof a.id === 'string' ? a.id.split(':') : [];
    if (p.length < 5 || p[2] !== day || !(a.dir === 1 || a.dir === -1) || !Number.isFinite(at) || seen.has(a.id)) continue;
    seen.add(a.id);
    out.push({ source: 'SUPERTREND+EMA', key: p[1], symbol: p[1], kind: kindOf(p[1]), dir: a.dir, at, detail: '3m SuperTrend(10,2)+EMA9/21' + (Number.isFinite(a.score) ? ' · score ' + a.score : '') });
  }
  const j = readJson(path.join(dataDir, 'alerts-inbox.json'));
  const rows = Array.isArray(j) ? j : (j && (j.items || j.rows)) || [];
  for (const a of rows) {
    if (a.kind !== 'stock-paper-supertrend-ema' || typeof a.id !== 'string') continue;
    const p = a.id.split(':');
    if (p.length < 5 || p[2] !== day || seen.has(a.id)) continue;
    seen.add(a.id);
    const dir = p[4] === 'UP' ? 1 : p[4] === 'DOWN' ? -1 : 0;
    const at = Date.parse(a.at);
    if (!dir || !Number.isFinite(at)) continue;
    out.push({ source: 'SUPERTREND+EMA', key: p[1], symbol: p[1], kind: kindOf(p[1]), dir, at, detail: '3m SuperTrend(10,2)+EMA9/21' });
  }
  return out;
}

/* 5. EMA 9/21 scanner: data/ema-scanner/cards-<day>.jsonl — one row per cross observation; signal time = that row's bar end
   (the bar the scanner had closed when it showed it). One signal per symbol|tf|cross bar (earliest observation). */
function emaScanner(dataDir, day) {
  const best = new Map();
  for (const r of readLines(path.join(dataDir, 'ema-scanner', `cards-${day}.jsonl`))) {
    if (!r.symbol || !(r.cross === 'UP' || r.cross === 'DOWN') || !Number.isFinite(r.barEnd) || !Number.isFinite(r.tf)) continue;
    const crossBar = r.barT - (Number(r.barsSinceCross) || 0) * r.tf * 60e3;
    const k = `${r.symbol}|${r.tf}|${crossBar}`;
    const prev = best.get(k);
    if (!prev || r.barEnd < prev.at) best.set(k, { source: `EMA 9/21 ${r.tf}m`, key: r.symbol, symbol: r.symbol, kind: r.kind === 'index' ? 'index' : kindOf(r.symbol),
      dir: r.cross === 'UP' ? 1 : -1, at: r.barEnd, detail: `${r.cross} · ${r.state || ''}${r.score != null ? ' · score ' + r.score : ''}` });
  }
  return [...best.values()];
}

/* 6. NEWS (28-11): data/dhan-news/*.jsonl — Dhan News with sentiment, bot-made indirect news (price move or headline) and
   owner-pasted news, on the 218 F&O stocks. at = when the bot FIRST had it (firstSeenAt); a pre-market item is scored from
   the 09:15 open (the scorecard enters on the first bar at/after the signal). Backfilled rows (firstSeenAt ≠ news day) skipped. */
function news(dataDir, day) {
  const dir = path.join(dataDir, 'dhan-news'); let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')); } catch (e) { if (e.code !== 'ENOENT') throw e; return []; }
  const out = [], seen = new Set();
  for (const f of files) for (const r of readLines(path.join(dir, f))) {
    if (!r.fno || !r.firstSeenAt || r.via === 'backfill' || seen.has(r.key)) continue;
    const at = Date.parse(r.firstSeenAt); if (!Number.isFinite(at) || new Date(at + 330 * 60e3).toISOString().slice(0, 10) !== day) continue;
    const dir1 = r.sentiment === 'positive' ? 1 : r.sentiment === 'negative' ? -1 : 0; if (!dir1) continue;
    seen.add(r.key);
    const src = r.via === 'owner-paste' ? 'NEWS paste' : r.via === 'bot-made' ? (String(r.subCategory || '').endsWith('-headline') ? 'NEWS 🧠 headline' : 'NEWS 🧠 indirect') : 'NEWS Dhan';
    out.push({ source: src, key: r.fno, symbol: r.fno, kind: kindOf(r.fno), dir: dir1, at, detail: String(r.headline || '').slice(0, 120) });
  }
  return out;
}

const ADAPTERS = { oneSide, early915, alertsEngine, supertrendEma, emaScanner, news };

/** every signal of one day, sorted by time */
function collect(dataDir, day, enabled) {
  const rows = [];
  for (const [name, fn] of Object.entries(ADAPTERS)) {
    if (enabled && enabled[name] === false) continue;
    try { rows.push(...fn(dataDir, day)); } catch (e) { collect.errors.push({ day, source: name, error: e.message }); if (collect.errors.length > 50) collect.errors.shift(); }   /* one broken source never hides the others */
  }
  return rows.filter((r) => Number.isFinite(r.at)).sort((a, b) => a.at - b.at);
}
collect.errors = [];

/** days that have at least one source file */
function heldDays(dataDir) {
  const s = new Set();
  const add = (dir, re) => { const p = path.join(dataDir, dir); if (!fs.existsSync(p)) return; for (const f of fs.readdirSync(p)) { const m = re.exec(f); if (m) s.add(m[1]); } };
  add('continuous', /^(\d{4}-\d{2}-\d{2})-alerts\.jsonl$/);
  add('early915', /^(\d{4}-\d{2}-\d{2})\.jsonl$/);
  add('alerts-engine', /^alerts-(\d{4}-\d{2}-\d{2})\.jsonl$/);
  add('ema-scanner', /^cards-(\d{4}-\d{2}-\d{2})\.jsonl$/);
  add('dhan-news', /^(?:made-)?(\d{4}-\d{2}-\d{2})\.jsonl$/);
  add('stock-paper-supertrend-log', /^(\d{4}-\d{2}-\d{2})\.jsonl$/);
  return [...s].sort();
}

module.exports = { collect, heldDays, ADAPTERS, kindOf, istHM, dayMs };
