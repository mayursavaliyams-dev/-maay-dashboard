'use strict';
// T299 part 3 adapter — builds the fetchClose(job) that oneside/ema-verify-queue.js needs (library only, NOT wired).
// The caller injects getBars(symbol, fromMs, toMs) -> Promise<Array<{t:ms, close:number}>> = REST 1-min bars of ONE
// stock (the paced Dhan REST door, which owns the call counter / rate limit). This file makes no network call itself.
// A tf candle (e.g. '3m') starting at candleStart closes with the close of its LAST 1-min bar. Every 1-min bar of the
// candle must be present; a missing / late / bad bar THROWS (the queue then keeps the row CONFIRMED with verify
// 'ERROR' = UNVERIFIED) — it never returns a fake close and never turns missing data into REJECTED.

function tfMinutes(tf) {
  const m = /^(\d+)m$/.exec(String(tf || ''));
  const n = m ? Number(m[1]) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 60) throw new Error(`BAD_TF ${tf}`);
  return n;
}

function toMs(x) {
  const t = typeof x === 'number' ? x : Date.parse(x);
  if (!Number.isFinite(t)) throw new Error(`BAD_CANDLE_START ${x}`);
  return t;
}

// Pure: close of the tf candle from 1-min bars, or throw.
function closeFromBars(bars, candleStartMs, nMin) {
  if (!Array.isArray(bars)) throw new Error('REST_BAD_RESPONSE');
  const byT = new Map();
  for (const b of bars) {
    if (b && Number.isFinite(b.t)) byT.set(b.t, b);
  }
  let last = null;
  for (let i = 0; i < nMin; i++) {
    const b = byT.get(candleStartMs + i * 60e3);
    if (!b) throw new Error(`REST_INCOMPLETE ${i + 1}/${nMin}`);
    if (!Number.isFinite(b.close) || b.close <= 0) throw new Error('REST_BAD_CLOSE');
    last = b;
  }
  return last.close;
}

function createFetchClose(opts = {}) {
  const getBars = opts.getBars;
  if (typeof getBars !== 'function') throw new Error('getBars required');
  return async function fetchClose(job) {
    const nMin = tfMinutes(job && job.tf);
    const start = toMs(job.candleStart);
    if (start % 60e3 !== 0) throw new Error('BAD_CANDLE_START not on a minute');
    const bars = await getBars(job.symbol, start, start + nMin * 60e3);
    return closeFromBars(bars, start, nMin);
  };
}

// getBars for createFetchClose, on the paced Dhan REST door: a DhanHistory instance (dhan-history.js). Its _post runs
// through dhan-rate lane 'data', which reserves every call in the shared data/api-calls/<IST day>.json counter
// (endpoint 'lane:data') — this adapter adds no counting of its own and makes exactly ONE intraday() call per job.
// Window must sit inside one IST day (a candle never spans days); anything else throws.
const IST_MS = 5.5 * 3600e3;
function istDay(ms) { return new Date(ms + IST_MS).toISOString().slice(0, 10); }

function createGetBars(opts = {}) {
  const history = opts.history;
  if (!history || typeof history.intraday !== 'function') throw new Error('history.intraday required');
  return async function getBars(symbol, fromMs, toMs) {
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) throw new Error('BAD_WINDOW');
    const day = istDay(fromMs);
    if (istDay(toMs - 1) !== day) throw new Error('BAD_WINDOW spans IST days');
    const rows = await history.intraday(symbol, { interval: '1', from: day, to: day });
    if (!Array.isArray(rows)) throw new Error('REST_BAD_RESPONSE');
    const out = [];
    for (const r of rows) {
      if (!r || !Number.isFinite(r.ts) || r.ts < fromMs || r.ts >= toMs) continue;
      out.push({ t: r.ts, close: r.close });
    }
    return out;
  };
}

// One-call factory for the future server.js mount: verify queue + fetchClose + DhanHistory getBars.
// Still library only (NOT wired). Queue options (minGapMs, maxPerDay, maxQueue, tol, now, sleep) pass through.
function createLiveVerifier(opts = {}) {
  const { createVerifyQueue } = require('./ema-verify-queue');
  const getBars = createGetBars({ history: opts.history });
  const fetchClose = createFetchClose({ getBars });
  const q = { ...opts };
  delete q.history;
  return createVerifyQueue({ ...q, fetchClose });
}

module.exports = { createFetchClose, createGetBars, createLiveVerifier, closeFromBars, tfMinutes };
