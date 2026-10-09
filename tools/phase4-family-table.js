'use strict';
/**
 * tools/phase4-family-table.js — PHASE 4 consolidated table: every signal family already backtested, one row each,
 * with trades, win %, avg R, expectancy, PF after costs, max drawdown, and the spec verdict
 * ("PF after costs < 1.3 → no live alerts for that family, propose fixes").
 *
 * Read only. Recomputes from the per-trade files the original backtests wrote where they exist; where a study
 * stored only summary statistics, the summary is quoted and the missing number is '—' with the reason (null ≠ 0).
 *   EMA T1 (docs/209)         bt-data/ema-scanner-12m-result.json  eligibleTrades (5-min, test half = day ≥ split)
 *   Writing T2 (docs/209)     bt-data/writing-daily-result.json    summary only (no per-trade list stored)
 *   Mismatch T3 (docs/209)    bt-data/mismatch-daily-result.json   summary only
 *   Reversal (docs/211)       bt-data/reversal-wf-trades.jsonl.gz  out-of-sample (fold ≠ null) rows with a side
 *   Big-move B1-B3 (docs/196) bt-data/opening-drive-result.json    trades (test half)
 *   2X/5X candidates          bt-data/candidate-hitrate-result.json (bt-candidate-hitrate.js)
 *
 * PF from a mean alone: PF = Σwins ÷ Σ|losses|, so mean net < 0 ⇔ PF < 1 exactly; mean net > 0 ⇔ PF > 1 (its size
 * unknown without the trades). That is the only inference made here.
 *
 * Usage: node tools/phase4-family-table.js [--md]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.join(__dirname, '..');
const BT = (f) => path.join(ROOT, 'bt-data', f);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r3 = (v) => (isNum(v) ? Math.round(v * 1000) / 1000 : null);
const PF_MIN = 1.3;   // spec §4 Phase 4

function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } }
/** stats of a list of net returns (fractions or R) in time order: n, win %, mean, PF, max drawdown (same unit) */
function stats(xs) {
  const n = xs.length; if (!n) return { n: 0, winPct: null, mean: null, pf: null, maxDD: null, total: null };
  let w = 0, l = 0, s = 0, peak = 0, dd = 0, wins = 0;
  for (const x of xs) { if (x > 0) { w += x; wins++; } else if (x < 0) l -= x; s += x; if (s > peak) peak = s; if (peak - s > dd) dd = peak - s; }
  return { n, winPct: wins / n * 100, mean: s / n, pf: l > 0 ? w / l : null, maxDD: dd, total: s };
}
const verdictOf = (pf, meanSign) => {
  if (isNum(pf)) return pf < PF_MIN ? 'FAIL (PF < 1.3)' : 'PASS PF rule';
  if (meanSign === -1) return 'FAIL (mean net < 0 ⇒ PF < 1)';
  return '— (PF not computable)';
};

