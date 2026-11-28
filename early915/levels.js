'use strict';
/**
 * early915/levels — PRE-MARKET (08:30) inputs for every F&O stock, built from held/Dhan data:
 *   previous session H/L/C → Standard pivots, ATR14, previous-day % change (+ prior-move flag),
 *   20-day RVOL baseline by minute-of-day, earlier 5-min closes for EMA20(5m), F&O ban,
 *   yesterday's 15:30 ATM IV, the expiry to use (≤ 3 trading days → next month) and that
 *   month's futures contract (Dhan security id) from the official scrip master.
 *
 * Writes ONE file: data/early915/levels-<day>.json (atomic). Missing inputs stay null and are
 * listed per stock — a stock with no previous close is kept but can never be a candidate.
 * Dhan calls go through dhan-history (shared paced lane + daily counter); no order, no AI.
 */
const fs = require('fs');
const path = require('path');
const R = require('./rules');

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const minusDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') - n * 86400e3).toISOString().slice(0, 10);

/* FUTSTK rows of the official Dhan scrip master (dhan-contracts.js reads options only). */
let _fut = null;
function futuresMaster(csvFile) {
  const st = fs.statSync(csvFile);
  if (_fut && _fut.file === csvFile && _fut.mtimeMs === st.mtimeMs) return _fut.map;
  const text = fs.readFileSync(csvFile, 'utf8');
  const nl = text.indexOf('\n');
  const head = text.slice(0, nl).replace(/\r$/, '').split(',');
  const col = (n) => { const i = head.indexOf(n); if (i < 0) throw new Error(`scrip master: column ${n} missing`); return i; };
  const X = { ex: col('EXCH_ID'), id: col('SECURITY_ID'), inst: col('INSTRUMENT'), sym: col('UNDERLYING_SYMBOL'), name: col('DISPLAY_NAME'), lot: col('LOT_SIZE'), exp: col('SM_EXPIRY_DATE') };
  const map = new Map();
  for (const line of text.slice(nl + 1).split('\n')) {
    if (!line.includes(',FUTSTK,')) continue;
    const c = line.split(',');
    if (c[X.inst] !== 'FUTSTK' || c[X.ex] !== 'NSE') continue;
    const sym = c[X.sym];
    if (!map.has(sym)) map.set(sym, []);
    map.get(sym).push({ securityId: c[X.id], expiry: (c[X.exp] || '').slice(0, 10), name: c[X.name], lot: Number(c[X.lot]) || null });
  }
  for (const v of map.values()) v.sort((a, b) => (a.expiry < b.expiry ? -1 : 1));
  _fut = { file: csvFile, mtimeMs: st.mtimeMs, map };
  return map;
}

/** The futures contract of the same MONTH as the chosen option expiry (they can differ by a day). */
function futuresFor(list, optExpiry) {
  if (!list || !list.length || !optExpiry) return null;
  return list.find((f) => f.expiry.slice(0, 7) === optExpiry.slice(0, 7)) || null;
}

/**
 * Pure: one stock's levels from already-fetched rows.
 * daily: [{day,high,low,close}] oldest→newest (any days); m1: [{t,o,h,l,c,v}] earlier sessions.
 */
