'use strict';
/**
 * dhan-rate — ONE queue per Dhan endpoint family, for the whole process.
 *
 * WHY THIS FILE EXISTS, MEASURED
 *
 *   Dhan's limits belong to the ACCOUNT, not to an object. On 2026-09-25, minutes
 *   after the market opened, the first sweep read 27 stocks and lost 4 to
 *   "805: Too many requests. Further requests may result in the user being blocked."
 *
 *   Both callers were behaving. dhan-chain.js spaced ITS chain calls 3.1 s apart and
 *   dhan-connector.js spaced ITS OWN the same — two private queues, each perfectly
 *   disciplined, together asking twice as often as the broker allows. It is the same
 *   fault that produced "BANKNIFTY quote timed out" an hour earlier, one level up:
 *   spacing that only one caller respects is not spacing.
 *
 *   So the limiter lives here, at module scope, and every Dhan request in this
 *   process — sweep chains, index chains, quotes, candles — passes through the lane
 *   for its family. Two objects, one queue.
 *
 * WHAT IT DOES NOT SOLVE
 *
 *   Another PROCESS on the same account still competes: a script run from a terminal
 *   while the bot is up shares the same budget and neither can see the other. That is
 *   visible in the stats (refusals rise) and is why a tool should not be run against
 *   the live account during market hours without expecting it.
 */

const budget = require('./api-calls.js');   // T158: the shared daily counter (one place for every lane)

const lanes = new Map();

function laneOf(name) {
  if (!lanes.has(name)) {
    lanes.set(name, { name, last: 0, jobs: [], high: [], busy: false, calls: 0, highCalls: 0, waitedMs: 0, refusals: 0, lastRefusalAt: null, streak: 0, pauseUntil: 0, pausedMs: 0, byCaller: new Map() });
  }
  return lanes.get(name);
}

/**
 * Run `fn` in the named lane, never sooner than `gapMs` after the previous run.
 *
 * The queue advances even when `fn` throws: one failure must not stall every caller
 * behind it. Callers see their own rejection.
 */
/* THE LANE KEEPS ITS OWN CLOCK — and that was learned the hard way.
   A shared queue timed by whatever clock each caller carries is not one queue. On
   2026-09-25 a test object with a frozen clock (yesterday 09:00) entered a lane that a
   real-clock caller had just advanced: `since` came out at about minus one day, the
   wait was computed as gap minus that, and the call sat there for 24 hours. Nothing
   crashed; the suite simply never finished.
   One resource, one clock. A caller cannot hand in its own, and the wait is clamped to
   the gap so no arithmetic can ever ask for more than one interval. */
/* WHO ASKS (2026-10-03, Data Panel): on a Saturday the data lane made 1058 calls in the first
   39 minutes after a start and nothing said which module asked. Every call is now counted
   against the first file in its stack outside the Dhan plumbing — read only, no behaviour change. */
