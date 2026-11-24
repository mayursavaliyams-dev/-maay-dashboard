#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e16-run.js — E16 (reports/s3/E16-PREREG.md, frozen 2026-11-24 17:30 IST, cde6ea496, BEFORE any run).
 * Same store, window, bans, replay and trade model as e12b-run.js (data-s3/e14/m1 cache, 0 Dhan calls, 0 network).
 * Day loop mirrors e12b-run.js (kept separate so the running E12b checkpoint is never touched).
 *   H1  LATE (STARTING + RVOL >= 3) 11:00-15:00 [gate] vs 10:00-15:00 (current, reference)
 *   H2  ONE-SIDE lane UP and DOWN separately [gate per side]
 *   H3  ONE-SIDE top-10/day by (a) time (b) score (c) RVOL (d) score x RVOL [gate each] vs all alerts (reference)
 * One trade per symbol per set per day (first alert, as E12b). Random = E12b control (same entry minute, random stock+side).
 *   node backtest-s3/e16-run.js [--runs 1000] [--budget-sec N] [--out reports/s3]   exit 3 = budget reached (resume)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const K = require('../vendor/oneside-kit');
const R = require('../early915/rules');
const L = require('../early915/levels');
const SC = require('../oneside/scanner');
const E = require('./e14-run');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const FROZEN = Object.freeze({ seed: 1416, window: { from: '2025-11-24', to: '2026-11-23' }, top: 10 });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** The pre-registered sets. Each: [id, label, filter(event, hhmm), rank|null, gated]. */
const LATE = (e) => e.state === 'STARTING' && isNum(e.relVolume) && e.relVolume >= 3;
const ONE = (e) => e.lane === 'ONE-SIDE';
const RANKS = {
  a: (x, y) => x.closeT - y.closeT,
  b: (x, y) => (y.score - x.score) || (x.closeT - y.closeT),
  c: (x, y) => ((y.relVolume || 0) - (x.relVolume || 0)) || (x.closeT - y.closeT),
  d: (x, y) => (((y.score || 0) * (y.relVolume || 0)) - ((x.score || 0) * (x.relVolume || 0))) || (x.closeT - y.closeT),
};
const SETS = [
  ['E16-H1', 'LATE STARTING RVOL>=3, 11:00-15:00', (e, h) => LATE(e) && h >= 1100 && h <= 1500, null, true],
  ['E16-H1-ref', 'LATE STARTING RVOL>=3, 10:00-15:00 (current)', (e, h) => LATE(e) && h > 1000 && h <= 1500, null, false],
  ['E16-H2-UP', 'ONE-SIDE lane UP', (e) => ONE(e) && e.dir > 0, null, true],
  ['E16-H2-DOWN', 'ONE-SIDE lane DOWN', (e) => ONE(e) && e.dir < 0, null, true],
  ['E16-H3-ALL', 'ONE-SIDE all alerts (reference)', ONE, null, false],
  ...Object.keys(RANKS).map((k) => [`E16-H3${k}`, `ONE-SIDE top-10/day rank (${k})`, ONE, k, true]),
];

/** Pure: events of one day -> per set the chosen events (first alert per symbol, then rank + top 10). */
function pickSets(events) {
  const out = {};
  for (const [id, , f, rank] of SETS) {
    let evs = events.filter((e) => f(e, K.istHHMM(e.closeT))).sort((a, b) => (a.closeT - b.closeT) || (a.symbol < b.symbol ? -1 : 1));
    const seen = new Set(); evs = evs.filter((e) => (seen.has(e.symbol) ? false : (seen.add(e.symbol), true)));
    if (rank) evs = [...evs].sort((x, y) => RANKS[rank](x, y) || (x.symbol < y.symbol ? -1 : 1)).slice(0, FROZEN.top);
    out[id] = evs;
  }
  return out;
}