function stockLevels({ symbol, forDay, daily, m1, banned, ivPrev, expiries, futures, isHoliday, expectedPrev = null, bhavPrev = null }) {
  const missing = [];
  const d = (daily || []).filter((x) => x && x.day < forDay && [x.high, x.low, x.close].every(isNum)).sort((a, b) => (a.day < b.day ? -1 : 1));
  /* THE PREVIOUS SESSION MUST BE THE ONE BEFORE forDay. Dhan's daily candle for a session can appear only the
     next morning (measured 2026-11-23 21:xx: newest daily row was 11-20). A stale day is never used for pivots.
     Source order: Dhan daily → NSE bhavcopy (official H/L/C) → 1-min bars (H/L to 15:14, close = 15:14 bar). */
  let prevSource = d.length ? 'dhan-daily' : null;
  if (expectedPrev && (!d.length || d[d.length - 1].day < expectedPrev)) {
    const mins = (m1 || []).filter((b) => b && R.istDay(b.t) === expectedPrev).sort((a, b) => a.t - b.t);
    if (bhavPrev && [bhavPrev.high, bhavPrev.low, bhavPrev.close].every(isNum)) { d.push({ day: expectedPrev, high: bhavPrev.high, low: bhavPrev.low, close: bhavPrev.close }); prevSource = 'nse-bhavcopy'; }
    else if (mins.length >= 300) { d.push({ day: expectedPrev, high: Math.max(...mins.map((b) => b.h)), low: Math.min(...mins.map((b) => b.l)), close: mins[mins.length - 1].c }); prevSource = 'dhan-1m (H/L to 15:14, close = last 1-min bar)'; missing.push('official previous close (1-min estimate used)'); }
    else { d.length = 0; prevSource = null; missing.push(`previous session ${expectedPrev} H/L/C not available yet`); }
  }
  const prev = d[d.length - 1] || null, prev2 = d[d.length - 2] || null;
  if (!prev && !missing.some((m) => m.startsWith('previous session'))) missing.push('previous day H/L/C');
  const piv = prev ? R.pivots(prev.high, prev.low, prev.close) : null;
  const atr14 = R.atr(d.slice(-60), 14);
  if (atr14 === null) missing.push('ATR14 (need 15 daily bars)');
  const prevChgPct = prev && prev2 && prev2.close > 0 ? Math.round(((prev.close - prev2.close) / prev2.close) * 1e4) / 100 : null;
  const priorMove = isNum(prevChgPct) && Math.abs(prevChgPct) >= R.TH.priorMovePct ? (prevChgPct > 0 ? 'UP' : 'DOWN') : null;
  const earlier = (m1 || []).filter((b) => b && isNum(b.t) && R.istDay(b.t) < forDay);
  const rvol = R.rvolBaseline(earlier, forDay);
  if (rvol.days < R.TH.rvolMinDays) missing.push(`RVOL baseline (${rvol.days} of ${R.TH.rvolDays} days)`);
  const prior5mCloses = R.fiveMin(earlier.filter((b) => { const m = R.istMinute(b.t); return m >= R.OPEN_MIN && m < 15 * 60 + 30; })).slice(-100).map((c) => c.c);
  if (prior5mCloses.length < R.TH.emaLen) missing.push('EMA20(5m) seed');
  const ex = R.pickExpiry(expiries, forDay, isHoliday);
  if (!ex.expiry) missing.push(`expiry: ${ex.why}`);
  const fut = futuresFor(futures, ex.expiry);
  if (!fut) missing.push('futures contract for the expiry month');
  if (!isNum(ivPrev)) missing.push('yesterday 15:30 ATM IV');
  return {
    symbol, forDay, prevDay: prev ? prev.day : null, prevSource,
    prevHigh: prev ? prev.high : null, prevLow: prev ? prev.low : null, prevClose: prev ? prev.close : null,
    pivots: piv, atr14, prevChgPct, priorMove, banned: !!banned, ivPrev: isNum(ivPrev) ? ivPrev : null,
    expiry: ex.expiry, expiryRolled: ex.rolled, expiryDaysLeft: ex.daysLeft, expiryNote: ex.why,
    futures: fut, rvol, prior5mCloses, missing,
    /* the last 15 prior sessions {h,l,c} (same corrected previous session) — the One-Side kit's K.atrWilder input */
    daily15: d.slice(-15).map((x) => ({ day: x.day, h: x.high, l: x.low, c: x.close })),
  };
}

/**
 * Build levels for `forDay` (IO). deps: { hist (DhanHistory), universe(), banList(), ivClose(prevDay)→{SYM:iv},
 * isHoliday, scripCsv, log }. Sequential, one stock at a time on the shared paced lane.
 */
async function build(forDay, deps) {
  const t0 = Date.now();
  const syms = [...new Set((await deps.universe()).map((s) => String(s).toUpperCase()))].sort();
  let ban = new Set(), banOk = true;
  try { const b = await deps.banList(); if (b && b.ok === false) throw new Error(b.error || 'ban list not ok'); ban = new Set((Array.isArray(b) ? b : (b && b.symbols) || []).map((s) => String(s).toUpperCase())); }
  catch (e) { banOk = false; deps.log && deps.log(`[early915] ban list unavailable: ${e.message}`); }
  const fut = futuresMaster(deps.scripCsv);
  const expectedPrev = prevTradingDay(forDay, deps.isHoliday || (() => false));
  const bhav = deps.bhavDir ? readBhav(deps.bhavDir, expectedPrev) : null;
  const rows = {}, errors = {};
  let calls = 0, prevDayGuess = null;
  for (const sym of syms) {
    try {
      const daily = (await deps.hist.daily(sym, { from: minusDays(forDay, 120), to: minusDays(forDay, 1) })) || [];
      calls++;
      const prevDay = daily.length ? daily[daily.length - 1].day : null;
      if (prevDay && (!prevDayGuess || prevDay > prevDayGuess)) prevDayGuess = prevDay;
      /* 20 sessions ≈ 30 calendar days. dhan-history cuts a range into 5-day windows (≈ 7 calls), so the
         1-min history is CACHED per stock (data/early915/m1/<SYM>.json) and only the days after the newest
         cached one are fetched: the first build costs ≈ 7 calls a stock, every later one ≈ 1. */
      const from = minusDays(forDay, 32), to = minusDays(forDay, 1);
      const c = readM1(deps.cacheDir, sym);
      const lastCached = c.length ? R.istDay(c[c.length - 1].t) : null;
      const fetchFrom = lastCached && lastCached >= from ? minusDays(lastCached, -1) : from;
      let fresh = [];
      if (fetchFrom <= to) {
        const raw = (await deps.hist.intraday(sym, { interval: '1', from: fetchFrom, to })) || [];
        calls += Math.ceil((Date.parse(to) - Date.parse(fetchFrom)) / (5 * 86400e3)) + 1;
        fresh = raw.map((b) => ({ t: b.ts, o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume }));
      }
      const seen = new Set();
      const m1 = [...c, ...fresh].filter((b) => R.istDay(b.t) >= from && !seen.has(b.t) && seen.add(b.t)).sort((a, b) => a.t - b.t);
      writeM1(deps.cacheDir, sym, m1);
      const ivMap = deps.ivClose(expectedPrev) || {};
      const exps = deps.expiries ? deps.expiries(sym) : nseExpiries(sym);
      rows[sym] = stockLevels({ symbol: sym, forDay, daily, m1, banned: ban.has(sym), ivPrev: ivMap[sym], expiries: exps, futures: fut.get(sym), isHoliday: deps.isHoliday, expectedPrev, bhavPrev: bhav ? bhav[sym] : null });
    } catch (e) { errors[sym] = String(e.message || e).slice(0, 200); }
  }
  return {
    v: 2, kind: 'early915-levels', forDay, prevDay: expectedPrev, newestDhanDaily: prevDayGuess, bhavcopy: bhav ? Object.keys(bhav).length : 0, builtAt: new Date().toISOString(), ms: Date.now() - t0,
    universe: syms.length, built: Object.keys(rows).length, failed: Object.keys(errors).length, errors,
    banListOk: banOk, banned: [...ban].filter((s) => syms.includes(s)).sort(), approxDhanCalls: calls, rows,
  };
}

