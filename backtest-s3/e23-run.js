#!/usr/bin/env node
'use strict';
/* E23 runner (PREREG reports/s3/E23-PREREG.md): R2 Camarilla + R4 Turtle Soup only (R1 trap/choppy filter and R3 VCP = next run).
   Offline, 0 Dhan. 1-min cache data-s3/e14/m1 -> 3-min bars -> rule event -> entry at next 1-min bar open -> E14 simTrade (same exits/costs).
   BUILD = first half of sessions, DECIDE = second half. Control: random (stock,time,dir), same n, seed 2301.
   node backtest-s3/e23-run.js [--runs 300] [--out reports/s3] */
const fs = require('fs'), path = require('path');
const R = require('../early915/rules'); const E = require('./e14-run'); const X = require('./e23-rules'); const { loadM1, pctile } = require('./e12b-run');
const args = process.argv.slice(2); const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const MIN = 60000, isNum = (v) => typeof v === 'number' && Number.isFinite(v);
function to3m(bs) { const o = new Map(); for (const b of bs) { const k = Math.floor(b.t / (3 * MIN)) * 3 * MIN; const x = o.get(k); if (!x) o.set(k, { t: k, o: b.o, h: b.h, l: b.l, c: b.c, n: 1 }); else { x.h = Math.max(x.h, b.h); x.l = Math.min(x.l, b.l); x.c = b.c; x.n++; } } return [...o.values()].sort((a, b) => a.t - b.t); }
function main() {
  const RUNS = Number(opt('--runs', 300)), OUT = path.resolve(__dirname, '..', opt('--out', 'reports/s3'));
  const m1 = loadM1(), syms = Object.keys(m1).filter((s) => s !== 'NIFTY').sort(), byDay = {}, cnt = {};
  for (const s of syms) { const d = (byDay[s] = {}); for (const b of m1[s]) (d[R.istDay(b.t)] = d[R.istDay(b.t)] || []).push(b); for (const k of Object.keys(d)) cnt[k] = (cnt[k] || 0) + (d[k].length >= 300 ? 1 : 0); }
  const sessions = Object.keys(cnt).filter((d) => cnt[d] >= 100).sort();
  if (sessions.length < 30) { console.log('data missing', sessions.length); process.exitCode = 2; return; }
  const split = sessions[Math.floor(sessions.length / 2)], exitT0 = E.FROZEN.exitMin, trades = { R2: [], R4: [] }, pool = {};
  const open = (day) => R.istMs(day, 9 * 60 + 30), close = (day) => R.istMs(day, 14 * 60 + 15);
  for (let di = 20; di < sessions.length; di++) {
    const day = sessions[di], prev = sessions[di - 1], exitT = R.istMs(day, exitT0); pool[day] = [];
    for (const s of syms) {
      const bs = byDay[s][day], pb = byDay[s][prev]; if (!bs || bs.length < 300 || !pb || pb.length < 300) continue;
      const adr = []; for (const d of sessions.slice(di - 14, di)) { const x = byDay[s][d]; if (x && x.length >= 300) adr.push(Math.max(...x.map((b) => b.h)) - Math.min(...x.map((b) => b.l))); }
      if (adr.length < 10) continue; const atr = adr.reduce((a, b) => a + b, 0) / adr.length; if (!(atr > 0)) continue;
      pool[day].push({ s, atr });
      const b3 = to3m(bs), ok = (i) => b3[i] && b3[i].t >= open(day) && b3[i].t <= close(day);
      const lv = X.camarilla(Math.max(...pb.map((b) => b.h)), Math.min(...pb.map((b) => b.l)), pb[pb.length - 1].c);
      const add = (id, dir, i, fade) => { if (!ok(i)) return; const side = fade ? (dir === 'UP' ? 'DOWN' : 'UP') : dir; const entryT = b3[i].t + 3 * MIN; const tr = E.simTrade(bs, side, entryT, atr, exitT); if (tr) trades[id].push({ ...tr, day, s, entryT, half: day < split ? 'BUILD' : 'DECIDE' }); };
      for (const ev of X.camEvents(b3, lv)) add('R2', ev.dir, ev.i, ev.type.startsWith('REJECT'));
      const sp = X.soup(b3); if (sp) add('R4', sp.entryDir, sp.i, false);
    }
  }
  const g = E.FROZEN.gate, rows = [];
  for (const id of ['R2', 'R4']) {
    const dec = trades[id].filter((t) => t.half === 'DECIDE'), bld = trades[id].filter((t) => t.half === 'BUILD'), st = E.stats(dec), sb = E.stats(bld);
    const rng = E.mulberry32(2301), pfs = [];
    for (let r = 0; r < RUNS && dec.length; r++) { const net = []; for (const t of dec) { const P = pool[t.day]; if (!P || !P.length) continue; for (let k = 0; k < 20; k++) { const c = P[Math.floor(rng() * P.length)], x = E.simTrade(byDay[c.s][t.day], rng() < 0.5 ? 'UP' : 'DOWN', t.entryT, c.atr, R.istMs(t.day, exitT0)); if (x) { net.push(x.net); break; } } } pfs.push(E.pf(net)); }
    const p95 = pctile(pfs, 0.95), fails = [st.n < 100 && 'n<100', !(st.pf >= 1.3) && 'PF<1.3', !(p95 !== null && st.pf > p95) && 'not>random p95', !(st.monthsPos >= 0.7) && 'months<70%', !(sb.pf >= 1.1) && 'BUILD PF<1.1'].filter(Boolean);
    rows.push({ id, buildN: sb.n, buildPf: sb.pf, decideN: st.n, decidePf: st.pf, win: st.win, avgNet: st.avgNet, monthsPos: st.monthsPos, randomP95: p95, gateFails: fails, verdict: st.n < 100 ? 'INSUFFICIENT_N' : fails.length ? 'NO EDGE' : 'PROMISING' });
  }
  const out = { study: 'S3-E23 partial (R2,R4)', prereg: 'reports/s3/E23-PREREG.md', createdAt: new Date().toISOString(), sessions: sessions.length, split, from: sessions[20], to: sessions[sessions.length - 1], rows, notYetRun: ['R1', 'R3'], caveats: ['survivorship', 'underlying only', 'R2 levels from 1-min prior session H/L/C (not bhav)', 'ATR = mean intraday range 14d'] };
  fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'E23-result.json'), JSON.stringify(out, null, 1)); console.log(JSON.stringify(rows));
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { to3m };
