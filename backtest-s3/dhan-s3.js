'use strict';
/**
 * backtest-s3/dhan-s3.js — S3's ONE door to Dhan. Wraps tools/phase4-dhan.js (read only, unchanged): every request
 * is written to the shared day ledger bt-data/phase4/calls/<IST day>-s3-<job>.jsonl BEFORE it is sent, never mints
 * a token, refuses 08:55–15:35 on weekdays. S3 adds its own owner rules on top (TEAM-PROTOCOL API split, 2026-10-13):
 *   - only 16:00–08:00 IST (any day)
 *   - ≤ 15,000 S3 calls per NIGHT (16:00 day D → 08:00 day D+1), counted from the s3-* ledger lines
 * A refusal throws { code: 'S3_STOP' } so a fetch job stops cleanly and resumes next night from its checkpoints.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const D = require(path.join(ROOT, 'tools', 'phase4-dhan.js'));

const IST = 330 * 60000;
const NIGHT_BUDGET = Number(process.env.S3_NIGHT_BUDGET || 15000);
const STOP_MARGIN = 50;   // stop a little early so parallel jobs cannot overshoot

const istParts = (ms = Date.now()) => { const d = new Date(ms + IST); return { day: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() }; };
const inWindow = (ms = Date.now()) => { const { min } = istParts(ms); return min >= 16 * 60 || min < 8 * 60; };

/** [startMs, endMs) of the night that contains `ms` (16:00 IST → next 08:00 IST) */
function nightOf(ms = Date.now()) {
  const { day, min } = istParts(ms);
  const d0 = Date.parse(day + 'T00:00:00Z') - IST;           // IST midnight of `day`
  const start = min >= 16 * 60 ? d0 + 16 * 3600e3 : d0 - 8 * 3600e3;
  return [start, start + 16 * 3600e3];
}

/** S3 calls already sent in the current night (all s3-* ledger files of the two IST days it touches) */
function nightCount(ms = Date.now()) {
  const [a, b] = nightOf(ms);
  const days = new Set([istParts(a).day, istParts(b - 1).day]);
  let n = 0;
  let files = [];
  try { files = fs.readdirSync(D.CALL_DIR); } catch (_) { return 0; }
  for (const f of files) {
    if (!/-s3-/.test(f) || !days.has(f.slice(0, 10))) continue;
    for (const line of fs.readFileSync(path.join(D.CALL_DIR, f), 'utf8').split('\n')) {
      if (!line) continue;
      try { const t = Date.parse(JSON.parse(line).at); if (t >= a && t < b) n++; } catch (_) { /* partial line */ }
    }
  }
  return n;
}

let _used = null, _checkedAt = 0;
function init(job, opts = {}) { D.init({ worker: `s3-${job}`, gapMs: opts.gapMs || 1500 }); }

async function post(endpoint, body, meta = {}) {
  if (!inWindow()) throw Object.assign(new Error('S3 window is 16:00–08:00 IST'), { code: 'S3_STOP' });
  const now = Date.now();
  if (_used === null || now - _checkedAt > 60e3) { _used = nightCount(now); _checkedAt = now; }
  if (_used >= NIGHT_BUDGET - STOP_MARGIN) throw Object.assign(new Error(`S3 night budget reached (${_used} of ${NIGHT_BUDGET})`), { code: 'S3_STOP' });
  _used++;
  const r = await D.post(endpoint, body, meta);
  return r;
}

module.exports = { init, post, inWindow, nightOf, nightCount, NIGHT_BUDGET, istParts };
