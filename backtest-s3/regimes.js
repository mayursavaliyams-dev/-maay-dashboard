'use strict';
/**
 * backtest-s3/regimes.js — STRATEGY-S3 v1 §4 / §9 daily context shared by every S3 study (moved out of run.js unchanged):
 * prev-day / prev-week levels + CPR + ADX (dailyContext), NIFTY vs daily EMA 200 (niftyTrend), India VIX band (vixLevel),
 * bhavcopy expiry era (eraOf), ADX band, Union Budget days. Previous-day values only (no look-ahead).
 */
const C = require('./core.js');
const D = require('./data.js');

const BUDGET = new Set(['2017-02-01', '2018-02-01', '2019-02-01', '2019-07-05', '2020-02-01', '2021-02-01', '2022-02-01', '2023-02-01', '2024-02-01', '2024-07-23', '2025-02-01', '2026-02-01']);

/* ---------- daily context: prev-day / prev-week levels, regimes ---------- */
const mondayOf = (d) => { const x = new Date(d + 'T00:00:00Z'); const wd = (x.getUTCDay() + 6) % 7; return new Date(x - wd * 86400e3).toISOString().slice(0, 10); };
function dailyContext(daily) {
  daily = daily.filter((r) => Number.isFinite(r.h) && Number.isFinite(r.l) && Number.isFinite(r.c) && r.h > 0).sort((a, b) => (a.date < b.date ? -1 : 1));
  const dedup = []; for (const r of daily) if (!dedup.length || dedup[dedup.length - 1].date !== r.date) dedup.push(r);
  const adx = C.adx14(dedup);
  const weeks = new Map(); for (const r of dedup) { const w = mondayOf(r.date); const x = weeks.get(w); if (!x) weeks.set(w, { h: r.h, l: r.l }); else { x.h = Math.max(x.h, r.h); x.l = Math.min(x.l, r.l); } }
  const wkeys = [...weeks.keys()].sort();
  const dates = dedup.map((r) => r.date);
  /** context for trade date d: previous trading day's bar & ADX, previous completed week */
  return (d) => {
    let lo = 0, hi = dates.length - 1, p = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (dates[m] < d) { p = m; lo = m + 1; } else hi = m - 1; }
    if (p < 0) return null;
    const pr = dedup[p];
    const wk = mondayOf(d); let wi = -1; lo = 0; hi = wkeys.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (wkeys[m] < wk) { wi = m; lo = m + 1; } else hi = m - 1; }
    const pw = wi >= 0 ? weeks.get(wkeys[wi]) : null;
    const cp = C.cpr(pr.h, pr.l, pr.c);
    return { prevDate: pr.date, levels: { pdH: pr.h, pdL: pr.l, pdC: pr.c, pwH: pw ? pw.h : null, pwL: pw ? pw.l : null, ...cp }, adx: adx[p], close: pr.c };
  };
}
function niftyTrend() {
  const d = D.dailyIndex('NIFTY'); const e = C.emaSeries(d.map((r) => r.c), 200); const dates = d.map((r) => r.date);
  return (day) => { let p = -1; for (let lo = 0, hi = dates.length - 1; lo <= hi;) { const m = (lo + hi) >> 1; if (dates[m] < day) { p = m; lo = m + 1; } else hi = m - 1; } return p >= 0 && e[p] !== null ? (d[p].c > e[p] ? 'BULL' : 'BEAR') : 'UNKNOWN'; };
}
function vixLevel() {
  const d = D.dailyIndex('INDIAVIX'); const dates = d.map((r) => r.date);
  return (day) => { let p = -1; for (let lo = 0, hi = dates.length - 1; lo <= hi;) { const m = (lo + hi) >> 1; if (dates[m] < day) { p = m; lo = m + 1; } else hi = m - 1; } if (p < 0) return 'UNKNOWN'; const v = d[p].c; return v < 13 ? 'LOW' : v <= 20 ? 'NORMAL' : 'HIGH'; };
}
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function eraOf(expList) {
  if (!expList || !expList.length) return () => ({ era: 'UNKNOWN', expiryDay: null });
  return (day) => {
    let i = expList.findIndex((e) => e >= day); if (i < 0) return { era: 'UNKNOWN', expiryDay: false };
    const e = expList[i];
    const kind = expList.filter((x) => x.slice(0, 7) === e.slice(0, 7)).length >= 3 ? 'weekly' : 'monthly';   // ≥ 3 expiries in that month
    return { era: `${kind}-${WD[new Date(e + 'T00:00:00Z').getUTCDay()]}`, expiryDay: e === day, expiry: e };
  };
}
const adxBand = (a) => (a === null || a === undefined ? 'UNKNOWN' : a > 25 ? 'TRENDING' : a < 20 ? 'RANGE' : 'MIXED');

module.exports = { BUDGET, mondayOf, dailyContext, niftyTrend, vixLevel, eraOf, adxBand };
