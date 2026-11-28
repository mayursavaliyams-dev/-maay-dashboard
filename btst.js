'use strict';
/**
 * btst — "buy today, sell tomorrow" scanner over the 2940 stock-option contracts (and their 210 stocks).
 *
 * Owner, 2026-09-30: "amare buy today sale tomorrow em levanu hoy … big movement capture thay",
 * "5 paisa ni andar scanner bani shake?", "2940 strike price banavani che".
 *
 * WHAT: from 14:30 every minute (preview) and at 15:05 (the pick), every contract of
 * config/ema-cross-watchlist.json is checked against the 7 BTST rules of the owner's PDF (p.4):
 *   1 range   stock closes near the day's high (CE: top 20% of the range) / low (PE: bottom 20%)
 *   2 vwap    stock above its VWAP (CE) / below (PE), and the contract's premium above ITS VWAP
 *   3 volume  contract day volume ≥ 1.5 × its average day volume of the past sessions on disk
 *   4 oi      long build-up in the contract: premium up AND open interest up
 *   5 market  breadth of the 210 stocks: ≥ 60% up (CE) / ≤ 40% up (PE)
 *   6 ban     the stock is not in NSE's F&O ban list
 *   7 event   no scheduled event before the next session (config/btst-events.json) leans AGAINST
 *             the side. (Until 05-10-2026 the rule needed an event to exist, so on a normal night
 *             every contract was WAIT — 01-10: 25 of 26. Fixed on the owner's "START".)
 * Each rule is true / false / null (data missing). Only 7 × true gives CALL (CE) or PUT (PE);
 * anything less is WAIT. A missing number is null ("—"), never 0 and never a guess.
 *
 * MEASURED FILTERS (owner's "START", 05-10-2026 — from the BTST deep research on 554 days of NSE
 * bhavcopy, buy at the close, sell at the next open, STT 0.15% and fees included):
 *   dte     ≥ 5 trading sessions to expiry (the last 4 sessions: 15–32% of trades lost 30%+ at the open)
 *   strike  ATM to 3% OTM (3%+ ITM and 6%+ OTM lost the edge)
 *   trades  ≥ 1,000 trades in the contract that day (4/4 rules: +2.86% after costs; with 1,000+
 *           trades +3.39%). The live feeds carry no trade count, so this one is shown when known
 *           and never blocks a pick on its own.
 *   exit    SELL AT THE NEXT SESSION'S OPEN — measured +3.1% at the open, +1.9% held to the close,
 *           a +20% target −1.9%.
 * A contract outside dte / strike stays WAIT even at 7/7 (the reason is shown).
 *
 * DATA: the contracts, candles, prices and past sessions are ema-cross's (EX) — nothing is read
 * twice. VWAP and OI come from the live feeds (Dhan first, then Upstox; both carry the exchange's
 * average traded price = VWAP). OI change is against the previous session's 15:25 snapshot kept on
 * disk (data/btst/oi-<day>.json); without one, against today's first snapshot (said so).
 *
 * OUTCOME: the 15:05 picks are saved (data/btst/picks-<day>.json); the next session at 09:20 and
 * 09:45 the same contracts' prices are added — the gap each pick actually gave.
 *
 * Alert only: no order code, ever.
 */
const fs = require('fs');
const path = require('path');

const IST = 5.5 * 3600e3;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const pos = (v) => (isNum(Number(v)) && Number(v) > 0 ? Number(v) : null);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const pct = (a, b) => (isNum(a) && isNum(b) && b > 0 ? ((a - b) / b) * 100 : null);

const DEFAULTS = { oiInScore: false, previewFrom: '14:30', pickAt: '15:05', snapAt: '15:25', rangeTop: 0.8, rangeBottom: 0.2, volX: 1.5,
                   breadthUp: 0.6, breadthDown: 0.4, minPremium: 1, minPastDays: 2, outcomeAt: ['09:20', '09:45'], keepTop: 60,
                   minDte: 5, otmMin: 0, otmMax: 3, minTrades: 1000 };