/* the trading session before `day` (weekends + NSE holidays skipped) */
function prevTradingDay(day, isHoliday) {
  let t = Date.parse(day + 'T00:00:00Z');
  for (let i = 0; i < 12; i++) { t -= 86400e3; const d = new Date(t), iso = d.toISOString().slice(0, 10); if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !isHoliday(iso)) return iso; }
  return null;
}
/* NSE public CM bhavcopy as stored by bt-bhav-equity.js (bt-data/bhav-equity/eq-YYYYMMDD.csv.gz) → { SYM: {high,low,close} } */
function readBhav(dir, day) {
  if (!day) return null;
  const f = path.join(dir, `eq-${day.replace(/-/g, '')}.csv.gz`);
  if (!fs.existsSync(f)) return null;
  const lines = require('zlib').gunzipSync(fs.readFileSync(f)).toString('utf8').split(/\r?\n/);
  const h = lines[0].trim().split(','), ix = (n) => h.indexOf(n);
  const [iD, iS, iH, iL, iC] = ['date', 'sym', 'high', 'low', 'close'].map(ix);
  if ([iD, iS, iH, iL, iC].some((i) => i < 0)) return null;
  const out = {};
  for (const ln of lines.slice(1)) { const c = ln.trim().split(','); if (c[iD] === day) out[c[iS]] = { high: Number(c[iH]), low: Number(c[iL]), close: Number(c[iC]) }; }
  return Object.keys(out).length ? out : null;
}
/* option expiries of the NSE contracts only (the master also lists BSE stock options with other dates) */
function nseExpiries(sym) {
  try { return [...new Set(require('../dhan-contracts').contracts(sym).filter((r) => r.exchange === 'NSE').map((r) => r.expiry))].sort(); }
  catch (_) { return []; }
}

/* per-stock 1-min cache; a cache that cannot be read is treated as empty (refetched), never as "no bars" */
function readM1(cacheDir, sym) {
  if (!cacheDir) return [];
  try { const j = require('../safe-write').readJsonSync(path.join(cacheDir, `${sym}.json`), { fallback: null }); return j && Array.isArray(j.bars) ? j.bars.filter((b) => b && isNum(b.t)) : []; }
  catch (_) { return []; }
}
function writeM1(cacheDir, sym, bars) {
  if (!cacheDir) return;
  fs.mkdirSync(cacheDir, { recursive: true });
  require('../safe-write').writeJsonSync(path.join(cacheDir, `${sym}.json`), { v: 1, symbol: sym, savedAt: new Date().toISOString(), bars });
}

function file(dir, day) { return path.join(dir, `levels-${day}.json`); }
function save(dir, doc) { fs.mkdirSync(dir, { recursive: true }); require('../safe-write').writeJsonSync(file(dir, doc.forDay), doc); }
function load(dir, day) { try { return require('../safe-write').readJsonSync(file(dir, day), { fallback: null }); } catch (_) { return null; } }

module.exports = { futuresMaster, futuresFor, stockLevels, build, save, load, file, prevTradingDay, readBhav, nseExpiries };