const PLUMBING = /[\\/](dhan-rate|dhan-connector|dhan-history|dhan-client|dhan-chain|dhan-candles|live-connector|broker-connector)\.js|node:internal|node_modules/;
function callerOf() {
  /* up to three frames outside the Dhan plumbing: "server.js:6125 ← _chartFetchCandles ← server.js:6465" */
  const lines = String(new Error().stack || '').split('\n').slice(2), out = [];
  for (const l of lines) {
    const m = /\(?([^()\s]+\.js):(\d+):\d+\)?\s*$/.exec(l);
    if (!m || PLUMBING.test(m[1])) continue;
    const fn = (/at\s+(?:async\s+)?([\w$.<>]+)\s+\(/.exec(l) || [])[1];
    const file = m[1].split(/[\\/]/).pop();
    out.push(fn && !/^(Object|Promise|new|Array)/.test(fn) ? `${file.replace(/\.js$/, '')}·${fn.replace(/^.*\./, '')}` : `${file.replace(/\.js$/, '')}:${m[2]}`);
    if (out.length >= 3) break;
  }
  return out.length ? out.join(' ← ') : 'unknown';
}
function run(name, gapMs, fn, opts = {}) {
  const L = laneOf(name);
  try { const c = callerOf(); const b = L.byCaller.get(c) || { calls: 0, last: null }; b.calls++; b.last = Date.now(); L.byCaller.set(c, b); } catch (_) {}
  return new Promise((resolve, reject) => {
    /* PRIORITY (2026-09-28): a caller may ask to go ahead of the ordinary queue — the
       EMA scanner's live re-reads and its warm-up were measured waiting ~27 s per call
       behind a bulk candle backfill that enqueues dozens at once. The lane is still ONE
       lane: one call at a time, the same gap between starts, so the account limit is
       unchanged; only the ORDER of waiting calls changes. Ordinary callers stay FIFO. */
    (opts && opts.priority === 'high' ? L.high : L.jobs).push({ gapMs, fn, resolve, reject, high: !!(opts && opts.priority === 'high') });
    pump(L);
  });
}
function pump(L) {
  if (L.busy) return;
  /* T68 (2026-10-12): the job is CHOSEN after the gap has elapsed, not before. It used to be
     shifted off the queue first and then slept the gap, so a high-priority call arriving during
     that sleep went behind a job that had already been picked — "next" meant "second". Peeking
     keeps the same gap (the head's), then the high queue is consulted at the moment of the
     start. Order of waiting calls is the only thing that changes; the spacing is the same. */
  const peek = L.high[0] || L.jobs[0];
  if (!peek) return;
  const gapWait = (g) => {
    const gap = Math.max(0, Number(g) || 0);
    const since = Date.now() - L.last;
    return L.last ? Math.min(gap, Math.max(0, gap - since)) : 0;
  };
  /* A job that can start NOW is chosen now (synchronously), exactly as before — only a job
     that has to wait the gap is chosen at the end of the wait. */
  let job = (gapWait(peek.gapMs) <= 0 && L.pauseUntil <= Date.now()) ? (L.high.shift() || L.jobs.shift()) : null;
  L.busy = true;
  (async () => {
    if (!job) {
      const w0 = gapWait(peek.gapMs);
      if (w0 > 0) { L.waitedMs += w0; await new Promise((r) => setTimeout(r, w0)); }
      job = L.high.shift() || L.jobs.shift();
      const w1 = gapWait(job.gapMs);                       // a job with a longer gap still gets its own
      if (w1 > 0) { L.waitedMs += w1; await new Promise((r) => setTimeout(r, w1)); }
    }
    /* BACK-OFF (2026-09-30): at 09:50 Dhan refused 473 of 473 candle calls and 79 of 87
       quote calls ("Too many requests. Further requests may result in the user being
       blocked") while the lanes kept asking at their normal pace. A lane that is being
       refused now rests: 1 s after the first refusal, doubling each time up to 60 s, and
       one success ends it. This wait is NOT clamped to the gap — that clamp is why the
       old penalise() could never slow a lane down. DHAN_RATE_BACKOFF=0 turns it off. */
    const rest = L.pauseUntil - Date.now();
    if (rest > 0) { L.pausedMs += rest; await new Promise((r) => setTimeout(r, rest)); }
    /* DAILY BUDGET (T158, 2026-10-13, docs/248): every quote / chain / data job is counted in the shared
       cross-process file data/api-calls/<IST day>.json BEFORE the request is sent. A refusal rejects this job
       only (code DHAN_BUDGET, no HTTP made, the lane clock untouched) and the queue moves on. The bot itself is
       count-only unless enforceBot is set; tools / S3 / Phase 4 are enforced, fail closed. */
    let refusal = null;
    try { refusal = await budget.laneGate(L.name); }
    catch (e) { refusal = Object.assign(new Error(`Dhan call budget check failed: ${e.message}`), { code: 'DHAN_BUDGET' }); }
    if (refusal) {
      L.budgetRefusals = (L.budgetRefusals || 0) + 1;
      job.reject(refusal);
      L.busy = false; pump(L);
      return;
    }
    L.last = Date.now();
    L.calls++;
    if (job.high) L.highCalls++;
    const before = L.refusals;
    try { const v = await job.fn(); if (L.refusals === before) L.streak = 0; job.resolve(v); }
    catch (e) { if (L.refusals === before) L.streak = 0; job.reject(e); }           // the queue advances even when fn throws
    finally { L.busy = false; pump(L); }
  })();
}

/** Record that the broker refused for rate reasons — so the cost of crowding is visible. */
function noteRefusal(name) {
  const L = laneOf(name);
  L.refusals++;
  L.lastRefusalAt = new Date().toISOString();
  if (!/^(0|false|off|no)$/i.test(String(process.env.DHAN_RATE_BACKOFF ?? '1'))) {
    L.streak++;
    L.pauseUntil = Date.now() + Math.min(60e3, 1000 * Math.pow(2, L.streak - 1));
  }
}

/** A lane can be told to back off after a refusal: the next call waits longer. */
function penalise(name, extraMs) {
  const L = laneOf(name);
  L.last = Date.now() + Math.max(0, Number(extraMs) || 0);
}

function stats() {
  const out = {};
  for (const [k, L] of lanes) {
    out[k] = { calls: L.calls, highCalls: L.highCalls, queued: L.jobs.length, queuedHigh: L.high.length, waitedSec: Math.round(L.waitedMs / 100) / 10, refusals: L.refusals, lastRefusalAt: L.lastRefusalAt,
               budgetRefusals: L.budgetRefusals || 0, refusedInARow: L.streak, pausedSec: Math.round(L.pausedMs / 100) / 10, restingForSec: Math.max(0, Math.round((L.pauseUntil - Date.now()) / 1000)),
               byCaller: [...L.byCaller.entries()].map(([who, b]) => ({ who, calls: b.calls, lastAt: b.last ? new Date(b.last).toISOString() : null })).sort((a, b) => b.calls - a.calls).slice(0, 12) };
  }
  return out;
}

/** Tests only: forget every lane. */
function _reset() { lanes.clear(); }

module.exports = { run, noteRefusal, penalise, stats, _reset };