const SELL_AT = 'Sell at the next session\'s open (09:15–09:20) — measured best; do not hold for a target.';
const hm = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
const RULES = ['range', 'vwap', 'volume', 'oi', 'market', 'ban', 'event'];

/* named catch (perf-budget: no silent catch) - warn ONCE per site, then only count, so a dead feed never floods the log */
const _caught = Object.create(null);
function noteCatch(where, e) { const n = (_caught[where] = (_caught[where] || 0) + 1); if (n === 1) console.warn('[btst] ' + where + ': ' + (e && e.message)); }
function readJson(f, dflt) { try { return require('./safe-write').readJsonSync(f); } catch (_) { return dflt; } }
function writeJson(f, v) {
  try { require('./safe-write').writeJsonSync(f, v); } catch (e) { noteCatch('write-json', e); }   // atomic + mkdir (perf-budget writes)
}

/** the rule set for one contract; pure, so the tests can pin every case */
function judge(x, C = DEFAULTS) {
  const bull = x.type === 'CE';
  const k = {};
  k.range = isNum(x.stockRangePos) ? (bull ? x.stockRangePos >= C.rangeTop : x.stockRangePos <= C.rangeBottom) : null;
  k.vwap = isNum(x.stockLtp) && isNum(x.stockVwap) && isNum(x.ltp) && isNum(x.vwap)
    ? (bull ? x.stockLtp > x.stockVwap : x.stockLtp < x.stockVwap) && x.ltp > x.vwap : null;
  k.volume = isNum(x.volRatio) ? x.volRatio >= C.volX : null;
  k.oi = isNum(x.chgPct) && isNum(x.oiChgPct) ? x.chgPct > 0 && x.oiChgPct > 0 : null;
  k.market = isNum(x.breadth) ? (bull ? x.breadth >= C.breadthUp : x.breadth <= C.breadthDown) : null;
  k.ban = typeof x.banned === 'boolean' ? !x.banned : null;
  /* no event tonight = nothing against the trade = pass; an event passes unless its lean is against the side */
  k.event = x.event ? (x.event.lean ? x.event.lean === (bull ? '+' : '-') || x.event.lean === '±' : true) : true;
  const passes = RULES.filter((r) => k[r] === true).length;
  const unknown = RULES.filter((r) => k[r] === null).length;
  const score = Math.max(1, Math.min(10, Math.round((passes / RULES.length) * 10)));
  const dir = passes >= 5 ? (bull ? '+' : '−') : '±';
  /* the measured filters: unknown dte / strike distance → not fit (never a guess) */
  const fit = {
    dte: isNum(x.daysToExpiry) ? x.daysToExpiry >= C.minDte : null,
    strike: isNum(x.otmPct) ? x.otmPct >= C.otmMin && x.otmPct <= C.otmMax : null,
    trades: isNum(x.trades) ? x.trades >= C.minTrades : null,
  };
  const why = [];
  if (fit.dte !== true) why.push(fit.dte === null ? 'days to expiry not known' : `only ${x.daysToExpiry} session(s) to expiry (need ${C.minDte}+)`);
  if (fit.strike !== true) why.push(fit.strike === null ? 'strike distance not known' : `strike ${x.otmPct > 0 ? r2(x.otmPct) + '% OTM' : r2(-x.otmPct) + '% ITM'} (need ATM to ${C.otmMax}% OTM)`);
  if (fit.trades === false) why.push(`only ${x.trades} trades (measured edge is best at ${C.minTrades}+) — shown, not blocking`);
  const fits = fit.dte === true && fit.strike === true;
  const side = passes === RULES.length && fits ? (bull ? 'CALL' : 'PUT') : 'WAIT';
  return { checks: k, passes, unknown, score, dir, side, fit, fitWhy: why.join(' · ') || null };
}

