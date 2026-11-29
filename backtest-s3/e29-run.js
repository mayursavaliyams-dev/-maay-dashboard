#!/usr/bin/env node
'use strict';
/* S3-E29 runner (PREREG reports/s3/E29-PREREG.md + ADDENDUM 1). Offline, 0 Dhan, backtest only.
   1-min cache data-s3/e14/m1 -> finalized 3-min bars -> 10 patterns -> entry next 1-min open -> E14 simTrade
   (stop 0.5 ATR14, costs unchanged), gated exit 30 min (15/60 descriptive). Variant A = alone, B = RVOL>=2 + VWAP side.
   Control: shared random pool, seed 2901, 1000 runs. Refuses to run 09:00-15:40 IST.
   node backtest-s3/e29-run.js [--runs 1000] [--out reports/s3] */
const fs = require('fs'), path = require('path');
const R = require('../early915/rules'); const E = require('./e14-run'); const { loadM1, pctile } = require('./e12b-run');
const P = require('./e29-patterns'); const T = require('./e29-trades');
const args = process.argv.slice(2); const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const MIN = 60000;
const FROM = '2025-11-24', TO = '2026-11-23', SPLIT = '2026-05-26', SEED = 2901;

// Simple mean true range of the 14 prior held sessions (daily H/L/C from 1-min). null if < 14 (needs 15 for prev close).
function atr14(dailies) {
  if (dailies.length < 15) return null;
  const d = dailies.slice(-15); let s = 0;
  for (let i = 1; i < d.length; i++) s += Math.max(d[i].h - d[i].l, Math.abs(d[i].h - d[i - 1].c), Math.abs(d[i].l - d[i - 1].c));
  const a = s / 14; return a > 0 ? a : null;
}
// Cumulative volume of bars starting before tEnd (same wall-clock minute cut on prior days via minute-of-day).
function cumVolBefore(bars, cutMin) { let v = 0; for (const b of bars) { if (P.istMinuteOfDay(b.t) >= cutMin) break; v += b.v || 0; } return v; }
function rvolAt(todayBars, closeAt, priorDays) {
  if (priorDays.length < 20) return null;
  const cut = P.istMinuteOfDay(closeAt); const today = cumVolBefore(todayBars, cut);
  const avg = priorDays.slice(-20).reduce((a, d) => a + cumVolBefore(d, cut), 0) / 20;
  return avg > 0 ? today / avg : null;
}
// Same reader as e12b-run.loadM1, but one symbol at a time.
const M1DIR = path.join(__dirname, '..', 'data-s3', 'e14', 'm1');
const zlib = require('zlib');
const isN = (v) => typeof v === 'number' && Number.isFinite(v);
function listSyms() { return fs.existsSync(M1DIR) ? fs.readdirSync(M1DIR).filter((x) => fs.statSync(path.join(M1DIR, x)).isDirectory()) : []; }
function loadSym(sym) {
  const seen = new Map();
  for (const f of fs.readdirSync(path.join(M1DIR, sym)).filter((x) => x.endsWith('.json.gz'))) {
    let j = null; try { j = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(M1DIR, sym, f))).toString()); } catch { j = null; }
    if (!j || !j.bars || !Array.isArray(j.t)) continue;
    for (let i = 0; i < j.t.length; i++) { const t = j.t[i] * 1000; if (!seen.has(t)) seen.set(t, { t, o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: j.v[i] }); }
  }
  return [...seen.values()].filter((b) => [b.o, b.h, b.l, b.c].every(isN)).sort((a, b) => a.t - b.t);
}
function byDayOf(bars) { const d = {}; for (const b of bars) { const k = R.istDay(b.t); (d[k] = d[k] || []).push(b); } return d; }
function inIst(now) { const m = P.istMinuteOfDay(now); return m >= 540 && m <= 940; }

