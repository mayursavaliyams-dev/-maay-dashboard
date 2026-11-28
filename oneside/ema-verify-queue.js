'use strict';
// T299 part 3 — 1-call-at-a-time REST verify queue for CONFIRMED EMA triggers (library only, NOT wired).
// The caller injects fetchClose(job) -> Promise<number|null> (REST candle close of that ONE stock/candle).
// Rules: one request in flight, >= minGapMs between requests (default 1000 ms, well under 5 req/s),
// dedup by symbol|tf|candleStart, hard daily cap (default 300 calls), queue length cap.
// A fetch error never fakes a verdict: the row stays CONFIRMED with verify 'ERROR' (shown as UNVERIFIED).
// No order code, no strategy rule change; stage logic is ema-state.verify().
const { verify } = require('./ema-state');

function createVerifyQueue(opts = {}) {
  const fetchClose = opts.fetchClose;
  if (typeof fetchClose !== 'function') throw new Error('fetchClose required');
  const minGapMs = Number.isFinite(opts.minGapMs) ? Math.max(200, opts.minGapMs) : 1000;
  const maxPerDay = Number.isFinite(opts.maxPerDay) ? opts.maxPerDay : 300;
  const maxQueue = Number.isFinite(opts.maxQueue) ? opts.maxQueue : 200;
  const tol = Number.isFinite(opts.tol) ? opts.tol : 0.0005;
  const now = opts.now || (() => Date.now());
  const sleep = opts.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  const dayOf = opts.dayOf || (t => new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10));

  const queue = [];
  const seen = new Set();
  const results = new Map();
  let day = null;
  let callsToday = 0;
  let lastCallAt = -Infinity;
  let running = false;

  const keyOf = j => `${j.symbol}|${j.tf}|${j.candleStart}`;

  function rollDay() {
    const d = dayOf(now());
    if (d !== day) { day = d; callsToday = 0; seen.clear(); }
  }

  function enqueue(job) {
    rollDay();
    if (!job || !job.symbol || !job.trigger || !Number.isFinite(job.wsClose)) return { ok: false, reason: 'BAD_JOB' };
    const key = keyOf(job);
    if (seen.has(key)) return { ok: false, reason: 'DUPLICATE', key };
    if (queue.length >= maxQueue) return { ok: false, reason: 'QUEUE_FULL', key };
    seen.add(key);
    queue.push({ ...job, key });
    return { ok: true, key };
  }

  async function runOne(job) {
    if (callsToday >= maxPerDay) {
      return { key: job.key, symbol: job.symbol, stage: 'CONFIRMED', verify: 'CAP_REACHED' };
    }
    const wait = lastCallAt + minGapMs - now();
    if (wait > 0) await sleep(wait);
    lastCallAt = now();
    callsToday++;
    let restClose;
    try { restClose = await fetchClose(job); } catch (e) {
      return { key: job.key, symbol: job.symbol, stage: 'CONFIRMED', verify: 'ERROR', error: String(e && e.message || e) };
    }
    const v = verify(job.trigger, job.wsClose, restClose == null ? NaN : Number(restClose), tol);
    return { key: job.key, symbol: job.symbol, ...v, verify: v.stage };
  }

  // Drain the queue one job at a time. Returns the results produced by this call.
  async function drain() {
    if (running) return [];
    running = true;
    const out = [];
    try {
      while (queue.length) {
        rollDay();
        const job = queue.shift();
        const r = await runOne(job);
        results.set(job.key, r);
        out.push(r);
      }
    } finally { running = false; }
    return out;
  }

  function status() {
    rollDay();
    return { day, callsToday, maxPerDay, queued: queue.length, running, minGapMs, results: results.size };
  }

  return { enqueue, drain, status, result: key => results.get(key) || null };
}

module.exports = { createVerifyQueue };
