#!/usr/bin/env node
'use strict';
/**
 * bt-writing-daily.js — docs/208 T2: daily CALL/PUT writing flow, 12 years of stock-option bhavcopies.
 *
 *   node --max-old-space-size=8192 bt-writing-daily.js
 *
 * Per stock-day t (pre-registered in docs/208 T2; common rules docs/195):
 *   expiry   the near expiry (first > t); if it is <= 2 calendar days away, the next one (docs/205 B universe rule)
 *   band     ATM +- 5 strikes of that expiry (ATM = strike nearest the CM close of t)
 *   rows     traded rows only: >= 25 contracts on t, and the same contract printed on t-1 (traded, OI > 0)
 *   class    writing-flow.js classify(side, OI chg %, premium chg %) — the production function, required read-only:
 *            OI >= +2% & premium < +1% -> CW/PW; OI >= +2% & premium >= +1% -> CB/PB; OI <= -2% & premium >= +1% -> CSC/PSC;
 *            OI <= -2% & premium < +1% -> UNW.   Sensitivity "strict": premium must be <= -1% for writing/unwinding.
 *   bias     [(PW below spot + CSC) - (CW above spot + PSC)] in OI change, / total band OI of t   (unit-free)
 *   signal   bias >= train 90th pct (and > 0) -> long; bias <= train 10th pct (and < 0) -> short
 *   outcome  t+1 open->close (TRADABLE: the signal needs the evening bhavcopy), idiosyncratic = stock - F&O median;
 *            also t+1 close->close (NOT tradable: entry at the close the signal needed), raw and idiosyncratic.
 *   cost     futures-equivalent 0.10% round trip (0.05% / 0.20% shown).
 * PRIMARY gated line: both tails, open->close idiosyncratic, net 0.10%.  Train 2014-09..2020-12, test 2021-01..2026-10-07.
 * Gates (docs/195): mean net > 0, both block CIs (5 and 20 days, 2,000 resamples, seeded) above 0, majority of test
 * years positive, deflated Sharpe >= 0.95 counting every variant evaluated (24). Plus |move| lift (does writing predict SIZE).
 */
const fs = require('fs');
const path = require('path');
const L = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-oi-daily-lib.js');
const WF = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/writing-flow.js');   // pure classify() only

const OUT = path.join(L.ROOT, 'bt-data', 'writing-daily-result.json');
const SEED = 208;
const BAND = 5, MIN_VOL = 25, ROLL_DAYS = 2;
const COSTS = [0.0010, 0.0005, 0.0020];
const CFG = { ...WF.SPEC.writing };          // oi_change_min_pct 2, premium_change_min_pct 1 (docs/207 §8 = config defaults)
function classifyStrict(side, oiPct, premPct) {
  if (!L.fin(oiPct) || !L.fin(premPct)) return null;
  const up = oiPct >= CFG.oi_change_min_pct, dn = oiPct <= -CFG.oi_change_min_pct;
  const pUp = premPct >= CFG.premium_change_min_pct, pDn = premPct <= -CFG.premium_change_min_pct;
  if (up) return pUp ? (side === 'CE' ? 'CB' : 'PB') : pDn ? (side === 'CE' ? 'CW' : 'PW') : null;
  if (dn) return pUp ? (side === 'CE' ? 'CSC' : 'PSC') : pDn ? 'UNW' : null;
  return null;
}

