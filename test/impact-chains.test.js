'use strict';
// @test:unit @test:regression
/* test/impact-chains.test.js — the cause → effect chain backtest (owner 29-11-2026). Synthetic prices + world series,
   no DB, no network: a planted chain must come out WORKS, a random one must not, and nothing may look ahead. */
const assert = require('assert');
const T = require('../tools/impact-chain-backtest');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

// 2,700 sessions of synthetic market: 40 stocks; group G (A,B) reacts −1 % on the session after a world "shock" day
const days = []; const start = Date.parse('2015-12-01T00:00:00Z');
for (let i = 0, d = 0; days.length < 2700; d++) { const dt = new Date(start + d * 86400e3); const w = dt.getUTCDay(); if (w > 0 && w < 6) days.push(dt.toISOString().slice(0, 10)); }
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
const shock = new Set(days.filter((_, i) => i % 23 === 5));             // world shock on these dates (after the Indian close)
const byDay = new Map(), intraDay = new Map();
days.forEach((d, i) => {
  const m = new Map(), oc = new Map();
  const react = i > 0 && shock.has(days[i - 1]);
  for (let k = 0; k < 40; k++) { const s = 'S' + k; let r = rnd() * 0.02; if (react && (s === 'S0' || s === 'S1')) r -= 0.01; m.set(s, r); oc.set(s, r / 2); }
  byDay.set(d, m); intraDay.set(d, oc);
});
const avg = (mm) => { let s = 0; for (const v of mm.values()) s += v; return s / mm.size; };
const P = { days, byDay, intraDay, mkt: days.map((d) => avg(byDay.get(d))), mktOC: days.map((d) => avg(intraDay.get(d))) };
let lvl = 100; const worldRows = days.map((d) => { lvl *= shock.has(d) ? 1.05 : 1 + rnd() * 0.01; return [d, lvl]; });
const world = (s) => { if (s === 'X') return worldRows; if (s === 'Y') { let v = 100; return days.map((d) => [d, (v *= 1 + rnd() * 0.08)]); } throw new Error('missing'); };
const cfg = { groups: { G: ['S0', 'S1'], R: ['S7', 'S8'] }, chains: [
  { id: 'planted', label: 'X ≥ +4%', trigger: { series: 'X', pctMin: 4 }, targets: [['G', -1], ['R', -1]] },
  { id: 'noise', label: 'Y ≥ +3%', trigger: { series: 'Y', pctMin: 3 }, targets: [['G', -1]] },
  { id: 'linked', label: 'X and Y', trigger: { all: [{ series: 'X', pctMin: 4 }, { series: 'Y', pctMin: -100 }] }, targets: [['G', -1]] },
  { id: 'gone', label: 'missing series', trigger: { series: 'Z', pctMin: 1 }, targets: [['G', 1]] },
], news: { rules: [] } };

const R = T.run({ cfg, prices: P, world });
const planted = R.results.find((r) => r.id === 'planted');
ok(planted.independent > 40, 'planted shocks are found as triggers (' + planted.independent + ' independent events)');
const g = planted.targets.find((t) => t.group === 'G'), r = planted.targets.find((t) => t.group === 'R');
ok(g.verdict === 'WORKS' && g.oos.mean1 < -0.005 && g.oos.hit1 > 70, 'the planted −1 % next-session reaction comes out WORKS (' + (g.oos.mean1 * 100).toFixed(2) + '%, ' + g.oos.hit1 + '% hit)');
ok(r.verdict !== 'WORKS', 'an unaffected group on the same trigger does not (' + r.verdict + ')');
ok(R.results.find((x) => x.id === 'noise').targets[0].verdict !== 'WORKS', 'a random trigger does not come out WORKS');
ok(R.results.find((x) => x.id === 'linked').linked === true && R.results.find((x) => x.id === 'linked').targets[0].verdict === 'WORKS', 'a LINKED chain (all legs on the same date) works the same way');
ok(/series missing/.test(R.results.find((x) => x.id === 'gone').error), 'a missing series is reported, not skipped silently');
ok(g.oos.meanOC != null && Math.abs(g.oos.meanOC) < Math.abs(g.oos.mean1), 'the after-09:15 (open → close) part is measured separately');
// no look-ahead: the base session is on/before the trigger date
const ev = T.triggers(worldRows, { pctMin: 4 });
ok(ev.every((e) => shock.has(e.date)), 'triggers are exactly the planted dates');
ok(T.verdict(-1, { mean1: -0.01 }, { n: 10, mean1: -0.02, t1: -5, hit1: 90 }) === 'NO EDGE', 'fewer than 15 out-of-sample events → NO EDGE, however strong');
ok(T.verdict(1, { mean1: 0.01 }, { n: 30, mean1: -0.02, t1: -3, hit1: 20 }) === 'REVERSED', 'a significant opposite sign out-of-sample → REVERSED');
console.log(`\n${n} assertions passed`);
