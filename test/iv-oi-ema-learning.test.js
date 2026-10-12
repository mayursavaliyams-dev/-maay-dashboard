'use strict';
/* @test:unit @test:regression — T70 (GET /api/iv-oi-ema/reversal/stats: stats.paper.trades[] in decision order,
   backtest.realPrices.rows only with ?rows=1) and T73 (GET /api/iv-oi-ema/learning: paper vs backtest gap per family,
   honest n < minN, Phase 8 proposals only after 200 outcomes, never applied). Temp files only; read only. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const REV = require('../reversal-engine.js');
const { learningView, LEARN } = require('../iv-oi-ema.js');

console.log('iv-oi-ema T70 / T73\n');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ivoe-learn-'));
const ist = (day, hm) => Date.parse(`${day}T${hm}:00+05:30`);

/* ════ T70 — paper trades[] ════ */
{
  const pdir = path.join(tmp, 'paper'); fs.mkdirSync(pdir);
  const leg = (o, R) => ({ outcome: o, R, maxMult: 1.2, strike: 100 });
  fs.writeFileSync(path.join(pdir, 'outcomes-2026-10-09.jsonl'), [
    { id: 'b', day: '2026-10-09', sym: 'ABC', kind: 'STOCK', tf: 5, type: 'TOP', shown: 7, combo: '1+9', time: '11:05', stock: { outcome: 'fail', R: -1 }, opt: { ATM: leg('fail', -1), OTM1: leg('success', 1.33) } },
    { id: 'a', day: '2026-10-09', sym: 'XYZ', kind: 'STOCK', tf: 5, type: 'BOTTOM', shown: 8, combo: '1+3+9', time: '10:20', decisionMs: ist('2026-10-09', '10:20'), stock: { outcome: 'success', R: 2 }, opt: { ATM: leg('success', 1.33), OTM1: null } },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n');
  fs.writeFileSync(path.join(pdir, 'outcomes-2026-10-08.jsonl'), JSON.stringify({ id: 'c', day: '2026-10-08', sym: 'ABC', kind: 'STOCK', tf: 5, type: 'TOP', shown: 7, combo: '9', time: '14:00', stock: null, opt: { ATM: leg('fail', -1) } }) + '\n');
  const rf = path.join(tmp, 'wf.json');
  fs.writeFileSync(rf, JSON.stringify({ generatedAt: 'x', verdict: { pass: false, pf: 0.5 }, families: {}, lookup: {}, realPrices: { days: 3, summary: { n: 2 }, rows: [{ a: 1 }, { a: 2 }] } }));
  const S = REV.getReversalStats({ paperDir: pdir, resultFile: rf });
  const T = S.paper.trades;
  ok(T.map((x) => x.id).join() === 'c,a,b', 'trades[] are the rolling outcomes rows in DECISION order (day, then decision time)');
  ok(T[2].decisionMs === ist('2026-10-09', '11:05') && T[2].decisionMsSrc === 'day+time' && T[1].decisionMsSrc === 'stored', 'a row written before T70 gets decisionMs from day + time (said: decisionMsSrc)');
  ok(Object.keys(T[1]).sort().join() === 'combo,day,decisionMs,decisionMsSrc,id,kind,opt,shown,sym,tf,time,type' && T[1].opt.ATM.outcome === 'success' && T[1].opt.ATM.R === 1.33 && T[1].opt.OTM1 === null,
    'each row has the requested shape {id, day, time, sym, kind, tf, type, shown, combo, decisionMs, opt:{ATM:{outcome,R}, OTM1}}');
  ok(!('rows' in S.backtest.realPrices) && S.backtest.realPrices.rowsOmitted === 2 && S.backtest.realPrices.summary.n === 2, 'realPrices.rows omitted by default (rowsOmitted says how many); the summary stays');
  ok(REV.getReversalStats({ paperDir: pdir, resultFile: rf, rows: true }).backtest.realPrices.rows.length === 2, 'rows: true (the route\'s ?rows=1) includes them');
  ok(REV.getReversalStats({ paperDir: path.join(tmp, 'none'), resultFile: rf }).paper.trades.length === 0, 'no paper files → trades: [] (not an error)');
  /* the routes */
  const routes = {}; const app = { get: (p, h) => { routes[p] = h; } };
  let asked = null;
  const eng = { reversalStats: (o) => { asked = o; return { ok: true, stats: {} }; }, learning: () => ({ ok: true, families: [] }), cfg: () => ({}), status: () => ({}) };
  require('../iv-oi-ema.mount.js').mount(app, { engine: eng, noTimer: true });
  const call = (p, q) => new Promise((resolve) => routes[p]({ params: {}, query: q }, { code: 200, status(c) { this.code = c; return this; }, json(j) { resolve({ code: this.code, j }); } }));
  (async () => {
    await call('/api/iv-oi-ema/reversal/stats', {}); const a1 = asked;
    await call('/api/iv-oi-ema/reversal/stats', { rows: '1' });
    ok(a1.rows === false && asked.rows === true, 'GET /reversal/stats passes ?rows=1 through (default: rows omitted)');
    const L = await call('/api/iv-oi-ema/learning', {});
    ok(L.code === 200 && L.j.ok === true, 'GET /api/iv-oi-ema/learning is mounted (read only)');
    learningTests();
    console.log(`\n${n} assertions passed`);
  })().catch((e) => { console.error(e); process.exit(1); });
}

/* ════ T73 — learning view ════ */
function learningTests() {
  const rev = (paperN, paperK, btN, btK) => ({ paper: { days: 3, rollingDays: 30, summary: { ATM: { n: paperN, k: paperK } } }, backtest: { families: { SPEC: { oos: { ATM: { n: btN, k: btK } } } } } });
  const V0 = learningView({ reversal: rev(12, 3, 413, 21), learningRows: [] });
  ok(V0.ok && V0.gapLimitPct === 20 && V0.minN === 30 && V0.minOutcomes === 200 && V0.readOnly === true, 'answer carries gapLimitPct 20, minN 30, minOutcomes 200 (the spec\'s numbers)');
  const r0 = V0.families.find((f) => f.id === 'reversal');
  ok(r0.paper.winPct === null && r0.paper.text === 'Not enough data (n=12)' && r0.backtest.winPct === 5.1 && r0.gapPct.win === null && r0.investigate === null,
    'honest: paper n=12 < 30 → "Not enough data (n=12)", no % and no gap (backtest 5.1% of 413 shown)');
  ok(r0.gapPct.fill === null && r0.gapPct.slip === null && /no fill or slippage/.test(r0.paper.fillWhy), 'fill / slippage gaps are null with the reason (no paper fill is recorded against a quote)');
  const r1 = learningView({ reversal: rev(40, 8, 400, 40), learningRows: [] }).families.find((f) => f.id === 'reversal');
  ok(r1.paper.winPct === 20 && r1.backtest.winPct === 10 && r1.gapPct.win === 100 && r1.investigate === true, 'both n ≥ 30: gap = (20 − 10) ÷ 10 = +100% > 20% → investigate');
  /* learning log: claimed P(≥2X) 0.35 on 60 alerts, 6 reached 2X; plus 150 milestone rows → 210 outcomes ≥ 200 */
  const rows = [];
  for (let i = 0; i < 60; i++) rows.push({ day: '2026-10-09', rule: 'cand2x', known: true, prob: { k: 2, p: 0.35, n: 300 }, maxMult: i < 6 ? 2.1 : 1.1 });
  for (let i = 0; i < 150; i++) rows.push({ day: '2026-10-09', rule: 'milestone', known: true, prob: null, maxMult: i % 3 ? 1.1 : 1.5 });
  rows.push({ day: '2026-10-09', rule: 'volBurst', known: false });
  const V = learningView({ reversal: rev(40, 8, 400, 40), learningRows: rows });
  const c2 = V.families.find((f) => f.id === 'alert:cand2x'), ms = V.families.find((f) => f.id === 'alert:milestone');
  ok(V.learningLog.known === 210 && V.learningLog.proposalsUnlocked && c2.outcomes.n === 60 && c2.paper.winPct === 10 && c2.backtest.winPct === 35 && c2.gapPct.win === -71.4 && c2.investigate,
    'the learning log (fixture, 211 rows) is aggregated per family: cand2x claimed 35%, realised 10% of 60 → gap −71.4% → investigate');
  ok(ms.backtest.winPct === null && ms.gapPct.win === null && ms.paper.winPct === 33.3 && /no independent backtest/.test(ms.backtest.src), 'a rule with no backtest shows its realised rate and NO gap (said why)');
  ok(c2.proposals.length === 1 && c2.proposals[0].applied === false && c2.proposals[0].from === 35 && c2.proposals[0].to === 10 && /owner only/.test(c2.proposals[0].approval) && /21 hits were expected, 6 happened/.test(c2.proposals[0].evidence),
    '≥ 200 outcomes: a proposal with from / to / evidence / n — never applied, owner only');
  ok(learningView({ reversal: rev(40, 8, 400, 40), learningRows: rows.slice(0, 100) }).families.every((f) => f.proposals.length === 0), 'fewer than 200 outcomes → no proposals at all');
  ok(LEARN.gapLimitPct === 20 && learningView({ reversal: null, reversalWhy: 'pending', learningRows: [] }).families[0].backtest.src === 'pending', 'no reversal engine → the reason is the source, nothing invented');
}