function emaRows() {
  const j = readJson(BT('ema-scanner-12m-result.json')); if (!j) return [];
  const split = j.data.calendar.split, T = (j.eligibleTrades || []).filter((t) => t.tf === 5 && t.day >= split).sort((a, b) => (a.day + a.at).localeCompare(b.day + b.at));
  /* one per stock / day / direction, as the gated route */
  const seen = new Set(), U = []; for (const t of T) { const k = `${t.sym}|${t.day}|${t.dir}`; if (seen.has(k)) continue; seen.add(k); U.push(t); }
  const fut = stats(U.filter((t) => t.fut && isNum(t.fut.close)).map((t) => t.fut.close - 0.001));
  const optT = U.filter((t) => t.opt && t.opt.ret && isNum(t.opt.ret.close) && !t.opt.expAdj);   // the study excluded expiry day + day before
  const opt = stats(optT.map((t) => t.opt.ret.close - 0.04));
  return [
    { family: 'T1 EMA 9/21 scanner — stock (future-equivalent)', src: 'docs/209, test half', n: fut.n, winPct: r2(fut.winPct), avgR: null, avgRWhy: 'no stop in the rule → no R unit', expectancyPct: r3(fut.mean * 100), pf: r3(fut.pf), maxDD: `${r2(fut.maxDD * 100)} % (sum of trade %)`, verdict: verdictOf(fut.pf), stored: { n: j.gated.test.n, pf: j.gated.test.profitFactor, hit: j.gated.test.hitRate } },
    { family: 'T1 EMA 9/21 scanner — ATM option to 15:14', src: 'docs/209, test half, BS model', n: opt.n, winPct: r2(opt.winPct), avgR: r3(opt.mean / 0.30), avgRWhy: 'R = return ÷ 30 % SL', expectancyPct: r3(opt.mean * 100), pf: r3(opt.pf), maxDD: `${r2(opt.maxDD / 0.30)} R`, verdict: verdictOf(opt.pf) },
  ];
}
function summaryRows() {
  const out = [];
  const w = readJson(BT('writing-daily-result.json'));
  if (w) { const p = w.primary; const m = p.meanNet['net0.10pct']; out.push({ family: 'T2 daily writing flow (CW/PW/CSC/PSC)', src: 'docs/209, 2021-2026 test', n: p.n, winPct: r2(p.hitRate * 100), avgR: null, avgRWhy: 'no stop → no R', expectancyPct: r3(m * 100), pf: null, pfWhy: 'not stored; mean net < 0 ⇒ PF < 1', maxDD: null, maxDDWhy: 'no per-trade list stored', verdict: verdictOf(null, m < 0 ? -1 : 1) }); }
  const m = readJson(BT('mismatch-daily-result.json'));
  if (m) {
    for (const [t, v] of Object.entries(m.types || {})) {
      const a = v.any && v.any.ocIdio; if (!a) continue;
      const mn = a.meanNet['net0.10pct'];
      out.push({ family: `T3 mismatch ${t} ${v.name}`, src: 'docs/209, test half', n: a.n, winPct: r2(a.hitRate * 100), avgR: null, avgRWhy: 'no stop → no R', expectancyPct: r3(mn * 100), pf: null,
        pfWhy: mn < 0 ? 'not stored; mean net < 0 ⇒ PF < 1' : 'not stored; mean net > 0 ⇒ PF > 1, size unknown', maxDD: null, maxDDWhy: 'no per-trade list stored',
        verdict: mn < 0 ? verdictOf(null, -1) : `FAIL on its pre-registered gate (${m.verdicts[t]}): z ${r2(a.zNet)} < Bonferroni ${r2(m.config.zStar)}`, studyVerdict: m.verdicts[t] });
    }
  }
  return out;
}
function reversalRows() {
  let lines = []; try { lines = zlib.gunzipSync(fs.readFileSync(BT('reversal-wf-trades.jsonl.gz'))).toString('utf8').split('\n').filter(Boolean); } catch (_) { return []; }
  const rows = lines.map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
  const spec = rows.filter((r) => r.fold !== null && r.fold !== undefined && (r.side === 'PUT' || r.side === 'CALL')).sort((a, b) => a.decisionMs - b.decisionMs);
  const R = spec.filter((r) => r.opt && r.opt.ATM && isNum(r.opt.ATM.R)).map((r) => r.opt.ATM.R);
  const s = stats(R);
  return [{ family: 'Reversal engine SPEC (shown ≥ 7 + confirmation) — ATM option', src: 'docs/211, walk-forward OOS', n: s.n, winPct: r2(s.winPct), avgR: r3(s.mean), avgRWhy: 'R after costs (charges.js)', expectancyPct: null, expectancyWhy: 'stated in R', pf: r3(s.pf), maxDD: `${r2(s.maxDD)} R`, verdict: verdictOf(s.pf), doc: 'docs/211 §0: n 201, avg R −0.121, PF 0.574, max DD 26.7 R' }];
}
function bigMoveRows() {
  const j = readJson(BT('opening-drive-result.json')); if (!j) return [];
  /* the pre-registered signal: |09:15→09:44 move| ≥ 1.5 % on ≥ 2× volume (docs/196); the trades file also holds the non-signals */
  const T = (j.trades || []).filter((t) => t.half === 'test' && Math.abs(t.move) >= 0.015 && t.volRatio >= 2).sort((a, b) => a.day.localeCompare(b.day));
  const b1 = stats(T.filter((t) => isNum(t.b1)).map((t) => t.b1 - 0.001));
  const b2 = stats(T.filter((t) => isNum(t.b2)).map((t) => t.b2 - 0.001));
  const b3T = T.filter((t) => t.opt && isNum(t.opt.b3) && !t.opt.expAdj); const b3 = stats(b3T.map((t) => t.opt.b3 - 0.04));
  const out = [
    { family: 'B1 opening drive — stock, range stop', src: 'docs/196, test half', n: b1.n, winPct: r2(b1.winPct), avgR: null, avgRWhy: 'stop is a price level, R not stored', expectancyPct: r3(b1.mean * 100), pf: r3(b1.pf), maxDD: `${r2(b1.maxDD * 100)} %`, verdict: verdictOf(b1.pf) },
    { family: 'B2 opening drive — stock, no stop', src: 'docs/196, test half', n: b2.n, winPct: r2(b2.winPct), avgR: null, avgRWhy: 'no stop → no R', expectancyPct: r3(b2.mean * 100), pf: r3(b2.pf), maxDD: `${r2(b2.maxDD * 100)} %`, verdict: verdictOf(b2.pf) },
    { family: 'B3 opening drive — ATM option (BS model, 4 % cost)', src: 'docs/196, test half', n: b3.n, winPct: r2(b3.winPct), avgR: r3(b3.mean / 0.30), avgRWhy: 'R = return ÷ 30 % (no SL in the rule — conversion only)', expectancyPct: r3(b3.mean * 100), pf: r3(b3.pf), maxDD: `${r2(b3.maxDD * 100)} % (sum of trade %)`,
      verdict: `${verdictOf(b3.pf)}${isNum(b3.pf) && b3.pf >= PF_MIN ? ' — but FAILED its pre-registered gate (CI includes 0, DSR 0.03) and the model is optimistic (docs/201: −2.01 pp)' : ''}` },
  ];
  /* the forward test on real prices (docs/201) */
  let fw = []; try { fw = fs.readFileSync(BT('opening-drive-forward.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) { /* none */ }
  const trades = fw.filter((x) => x && (x.kind === 'trade' || x.type === 'trade' || isNum(x.realGross) || (x.real && isNum(x.real.gross))));
  out.push({ family: 'B3 forward test on REAL option prices', src: 'docs/201 (running daily)', n: trades.length || null, nWhy: trades.length ? null : 'see docs/201 — 4/30 sessions, 54/100 trades (PROGRESS.md)', winPct: null, avgR: null, expectancyPct: null, pf: null, pfWhy: 'no verdict before 30 sessions / 100 trades', maxDD: null, verdict: 'WAITING (forward test incomplete)' });
  return out;
}
function candidateRows() {
  const j = readJson(BT('candidate-hitrate-result.json')); if (!j) return [];
  const out = [];
  for (const [k, lab] of [['A|2X|ALL', '2X candidate — spec 1B rule (iv-oi-ema)'], ['A|5X|ALL', '5X candidate — spec 1B rule'], ['B|2X|ALL', '2X candidate — alerts engine (measured table, walk-forward)'], ['B|5X|ALL', '5X candidate — alerts engine']]) {
    const g = j.groups[k]; if (!g) continue;
    const t = g.trade, enough = t.n >= 30;
    out.push({ family: lab, src: 'bt-candidate-hitrate.js (recorded sessions)', n: t.n, clusters: g.clusters, winPct: t.winPct, avgR: t.avgR, avgRWhy: 'R = net ÷ 30 % SL', expectancyPct: t.expectancyPct, pf: t.pf, maxDD: isNum(t.maxDDR) ? `${t.maxDDR} R` : null,
      verdict: !t.n ? 'Not enough data (n=0)' : !enough ? `Not enough data (n=${t.n})` : g.clusters < 30 ? `${verdictOf(t.pf)} — only ${g.clusters} independent underlying-days: NOT a verdict` : verdictOf(t.pf),
      reached2x: g.reached2x.text, reached5x: g.reached5x.text, slFirst: g.slFirst.text, medianMinTo2x: g.medianMinTo2x });
  }
  return out;
}
function build() { return [...emaRows(), ...summaryRows(), ...reversalRows(), ...bigMoveRows(), ...candidateRows()]; }
const cell = (v, why) => (v === null || v === undefined ? (why ? `— (${why})` : '—') : String(v));
function markdown(rows) {
  const L = ['| Family | Source | Trades | Win % | Avg R | Expectancy % / trade | PF after costs | Max DD | Verdict (PF < 1.3 rule) |', '|---|---|---|---|---|---|---|---|---|'];
  for (const r of rows) L.push(`| ${r.family} | ${r.src} | ${cell(r.n, r.nWhy)}${r.clusters ? ` (${r.clusters} underlying-days)` : ''} | ${cell(r.winPct)} | ${cell(r.avgR, r.avgRWhy)} | ${cell(r.expectancyPct, r.expectancyWhy)} | ${cell(r.pf, r.pfWhy)} | ${cell(r.maxDD, r.maxDDWhy)} | ${r.verdict} |`);
  return L.join('\n');
}
if (require.main === module) { const rows = build(); if (process.argv.includes('--md')) console.log(markdown(rows)); else console.log(JSON.stringify(rows, null, 1)); }
module.exports = { stats, verdictOf, build, markdown, PF_MIN };