/* ── OI AROUND THE CONTRACT (owner, 03-10-2026: "oi per thi btst") ─────────────────────────────────
   The 7 rules stay exactly as they are (CALL / PUT only at 7 of 7). Two more OI readings only move the
   1–10 score, by at most ±2, and every row says why:
     PCR of the stock   PUT OI ÷ CALL OI over its 14 contracts, now against the same reference as rule 4
                        (previous session 15:25, else today's first snapshot). PUT OI growing faster
                        (PCR up ≥ 0.05) = writers support the stock → +1 for a CE, −1 for a PE.
     F&O OI build-up    NSE's OI of the stock (all its futures + options, against the previous day),
                        with the stock's move today: price ↑ OI ↑ LONG BUILD-UP → +1 CE / −1 PE;
                        price ↓ OI ↑ SHORT BUILD-UP → −1 CE / +1 PE. An OI change under 1% counts as none.
   A rule of thumb, not a backtest: the 09:20 / 09:45 outcome of each pick is kept so it can be measured. */
const OI_PCR_STEP = 0.05, OI_FUT_MIN = 1;
function futBuild(stockChg, oiChgPct) {
  if (!isNum(stockChg) || !isNum(oiChgPct) || Math.abs(oiChgPct) < OI_FUT_MIN || stockChg === 0) return null;
  return stockChg > 0 ? (oiChgPct > 0 ? 'LONG BUILD-UP' : 'SHORT COVERING') : (oiChgPct > 0 ? 'SHORT BUILD-UP' : 'LONG UNWINDING');
}
function oiPlus(type, pcrChg, build) {
  const bull = type === 'CE'; let plus = 0; const why = [];
  if (isNum(pcrChg) && Math.abs(pcrChg) >= OI_PCR_STEP) { const up = pcrChg > 0; plus += up === bull ? 1 : -1; why.push(`PCR ${up ? '+' : ''}${r2(pcrChg)} ${up === bull ? '+1' : '−1'}`); }
  if (build === 'LONG BUILD-UP') { plus += bull ? 1 : -1; why.push(`long build-up ${bull ? '+1' : '−1'}`); }
  else if (build === 'SHORT BUILD-UP') { plus += bull ? -1 : 1; why.push(`short build-up ${bull ? '−1' : '+1'}`); }
  return { plus, why: why.join(' · ') || null };
}

/** next trading day after `day` (weekends + the holiday list) */
function nextSession(day, holidays) {
  let d = new Date(day + 'T00:00:00Z');
  for (let i = 0; i < 10; i++) {
    d = new Date(d.getTime() + 86400e3); const s = d.toISOString().slice(0, 10), w = d.getUTCDay();
    if (w !== 0 && w !== 6 && !(holidays || []).includes(s)) return s;
  }
  return null;
}
function tradingDaysLeft(day, expiry, holidays) {
  if (!expiry || expiry < day) return null;
  let n = 0, d = day;
  while (d < expiry) { d = nextSession(d, holidays); if (!d) break; n++; }
  return n;
}