const DEVIATIONS = [
  'Classification uses writing-flow.js classify() itself (premium "down/flat" = below +1%, docs/207 §2, the owner\'s "premium down/flat"). docs/208 lists "premium change (>= +1% / <= -1%)"; the reading with a dead zone (-1%..+1% = no class) is run as the pre-declared "strict" sensitivity and counted as trials.',
  'Expiry: docs/208 says "near expiry". The owner\'s config rule (docs/205 B: next expiry if <= 2 days left) is applied, because OI of an expiring contract falls as positions roll and would read as unwinding/covering. Calendar days. If the next expiry is not in the file the row is dropped and counted.',
  'Previous-session premium: the t-1 close counts only if the contract traded on t-1 (vol > 0); an untraded contract\'s bhavcopy close is a carried or theoretical price. t: >= 25 contracts (docs/208). Rows failing either are not classified (counted).',
  'OI is used in shares as printed (both eras); the bias is a ratio of OI to OI, so lots cancel (docs/208 says "in contracts, normalised by total OI": identical value).',
  'Corporate-action days (any detected factor, or a dropped kind) are excluded as signal days: strikes and premiums are re-based on an ex-date. Detection copied verbatim from bt-premove.js into bt-oi-daily-lib.js.',
  'Signal tails need a non-zero bias (bias >= q90 AND > 0; <= q10 AND < 0) so a mass point at 0 cannot enter a tail; actual tail shares are printed.',
  'Idiosyncratic open->close = stock open->close minus the median open->close of all F&O stocks that day; a market hedge would cost extra (not charged). Raw (unhedged) variants are reported too.',
  'Close->close outcomes are NOT tradable (entry at the close the signal needed): reported, counted as trials, never the primary.',
  'Rows whose t-1 -> t or t -> t+1 spans a removed, missing or unseen session are dropped (bt-premove calendar rules). The close->close outcome is undefined when t+1 is a dropped corporate-action kind; open->close is kept (both prints are on t+1).',
  'Deflated Sharpe: bt-validate.deflatedSharpe on the per-day net series of each variant with nTrials = every variant evaluated; the gate uses the SMALLER of the DSR with the null SR variance (bt-validate default) and with the empirical variance of the variants\' Sharpes.',
  'Bootstrap: circular moving-block over TEST trading days (all days with an equity file, trade-less days included with zero weight), blocks 5 and 20, 2,000 resamples, seed 208; the statistic is the trade-weighted mean.',
];

