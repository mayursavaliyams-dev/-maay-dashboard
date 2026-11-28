#!/usr/bin/env node
'use strict';
/**
 * tools/a8-liquid25.js — PLAN-B option B (APPROVALS A8, TASKS T61). Paper / research only. 0 Dhan calls.
 *
 *   node tools/a8-liquid25.js freeze     rank stocks by TRAIN-window liquidity → reports/a8-liquid25-list.md + json + sha256
 *   node tools/a8-liquid25.js recut      re-cut the Phase 4 OOS trades (bt-data/phase4/out-2026-10-11-confirm) to the frozen 25
 *
 * PRE-REGISTERED (written before any OOS number of the 25 was computed):
 *  - Liquidity window = the 60 NSE sessions immediately BEFORE the first test fold (2026-04-10): no look-ahead.
 *  - Universe = Phase 4 stocks (indices out) that the confirm run INCLUDED (coverage ≥ 80 %), minus LICI / TRENT / VEDL
 *    (spot / strike on different price scales, bt-data/phase4/spot-strike-check-2026-10-11.json — a data rule).
 *  - A stock needs ATM data on ≥ 48 of the 60 sessions (80 %).
 *  - Per session: Σ over the day's 5-min ATM stamps of the ATM CE + ATM PE candle volume (shares) and ₹ turnover (volume × close);
 *    stale share = candles with volume 0 (Dhan forward-fills untraded candles) ÷ candles.
 *  - Spread: the cache holds NO bid / ask. The pipeline's spread (route D, bt-data/spread-map-result.json) was measured
 *    2026-09-17 → 2026-10-06 = INSIDE test fold 3, so ranking on it would be look-ahead. It is SHOWN, never ranked on.
 *    The in-window spread proxy used for the rank is the stale-candle share (an untraded candle = no tight two-sided market).
 *  - Score = rank(median daily ATM ₹ turnover, high first) + rank(stale share, low first); ties → higher turnover.
 *    ₹ turnover instead of share volume: share volume favours large-lot penny options (one tick = several % of premium).
 *    Raw share volume is shown beside it.
 *  - Top 25 by score. Frozen with sha256 of the canonical JSON before the re-cut runs; recut refuses a changed list.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const DATA = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-phase4-data.js');
const P4 = path.join(ROOT, 'bt-data', 'phase4');
const A8D = path.join(P4, 'a8');
const LIST_JSON = path.join(A8D, 'liquid25.json');
const LIST_MD = path.join(ROOT, 'reports', 'a8-liquid25-list.md');
const SRC_OUT = path.join(P4, 'out-2026-10-11-confirm');
const SRC_RESULT = path.join(P4, 'result-2026-10-11-confirm.json');
const FIRST_TEST = '2026-04-10';
const N_SESS = 60, MIN_SESS = 48, TOP = 25;
const BAD_SCALE = ['LICI', 'TRENT', 'VEDL'];
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const median = DATA.median;
const r1 = (v) => (isNum(v) ? Math.round(v * 10) / 10 : null);
const r3 = (v) => (isNum(v) ? Math.round(v * 1000) / 1000 : null);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function trainSessions() {
  const all = DATA.tradingDays().filter((d) => d < FIRST_TEST && !DATA.MUHURAT.has(d));
  return all.slice(-N_SESS);
}

function routeDSpread() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'bt-data', 'spread-map-result.json'), 'utf8'));
    return new Map((j.perStockExclDte01 || j.perStock || []).map((r) => [r.sym, r.medPool]));
  } catch (_) { return new Map(); }
}

function freeze() {
  if (fs.existsSync(LIST_JSON)) { console.log(`already frozen: ${LIST_JSON} — refusing to re-rank (delete only on purpose)`); return; }
  const res = JSON.parse(fs.readFileSync(SRC_RESULT, 'utf8'));
  const included = res.coverage.perUnderlying.filter((c) => c.kind === 'stock' && !res.coverage.excluded.some((e) => e.sym === c.sym)).map((c) => c.sym);
  const sess = trainSessions();
  const spr = routeDSpread();
  const rows = [], dropped = [];
  for (const sym of included) {
    if (BAD_SCALE.includes(sym)) { dropped.push({ sym, why: 'spot/strike scale defect (data rule)' }); continue; }
    const opt = DATA.loadOptions(sym);
    const vols = [], turns = []; let candles = 0, stale = 0;
    for (const d of sess) {
      const D = opt.days.get(d); if (!D || !D.atm.size) continue;
      let v = 0, rs = 0, n = 0;
      for (const [t, k] of D.atm) for (const ty of ['CE', 'PE']) {
        const b = (D.legs.get(`${ty}|${k}`) || []).find((x) => x.t === t); if (!b) continue;
        n++; candles++; const vv = isNum(b.v) ? b.v : 0; if (!(vv > 0)) stale++; v += vv; rs += vv * b.c;
      }
      if (n >= 40) { vols.push(v); turns.push(rs); }
    }
    if (vols.length < MIN_SESS) { dropped.push({ sym, why: `ATM data on ${vols.length} of ${N_SESS} train sessions (< ${MIN_SESS})` }); continue; }
    rows.push({ sym, sessions: vols.length, medDayVol: median(vols), medDayTurnRs: median(turns), staleShare: candles ? stale / candles : null, routeDSpreadPct: spr.has(sym) ? spr.get(sym) : null });
  }
  const byTurn = rows.slice().sort((a, b) => b.medDayTurnRs - a.medDayTurnRs); byTurn.forEach((r, i) => { r.rankTurn = i + 1; });
  const byStale = rows.slice().sort((a, b) => a.staleShare - b.staleShare); byStale.forEach((r, i) => { r.rankStale = i + 1; });
  rows.forEach((r) => { r.score = r.rankTurn + r.rankStale; });
  rows.sort((a, b) => a.score - b.score || b.medDayTurnRs - a.medDayTurnRs);
  rows.forEach((r, i) => { r.rank = i + 1; });
  const list = rows.slice(0, TOP).map((r) => r.sym);
  const frozen = { rule: 'score = rank(median daily ATM CE+PE ₹ turnover desc) + rank(stale-candle share asc); top 25', window: { from: sess[0], to: sess[sess.length - 1], sessions: sess.length, beforeFirstTest: FIRST_TEST },
    excludedBadScale: BAD_SCALE, list };
  const canon = JSON.stringify(frozen);
  const hash = sha256(canon);
  fs.mkdirSync(A8D, { recursive: true });
  fs.writeFileSync(LIST_JSON, JSON.stringify({ ...frozen, sha256: hash, frozenAt: new Date().toISOString(), ranked: rows.map((r) => ({ ...r, medDayTurnRs: Math.round(r.medDayTurnRs), staleShare: r3(r.staleShare) })), dropped }, null, 1) + '\n');
  const fmtCr = (v) => (v / 1e7).toFixed(2);
  const md = [
    '# A8 — liquid-25 F&O stocks, frozen BEFORE the out-of-sample re-cut',
    '',
    `Frozen ${new Date(Date.now() + 330 * 60000).toISOString().slice(0, 16).replace('T', ' ')} IST by tools/a8-liquid25.js freeze. 0 Dhan calls (cache only).`,
    `sha256 of the canonical list JSON: \`${hash}\` (bt-data/phase4/a8/liquid25.json; recut refuses a list whose hash differs).`,
    '',
    `Liquidity window: the ${sess.length} NSE sessions ${sess[0]} → ${sess[sess.length - 1]}, immediately before the first test fold (${FIRST_TEST}). No test-window data used.`,
    'Rule (pre-registered): score = rank(median daily ATM CE+PE ₹ turnover, high first) + rank(share of ATM 5-min candles with volume 0, low first); top 25.',
    'Spread: the cache has no bid/ask. The pipeline spread (route D) was measured 2026-09-17 → 2026-10-06, inside test fold 3 → shown for reference only, NOT used to rank (it would be look-ahead).',
    `Left out before ranking: ${BAD_SCALE.join(', ')} (spot/strike scale defect); stocks with ATM data on < ${MIN_SESS} of ${N_SESS} sessions: ${dropped.filter((d) => !BAD_SCALE.includes(d.sym)).length}.`,
    '',
    '| # | Stock | median daily ATM ₹ turnover (₹ cr) | median daily ATM volume (shares) | stale-candle share % | route D spread % (reference, test window) |',
    '|---|---|---|---|---|---|',
    ...rows.slice(0, TOP).map((r) => `| ${r.rank} | ${r.sym} | ${fmtCr(r.medDayTurnRs)} | ${Math.round(r.medDayVol).toLocaleString('en-IN')} | ${r1(100 * r.staleShare)} | ${isNum(r.routeDSpreadPct) ? r.routeDSpreadPct : '—'} |`),
    '',
    `Ranked in total: ${rows.length} stocks. Next five (not in the list): ${rows.slice(TOP, TOP + 5).map((r) => r.sym).join(', ')}.`,
    '',
  ].join('\n');
  fs.writeFileSync(LIST_MD, md);
  console.log(JSON.stringify({ hash, list, ranked: rows.length, dropped: dropped.length }, null, 1));
}

function recut() {
  const RUN = require(path.join(ROOT, 'bt-phase4-run.js'));
  const H = require(path.join(ROOT, 'bt-phase4.js'));
  const F = JSON.parse(fs.readFileSync(LIST_JSON, 'utf8'));
  const canon = JSON.stringify({ rule: F.rule, window: F.window, excludedBadScale: F.excludedBadScale, list: F.list });
  if (sha256(canon) !== F.sha256) throw new Error('liquid25.json changed after freezing — refusing');
  const keep = new Set(F.list);
  const trades = [], b0 = [];
  const nb = H.STUDY.b0Draws;
  for (const sym of F.list) {
    const r = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(SRC_OUT, `${sym}.json.gz`))));
    if (r.error || r.excluded) continue;
    if (r.b0.length === r.trades.length * nb) r.trades.forEach((t, i) => { t.b0Net = r.b0.slice(i * nb, i * nb + nb).map((b) => (isNum(b.netRs) ? b.netRs : null)); });
    for (const t of r.trades) { t.fold = H.foldOf(t.day); if (keep.has(t.sym)) trades.push(t); }
    for (const b of r.b0) { b.fold = H.foldOf(b.day); b0.push(b); }
  }
  const out = evaluate(trades, b0, RUN, H);
  const result = { generatedAt: new Date().toISOString(), cut: 'A8 liquid-25', listSha256: F.sha256, list: F.list, source: path.relative(ROOT, SRC_OUT), ...out };
  fs.writeFileSync(path.join(A8D, 'result-a8.json'), JSON.stringify(result, null, 1) + '\n');
  console.log(JSON.stringify(Object.fromEntries(Object.entries(out.families).map(([k, f]) => [k, f.oos ? [f.oos.n, f.oos.winPct, f.oos.pf, f.b0.pf, f.vsRandom.pct, f.decision] : f.decision])), null, 0));
}

/** the Phase 4 statistics + decision for a set of trades (shared with tools/a12-timeframes.js) */
const TRIALS = { cutsSoFar: ['Phase 4 confirm 2026-10-11', 'A8 liquid-25', 'A12 15-min', 'A12 60-min'], familiesPerCut: 14 };
function evaluate(trades, b0, RUN, H, trials = TRIALS) {
  const ids = ['F1', 'F2', 'F3', ...Array.from({ length: 9 }, (_, i) => `F4.${i + 1}`), 'F5', 'F7'];
  const nTrials = trials.cutsSoFar.length * trials.familiesPerCut;
  const needPct = 100 * (1 - 0.05 / nTrials);
  const families = {};
  for (const id of ids) {
    const oos = trades.filter((t) => t.family === id && t.fold > 0);
    const s = RUN.famStats(oos);
    const B = RUN.b0Stats(b0.filter((b) => b.family === id && b.fold > 0));
    const okT = oos.filter((t) => t.sim && !t.sim.skipped && isNum(t.sim.netRs));
    const vr = RUN.b0Percentile(okT, s.pf);
    const folds = Object.fromEntries([1, 2, 3].map((f) => { const x = RUN.famStats(oos.filter((t) => t.fold === f)); return [f, { n: x.n, pf: x.pf }]; }));
    let d = id === 'F7' ? { decision: 'MEASURE ONLY', why: [] } : H.decide({ n: s.n, pf: s.pf, exp: s.exp, days: s.days }, B);
    if (d.decision === 'PAPER ON') d = { decision: 'GATE PASSED → INFO_ONLY (owner: report, do not enable)', why: [] };
    if (id !== 'F7' && !(isNum(vr.pct) && vr.pct > 95)) d = { decision: 'INFO ONLY', why: [...d.why, `vs random ${vr.pct} ≤ 95th pct`] };
    families[id] = { oos: { n: s.n, winPct: s.winPct, winLo: s.winLo, winHi: s.winHi, pf: s.pf, exp: s.exp, days: s.days, closeOnlyPf: s.closeOnlyPf }, b0: { pf: B.pf, exp: B.exp }, vsRandom: vr,
      beatsBonferroni: isNum(vr.pct) ? vr.pct >= needPct : null, folds, decision: d.decision, why: d.why };
  }
  return { trials: { ...trials, nTrials, bonferroniPct: Math.round(needPct * 100) / 100 }, families };
}

module.exports = { evaluate, TRIALS, trainSessions };
if (require.main === module) {
  const cmd = process.argv[2];
  if (cmd === 'freeze') freeze(); else if (cmd === 'recut') recut(); else console.log('usage: node tools/a8-liquid25.js freeze|recut');
}
