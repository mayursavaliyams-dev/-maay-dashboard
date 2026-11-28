#!/usr/bin/env node
'use strict';
/**
 * bt-mismatch-daily.js — docs/208 T3: the nine OI-price mismatch types of oi-mismatch.js as DAY-OVER-DAY analogues,
 * 12 years of NSE bhavcopies.
 *
 *   node --max-old-space-size=8192 bt-mismatch-daily.js
 *
 * SAME DEFINITIONS: oi-mismatch.js is required read-only and only its pure functions are called — deltasOf() (the
 * changes between two snapshots, like with like), statsOf()/zOf() (z against the symbol's own history, strictly earlier
 * samples), judge() (the nine types, zMin 1, flatZ 0.5, minHist 20, strength = clamp(round(2.5 x geometric mean of the
 * legs' capped z)), 1, 10)), and the module's expected direction (expect 0 | -priceDir | the type's own).
 * The snapshots are daily: "then" = the stock's previous session, "now" = t; stamps are 15 minutes apart so the module's
 * sqrt(15/gap) scaling is exactly 1 (a daily change is z-scored against daily changes).
 *   option snapshot (types 1, 2, 6, 7, 8, 9): per strike, OI summed over the option contracts (both expiries in the file)
 *     present on BOTH days (like with like; roll-neutral); spot = CM close.
 *   futures snapshot (types 3, 4, 5): futures OI summed over all expiries (bhav-equity futOi; then = futOi - futChgOi,
 *     the same contracts' prior OI), as the module's "oiu" source (docs/204 §4: one source per type).
 * Outcome: the next session, in the type's implied direction: open->close idiosyncratic (PRIMARY, tradable),
 * open->close raw, close->close idio/raw (NOT tradable). Type 5 has no direction: |move| lift.
 * Split train 2014-09..2020-12 / test 2021..2026-10-07; docs/195 gates + Bonferroni over the nine types.
 */
const fs = require('fs');
const path = require('path');
const L = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-oi-daily-lib.js');
const OM = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/oi-mismatch.js');      // pure functions only
const V = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-validate.js');

const OUT = path.join(L.ROOT, 'bt-data', 'mismatch-daily-result.json');
const SEED = 2083;
const COSTS = [0.0010, 0.0005, 0.0020];
const CAP = OM.DEFAULTS.baselineCap;           // 300 samples per (source, symbol, metric)
const STEP_MS = 15 * 60e3;                     // stamps 15 min apart -> sqrt(15/gap) = 1
const OPT_TYPES = new Set([1, 2, 6, 7, 8, 9]), FUT_TYPES = new Set([3, 4, 5]);
const STRONG = OM.DEFAULTS.minStrength;        // 7 — the live alert threshold
const ALPHA = 0.05, M_BONF = 9;

const DEVIATIONS = [
  'Window: day over day (t-1 close -> t close) instead of 15 minutes; snapshot stamps are set 15 min apart so oi-mismatch.deltasOf applies no sqrt scaling and every z is a daily change against the symbol\'s own daily changes (300-sample baseline = the module\'s cap, >= 20 needed = the module\'s minHist).',
  'Option OI per strike = sum over the contracts present on both days among the (up to) two expiries in bhav-stocks (strikes +-10%); summing expiries keeps the roll week from reading as unwinding. The live module reads one chain (the sweep) — stated, not identical.',
  'Types 3-5 use FUTURES OI only (docs/208: "futures OI from bhav-equity"), summed over expiries: then = futOi - futChgOi (the prior OI of the same contracts), now = futOi. The live module uses NSE OI spurts (futures + options) for stocks.',
  'Spot = CM close (t) and the previous session\'s close (t-1). Corporate-action days (detected factor or dropped kind, detection copied from bt-premove.js) are excluded and add no baseline sample.',
  'Detection = any strength (all legs pass zMin 1); strength >= 7 (the live alert threshold) is a second variant, counted as trials. One detection per stock-day per type (the module keeps the strongest variant of a type).',
  'Direction = the module\'s expect (types 8, 9: against the price move of t; others: their fixed fade direction). Type 5 (no direction): |idiosyncratic open->close| lift, raw and normalised by the stock\'s own trailing 20-session mean, vs all stock-days with a judged futures snapshot.',
  'Close->close outcomes are NOT tradable (entry at the close the signal needed): reported, counted as trials, never primary. Idiosyncratic = minus the median of all F&O stocks that day (hedge cost not charged).',
  'Bonferroni over the nine types: z = mean net / the larger of the two block-bootstrap SEs, z* = Phi^-1(1 - 0.05/(2*9)); a type PASSES only with the docs/195 gates AND |z| >= z* in its implied direction.',
  'CONTROLS: the price leg alone (z(dP) >= 1 rally faded / <= -1 fall faded), next-session open->close, with the type-minus-control difference bootstrapped on the same resamples. They test whether the OI leg adds anything; they are not candidate signals and are not counted as DSR trials.',
  'Deflated Sharpe counts every directional variant (8 types x 2 strength cuts x 4 outcomes = 64); the gate uses the smaller of the null-variance and empirical-variance DSR.',
];

