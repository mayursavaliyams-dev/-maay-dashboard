#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/audit-options.js — T241: data-quality audit of the COMPLETE index-option 1-min set
 * (data-s3/ro1/<IDX>/<CE|PE>_<off>_<from>_<to>.json.gz, 4,718 files; written by fetch-options.js).
 *
 * Checks (0 Dhan calls, read only, nothing is changed or excluded):
 *   1. order      — minutes strictly increasing inside a file (a stitched 504 file is several answers joined)
 *   2. day cover  — every underlying index session inside the window (data-s3/min1, the same sessions the studies
 *                   use; weekend mock dates left out) has ≥ 1 option bar; a missing day is listed; split (stitched)
 *                   files vs whole-window files compared
 *   3. pieces     — a stitched file's `split` pieces are consecutive and cover from → to (weekend-only pieces skipped)
 *   4. empty      — an empty answer before the series' first bar on Dhan (per index, all files) is expected; an empty
 *                   answer after it is a HOLE and is listed
 *   5. foreign    — option bars on a date with no underlying session (listed)
 *
 *   node backtest-s3/audit-options.js [--out reports/s3/options-audit-<day>.md]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const D = require('./data.js');
const CAL = require('./calendar-s3.js');

const ROOT = path.join(__dirname, '..');
const RO1 = path.join(ROOT, 'data-s3', 'ro1');
const IST_S = 19800;
const istDate = (tSec) => new Date((tSec + IST_S) * 1000).toISOString().slice(0, 10);
const NAME = /^(CE|PE)_(-?\d)_(\d{4}-\d\d-\d\d)_(\d{4}-\d\d-\d\d)\.json\.gz$/;

/** file name → task fields, or null */
function parseName(f) { const m = NAME.exec(f); return m ? { type: m[1], off: Number(m[2]), from: m[3], to: m[4] } : null; }

/** `split` pieces cover from → to with no gap or overlap (a skipped piece may only hold Saturday/Sunday); pure */
function piecesCover(split, from, to) {
  const day = 86400e3, wd = (ms) => new Date(ms).getUTCDay();
  let next = Date.parse(from);
  for (const [a, b] of split) {
    const A = Date.parse(a), B = Date.parse(b);
    if (A < next || B < A) return false;
    for (let x = next; x < A; x += day) if (wd(x) !== 0 && wd(x) !== 6) return false;
    next = B + day;
  }
  for (let x = next; x <= Date.parse(to); x += day) if (wd(x) !== 0 && wd(x) !== 6) return false;
  return true;
}

/**
 * one non-empty file → { bars, backwards, dupT, days, missing[], foreign[], minBarsDay }; pure.
 * sessions = sorted underlying session dates (mock weekends already out); start = the series' first option date.
 */
function auditFile(z, from, to, sessions, start) {
  /* a session on or after the fetch day may not have existed yet when the window was asked */
  if (z.fetchedAt) { const f = new Date(Date.parse(z.fetchedAt) + IST_S * 1000 - 86400e3).toISOString().slice(0, 10); if (f < to) to = f; }
  const r = { bars: z.t.length, backwards: 0, dupT: 0, days: 0, missing: [], foreign: [], minBarsDay: null };
  const per = new Map();
  for (let i = 0; i < z.t.length; i++) {
    if (i && z.t[i] === z.t[i - 1]) r.dupT++; else if (i && z.t[i] < z.t[i - 1]) r.backwards++;
    const d = istDate(z.t[i]); per.set(d, (per.get(d) || 0) + 1);
  }
  const ses = new Set(sessions);
  r.days = per.size;
  for (const [d, k] of per) { if (!ses.has(d) && !CAL.isMockSession(d)) r.foreign.push(d); if (r.minBarsDay === null || k < r.minBarsDay) r.minBarsDay = k; }
  const lo = from > start ? from : start;
  r.expected = 0;
  for (const d of sessions) if (d >= lo && d <= to) { r.expected++; if (!per.has(d)) r.missing.push(d); }
  return r;
}

function readGz(f) { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString()); } catch (_) { return null; } }

function auditIndex(idx) {
  const dir = path.join(RO1, idx);
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.json.gz')).sort() : [];
  const sessions = [...D.minutes(idx).days.keys()].filter((d) => !CAL.isMockSession(d)).sort();
  const loaded = [];
  const tot = { idx, files: files.length, unreadable: 0, badName: 0, empty: 0, nonEmpty: 0, split: 0, bars: 0, backwards: 0, dupT: 0, badPieces: [], missing: { whole: 0, split: 0 }, expectedDays: { whole: 0, split: 0 }, missingRows: [], foreign: [], holes: [], emptyBefore: 0, start: null };
  for (const f of files) {
    const nm = parseName(f); if (!nm) { tot.badName++; continue; }
    const z = readGz(path.join(dir, f)); if (!z) { tot.unreadable++; continue; }
    loaded.push({ f, nm, z });
    if (z.bars && z.t.length) { const d0 = istDate(z.t[0]); if (!tot.start || d0 < tot.start) tot.start = d0; }
  }
  for (const { f, nm, z } of loaded) {
    if (!z.bars) {
      tot.empty++;
      /* expected: the whole window ends before the series' first bar on Dhan (or no bar at all for this index) */
      if (!tot.start || nm.to < tot.start) tot.emptyBefore++; else tot.holes.push({ f, ...nm });
      continue;
    }
    tot.nonEmpty++; tot.bars += z.t.length;
    const kind = z.split ? 'split' : 'whole';
    if (z.split) { tot.split++; if (!piecesCover(z.split, nm.from, nm.to)) tot.badPieces.push(f); }
    const r = auditFile(z, nm.from, nm.to, sessions, tot.start);
    tot.backwards += r.backwards; tot.dupT += r.dupT;
    tot.expectedDays[kind] += r.expected;
    tot.missing[kind] += r.missing.length;
    for (const d of r.missing) tot.missingRows.push({ f, kind, d });
    for (const d of r.foreign) tot.foreign.push({ f, d });
  }
  return tot;
}

