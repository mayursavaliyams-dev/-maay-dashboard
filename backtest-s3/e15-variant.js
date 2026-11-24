'use strict';
/**
 * backtest-s3/e15-variant.js — E15 variants (frozen in STRATEGY-S3-E15.md). Pure functions, read-only on early915/.
 * V1: A1 passes when (open-low)/open <= 0.001 (DOWN: (high-open)/open <= 0.001).
 * V2: A4 cap 4.0 % (UP 0.5..4.0, DOWN -4.0..-0.5). V3 = V1 + V2. Everything else = the frozen E14 T1 rule.
 */
const R = require('../early915/rules');
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const VARIANTS = Object.freeze({ V1: { tol: 0.001, cap: R.TH.chgMax }, V2: { tol: 0, cap: 4.0 }, V3: { tol: 0.001, cap: 4.0 } });

/** Candidate side of one engine state under a variant, or null. ev = R.evaluate(...) result, lv = levels. */
function variantSide(ev, lv, variant) {
  const v = VARIANTS[variant]; if (!v || !ev || !ev.up || !lv || !isNum(lv.prevClose)) return null;
  const chg = (ev.ltp - lv.prevClose) / lv.prevClose * 100;
  for (const s of [ev.up, ev.down]) {
    const up = s.side === 'UP';
    const A1 = up ? (ev.open - ev.low) / ev.open <= v.tol + (v.tol ? 1e-12 : 0) && ev.open >= ev.low : (ev.high - ev.open) / ev.open <= v.tol + (v.tol ? 1e-12 : 0) && ev.high >= ev.open;
    const A1ok = v.tol === 0 ? s.checks.A1 : A1;
    const A4 = up ? chg >= R.TH.chgMin && chg <= v.cap : chg <= -R.TH.chgMin && chg >= -v.cap;
    const checks = { ...s.checks, A1: A1ok, A4 };
    if (Object.values(checks).every(Boolean) && s.tabCount >= R.TH.tabsNeeded) return { ...s, checks, candidate: true };
  }
  return null;
}
/** Same ranking/limit as e14-run selectArm. */
function selectVariant(states, levels, variant) {
  const c = [];
  for (const st of states) {
    if (st.excluded || !st.ev || !st.ev.up) continue;
    const side = variantSide(st.ev, levels[st.symbol], variant);
    if (side) c.push({ st, side });
  }
  c.sort((a, b) => (b.side.tabCount - a.side.tabCount) || ((b.st.ev.rvol || 0) - (a.st.ev.rvol || 0)) || (a.st.symbol < b.st.symbol ? -1 : 1));
  return c.slice(0, R.TH.maxConfirm);
}
module.exports = { VARIANTS, variantSide, selectVariant };
