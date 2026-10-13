'use strict';
/**
 * backtest-s3/tables.js — STRATEGY-S3 v1 §10 tables shared by run.js (underlying, R) and options.js (₹): main table,
 * per year, per regime, random baseline percentiles, walk-forward with PBO, deflated Sharpe, equity CSV.
 * make({ SIMS, SEED, VARIANTS, ACC, OUT, strategySha, LABEL }) → { tables(trades, gaps), equityCsv(trades), acc(key) }
 * A trade row: { v, g, s, d, y, dir, r, trend, strength, vol, era, expiryDay, resultDay, budgetDay } — r = R or ₹.
 */
const fs = require('fs');
const path = require('path');
const C = require('./core.js');
function make({ SIMS, SEED, VARIANTS, OUT, strategySha, LABEL, GROUPS = ['index', 'stocks'] }) {
const ACC = new Map();
function acc(key) { let a = ACC.get(key); if (!a) { a = { pos: new Float64Array(SIMS), neg: new Float64Array(SIMS) }; ACC.set(key, a); } return a; }
/* ---------- tables ---------- */
function randomPct(keys, realPf) {
  const pos = new Float64Array(SIMS), neg = new Float64Array(SIMS); let any = false;
  for (const k of keys) { const a = ACC.get(k); if (!a) continue; any = true; for (let s = 0; s < SIMS; s++) { pos[s] += a.pos[s]; neg[s] += a.neg[s]; } }
  if (!any) return null;
  const pfs = []; for (let s = 0; s < SIMS; s++) pfs.push(neg[s] > 0 ? pos[s] / neg[s] : pos[s] > 0 ? Infinity : 0);
  pfs.sort((a, b) => a - b);
  const below = realPf === null ? null : pfs.filter((x) => x < realPf).length;
  return { median: pfs[Math.floor(SIMS / 2)], p95: pfs[Math.floor(SIMS * 0.95)], pct: below === null ? null : (100 * below) / SIMS };
}
function cell(rows, keys) {
  const s = C.summary(rows.map((r) => r.r));
  if (!s.n) return { n: 0 };
  const rp = randomPct(keys, s.pf);
  return { ...s, random: rp, beatsRandom: rp && s.pf !== null ? s.pf > rp.p95 : null };
}
function decision(c, yearsPos) {
  if (!c.n || c.n < 30) return '—';
  const ok = c.pf >= 1.3 && c.n >= 100 && c.beatsRandom === true && yearsPos >= 0.7;
  return ok ? 'PROMISING' : 'NOT PROMISING';
}
function tables(trades, gaps) {
  const groups = GROUPS;
  const out = { strategy: 'STRATEGY-S3 v1', strategySha1: strategySha, builtAt: new Date().toISOString(), sims: SIMS, seed: SEED, trials: VARIANTS.length * groups.length, label: LABEL, main: [], perYear: [], regimes: [], walkForward: {}, gaps };
  for (const g of groups) for (const V of VARIANTS) {
    const rows = trades.filter((t) => t.g === g && t.v === V.id); if (!rows.length) continue;
    const years = [...new Set(rows.map((r) => r.y))].sort();
    const per = years.map((y) => { const rr = rows.filter((r) => r.y === y); return { year: y, ...cell(rr, [`${g}|${V.id}|Y${y}`]) }; });
    out.perYear.push({ group: g, variant: V.id, rows: per });
    const all = cell(rows, years.map((y) => `${g}|${V.id}|Y${y}`));
    const wins = per.filter((p) => p.n >= 1).map((p) => p.winPct);
    const yrsPos = per.filter((p) => p.n >= 1 && p.avgR > 0).length / Math.max(1, per.filter((p) => p.n >= 1).length);
    out.main.push({ variant: V.id, group: g, years: `${years[0]}–${years[years.length - 1]}`, n: all.n, winPct: all.winPct, winRange: [Math.min(...wins), Math.max(...wins)], pf: all.pf, randomPct: all.random && all.random.pct, randomP95: all.random && all.random.p95, maxDD: all.maxDD, avgR: all.avgR, yearsPositive: yrsPos, dsr: C.deflatedSharpe(rows.map((r) => r.r), VARIANTS.length), decision: decision(all, yrsPos) });
    for (const dim of ['trend', 'strength', 'vol', 'era']) {
      const vals = [...new Set(rows.map((r) => r[dim]))].sort();
      for (const val of vals) { const rr = rows.filter((r) => r[dim] === val); out.regimes.push({ group: g, variant: V.id, dim, val, ...cell(rr, [`${g}|${V.id}|${dim}=${val}`]) }); }
    }
    for (const tag of ['expiryDay', 'resultDay', 'budgetDay']) { const rr = rows.filter((r) => r[tag]); if (rr.length) out.regimes.push({ group: g, variant: V.id, dim: tag, val: true, ...C.summary(rr.map((r) => r.r)) }); }
  }
  /* walk-forward: for test year Y, the variant with the best PF on Y-3..Y-1 (n ≥ 30) */
  for (const g of groups) {
    const series = []; let pboBelow = 0, pboN = 0;
    for (let Y = 2020; Y <= 2026; Y++) {
      const train = VARIANTS.map((V) => { const rr = trades.filter((t) => t.g === g && t.v === V.id && t.y >= Y - 3 && t.y <= Y - 1); return { V, s: C.summary(rr.map((r) => r.r)) }; }).filter((x) => x.s.n >= 30 && x.s.pf !== null);
      if (!train.length) { series.push({ year: Y, pick: null, why: 'no variant with n ≥ 30 in the 3 train years' }); continue; }
      train.sort((a, b) => b.s.pf - a.s.pf);
      const pick = train[0].V;
      const test = trades.filter((t) => t.g === g && t.v === pick.id && t.y === Y);
      const oosAll = VARIANTS.map((V) => ({ id: V.id, s: C.summary(trades.filter((t) => t.g === g && t.v === V.id && t.y === Y).map((r) => r.r)) })).filter((x) => x.s.n > 0 && x.s.pf !== null).sort((a, b) => a.s.pf - b.s.pf);
      const rank = oosAll.findIndex((x) => x.id === pick.id);
      if (rank >= 0 && oosAll.length > 1) { pboN++; if (rank < (oosAll.length - 1) / 2) pboBelow++; }
      series.push({ year: Y, pick: pick.id, trainPf: train[0].s.pf, trainN: train[0].s.n, test: cell(test, [`${g}|${pick.id}|Y${Y}`]), oosRank: rank >= 0 ? `${rank + 1} of ${oosAll.length} (1 = worst)` : null });
    }
    const keys = series.filter((x) => x.pick).map((x) => `${g}|${x.pick}|Y${x.year}`);
    const rows = trades.filter((t) => t.g === g && series.some((x) => x.pick === t.v && x.year === t.y));
    const tot = cell(rows, keys);
    const yrs = series.filter((x) => x.test && x.test.n > 0);
    const yrsPos = yrs.filter((x) => x.test.avgR > 0).length / Math.max(1, yrs.length);
    out.walkForward[g] = { series, total: tot, yearsPositive: yrsPos, pbo: pboN ? pboBelow / pboN : null, pboN, decision: decision(tot, yrsPos) };
  }
  return out;
}
function equityCsv(trades) {
  const keys = [...new Set(trades.map((t) => `${t.g}|${t.v}`))].sort();
  const byKey = new Map(keys.map((k) => [k, new Map()]));
  for (const t of trades) { const m = byKey.get(`${t.g}|${t.v}`); m.set(t.d, (m.get(t.d) || 0) + t.r); }
  const dates = [...new Set(trades.map((t) => t.d))].sort();
  const cum = keys.map(() => 0);
  const lines = ['date,' + keys.join(',')];
  for (const d of dates) { keys.forEach((k, i) => { cum[i] += byKey.get(k).get(d) || 0; }); lines.push(d + ',' + cum.map((x) => x.toFixed(2)).join(',')); }
  fs.writeFileSync(path.join(OUT, 'equity.csv'), lines.join('\n'));
}

return { tables, equityCsv, acc, ACC };
}
module.exports = { make };
