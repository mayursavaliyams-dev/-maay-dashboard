#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e17-run.js — E17 exit study (PRE-REG reports/s3/E17-PREREG.md, frozen 2026-11-25 09:5x).
 * Entries = the E12b trades of E12-02 / E12-03 / E12-11 read from the E12b checkpoint (same entries, no change);
 * exits X1-X4 from e17-exits.js. 0 Dhan calls. RUN only after 15:45 on a trading day (BelowNormal).
 *   node backtest-s3/e17-run.js [--runs 1000] [--out reports/s3] [--budget-sec N] [--selftest]
 * X4 needs the kit state per symbol, so each day is replayed once (same levels/ctx code as e12b-run).
 */
const fs = require('fs');
const path = require('path');
const R = require('../early915/rules');
const L = require('../early915/levels');
const SC = require('../oneside/scanner');
const E = require('./e14-run');
const B = require('./e12b-run');
const { simExit } = require('./e17-exits');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const FROZEN = Object.freeze({ seed: 1417, build: { from: '2025-11-24', to: '2026-05-22' }, decide: { from: '2026-05-25', to: '2026-11-23' },
  gate: { pf: 1.3, n: 100, monthsPos: 0.7, buildPf: 1.1 }, lanes: ['E12-02', 'E12-03', 'E12-11'], exits: ['X1', 'X2', 'X3', 'X4'] });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const pctile = B.pctile;

/** first TIRING/ENDED event close time of `symbol` strictly after entryT (ms) or null. */
function tiredTime(events, symbol, entryT) {
  let best = null;
  for (const e of events) if (e.symbol === symbol && (e.state === 'TIRING' || e.state === 'ENDED') && e.closeT > entryT && (best === null || e.closeT < best)) best = e.closeT;
  return best;
}
/** gate verdict for one cell: decide-set stats + build-set PF + random p95 beaten. */
function verdict(decide, build, p95) {
  const g = FROZEN.gate, st = E.stats(decide), bs = build.length ? E.pf(build.map((t) => t.net)) : null;
  const beats = p95 !== null && st.pf !== null && st.pf > p95;
  const fails = decide.length ? [st.n < g.n && 'n<100', !(st.pf >= g.pf) && 'PF<1.3', !beats && 'not>random p95', !(st.monthsPos >= g.monthsPos) && 'months<70%', !(bs >= g.buildPf) && 'BUILD PF<1.1'].filter(Boolean) : ['NO TRADES'];
  return { st, buildPf: bs, fails, verdict: !decide.length ? 'NO TRADES' : fails.length ? 'NO EDGE' : 'PROMISING' };
}

