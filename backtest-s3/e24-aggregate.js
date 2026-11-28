#!/usr/bin/env node
'use strict';
/* E24 aggregate step 1 (PREREG reports/s3/E24-PREREG.md): reads data-s3/e24-ckpt.json (247 days, collected by e24-collect.js)
   and reports per variant n, PF after costs, win, avgNet, monthsPos, alerts/day, BUILD/DECIDE PF + gate checks.
   Random control (seed 2401, same n, same entry time, random side) needs bar re-simulation -> NOT in this step:
   random = null and verdict stays PENDING_RANDOM (never PROMISING without the random gate). Offline, 0 Dhan.
   node backtest-s3/e24-aggregate.js [--ckpt data-s3/e24-ckpt.json] [--out reports/s3/E24-AGGREGATE.json] */
const fs = require('fs'), path = require('path');
const { VARIANTS, pick } = require('./e24-collect');
const { stats, pf } = require('./e14-run');
const GATE = { n: 100, pf: 1.3, monthsPos: 0.7, buildPf: 1.1 };

function aggregate(ckDays) {
  const days = Object.keys(ckDays).sort(), split = days[Math.floor(days.length / 2)], out = { days: days.length, from: days[0], to: days[days.length - 1], split, gate: GATE, variants: {} };
  for (const [k, fn] of Object.entries(VARIANTS)) {
    const all = [];
    for (const d of days) {
      const evs = (ckDays[d].trades || []).slice().sort((a, b) => a.entryT - b.entryT);
      for (const t of pick(evs, fn)) all.push({ ...t, half: d < split ? 'BUILD' : 'DECIDE' });
    }
    const st = stats(all), build = all.filter((t) => t.half === 'BUILD'), decide = all.filter((t) => t.half === 'DECIDE');
    const sd = stats(decide), buildPf = pf(build.map((t) => t.net));
    const fails = [sd.n < GATE.n && 'DECIDE n<100', !(sd.pf >= GATE.pf) && 'DECIDE PF<1.3', !(sd.monthsPos >= GATE.monthsPos) && 'DECIDE months<70%', !(buildPf >= GATE.buildPf) && 'BUILD PF<1.1'].filter(Boolean);
    const verdict = sd.n < GATE.n ? 'INSUFFICIENT_N' : fails.length ? 'NO EDGE' : 'PENDING_RANDOM';
    delete st.months;
    out.variants[k] = { ...st, alertsPerDay: days.length ? st.n / days.length : null, build: { n: build.length, pf: buildPf }, decide: { n: sd.n, pf: sd.pf, win: sd.win, avgNet: sd.avgNet, monthsPos: sd.monthsPos }, random: null, gateFails: fails, verdict };
  }
  return out;
}

function main() {
  const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; }, ROOT = path.join(__dirname, '..');
  const ck = JSON.parse(fs.readFileSync(path.resolve(ROOT, opt('--ckpt', 'data-s3/e24-ckpt.json')), 'utf8'));
  const res = aggregate(ck.days || {}), outF = path.resolve(ROOT, opt('--out', 'reports/s3/E24-AGGREGATE.json'));
  fs.mkdirSync(path.dirname(outF), { recursive: true }); fs.writeFileSync(outF, JSON.stringify({ generatedAt: new Date().toISOString(), note: 'step 1: random control NOT computed', ...res }, null, 1));
  const f = (x, p = 2) => (typeof x === 'number' && Number.isFinite(x) ? x.toFixed(p) : String(x));
  console.log('E24 days', res.days, res.from, '..', res.to, 'split', res.split);
  for (const [k, v] of Object.entries(res.variants)) console.log(k, 'n', v.n, 'PF', f(v.pf), 'win%', f(v.win, 1), 'avgNet', f(v.avgNet, 3), 'mPos', f(v.monthsPos), 'alerts/day', f(v.alertsPerDay), 'BUILD', v.build.n, f(v.build.pf), 'DECIDE', v.decide.n, f(v.decide.pf), v.verdict, v.gateFails.join(';'));
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { aggregate, GATE };
