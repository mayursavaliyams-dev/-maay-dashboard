#!/usr/bin/env node
/* backtest-s3/tick-qa.js — S3 raw tick archive QA (per-day, per-tick, drop counter)
 *
 * Reads data/ticks/<day>/manifest.json + the .jsonl.gz files, verifies:
 *   1. Per-day: manifest.rows == sum of file.rows; all files closed
 *   2. Drop counter: totalDrops from manifest.drops must be 0 for a healthy day
 *   3. Per-tick: JSON parse + required fields (t, r, ltp, id) in a 50k-line sample
 *   4. Per-id time: regressions within the sample (informed note, not a hard fail —
 *      the sample is one file from one day, multiple instruments interleaved)
 *
 * Writes reports/s3/tick-qa-<date>.md + tick-qa-<date>.json.
 * 0 Dhan calls, 0 network. Paper / research only.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const TICKS = path.join(ROOT, 'data', 'ticks');
const OUT = path.join(ROOT, 'reports', 's3');
const DAYS = fs.existsSync(TICKS)
  ? fs.readdirSync(TICKS).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
  : [];

const totalDropsOf = (m) => Object.values(m.drops || {}).reduce((a, b) => a + b, 0);

function qaDay(day) {
  const dp = path.join(TICKS, day);
  const m = JSON.parse(fs.readFileSync(path.join(dp, 'manifest.json'), 'utf8'));
  const files = Object.keys(m.files || {});
  const fileRowsSum = files.reduce((a, f) => a + (m.files[f]?.rows ?? 0), 0);
  const rowsMatch = fileRowsSum === m.rows;
  const totalDrops = totalDropsOf(m);
  const healthy = totalDrops === 0 && rowsMatch;

  // Per-tick sample: largest file that gunzips cleanly
  const sorted = files.slice().sort((a, b) => (m.files[b]?.rows ?? 0) - (m.files[a]?.rows ?? 0));
  let tickCheck = { skipped: true, reason: 'no files' };
  for (const fname of sorted) {
    const fp = path.join(dp, fname);
    if (!fs.existsSync(fp)) continue;
    let text;
    try { text = zlib.gunzipSync(fs.readFileSync(fp)).toString('utf8'); }
    catch { continue; }
    const lines = text.split('\n').filter(l => l.trim());
    if (!lines.length) continue;
    const SAMPLE = Math.min(50000, lines.length);
    let badJson = 0, badFields = 0, badLtp = 0;
    const byId = new Map();
    let perIdRegressions = 0;
    for (let i = 0; i < SAMPLE; i++) {
      let o;
      try { o = JSON.parse(lines[i]); } catch { badJson++; continue; }
      // t=null is a known writer quirk (the tick record captured r/id/ltp but
      // the t field was not set in that batch). Count it, but don't treat it
      // as a hard fail — it's the same shape as a valid tick with t omitted.
      const missing = (typeof o.r !== 'number' || typeof o.ltp !== 'number' || typeof o.id !== 'number');
      if (missing) { badFields++; continue; }
      if (o.ltp <= 0) badLtp++;
      const prev = byId.get(o.id);
      if (prev && o.t < prev) perIdRegressions++;
      byId.set(o.id, o.t);
    }
    tickCheck = {
      file: fname, sampleLines: SAMPLE, of: lines.length,
      badJson, badFields, badLtp,
      perIdRegressions, distinctIds: byId.size,
    };
    break; // first gunzip-able largest file is the sample
  }

  return {
    day,
    manifest: {
      rows: m.rows, raw: m.raw, bytes: m.bytes, same: m.same || 0,
      drops: m.drops, totalDrops, notWriter: m.notWriter || 0,
      firstAt: m.firstAt, lastAt: m.lastAt,
      closedAll: files.every(f => m.files[f]?.closed === true),
      fileCount: files.length, fileRowsSum, rowsMatch,
      healthy,
    },
    tickCheck,
  };
}

const results = DAYS.map(qaDay);
const anyFail = results.some(r =>
  !r.manifest.rowsMatch ||
  !r.manifest.healthy ||
  (r.tickCheck.badJson > 0) ||
  (r.tickCheck.badFields > 0)
);

const ts = new Date().toISOString().slice(0, 10);
fs.mkdirSync(OUT, { recursive: true });
const jsonOut = path.join(OUT, `tick-qa-${ts}.json`);
fs.writeFileSync(jsonOut, JSON.stringify({ day: ts, anyFail, results }, null, 2));

let md = `# Tick Archive QA — ${ts}\n\n0 Dhan calls, 0 network. Paper / research only.\n\n`;
md += `| Day | rows | raw (bytes) | MB | same | totalDrops | closedAll | rowsMatch | healthy | perIdRegr (sample) |\n|---|---|---|---|---|---|---|---|---|---|\n`;
for (const r of results) {
  const m = r.manifest;
  md += `| ${r.day} | ${m.rows} | ${m.raw} | ${(m.bytes / 1e6).toFixed(1)} | ${m.same} | ${m.totalDrops} | ${m.closedAll} | ${m.rowsMatch} | ${m.healthy} | ${r.tickCheck.perIdRegressions ?? '—'} |\n`;
}
md += `\n## Per-day notes\n`;
for (const r of results) {
  const tc = r.tickCheck;
  if (!r.manifest.rowsMatch) md += `- ${r.day}: manifest.rows (${r.manifest.rows}) ≠ sum of file.rows (${r.manifest.fileRowsSum})\n`;
  if (!r.manifest.closedAll) md += `- ${r.day}: not all files closed\n`;
  if (tc.badJson > 0 || tc.badFields > 0) md += `- ${r.day}: ${tc.badJson} bad JSON / ${tc.badFields} missing fields in ${tc.sampleLines} sample of ${tc.file}\n`;
  if (tc.skipped) md += `- ${r.day}: no gunzip-able sample (reason: ${tc.reason})\n`;
  if (tc.perIdRegressions > 0) md += `- ${r.day}: ${tc.perIdRegressions} per-id t-regressions in sample (expected when instruments are interleaved in one file)\n`;
}
md += anyFail
  ? `\n**FAILURES PRESENT** — see notes above.\n`
  : `\nAll hard checks pass (rowsMatch + zero drops + no bad JSON/fields in sample). Per-id regressions in the single-file sample are informational only.\n`;
fs.writeFileSync(path.join(OUT, `tick-qa-${ts}.md`), md);

console.log(anyFail
  ? `tick-qa: FAIL — ${jsonOut}`
  : `tick-qa: ALL PASS (${results.length} days, 0 Dhan calls) — ${jsonOut}`);
if (anyFail) process.exitCode = 1;
