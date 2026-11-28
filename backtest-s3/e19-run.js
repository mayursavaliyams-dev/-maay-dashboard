#!/usr/bin/env node
'use strict';
/* E19 runner (PRE-REG reports/s3/E19-PREREG.md). Offline, 0 Dhan. RUN only after 15:45 on a trading day.
   node backtest-s3/e19-run.js [--runs 1000] [--out reports/s3] [--budget-sec N]
   Universe per day = E12b checkpoint dayRec.pool. 2 gated cells: A (VWAP exit), B (band exit). */
const fs = require('fs');
const path = require('path');
const R = require('../early915/rules');
const E = require('./e14-run');
const B = require('./e12b-run');
const N = require('./e19-noise');
const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const FROZEN = Object.freeze({ seed: 1419, build: { from: '2025-11-24', to: '2026-05-22' }, decide: { from: '2026-05-25', to: '2026-11-23' }, gate: { pf: 1.3, n: 100, monthsPos: 0.7, buildPf: 1.1 }, cells: 2 });

function verdict(decide, build, p95) {
  const g = FROZEN.gate, st = E.stats(decide), bs = build.length ? E.pf(build.map((t) => t.net)) : null;
  const beats = p95 !== null && st.pf !== null && st.pf > p95;
  const fails = decide.length ? [st.n < g.n && 'n<100', !(st.pf >= g.pf) && 'PF<1.3', !beats && 'not>random p95', !(st.monthsPos >= g.monthsPos) && 'months<70%', !(bs >= g.buildPf) && 'BUILD PF<1.1'].filter(Boolean) : ['NO TRADES'];
  return { st, buildPf: bs, fails, verdict: !decide.length ? 'NO TRADES' : fails.length ? 'NO EDGE' : 'PROMISING' };
}
/** prior-14-session move profiles for stock s on day (sessions ascending). */
const PP_CACHE = new Map();
function priorProfiles(prof, sessions, s, day) {
  const key = s + '|' + day; let v = PP_CACHE.get(key);
  if (!v) { v = sessions.filter((d) => d < day).slice(-N.P.minPrior).map((d) => prof[s] && prof[s][d]).filter(Boolean); PP_CACHE.set(key, v); }
  return v;
}
function main() {
  const t0 = Date.now(), RUNS = Number(opt('--runs', 1000)), OUT = path.resolve(ROOT, opt('--out', 'reports/s3'));
  const BUDGET = Number(opt('--budget-sec', 0)) * 1000;
  const CK = path.join(ROOT, 'data-s3', 'ckpt', 'e12b-2025-11-24_2026-11-23-r1000.jsonl');
  if (!fs.existsSync(CK)) { console.log('data missing: ' + CK); process.exitCode = 2; return; }
  const dayRec = {};
  for (const l of fs.readFileSync(CK, 'utf8').split(/\r?\n/)) { try { const j = JSON.parse(l); if (j.k === 'day') dayRec[j.day] = j; } catch (_) { /* torn */ } }
  const m1 = B.loadM1(), syms = Object.keys(m1).filter((s) => s !== 'NIFTY');
  const byDay = {}, prof = {}, cnt = {};
  for (const s of syms) {
    const d = (byDay[s] = {}); for (const b of m1[s]) { const k = R.istDay(b.t); (d[k] = d[k] || []).push(b); }
    const p = (prof[s] = {}); for (const k of Object.keys(d)) { cnt[k] = (cnt[k] || 0) + (d[k].length >= 300 ? 1 : 0); p[k] = N.moveProfile(d[k], R.istMs(k, 555)); }
  }
  const sessions = Object.keys(cnt).filter((d) => cnt[d] >= 100).sort();
  const days = Object.keys(dayRec).sort(), all = { A: [], B: [] };
  for (const day of days) {
    if (BUDGET > 0 && Date.now() - t0 > BUDGET) { console.log('budget reached at ' + day); process.exitCode = 3; return; }
    const d0 = R.istMs(day, 555);
    for (const s of dayRec[day].pool) {
      const bs = byDay[s] && byDay[s][day]; if (!bs) continue;
      const pp = priorProfiles(prof, sessions, s, day); if (pp.length < N.P.minPrior) continue;
      for (const k of ['A', 'B']) { const r = N.simNoise(bs, d0, pp, k); if (r) all[k].push({ ...r, day, s, optPct: 0 }); }
    }
  }
  const inR = (d, w) => d >= w.from && d <= w.to, result = [];
  for (const k of ['A', 'B']) {
    const dec = all[k].filter((t) => inR(t.day, FROZEN.decide)), bld = all[k].filter((t) => inR(t.day, FROZEN.build));
    const rng = E.mulberry32(FROZEN.seed), pfs = [];
    for (let r = 0; r < RUNS && dec.length; r++) {
      const net = [];
      for (const t of dec) {
        const rec = dayRec[t.day], d0 = R.istMs(t.day, 555), pool = rec.pool.filter((s) => byDay[s] && byDay[s][t.day]);
        for (let q = 0; q < 20 && pool.length; q++) {
          const s = pool[Math.floor(rng() * pool.length)], fm = 30 + Math.floor(rng() * 286), pp = priorProfiles(prof, sessions, s, t.day);
          if (pp.length < N.P.minPrior) continue;
          const y = N.simNoise(byDay[s][t.day], d0, pp, k, { forceSide: rng() < 0.5 ? 'UP' : 'DOWN', forceMin: fm });
          if (y) { net.push(y.net); break; }
        }
      }
      pfs.push(E.pf(net));
    }
    const p95 = B.pctile(pfs, 0.95), v = verdict(dec, bld, p95);
    result.push({ cell: k, gated: true, ...v.st, buildN: bld.length, buildPf: v.buildPf, randomP95: p95, gateFails: v.fails, verdict: v.verdict });
  }
  const out = { study: 'S3-E19 noise-area', frozen: 'reports/s3/E19-PREREG.md', createdAt: new Date().toISOString(), FROZEN, caveats: ['underlying only', 'survivorship: current F&O list', 'Bonferroni: 2 cells'], elapsedSec: Math.round((Date.now() - t0) / 1000), result };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'E19-result.json'), JSON.stringify(out, null, 1));
  const f = (x, d = 2) => (x === null || x === undefined ? '—' : x.toFixed(d));
  const rows = result.map((r) => `| ${r.cell} | ${r.n} | ${f(r.pf)} | ${f(r.win, 1)} | ${f(r.randomP95)} | ${f(r.buildPf)} | ${r.verdict} ${r.gateFails.join(', ')} |`);
  fs.writeFileSync(path.join(OUT, 'E19-RESULT.md'), `# E19 પરિણામ (noise-area, DECIDE ${FROZEN.decide.from}..${FROZEN.decide.to})\n\n| exit | n | PF | win % | random p95 | BUILD PF | verdict |\n|---|---|---|---|---|---|---|\n${rows.join('\n')}\n\nGate PF≥1.3, n≥100, >random p95, ≥70 % months +, BUILD PF≥1.1; 2 cells (Bonferroni). Underlying only.\n`);
  console.log('wrote', path.join(OUT, 'E19-result.json'));
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { FROZEN, verdict, priorProfiles, main };
