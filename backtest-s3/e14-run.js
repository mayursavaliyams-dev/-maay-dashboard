#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e14-run.js — E14 EARLY 9:15 backtest, frozen in backtest-s3/STRATEGY-S3-E14.md. Offline: reads data-s3/e14
 * (fetched by e14-fetch.js) + bt-data/bhav-equity + data-s3/lake/raw/ban. 0 Dhan calls. Rules are IMPORTED read-only from
 * early915/ and oneside/ — never copied. No look-ahead: a day's levels use only earlier sessions; the decision uses only the
 * 09:15–09:29 bars; entry is the 09:31 bar open.
 *   node backtest-s3/e14-run.js [--from 2026-05-25] [--to 2026-11-23] [--runs 1000] [--max-days N] [--no-t7] [--out reports/s3]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const R = require('../early915/rules');
const L = require('../early915/levels');
const { Early915 } = require('../early915/engine');

const ROOT = path.join(__dirname, '..');
const E14 = path.resolve(ROOT, (process.argv.includes('--data') ? process.argv[process.argv.indexOf('--data') + 1] : 'data-s3/e14'));
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const FROM = opt('--from', '2026-05-25'), TO = opt('--to', '2026-11-23'), RUNS = Number(opt('--runs', 1000));
const VARIANT = opt('--variant', null);   // E15: V1|V2|V3 (default off = E14 unchanged)
const MAX_DAYS = Number(opt('--max-days', 0)), SKIP_T7 = args.includes('--no-t7'), OUT = path.resolve(ROOT, opt('--out', 'reports/s3'));
const MIN = 60e3, IST = 330 * MIN;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/* ---------- frozen constants (STRATEGY-S3-E14.md) ---------- */
const FROZEN = Object.freeze({ stopAtr: 0.5, costPct: 0.06, entryMin: 9 * 60 + 31, exitMin: 15 * 60 + 15, seed: 1409, gapDropPct: 20,
  opt: { delta: 0.5, premiumPct: 2.25, thetaPctPerDay: 4, costPct: 1 }, gate: { pf: 1.3, n: 100, monthsPos: 0.7, nJudge: 30 } });

/* ---------- loading ---------- */
function readGz(f) { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')); } catch (_) { return null; } }
function loadM1() {
  const out = {}, dir = path.join(E14, 'm1'); let files = 0;
  for (const sym of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const seen = new Map();
    for (const f of fs.readdirSync(path.join(dir, sym)).filter((x) => x.endsWith('.json.gz'))) {
      const j = readGz(path.join(dir, sym, f)); if (!j || !j.bars) continue; files++;
      for (let i = 0; i < j.t.length; i++) { const t = j.t[i] * 1000; if (!seen.has(t)) seen.set(t, { t, o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: j.v[i] }); }
    }
    out[sym] = [...seen.values()].filter((b) => [b.o, b.h, b.l, b.c].every(isNum)).sort((a, b) => a.t - b.t);
  }
  return { bars: out, files };
}
function loadFut5() {
  const out = {}, dir = path.join(E14, 'fut5'); let files = 0;
  for (const sym of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    for (const f of fs.readdirSync(path.join(dir, sym)).filter((x) => x.endsWith('.json.gz'))) {
      const j = readGz(path.join(dir, sym, f)); if (!j || !j.bars) continue; files++;
      const month = f.slice(0, 7);
      const m = ((out[sym] = out[sym] || {})[month] = out[sym][month] || new Map());
      for (let i = 0; i < j.t.length; i++) if (isNum(j.oi[i])) m.set(j.t[i] * 1000, { t: j.t[i] * 1000, c: j.c[i], oi: j.oi[i] });
    }
  }
  return { fut: out, files };
}
const dayOf = (t) => R.istDay(t);
function banFor(day) {   // data-s3/lake/raw/ban/2026/fo_secban_DDMMYYYY.csv; missing file = UNKNOWN (null)
  const [y, m, d] = day.split('-');
  const f = path.join(ROOT, 'data-s3', 'lake', 'raw', 'ban', y, `fo_secban_${d}${m}${y}.csv`);
  if (!fs.existsSync(f)) return null;
  return new Set(fs.readFileSync(f, 'utf8').split(/\r?\n/).slice(1).map((l) => (l.split(',')[1] || '').trim().toUpperCase()).filter(Boolean));
}

/* ---------- calendar helpers (from the data itself) ---------- */
function lastTuesday(y, m) { const d = new Date(Date.UTC(y, m + 1, 0)); while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); }