function main() {
  const t0 = Date.now();
  const rows = [];        // { i, sym, bP, bS, nElig }
  const cnt = { stockDays: 0, caOrDrop: 0, noPrev: 0, noOptToday: 0, noOptPrev: 0, noExpiry: 0, rollNoNext: 0, noAtm: 0, noEligible: 0, totalOiZero: 0, rowsEligible: 0, rowsThinToday: 0, rowsNoPrevPrint: 0, kept: 0 };
  const clsCount = { P: {}, S: {} };
  const P = L.runPass({
    label: 'T2',
    onStockDay(x) {
      cnt.stockDays++;
      if (x.drop || x.caKind !== 'none') { cnt.caOrDrop++; return; }
      if (!x.prevOk) { cnt.noPrev++; return; }
      if (!x.rowsT) { cnt.noOptToday++; return; }
      if (!x.rowsPrev) { cnt.noOptPrev++; return; }
      const day = x.day, S = x.e.c;
      const exps = [...new Set(x.rowsT.map((r) => r[0]).filter((e) => e > day))].sort();
      if (!exps.length) { cnt.noExpiry++; return; }
      let E = exps[0];
      const dd = (Date.parse(E + 'T00:00:00Z') - Date.parse(day + 'T00:00:00Z')) / 86400e3;
      if (dd <= ROLL_DAYS) { if (!exps[1]) { cnt.rollNoNext++; return; } E = exps[1]; }
      const today = new Map(), strikes = new Set();
      for (const r of x.rowsT) { if (r[0] !== E || r[1] === null) continue; strikes.add(r[1]); today.set(r[1] + '|' + (r[2] ? 1 : 0), r); }
      const ks = [...strikes].sort((a, b) => a - b);
      if (!ks.length) { cnt.noAtm++; return; }
      let a = 0; for (let k = 1; k < ks.length; k++) if (Math.abs(ks[k] - S) < Math.abs(ks[a] - S)) a = k;
      const prev = new Map(); for (const r of x.rowsPrev) if (r[0] === E && r[1] !== null) prev.set(r[1] + '|' + (r[2] ? 1 : 0), r);
      let tot = 0, nElig = 0, numP = 0, numS = 0;
      for (let k = Math.max(0, a - BAND); k <= Math.min(ks.length - 1, a + BAND); k++) {
        const K = ks[k];
        for (const isPE of [0, 1]) {
          const r = today.get(K + '|' + isPE); if (!r) continue;
          if (r[5] > 0) tot += r[5];
          if (!(r[4] >= MIN_VOL) || !(r[3] > 0) || r[5] === null) { cnt.rowsThinToday++; continue; }
          const p = prev.get(K + '|' + isPE);
          if (!p || !(p[5] > 0) || !(p[3] > 0) || !(p[4] > 0)) { cnt.rowsNoPrevPrint++; continue; }
          nElig++; cnt.rowsEligible++;
          const side = isPE ? 'PE' : 'CE';
          const dOI = r[5] - p[5], oiPct = dOI / p[5] * 100, premPct = (r[3] / p[3] - 1) * 100;
          const contrib = (cls) => {
            if (cls === 'PW' && K < S) return dOI;
            if (cls === 'CSC') return Math.abs(dOI);
            if (cls === 'CW' && K > S) return -dOI;
            if (cls === 'PSC') return -Math.abs(dOI);
            return 0;
          };
          const cP = WF.classify(side, oiPct, premPct, CFG), cS = classifyStrict(side, oiPct, premPct);
          if (cP) clsCount.P[cP] = (clsCount.P[cP] || 0) + 1;
          if (cS) clsCount.S[cS] = (clsCount.S[cS] || 0) + 1;
          numP += contrib(cP); numS += contrib(cS);
        }
      }
      if (!nElig) { cnt.noEligible++; return; }
      if (!(tot > 0)) { cnt.totalOiZero++; return; }
      cnt.kept++;
      rows.push({ i: x.i, sym: x.sym, bP: numP / tot, bS: numS / tot, nElig });
    },
  });
  console.log(`T2 pass: ${P.D} calendar days, ${P.secs.toFixed(0)}s; stock-days ${cnt.stockDays}, bias rows ${rows.length}`);

  /* outcomes */
  const trail = L.trailingAbsOcIdio(P);
  const drops = {};
  const R = [];
  for (const r of rows) {
    const o = L.nextOutcome(P, r.i, r.sym);
    if (o.why) { drops[o.why] = (drops[o.why] || 0) + 1; continue; }
    R.push({ ...r, ...o, isTrain: P.days[r.i] < L.SPLIT, embargoOk: P.days[r.i] < L.SPLIT ? P.days[o.j] < L.SPLIT : true, norm: trail(r.sym, r.i) });
  }
  const train = R.filter((r) => r.isTrain), test = R.filter((r) => !r.isTrain);
  console.log(`rows with a next-session outcome: train ${train.length}, test ${test.length}; dropped ${JSON.stringify(drops)}`);

  /* train cut points */
  const cuts = {};
  for (const k of ['bP', 'bS']) {
    const s = Float64Array.from(rows.filter((r) => P.days[r.i] < L.SPLIT).map((r) => r[k])).sort();
    cuts[k] = { q10: L.quantile(s, 0.1), q90: L.quantile(s, 0.9), zeroShare: s.filter((v) => v === 0).length / s.length };
  }
  const tail = (r, k) => (r[k] >= cuts[k].q90 && r[k] > 0 ? 1 : r[k] <= cuts[k].q10 && r[k] < 0 ? -1 : 0);
  const tailShare = {};
  for (const k of ['bP', 'bS']) for (const [nm, set] of [['train', train], ['test', test]]) {
    const n = set.length, up = set.filter((r) => tail(r, k) === 1).length, dn = set.filter((r) => tail(r, k) === -1).length;
    tailShare[`${k}_${nm}`] = { n, top: L.r4(up / n), bottom: L.r4(dn / n) };
  }

  /* variants */
  const U = L.makeBoot(P, SEED);
  const OUTS = [
    { k: 'ocIdio', tradable: true, f: 't+1 open->close minus F&O median open->close' },
    { k: 'oc', tradable: true, f: 't+1 open->close (raw)' },
    { k: 'ccIdio', tradable: false, f: 't+1 close->close (CA-adjusted) minus F&O median (NOT tradable)' },
    { k: 'cc', tradable: false, f: 't+1 close->close (raw, NOT tradable)' },
  ];
  const SIDES = [{ k: 'both', f: [1, -1] }, { k: 'long_top', f: [1] }, { k: 'short_bottom', f: [-1] }];
  const variants = {}, all = [];
  for (const cls of [{ k: 'primary', b: 'bP' }, { k: 'strict', b: 'bS' }]) {
    variants[cls.k] = {};
    for (const sd of SIDES) {
      variants[cls.k][sd.k] = {};
      for (const oc of OUTS) {
        const mk = (set) => { const tr = []; for (const r of set) { const t = tail(r, cls.b); if (!t || !sd.f.includes(t)) continue; const v = r[oc.k]; if (!L.fin(v)) continue; tr.push({ i: r.i, g: t * v }); } return tr; };
        const trTrain = mk(train.filter((r) => r.embargoOk));
        const trainStats = trTrain.length ? { n: trTrain.length, meanGross: L.r6(L.mean(trTrain.map((t) => t.g))), net010: L.r6(L.mean(trTrain.map((t) => t.g)) - COSTS[0]), hitRate: L.r4(trTrain.filter((t) => t.g > 0).length / trTrain.length) } : { n: 0 };
        const v = L.evalVariant(mk(test), U, P, COSTS, trainStats);
        v.outcome = oc.f; v.tradable = oc.tradable;
        variants[cls.k][sd.k][oc.k] = v; all.push(v);
      }
    }
  }
  const nTrials = all.length;
  L.finalizeDsr(all, nTrials);
  const primary = variants.primary.both.ocIdio;

  /* |move| lift: does an extreme bias (either tail) predict the SIZE of the next session's idiosyncratic open->close move? */
  function sizeLift(k, normalised) {
    const s1 = new Float64Array(U.n), c1 = new Float64Array(U.n), s2 = new Float64Array(U.n), c2 = new Float64Array(U.n);
    let A = 0, B = 0, C = 0, E = 0; const byYear = {};
    for (const r of test) {
      if (!L.fin(r.ocIdio)) continue;
      const v = normalised ? (L.fin(r.norm) && r.norm > 0 ? Math.abs(r.ocIdio) / r.norm : NaN) : Math.abs(r.ocIdio);
      if (!L.fin(v)) continue;
      const p = U.pos[r.i]; if (p < 0) continue;
      const y = L.yearOf(P.days[r.i]); const by = (byYear[y] = byYear[y] || { a: 0, b: 0, c: 0, e: 0 });
      s2[p] += v; c2[p]++; C += v; E++; by.c += v; by.e++;
      if (tail(r, k) !== 0) { s1[p] += v; c1[p]++; A += v; B++; by.a += v; by.b++; }
    }
    const bt = L.bootRatioOfMeans(s1, c1, s2, c2, U);
    const ci = Object.fromEntries(L.BLOCKS.map((Lb) => [Lb, [L.r4(L.pctl(bt[Lb], 0.025)), L.r4(L.pctl(bt[Lb], 0.975))]]));
    const years = Object.keys(byYear).sort();
    const yUp = years.filter((y) => byYear[y].b && (byYear[y].a / byYear[y].b) / (byYear[y].c / byYear[y].e) > 1).length;
    return { nSignal: B, nAll: E, meanSignal: L.r6(A / B), meanAll: L.r6(C / E), lift: L.r4((A / B) / (C / E)), ci95: ci,
      liftAbove1BothCIs: L.BLOCKS.every((Lb) => ci[Lb][0] > 1), yearsLiftAbove1: `${yUp}/${years.length}`,
      byYear: Object.fromEntries(years.map((y) => [y, L.r4(byYear[y].b ? (byYear[y].a / byYear[y].b) / (byYear[y].c / byYear[y].e) : NaN)])) };
  }
  const lift = { raw: sizeLift('bP', false), normalisedByOwn20dMeanAbs: sizeLift('bP', true) };

  /* console */
  const pc = (x, d = 3) => (L.fin(x) ? (x * 100).toFixed(d) + '%' : 'n/a');
  console.log(`\ntrain cut points: primary q10 ${cuts.bP.q10.toExponential(3)} q90 ${cuts.bP.q90.toExponential(3)} (zero share ${pc(cuts.bP.zeroShare, 1)}); strict q10 ${cuts.bS.q10.toExponential(3)} q90 ${cuts.bS.q90.toExponential(3)}`);
  console.log('tail shares', JSON.stringify(tailShare));
  console.log(`\n${'variant'.padEnd(36)} ${'n'.padStart(7)} ${'hit'.padStart(7)} ${'gross'.padStart(9)} ${'net.10'.padStart(9)}  CI5 net            CI20 net           years  DSR    verdict`);
  for (const ck of Object.keys(variants)) for (const sk of Object.keys(variants[ck])) for (const ok of Object.keys(variants[ck][sk])) {
    const v = variants[ck][sk][ok]; if (!v.n) continue;
    const ci = (Lb) => `[${pc(v.ci95NetBase[Lb][0])}, ${pc(v.ci95NetBase[Lb][1])}]`;
    console.log(`${(ck + '/' + sk + '/' + ok).padEnd(36)} ${String(v.n).padStart(7)} ${pc(v.hitRate, 1).padStart(7)} ${pc(v.meanGross).padStart(9)} ${pc(v.meanNet['net0.10pct']).padStart(9)}  ${ci(5).padEnd(18)} ${ci(20).padEnd(18)} ${v.yearsPositive.padEnd(6)} ${String(v.deflatedSharpe.dsr).padEnd(6)} ${v.verdict}${ck === 'primary' && sk === 'both' && ok === 'ocIdio' ? '  <- PRIMARY' : ''}`);
  }
  console.log(`\n|move| lift (extreme bias, test, idio open->close): raw ${lift.raw.lift} CI5 ${JSON.stringify(lift.raw.ci95[5])} CI20 ${JSON.stringify(lift.raw.ci95[20])}; normalised ${lift.normalisedByOwn20dMeanAbs.lift} CI5 ${JSON.stringify(lift.normalisedByOwn20dMeanAbs.ci95[5])} CI20 ${JSON.stringify(lift.normalisedByOwn20dMeanAbs.ci95[20])} years>1 ${lift.normalisedByOwn20dMeanAbs.yearsLiftAbove1}`);
  console.log(`\nPRIMARY (both tails, open->close idiosyncratic, net 0.10%): n ${primary.n}, hit ${pc(primary.hitRate, 1)}, net ${pc(primary.meanNet['net0.10pct'])}, DSR ${primary.deflatedSharpe.dsr} -> ${primary.verdict}`);
  console.log('\nDEVIATIONS:'); DEVIATIONS.forEach((d, k) => console.log(`  ${k + 1}. ${d}`));

  const out = {
    study: 'docs/208 T2 — daily writing flow -> next session', generatedAt: new Date().toISOString(), runtimeSec: Math.round((Date.now() - t0) / 1000),
    config: { START: L.START, SPLIT: L.SPLIT, MAX_DAY: L.MAX_DAY, BOOT: L.BOOT, BLOCKS: L.BLOCKS, SEED, BAND, MIN_VOL, ROLL_DAYS, COSTS, classifyConfig: CFG, MUHURAT: L.MUHURAT, MISSING_SESSIONS: L.MISSING_SESSIONS },
    definitions: {
      bias: '[sum dOI of PW at K < spot + sum |dOI| of CSC - sum dOI of CW at K > spot - sum |dOI| of PSC] / total OI of the band (CE+PE, ATM+-5 strikes of the chosen expiry) at t',
      signal: 'long if bias >= train q90 and > 0; short if bias <= train q10 and < 0', primary: 'primary/both/ocIdio at 0.10%',
    },
    counts: cnt, passCounts: P.cnt, corporateActions: P.caCount, unreadableFiles: P.unreadable, outcomeDrops: drops, classCounts: clsCount,
    trainCuts: cuts, tailShares: tailShare, nTrials, primary, variants, sizeLift: lift,
    verdict: { primary: primary.verdict, anyVariantPass: all.some((v) => v.verdict === 'PASS') },
    DEVIATIONS,
  };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  console.log(`\nSaved ${OUT} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}
main();
