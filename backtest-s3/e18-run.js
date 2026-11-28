#!/usr/bin/env node
'use strict';
/* E18 runner (PRE-REG reports/s3/E18-PREREG.md). Offline, 0 Dhan. RUN only after 15:45 on a trading day.
   node backtest-s3/e18-run.js [--runs 1000] [--out reports/s3] [--budget-sec N]
   Universe/ATR per day = E12b checkpoint (dayRec.pool / dayRec.atr). */
const fs = require('fs');
const path = require('path');
const R = require('../early915/rules');
const E = require('./e14-run');
const B = require('./e12b-run');
const O = require('./e18-orb');
const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const FROZEN = Object.freeze({ seed: 1418, build: { from: '2025-11-24', to: '2026-05-22' }, decide: { from: '2026-05-25', to: '2026-11-23' }, gate: { pf: 1.3, n: 100, monthsPos: 0.7, buildPf: 1.1 } });

function verdict(decide, build, p95) {
  const g = FROZEN.gate, st = E.stats(decide), bs = build.length ? E.pf(build.map((t) => t.net)) : null;
  const beats = p95 !== null && st.pf !== null && st.pf > p95;
  const fails = decide.length ? [st.n < g.n && 'n<100', !(st.pf >= g.pf) && 'PF<1.3', !beats && 'not>random p95', !(st.monthsPos >= g.monthsPos) && 'months<70%', !(bs >= g.buildPf) && 'BUILD PF<1.1'].filter(Boolean) : ['NO TRADES'];
  return { st, buildPf: bs, fails, verdict: !decide.length ? 'NO TRADES' : fails.length ? 'NO EDGE' : 'PROMISING' };
}
/** day trades for top-N RVOL stocks. volByDay[s] = {day: orVol}; sessions ascending. */
function dayTrades(day, sessions, pool, atr, byDay, volByDay) {
  const prior = sessions.filter((d) => d < day).slice(-O.P.minPrior), items = [];
  for (const s of pool) {
    const v = volByDay[s] && volByDay[s][day]; if (v == null) continue;
    const pv = prior.map((d) => volByDay[s][d]).filter((x) => x != null);
    items.push({ s, rvol: O.rvol(v, pv) });
  }
  const out = [];
  for (const it of O.rankTop(items)) {
    const bs = byDay[it.s][day], d0 = R.istMs(day, 555), r = O.simOrb(bs, d0, atr[it.s]);
    if (r) out.push({ ...r, day, s: it.s, optPct: 0 });
  }
  return out;
}
function main() {
  const t0 = Date.now(), RUNS = Number(opt('--runs', 1000)), OUT = path.resolve(ROOT, opt('--out', 'reports/s3'));
  const BUDGET = Number(opt('--budget-sec', 0)) * 1000;
  const CK = path.join(ROOT, 'data-s3', 'ckpt', 'e12b-2025-11-24_2026-11-23-r1000.jsonl');
  if (!fs.existsSync(CK)) { console.log('data missing: ' + CK); process.exitCode = 2; return; }
  const dayRec = {};
  for (const l of fs.readFileSync(CK, 'utf8').split(/\r?\n/)) { try { const j = JSON.parse(l); if (j.k === 'day') dayRec[j.day] = j; } catch (_) { /* torn */ } }
  const m1 = B.loadM1(), syms = Object.keys(m1).filter((s) => s !== 'NIFTY');
  const byDay = {}, volByDay = {}, cnt = {};
  for (const s of syms) {
    const d = (byDay[s] = {}); for (const b of m1[s]) { const k = R.istDay(b.t); (d[k] = d[k] || []).push(b); }
    const v = (volByDay[s] = {}); for (const k of Object.keys(d)) { cnt[k] = (cnt[k] || 0) + (d[k].length >= 300 ? 1 : 0); v[k] = O.orVolume(d[k], R.istMs(k, 555)); }
  }
  const sessions = Object.keys(cnt).filter((d) => cnt[d] >= 100).sort();
  const days = Object.keys(dayRec).sort(), all = [], pools = {};
  for (const day of days) {
    if (BUDGET > 0 && Date.now() - t0 > BUDGET) { console.log('budget reached at ' + day); process.exitCode = 3; return; }
    const rec = dayRec[day]; pools[day] = rec;
    all.push(...dayTrades(day, sessions, rec.pool.filter((s) => byDay[s] && byDay[s][day]), rec.atr, byDay, volByDay));
  }
  const inR = (d, w) => d >= w.from && d <= w.to;
  const cells = { all: () => true, 'long-only': (t) => t.side === 'UP', 'short-only': (t) => t.side === 'DOWN' }, result = [];
  for (const name of Object.keys(cells)) {
    const sel = all.filter(cells[name]), dec = sel.filter((t) => inR(t.day, FROZEN.decide)), bld = sel.filter((t) => inR(t.day, FROZEN.build));
    let p95 = null;
    if (name === 'all') {
      const rng = E.mulberry32(FROZEN.seed), pfs = [];
      for (let r = 0; r < RUNS && dec.length; r++) {
        const net = [];
        for (const t of dec) {
          const rec = pools[t.day], d0 = R.istMs(t.day, 555), pool = rec.pool.filter((s) => byDay[s] && byDay[s][t.day]);
          for (let k = 0; k < 20 && pool.length; k++) {
            const s = pool[Math.floor(rng() * pool.length)], fm = 5 + Math.floor(rng() * 71);
            const y = O.simOrb(byDay[s][t.day], d0, rec.atr[s], { forceSide: rng() < 0.5 ? 'UP' : 'DOWN', forceMin: fm });
            if (y) { net.push(y.net); break; }
          }
        }
        pfs.push(E.pf(net));
      }
      p95 = B.pctile(pfs, 0.95);
    }
    const v = verdict(dec, bld, p95), gated = name === 'all';
    result.push({ cell: name, gated, ...v.st, buildN: bld.length, buildPf: v.buildPf, randomP95: p95, gateFails: v.fails, verdict: gated ? v.verdict : 'INFO' });
  }
  const out = { study: 'S3-E18 ORB', frozen: 'reports/s3/E18-PREREG.md', createdAt: new Date().toISOString(), FROZEN, caveats: ['underlying only', 'survivorship: current F&O list'], elapsedSec: Math.round((Date.now() - t0) / 1000), result };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'E18-result.json'), JSON.stringify(out, null, 1));
  const f = (x, d = 2) => (x === null || x === undefined ? '—' : x.toFixed(d));
  const rows = result.map((r) => `| ${r.cell} | ${r.n} | ${f(r.pf)} | ${f(r.win, 1)} | ${f(r.randomP95)} | ${f(r.buildPf)} | ${r.verdict} ${r.gated ? r.gateFails.join(', ') : ''} |`);
  fs.writeFileSync(path.join(OUT, 'E18-RESULT.md'), `# E18 પરિણામ (ORB, DECIDE ${FROZEN.decide.from}..${FROZEN.decide.to})\n\n| cell | n | PF | win % | random p95 | BUILD PF | verdict |\n|---|---|---|---|---|---|---|\n${rows.join('\n')}\n\nGate PF≥1.3, n≥100, >random p95, ≥70 % months +, BUILD PF≥1.1. Underlying only.\n`);
  console.log('wrote', path.join(OUT, 'E18-result.json'));
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { FROZEN, verdict, dayTrades, main };