const fmt = (x) => Number(x).toLocaleString('en-IN');
const pct = (a, b) => (b ? `${(Math.round((a / b) * 10000) / 100).toFixed(2)} %` : '—');

function report(all, at) {
  const L = [];
  L.push(`# S3 — index option 1-min audit (T241) — ${at} IST`, '');
  L.push('Window: every file in data-s3/ro1 at the time above (the set is complete since 2026-10-14 19:55, fetch-options dry re-run asks 0 new). Underlying sessions = data-s3/min1 + bt-data index 1-min (data.js minutes), weekend mock/test dates left out. 0 Dhan calls. Nothing is changed or excluded.', '');
  L.push('Checks: minutes strictly increasing in a file; every underlying session inside a file window (from the series\' first option bar on) has ≥ 1 option bar; stitched (504 split) pieces consecutive and covering the window; empty answers only before the series\' first bar; option bars on a date with no underlying session.', '');
  L.push('| Index | Files | Empty (before series / HOLE) | Stitched | Bars | Out of order / dup minute | Bad pieces | Missing days whole files | Missing days stitched files | Foreign dates | First option bar |', '|---|---|---|---|---|---|---|---|---|---|---|');
  for (const t of all) {
    L.push(`| ${t.idx} | ${fmt(t.files)} | ${fmt(t.empty)} (${fmt(t.emptyBefore)} / ${fmt(t.holes.length)}) | ${fmt(t.split)} | ${fmt(t.bars)} | ${fmt(t.backwards)} / ${fmt(t.dupT)} | ${t.badPieces.length} | ${fmt(t.missing.whole)} of ${fmt(t.expectedDays.whole)} (${pct(t.missing.whole, t.expectedDays.whole)}) | ${fmt(t.missing.split)} of ${fmt(t.expectedDays.split)} (${pct(t.missing.split, t.expectedDays.split)}) | ${t.foreign.length} | ${t.start || '—'} |`);
  }
  L.push('');
  const holes = all.flatMap((t) => t.holes.map((h) => ({ idx: t.idx, ...h })));
  L.push(`## Empty answers after the series started (${holes.length})`, '');
  if (holes.length) { L.push('| Index | Type | Offset | From | To |', '|---|---|---|---|---|'); for (const h of holes) L.push(`| ${h.idx} | ${h.type} | ${h.off} | ${h.from} | ${h.to} |`); L.push(''); }
  const miss = all.flatMap((t) => t.missingRows.map((m) => ({ idx: t.idx, ...m })));
  const byDay = new Map();
  for (const m of miss) { const k = `${m.idx} ${m.d}`; if (!byDay.has(k)) byDay.set(k, { idx: m.idx, d: m.d, files: 0, split: 0 }); const e = byDay.get(k); e.files++; if (m.kind === 'split') e.split++; }
  const rows = [...byDay.values()].sort((a, b) => (a.idx < b.idx ? -1 : a.idx > b.idx ? 1 : a.d < b.d ? -1 : 1));
  L.push(`## Sessions with a missing option day (${rows.length} index-days, ${miss.length} file-days)`, '');
  L.push('Files = how many of the 14 ATM±3 CE/PE series lack that day (14 = Dhan has no option data for the whole day; 1–2 = a single strike).', '');
  if (rows.length) { L.push('| Index | Session | Files missing it | of them stitched |', '|---|---|---|---|'); for (const r of rows.slice(0, 200)) L.push(`| ${r.idx} | ${r.d} | ${r.files} | ${r.split} |`); if (rows.length > 200) L.push(`| … | ${rows.length - 200} more in the .json | | |`); L.push(''); }
  const foreign = all.flatMap((t) => t.foreign.map((x) => ({ idx: t.idx, ...x })));
  L.push(`## Option bars on a date with no underlying session (${foreign.length})`, '');
  if (foreign.length) { const s = new Map(); for (const x of foreign) { const k = `${x.idx} ${x.d}`; s.set(k, (s.get(k) || 0) + 1); } L.push('| Index session | Files |', '|---|---|'); for (const [k, v] of s) L.push(`| ${k} | ${v} |`); L.push(''); }
  const bad = all.flatMap((t) => t.badPieces.map((f) => `${t.idx}/${f}`));
  L.push(`## Stitched files whose pieces do not cover the window (${bad.length})`, '', bad.length ? bad.map((x) => `- ${x}`).join('\n') : 'none', '');
  return L.join('\n');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const at = new Date(Date.now() + IST_S * 1000).toISOString().slice(0, 16).replace('T', ' ');
  const all = [];
  for (const idx of D.INDICES) { const t = auditIndex(idx); all.push(t); console.log(`${idx}: files ${t.files}, empty ${t.empty} (holes ${t.holes.length}), stitched ${t.split}, missing whole ${t.missing.whole}/${t.expectedDays.whole} stitched ${t.missing.split}/${t.expectedDays.split}, order ${t.backwards}/${t.dupT}, badPieces ${t.badPieces.length}, foreign ${t.foreign.length}`); }
  const out = opt('--out', path.join('reports', 's3', `options-audit-${at.slice(0, 10)}.md`));
  fs.writeFileSync(path.join(ROOT, out), report(all, at) + '\n');
  fs.writeFileSync(path.join(ROOT, out.replace(/\.md$/, '.json')), JSON.stringify({ at, all }, null, 1));
  console.log(`wrote ${out}`);
}
module.exports = { parseName, piecesCover, auditFile, report };
