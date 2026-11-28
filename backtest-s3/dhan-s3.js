'use strict';
/**
 * backtest-s3/dhan-s3.js — S3's ONE door to Dhan. Wraps tools/phase4-dhan.js (read only, unchanged): every request
 * is written to the shared day ledger bt-data/phase4/calls/<IST day>-s3-<job>.jsonl BEFORE it is sent, never mints
 * a token, refuses 08:55–15:35 on weekdays. S3 adds its own owner rules on top (TEAM-PROTOCOL API split, 2026-10-13):
 *   - only 16:00–08:00 IST on a trading day; ALL DAY on a weekend / NSE holiday (owner 2026-11-28, via api-calls.js)
 *   - ≤ 20,000 S3 calls per NIGHT (16:00 day D → 08:00 day D+1), the owner's S3 share of the 90,000 per-IST-day
     pool (owner 2026-10-13: live bot 50,000 · S1 tools 20,000 · S3 20,000)
 *   - the shared day counter data/api-calls/<IST day>.json (S1 api-calls.js, docs/248) is asked BEFORE every request:
 *     source 's3', mustExist (no day file → 0 calls), prepay (phase4-dhan's lane gate then does not count it twice);
 *     a refusal (S3 cap 20,000/day, or the day total past the tool limit because the bot used it) stops the job
 * A refusal throws { code: 'S3_STOP' } so a fetch job stops cleanly and resumes next night from its checkpoints.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const D = require(path.join(ROOT, 'tools', 'phase4-dhan.js'));

const IST = 330 * 60000;
const NIGHT_BUDGET = Number(process.env.S3_NIGHT_BUDGET || 20000);   // owner 2026-10-13: S3 share of the 90,000 per-day pool = 20,000
const STOP_MARGIN = 50;   // stop a little early so parallel jobs cannot overshoot

const istParts = (ms = Date.now()) => { const d = new Date(ms + IST); return { day: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() }; };
/** owner 2026-11-28: on a day with NO NSE F&O session (weekend / listed holiday) S3 may use Dhan all day.
    The rule lives in ONE place, the shared counter (api-calls.js nonTradingDay → market-calendar.js); a calendar
    problem there fails closed (normal 16:00–08:00 window). */
let _nonTrading = (day) => require(path.join(ROOT, 'api-calls.js')).nonTradingDay(day);
const noSession = (day) => { try { return !!_nonTrading(day); } catch (_) { return false; } };
/** tests only: replace the non-trading-day answer */
function _setNonTrading(fn) { _nonTrading = typeof fn === 'function' ? fn : (day) => require(path.join(ROOT, 'api-calls.js')).nonTradingDay(day); }

const inWindow = (ms = Date.now()) => { const { day, min } = istParts(ms); return min >= 16 * 60 || min < 8 * 60 || noSession(day); };

/** the S3 SEGMENT that contains `ms`: the night 16:00 → next 08:00, or the day part 08:00 → 16:00 (open only on a
    non-trading day). [startMs, endMs) */
function segmentOf(ms = Date.now()) {
  const { day, min } = istParts(ms);
  const d0 = Date.parse(day + 'T00:00:00Z') - IST;           // IST midnight of `day`
  if (min >= 16 * 60) return [d0 + 16 * 3600e3, d0 + 32 * 3600e3];
  if (min < 8 * 60) return [d0 - 8 * 3600e3, d0 + 8 * 3600e3];
  return [d0 + 8 * 3600e3, d0 + 16 * 3600e3];
}

/** true once IST time is at/after `hhmm` ('HH:MM') counted from the start of the current segment, so in a night
    '00:05' is after '23:55'; on a weekend afternoon the segment starts 08:00. null/empty → never. Fetchers check it
    before each request (--stop-at) so a foreground chunk ends cleanly. */
function pastStopAt(hhmm, ms = Date.now()) {
  if (!hhmm) return false;
  const [h, m] = String(hhmm).split(':').map(Number);
  const [start] = segmentOf(ms);
  const startMin = istParts(start).min;
  const target = start + (((h * 60 + (m || 0)) - startMin + 1440) % 1440) * 60e3;
  return ms >= target;
}

/** [startMs, endMs) of the S3 budget period that contains `ms` (= its segment; the 20,000/IST-day cap is enforced
    by the shared counter on top) */
function nightOf(ms = Date.now()) { return segmentOf(ms); }

/** end of the continuous S3 open time that contains `ms` — or, when closed now, of the next one (a weekend:
    Friday 16:00 → Monday 08:00 is one stretch). Steps segment by segment, at most 30. */
function openUntil(ms = Date.now()) {
  let t = ms, guard = 0;
  while (!inWindow(t) && guard++ < 30) t = segmentOf(t)[1];
  let end = segmentOf(t)[1];
  while (inWindow(end) && guard++ < 30) end = segmentOf(end)[1];
  return end;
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
let _gate = (endpoint) => require(path.join(ROOT, 'api-calls.js')).reserve('s3', 1, { endpoint, mustExist: true, prepay: true });
/** tests only: replace the shared-counter gate (never touch the real data/api-calls file from a test) */
function _setGate(fn) { _gate = fn; _used = null; }
/** tests only: replace the night-count reader (the real one reads this night's S3 log, so a busy night broke the test) */
let _nightCountFn = null;
function _setNightCount(fn) { _nightCountFn = fn; _used = null; }
function init(job, opts = {}) { D.init({ worker: `s3-${job}`, gapMs: opts.gapMs || 1500 }); }

async function post(endpoint, body, meta = {}) {
  if (!inWindow()) throw Object.assign(new Error('S3 window is 16:00–08:00 IST on a trading day (all day on weekends / NSE holidays)'), { code: 'S3_STOP' });
  const now = Date.now();
  if (_used === null || now - _checkedAt > 60e3) { _used = _nightCountFn ? _nightCountFn(now) : nightCount(now); _checkedAt = now; }
  if (_used >= NIGHT_BUDGET - STOP_MARGIN) throw Object.assign(new Error(`S3 night budget reached (${_used} of ${NIGHT_BUDGET})`), { code: 'S3_STOP' });
  const g = await _gate(endpoint);
  if (!g || !g.ok) throw Object.assign(new Error(`shared counter refused (${g ? g.code : 'NO_ANSWER'}): ${g ? g.reason : 'no answer'}`), { code: 'S3_STOP', budget: g || null });
  _used++;
  const r = await D.post(endpoint, body, meta);
  return r;
}

/**
 * Read-only look at the shared counter (api-calls.status(), writes nothing) BEFORE a worker is spawned, so a full day
 * does not add one refused entry per worker every 10 min. → null (go: the worker's own reserve() still decides) or the
 * reason to wait. st = api-calls.status() answer.
 */
function counterWait(st) {
  if (!st || !st.ok) return `counter unreadable (${st ? st.error : 'no answer'})`;
  if (!st.exists) return 'no counter file for this IST day yet';
  if (!(st.remainingForTools > 0)) return `day total ${st.total} ≥ tool limit ${st.toolLimit} (rolls over 00:00 IST)`;
  const cap = st.caps && st.caps.s3, used = (st.bySource && st.bySource.s3) || 0;
  if (Number.isFinite(cap) && used >= cap) return `S3 cap reached (${used} of ${cap})`;
  return null;
}

module.exports = { init, post, _setGate, _setNightCount, _setNonTrading, inWindow, segmentOf, openUntil, nightOf, nightCount, NIGHT_BUDGET, istParts, counterWait, pastStopAt };