module.exports = function mountBtst(app, deps) {
  const EX = deps.EX;
  const dir = deps.dir;
  const isLoopback = deps.isLoopback || (() => false);
  const notify = deps.notify || null;
  const banList = deps.banList || null;
  /* NSE's OI of every F&O stock (live-analysis-oi-spurts-underlyings, cached 3 min by nse-sources) */
  const futOi = deps.futOi || (async () => { try { return await require('./nse-sources').oiUnderlyings(); } catch (e) { return { ok: false, error: e.message, map: new Map() }; } });
  const now = deps.now || (() => Date.now());
  const cfgFile = deps.cfgFile || path.join(__dirname, 'config', 'btst-events.json');
  const feeds = deps.feeds || (() => {
    const out = [];
    try { const D = require('./dhan-tick-feed').peek(); if (D) out.push(['dhan', D]); } catch (e) { noteCatch('peek-dhan', e); }
    try { const U = require('./upstox-tick-feed').peek(); if (U && (!U.enabled || U.enabled())) out.push(['upstox', U]); } catch (e) { noteCatch('peek-upstox', e); }
    return out;
  });
  const C = { ...DEFAULTS, ...(deps.cfg || {}) };
  const S = { day: null, at: null, pickAt: null, rows: [], stocks: [], breadth: null, counts: null, notes: [], lastError: null, scans: 0, scanMs: null,
              oiRef: null, oiRefKind: null, banned: null, banAt: 0, banNote: null, outcome: {}, notified: new Set() };
  const f = (n) => path.join(dir, n);

  const events = () => readJson(cfgFile, { holidays: [], events: [] });

  /* the live quotes (price, day OHLC, volume, OI, VWAP) for a set of ids of one segment */
  function quotes(seg, ids) {
    const out = {}; let rest = ids;
    for (const [name, F] of feeds()) {
      if (!rest.length) break;
      try { const r = F.take(seg, rest, { noDepth: true }); for (const [id, q] of Object.entries(r.out || {})) out[id] = { ...q, _src: name }; rest = r.need || []; } catch (e) { noteCatch('feed-take', e); }
    }
    return out;
  }
  function pastAvgVolume(it) {
    const byDay = new Map();
    for (const b of it.past || []) { if (!isNum(b.v)) continue; byDay.set(b.day, (byDay.get(b.day) || 0) + b.v); }
    const vals = [...byDay.values()].filter((v) => v > 0);
    return vals.length >= C.minPastDays ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }
  function vwapFromCandles(it) {
    let pv = 0, v = 0, n = 0, known = 0;
    for (const c of it.cand ? it.cand.values() : []) { n++; if (!isNum(c.v) || c.v <= 0) continue; known++; pv += ((c.h + c.l + c.c) / 3) * c.v; v += c.v; }
    return n && known / n >= 0.6 && v > 0 ? pv / v : null;
  }

  async function refreshBan() {
    if (!banList || now() - S.banAt < 30 * 60e3) return;
    S.banAt = now();
    try { const b = await banList(); if (b && b.ok && Array.isArray(b.symbols)) { S.banned = new Set(b.symbols.map((x) => String(x).toUpperCase())); S.banNote = null; } else S.banNote = 'ban list: ' + ((b && b.error) || 'not read'); }
    catch (e) { S.banNote = 'ban list: ' + e.message; }
  }

  function loadOiRef(day) {
    const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^oi-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort() : [];
    const prev = all.filter((x) => x.slice(3, 13) < day).pop();
    if (prev) { S.oiRef = readJson(f(prev), {}).oi || {}; S.oiRefKind = `previous session ${prev.slice(3, 13)} 15:25`; return; }
    const mine = readJson(f(`oi-first-${day}.json`), null);
    if (mine) { S.oiRef = mine.oi || {}; S.oiRefKind = `today's first snapshot ${mine.at || ''}`; return; }
    S.oiRef = null; S.oiRefKind = null;
  }

  /** one scan of every contract */
  async function scan(opts = {}) {
    const T0 = now(); const day = ymd(T0);
    if (!EX || !EX.S || !EX.S.items || !EX.S.items.size) { S.notes = ['ema-cross has no contracts loaded yet']; return S; }
    if (S.day !== day) { S.day = day; S.outcome = {}; S.notified = new Set(); loadOiRef(day); }
    await refreshBan();
    const ev = events();
    const tomorrow = nextSession(day, ev.holidays || []);
    const evToday = (ev.events || []).filter((e) => e.entry === day);
    const eventFor = (sym) => {
      for (const e of evToday) {
        if (e.all || (e.symbols || []).includes(sym)) return { id: e.id, name: e.name, exit: e.exit, lean: (e.lean && e.lean[sym]) || null };
      }
      return null;
    };
    const items = [...EX.S.items.values()];
    const stocks = items.filter((it) => it.kind === 'STOCK');
    const opts2 = items.filter((it) => it.kind !== 'STOCK');
    /* quotes by segment */
    const bySeg = new Map();
    for (const it of items) { if (!bySeg.has(it.segment)) bySeg.set(it.segment, []); bySeg.get(it.segment).push(String(it.securityId)); }
    const Q = new Map();
    for (const [seg, ids] of bySeg) { const r = quotes(seg, ids); for (const [id, q] of Object.entries(r)) Q.set(`${seg}:${id}`, q); }
    const q = (it) => Q.get(`${it.segment}:${it.securityId}`) || null;

    /* stocks: range position, VWAP, change */
    const st = new Map(); let up = 0, known = 0;
    for (const it of stocks) {
      const qq = q(it) || {};
      const ltp = pos(qq.last_price) ?? pos(it.ltp), prev = pos(qq.ohlc && qq.ohlc.close) ?? pos(it.prevClose);
      const hi = pos(qq.ohlc && qq.ohlc.high), lo = pos(qq.ohlc && qq.ohlc.low);
      const vwap = pos(qq.atp) ?? vwapFromCandles(it);
      const rangePos = isNum(ltp) && isNum(hi) && isNum(lo) && hi > lo ? (ltp - lo) / (hi - lo) : null;
      const chg = pct(ltp, prev);
      if (isNum(chg)) { known++; if (chg > 0) up++; }
      st.set(it.sym, { ltp, prev, hi, lo, vwap, rangePos, chg, src: qq._src || null });
    }
    const breadth = known >= 20 ? up / known : null;
    S.breadth = { up, known, share: r2(breadth) };

    /* contracts */
    const oiNow = {};
    const rows = [];
    for (const it of opts2) {
      const qq = q(it) || {};
      const s = st.get(it.sym) || {};
      const ltp = pos(qq.last_price) ?? pos(it.ltp), prev = pos(qq.ohlc && qq.ohlc.close) ?? pos(it.prevClose);
      const oi = isNum(qq.oi) ? qq.oi : null;
      if (oi !== null) oiNow[it.key] = oi;
      const ref = S.oiRef && isNum(S.oiRef[it.key]) ? S.oiRef[it.key] : null;
      const vol = isNum(qq.volume) ? qq.volume : (it.snap && isNum(it.snap.cumLast) ? it.snap.cumLast : (isNum(it.cumEnd) ? it.cumEnd : null));
      const avg = pastAvgVolume(it);
      const x = {
        key: it.key, sym: it.sym, type: it.type, strike: it.strike, expiry: it.expiry, list: it.list,
        ltp: r2(ltp), prev: r2(prev), chgPct: r2(pct(ltp, prev)), vwap: r2(pos(qq.atp) ?? vwapFromCandles(it)), volume: vol, avgVolume: avg !== null ? Math.round(avg) : null,
        volRatio: isNum(vol) && isNum(avg) && avg > 0 ? r2(vol / avg) : null, oi, oiChgPct: r2(ref && oi !== null ? pct(oi, ref) : null),
        stockLtp: r2(s.ltp), stockChgPct: r2(s.chg), stockVwap: r2(s.vwap), stockRangePos: r2(s.rangePos), breadth,
        banned: S.banned ? S.banned.has(it.sym) : null, event: eventFor(it.sym), src: qq._src || null,
      };
      x.moneyness = isNum(s.ltp) && isNum(it.strike) ? (Math.abs(it.strike - s.ltp) / s.ltp <= 0.01 ? 'ATM' : ((it.type === 'CE') === (it.strike < s.ltp) ? 'ITM' : 'OTM')) : null;
      x.daysToExpiry = tradingDaysLeft(day, it.expiry, ev.holidays || []);
      /* signed distance of the strike: + = OTM, − = ITM, in % of the stock price */
      x.otmPct = isNum(s.ltp) && isNum(it.strike) && s.ltp > 0 ? r2(((it.type === 'CE' ? it.strike - s.ltp : s.ltp - it.strike) / s.ltp) * 100) : null;
      x.trades = isNum(qq.trades) ? qq.trades : null;
      if (!(isNum(ltp) && ltp >= C.minPremium) || !(isNum(vol) && vol > 0)) { x.liquid = false; } else x.liquid = true;
      Object.assign(x, judge(x, C));
      rows.push(x);
    }
    /* today's first OI snapshot (the reference when no previous session was saved) */
    if (!fs.existsSync(f(`oi-first-${day}.json`)) && Object.keys(oiNow).length > 50) { writeJson(f(`oi-first-${day}.json`), { at: new Date(T0).toISOString(), oi: oiNow }); if (!S.oiRef) loadOiRef(day); }
    const m = minIST(T0);
    if (m >= hm(C.snapAt) && m < 15 * 60 + 31 && Object.keys(oiNow).length > 50) writeJson(f(`oi-${day}.json`), { at: new Date(T0).toISOString(), oi: oiNow });

    /* OI around the contract: the stock's PCR change and its F&O OI build-up (score only — see oiPlus) */
    const agg = new Map();
    for (const r of rows) {
      if (r.oi === null) continue;
      const a = agg.get(r.sym) || { ce: 0, pe: 0, ceB: 0, peB: 0, ceR: 0, peR: 0 };
      const ref = S.oiRef && isNum(S.oiRef[r.key]) ? S.oiRef[r.key] : null;
      if (r.type === 'CE') { a.ce += r.oi; if (ref !== null) { a.ceB += r.oi; a.ceR += ref; } } else { a.pe += r.oi; if (ref !== null) { a.peB += r.oi; a.peR += ref; } }
      agg.set(r.sym, a);
    }
    let fut = null; try { fut = await futOi(); } catch (_) { fut = null; }
    const futAt = fut && fut.at ? String(fut.at) : null;
    const futDay = futAt ? (() => { const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})/.exec(futAt); const M = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' }; return m ? `${m[3]}-${M[m[2].toUpperCase()]}-${m[1]}` : null; })() : null;
    const futUsable = !!(fut && fut.ok && fut.map && fut.map.size && futDay === day);
    S.futNote = fut && fut.ok ? (futUsable ? `F&O OI (NSE) as of ${futAt}` : `F&O OI (NSE) is from ${futAt || '?'} — not today's, not used`) : `F&O OI (NSE): ${(fut && fut.error) || 'not read'}`;
    const ctx = new Map();
    for (const [sym, a] of agg) {
      const pcr = a.ce > 0 ? a.pe / a.ce : null;
      const pcrChg = a.ceB > 0 && a.ceR > 0 ? (a.peB / a.ceB) - (a.peR / a.ceR) : null;
      const fr = futUsable ? fut.map.get(sym) : null;
      const futChg = fr && isNum(Number(fr.prevOI)) && Number(fr.prevOI) > 0 && isNum(Number(fr.changeInOI)) ? (Number(fr.changeInOI) / Number(fr.prevOI)) * 100 : null;
      const s0 = st.get(sym) || {};
      ctx.set(sym, { pcr: r2(pcr), pcrChg: r2(pcrChg), futOiChgPct: r2(futChg), build: futBuild(s0.chg, futChg) });
    }
    for (const r of rows) {
      const c = ctx.get(r.sym) || { pcr: null, pcrChg: null, futOiChgPct: null, build: null };
      const o = oiPlus(r.type, c.pcrChg, c.build);
      /* 03-10 (owner, after the OI Panel scorecard: over 20 sessions the OI direction came true LESS often than
         the market alone — CALL −6 pts, PUT −2 pts): the OI view is SHOWN, it does not change the score.
         Switch it on with cfg.oiInScore only once the scorecard shows a positive edge. */
      r.oiCtx = { ...c, plus: o.plus, why: o.why, inScore: !!C.oiInScore };
      r.baseScore = r.score; if (C.oiInScore) r.score = Math.max(1, Math.min(10, r.score + o.plus));
    }

    const rank = (a, b) => (b.side !== 'WAIT') - (a.side !== 'WAIT') || b.passes - a.passes || b.score - a.score || (a.moneyness === 'ITM' ? -1 : 0) - (b.moneyness === 'ITM' ? -1 : 0) || (b.volRatio || 0) - (a.volRatio || 0);
    rows.sort(rank);
    S.rows = rows;
    /* best CE and best PE per stock */
    const best = new Map();
    for (const r of rows) { if (!r.liquid) continue; const k = r.sym + r.type; if (!best.has(k)) best.set(k, r); }
    S.stocks = [...st.entries()].map(([sym, s]) => ({ sym, chgPct: r2(s.chg), rangePos: r2(s.rangePos), aboveVwap: isNum(s.ltp) && isNum(s.vwap) ? s.ltp > s.vwap : null,
      ce: best.get(sym + 'CE') ? pick(best.get(sym + 'CE')) : null, pe: best.get(sym + 'PE') ? pick(best.get(sym + 'PE')) : null }))
      .sort((a, b) => Math.max(b.ce ? b.ce.passes : 0, b.pe ? b.pe.passes : 0) - Math.max(a.ce ? a.ce.passes : 0, a.pe ? a.pe.passes : 0));
    S.counts = { contracts: rows.length, liquid: rows.filter((r) => r.liquid).length, call: rows.filter((r) => r.side === 'CALL' && r.liquid).length,
                 sevenButFilter: rows.filter((r) => r.passes === 7 && r.side === 'WAIT' && r.liquid).length,
                 put: rows.filter((r) => r.side === 'PUT' && r.liquid).length, six: rows.filter((r) => r.passes === 6 && r.liquid).length,
                 withOi: rows.filter((r) => r.oi !== null).length, withVwap: rows.filter((r) => r.vwap !== null).length, withVolAvg: rows.filter((r) => r.avgVolume !== null).length };
    S.notes = [SELL_AT, `Filters (measured): ${C.minDte}+ sessions to expiry · strike ATM to ${C.otmMax}% OTM · ${C.minTrades}+ trades when known`, S.oiRefKind ? `OI change vs ${S.oiRefKind}` : 'OI change: no reference yet (first snapshot today)', S.futNote, S.banNote, evToday.length ? `event before ${tomorrow}: ${evToday.map((e) => e.id + ' ' + e.name).join(' · ')}` : `no scheduled event before ${tomorrow}`].filter(Boolean);
    S.tomorrow = tomorrow; S.events = evToday;
    S.at = new Date(T0).toISOString(); S.scans++; S.scanMs = now() - T0;

    /* the 15:05 pick: saved once, notified once */
    if (opts.pick || (m >= hm(C.pickAt) && !S.pickAt)) {
      S.pickAt = S.at;
      const picks = rows.filter((r) => r.liquid && r.passes >= 6).slice(0, C.keepTop).map(pick);
      writeJson(f(`picks-${day}.json`), { day, at: S.at, exitDay: tomorrow, sellAt: SELL_AT, events: evToday, breadth: S.breadth, oiRef: S.oiRefKind, picks, outcome: {} });
      const hot = picks.filter((p) => p.side !== 'WAIT');
      if (notify && hot.length && !S.notified.has(day)) {
        S.notified.add(day);
        try { notify(`BTST ${day} 15:05 — ${hot.length} contract(s) 7/7:\n` + hot.slice(0, 10).map((p) => `${p.side} ${p.sym} ${p.strike}${p.type} ₹${p.ltp} · score ${p.score}/10 · ${p.daysToExpiry} sessions left · ${p.otmPct}% OTM · vol ×${p.volRatio ?? '—'} · OI ${p.oiChgPct ?? '—'}%${p.trades != null ? ' · ' + p.trades + ' trades' : ''}${p.oiCtx && p.oiCtx.why ? ' · OI view (not scored): ' + p.oiCtx.why : ''}`).join('\n') + '\n' + SELL_AT + '\nAlert only — no order.'); } catch (e) { noteCatch('notify', e); }
      }
    }
    return S;
  }
  const pick = (r) => ({ key: r.key, sym: r.sym, type: r.type, strike: r.strike, ltp: r.ltp, chgPct: r.chgPct, volRatio: r.volRatio, oiChgPct: r.oiChgPct, stockChgPct: r.stockChgPct,
                         stockRangePos: r.stockRangePos, moneyness: r.moneyness, daysToExpiry: r.daysToExpiry, otmPct: r.otmPct, trades: r.trades, fit: r.fit, fitWhy: r.fitWhy, checks: r.checks, passes: r.passes, score: r.score, dir: r.dir, side: r.side,
                         event: r.event ? r.event.id : null, baseScore: r.baseScore, oiCtx: r.oiCtx || null });

  /* next session: the gap the previous picks actually gave */
  function outcome() {
    const T = now(), day = ymd(T), m = minIST(T);
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^picks-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort() : [];
    const prev = files.filter((x) => x.slice(6, 16) < day).pop(); if (!prev) return;
    const P = readJson(f(prev), null); if (!P || P.exitDay !== day) return;
    let changed = false;
    for (const at of C.outcomeAt) {
      if (m < hm(at) || (P.outcome && P.outcome[at])) continue;
      const row = {};
      for (const p of P.picks || []) { const it = EX.S.items.get(p.key); const ltp = it ? pos(it.ltp) : null; row[p.key] = { ltp: r2(ltp), pct: r2(pct(ltp, p.ltp)) }; }
      P.outcome = P.outcome || {}; P.outcome[at] = row; changed = true;
    }
    if (changed) writeJson(f(prev), P);
    S.outcome = P.outcome || {};
  }

  function view(q = {}) {
    let rows = S.rows;
    if (q.side) rows = rows.filter((r) => r.side === q.side);
    if (q.type) rows = rows.filter((r) => r.type === q.type);
    if (q.minPasses) rows = rows.filter((r) => r.passes >= Number(q.minPasses));
    if (q.liquidOnly !== '0') rows = rows.filter((r) => r.liquid);
    if (q.q) rows = rows.filter((r) => r.sym.startsWith(String(q.q).toUpperCase()));
    const lim = Math.min(Number(q.limit) || 200, 3000);
    return { ok: true, day: S.day, at: S.at, pickAt: S.pickAt, tomorrow: S.tomorrow || null, events: S.events || [], breadth: S.breadth, counts: S.counts, notes: S.notes,
             scans: S.scans, scanMs: S.scanMs, rules: RULES, sellAt: SELL_AT, cfg: { pickAt: C.pickAt, previewFrom: C.previewFrom, volX: C.volX, minDte: C.minDte, otmMin: C.otmMin, otmMax: C.otmMax, minTrades: C.minTrades }, total: rows.length, rows: rows.slice(0, lim), stocks: q.stocks === '1' ? S.stocks : undefined };
  }

  if (app && typeof app.get === 'function') {
    app.get('/api/btst/state', (req, res) => { try { res.json(view(req.query || {})); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });
    app.get('/api/btst/picks', (req, res) => {
      try {
        const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^picks-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort() : [];
        const want = req.query && req.query.day ? `picks-${req.query.day}.json` : files[files.length - 1];
        res.json({ ok: true, days: files.map((x) => x.slice(6, 16)), picks: want ? readJson(f(want), null) : null });
      } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
    });
    app.post('/api/btst/scan', async (req, res) => {
      if (!isLoopback(req)) return res.status(403).json({ ok: false, error: 'local only' });
      try { await scan({ pick: req.query && req.query.pick === '1' }); res.json(view({ limit: 50 })); } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
    });
  }

  async function tick() {
    const T = now(), m = minIST(T), w = new Date(T + IST).getUTCDay();
    if (w === 0 || w === 6) return;
    try {
      if (m >= 9 * 60 + 15 && m < 10 * 60) outcome();
      const day = ymd(T);
      if (m >= 9 * 60 + 20 && m < 9 * 60 + 25 && S.firstDay !== day) { S.firstDay = day; await scan(); }     // today's first OI snapshot
      if (m >= hm(C.previewFrom) && m <= 15 * 60 + 30) await scan();
    } catch (e) { S.lastError = `${new Date(T).toISOString().slice(11, 19)} ${e.message}`; }
  }
  if (!deps.noTimer) setInterval(() => { tick().catch(() => {}); }, 60e3);
  return { S, scan, tick, view, outcome, judge: (x) => judge(x, C) };
};
module.exports.judge = judge;
module.exports.nextSession = nextSession;
module.exports.tradingDaysLeft = tradingDaysLeft;
module.exports.RULES = RULES;
module.exports.futBuild = futBuild;
module.exports.oiPlus = oiPlus;
module.exports.SELL_AT = SELL_AT;
module.exports.DEFAULTS = DEFAULTS;
