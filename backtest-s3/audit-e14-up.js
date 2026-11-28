#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/audit-e14-up.js — AUDIT (not a re-tune) of E14 T2 UP = 0 vs T3 DOWN = 5. CLAUDE CHAT order 2026-11-24 12:10.
 * Offline, 0 Dhan calls. Rules imported READ-ONLY from early915/. Same data/levels path as e14-run.js (frozen E14).
 *   1. MIRROR test: every stock-day's 09:15–09:29 bars + levels are reflected around prevClose (p' = 2C − p). A symmetric
 *      rule set must give evaluate(mirror).up == evaluate(original).down (and vice versa) for A1–A7 and the live tabs.
 *   2. Funnel by side over all sessions: each A-check, all-A, tabs, candidate, top-20 queue, C1-testable, C1 pass, C3 pass.
 *   3. Three replay days (C1-testable span, the 3 sessions with the highest median 09:29 %chg = strongest UP breadth):
 *      the 20 biggest UP movers at 09:29 and every UP check that failed.
 *   node backtest-s3/audit-e14-up.js [--out reports/s3]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const R = require('../early915/rules');
const L = require('../early915/levels');
const { Early915 } = require('../early915/engine');

const ROOT = path.join(__dirname, '..');
const E14 = path.join(ROOT, 'data-s3', 'e14');
const args = process.argv.slice(2);
const OUT = path.resolve(ROOT, args.includes('--out') ? args[args.indexOf('--out') + 1] : 'reports/s3');
const FROM = '2026-05-25', TO = '2026-11-23';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const CHECKS = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'];

/** Reflect bars and levels around K = prevClose. Volume is unchanged (RVOL identical). */
function mirrorBars(bars, K) { return bars.map((b) => ({ t: b.t, o: 2 * K - b.o, h: 2 * K - b.l, l: 2 * K - b.h, c: 2 * K - b.c, v: b.v })); }
function mirrorLevels(lv) {
  const K = lv.prevClose, P = lv.pivots;
  return { ...lv, pivots: { P: 2 * K - P.P, R1: 2 * K - P.S1, R2: 2 * K - P.S2, S1: 2 * K - P.R1, S2: 2 * K - P.R2 }, prior5mCloses: (lv.prior5mCloses || []).map((c) => 2 * K - c) };
}
/** Compare one side's checks+tabs; returns list of differing keys. */
function sideDiff(a, b) {
  const d = [];
  for (const k of CHECKS) if (a.checks[k] !== b.checks[k]) d.push(k);
  for (const k of ['move1pct', 'levelBreak', 'rvol2']) if (a.tabs[k] !== b.tabs[k]) d.push('tab:' + k);
  return d;
}
/** Near-boundary: a mismatch caused only by float rounding at an exact threshold (reported separately, not a bug). */
function nearBoundary(ev, lv, key) {
  const eps = 1e-6, P = lv.pivots, chg = ev.chgPct;
  if (key === 'A1') return Math.abs(ev.open - ev.low) < eps * ev.open || Math.abs(ev.open - ev.high) < eps * ev.open;
  if (key === 'A2' || key === 'tab:levelBreak') return Math.abs(ev.ltp - P.R1) < eps * ev.ltp || Math.abs(ev.ltp - P.S1) < eps * ev.ltp;
  if (key === 'A3') return Math.abs(ev.ltp - P.R2) < eps * ev.ltp || Math.abs(ev.ltp - P.S2) < eps * ev.ltp;
  if (key === 'A4') return [0.5, 2.5].some((x) => Math.abs(Math.abs(chg) - x) < 0.011);
  if (key === 'A6') return isNum(ev.ema20_5m) && Math.abs(ev.last5mClose - ev.ema20_5m) < eps * ev.ltp;
  if (key === 'A7') return isNum(ev.vwap) && Math.abs(ev.ltp - ev.vwap) < 0.011;
  if (key === 'tab:move1pct') { const up = (ev.ltp - ev.low) / ev.low * 100, dn = (ev.high - ev.ltp) / ev.high * 100, upM = (ev.ltp - ev.low) / (2 * lv.prevClose - ev.low) * 100, dnM = (ev.high - ev.ltp) / (2 * lv.prevClose - ev.high) * 100; return [up, dn, upM, dnM].some((x) => Math.abs(x - 1) < 0.1); }   // % move is relative to low (UP) / high (DOWN): a reflection changes the denominator, so only near-1% cases may differ
  return false;
}

