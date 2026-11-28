'use strict';
/**
 * oneside/optflow — OPTION FLOW screens (ORDER-20261126-1455 S1). PURE rules, INFO_ONLY (Side = WAIT), no order code.
 * Input rows come from a dhan-chain getFull() reply (call_options/put_options.market_data). Nothing is invented:
 * a missing input yields null / no row. Rules are fixed by the order:
 *   UNUSUAL OI      : OI change vs prev_oi >= +50 % AND >= 3x the median change of that symbol's strikes this sweep
 *   PREMIUM SPIKE   : LTP up >= 30 % since the 09:20 base AND underlying move < 1 %
 *   VOLUME SPIKE    : contract volume >= 5x its own 5-day average at the same time of day
 *   BUILD-UP        : price/OI direction -> LONG_BUILDUP | SHORT_BUILDUP | SHORT_COVERING | LONG_UNWINDING
 */
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** chain reply -> flat sweep rows (ATM +-window strikes), one per strike side */
function flatten(chain, symbol, t, window = 5) {
  if (!chain || !chain.ok || !Array.isArray(chain.rows) || !chain.rows.length) return [];
  const spot = chain.rows[0].underlying_spot_price;
  let rows = chain.rows;
  if (isNum(spot) && window > 0 && rows.length > window * 2 + 1) {
    let n = 0;
    for (let i = 1; i < rows.length; i++) if (Math.abs(rows[i].strike_price - spot) < Math.abs(rows[n].strike_price - spot)) n = i;
    rows = rows.slice(Math.max(0, n - window), n + window + 1);
  }
  const out = [];
  for (const r of rows) for (const [side, o] of [['CE', r.call_options], ['PE', r.put_options]]) {
    const m = (o && o.market_data) || {};
    out.push({ symbol, expiry: chain.expiry, strike: r.strike_price, side, t, spot: isNum(spot) ? spot : null,
      ltp: isNum(m.ltp) ? m.ltp : null, oi: isNum(m.oi) ? m.oi : null, prevOi: isNum(m.prev_oi) ? m.prev_oi : null,
      vol: isNum(m.volume) ? m.volume : null, iv: o && o.option_greeks && isNum(o.option_greeks.iv) ? o.option_greeks.iv : null });
  }
  return out;
}

function median(a) { const s = a.filter(isNum).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

/** rows of ONE symbol, one sweep */
function unusualOi(rows) {
  const chg = rows.map((r) => (isNum(r.oi) && isNum(r.prevOi) ? r.oi - r.prevOi : null));
  const med = median(chg.filter(isNum).map(Math.abs));
  const out = [];
  rows.forEach((r, i) => {
    if (chg[i] == null || !(r.prevOi > 0) || med == null) return;
    const pct = chg[i] / r.prevOi * 100;
    if (pct >= 50 && chg[i] > 0 && chg[i] >= 3 * med) out.push({ ...r, oiChange: chg[i], oiChangePct: pct, medianChange: med, screen: 'UNUSUAL_OI', side_action: 'WAIT' });
  });
  return out;
}

/** base = Map key `${symbol}|${strike}|${side}` -> ltp at 09:20; underlyingMovePct from the same base time */
function premiumSpike(rows, base, underlyingMovePct) {
  if (!isNum(underlyingMovePct) || Math.abs(underlyingMovePct) >= 1) return [];
  const out = [];
  for (const r of rows) {
    const b = base.get(`${r.symbol}|${r.strike}|${r.side}`);
    if (!isNum(b) || b <= 0 || !isNum(r.ltp)) continue;
    const pct = (r.ltp - b) / b * 100;
    if (pct >= 30) out.push({ ...r, baseLtp: b, premiumChangePct: pct, underlyingMovePct, screen: 'PREMIUM_SPIKE', side_action: 'WAIT' });
  }
  return out;
}

/** avgVol = Map key -> 5-day same-time average volume (needs 5 days of optflow; absent -> no row) */
function volumeSpike(rows, avgVol) {
  const out = [];
  for (const r of rows) {
    const a = avgVol.get(`${r.symbol}|${r.strike}|${r.side}`);
    if (!isNum(a) || a <= 0 || !isNum(r.vol)) continue;
    if (r.vol >= 5 * a) out.push({ ...r, avgVol: a, ratio: r.vol / a, screen: 'CONTRACT_VOLUME_SPIKE', side_action: 'WAIT' });
  }
  return out;
}

/** futures/underlying price change % and futures OI change % -> label (null when an input is missing or zero) */
function buildup(priceChgPct, oiChgPct) {
  if (!isNum(priceChgPct) || !isNum(oiChgPct) || priceChgPct === 0 || oiChgPct === 0) return null;
  if (priceChgPct > 0) return oiChgPct > 0 ? 'LONG_BUILDUP' : 'SHORT_COVERING';
  return oiChgPct > 0 ? 'SHORT_BUILDUP' : 'LONG_UNWINDING';
}

module.exports = { flatten, unusualOi, premiumSpike, volumeSpike, buildup, median };
