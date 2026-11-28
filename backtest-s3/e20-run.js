#!/usr/bin/env node
'use strict';
/* E20 runner (PRE-REG reports/s3/E20-PREREG.md). Offline, 0 Dhan. RUN only after 15:45.
   node backtest-s3/e20-run.js [--runs 1000] [--out reports/s3] */
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const R = require('../early915/rules');
const E = require('./e14-run');
const N = require('./e20-nifty-mom');
const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const FROZEN = Object.freeze({ seed: 1420, build: { from: '2025-11-24', to: '2026-05-22' }, decide: { from: '2026-05-25', to: '2026-11-23' }, gate: { pf: 1.3, n: 100, monthsPos: 0.7, buildPf: 1.1 } });

function loadNifty() {
  const dir = path.join(ROOT, 'data-s3', 'e14', 'idx', 'NIFTY'), seen = new Map();
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.json.gz')) : []) {
    let j; try { j = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString('utf8')); } catch (_) { continue; }
    if (!j || !j.t) continue;
    for (let i = 0; i < j.t.length; i++) { const t = j.t[i] * 1000; if (!seen.has(t)) seen.set(t, { t, o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i] }); }
  }
  return [...seen.values()].filter((b) => [b.o, b.c].every(Number.isFinite)).sort((a, b) => a.t - b.t);
}
function verdict(decide, build, p95) {
  const g = FROZEN.gate, st = E.stats(decide), bs = build.length ? E.pf(build.map((t) => t.net)) : null;
  const beats = p95 !== null && st.pf !== null && st.pf > p95;
  const fails = decide.length ? [st.n < g.n && 'n<100', !(st.pf >= g.pf) && 'PF<1.3', !beats && 'not>random p95', !(st.monthsPos >= g.monthsPos) && 'months<70%', !(bs >= g.buildPf) && 'BUILD PF<1.1'].filter(Boolean) : [];
  return { st, buildPf: bs, fails, verdict: !decide.length ? 'NO TRADES' : fails.length ? 'NO EDGE' : 'PROMISING' };
}
function main() {
  const t0 = Date.now(), RUNS = Number(opt('--runs', 1000)), OUT = path.resolve(ROOT, opt('--out', 'reports/s3'));
  const bars = loadNifty(); if (!bars.length) { console.log('data missing: NIFTY idx bars'); process.exitCode = 2; return; }
  const byDay = {}; for (const b of bars) { const k = R.istDay(b.t); (byDay[k] = byDay[k] || []).push(b); }
  const days = Object.keys(byDay).filter((d) => d >= FROZEN.build.from && d <= FROZEN.decide.to && byDay[d].length >= 300).sort();
  const run = (cost) => days.map((day) => { const r = N.simDay(byDay[day], R.istMs(day, 555), { costPct: cost }); return r && { ...r, day }; }).filter(Boolean);
  const inR = (d, w) => d >= w.from && d <= w.to, result = [];
  for (const [cell, cost] of [['main 0.03%', N.P.costPct], ['cost 0.06%', N.P.costPctHigh]]) {
    const all = run(cost), dec = all.filter((t) => inR(t.day, FROZEN.decide)), bld = all.filter((t) => inR(t.day, FROZEN.build));
    const rng = E.mulberry32(FROZEN.seed), pfs = [];
    for (let r = 0; r < RUNS && dec.length; r++) {
      const net = []; for (const t of dec) { const y = N.simDay(byDay[t.day], R.istMs(t.day, 555), { forceSide: rng() < 0.5 ? 1 : -1, costPct: cost }); if (y) net.push(y.net); }
      pfs.push(E.pf(net));
    }
    const s = pfs.filter((x) => x !== null).sort((a, b) => a - b), p95 = s.length ? s[Math.min(s.length - 1, Math.floor(0.95 * s.length))] : null;
    const v = verdict(dec, bld, p95); result.push({ cell, cost, gated: cell.startsWith('main'), ...v.st, buildN: bld.length, buildPf: v.buildPf, randomP95: p95, gateFails: v.fails, verdict: v.verdict });
  }
  const out = { study: 'S3-E20 NIFTY 09:45->15:00-15:30', frozen: 'reports/s3/E20-PREREG.md', createdAt: new Date().toISOString(), FROZEN, vix: 'VIX not held - informational cell skipped', caveats: ['NIFTY spot index proxy, not futures', 'costs stated'], sessions: days.length, result, elapsedSec: Math.round((Date.now() - t0) / 1000) };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'E20-result.json'), JSON.stringify(out, null, 1));
  const f = (x, d = 2) => (x === null || x === undefined ? '—' : x.toFixed(d));
  const rows = result.map((r) => `| ${r.cell} | ${r.n} | ${f(r.pf)} | ${f(r.win, 1)} | ${f(r.randomP95)} | ${f(r.buildPf)} | ${r.verdict} ${r.gateFails.join(', ')} |`);
  fs.writeFileSync(path.join(OUT, 'E20-RESULT.md'), `# E20 પરિણામ (NIFTY 09:45 → 15:00–15:30, DECIDE ${FROZEN.decide.from}..${FROZEN.decide.to})\n\n| cell | n | PF | win % | random p95 | BUILD PF | verdict |\n|---|---|---|---|---|---|---|\n${rows.join('\n')}\n\nNIFTY spot proxy; VIX ડેટા મળ્યો નથી (informational cell skipped). Gate: માત્ર main cell.\n`);
  console.log('wrote', path.join(OUT, 'E20-result.json'));
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { FROZEN, verdict, loadNifty, main };
