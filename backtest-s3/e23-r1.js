#!/usr/bin/env node
'use strict';
/* E23 R1 runner (PREREG reports/s3/E23-PREREG.md): BlockRadar trap + choppy veto on ONE-SIDE / LATE ONE-SIDE signals.
   Offline, 0 Dhan. Same day pipeline as e12b-run.js (levels, ctx, SC.replayDay), E14 simTrade exits/costs.
   Compares ALL vs KEPT vs VETOED; gates on KEPT (DECIDE half) exactly as E23. Random control seed 2301, same n.
   node backtest-s3/e23-r1.js [--from D] [--to D] [--runs 300] [--out reports/s3] */
const fs = require('fs'), path = require('path');
const R = require('../early915/rules'), L = require('../early915/levels'), SC = require('../oneside/scanner');
const E = require('./e14-run'), X = require('./e23-rules'), { to3m } = require('./e23-run');
const { loadM1, banFor, lastTuesday, pctile } = require('./e12b-run');
const ROOT = path.join(__dirname, '..'), args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const isNum = (v) => typeof v === 'number' && Number.isFinite(v), MIN = 60000;

// Classify one signal: index of the 3-min bar that closed at closeT (bar start + 3 min == closeT).
function classify(b3, closeT, dir, dayOpen, adr) {
  const s = b3.findIndex((b) => b.t + 3 * MIN === closeT);
  if (s < X.P.rangeLen) return { veto: null, known: false };
  return { veto: X.r1Veto(b3, s, dir, dayOpen, adr), known: true };
}
function main() {
  const RUNS = Number(opt('--runs', 300)), OUT = path.resolve(ROOT, opt('--out', 'reports/s3')), FROM = opt('--from', '2025-11-24'), TO = opt('--to', '2026-11-23');
  const m1 = loadM1(), syms = Object.keys(m1).filter((s) => s !== 'NIFTY').sort(), byDay = {}, cnt = {};
  for (const s of syms) { const d = (byDay[s] = {}); for (const b of m1[s]) (d[R.istDay(b.t)] = d[R.istDay(b.t)] || []).push(b); for (const k of Object.keys(d)) cnt[k] = (cnt[k] || 0) + (d[k].length >= 300 ? 1 : 0); }
  const sessions = Object.keys(cnt).filter((d) => cnt[d] >= 100).sort(), sset = new Set(sessions);
  const isHoliday = (iso) => !sset.has(iso) && iso <= sessions[sessions.length - 1] && iso >= sessions[0];
  const mexp = (y, mo) => { let e = lastTuesday(y, mo); while (isHoliday(e) || new Date(e + 'T00:00:00Z').getUTCDay() % 6 === 0) e = new Date(Date.parse(e + 'T00:00:00Z') - 86400e3).toISOString().slice(0, 10); return e; };
  const expiries = []; for (let y = 2025, m = 9; expiries.length < 18; m++) { if (m > 11) { m = 0; y++; } expiries.push(mexp(y, m)); }
  const bhc = new Map(), bhav = (d) => { if (!bhc.has(d)) bhc.set(d, L.readBhav(path.join(ROOT, 'bt-data', 'bhav-equity'), d)); return bhc.get(d); };
  const dailyOf = (s, upto) => { const rows = []; for (const d of sessions.filter((x) => x < upto).slice(-90)) { const r = (bhav(d) || {})[s]; if (r && [r.high, r.low, r.close].every(isNum)) rows.push({ day: d, high: r.high, low: r.low, close: r.close }); else { const bs = byDay[s][d]; if (bs && bs.length >= 300) rows.push({ day: d, high: Math.max(...bs.map((b) => b.h)), low: Math.min(...bs.map((b) => b.l)), close: bs[bs.length - 1].c }); } } return rows; };
  const days = sessions.filter((d) => d >= FROM && d <= TO), warm = sessions.filter((d) => d < FROM).length;
  if (!days.length || warm < 20) { console.log('data missing', warm, days.length); process.exitCode = 2; return; }
  const BUDGET = Number(opt('--budget-sec', 0)) * 1000, T0 = Date.now(); console.log('startup done', Math.round(process.uptime()) + 's'); const CK0 = 1, CK = path.join(ROOT, 'data-s3', 'e23-r1-ckpt.json'); let ck = { days: {} }; try { ck = JSON.parse(fs.readFileSync(CK, 'utf8')); } catch (e) { /* fresh */ }
  const E12B = {}; if (opt('--from-e12b', '')) for (const ln of fs.readFileSync(path.resolve(ROOT, opt('--from-e12b', '')), 'utf8').split('\n')) { if (!ln) continue; const r = JSON.parse(ln); if (r.k === 'day') E12B[r.day] = r; }
  const split = days[Math.floor(days.length / 2)], exitT0 = E.FROZEN.exitMin, trades = { ALL: [], KEPT: [], VETOED: [] }, pool = {}, vc = { TRAP: 0, CHOPPY: 0, unknown: 0 };
  for (const day of days) {
    if (ck.days[day]) { const c = ck.days[day]; pool[day] = c.pool; for (const t of c.trades) { trades.ALL.push(t); if (t.veto) { vc[t.veto]++; trades.VETOED.push(t); } else trades.KEPT.push(t); } vc.unknown += c.unknown; continue; }
    if (BUDGET && Date.now() - T0 > BUDGET) { fs.mkdirSync(path.dirname(CK), { recursive: true }); fs.writeFileSync(CK, JSON.stringify(ck)); console.log('PARTIAL', Object.keys(ck.days).length + '/' + days.length, 'days done; rerun to continue'); return; }
    const dayRec = { trades: [], unknown: 0, pool: null };
    if (E12B[day]) { // fast path: reuse E12b per-day ckpt (same pipeline: E12-15 + E12-17 deduped per symbol, same atr14/exit), no replayDay
      const rec = E12B[day], b3c = {}, seen = new Set(); pool[day] = rec.pool.map((s) => ({ s, atr: rec.atr[s] })); dayRec.pool = pool[day];
      for (const e of [...(rec.trades['E12-15'] || []), ...(rec.trades['E12-17'] || [])].sort((x, y) => x.entryT - y.entryT)) {
        if (seen.has(e.s)) continue; seen.add(e.s); const bs = byDay[e.s] && byDay[e.s][day]; if (!bs) continue;
        const b3 = (b3c[e.s] = b3c[e.s] || to3m(bs)), c = classify(b3, e.entryT, e.side, bs[0].o, rec.atr[e.s]);
        const t = { ...e, half: day < split ? 'BUILD' : 'DECIDE', veto: c.veto || null }; dayRec.trades.push(t); trades.ALL.push(t); if (!c.known) { vc.unknown++; dayRec.unknown++; }
        if (c.veto) { vc[c.veto]++; trades.VETOED.push(t); } else trades.KEPT.push(t);
      }
      ck.days[day] = dayRec; continue;
    }
    const ban = banFor(day), prior = sessions.filter((d) => d < day).slice(-21), levels = {}, bars = {}, ctxBy = {}, exitT = R.istMs(day, exitT0);
    for (const s of syms) {
      const bs = byDay[s][day]; if (!bs || !bs.length || R.istMinute(bs[0].t) !== R.OPEN_MIN) continue;
      const earlier = []; for (const d of prior) if (byDay[s][d]) for (const b of byDay[s][d]) earlier.push(b);
      const lv = L.stockLevels({ symbol: s, forDay: day, daily: dailyOf(s, day), m1: earlier, banned: !!(ban && ban.has(s)), ivPrev: null, expiries, futures: [], isHoliday });
      if (!lv.prevClose || !lv.pivots || lv.banned || Math.abs(bs[0].o / lv.prevClose - 1) * 100 > E.FROZEN.gapDropPct) continue;
      levels[s] = lv; bars[s] = bs;
      ctxBy[s] = SC.buildCtx({ priorSessions: prior.slice(-20).map((d) => byDay[s][d]).filter((b) => b && b.length >= 300), daily15: lv.daily15 || null, sector: null });
    }
    pool[day] = Object.keys(levels).filter((s) => isNum(levels[s].atr14)).map((s) => ({ s, atr: levels[s].atr14 })); dayRec.pool = pool[day];
    const { events } = SC.replayDay(day, ctxBy, bars), seen = new Set(), b3c = {};
    for (const e of events.filter((x) => x.lane === 'ONE-SIDE' || x.lane === 'LATE ONE-SIDE').sort((a, b) => a.closeT - b.closeT)) {
      if (seen.has(e.symbol) || !isNum(levels[e.symbol].atr14)) continue; seen.add(e.symbol);
      const dir = e.dir > 0 ? 'UP' : 'DOWN', tr = E.simTrade(bars[e.symbol], dir, e.closeT, levels[e.symbol].atr14, exitT); if (!tr) continue;
      const b3 = (b3c[e.symbol] = b3c[e.symbol] || to3m(bars[e.symbol])), c = classify(b3, e.closeT, dir, bars[e.symbol][0].o, levels[e.symbol].atr14);
      const t = { ...tr, day, s: e.symbol, entryT: e.closeT, half: day < split ? 'BUILD' : 'DECIDE' };
      t.veto = c.veto || null; dayRec.trades.push(t); trades.ALL.push(t); if (!c.known) { vc.unknown++; dayRec.unknown++; }
      if (c.veto) { vc[c.veto]++; trades.VETOED.push(t); } else trades.KEPT.push(t);
    }
    ck.days[day] = dayRec; fs.mkdirSync(path.dirname(CK), { recursive: true }); fs.writeFileSync(CK, JSON.stringify(ck)); console.log('day', day, Math.round((Date.now() - T0) / 1000) + 's');
  }
  const g = E.FROZEN.gate, rows = [];
  for (const id of ['ALL', 'KEPT', 'VETOED']) {
    const dec = trades[id].filter((t) => t.half === 'DECIDE'), bld = trades[id].filter((t) => t.half === 'BUILD'), st = E.stats(dec), sb = E.stats(bld), rng = E.mulberry32(2301), pfs = [];
    for (let r = 0; r < RUNS && dec.length; r++) { const net = []; for (const t of dec) { const P = pool[t.day]; if (!P || !P.length) continue; for (let k = 0; k < 20; k++) { const c = P[Math.floor(rng() * P.length)], x = E.simTrade(byDay[c.s][t.day], rng() < 0.5 ? 'UP' : 'DOWN', t.entryT, c.atr, R.istMs(t.day, exitT0)); if (x) { net.push(x.net); break; } } } pfs.push(E.pf(net)); }
    const p95 = pctile(pfs, 0.95), fails = [st.n < g.n && 'n<100', !(st.pf >= g.pf) && 'PF<1.3', !(p95 !== null && st.pf > p95) && 'not>random p95', !(st.monthsPos >= g.monthsPos) && 'months<70%', !(sb.pf >= 1.1) && 'BUILD PF<1.1'].filter(Boolean);
    rows.push({ id, buildN: sb.n, buildPf: sb.pf, decideN: st.n, decidePf: st.pf, win: st.win, avgNet: st.avgNet, monthsPos: st.monthsPos, randomP95: p95, gateFails: fails, verdict: id === 'VETOED' ? 'REFERENCE' : st.n < g.n ? 'INSUFFICIENT_N' : fails.length ? 'NO EDGE' : 'PROMISING' });
  }
  const out = { study: 'S3-E23 R1 (trap+choppy veto on one-side signals)', prereg: 'reports/s3/E23-PREREG.md', createdAt: new Date().toISOString(), window: { from: days[0], to: days[days.length - 1], sessions: days.length, split }, vetoCounts: vc, rows, caveats: ['survivorship', 'underlying only', 'ADR = E14 atr14', 'veto judged on KEPT row; VETOED is reference'] };
  fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'E23-R1-result.json'), JSON.stringify(out, null, 1)); console.log(JSON.stringify({ vc, rows }));
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { classify };
