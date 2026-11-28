#!/usr/bin/env node
'use strict';
/* E21 runner (PRE-REG reports/s3/E21-PREREG.md). Offline, 0 Dhan. RUN only after 15:45.
   Base = E12-14 LATE trades from the E12b checkpoint (entry >= 10:16 so IB is complete); FILTERED = narrow IB + IB break.
   node backtest-s3/e21-run.js [--runs 1000] [--out reports/s3] */
const fs = require('fs'), path = require('path');
const R = require('../early915/rules');
const E = require('./e14-run');
const B = require('./e12b-run');
const I = require('./e21-ib');
const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const FROZEN = Object.freeze({ seed: 1421, build: { from: '2025-11-24', to: '2026-05-22' }, decide: { from: '2026-05-25', to: '2026-11-23' }, gate: { pf: 1.3, n: 100, monthsPos: 0.7, buildPf: 1.1 } });

function verdict(decide, build, base, p95) {
  const g = FROZEN.gate, st = E.stats(decide), bs = build.length ? E.pf(build.map((t) => t.net)) : null, bp = base.length ? E.pf(base.map((t) => t.net)) : null;
  const beats = p95 !== null && st.pf !== null && st.pf > p95, beatsBase = bp !== null && st.pf !== null && st.pf > bp;
  const fails = decide.length ? [st.n < g.n && 'n<100', !(st.pf >= g.pf) && 'PF<1.3', !beats && 'not>random p95', !beatsBase && 'not>baseline PF', !(st.monthsPos >= g.monthsPos) && 'months<70%', !(bs >= g.buildPf) && 'BUILD PF<1.1'].filter(Boolean) : [];
  return { st, buildPf: bs, basePf: bp, fails, verdict: !decide.length ? 'NO TRADES' : st.n < g.n ? 'INSUFFICIENT_N' : fails.length ? 'NO EDGE' : 'PROMISING' };
}
function main() {
  const t0 = Date.now(), RUNS = Number(opt('--runs', 1000)), OUT = path.resolve(ROOT, opt('--out', 'reports/s3'));
  const CK = path.join(ROOT, 'data-s3', 'ckpt', 'e12b-2025-11-24_2026-11-23-r1000.jsonl');
  if (!fs.existsSync(CK)) { console.log('data missing: ' + CK); process.exitCode = 2; return; }
  const dayRec = {};
  for (const l of fs.readFileSync(CK, 'utf8').split(/\r?\n/)) { try { const j = JSON.parse(l); if (j.k === 'day') dayRec[j.day] = j; } catch (_) { /* torn */ } }
  const m1 = B.loadM1(), byDay = {};
  const base = [], kept = [];
  for (const day of Object.keys(dayRec).sort()) {
    const d0 = R.istMs(day, 555);
    for (const t of (dayRec[day].trades['E12-14'] || [])) {
      if ((t.entryT - d0) / 60000 < I.P.minEntryMin) continue;
      const bars = (byDay[t.s + day] = byDay[t.s + day] || (m1[t.s] || []).filter((b) => R.istDay(b.t) === day));
      const k = I.keep(t, bars, d0, dayRec[day].atr[t.s]); if (!k.eligible) continue;
      const tr = { ...t, day, optPct: t.optPct || 0 }; base.push(tr); if (k.keep) kept.push(tr);
    }
  }
  const inR = (d, w) => d >= w.from && d <= w.to;
  const dec = kept.filter((t) => inR(t.day, FROZEN.decide)), bld = kept.filter((t) => inR(t.day, FROZEN.build)), bdec = base.filter((t) => inR(t.day, FROZEN.decide));
  const rng = E.mulberry32(FROZEN.seed), pfs = [];
  for (let r = 0; r < RUNS && dec.length && bdec.length; r++) { const net = []; for (let q = 0; q < dec.length; q++) net.push(bdec[Math.floor(rng() * bdec.length)].net); pfs.push(E.pf(net)); }
  const p95 = B.pctile(pfs, 0.95), v = verdict(dec, bld, bdec, p95);
  const out = { study: 'S3-E21 narrow IB', frozen: 'reports/s3/E21-PREREG.md', createdAt: new Date().toISOString(), FROZEN, baselineN: bdec.length, baselinePf: v.basePf, filtered: { ...v.st, buildN: bld.length, buildPf: v.buildPf, randomP95: p95, gateFails: v.fails, verdict: v.verdict }, caveats: ['underlying only', 'survivorship: current F&O list', 'base = E12-14 trades from E12b checkpoint, entry >= 10:16'], elapsedSec: Math.round((Date.now() - t0) / 1000) };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'E21-result.json'), JSON.stringify(out, null, 1));
  const f = (x, d = 2) => (x === null || x === undefined ? '—' : x.toFixed(d)), r = out.filtered;
  fs.writeFileSync(path.join(OUT, 'E21-RESULT.md'), `# E21 પરિણામ (narrow IB, DECIDE ${FROZEN.decide.from}..${FROZEN.decide.to})\n\n| cell | n | PF | win % | random p95 | BUILD PF | verdict |\n|---|---|---|---|---|---|---|\n| FILTERED | ${r.n} | ${f(r.pf)} | ${f(r.win, 1)} | ${f(r.randomP95)} | ${f(r.buildPf)} | ${r.verdict} ${r.gateFails.join(', ')} |\n| BASELINE (E12-14 ≥10:16) | ${bdec.length} | ${f(v.basePf)} | — | — | — | reference |\n`);
  console.log('wrote', path.join(OUT, 'E21-result.json'));
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { FROZEN, verdict, main };