function readGz(f) { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')); } catch (_) { return null; } }
function loadM1() {
  const out = {}, dir = path.join(ROOT, 'data-s3', 'e14', 'm1');
  for (const sym of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const seen = new Map();
    for (const f of fs.readdirSync(path.join(dir, sym)).filter((x) => x.endsWith('.json.gz'))) {
      const j = readGz(path.join(dir, sym, f)); if (!j || !j.bars) continue;
      for (let i = 0; i < j.t.length; i++) { const t = j.t[i] * 1000; if (!seen.has(t)) seen.set(t, { t, o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: j.v[i] }); }
    }
    out[sym] = [...seen.values()].filter((b) => [b.o, b.h, b.l, b.c].every(isNum)).sort((a, b) => a.t - b.t);
  }
  return out;
}
function banFor(day) {
  const [y, m, d] = day.split('-');
  const f = path.join(ROOT, 'data-s3', 'lake', 'raw', 'ban', y, `fo_secban_${d}${m}${y}.csv`);
  if (!fs.existsSync(f)) return null;
  return new Set(fs.readFileSync(f, 'utf8').split(/\r?\n/).slice(1).map((l) => (l.split(',')[1] || '').trim().toUpperCase()).filter(Boolean));
}
function lastTuesday(y, m) { const d = new Date(Date.UTC(y, m + 1, 0)); while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); }
function pctile(xs, p) { const s = xs.filter((x) => x !== null).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; }

