#!/usr/bin/env node
'use strict';
/**
 * tools/plan-b-a-index.js — PLAN-B option A (TASKS T20): index-only re-cut of the Phase 4 confirm run. Paper / research only. 0 Dhan calls.
 *
 *   node tools/plan-b-a-index.js        → bt-data/phase4/plan-b-a/result-index.json + reports/plan-b-a-index-<day>.md
 *
 * PRE-REGISTERED (written 2026-10-13 12:1x IST, before any index-only number was computed; PLAN-B.md §2):
 *  - Source = the Phase 4 confirm run (bt-data/phase4/out-2026-10-11-confirm, config sha256 335c500f…6e57053) — no re-simulation.
 *  - Universe = the underlyings that run marked kind 'index' and did not exclude (NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX).
 *  - Same thresholds, same exits, NO new filter; OOS folds 1–3 only; B0 = the same 20 random-side draws of those trades.
 *  - Gate unchanged (PF ≥ 1.3, n ≥ 30, beats B0, ≥ 30 underlying-days, vs random > 95th pct); a pass is REPORTED, never enabled.
 *  - Bonferroni: this cut is one more trial → 5 cuts × 14 families.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..'); // was old-PC hardcoded path
const P4 = path.join(ROOT, 'bt-data', 'phase4');
const SRC_OUT = path.join(P4, 'out-2026-10-11-confirm');
const SRC_RESULT = path.join(P4, 'result-2026-10-11-confirm.json');
const OUT_DIR = path.join(P4, 'plan-b-a');
const { evaluate, TRIALS } = require(path.join(ROOT, 'tools', 'a8-liquid25.js'));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const TRIALS_A = { ...TRIALS, cutsSoFar: [...TRIALS.cutsSoFar, 'PLAN-B A index-only'] };

function indexUniverse(res) {
  const excluded = new Set(res.coverage.excluded.map((e) => e.sym));
  return res.coverage.perUnderlying.filter((c) => c.kind === 'index' && !excluded.has(c.sym)).map((c) => c.sym).sort();
}

/** pure: OOS trades + B0 rows of the given result files, kept only when the trade is an index trade */
function collect(results, H, nb) {
  const trades = [], b0 = [];
  for (const r of results) {
    if (r.error || r.excluded) continue;
    if (r.b0.length === r.trades.length * nb) r.trades.forEach((t, i) => { t.b0Net = r.b0.slice(i * nb, i * nb + nb).map((b) => (isNum(b.netRs) ? b.netRs : null)); });
    for (const t of r.trades) { t.fold = H.foldOf(t.day); if (t.kind === 'index') trades.push(t); }
    for (const b of r.b0) { b.fold = H.foldOf(b.day); if (!b.kind || b.kind === 'index') b0.push(b); }
  }
  return { trades, b0 };
}

function run() {
  const RUN = require(path.join(ROOT, 'bt-phase4-run.js'));
  const H = require(path.join(ROOT, 'bt-phase4.js'));
  const res = JSON.parse(fs.readFileSync(SRC_RESULT, 'utf8'));
  const syms = indexUniverse(res);
  const results = syms.map((s) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(SRC_OUT, `${s}.json.gz`)))));
  const { trades, b0 } = collect(results, H, H.STUDY.b0Draws);
  const out = evaluate(trades, b0, RUN, H, TRIALS_A);
  const result = { generatedAt: new Date().toISOString(), cut: 'PLAN-B A index-only', task: 'T20', dhanCalls: 0, universe: syms, source: path.relative(ROOT, SRC_OUT), ...out };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'result-index.json'), JSON.stringify(result, null, 1) + '\n');
  fs.writeFileSync(path.join(ROOT, 'reports', `plan-b-a-index-${result.generatedAt.slice(0, 10)}.md`), report(result));
  console.log(JSON.stringify(Object.fromEntries(Object.entries(out.families).map(([k, f]) => [k, [f.oos.n, f.oos.pf, f.b0.pf, f.vsRandom.pct, f.oos.days, f.decision]]))));
}

function report(R) {
  const f2 = (v) => (isNum(v) ? v.toFixed(2) : '—');
  const pass = Object.entries(R.families).filter(([, f]) => /GATE PASSED/.test(f.decision)).map(([k]) => k);
  return [
    '# PLAN-B રસ્તો A — ફક્ત index (T20) · Phase 4 confirm run નો re-cut',
    '',
    `- બનાવ્યું ${R.generatedAt} (UTC) · tools/plan-b-a-index.js · Dhan calls 0 · સ્રોત ${R.source.replace(/\\/g, '/')}`,
    `- Index: ${R.universe.join(', ')} · ફક્ત OOS (fold 1–3) · નિયમ, exit, ખર્ચ બધું Phase 4 જેવું જ; કોઈ નવો filter નહીં (પહેલાં લખેલું, tool ના માથે)`,
    `- Gate: PF ≥ 1.3, n ≥ 30, B0 કરતાં સારું, ≥ 30 underlying-day, random કરતાં > 95th pct · Bonferroni: ${R.trials.nTrials} trial → ${R.trials.bonferroniPct} pct`,
    `- **પરિણામ: ${pass.length ? 'gate પાસ (ફક્ત report, ચાલુ નહીં): ' + pass.join(', ') : 'એક પણ family પાસ નથી'}** — બધું INFO ONLY રહે છે.`,
    '',
    '| Family | n | Win % | PF ખર્ચ પછી | B0 PF | vs random pct | Bonferroni | underlying-days | fold PF 1 / 2 / 3 | નિર્ણય |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...Object.entries(R.families).map(([k, f]) => `| ${k} | ${f.oos.n} | ${isNum(f.oos.winPct) ? f.oos.winPct : '—'} | ${f2(f.oos.pf)} | ${f2(f.b0.pf)} | ${isNum(f.vsRandom.pct) ? f.vsRandom.pct : '—'} | ${f.beatsBonferroni === null ? '—' : f.beatsBonferroni ? 'હા' : 'ના'} | ${isNum(f.oos.days) ? f.oos.days : '—'} | ${[1, 2, 3].map((x) => f2(f.folds[x].pf)).join(' / ')} | ${f.decision} |`),
    '',
    'સાદી ભાષામાં: index માં ખર્ચ ઓછો છે એટલે આંકડા stock કરતાં થોડા સારા દેખાય, પણ "થોડું સારું" એટલે "પાસ" નહીં. ખરીદીની કોઈ family ખર્ચ પછી નફો નથી બતાવતી.',
    '',
  ].join('\n');
}

module.exports = { indexUniverse, collect, report, TRIALS_A };
if (require.main === module) run();
