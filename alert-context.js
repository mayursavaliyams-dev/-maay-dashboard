'use strict';
/**
 * alert-context — what the owner needs NEXT TO a 2940 alert (docs/ALERT-2940-TIMING-RESEARCH-2026-11-26.md, step 1).
 * Pure helpers, no I/O, no broker call. Every field is either measured from held data or null — never invented.
 *
 *   stockContext({ row, bars, optionType })  → { state, dir, sinceHHMM, score, moveATR, vwapSidePct, aboveVwap, vwap,
 *                                                path, aligned } | null
 *       row   = the one-side board row of the stock (oneside scanner .row(sym)) or null
 *       bars  = today's FINAL closed 1-min stock bars [{t,o,h,l,c,v}] (oneside door) or null
 *   path3m(bars, n = 8)   last n COMPLETE 3-min candles (09:15 grid) as '▲' (close > open) / '▼' (close < open) / '–'
 *   vwapOf(bars)          session VWAP from typical price × volume; null when no volume
 *   chainUrl(sym)         the strike / option-chain page for the symbol (index → Index Option Chain)
 *   delaySec(at, eventAt) whole seconds from the moment the condition became true to the alert; null when unknown
 */
const MIN = 60e3, BAR3 = 3 * MIN;
const INDEX = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY', 'BANKEX']);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function istHHMM(ms) { return isNum(ms) ? new Date(ms + 5.5 * 3600e3).toISOString().slice(11, 16) : null; }
function istDay(ms) { return new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10); }
function sessionStart(day) { return Date.parse(`${day}T09:15:00+05:30`); }

function vwapOf(bars) {
  if (!Array.isArray(bars) || !bars.length) return null;
  let pv = 0, vv = 0;
  for (const b of bars) {
    if (!b || !isNum(b.h) || !isNum(b.l) || !isNum(b.c) || !isNum(b.v) || b.v <= 0) continue;
    pv += ((b.h + b.l + b.c) / 3) * b.v; vv += b.v;
  }
  return vv > 0 ? pv / vv : null;
}

function path3m(bars, n = 8) {
  if (!Array.isArray(bars) || !bars.length || !bars[0] || !isNum(bars[0].t)) return null;
  const start = sessionStart(istDay(bars[0].t));
  const buckets = new Map();
  for (const b of bars) {
    if (!b || !isNum(b.t) || !isNum(b.o) || !isNum(b.c) || b.t < start) continue;
    const k = Math.floor((b.t - start) / BAR3);
    const x = buckets.get(k);
    if (!x) buckets.set(k, { n: 1, o: b.o, c: b.c, first: b.t, last: b.t });
    else { x.n++; if (b.t < x.first) { x.first = b.t; x.o = b.o; } if (b.t >= x.last) { x.last = b.t; x.c = b.c; } }
  }
  const done = [...buckets.entries()].filter(([, x]) => x.n >= 3).sort((a, b) => a[0] - b[0]).slice(-n);
  if (!done.length) return null;
  return done.map(([, x]) => (x.c > x.o ? '▲' : x.c < x.o ? '▼' : '–')).join('');
}

function stockContext({ row = null, bars = null, optionType = null } = {}) {
  if (!row && !(Array.isArray(bars) && bars.length)) return null;
  const r = row || {};
  const dir = isNum(r.dir) ? r.dir : null;
  const sinceHHMM = isNum(r.runningSinceMin) && isNum(r.asOf) ? istHHMM(r.asOf - r.runningSinceMin * MIN) : null;
  const vwap = vwapOf(bars);
  const last = Array.isArray(bars) && bars.length ? bars[bars.length - 1] : null;
  const aboveVwap = vwap != null && last && isNum(last.c) ? last.c > vwap : null;
  const t = optionType === 'CE' || optionType === 'PE' ? optionType : null;
  const aligned = t && dir ? (t === 'CE' ? dir > 0 : dir < 0) : null;
  return {
    state: r.state || null, dir, sinceHHMM, score: isNum(r.score) ? r.score : null,
    moveATR: isNum(r.moveATR) ? r.moveATR : null, vwapSidePct: isNum(r.vwapSidePct) ? r.vwapSidePct : null,
    aboveVwap, vwap: vwap == null ? null : Math.round(vwap * 100) / 100, path: path3m(bars), aligned,
  };
}

function chainUrl(sym) {
  const s = String(sym || '').trim().toUpperCase();
  if (!s) return null;
  return INDEX.has(s) ? '/heatmap.html' : `/option-chains.html?q=${encodeURIComponent(s)}`;
}

function delaySec(at, eventAt) { return isNum(at) && isNum(eventAt) ? Math.round((at - eventAt) / 1000) : null; }

module.exports = { stockContext, path3m, vwapOf, chainUrl, delaySec, istHHMM, INDEX };
