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

module.exports = { createFetchClose, closeFromBars, tfMinutes };
