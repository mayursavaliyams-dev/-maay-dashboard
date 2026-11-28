'use strict';
/**
 * option-freshness.js — how old is an option price, honestly (owner 26-11-2026, launch quality).
 *
 * MEASURED 26-11 (data/ticks, 2.3 M new option trades): receive − last-trade-time p50 ≈ 0 s, p90 8.6 s, p99 22.7 s;
 * least-traded third of contracts median 10 s vs most-traded 2 s, while stocks are on time (p90 0.07 s).
 * So an option LTP can be a trade from many seconds (or minutes) ago even when packets keep arriving
 * (depth / OI updates). A stale price must never be shown or used as if it were the current price.
 *
 *   FRESH       a packet ≤ freshRecvMs ago AND the last trade ≤ freshTradeMs ago → LTP is the live reference
 *   QUOTE_ONLY  packets are arriving (< staleRecvMs) but the last trade is older (or unknown) → the bid/ask
 *               MID is the live reference when both sides exist; the LTP is shown with its age
 *   STALE       no packet for ≥ staleRecvMs (or no receive time at all) → nothing is current
 *
 * Thresholds: config/option-freshness.json (re-read at most every 30 s). Pure functions; no network.
 */
const path = require('path');
const { readJsonSync } = require('./safe-write');

const HOUR = 3600e3;
const DEFAULTS = Object.freeze({ freshRecvMs: 3000, freshTradeMs: 60000, staleRecvMs: 30000 });
const FILE = path.join(__dirname, 'config', 'option-freshness.json');
let _cfg = null, _cfgAt = 0;

function config(t = Date.now(), file = FILE) {
  if (_cfg && t - _cfgAt < 30e3 && file === FILE) return _cfg;
  const j = readJsonSync(file, { fallback: null }) || {};   // missing/invalid file → defaults (documented)
  const n = (v, d) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d);
  const c = { freshRecvMs: n(j.freshRecvMs, DEFAULTS.freshRecvMs), freshTradeMs: n(j.freshTradeMs, DEFAULTS.freshTradeMs), staleRecvMs: n(j.staleRecvMs, DEFAULTS.staleRecvMs) };
  if (file === FILE) { _cfg = c; _cfgAt = t; }
  return c;
}

/** Dhan LTT (epoch seconds, IST written as if UTC on some packets) → epoch ms aligned to the receive clock.
 *  Same rule as tick-archive.js lttMs (and the candle builder). */
function lttMs(ltt, recv) {
  let t = Number(ltt);
  if (!Number.isFinite(t) || t <= 0) return null;
  if (t < 1e11) t *= 1000;
  const ref = Number.isFinite(recv) ? recv : Date.now();
  const lag = ref - t;
  if (lag < -4 * HOUR && lag > -7 * HOUR) t -= 5.5 * HOUR;
  else if (lag > 4 * HOUR && lag < 7 * HOUR) t += 5.5 * HOUR;
  return t;
}

/** Ages at time t from a feed quote: { lttAt, lttAgeMs, recvAgeMs } (null when unknown — never 0). */
function ages(q, t = Date.now()) {
  if (!q) return { lttAt: null, lttAgeMs: null, recvAgeMs: null };
  const recv = Number.isFinite(q.priceAt) ? q.priceAt : Number.isFinite(q.at) ? q.at : Number.isFinite(q.feedAt) ? q.feedAt : null;
  const lttAt = lttMs(q.ltt, recv);
  return { lttAt, lttAgeMs: lttAt === null ? null : Math.max(0, t - lttAt), recvAgeMs: recv === null ? null : Math.max(0, t - recv) };
}

const pos = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/**
 * classify({ recvAgeMs, lttAgeMs, ltp, bid, ask }) → { state, ref, refSrc, why }
 *   ref = the price to treat as current (LTP when FRESH, bid/ask mid when QUOTE_ONLY and both sides exist, else null)
 */
function classify(x = {}, cfg = config()) {
  const recv = x.recvAgeMs, trade = x.lttAgeMs;
  const bid = pos(x.bid), ask = pos(x.ask), ltp = pos(x.ltp);
  const mid = bid && ask && bid <= ask ? Math.round(((bid + ask) / 2) * 100) / 100 : null;
  if (recv == null || !Number.isFinite(recv) || recv >= cfg.staleRecvMs) {
    return { state: 'STALE', ref: null, refSrc: null, why: recv == null ? 'no receive time' : `no packet for ${Math.round(recv / 1000)} s` };
  }
  if (recv <= cfg.freshRecvMs && trade != null && Number.isFinite(trade) && trade <= cfg.freshTradeMs) {
    return { state: 'FRESH', ref: ltp, refSrc: ltp ? 'ltp' : null, why: `trade ${Math.round(trade / 1000)} s ago` };
  }
  return { state: 'QUOTE_ONLY', ref: mid, refSrc: mid ? 'mid' : null,
    why: trade == null ? 'last trade time unknown' : `last trade ${Math.round(trade / 1000)} s ago; packets ${Math.round(recv / 1000)} s ago` };
}

/** One call for a feed quote at time t → { state, ref, refSrc, why, lttAgeMs, recvAgeMs } */
function ofQuote(q, t = Date.now(), cfg = config(t)) {
  const a = ages(q, t);
  const d0 = (side) => (q && q.depth && Array.isArray(q.depth[side]) && q.depth[side][0] ? q.depth[side][0].price : null);
  const c = classify({ recvAgeMs: a.recvAgeMs, lttAgeMs: a.lttAgeMs, ltp: q && q.last_price, bid: q && (q.bid ?? d0('buy')), ask: q && (q.ask ?? d0('sell')) }, cfg);
  return { ...c, lttAgeMs: a.lttAgeMs, recvAgeMs: a.recvAgeMs };
}

function _reset() { _cfg = null; _cfgAt = 0; }

module.exports = { DEFAULTS, config, lttMs, ages, classify, ofQuote, _reset, FILE };
