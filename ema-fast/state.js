'use strict';
// STEP 3b state file (pure + small file I/O, INFO_ONLY): data/ema-state/<date>.json
// 15:35 save of last CLOSED EMA9/EMA21 per stock x timeframe; 09:00 load seeds the tracker (no warm-up fetch).
const fs = require('fs');
const path = require('path');
const { Ema } = require('../vendor/oneside-kit/lib/ema');
const { writeJsonSync, readJsonSync } = require('../safe-write');

const DEFAULT_DIR = path.join(__dirname, '..', 'data', 'ema-state');
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const safeDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d));

// closes: [number...] closed-bar closes oldest first (official REST candles). Returns row or null (too short).
function rowFromCloses(sym, tf, closes, { fast = 9, slow = 21 } = {}) {
  const c = (closes || []).filter(isNum);
  if (c.length < slow) return null;               // not enough history -> no state, never a guess
  const f = new Ema(fast), s = new Ema(slow);
  for (const x of c) { f.update(x); s.update(x); }
  return { sym, tf, ema9: f.value, ema21: s.value, bars: c.length, lastClose: c[c.length - 1] };
}
function build(date, rows) {
  if (!safeDate(date)) throw new Error('bad date');
  return { date, version: 1, builtAt: new Date().toISOString(), rows: (rows || []).filter(Boolean) };
}
function file(date, dir = DEFAULT_DIR) { if (!safeDate(date)) throw new Error('bad date'); return path.join(dir, `${date}.json`); }
function save(date, rows, dir = DEFAULT_DIR) {
  const doc = build(date, rows);
  fs.mkdirSync(dir, { recursive: true });
  const f = file(date, dir);
  writeJsonSync(f, doc);                           // atomic (safe-write); never leaves a half file
  return { file: f, rows: doc.rows.length };
}
// newest state file strictly BEFORE `beforeDate` (stale state is labelled by its date, never silently reused)
function loadLatest(beforeDate, dir = DEFAULT_DIR) {
  if (!safeDate(beforeDate) || !fs.existsSync(dir)) return null;
  const names = fs.readdirSync(dir).filter((n) => /^\d{4}-\d{2}-\d{2}\.json$/.test(n) && n.slice(0, 10) < beforeDate).sort();
  for (let i = names.length - 1; i >= 0; i--) {
    try {
      const d = readJsonSync(path.join(dir, names[i]), { fallback: null });
      if (d && d.version === 1 && Array.isArray(d.rows)) return d;
    } catch (_) { /* corrupt file: try the previous one */ }
  }
  return null;
}
function seedTracker(tracker, doc) {
  let n = 0;
  if (!doc) return { seeded: 0, stateDate: null };
  for (const r of doc.rows) if (r && isNum(r.ema9) && isNum(r.ema21)) { tracker.seed(r.sym, r.tf, r.ema9, r.ema21); n++; }
  return { seeded: n, stateDate: doc.date };
}
module.exports = { rowFromCloses, build, save, loadLatest, seedTracker, DEFAULT_DIR };