/* ---------- trade simulation (frozen §4) ---------- */
function simTrade(bars, side, entryT, atr, exitT) {
  const i0 = bars.findIndex((b) => b.t === entryT);
  if (i0 < 0 || !isNum(atr) || !(atr > 0)) return null;
  const entry = bars[i0].o, dist = FROZEN.stopAtr * atr, up = side === 'UP', stop = up ? entry - dist : entry + dist;
  let exit = null, how = 'TIME', exitAt = null;
  for (let j = i0; j < bars.length; j++) {
    const b = bars[j];
    if (b.t >= exitT) { exit = b.o; exitAt = b.t; break; }
    if (up ? b.l <= stop : b.h >= stop) { exit = up ? Math.min(stop, b.o) : Math.max(stop, b.o); how = 'STOP'; exitAt = b.t; break; }
  }
  if (exit === null) { const b = bars[bars.length - 1]; if (b.t < entryT + 30 * MIN) return null; exit = b.c; how = 'LASTBAR'; exitAt = b.t; }
  const gross = (up ? 1 : -1) * (exit - entry) / entry * 100, net = gross - FROZEN.costPct, riskPct = dist / entry * 100;
  const holdMin = Math.max(1, (exitAt - entryT) / MIN), o = FROZEN.opt;
  const optPct = (o.delta * gross / o.premiumPct - o.thetaPctPerDay / 100 * holdMin / 375 - o.costPct / 100) * 100;
  return { side, entry, exit, how, gross, net, R: net / riskPct, optPct, holdMin };
}

/* ---------- statistics ---------- */
function pf(xs) { let w = 0, l = 0; for (const x of xs) { if (x > 0) w += x; else l -= x; } return l > 0 ? w / l : (w > 0 ? Infinity : null); }
function stats(trades) {
  const n = trades.length; if (!n) return { n: 0, win: null, pf: null, avgR: null, avgNet: null, months: {}, monthsPos: null, optAvg: null, optPf: null };
  const net = trades.map((t) => t.net), months = {};
  for (const t of trades) months[t.day.slice(0, 7)] = (months[t.day.slice(0, 7)] || 0) + t.net;
  const ms = Object.values(months);
  return { n, win: net.filter((x) => x > 0).length / n * 100, pf: pf(net), avgR: trades.reduce((s, t) => s + t.R, 0) / n, avgNet: net.reduce((s, x) => s + x, 0) / n,
    months, monthsPos: ms.length ? ms.filter((x) => x > 0).length / ms.length : null, optAvg: trades.reduce((s, t) => s + t.optPct, 0) / n, optPf: pf(trades.map((t) => t.optPct)) };
}
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function pctile(xs, p) { const s = xs.filter((x) => x !== null).sort((a, b) => a - b); if (!s.length) return null; return s[Math.min(s.length - 1, Math.floor(p * s.length))]; }

/* ---------- arm selection on engine states (frozen §5) ---------- */
function candSide(ev, drop) {   // 'A5' | 'A7' | null — recompute candidacy without one A check, tabs unchanged
  const cand = (s) => s && Object.entries(s.checks).every(([k, v]) => k === drop || v) && s.tabCount >= R.TH.tabsNeeded;
  if (cand(ev.up)) return ev.up; if (cand(ev.down)) return ev.down; return null;
}
function selectArm(states, drop) {
  const c = [];
  for (const st of states) {
    if (st.excluded || !st.ev || !st.ev.up) continue;
    const side = drop ? candSide(st.ev, drop) : (st.side && st.side.candidate ? st.side : null);
    if (side) c.push({ st, side });
  }
  c.sort((a, b) => (b.side.tabCount - a.side.tabCount) || ((b.st.ev.rvol || 0) - (a.st.ev.rvol || 0)) || (a.st.symbol < b.st.symbol ? -1 : 1));
  return c.slice(0, R.TH.maxConfirm);
}