function main() {
  if (inIst(Date.now()) && !args.includes('--test-ok')) { console.log('REFUSED: E29 runs only outside 09:00-15:40 IST'); process.exitCode = 3; return; }
  const RUNS = Number(opt('--runs', 1000)), OUT = path.resolve(__dirname, '..', opt('--out', 'reports/s3'));
  // Memory-light: one symbol in memory at a time (the full cache needs > 4 GB heap; the live bot shares this PC).
  const t0 = Date.now(), syms = listSyms().filter((s) => s !== 'NIFTY').sort(), cnt = {};
  for (const s of syms) { const d = byDayOf(loadSym(s)); for (const k of Object.keys(d)) cnt[k] = (cnt[k] || 0) + (d[k].length >= 300 ? 1 : 0); }
  const sessions = Object.keys(cnt).filter((d) => cnt[d] >= 100).sort();
  const evalDays = sessions.filter((d) => d >= FROM && d <= TO);
  if (evalDays.length < 30) { console.log('data missing', evalDays.length); process.exitCode = 2; return; }
  const trials = {}; for (const name of Object.keys(P.PATTERNS)) { trials[name + '_A'] = []; trials[name + '_B'] = []; }
  const rng = E.mulberry32(SEED), poolDec = [], universe = new Set(); let stockDays = 0;
  for (const s of syms) {
    const byDay = { [s]: byDayOf(loadSym(s)) };
    for (const day of evalDays) {
    const di = sessions.indexOf(day), day15 = R.istMs(day, 15 * 60 + 15), half = day < SPLIT ? 'BUILD' : 'DECIDE';
      const bs = byDay[s][day]; if (!bs || bs.length < 300) continue;
      const prior = sessions.slice(Math.max(0, di - 40), di).map((d) => byDay[s][d]).filter((x) => x && x.length >= 300);
      const dailies = prior.map((x) => ({ h: Math.max(...x.map((b) => b.h)), l: Math.min(...x.map((b) => b.l)), c: x[x.length - 1].c }));
      const atr = atr14(dailies); if (!atr) continue;
      universe.add(s); stockDays++;
      const evs = P.detectSession(P.to3m(bs), atr);
      for (const ev of evs) {
        const tr = T.buildTrade(bs, ev, atr, day15); if (!tr) continue;
        const rec = { ...tr, s, day, half };
        trials[ev.pattern + '_A'].push(rec);
        if (T.contextOk(bs, ev, rvolAt(bs, ev.closeAt, prior))) trials[ev.pattern + '_B'].push(rec);
      }
      if (half === 'DECIDE') { // shared random pool: 2 draws per DECIDE stock-day
        for (let k = 0; k < 2; k++) {
          const m = 570 + Math.floor(rng() * (855 - 570 + 1)), entryT = R.istMs(day, m);
          const x = E.simTrade(bs, rng() < 0.5 ? 'UP' : 'DOWN', entryT, atr, Math.min(entryT + T.GATED_EXIT * MIN, day15));
          if (x) poolDec.push(x.net);
        }
      }
    }
  }
  const g = E.FROZEN.gate, rows = [], prng = E.mulberry32(SEED + 1);
  const desc = (xs, m) => { const v = xs.map((t) => t.exits[m] && t.exits[m].net).filter((n) => typeof n === 'number'); return v.length ? { n: v.length, pf: E.pf(v) } : { n: 0, pf: null }; };
  for (const [id, all] of Object.entries(trials)) {
    const dec = all.filter((t) => t.half === 'DECIDE'), bld = all.filter((t) => t.half === 'BUILD'), st = E.stats(dec), sb = E.stats(bld);
    const pfs = []; for (let r = 0; r < RUNS && dec.length && poolDec.length; r++) { const net = []; for (let i = 0; i < dec.length; i++) net.push(poolDec[Math.floor(prng() * poolDec.length)]); pfs.push(E.pf(net)); }
    const p95 = pctile(pfs, 0.95), hits = dec.filter((t) => t.hit === true).length;
    const fails = [st.n < g.n && 'n<100', !(st.pf >= g.pf) && 'PF<1.3', !(p95 !== null && st.pf > p95) && 'not>random p95', !(st.monthsPos >= g.monthsPos) && 'months<70%', !(sb.pf >= 1.1) && 'BUILD PF<1.1'];
    if (id.endsWith('_B')) { const a = E.stats(trials[id.replace(/_B$/, '_A')].filter((t) => t.half === 'DECIDE')); if (!(st.pf > a.pf)) fails.push('B not > A'); }
    const f = fails.filter(Boolean);
    rows.push({ id, dir: P.PATTERNS[id.replace(/_[AB]$/, '')].dir, buildN: sb.n, buildPf: sb.pf, decideN: st.n, decidePf: st.pf, win: st.win, avgNet: st.avgNet, monthsPos: st.monthsPos, randomP95: p95,
      hit15Pct: dec.length ? (100 * hits) / dec.length : null, exit15: desc(dec, 15), exit60: desc(dec, 60), gateFails: f, verdict: st.n < g.n ? 'INSUFFICIENT_N' : f.length ? 'NO EDGE' : 'PROMISING' });
  }
  const missing = ['ACUTAAS', 'APARINDS'].filter((s) => !syms.includes(s));
  const out = { study: 'S3-E29 candle patterns', prereg: 'reports/s3/E29-PREREG.md (+ADDENDUM 1)', createdAt: new Date().toISOString(), runtimeSec: Math.round((Date.now() - t0) / 1000),
    from: evalDays[0], to: evalDays[evalDays.length - 1], sessions: evalDays.length, split: SPLIT, universe: universe.size, stockDays, missing, randomPoolN: poolDec.length, runs: RUNS, rows,
    caveats: ['survivorship (current F&O list)', 'underlying only, no option P&L', 'ATR14 from 1-min daily H/L/C (ADDENDUM 1)', '15/60 min exits descriptive only'] };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'E29-result.json'), JSON.stringify(out, null, 1));
  fs.writeFileSync(path.join(OUT, 'E29-RESULT.md'), report(out));
  console.log(JSON.stringify(rows.map((r) => [r.id, r.decideN, r.decidePf && +r.decidePf.toFixed(3), r.verdict])));
}
function fx(v, d = 2) { return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : '—'; }
function report(o) {
  const L = [`# S3-E29 કેન્ડલ પેટર્ન — પરિણામ`, '', `વિન્ડો ${o.from}..${o.to} (${o.sessions} સત્ર), BUILD < ${o.split} <= DECIDE, શેર ${o.universe}, ખૂટે: ${o.missing.join(', ') || 'કોઈ નહીં'}. માત્ર શેરનો ભાવ (ઓપ્શન P&L નથી), ખર્ચ પછી. Gate exit 30 મિનિટ.`, '',
    '| ટ્રાયલ | દિશા | BUILD n / PF | DECIDE n / PF | Random p95 | જીત % | મહિના + | 15m hit % | નિર્ણય |', '|---|---|---|---|---|---|---|---|---|'];
  for (const r of o.rows) L.push(`| ${r.id} | ${r.dir} | ${r.buildN} / ${fx(r.buildPf)} | ${r.decideN} / ${fx(r.decidePf)} | ${fx(r.randomP95)} | ${fx(r.win, 1)} | ${fx(r.monthsPos * 100, 0)} % | ${fx(r.hit15Pct, 1)} | ${r.verdict} |`);
  L.push('', `Gate: DECIDE PF >= 1.3, n >= 100, PF > random p95, >= 70 % મહિના +, BUILD PF >= 1.1; B એ A કરતાં સારું. Random pool n = ${o.randomPoolN}, runs ${o.runs}.`, `ચેતવણી: ${o.caveats.join('; ')}.`, `બન્યું: ${o.createdAt} (${o.runtimeSec} સેકન્ડ).`);
  return L.join('\n') + '\n';
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { atr14, rvolAt, cumVolBefore, inIst, report };
