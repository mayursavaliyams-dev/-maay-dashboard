#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e12b-run.js — E12b: the 18 pre-registered E12 sub-lanes re-run on the 6/12-month S3 store
 * (STRATEGY-S3-E12.md, section "E12b", frozen 2026-11-24 14:2x BEFORE any run). 0 Dhan calls (data-s3/e14/m1 cache only).
 * Lane definitions = SUB of e12-run.js (imported, unchanged). Trade/cost = E14 section 4 (simTrade from e14-run.js).
 *   node backtest-s3/e12b-run.js [--from 2025-11-24] [--to 2026-11-23] [--runs 1000] [--out reports/s3]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const K = require('../vendor/oneside-kit');
const R = require('../early915/rules');
const L = require('../early915/levels');
const SC = require('../oneside/scanner');
const { Store } = require('../oneside/store');
const E = require('./e14-run');
const { SUB } = require('./e12-run');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const FROZEN = Object.freeze({ seed: 1412, window: { from: '2025-11-24', to: '2026-11-23' } });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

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
  const FROM = opt('--from', FROZEN.window.from), TO = opt('--to', FROZEN.window.to);
  const m1 = loadM1(), syms = Object.keys(m1).filter((s) => s !== 'NIFTY').sort();
  const byDay = {}, dayCount = {};
  for (const s of syms) {
    const d = (byDay[s] = {});
    for (const b of m1[s]) { const k = R.istDay(b.t); (d[k] = d[k] || []).push(b); }
    for (const k of Object.keys(d)) dayCount[k] = (dayCount[k] || 0) + (d[k].length >= 300 ? 1 : 0);
  }
  const sessions = Object.keys(dayCount).filter((d) => dayCount[d] >= 100).sort();
  const sessSet = new Set(sessions);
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
  const warm = sessions.filter((d) => d < FROM).length;
  const days = sessions.filter((d) => d >= FROM && d <= TO);
  if (!days.length || warm < 20) { console.log(`data missing: ${warm} warm-up sessions before ${FROM} (need 20), ${days.length} window sessions`); process.exitCode = 2; return; }
  const store = new Store(path.join(ROOT, 'data', 'oneside-store'));
  // --- checkpoint/resume (ORDER-1840): one JSONL line per finished day, then one per finished lane ---
  const CK = path.resolve(ROOT, opt('--ckpt', path.join('data-s3', 'ckpt', `e12b-${FROM}_${TO}-r${RUNS}.jsonl`)));
  const BUDGET = Number(opt('--budget-sec', 0)) * 1000, over = () => BUDGET > 0 && Date.now() - t0 > BUDGET;
  const ck = { day: {}, lane: {} };
  if (fs.existsSync(CK)) for (const l of fs.readFileSync(CK, 'utf8').split(/\r?\n/)) { try { const j = JSON.parse(l); if (j.k === 'day') ck.day[j.day] = j; else if (j.k === 'lane') ck.lane[j.id] = j; } catch (_) { /* torn last line ignored */ } }
  fs.mkdirSync(path.dirname(CK), { recursive: true });
  const save = (o) => fs.appendFileSync(CK, JSON.stringify(o) + '\n');
  const trades = Object.fromEntries(SUB.map((s) => [s[0], []]));
  const poolBy = {}, skipped = { noBars0915: 0, noLevels: 0, gapOver20: 0, banUnknownDays: 0, banned: 0, noEntryBar: 0 };
  let newsDays = 0;
  const mkSim = (day, atr) => { const exitT = R.istMs(day, E.FROZEN.exitMin), memo = new Map(); return (s, side, entryT) => { const k = s + side + entryT; if (!memo.has(k)) memo.set(k, E.simTrade(byDay[s][day], side, entryT, atr[s], exitT)); return memo.get(k); }; };
  let resumed = 0, computed = 0;
  for (const day of days) {
    if (ck.day[day]) { const c = ck.day[day]; resumed++; if (c.hasNews) newsDays++; for (const k of Object.keys(c.skip)) skipped[k] += c.skip[k]; for (const id of Object.keys(c.trades)) trades[id].push(...c.trades[id]); poolBy[day] = { pool: c.pool, sim: mkSim(day, c.atr) }; continue; }
    if (over()) { console.log(`budget reached after ${computed} new days (${resumed} resumed); checkpoint ${CK}`); process.exitCode = 3; return; }
    computed++;
    const sk0 = { ...skipped }, tr0 = Object.fromEntries(SUB.map((x) => [x[0], trades[x[0]].length]));
    const ban = banFor(day); if (!ban) skipped.banUnknownDays++;
    const prior = sessions.filter((d) => d < day).slice(-21);
    const levels = {}, todayBars = {};
    for (const s of syms) {
      const bs = byDay[s][day]; if (!bs || !bs.length || R.istMinute(bs[0].t) !== R.OPEN_MIN) { skipped.noBars0915++; continue; }
      const earlier = []; for (const d of prior) if (byDay[s][d]) for (const b of byDay[s][d]) earlier.push(b);
      const lv = L.stockLevels({ symbol: s, forDay: day, daily: dailyOf(s, day), m1: earlier, banned: !!(ban && ban.has(s)), ivPrev: null, expiries, futures: [], isHoliday });
      if (!lv.prevClose || !lv.pivots) { skipped.noLevels++; continue; }
      if (Math.abs(bs[0].o / lv.prevClose - 1) * 100 > E.FROZEN.gapDropPct) { skipped.gapOver20++; continue; }
      if (lv.banned) { skipped.banned++; continue; }
      levels[s] = lv; todayBars[s] = bs;
    }
    const exitT = R.istMs(day, E.FROZEN.exitMin), ctxBy = {}, bars = {};
    for (const s of Object.keys(levels)) {
      const ps = prior.slice(-20).map((d) => byDay[s][d]).filter((b) => b && b.length >= 300);
      ctxBy[s] = SC.buildCtx({ priorSessions: ps, daily15: levels[s].daily15 || null, sector: null });
      bars[s] = todayBars[s];
    }
    const news = store.readNews(day) || [], hasNews = news.length > 0; if (hasNews) newsDays++;
    const { events } = SC.replayDay(day, ctxBy, bars);
    const pool = Object.keys(ctxBy).filter((s) => isNum(levels[s].atr14)), atr = {}; for (const s of pool) atr[s] = levels[s].atr14;
    poolBy[day] = { pool, sim: mkSim(day, atr) };
    for (const [id, , lane, pred, newsKind, rank] of SUB) {
      let evs = events.filter((e) => (pred ? pred(e, K.istHHMM(e.closeT)) : e.lane === lane)).sort((a, b) => a.closeT - b.closeT);
      const seen = new Set(); evs = evs.filter((e) => (seen.has(e.symbol) ? false : (seen.add(e.symbol), true)));
      if (newsKind) {
        if (!hasNews) continue;
        evs = evs.filter((e) => {
          const before = news.some((n) => n.sym === e.symbol && n.t <= e.closeT), after = news.some((n) => n.sym === e.symbol && n.t > e.closeT);
          return newsKind === 'BEFORE' ? before : newsKind === 'AFTER' ? !before && after : !before && !after;
        });
      }
      if (rank === 'TOP10') evs = evs.sort((a, b) => (b.score - a.score) || (b.relVolume - a.relVolume) || (a.closeT - b.closeT)).slice(0, 10);
      for (const e of evs) {
        const tr = E.simTrade(todayBars[e.symbol], e.dir > 0 ? 'UP' : 'DOWN', e.closeT, levels[e.symbol].atr14, exitT);
        if (!tr) { skipped.noEntryBar++; continue; }
        trades[id].push({ ...tr, day, s: e.symbol, entryT: e.closeT });
      }
    }
    save({ k: 'day', day, hasNews, pool, atr, skip: Object.fromEntries(Object.keys(skipped).map((k) => [k, skipped[k] - sk0[k]])), trades: Object.fromEntries(SUB.map((x) => [x[0], trades[x[0]].slice(tr0[x[0]])])) });
    if (days.indexOf(day) % 20 === 0) console.log(`  ${day}: stocks ${Object.keys(levels).length} E12-15 trades ${trades['E12-15'].length}`);
  }
  const g = E.FROZEN.gate, result = [];
  for (const [li, [id, def]] of SUB.map((s, i) => [i, [s[0], s[1]]])) {
    if (ck.lane[id]) { result.push(ck.lane[id].row); continue; }
    if (over()) { console.log(`budget reached before lane ${id}; checkpoint ${CK}`); process.exitCode = 3; return; }
    const rng = E.mulberry32(FROZEN.seed + li); // per-lane stream so a lane can resume alone
    const ts = trades[id], st = E.stats(ts), pfs = [];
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
    const row = { id, def, ...st, randomP95: p95, gateFails: fails, verdict: !ts.length ? 'NO TRADES' : fails.length ? 'NO EDGE' : 'PROMISING' };
    result.push(row); save({ k: 'lane', id, row });
  }
  const out = { study: 'S3-E12b oneside+news (6/12-month)', frozen: 'backtest-s3/STRATEGY-S3-E12.md (E12b)', createdAt: new Date().toISOString(), FROZEN,
    window: { from: days[0], to: days[days.length - 1], sessions: days.length, warmupSessions: warm, newsDays, newsUnknownDays: days.length - newsDays }, stocks: syms.length, skipped, result,
    caveats: ['survivorship: current F&O list', 'underlying only; option columns not run', 'news only on days recorded since 2026-11-13'], elapsedSec: Math.round((Date.now() - t0) / 1000), resumedDays: resumed, computedDays: computed, rngNote: 'per-lane stream seed=1412+laneIndex (checkpoint/resume; no earlier E12b result existed)' };
  fs.mkdirSync(OUT, { recursive: true });
  const f = path.join(OUT, 'E12b-result.json'); fs.writeFileSync(f, JSON.stringify(out, null, 1));
  console.log('wrote', f, JSON.stringify(result.map((r) => [r.id, r.n, r.pf, r.randomP95, r.verdict])));
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { FROZEN, main, loadM1, banFor, lastTuesday, pctile, readGz };