/* ---------- main ---------- */
function main() {
  const t0 = Date.now();
  const { bars: m1, files: m1Files } = loadM1(), { fut, files: futFiles } = loadFut5();
  const syms = Object.keys(m1).sort();
  if (!syms.length) { console.log('no data-s3/e14/m1 files — run e14-fetch.js m1 first'); process.exitCode = 2; return; }
  /* per stock, per day */
  const byDay = {}; const dayCount = {};
  for (const s of syms) {
    const d = (byDay[s] = {});
    for (const b of m1[s]) { const k = dayOf(b.t); (d[k] = d[k] || []).push(b); }
    for (const k of Object.keys(d)) { dayCount[k] = (dayCount[k] || 0) + (d[k].length >= 300 ? 1 : 0); }
  }
  const sessions = Object.keys(dayCount).filter((d) => dayCount[d] >= 100).sort();   // regular sessions = >= 100 stocks with >= 300 bars
  const sessSet = new Set(sessions);
  const isHoliday = (iso) => !sessSet.has(iso) && iso <= sessions[sessions.length - 1] && iso >= sessions[0];
  const monthlyExpiry = (y, mo) => { let e = lastTuesday(y, mo); while (isHoliday(e) || new Date(e + 'T00:00:00Z').getUTCDay() % 6 === 0) e = new Date(Date.parse(e + 'T00:00:00Z') - 86400e3).toISOString().slice(0, 10); return e; };
  const expiries = []; for (let y = 2026, m = 3; expiries.length < 18; m++) { if (m > 11) { m = 0; y++; } expiries.push(monthlyExpiry(y, m)); }
  const tradeDays = sessions.filter((d) => d >= FROM && d <= TO).slice(0, MAX_DAYS || 9999);
  /* daily H/L/C: NSE bhavcopy (official), else the 1-min session (levels.js fallback order) */
  const bhavCache = new Map(); const bhav = (d) => { if (!bhavCache.has(d)) bhavCache.set(d, L.readBhav(path.join(ROOT, 'bt-data', 'bhav-equity'), d)); return bhavCache.get(d); };
  const dailyOf = (s, upto) => {
    const rows = [];
    for (const d of sessions.filter((x) => x < upto).slice(-90)) {
      const bh = bhav(d), r = bh && bh[s];
      if (r && [r.high, r.low, r.close].every(isNum)) rows.push({ day: d, high: r.high, low: r.low, close: r.close, src: 'bhav' });
      else { const bs = byDay[s][d]; if (bs && bs.length >= 300) rows.push({ day: d, high: Math.max(...bs.map((b) => b.h)), low: Math.min(...bs.map((b) => b.l)), close: bs[bs.length - 1].c, src: '1m' }); }
    }
    return rows;
  };
  const skipped = { noBars0915: 0, gapOver20: 0, noLevels: 0, noEntryBar: 0, banUnknownDays: 0, banned: 0, c1Untestable: 0, c1Testable: 0 };
  const arms = { T1: [], T4: [], T5: [], T6: [], T7: [] }, poolByDay = {}, c1Days = new Set(), perDay = {};
  const C2 = { pass: true, untested: true, why: null };
  let T7ctx = null; if (!SKIP_T7) { T7ctx = { SC: require('../oneside/scanner') }; }
  const sessIdx = new Map(sessions.map((d, i) => [d, i]));
  for (const day of tradeDays) {
    const ban = banFor(day); if (!ban) skipped.banUnknownDays++;
    const prior = sessions.filter((d) => d < day).slice(-21);
    const exps = expiries;
    const levels = {}, todayBars = {}, states = new Map();
    const eng = new Early915({ day, levels });
    for (const s of syms) {
      const bs = byDay[s][day]; if (!bs || !bs.length || R.istMinute(bs[0].t) !== R.OPEN_MIN) { skipped.noBars0915++; continue; }
      const earlier = []; for (const d of prior) if (byDay[s][d]) for (const b of byDay[s][d]) earlier.push(b);
      const daily = dailyOf(s, day);
      const lv = L.stockLevels({ symbol: s, forDay: day, daily, m1: earlier, banned: !!(ban && ban.has(s)), ivPrev: null, expiries: exps, futures: [{ expiry: exps[0], securityId: 'x', name: s + ' FUT' }], isHoliday });
      if (!lv.prevClose || !lv.pivots) { skipped.noLevels++; continue; }
      if (Math.abs(bs[0].o / lv.prevClose - 1) * 100 > FROZEN.gapDropPct) { skipped.gapOver20++; continue; }
      if (lv.banned) skipped.banned++;
      levels[s] = lv; todayBars[s] = bs;
      eng.levels = levels; eng.onBars(s, bs);
    }
    const sts = [...eng.state.values()];
    const entryT = R.istMs(day, FROZEN.entryMin), exitT = R.istMs(day, FROZEN.exitMin);
    /* random-control pool of the day: every stock with levels + atr + an entry bar */
    poolByDay[day] = [];
    for (const s of Object.keys(levels)) {
      const a = levels[s].atr14; if (!isNum(a)) continue;
      const up = simTrade(todayBars[s], 'UP', entryT, a, exitT), dn = simTrade(todayBars[s], 'DOWN', entryT, a, exitT);
      if (up && dn) poolByDay[day].push({ s, UP: { ...up, day, s }, DOWN: { ...dn, day, s } });
    }
    /* expiry-week flag: the picked monthly expiry is within 5 sessions (day..expiry inclusive count <= 5) */
    const ex = expiries.find((e) => e >= day); const left = ex ? R.tradingDaysLeft(day, ex, isHoliday) : null;
    const expWeek = left !== null && left <= 4;
    perDay[day] = { expWeek };
    const c1Of = (s, dir) => {
      const mo = R.pickExpiry(exps, day, isHoliday); const month = mo.expiry ? mo.expiry.slice(0, 7) : null;
      const fm = fut[s] && month ? fut[s][month] : null; if (!fm) return null;
      const slots = [0, 5, 10].map((k) => R.istMs(day, R.OPEN_MIN + k)); const bars5 = slots.map((t) => fm.get(t)).filter(Boolean);
      if (bars5.length < 3) return null; return R.futuresCheck(bars5, dir);
    };
    const record = (arm, sel, wantC1, wantC3 = true) => {
      for (const { st, side } of sel) {
        const lv = levels[st.symbol], dir = side.side;
        let c1 = null;
        if (wantC1) { c1 = c1Of(st.symbol, dir); if (!c1) { skipped.c1Untestable++; continue; } skipped.c1Testable++; c1Days.add(day); if (!c1.pass) continue; }
        const gapPct = ((st.ev.open - lv.prevClose) / lv.prevClose) * 100;
        const c3 = R.riskCheck({ gapPct, ivNow: null, ivPrev: null, priorMove: lv.priorMove, dir, banned: lv.banned });
        if (wantC3 && !c3.pass) continue;
        const tr = simTrade(todayBars[st.symbol], dir, entryT, lv.atr14, exitT);
        if (!tr) { skipped.noEntryBar++; continue; }
        arms[arm].push({ ...tr, day, s: st.symbol, expWeek, rvol: st.ev.rvol });
      }
    };
    if (VARIANT) { const { selectVariant } = require('./e15-variant'); const sv = selectVariant(sts, levels, VARIANT); record('T1', sv, true); record('T6', sv, false); }   // E15: T1 = with C1, T6 = C1 dropped
    else { record('T1', selectArm(sts, null), true); record('T4', selectArm(sts, 'A5'), true); record('T5', selectArm(sts, 'A7'), true); record('T6', selectArm(sts, null), false); }
    /* T7 ONE-SIDE 09:30–10:00 via the live scanner path */
    if (T7ctx) {
      const SC = T7ctx.SC, ctxBy = {}, bars = {};
      for (const s of Object.keys(levels)) {
        const ps = prior.slice(-20).map((d) => byDay[s][d]).filter((b) => b && b.length >= 300);
        ctxBy[s] = SC.buildCtx({ priorSessions: ps, daily15: levels[s].daily15 || null, sector: null });
        bars[s] = todayBars[s].filter((b) => R.istMinute(b.t) <= 9 * 60 + 59);
      }
      const rep = SC.replayDay(day, ctxBy, bars), first = new Map();
      for (const e of rep.events) if (e.lane === 'ONE-SIDE' && !first.has(e.symbol)) first.set(e.symbol, e);
      for (const [s, e] of first) {
        const dir = e.dir > 0 ? 'UP' : 'DOWN', tr = simTrade(todayBars[s], dir, e.closeT, levels[s].atr14, exitT);
        if (!tr) { skipped.noEntryBar++; continue; }
        arms.T7.push({ ...tr, day, s, expWeek, at: R.hhmm(R.istMinute(e.closeT)) });
      }
    }
    if (tradeDays.indexOf(day) % 10 === 0) console.log(`  ${day}: levels ${Object.keys(levels).length} T1 ${arms.T1.length} T6 ${arms.T6.length} T7 ${arms.T7.length} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  }
  /* ---------- results ---------- */
  const res = { T1: arms.T1, T2: arms.T1.filter((t) => t.side === 'UP'), T3: arms.T1.filter((t) => t.side === 'DOWN'), T4: arms.T4, T5: arms.T5, T6: arms.T6, T7: arms.T7 };
  const rng = mulberry32(FROZEN.seed);
  const randomFor = (trades) => {
    const cnt = {}; for (const t of trades) cnt[t.day] = (cnt[t.day] || 0) + 1;
    const days = Object.keys(cnt).filter((d) => poolByDay[d] && poolByDay[d].length >= cnt[d]);
    const pfs = [], means = [];
    if (!days.length) return { runs: 0, p95Pf: null, p50Pf: null, p95Mean: null };
    for (let r = 0; r < RUNS; r++) {
      const picked = [];
      for (const d of days) { const pool = poolByDay[d], k = cnt[d], used = new Set(); while (used.size < k) used.add(Math.floor(rng() * pool.length)); for (const i of used) picked.push(pool[i][rng() < 0.5 ? 'UP' : 'DOWN']); }
      const net = picked.map((p) => p.net); pfs.push(pf(net)); means.push(net.reduce((s, x) => s + x, 0) / net.length);
    }
    return { runs: RUNS, daysUsed: days.length, p95Pf: pctile(pfs, 0.95), p50Pf: pctile(pfs, 0.5), p95Mean: pctile(means, 0.95), meanOfMeans: means.reduce((s, x) => s + x, 0) / means.length };
  };
  const out = { study: 'E14 EARLY 9:15', frozen: 'backtest-s3/STRATEGY-S3-E14.md', createdAt: new Date().toISOString(), FROZEN, window: { from: tradeDays[0], to: tradeDays[tradeDays.length - 1], sessions: tradeDays.length },
    data: { m1Files, futFiles, stocksWithM1: syms.length, c1TestableDays: c1Days.size, c1Span: c1Days.size ? [[...c1Days].sort()[0], [...c1Days].sort().slice(-1)[0]] : null }, skipped, arms: {} };
  for (const [k, trades] of Object.entries(res)) {
    const st = stats(trades), rnd = randomFor(k === 'T2' || k === 'T3' ? trades : trades);
    const g = FROZEN.gate, beats = rnd.p95Pf !== null && st.pf !== null && st.pf > rnd.p95Pf;
    const verdict = st.n < g.nJudge ? '—' : (st.pf !== null && st.pf >= g.pf && st.n >= g.n && beats && st.monthsPos !== null && st.monthsPos >= g.monthsPos) ? 'PROMISING' : 'NO EDGE';
    const split = (f) => stats(trades.filter(f));
    out.arms[k] = { ...st, random: rnd, beatsRandom: beats, verdict, gateFails: [st.n < g.n && 'n<100', !(st.pf >= g.pf) && 'PF<1.3', !beats && 'not>random p95', !(st.monthsPos >= g.monthsPos) && 'months<70%'].filter(Boolean),
      up: split((t) => t.side === 'UP'), down: split((t) => t.side === 'DOWN'), expWeek: split((t) => t.expWeek), normal: split((t) => !t.expWeek) };
  }
  out.t7vsT1 = { t1StockDays: new Set(arms.T1.map((t) => t.day + t.s)).size, t7StockDays: new Set(arms.T7.map((t) => t.day + t.s)).size,
    overlap: arms.T7.filter((t) => arms.T1.some((x) => x.day === t.day && x.s === t.s)).length };
  fs.mkdirSync(OUT, { recursive: true });
  const stamp = new Date(Date.now() + IST).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(OUT, `e14-early915-${VARIANT ? "E15-" + VARIANT + "-" + FROM + "_" + TO + "-" : ""}${stamp}.json`), JSON.stringify({ ...out, tradesSample: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, v.slice(0, 3)])) }, null, 1));
  fs.writeFileSync(path.join(OUT, `e14-trades-${VARIANT ? "E15-" + VARIANT + "-" + FROM + "_" + TO + "-" : ""}${stamp}.json`), JSON.stringify(res));
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)}s -> ${OUT}`);
  console.log(JSON.stringify(Object.fromEntries(Object.entries(out.arms).map(([k, a]) => [k, { n: a.n, pf: a.pf && +a.pf.toFixed(3), win: a.win && +a.win.toFixed(1), verdict: a.verdict }]))));
  return out;
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { simTrade, stats, pf, selectArm, candSide, FROZEN, mulberry32 };
