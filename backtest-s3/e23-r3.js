#!/usr/bin/env node
'use strict';
/* E23 R3 VCP daily swing (PREREG reports/s3/E23-PREREG.md). Offline, 0 Dhan. Daily bars from bt-data/bhav-equity (open/high/low/close/vol),
   universe = symbols with a 1-min cache (current F&O list, survivorship). Signal at close of day t (close > prior-10-day high, 3 contractions
   of 10-day range each <= 0.8x previous, 5d mean vol <= 0.7x 50d mean, close > 50d mean close); enter day t+1 open, exit close of t+5; cost 0.06 %.
   BUILD/DECIDE = first/second half of sessions. Control: same n random (stock, day), same hold, seed 2301.  node backtest-s3/e23-r3.js [--runs 500] */
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const E = require('./e14-run');
const opt = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const ROOT = path.join(__dirname, '..'), HOLD = 5, COST = E.FROZEN.costPct;
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const rng10 = (b, i) => { let h = -Infinity, l = Infinity; for (let k = i - 9; k <= i; k++) { h = Math.max(h, b[k].h); l = Math.min(l, b[k].l); } return h - l; };
function signal(b, i) {
  if (i < 80) return false;
  const c3 = rng10(b, i - 1), c2 = rng10(b, i - 11), c1 = rng10(b, i - 21); // three successive non-overlapping 10-day ranges, oldest c1
  if (!(c2 <= 0.8 * c1 && c3 <= 0.8 * c2)) return false;
  const v5 = mean(b.slice(i - 5, i).map((x) => x.v)), v50 = mean(b.slice(i - 50, i).map((x) => x.v)), m50 = mean(b.slice(i - 50, i).map((x) => x.c));
  if (!(v5 <= 0.7 * v50) || !(b[i].c > m50)) return false;
  let hi = -Infinity; for (let k = i - 10; k < i; k++) hi = Math.max(hi, b[k].h);
  return b[i].c > hi;
}
function main() {
  const RUNS = Number(opt('--runs', 500)), dir = path.join(ROOT, 'bt-data', 'bhav-equity');
  const univ = new Set(fs.readdirSync(path.join(ROOT, 'data-s3', 'e14', 'm1')).filter((s) => s !== 'NIFTY'));
  const files = fs.readdirSync(dir).filter((f) => /^eq-2020|^eq-202[1-6]/.test(f)).sort(), by = {}, days = [];
  for (const f of files) {
    const L = zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString('utf8').split(/\r?\n/), h = L[0].split(','), ix = (n) => h.indexOf(n), [iD, iS, iO, iH, iL, iC, iV] = ['date', 'sym', 'open', 'high', 'low', 'close', 'vol'].map(ix);
    if ([iD, iS, iO, iH, iL, iC, iV].some((x) => x < 0)) continue; let day = null;
    for (const ln of L.slice(1)) { const c = ln.split(','); if (!univ.has(c[iS])) continue; day = c[iD]; (by[c[iS]] = by[c[iS]] || []).push({ d: c[iD], o: +c[iO], h: +c[iH], l: +c[iL], c: +c[iC], v: +c[iV] }); }
    if (day) days.push(day);
  }
  const split = days[Math.floor(days.length / 2)], all = [], trades = [];
  for (const s of Object.keys(by)) {
    const b = by[s].filter((x) => [x.o, x.h, x.l, x.c, x.v].every(Number.isFinite) && x.c > 0);
    for (let i = 80; i + HOLD + 1 < b.length; i++) {
      const net = (b[i + HOLD + 1].c - b[i + 1].o) / b[i + 1].o * 100 - COST, t = { day: b[i].d, s, net, R: net, optPct: 0 };
      all.push(t); if (signal(b, i)) trades.push(t);
    }
  }
  const dec = trades.filter((t) => t.day >= split), bld = trades.filter((t) => t.day < split), pool = all.filter((t) => t.day >= split), st = E.stats(dec), sb = E.stats(bld), base = E.pf(pool.map((t) => t.net));
  const r = E.mulberry32(2301), pfs = []; for (let k = 0; k < RUNS && dec.length; k++) { const n = []; for (let j = 0; j < dec.length; j++) n.push(pool[Math.floor(r() * pool.length)].net); pfs.push(E.pf(n)); }
  pfs.sort((a, b) => a - b); const p95 = pfs.length ? pfs[Math.floor(0.95 * pfs.length)] : null;
  const fails = [st.n < 100 && 'n<100', !(st.pf >= 1.3) && 'PF<1.3', !(p95 !== null && st.pf > p95) && 'not>random p95', !(st.pf > base) && 'not>baseline', !(st.monthsPos >= 0.7) && 'months<70%', !(sb.pf >= 1.1) && 'BUILD PF<1.1'].filter(Boolean);
  const row = { id: 'R3', split, sessions: days.length, buildN: sb.n, buildPf: sb.pf, decideN: st.n, decidePf: st.pf, win: st.win, avgNet: st.avgNet, monthsPos: st.monthsPos, baselinePf: base, randomP95: p95, gateFails: fails, verdict: st.n < 100 ? 'INSUFFICIENT_N' : fails.length ? 'NO EDGE' : 'PROMISING' };
  const out = path.join(ROOT, 'reports', 's3', 'E23-R3-result.json'); fs.writeFileSync(out, JSON.stringify({ study: 'S3-E23 R3 VCP', prereg: 'reports/s3/E23-PREREG.md', createdAt: new Date().toISOString(), row, caveats: ['survivorship: current F&O list', 'raw bhav prices, no corporate-action adjustment (splits can fake signals)', 'underlying only'] }, null, 1));
  console.log(JSON.stringify(row));
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { signal };