function main() {
  const t0 = Date.now();
  const base = new Map();                     // `${src}|${sym}|${metric}` -> [[at, value]]
  const push = (key, at, v) => { let a = base.get(key); if (!a) { a = []; base.set(key, a); } a.push([at, v]); if (a.length > CAP) a.shift(); };
  const rows = [];                            // { i, sym, hits: [{type, strength, expect}], judgedOpt, judgedFut }
  const cnt = { stockDays: 0, caOrDrop: 0, noPrev: 0, optNoRows: 0, optJudged: 0, futNoOi: 0, futJudged: 0 };
  const skipReasons = {};
  const P = L.runPass({
    label: 'T3',
    onStockDay(x) {
      cnt.stockDays++;
      if (x.drop || x.caKind !== 'none') { cnt.caOrDrop++; return; }
      if (!x.prevOk) { cnt.noPrev++; return; }
      const atNow = x.i * STEP_MS, atThen = (x.i - 1) * STEP_MS;
      const row = { i: x.i, sym: x.sym, hits: [], judgedOpt: false, judgedFut: false };
      /* option snapshot pair, like with like */
      if (x.rowsT && x.rowsPrev) {
        const prev = new Map();
        for (const r of x.rowsPrev) if (r[1] !== null && L.fin(r[5])) prev.set(r[0] + '|' + r[1] + '|' + (r[2] ? 1 : 0), r[5]);
        const now = new Map(), then = new Map();
        for (const r of x.rowsT) {
          if (r[1] === null || !L.fin(r[5])) continue;
          const o0 = prev.get(r[0] + '|' + r[1] + '|' + (r[2] ? 1 : 0)); if (o0 === undefined) continue;
          const sN = now.get(r[1]) || { k: r[1], ce: null, pe: null }, sT = then.get(r[1]) || { k: r[1], ce: null, pe: null };
          const f = r[2] ? 'pe' : 'ce';
          sN[f] = (sN[f] || 0) + r[5]; sT[f] = (sT[f] || 0) + o0;
          now.set(r[1], sN); then.set(r[1], sT);
        }
        if (now.size) {
          const d = OM.deltasOf({ src: 'sweep', sym: x.sym, at: atThen, spot: x.lastClose, strikes: [...then.values()] },
            { src: 'sweep', sym: x.sym, at: atNow, spot: x.e.c, strikes: [...now.values()] }, 15, OM.DEFAULTS.zoneStrikes);
          const J = OM.judge(d, (m) => OM.statsOf(base.get(`opt|${x.sym}|${m}`), atNow), { types: OPT_TYPES });
          for (const h of J.hits) row.hits.push({ type: h.type, strength: h.strength, expect: OM.TYPE[h.type].expect === 0 ? 0 : (-h.priceDir || OM.TYPE[h.type].expect) });
          for (const s of J.skips) { const k = s.replace(/n=\d+/, 'n=..'); skipReasons[k] = (skipReasons[k] || 0) + 1; }
          for (const m of OM.METRICS) if (L.fin(d.norm[m])) push(`opt|${x.sym}|${m}`, atNow, d.norm[m]);
          row.judgedOpt = true; cnt.optJudged++;
        } else cnt.optNoRows++;
      } else cnt.optNoRows++;
      /* futures OI pair (the module's "oiu" path) */
      const e = x.e;
      if (L.fin(e.foi) && L.fin(e.fchg) && e.foi - e.fchg > 0) {
        const d = OM.deltasOf({ src: 'oiu', sym: x.sym, at: atThen, spot: x.lastClose, oi: e.foi - e.fchg }, { src: 'oiu', sym: x.sym, at: atNow, spot: e.c, oi: e.foi }, 15);
        const J = OM.judge(d, (m) => OM.statsOf(base.get(`fut|${x.sym}|${m}`), atNow), { types: FUT_TYPES });
        const stP = OM.statsOf(base.get(`fut|${x.sym}|dP`), atNow);
        row.zP = stP.n >= OM.DEFAULTS.minHist ? OM.zOf('dP', d.norm.dP, stP) : null; row.dP = d.raw.dP;     // price leg alone, for the controls
        for (const h of J.hits) row.hits.push({ type: h.type, strength: h.strength, expect: OM.TYPE[h.type].expect === 0 ? 0 : (-h.priceDir || OM.TYPE[h.type].expect) });
        for (const m of ['dP', 'dOI']) if (L.fin(d.norm[m])) push(`fut|${x.sym}|${m}`, atNow, d.norm[m]);
        row.judgedFut = true; cnt.futJudged++;
      } else cnt.futNoOi++;
      if (row.judgedOpt || row.judgedFut) rows.push(row);
    },
  });
  console.log(`T3 pass: ${P.D} calendar days, ${P.secs.toFixed(0)}s; stock-days ${cnt.stockDays}, judged rows ${rows.length}`);

  const trail = L.trailingAbsOcIdio(P);
  const drops = {}, R = [];
  for (const r of rows) {
    const o = L.nextOutcome(P, r.i, r.sym);
    if (o.why) { drops[o.why] = (drops[o.why] || 0) + 1; continue; }
    R.push({ ...r, ...o, isTrain: P.days[r.i] < L.SPLIT, embargoOk: P.days[r.i] < L.SPLIT ? P.days[o.j] < L.SPLIT : true, norm: trail(r.sym, r.i) });
  }
  const train = R.filter((r) => r.isTrain), test = R.filter((r) => !r.isTrain);
  const detections = {};
  for (const [nm, set] of [['train', train], ['test', test]]) {
    detections[nm] = {};
    for (let t = 1; t <= 9; t++) {
      const all = set.filter((r) => r.hits.some((h) => h.type === t)), strong = all.filter((r) => r.hits.some((h) => h.type === t && h.strength >= STRONG));
      const judged = set.filter((r) => (FUT_TYPES.has(t) ? r.judgedFut : r.judgedOpt)).length;
      detections[nm][`T${t}`] = { judged, any: all.length, rate: L.r4(all.length / judged), strength7: strong.length };
    }
  }
  console.log(`rows with an outcome: train ${train.length}, test ${test.length}; dropped ${JSON.stringify(drops)}`);
  console.log('detections', JSON.stringify(detections.test));

  const U = L.makeBoot(P, SEED);
  const OUTS = [
    { k: 'ocIdio', tradable: true, f: 't+1 open->close minus F&O median' },
    { k: 'oc', tradable: true, f: 't+1 open->close raw' },
    { k: 'ccIdio', tradable: false, f: 't+1 close->close (CA-adjusted) minus F&O median (NOT tradable)' },
    { k: 'cc', tradable: false, f: 't+1 close->close raw (NOT tradable)' },
  ];
  const STR = [{ k: 'any', min: 1 }, { k: 'strength7', min: STRONG }];
  const res = {}, all = [];
  for (let t = 1; t <= 9; t++) {
    const T = OM.TYPE[t];
    res[`T${t}`] = { name: T.name, legs: T.variants, expect: T.expect, source: FUT_TYPES.has(t) ? 'futures OI' : 'option OI per strike' };
    if (T.expect === 0) continue;
    for (const s of STR) {
      res[`T${t}`][s.k] = {};
      for (const oc of OUTS) {
        const mk = (set) => { const tr = []; for (const r of set) { const h = r.hits.find((x) => x.type === t && x.strength >= s.min); if (!h || !h.expect) continue; const v = r[oc.k]; if (!L.fin(v)) continue; tr.push({ i: r.i, g: h.expect * v }); } return tr; };
        const trTrain = mk(train.filter((r) => r.embargoOk));
        const trainStats = trTrain.length ? { n: trTrain.length, meanGross: L.r6(L.mean(trTrain.map((x) => x.g))), net010: L.r6(L.mean(trTrain.map((x) => x.g)) - COSTS[0]), hitRate: L.r4(trTrain.filter((x) => x.g > 0).length / trTrain.length) } : { n: 0 };
        const v = L.evalVariant(mk(test), U, P, COSTS, trainStats);
        v.outcome = oc.f; v.tradable = oc.tradable;
        res[`T${t}`][s.k][oc.k] = v; all.push(v);
      }
    }
  }
  const nTrials = all.length;
  L.finalizeDsr(all, nTrials);
  const zStar = V.normInv(1 - ALPHA / (2 * M_BONF));
  for (let t = 1; t <= 9; t++) {
    const p = res[`T${t}`].any && res[`T${t}`].any.ocIdio;
    if (!p || !p.n) continue;
    p.bonferroni = { zStar: L.r3(zStar), zNet: p.zNet, passes: p.zNet >= zStar };
    p.verdictWithBonferroni = p.verdict === 'PASS' && p.zNet >= zStar ? 'PASS' : 'FAIL';
    res[`T${t}`].primary = 'any/ocIdio at 0.10%';
  }

  /* type 5 (no direction): |move| lift vs every stock-day with a judged futures snapshot */
  function sizeLift(t, minS, normalised) {
    const s1 = new Float64Array(U.n), c1 = new Float64Array(U.n), s2 = new Float64Array(U.n), c2 = new Float64Array(U.n);
    let A = 0, B = 0, C = 0, E = 0; const byYear = {};
    for (const r of test) {
      if (!r.judgedFut || !L.fin(r.ocIdio)) continue;
      const v = normalised ? (L.fin(r.norm) && r.norm > 0 ? Math.abs(r.ocIdio) / r.norm : NaN) : Math.abs(r.ocIdio);
      if (!L.fin(v)) continue;
      const p = U.pos[r.i]; if (p < 0) continue;
      const y = L.yearOf(P.days[r.i]); const by = (byYear[y] = byYear[y] || { a: 0, b: 0, c: 0, e: 0 });
      s2[p] += v; c2[p]++; C += v; E++; by.c += v; by.e++;
      if (r.hits.some((h) => h.type === t && h.strength >= minS)) { s1[p] += v; c1[p]++; A += v; B++; by.a += v; by.b++; }
    }
    if (!B) return { nSignal: 0 };
    const bt = L.bootRatioOfMeans(s1, c1, s2, c2, U);
    const ci = Object.fromEntries(L.BLOCKS.map((Lb) => [Lb, [L.r4(L.pctl(bt[Lb], 0.025)), L.r4(L.pctl(bt[Lb], 0.975))]]));
    const se = Math.max(...L.BLOCKS.map((Lb) => L.sdArr(bt[Lb])));
    const lift = (A / B) / (C / E);
    const years = Object.keys(byYear).sort();
    const yUp = years.filter((y) => byYear[y].b && (byYear[y].a / byYear[y].b) / (byYear[y].c / byYear[y].e) > 1).length;
    const z = se > 0 ? (lift - 1) / se : NaN;
    const gate = { liftAbove1BothCIs: L.BLOCKS.every((Lb) => ci[Lb][0] > 1), majorityYears: yUp > years.length / 2, bonferroni: z >= zStar };
    return { nSignal: B, nAll: E, lift: L.r4(lift), ci95: ci, z: L.r3(z), zStar: L.r3(zStar), yearsLiftAbove1: `${yUp}/${years.length}`, gate, verdict: Object.values(gate).every(Boolean) ? 'SIZE-LIFT (not P&L)' : 'NO SIZE LIFT',
      byYear: Object.fromEntries(years.map((y) => [y, L.r4(byYear[y].b ? (byYear[y].a / byYear[y].b) / (byYear[y].c / byYear[y].e) : NaN)])) };
  }
  /* CONTROLS (not candidate signals, not counted as trials): the price leg alone, faded — does the OI leg add anything? */
  function diffBoot(trA, trB) {
    const sa = new Float64Array(U.n), ca = new Float64Array(U.n), sb = new Float64Array(U.n), cb = new Float64Array(U.n);
    for (const t of trA) { const p = U.pos[t.i]; if (p >= 0) { sa[p] += t.g; ca[p]++; } }
    for (const t of trB) { const p = U.pos[t.i]; if (p >= 0) { sb[p] += t.g; cb[p]++; } }
    const ci = {};
    for (const Lb of L.BLOCKS) {
      const arr = new Float64Array(L.BOOT);
      for (let b = 0; b < L.BOOT; b++) { const w = U.W[Lb][b]; let A = 0, B = 0, C = 0, E = 0; for (let p = 0; p < U.n; p++) { const ww = w[p]; if (ww) { A += ww * sa[p]; B += ww * ca[p]; C += ww * sb[p]; E += ww * cb[p]; } } arr[b] = B && E ? A / B - C / E : NaN; }
      ci[Lb] = [L.r6(L.pctl(arr, 0.025)), L.r6(L.pctl(arr, 0.975))];
    }
    const mA = trA.reduce((a, t) => a + t.g, 0) / trA.length, mB = trB.reduce((a, t) => a + t.g, 0) / trB.length;
    return { typeMinusControl: L.r6(mA - mB), ci95: ci };
  }
  const controls = {};
  const CTRL = [{ k: 'rallyFade', f: (r) => L.fin(r.zP) && r.zP >= 1 && r.dP > 0, dir: -1, types: [1, 3, 6] }, { k: 'fallFade', f: (r) => L.fin(r.zP) && r.zP <= -1 && r.dP < 0, dir: 1, types: [2, 4, 7] }];
  for (const c of CTRL) {
    controls[c.k] = { definition: c.dir < 0 ? 'z(dP) >= 1 and dP > 0 (futures-source baseline), short next session' : 'z(dP) <= -1 and dP < 0, long next session' };
    for (const ok of ['ocIdio', 'oc']) {
      const tr = []; for (const r of test) { if (!c.f(r) || !L.fin(r[ok])) continue; tr.push({ i: r.i, g: c.dir * r[ok] }); }
      const v = L.evalVariant(tr, U, P, COSTS, null);
      const o = { n: v.n, hitRate: v.hitRate, meanGross: v.meanGross, netBase: v.meanNet['net0.10pct'], ci95NetBase: v.ci95NetBase, yearsPositive: v.yearsPositive, zNet: v.zNet, vsTypes: {} };
      for (const t of c.types) {
        const trT = []; for (const r of test) { const h = r.hits.find((x) => x.type === t); if (!h || !h.expect || !L.fin(r[ok])) continue; trT.push({ i: r.i, g: h.expect * r[ok] }); }
        if (trT.length) o.vsTypes['T' + t] = diffBoot(trT, tr);
      }
      controls[c.k][ok] = o;
    }
  }
  res.T5.sizeLift = { any: { raw: sizeLift(5, 1, false), normalised: sizeLift(5, 1, true) }, strength7: { raw: sizeLift(5, STRONG, false), normalised: sizeLift(5, STRONG, true) } };

  const pc = (x, d = 3) => (L.fin(x) ? (x * 100).toFixed(d) + '%' : 'n/a');
  console.log(`\nBonferroni z* ${zStar.toFixed(2)} (m = 9).  test rows ${test.length}`);
  console.log(`${'type/strength/outcome'.padEnd(30)} ${'n'.padStart(7)} ${'hit'.padStart(7)} ${'gross'.padStart(9)} ${'net.10'.padStart(9)}  CI5 net            CI20 net           years  z      DSR    verdict`);
  for (let t = 1; t <= 9; t++) {
    if (t === 5) continue;
    for (const s of STR) for (const oc of OUTS) {
      const v = res[`T${t}`][s.k][oc.k]; if (!v || !v.n) { console.log(`T${t}/${s.k}/${oc.k}`.padEnd(30) + ' n=0'); continue; }
      const ci = (Lb) => `[${pc(v.ci95NetBase[Lb][0])}, ${pc(v.ci95NetBase[Lb][1])}]`;
      const prim = s.k === 'any' && oc.k === 'ocIdio';
      console.log(`${('T' + t + '/' + s.k + '/' + oc.k).padEnd(30)} ${String(v.n).padStart(7)} ${pc(v.hitRate, 1).padStart(7)} ${pc(v.meanGross).padStart(9)} ${pc(v.meanNet['net0.10pct']).padStart(9)}  ${ci(5).padEnd(18)} ${ci(20).padEnd(18)} ${v.yearsPositive.padEnd(6)} ${String(v.zNet).padEnd(6)} ${String(v.deflatedSharpe.dsr).padEnd(6)} ${prim ? v.verdictWithBonferroni + '  <- PRIMARY' : v.verdict}`);
    }
  }
  for (const [ck, c] of Object.entries(controls)) for (const ok of ['ocIdio', 'oc']) { const o = c[ok]; console.log(`CONTROL ${ck}/${ok}: n ${o.n}, hit ${pc(o.hitRate, 1)}, gross ${pc(o.meanGross)}, net ${pc(o.netBase)}, CI5 ${JSON.stringify(o.ci95NetBase[5])}, years ${o.yearsPositive}; type - control: ${Object.entries(o.vsTypes).map(([t, d]) => `${t} ${pc(d.typeMinusControl)} CI5 [${pc(d.ci95[5][0])}, ${pc(d.ci95[5][1])}] CI20 [${pc(d.ci95[20][0])}, ${pc(d.ci95[20][1])}]`).join('; ')}`); }
  for (const [sk, o] of Object.entries(res.T5.sizeLift)) for (const [nk, x] of Object.entries(o)) console.log(`T5 ${sk} ${nk}: n ${x.nSignal}, lift ${x.lift}, CI5 ${JSON.stringify(x.ci95 && x.ci95[5])}, CI20 ${JSON.stringify(x.ci95 && x.ci95[20])}, z ${x.z}, years ${x.yearsLiftAbove1} -> ${x.verdict}`);
  console.log('\nDEVIATIONS:'); DEVIATIONS.forEach((d, k) => console.log(`  ${k + 1}. ${d}`));

  const verdicts = {}; for (let t = 1; t <= 9; t++) verdicts[`T${t}`] = t === 5 ? res.T5.sizeLift.any.normalised.verdict : (res[`T${t}`].any.ocIdio.verdictWithBonferroni || 'FAIL (n=0)');
  const out = {
    study: 'docs/208 T3 — daily OI-price mismatch types 1-9 -> next session', generatedAt: new Date().toISOString(), runtimeSec: Math.round((Date.now() - t0) / 1000),
    config: { START: L.START, SPLIT: L.SPLIT, MAX_DAY: L.MAX_DAY, BOOT: L.BOOT, BLOCKS: L.BLOCKS, SEED, COSTS, moduleDefaults: OM.DEFAULTS, sdFloor: OM.SD_FLOOR, STRONG, zStar: L.r3(zStar) },
    counts: cnt, passCounts: P.cnt, corporateActions: P.caCount, unreadableFiles: P.unreadable, outcomeDrops: drops, judgeSkipReasons: skipReasons, detections,
    nTrials, verdicts, types: res, controls, DEVIATIONS,
  };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  console.log(`\nverdicts ${JSON.stringify(verdicts)}\nSaved ${OUT} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}
main();
