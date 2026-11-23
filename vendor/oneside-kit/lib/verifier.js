'use strict';
// INDEPENDENT verifier. Deliberately does NOT import features.js/score.js:
// it recomputes key numbers with its own simple code and checks data sanity.
// Every row comes out VERIFIED or UNVERIFIED with the list of failed checks.

const TOL = Object.freeze({ pct: 0.0005, atr: 0.01, mult: 0.01, ageMsLive: 120000, ltpLastTradeMs: 60000, wsRestClose: 0.001 });

function num(x) { return typeof x === 'number' && Number.isFinite(x); }
function close(a, b, tol) { return num(a) && num(b) && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)); }

/**
 * row: what the producer wants to show.
 *   { symbol, asOf, close, open, pctChange, moveATR, moveStart, atr,
 *     option: { name, expiry, ltp, bid, ask, lastTradeAt, dayLow, multiple, lotSize } }
 * raw: independent raw inputs from the data store.
 *   { bars: [...today 1-min], atrDaily: number, instrument: { exists, expiry, lotSize },
 *     restClose?: number, wsClose?: number, now: epochMs, snapshot?: bool }
 */
function verifyRow(row, raw) {
  const fails = [];
  const now = raw.now;

  // 1. Freshness
  if (!num(row.asOf) || row.asOf > now) fails.push('FUTURE_OR_BAD_TIMESTAMP');
  else if (!raw.snapshot && now - row.asOf > TOL.ageMsLive) fails.push('STALE');

  // 2. Recompute % change and moveATR from raw bars
  const bars = raw.bars || [];
  if (bars.length) {
    const o = bars[0].o, c = bars[bars.length - 1].c;
    if (bars.some(b => b.t > now)) fails.push('FUTURE_BAR');
    const pct = (c / o - 1) * 100;
    if (!close(row.pctChange, pct, TOL.pct * 100)) fails.push('PCT_MISMATCH');
    if (num(row.moveATR)) {
      const dir = c > o ? 1 : c < o ? -1 : 0;
      let start = dir >= 0 ? Infinity : -Infinity;
      for (const b of bars) start = dir >= 0 ? Math.min(start, b.l) : Math.max(start, b.h);
      const m = num(raw.atrDaily) && raw.atrDaily > 0 ? ((c - start) * dir) / raw.atrDaily : null;
      if (!close(row.moveATR, m, TOL.atr)) fails.push('MOVEATR_MISMATCH');
    }
  } else fails.push('NO_RAW_BARS');

  // 3. WS vs REST candle close (sampled)
  if (num(raw.restClose) && num(raw.wsClose) && !close(raw.wsClose, raw.restClose, TOL.wsRestClose)) fails.push('WS_REST_MISMATCH');

  // 4. Option checks
  const op = row.option;
  if (op) {
    const ins = raw.instrument || {};
    if (!ins.exists) fails.push('CONTRACT_NOT_IN_MASTER');
    if (ins.expiry && new Date(ins.expiry + 'T15:30:00+05:30').getTime() < now) fails.push('CONTRACT_EXPIRED');
    if (num(ins.lotSize) && num(op.lotSize) && ins.lotSize !== op.lotSize) fails.push('LOT_SIZE_MISMATCH');
    const inBand = num(op.bid) && num(op.ask) && op.ltp >= op.bid * 0.999 && op.ltp <= op.ask * 1.001;
    const recentTrade = num(op.lastTradeAt) && now - op.lastTradeAt <= TOL.ltpLastTradeMs;
    if (!inBand && !recentTrade) fails.push('LTP_OUTSIDE_BAND_AND_OLD_TRADE');
    if (num(op.dayLow) && op.dayLow > 0 && num(op.multiple) && !close(op.multiple, op.ltp / op.dayLow, TOL.mult)) fails.push('MULTIPLE_MISMATCH');
  }
  return { verified: fails.length === 0, checks: fails, asOf: row.asOf };
}

function panelStats(results) {
  const n = results.length, ok = results.filter(r => r.verified).length;
  const reasons = {};
  results.forEach(r => r.checks.forEach(c => { reasons[c] = (reasons[c] || 0) + 1; }));
  return { rows: n, verified: ok, pctVerified: n ? Math.round(1000 * ok / n) / 10 : null, reasons };
}

module.exports = { TOL, verifyRow, panelStats };