function readGz(f) { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')); } catch (_) { return null; } }
function loadM1() {
  const out = {}, dir = path.join(E14, 'm1');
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
function loadFut5() {
  const out = {}, dir = path.join(E14, 'fut5');
  for (const sym of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    for (const f of fs.readdirSync(path.join(dir, sym)).filter((x) => x.endsWith('.json.gz'))) {
      const j = readGz(path.join(dir, sym, f)); if (!j || !j.bars) continue;
      const m = ((out[sym] = out[sym] || {})[f.slice(0, 7)] = (out[sym] && out[sym][f.slice(0, 7)]) || new Map());
      for (let i = 0; i < j.t.length; i++) if (isNum(j.oi[i])) m.set(j.t[i] * 1000, { t: j.t[i] * 1000, c: j.c[i], oi: j.oi[i] });
    }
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

function main() {
  const t0 = Date.now();
  const m1 = loadM1(), fut = loadFut5(), syms = Object.keys(m1).sort();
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
  const expiries = []; for (let y = 2026, m = 3; expiries.length < 18; m++) { if (m > 11) { m = 0; y++; } expiries.push(monthlyExpiry(y, m)); }
  const tradeDays = sessions.filter((d) => d >= FROM && d <= TO);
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
  const side0 = () => ({ evaluated: 0, ...Object.fromEntries(CHECKS.map((k) => [k, 0])), allA: 0, tabs2: 0, candidate: 0, queue: 0, c1Testable: 0, c1Pass: 0, c3Pass: 0, c1Intervals: {} });
  const funnel = { UP: side0(), DOWN: side0() };
  const mirror = { compared: 0, mismatches: 0, boundaryOnly: 0, boundaryByKey: {}, realMismatch: [] };
  const perDay = {};     // day -> [{s, ev, lv, dayChg}]
  for (const day of tradeDays) {
    const ban = banFor(day), prior = sessions.filter((d) => d < day).slice(-21);
    const levels = {}, eng = new Early915({ day, levels }), rows = [];
    for (const s of syms) {
      const bs = byDay[s][day]; if (!bs || !bs.length || R.istMinute(bs[0].t) !== R.OPEN_MIN) continue;
      const earlier = []; for (const d of prior) if (byDay[s][d]) for (const b of byDay[s][d]) earlier.push(b);
      const lv = L.stockLevels({ symbol: s, forDay: day, daily: dailyOf(s, day), m1: earlier, banned: !!(ban && ban.has(s)), ivPrev: null, expiries, futures: [{ expiry: expiries[0], securityId: 'x', name: s + ' FUT' }], isHoliday });
      if (!lv.prevClose || !lv.pivots) continue;
      if (Math.abs(bs[0].o / lv.prevClose - 1) * 100 > 20) continue;
      levels[s] = lv; eng.levels = levels;
      const st = eng.onBars(s, bs);
      if (!st || st.excluded || !st.ev || !st.ev.up) continue;
      const ev = st.ev;
      /* 1. mirror */
      const evM = R.evaluate(eng.windowBars(mirrorBars(bs, lv.prevClose)), mirrorLevels(lv));
      for (const [a, b] of [[evM.up, ev.down], [evM.down, ev.up]]) {
        mirror.compared++;
        const d = sideDiff(a, b);
        if (d.length) {
          mirror.mismatches++;
          const real = d.filter((k) => !nearBoundary(ev, lv, k));
          if (real.length) mirror.realMismatch.push({ day, s, keys: real }); else { mirror.boundaryOnly++; for (const k of d) mirror.boundaryByKey[k] = (mirror.boundaryByKey[k] || 0) + 1; }
        }
      }
      /* 2. funnel */
      for (const dir of ['UP', 'DOWN']) {
        const sd = dir === 'UP' ? ev.up : ev.down, F = funnel[dir];
        F.evaluated++;
        for (const k of CHECKS) if (sd.checks[k]) F[k]++;
        if (CHECKS.every((k) => sd.checks[k])) F.allA++;
        if (sd.tabCount >= R.TH.tabsNeeded) F.tabs2++;
        if (sd.candidate) F.candidate++;
      }
      const last15 = bs.filter((b) => R.istMinute(b.t) < 15 * 60 + 15).pop();
      rows.push({ s, ev, lv, dayChg: last15 ? (last15.c / lv.prevClose - 1) * 100 : null });
    }
    /* queue + C1 + C3 per side (same path as e14-run record()) */
    const queue = [...eng.state.values()].filter((st) => !st.excluded && st.side && st.side.candidate)
      .sort((a, b) => (b.side.tabCount - a.side.tabCount) || ((b.ev.rvol || 0) - (a.ev.rvol || 0)) || (a.symbol < b.symbol ? -1 : 1)).slice(0, R.TH.maxConfirm);
    const mo = R.pickExpiry(expiries, day, isHoliday), month = mo.expiry ? mo.expiry.slice(0, 7) : null;
    let c1Testable = false;
    for (const st of queue) {
      const dir = st.side.side, F = funnel[dir], lv = levels[st.symbol];
      F.queue++;
      const fm = fut[st.symbol] && month ? fut[st.symbol][month] : null;
      const bars5 = fm ? [0, 5, 10].map((k) => fm.get(R.istMs(day, R.OPEN_MIN + k))).filter(Boolean) : [];
      if (bars5.length === 3) {
        c1Testable = true; F.c1Testable++;
        const c1 = R.futuresCheck(bars5, dir), key = c1.intervals.join(' → ');
        F.c1Intervals[key] = (F.c1Intervals[key] || 0) + 1;
        if (c1.pass) F.c1Pass++;
      }
      const c3 = R.riskCheck({ gapPct: (st.ev.open - lv.prevClose) / lv.prevClose * 100, ivNow: null, ivPrev: null, priorMove: lv.priorMove, dir, banned: lv.banned });
      if (c3.pass) F.c3Pass++;
    }
    /* C1 testability for the day = the futures cache has the 3 slots for most stocks (independent of the queue) */
    let futOk = 0; for (const s of Object.keys(levels)) { const fm = fut[s] && month ? fut[s][month] : null; if (fm && [0, 5, 10].every((k) => fm.has(R.istMs(day, R.OPEN_MIN + k)))) futOk++; }
    perDay[day] = { rows, futOk, stocks: Object.keys(levels).length, queueUp: queue.filter((q) => q.side.side === 'UP').length, queueDown: queue.filter((q) => q.side.side === 'DOWN').length, c1Testable };
  }
  /* 3. three replay days: C1-testable span, strongest UP breadth (median 09:29 %chg) */
  const median = (xs) => { const s = xs.filter(isNum).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
  const c1Days = Object.keys(perDay).filter((d) => perDay[d].futOk >= 100);
  const ranked = c1Days.map((d) => ({ d, med: median(perDay[d].rows.map((r) => r.ev.chgPct)) })).sort((a, b) => b.med - a.med);
  const pick = ranked.slice(0, 3).map((x) => x.d).sort();
  const replay = pick.map((d) => {
    const P = perDay[d];
    const top = P.rows.filter((r) => isNum(r.ev.chgPct)).sort((a, b) => b.ev.chgPct - a.ev.chgPct).slice(0, 20);
    return { day: d, medianChg: ranked.find((x) => x.d === d).med, stocks: P.stocks, queueUp: P.queueUp, queueDown: P.queueDown,
      movers: top.map((r) => ({ s: r.s, chg0929: r.ev.chgPct, chgDay: isNum(r.dayChg) ? Math.round(r.dayChg * 100) / 100 : null, open: r.ev.open, low: r.ev.low, ltp: r.ev.ltp,
        R1: r.lv.pivots.R1, R2: r.lv.pivots.R2, rvol: r.ev.rvol, failed: CHECKS.filter((k) => !r.ev.up.checks[k]), tabs: r.ev.up.tabCount, candidate: r.ev.up.candidate,
        a1Gap: r.ev.open > 0 ? Math.round((r.ev.open - r.ev.low) / r.ev.open * 1e4) / 100 : null })) };
  });
  /* A1 tightness: how far is open above the low (UP) / below the high (DOWN) on the stock-days where A2–A7 pass */
  const res = { createdAt: new Date().toISOString(), window: { from: FROM, to: TO, sessions: tradeDays.length }, stocks: syms.length, mirror: { ...mirror, realMismatch: mirror.realMismatch.slice(0, 50), realCount: mirror.realMismatch.length },
    funnel, replay, replayDaysRule: 'C1-testable days (futures cache >= 100 stocks with 09:15/09:20/09:25 bars), top-3 by median 09:29 %chg', c1Days: c1Days.length, elapsedSec: Math.round((Date.now() - t0) / 1000) };
  fs.mkdirSync(OUT, { recursive: true });
  const f = path.join(OUT, 'audit-e14-up.json');
  fs.writeFileSync(f, JSON.stringify(res, null, 1));
  console.log('wrote', f, 'mirror', JSON.stringify({ compared: mirror.compared, mismatches: mirror.mismatches, boundaryOnly: mirror.boundaryOnly, byKey: mirror.boundaryByKey, real: mirror.realMismatch.length }), 'sec', res.elapsedSec);
  console.log('funnel UP', JSON.stringify(funnel.UP)); console.log('funnel DOWN', JSON.stringify(funnel.DOWN)); console.log('replay days', pick.join(', '));
}
if (require.main === module) main();
module.exports = { mirrorBars, mirrorLevels, sideDiff };