function main() {
  const t0 = Date.now(), RUNS = Number(opt('--runs', 1000)), OUT = path.resolve(ROOT, opt('--out', 'reports/s3'));
  const FROM = FROZEN.window.from, TO = FROZEN.window.to;
  try { require('./trials').add({ study: 'S3-E16 late/side/top10', run: 'e16-2026-11-24 pre-registered', rows: 7, note: 'H1 11:00 LATE (1), H2 UP/DOWN (2), H3 ranks a-d (4); E16-PREREG.md cde6ea496' }); } catch (e) { console.log('trials ledger not updated:', e.message); }
  const m1 = loadM1(), syms = Object.keys(m1).filter((s) => s !== 'NIFTY').sort();
  const byDay = {}, dayCount = {};
  for (const s of syms) {
    const d = (byDay[s] = {});
    for (const b of m1[s]) { const k = R.istDay(b.t); (d[k] = d[k] || []).push(b); }
    for (const k of Object.keys(d)) dayCount[k] = (dayCount[k] || 0) + (d[k].length >= 300 ? 1 : 0);
  }
  const sessions = Object.keys(dayCount).filter((d) => dayCount[d] >= 100).sort(), sessSet = new Set(sessions);
  const isHoliday = (iso) => !sessSet.has(iso) && iso <= sessions[sessions.length - 1] && iso >= sessions[0];
  const monthlyExpiry = (y, mo) => { let e = lastTuesday(y, mo); while (isHoliday(e) || new Date(e + 'T00:00:00Z').getUTCDay() % 6 === 0) e = new Date(Date.parse(e + 'T00:00:00Z') - 86400e3).toISOString().slice(0, 10); return e; };
  const expiries = []; for (let y = 2025, m = 9; expiries.length < 18; m++) { if (m > 11) { m = 0; y++; } expiries.push(monthlyExpiry(y, m)); }
  const bhavCache = new Map(); const bhav = (d) => { if (!bhavCache.has(d)) bhavCache.set(d, L.readBhav(path.join(ROOT, 'bt-data', 'bhav-equity'), d)); return bhavCache.get(d); };
  const dailyOf = (s, upto) => {
    const rows = [];
    for (const d of sessions.filter((x) => x < upto).slice(-90)) {
      const bh = bhav(d), r = bh && bh[s];
      if (r && [r.high, r.low, r.close].every(isNum)) rows.push({ day: d, high: r.high, low: r.low, close: r.close });
      else { const bs = byDay[s][d]; if (bs && bs.length >= 300) rows.push({ day: d, high: Math.max(...bs.map((b) => b.h)), low: Math.min(...bs.map((b) => b.l)), close: bs[bs.length - 1].c }); }
    }
    return rows;
  };
  const warm = sessions.filter((d) => d < FROM).length, days = sessions.filter((d) => d >= FROM && d <= TO);
  if (!days.length || warm < 20) { console.log(`data missing: ${warm} warm-up sessions, ${days.length} window sessions`); process.exitCode = 2; return; }
  const CK = path.join(ROOT, 'data-s3', 'ckpt', `e16-${FROM}_${TO}-r${RUNS}.jsonl`);
  const BUDGET = Number(opt('--budget-sec', 0)) * 1000, over = () => BUDGET > 0 && Date.now() - t0 > BUDGET;
  const ck = { day: {}, set: {} };
  if (fs.existsSync(CK)) for (const l of fs.readFileSync(CK, 'utf8').split(/\r?\n/)) { try { const j = JSON.parse(l); if (j.k === 'day') ck.day[j.day] = j; else if (j.k === 'set') ck.set[j.id] = j; } catch (_) { /* torn last line */ } }
  fs.mkdirSync(path.dirname(CK), { recursive: true });
  const save = (o) => fs.appendFileSync(CK, JSON.stringify(o) + '\n');
  const trades = Object.fromEntries(SETS.map((s) => [s[0], []])), poolBy = {};
  const skipped = { noBars0915: 0, noLevels: 0, gapOver20: 0, banUnknownDays: 0, banned: 0, noEntryBar: 0 };
  const mkSim = (day, atr) => { const exitT = R.istMs(day, E.FROZEN.exitMin), memo = new Map(); return (s, side, entryT) => { const k = s + side + entryT; if (!memo.has(k)) memo.set(k, E.simTrade(byDay[s][day], side, entryT, atr[s], exitT)); return memo.get(k); }; };
  let resumed = 0, computed = 0;
  for (const day of days) {
    if (ck.day[day]) { const c = ck.day[day]; resumed++; for (const k of Object.keys(c.skip)) skipped[k] += c.skip[k]; for (const id of Object.keys(c.trades)) if (trades[id]) trades[id].push(...c.trades[id]); poolBy[day] = { pool: c.pool, sim: mkSim(day, c.atr) }; continue; }
    if (over()) { console.log(`budget reached after ${computed} new days (${resumed} resumed of ${days.length}); checkpoint ${CK}`); process.exitCode = 3; return; }
    computed++;
    const sk0 = { ...skipped }, tr0 = Object.fromEntries(SETS.map((x) => [x[0], trades[x[0]].length]));
    const ban = banFor(day); if (!ban) skipped.banUnknownDays++;
    const prior = sessions.filter((d) => d < day).slice(-21), levels = {}, todayBars = {};
    for (const s of syms) {
      const bs = byDay[s][day]; if (!bs || !bs.length || R.istMinute(bs[0].t) !== R.OPEN_MIN) { skipped.noBars0915++; continue; }
      const earlier = []; for (const d of prior) if (byDay[s][d]) for (const b of byDay[s][d]) earlier.push(b);
      const lv = L.stockLevels({ symbol: s, forDay: day, daily: dailyOf(s, day), m1: earlier, banned: !!(ban && ban.has(s)), ivPrev: null, expiries, futures: [], isHoliday });
      if (!lv.prevClose || !lv.pivots) { skipped.noLevels++; continue; }
      if (Math.abs(bs[0].o / lv.prevClose - 1) * 100 > E.FROZEN.gapDropPct) { skipped.gapOver20++; continue; }
      if (lv.banned) { skipped.banned++; continue; }
      levels[s] = lv; todayBars[s] = bs;
    }
    const exitT = R.istMs(day, E.FROZEN.exitMin), ctxBy = {};
    for (const s of Object.keys(levels)) {
      const ps = prior.slice(-20).map((d) => byDay[s][d]).filter((b) => b && b.length >= 300);
      ctxBy[s] = SC.buildCtx({ priorSessions: ps, daily15: levels[s].daily15 || null, sector: null });
    }
    const { events } = SC.replayDay(day, ctxBy, todayBars);
    const pool = Object.keys(ctxBy).filter((s) => isNum(levels[s].atr14)), atr = {}; for (const s of pool) atr[s] = levels[s].atr14;
    poolBy[day] = { pool, sim: mkSim(day, atr) };
    const picked = pickSets(events);
    for (const [id] of SETS) for (const e of picked[id]) {
      const tr = E.simTrade(todayBars[e.symbol], e.dir > 0 ? 'UP' : 'DOWN', e.closeT, levels[e.symbol].atr14, exitT);
      if (!tr) { skipped.noEntryBar++; continue; }
      trades[id].push({ ...tr, day, s: e.symbol, entryT: e.closeT, score: e.score, rv: e.relVolume });
    }
    save({ k: 'day', day, pool, atr, skip: Object.fromEntries(Object.keys(skipped).map((k) => [k, skipped[k] - sk0[k]])), trades: Object.fromEntries(SETS.map((x) => [x[0], trades[x[0]].slice(tr0[x[0]])])) });
    if (days.indexOf(day) % 20 === 0) console.log(`  ${day}: stocks ${Object.keys(levels).length} H3-ALL ${trades['E16-H3-ALL'].length} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  }
  const g = E.FROZEN.gate, result = [];
  for (const [li, [id, label, , , gated]] of SETS.map((s, i) => [i, s])) {
    if (ck.set[id]) { result.push(ck.set[id].row); continue; }
    if (over()) { console.log(`budget reached before set ${id}; checkpoint ${CK}`); process.exitCode = 3; return; }
    const rng = E.mulberry32(FROZEN.seed + li), ts = trades[id], st = E.stats(ts), pfs = [];
    for (let r = 0; r < RUNS && ts.length; r++) {
      const net = [];
      for (const t of ts) {
        const P = poolBy[t.day]; if (!P || !P.pool.length) continue;
        for (let k = 0; k < 20; k++) { const s = P.pool[Math.floor(rng() * P.pool.length)], x = P.sim(s, rng() < 0.5 ? 'UP' : 'DOWN', t.entryT); if (x) { net.push(x.net); break; } }
      }
      pfs.push(E.pf(net));
    }
    const p95 = pctile(pfs, 0.95), beats = p95 !== null && st.pf !== null && st.pf > p95;
    const fails = ts.length ? [st.n < g.n && 'n<100', !(st.pf >= g.pf) && 'PF<1.3', !beats && 'not>random p95', !(st.monthsPos >= g.monthsPos) && 'months<70%'].filter(Boolean) : ['NO TRADES'];
    const row = { id, label, gated, ...st, randomP95: p95, beatsRandom: beats, gateFails: fails, verdict: !ts.length ? 'NO TRADES' : st.n < g.nJudge ? '—' : fails.length ? 'NO EDGE' : 'PROMISING' };
    result.push(row); save({ k: 'set', id, row });
  }
  const by = Object.fromEntries(result.map((r) => [r.id, r]));
  const passed = (id) => by[id] && by[id].verdict === 'PROMISING';
  const h3 = Object.keys(RANKS).map((k) => `E16-H3${k}`).filter(passed).sort((a, b) => (by[b].pf - by[a].pf) || (a < b ? -1 : 1));
  const out = { study: 'S3-E16 late/side/top10', frozen: 'reports/s3/E16-PREREG.md (cde6ea496)', createdAt: new Date().toISOString(), FROZEN,
    window: { from: days[0], to: days[days.length - 1], sessions: days.length, warmupSessions: warm }, stocks: syms.length, skipped,
    hypotheses: { H1: passed('E16-H1') ? 'PASS' : 'FAIL', H2: { UP: passed('E16-H2-UP') ? 'PASS' : 'FAIL', DOWN: passed('E16-H2-DOWN') ? 'PASS' : 'FAIL (PUT side NO EDGE)' }, H3: h3.length ? `PASS winner ${h3[0]}` : 'FAIL (no rank passes)' },
    result, caveats: ['survivorship: current F&O list', 'underlying only, not option P&L', 'trades on one day are correlated', 'random seed 1416 chosen at run (prereg names no seed); control = E12b'],
    elapsedSec: Math.round((Date.now() - t0) / 1000), resumedDays: resumed, computedDays: computed };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'E16-RESULT.json'), JSON.stringify(out, null, 1));
  console.log('wrote', path.join(OUT, 'E16-RESULT.json'), JSON.stringify(out.hypotheses), JSON.stringify(result.map((r) => [r.id, r.n, r.pf && +r.pf.toFixed(3), r.randomP95 && +r.randomP95.toFixed(3), r.verdict])));
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { SETS, RANKS, pickSets, FROZEN };
