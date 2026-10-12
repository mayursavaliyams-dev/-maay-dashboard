'use strict';
/**
 * chain-arrival-recorder — T79 (2026-10-12): every broker index chain that ARRIVES feeds the 1-minute premium
 * recorder (data/opt-candles) and the session H/L tracker, whoever asked for it.
 *
 * WHY (measured on data/opt-candles/2026-10-12.json)
 *   NIFTY and BANKNIFTY had 375 of 375 minutes; SENSEX had 104 — one sample every 5 minutes, o = h = l = c.
 *   The SENSEX chain itself was NOT missing: /api/feed/index-chains counts SENSEX broker chains arriving as often
 *   as NIFTY's (bot loop: strangle / gamma-blast / gb2 / trend-ride read live.getOptionChain() every 5 s). They were
 *   simply never RECORDED. Only _buildOptionSnapshot and the two analytics routes write the recorder:
 *     - alerts-engine reads NIFTY / BANKNIFTY through /api/nifty|banknifty/options/analytics (write-through, every tick)
 *       but SENSEX through /api/options/analytics, the Sensibull route that is READ-ONLY toward the tracker (docs/143);
 *     - so SENSEX was written only by warehouse-capture's /api/options/chain?instrument=SENSEX every 300 s
 *       (data/heartbeats.json intervalMs 300000) plus whenever a page asked. 10-06 / 10-08 / 10-09: 80 / 77 / 75 minutes.
 *   Not a BSE / Dhan / WebSocket fault: the opt-candles recorder is fed by REST chain snapshots only, and those arrived.
 *
 * WHAT THIS DOES
 *   recordArrivedChain(inst, chain, { update, tracked }) hands every leg of one arrived chain to `update` (server.js
 *   _updateOptHL — the same call _buildOptionSnapshot makes per leg; it applies the market-hours, zero-volume and
 *   off-tick refusals itself). The connector always fetches the NEAREST expiry, so every arrival of an index is the
 *   same contract set the snapshot records (the key INST|strike|TYPE carries no expiry).
 *
 *   coverage(minutes, nowMs) — minutes with a bar vs minutes elapsed since 09:15 IST, for /api/feed/index-chains.
 *
 * The bars are still SAMPLES of REST chain polls (bars: 'sampled'), now ~1 per chain arrival instead of 1 per 5 min.
 * Trade-built option bars are the scanner's ws-bars router (bars: 'ws-trades').
 */

const IST_MS = 5.5 * 3600e3;
const OPEN_MIN = 9 * 60 + 15, CLOSE_MIN = 15 * 60 + 29;   // last 1-min bar starts 15:29
const SEGMENT = Object.freeze({ NIFTY: 'NSE_FNO', BANKNIFTY: 'NSE_FNO', FINNIFTY: 'NSE_FNO', MIDCPNIFTY: 'NSE_FNO', SENSEX: 'BSE_FNO', BANKEX: 'BSE_FNO' });
const num = (v) => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));

/**
 * @param {string} inst  NIFTY | BANKNIFTY | SENSEX
 * @param {{strikes:Array<{strike:number, ce:object, pe:object}>}} chain  the connector's chain (dhan-connector _fetchChain)
 * @param {{update:Function, tracked?:Function}} o  update(inst, strike, type, ltp, high, low, oi, changeOI, meta)
 * @returns {{legs:number, skipped:string|null}}
 */
function recordArrivedChain(inst, chain, { update, tracked } = {}) {
  const I = String(inst || '').toUpperCase();
  if (typeof update !== 'function') return { legs: 0, skipped: 'no recorder' };
  if (tracked && !tracked(I)) return { legs: 0, skipped: `${I} is not a tracked index` };
  const rows = (chain && Array.isArray(chain.strikes)) ? chain.strikes : [];
  let legs = 0;
  for (const row of rows) {
    const k = num(row && row.strike);
    if (k === null) continue;
    for (const [type, leg] of [['CE', row.ce], ['PE', row.pe]]) {
      if (!leg) continue;
      const ltp = num(leg.ltp);
      if (!(ltp > 0)) continue;                                 // null stays null: no price is never a zero price
      update(I, k, type, ltp, num(leg.high), num(leg.low), num(leg.oi), num(leg.changeOI),
        { bid: leg.bid, ask: leg.ask, volume: leg.volume });
      legs++;
    }
  }
  return { legs, skipped: null };
}

/**
 * Minute coverage of one index's recorded 1-min bars today.
 * @param {Iterable<number>} minutes  bar start times (epoch ms, minute-aligned) of today, any strike
 * @param {number} nowMs
 */
function coverage(minutes, nowMs) {
  const m = (ms) => Math.floor(((ms + IST_MS) % 86400e3) / 60e3);
  const nowMin = m(nowMs);
  const elapsed = Math.max(0, Math.min(nowMin, CLOSE_MIN + 1) - OPEN_MIN);   // whole minutes closed since 09:15
  const set = new Set();
  for (const t of minutes || []) { const x = m(t); if (x >= OPEN_MIN && x <= CLOSE_MIN && x < OPEN_MIN + elapsed) set.add(x); }
  const sorted = [...set].sort((a, b) => a - b);
  let maxGap = sorted.length ? sorted[0] - OPEN_MIN : elapsed;
  for (let i = 1; i < sorted.length; i++) maxGap = Math.max(maxGap, sorted[i] - sorted[i - 1] - 1);
  if (sorted.length) maxGap = Math.max(maxGap, OPEN_MIN + elapsed - 1 - sorted[sorted.length - 1]);
  const hhmm = (x) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
  return { minutesWithBar: set.size, minutesElapsed: elapsed, pct: elapsed ? Math.round((set.size / elapsed) * 1000) / 10 : null,
    maxGapMin: elapsed ? maxGap : null, first: sorted.length ? hhmm(sorted[0]) : null, last: sorted.length ? hhmm(sorted[sorted.length - 1]) : null };
}

module.exports = { recordArrivedChain, coverage, SEGMENT, OPEN_MIN, CLOSE_MIN };
