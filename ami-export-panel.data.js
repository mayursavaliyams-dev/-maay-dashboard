'use strict';
/*
 * ami-export-panel.data.js — pure (no-express) accessors for the AmiBroker EXPORT
 * panel (public/ami-export-panel.html). Everything here is READ-ONLY over the
 * folder AmiBroker's OWN AFL writes (Documents\ami_export):
 *   - signals.json   LIVE_DASHBOARD build v4 — the scored per-stock signal list
 *   - SYM.csv        per-stock 5-min OHLC bars (DateTime,Open,High,Low,Close,Volume,OpenInt)
 *
 * Nothing here calls Dhan, writes a file, or places an order. It only reads
 * what already sits on disk and says how fresh it is — a stale file is reported
 * as stale, never dressed up as live.
 */
const fs = require('fs');
const path = require('path');

const IST = 5.5 * 3600e3;

function exportDir() {
  return process.env.AMI_EXPORT_DIR
    || path.join(process.env.USERPROFILE || process.env.HOME || '', 'Documents', 'ami_export');
}

/* "2026-08-10 09:19:00" (IST, as AmiBroker writes it) -> epoch ms, or NaN */
function parseBarTime(s) {
  const t = String(s || '').trim();
  if (!t) return NaN;
  // "dd-mm-yyyy hh:mm:ss" (AmiBroker Windows date) or "yyyy-mm-dd hh:mm:ss"
  let m = /^(\d{2})[-/.](\d{2})[-/.](\d{4})\s+(\d{1,2}):(\d{2})/.exec(t);
  let iso;
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) iso = t.replace(' ', 'T');            // already yyyy-mm-dd
  else if (m) iso = `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}`;            // dd-mm-yyyy
  else iso = t;
  return Date.parse(iso + '+05:30');
}

function isoIST(ms) { return new Date(ms + IST).toISOString().slice(0, 16).replace('T', ' '); }

/** read + summarize signals.json (the LIVE_DASHBOARD export) */
function readSignals() {
  const file = path.join(exportDir(), 'signals.json');
  if (!fs.existsSync(file)) return { found: false, file };
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rows = Array.isArray(j.rows) ? j.rows : [];
  const dirCounts = { up: 0, down: 0, other: 0 };
  const stCounts = {}; const tfCounts = {};
  rows.forEach((r) => {
    dirCounts[r.d === 1 ? 'up' : r.d === -1 ? 'down' : 'other']++;
    stCounts[r.st] = (stCounts[r.st] || 0) + 1;
    tfCounts[r.tf] = (tfCounts[r.tf] || 0) + 1;
  });
  const mtimeMs = fs.statSync(file).mtimeMs;
  return {
    found: true, file, mtimeMs,
    updated: j.updated, build: j.build, chart: j.chart,
    listLen: j.list, skipped: j.skipped, rowCount: rows.length,
    dirCounts, stCounts, tfCounts, rows
  };
}

/** read one per-stock 5-min CSV -> sorted [tsMs,o,h,l,c,v] bars */
function readCandle(sym) {
  const safe = String(sym || '').toUpperCase().trim();
  const file = path.join(exportDir(), safe + '.csv');
  if (!fs.existsSync(file)) return { found: false, sym: safe, file };
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
  const bars = [];
  for (let i = 1; i < lines.length; i++) {          // skip the header line
    const p = lines[i].split(',');
    if (p.length < 5) continue;
    const ms = parseBarTime(p[0]);
    if (!isFinite(ms)) continue;
    bars.push([ms, +p[1] || 0, +p[2] || 0, +p[3] || 0, +p[4] || 0, +p[5] || 0]);
  }
  bars.sort((a, b) => a[0] - b[0]);
  const last = bars.length ? bars[bars.length - 1] : null;
  return {
    found: true, sym: safe, file, tf: '5m', mtimeMs: fs.statSync(file).mtimeMs,
    bars,
    meta: { first: bars.length ? isoIST(bars[0][0]) : null,
            last: last ? isoIST(last[0]) : null,
            rows: bars.length }
  };
}

/** count the per-stock CSVs in the export folder (cheap: one readdir, no reads) */
function csvCount() {
  try { return fs.readdirSync(exportDir()).filter((f) => /\.csv$/i.test(f)).length; }
  catch (_) { return 0; }
}

/** the N most-recently-touched per-stock CSVs (freshness of the folder itself) */
function recentCsv(n) {
  n = Math.min(50, n || 30);
  const dir = exportDir();
  try {
    const st = fs.readdirSync(dir)
      .filter((f) => /\.csv$/i.test(f))
      .map((f) => { try { return { sym: f.replace(/\.csv$/i, '').toUpperCase(), mtimeMs: fs.statSync(path.join(dir, f)).mtimeMs }; } catch (_) { return null; } })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, n)
      .map((x) => ({ sym: x.sym, mtimeMs: x.mtimeMs, iso: isoIST(x.mtimeMs), ageDays: +((Date.now() - x.mtimeMs) / 86400000).toFixed(1) }));
    return st;
  } catch (_) { return []; }
}

/* standard EMA over a numeric series. Returns an array of the same length with
   null for the first (period-1) slots (seeded with the SMA of the first `period`). */
function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (!values.length || !period || period < 1) return out;
  if (period === 1) { for (let i = 0; i < values.length; i++) out[i] = values[i]; return out; }
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i];
  seed /= period;
  out[period - 1] = seed;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) out[i] = values[i] * k + out[i - 1] * (1 - k);
  return out;
}

module.exports = { exportDir, parseBarTime, isoIST, readSignals, readCandle, csvCount, recentCsv, ema };