function main() {
  const t0 = Date.now(), RUNS = Number(opt('--runs', 1000)), OUT = path.resolve(ROOT, opt('--out', 'reports/s3'));
  const BUDGET = Number(opt('--budget-sec', 0)) * 1000, over = () => BUDGET > 0 && Date.now() - t0 > BUDGET;
  const E12CK = path.join(ROOT, 'data-s3', 'ckpt', 'e12b-2025-11-24_2026-11-23-r1000.jsonl');
  if (!fs.existsSync(E12CK)) { console.log('data missing: E12b checkpoint ' + E12CK); process.exitCode = 2; return; }
  const dayRec = {};
  for (const l of fs.readFileSync(E12CK, 'utf8').split(/\r?\n/)) { try { const j = JSON.parse(l); if (j.k === 'day') dayRec[j.day] = j; } catch (_) { /* torn */ } }
  const days = Object.keys(dayRec).sort();
  const m1 = B.loadM1(), syms = Object.keys(m1).filter((s) => s !== 'NIFTY').sort();
  const byDay = {}, dayCount = {};
  for (const s of syms) { const d = (byDay[s] = {}); for (const b of m1[s]) { const k = R.istDay(b.t); (d[k] = d[k] || []).push(b); } for (const k of Object.keys(d)) dayCount[k] = (dayCount[k] || 0) + (d[k].length >= 300 ? 1 : 0); }
  const sessions = Object.keys(dayCount).filter((d) => dayCount[d] >= 100).sort();
  const sessSet = new Set(sessions), isHoliday = (iso) => !sessSet.has(iso) && iso <= sessions[sessions.length - 1] && iso >= sessions[0];
  const monthlyExpiry = (y, mo) => { let e = B.lastTuesday(y, mo); while (isHoliday(e) || new Date(e + 'T00:00:00Z').getUTCDay() % 6 === 0) e = new Date(Date.parse(e + 'T00:00:00Z') - 86400e3).toISOString().slice(0, 10); return e; };
  const expiries = []; for (let y = 2025, m = 9; expiries.length < 18; m++) { if (m > 11) { m = 0; y++; } expiries.push(monthlyExpiry(y, m)); }
  const bhavCache = new Map(), bhav = (d) => { if (!bhavCache.has(d)) bhavCache.set(d, L.readBhav(path.join(ROOT, 'bt-data', 'bhav-equity'), d)); return bhavCache.get(d); };
  const dailyOf = (s, upto) => { const rows = []; for (const d of sessions.filter((x) => x < upto).slice(-90)) { const r = (bhav(d) || {})[s]; if (r && [r.high, r.low, r.close].every(isNum)) rows.push({ day: d, high: r.high, low: r.low, close: r.close }); else { const bs = byDay[s][d]; if (bs && bs.length >= 300) rows.push({ day: d, high: Math.max(...bs.map((b) => b.h)), low: Math.min(...bs.map((b) => b.l)), close: bs[bs.length - 1].c }); } } return rows; };

  const trades = {}; for (const l of FROZEN.lanes) for (const x of FROZEN.exits) trades[l + '/' + x] = [];
  const CK = path.join(ROOT, 'data-s3', 'ckpt', 'e17-' + FROZEN.build.from + '_' + FROZEN.decide.to + '.jsonl'), done = new Set();
  fs.mkdirSync(path.dirname(CK), { recursive: true });
  if (fs.existsSync(CK)) for (const l of fs.readFileSync(CK, 'utf8').split(String.fromCharCode(10))) { try { const j = JSON.parse(l); if (j.k === 'day') { done.add(j.day); for (const c of Object.keys(j.t)) if (trades[c]) trades[c].push(...j.t[c]); } } catch (_) { /* torn */ } }
  for (const day of days) {
    if (done.has(day)) continue;
    const rec = dayRec[day], exitT = R.istMs(day, E.FROZEN.exitMin), atr = rec.atr;
    const need = FROZEN.lanes.some((l) => (rec.trades[l] || []).length);
    if (!need) continue;
    if (over()) { console.log('budget reached at ' + day); process.exitCode = 3; return; }
    // X4 states: replay the day once (same ctx construction as e12b-run)
    const prior = sessions.filter((d) => d < day).slice(-21), ctxBy = {}, bars = {};
    // replayDay processes each symbol independently, so only symbols with an E12b trade can change tiredT (same result, ~far faster)
    const traded = new Set(); for (const l of FROZEN.lanes) for (const t of rec.trades[l] || []) traded.add(t.s);
    for (const s of Object.keys(atr)) {
      if (!traded.has(s)) continue;
      const bs = byDay[s] && byDay[s][day]; if (!bs || !bs.length) continue;
      const earlier = []; for (const d of prior) if (byDay[s][d]) for (const b of byDay[s][d]) earlier.push(b);
      const lv = L.stockLevels({ symbol: s, forDay: day, daily: dailyOf(s, day), m1: earlier, banned: false, ivPrev: null, expiries, futures: [], isHoliday });
      if (!lv.prevClose || !lv.pivots) continue;
      ctxBy[s] = SC.buildCtx({ priorSessions: prior.slice(-20).map((d) => byDay[s][d]).filter((b) => b && b.length >= 300), daily15: lv.daily15 || null, sector: null });
      bars[s] = bs;
    }
    const { events } = SC.replayDay(day, ctxBy, bars);
    const before = {}; for (const c of Object.keys(trades)) before[c] = trades[c].length;
    for (const lane of FROZEN.lanes) for (const t of rec.trades[lane] || []) {
      const bs = byDay[t.s] && byDay[t.s][day]; if (!bs) continue;
      const tiredT = tiredTime(events, t.s, t.entryT);
      for (const x of FROZEN.exits) {
        const r = simExit(x, bs, t.side, t.entryT, rec.atr[t.s], exitT, { tiredT });
        if (r) trades[lane + '/' + x].push({ ...r, day, s: t.s, entryT: t.entryT, optPct: 0 });
      }
    }
    const dt = {}; for (const c of Object.keys(trades)) dt[c] = trades[c].slice(before[c]);
    fs.appendFileSync(CK, JSON.stringify({ k: 'day', day, t: dt }) + String.fromCharCode(10));
  }
  const inR = (d, w) => d >= w.from && d <= w.to, result = [];
  let ci = 0;
  for (const lane of FROZEN.lanes) for (const x of FROZEN.exits) {
    const all = trades[lane + '/' + x], dec = all.filter((t) => inR(t.day, FROZEN.decide)), bld = all.filter((t) => inR(t.day, FROZEN.build));
    const rng = E.mulberry32(FROZEN.seed + ci++), pfs = [];
    for (let r = 0; r < RUNS && dec.length; r++) {
      const net = [];
      for (const t of dec) {
        const rec = dayRec[t.day], pool = rec.pool, exitT = R.istMs(t.day, E.FROZEN.exitMin); if (!pool.length) continue;
        for (let k = 0; k < 20; k++) { const s = pool[Math.floor(rng() * pool.length)], bs = byDay[s] && byDay[s][t.day]; if (!bs) continue; const y = simExit(x, bs, rng() < 0.5 ? 'UP' : 'DOWN', t.entryT, rec.atr[s], exitT, { tiredT: null }); if (y) { net.push(y.net); break; } }
      }
      pfs.push(E.pf(net));
    }
    const p95 = pctile(pfs, 0.95), v = verdict(dec, bld, p95);
    result.push({ cell: lane + '/' + x, lane, exit: x, ...v.st, buildN: bld.length, buildPf: v.buildPf, randomP95: p95, gateFails: v.fails, verdict: v.verdict });
  }
  const out = { study: 'S3-E17 exits', frozen: 'reports/s3/E17-PREREG.md', createdAt: new Date().toISOString(), FROZEN, bonferroni: 'nominal p-level / 12 cells; single PASS = hypothesis only',
    caveats: ['underlying only', 'random baseline X4 uses time/stop fallback (no kit state for random picks)', 'survivorship: current F&O list'], elapsedSec: Math.round((Date.now() - t0) / 1000), result };
  fs.mkdirSync(OUT, { recursive: true });
  const f = path.join(OUT, 'E17-result.json'); fs.writeFileSync(f, JSON.stringify(out, null, 1));
  const rows = result.map((r) => `| ${r.cell} | ${r.n} | ${r.pf === null ? '—' : r.pf.toFixed(2)} | ${r.win === null ? '—' : r.win.toFixed(1)} | ${r.randomP95 === null ? '—' : r.randomP95.toFixed(2)} | ${r.buildPf === null ? '—' : r.buildPf.toFixed(2)} | ${r.verdict} ${r.gateFails.join(', ')} |`);
  fs.writeFileSync(path.join(OUT, 'E17-RESULT.md'), `# E17 પરિણામ (12 cells, DECIDE ${FROZEN.decide.from}..${FROZEN.decide.to})\n\n| cell | n | PF | win % | random p95 | BUILD PF | verdict |\n|---|---|---|---|---|---|---|\n${rows.join('\n')}\n\nGate PF≥1.3, n≥100, >random p95, ≥70 % months +, BUILD PF≥1.1. Underlying only. 12 cells → Bonferroni; ek PASS = hypothesis.\n`);
  console.log('wrote', f);
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { FROZEN, tiredTime, verdict, main };
