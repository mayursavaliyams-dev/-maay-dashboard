'use strict';
/**
 * option-strategy — ORB + EMA 9/21/50/200 + Supertrend(10,3) on the OPTION PREMIUM, "2X".
 *
 * Owner, 2026-09-29: "ORB strike price scanner, option strike price 2X, EMA 9 ni upside,
 * EMA 21 ni upside, EMA 50 support or stop loss, EMA 200 is trend, Supertrend attached —
 * a single signal, early and same time". Defaults approved the same day ("badha default ok").
 *
 * RULE (BUY, 3-min premium chart, every condition on the SAME closed candle; the first
 * such candle of the day is the signal — one per contract per day):
 *   1 close > premium ORB High (09:15–09:18; an earlier break counts while close stays above)
 *   2 close > EMA9            3 close > EMA21 and EMA9 > EMA21
 *   4 close > EMA50 (EMA50 = support; SL = max(EMA50, ORB Low))
 *   5 close > EMA200 of the premium AND the stock on its own 3-min chart agrees
 *     (CE: stock > its EMA200, PE: stock < its EMA200)
 *   6 Supertrend(10,3) UP and close above its line
 *   7 volume ≥ volX × average of the previous 20 candles       8 spread ≤ 5 %  (flag only)
 *   9 time 09:21–14:30
 * Numbers: entry = close (live ask shown), SL = max(EMA50, ORB Low) (invalid if ≥ entry),
 * trail = max(SL, Supertrend line) (only raised), T1 = entry + 1R (half), 2X = 2 × entry,
 * lots = min(2, floor(capital / (entry × lot))).
 *
 * HISTORY: EMA200 on 3-min needs 200 bars ≈ 1.6 sessions, so the warm-up reads the last
 * 3 sessions of 1-minute candles per contract (one Dhan request each; Upstox if the host
 * hands one in), caches them on disk and reads only the missing day after that. A contract with
 * too little history shows "—" and gets NO signal (never a guess).
 *
 * Scanner only: no order code. Missing numbers are null ("—"), never 0.
 */
const fs = require('fs');
const path = require('path');
const TA = require('./ta');

const IST = 5.5 * 3600e3;
const OPEN_MIN = 9 * 60 + 15, CLOSE_MIN = 15 * 60 + 30, SQ_MIN = 15 * 60 + 15;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const atIST = (day, hh, mm) => Date.parse(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
const hmOf = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const plusDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);

const DEFAULTS = { tf: 3, volX: 1.5, volAvgN: 20, firstSignalHHMM: '09:21', lastSignalHHMM: '14:30', spreadMaxPct: 5, capital: 25000, maxLots: 2,
  stAtr: 10, stFactor: 3, warmSessions: 3,
  use: { orb: true, ema9: true, ema21: true, ema50: true, ema200: true, stockTrend: true, supertrend: true, volume: true } };

/* 1-min rows → tf-min candles of the session (IST), oldest first */
function toTf(rows, tf) {
  const by = new Map();
  for (const r of rows) {
    const m = minIST(r.ts); if (m < OPEN_MIN || m >= CLOSE_MIN) continue;
    const day = ymd(r.ts), s = atIST(day, 9, 15) + Math.floor((m - OPEN_MIN) / tf) * tf * 60e3;
    const x = by.get(s);
    if (!x) { by.set(s, { t: s, o: r.open, h: r.high, l: r.low, c: r.close, v: r.volume || 0, last: r.ts, day }); continue; }
    x.h = Math.max(x.h, r.high); x.l = Math.min(x.l, r.low); x.v += r.volume || 0;
    if (r.ts >= x.last) { x.c = r.close; x.last = r.ts; }
  }
  return [...by.values()].sort((a, b) => a.t - b.t);
}
/* indicators on a bar series; index i uses bars 0..i only */
function indicators(bars, SET) {
  const c = bars.map((b) => b.c);
  const st = TA.supertrend(bars.map((b) => ({ h: b.h, l: b.l, c: b.c })), SET.stAtr, SET.stFactor);
  const vol = bars.map((b) => (isNum(b.v) ? b.v : null));
  /* 30-09: one candle of unknown volume (the first after a restart has none) used to blank the
     average for the next 20 candles — an hour of "volume?" after every restart. The average is
     now over the known candles in the window, if at least half of them are known. */
  const volAvg = vol.map((_, i) => { if (i < SET.volAvgN) return null; const w = vol.slice(i - SET.volAvgN, i).filter(isNum); return w.length >= SET.volAvgN / 2 ? w.reduce((s, v) => s + v, 0) / w.length : null; });
  return { ema9: TA.ema(c, 9), ema21: TA.ema(c, 21), ema50: TA.ema(c, 50), ema200: TA.ema(c, 200), stLine: st.line, stDir: st.dir, volAvg,
           adx: TA.dmi(bars.map((b) => ({ h: b.h, l: b.l, c: b.c })), 14, 14).adx, atr: TA.atr(bars.map((b) => ({ h: b.h, l: b.l, c: b.c })), 14) };
}
/* the rule on bar i. returns { pass, checks, missing[] } — pure, used live and in the study */
function checkBar(bars, I, i, ctx, SET) {
  const b = bars[i], U = SET.use;
  const ck = {
    orb: ctx.orb ? b.c > ctx.orb.h : null,
    ema9: isNum(I.ema9[i]) ? b.c > I.ema9[i] : null,
    ema21: isNum(I.ema21[i]) && isNum(I.ema9[i]) ? b.c > I.ema21[i] && I.ema9[i] > I.ema21[i] : null,
    ema50: isNum(I.ema50[i]) ? b.c > I.ema50[i] : null,
    ema200: isNum(I.ema200[i]) ? b.c > I.ema200[i] : null,
    stockTrend: ctx.stockTrend === null || ctx.stockTrend === undefined ? null : ctx.stockTrend,
    supertrend: I.stDir[i] ? I.stDir[i] === 'UP' && b.c > I.stLine[i] : null,
    volume: isNum(I.volAvg[i]) && I.volAvg[i] > 0 && isNum(b.v) ? b.v >= SET.volX * I.volAvg[i] : null,
  };
  const missing = [], unknown = [];
  for (const [k, v] of Object.entries(ck)) { if (!U[k]) continue; if (v === null) unknown.push(k); else if (!v) missing.push(k); }
  return { pass: !missing.length && !unknown.length, checks: ck, missing, unknown };
}
function sizing(entry, sl, lot, SET) {
  const risk = isNum(entry) && isNum(sl) ? entry - sl : null;
  const lots = lot && entry > 0 ? Math.max(0, Math.min(SET.maxLots, Math.floor(SET.capital / (entry * lot)))) : null;
  return { risk: r2(risk), riskPct: risk !== null && entry ? r2((risk / entry) * 100) : null, t1: risk !== null ? r2(entry + risk) : null, x2: r2(2 * entry),
           lots, oneLot: lot ? r2(entry * lot) : null, rsAtRisk: lots !== null && lot && risk !== null ? r2(lots * lot * risk) : null,
           rsAt2x: lots !== null && lot ? r2(lots * lot * entry) : null };
}
function score(bars, I, i, ctx, liq) {
  let s = 0;
  const b = bars[i];
  const vr = isNum(I.volAvg[i]) && I.volAvg[i] > 0 ? b.v / I.volAvg[i] : 0;
  s += vr >= 3 ? 2 : vr >= 2 ? 1.5 : 1;                                             // volume
  const stretch = isNum(I.atr[i]) && I.atr[i] > 0 && isNum(I.ema21[i]) ? (b.c - I.ema21[i]) / I.atr[i] : null;
  s += stretch === null ? 0 : stretch <= 1.5 ? 2 : stretch <= 3 ? 1 : 0;             // not stretched
  let age = 0; for (let k = i; k >= 0 && I.stDir[k] === 'UP'; k--) age++;
  s += age <= 3 ? 1.5 : age <= 10 ? 1 : 0.5;                                          // fresh supertrend
  s += isNum(ctx.stockAdx) ? (ctx.stockAdx >= 25 ? 2 : ctx.stockAdx >= 20 ? 1 : 0) : 0; // stock trend strength
  s += liq === 'OK' ? 1.5 : 0;                                                         // spread
  s += ctx.riskPct !== null && ctx.riskPct <= 25 ? 1 : ctx.riskPct !== null && ctx.riskPct <= 40 ? 0.5 : 0; // risk
  return Math.max(1, Math.min(10, Math.round(s)));
}

module.exports = function mountOptionStrategy(app, deps) {
  const orb = deps.orb;                                 // option-orb instance (contracts, candles, quotes)
  const dir = deps.dir;
  const isLoopback = deps.isLoopback || (() => false);
  const notify = deps.notify || null;
  const hist = () => orb.hist();
  let _up = deps.upstox === undefined ? null : deps.upstox;
  const SET = JSON.parse(JSON.stringify(DEFAULTS));
  const setFile = () => path.join(dir, 'strategy-settings.json');
  try { const j = JSON.parse(fs.readFileSync(setFile(), 'utf8')); Object.assign(SET, j, { use: { ...DEFAULTS.use, ...(j.use || {}) } }); } catch (_) {}
  /* Upstox history is optional: the host may hand in an instance (with its own budget);
     without one the warm-up reads Dhan only */
  const up = () => _up || null;
  const warmDir = path.join(dir, 'warm');
  const W = { hist: new Map(), stockHist: new Map(), done: 0, failed: 0, queue: [], running: false, source: { upstox: 0, dhan: 0, cache: 0 }, lastError: null, startedAt: null, finishedAt: null };
  const S = { day: null, signals: [], byKey: new Map(), near: [], lastEval: null, confirmQ: [], confirmLater: [], evalMs: null };

  /* ── warm-up: past sessions per contract / stock, cached on disk ── */
  /* back far enough for warmSessions weekdays before `day` (a holiday costs one session;
     2 sessions = 250 candles still cover EMA200). With 3 sessions this is ≤ 5 calendar
     days = ONE Dhan request per contract. */
  const pastFrom = (day) => { let d = day, n = 0; while (n < SET.warmSessions) { d = plusDays(d, -1); const w = new Date(d + 'T00:00:00Z').getUTCDay(); if (w !== 0 && w !== 6) n++; } return d; };
  function cacheFile(kind, id) { return path.join(warmDir, `${kind}-${id}.json`); }
  async function readPast(desc, idObj, from, to) {
    const u = up();
    /* leave half of Upstox's own call budget for the exact-candle confirmations (30-09: the warm-up
       used it all and every confirmation failed with "own call budget reached") */
    let roomy = true; try { const st = u && u.status ? u.status() : null; roomy = !st || st.used30m < 0.5 * st.budget30m; } catch (_) {}
    if (u && u.enabled && u.enabled() && roomy) {
      try { const rows = await u.intraday1m(desc, from, to); W.source.upstox++; if (rows.length) return rows; } catch (e) { W.lastError = `upstox ${desc.symbol}: ${e.message}`; }
    }
    W.source.dhan++;
    return hist().intraday(idObj, { interval: '1', from, to });
  }
  async function warmOne(kind, key, desc, idObj, day) {
    const f = cacheFile(kind, idObj.securityId);
    let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}
    const yesterday = plusDays(day, -1);
    let rows = c && Array.isArray(c.rows) ? c.rows.map((r) => ({ ts: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] })) : [];
    if (c && c.lastDay >= yesterday) W.source.cache++;
    else {
      const from = c && c.lastDay ? plusDays(c.lastDay, 1) : pastFrom(day);
      const got = await readPast(desc, idObj, from, yesterday);
      rows = rows.concat(got.filter((r) => ymd(r.ts) < day));
    }
    const keepFrom = Date.parse(pastFrom(day) + 'T00:00:00Z');
    rows = rows.filter((r) => r.ts >= keepFrom).sort((a, b) => a.ts - b.ts);
    try { fs.mkdirSync(warmDir, { recursive: true }); fs.writeFileSync(f, JSON.stringify({ v: 1, lastDay: yesterday, rows: rows.map((r) => [r.ts, r.open, r.high, r.low, r.close, r.volume]) })); } catch (_) {}
    (kind === 'stock' ? W.stockHist : W.hist).set(key, toTf(rows, SET.tf));
  }
  function enqueueWarm(day) {
    const have = new Set(W.queue.map((q) => q.key));
    for (const l of orb.S.legs.values()) if (!W.hist.has(l.key) && !have.has(l.key))
      W.queue.push({ kind: 'opt', key: l.key, desc: { kind: 'option', symbol: l.sym, expiry: l.expiry, strike: l.strike, type: l.type }, idObj: { securityId: l.securityId, segment: l.segment, instrument: l.instrument || 'OPTSTK' } });
    /* 30-09: the STOCKS go to the front — every option signal needs its stock's trend (EMA200 of
       the stock), and behind 2000 contracts they were reached only after 10+ minutes, so after
       each restart the strategy gave no signal at all ("stockTrend?" missing everywhere) */
    const stocks = [];
    for (const b of orb.S.bySym.values()) if (!W.stockHist.has(b.sym) && !have.has('S:' + b.sym)) {
      const r = hist().resolve(b.sym); if (!r) continue;
      stocks.push({ kind: 'stock', key: 'S:' + b.sym, sym: b.sym, desc: { kind: r.segment === 'IDX_I' ? 'index' : 'equity', symbol: b.sym }, idObj: { securityId: r.securityId, segment: r.segment, instrument: r.segment === 'IDX_I' ? 'INDEX' : 'EQUITY' } });
    }
    if (stocks.length) W.queue.unshift(...stocks);
  }
  async function runJobs(day) {
    if (W.running) return; W.running = true;
    try {
      /* confirmations first (they decide what the owner sees), then warm-up */
      while (S.confirmQ.length) await confirmOne(S.confirmQ.shift(), day);
      if (!W.startedAt && W.queue.length) W.startedAt = new Date().toISOString();
      /* 2026-09-30: Dhan answered 429 for hours on 29-09. A rate refusal is not a failure:
         the item goes back in the queue and the warm-up rests 2 minutes (it used to be
         dropped and re-queued on the next 5-s tick — asking again straight into the limit) */
      for (let k = 0; k < 20 && W.queue.length && !S.confirmQ.length && Date.now() >= (W.pauseUntil || 0); k++) {
        const q = W.queue.shift();
        try { await warmOne(q.kind, q.kind === 'stock' ? q.sym : q.key, q.desc, q.idObj, day); W.done++; }
        catch (e) {
          if ((e && e.code === 'DHAN_RESTING') || /429|rate limit|too many requests/i.test(String(e && e.message))) { W.queue.unshift(q); W.pauseUntil = Date.now() + 120e3; W.rateHits = (W.rateHits || 0) + 1; W.lastError = `Dhan rate limit — warm-up paused 2 min (${q.key})`; break; }
          W.failed++; W.lastError = `${q.key}: ${e.message}`;
        }
      }
      if (!W.queue.length && W.startedAt && !W.finishedAt) W.finishedAt = new Date().toISOString();
    } finally { W.running = false; }
  }

  /* ── live evaluation on every closed candle of option-orb ── */
  function todayBars(cand, day, tf) {
    /* option-orb builds 3-min candles; for tf 5 regroup is not possible from 3-min — 3 only live */
    return [...cand.values()].filter((c) => ymd(c.t) === day && c.v !== undefined).sort((a, b) => a.t - b.t).map((c) => ({ t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v, day }));
  }
  function stockCtx(sym, type, day) {
    const past = W.stockHist.get(sym); const x = orb.S.stocks.get(sym);
    if (!past || !x) return { trend: null, adx: null };
    const bars = past.concat(todayBars(x.cand, day, 3)); if (bars.length < 201) return { trend: null, adx: null };
    const c = bars.map((b) => b.c), e = TA.ema(c, 200), i = bars.length - 1;
    const adx = TA.dmi(bars.map((b) => ({ h: b.h, l: b.l, c: b.c })), 14, 14).adx[i];
    if (!isNum(e[i])) return { trend: null, adx: null };
    return { trend: type === 'CE' ? c[i] > e[i] : c[i] < e[i], adx: isNum(adx) ? adx : null, stockClose: c[i], stockEma200: e[i] };
  }
  /* 30-09: signals survive a restart the same day (they were lost at every restart, and the
     ones still waiting for their exact-candle check are asked again) */
  const sigFile = (day) => path.join(dir, `option-strategy-${day}.json`);
  function saveSignals() {
    if (!S.day) return;
    try { const tmp = sigFile(S.day) + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ day: S.day, savedAt: new Date().toISOString(), signals: S.signals })); fs.renameSync(tmp, sigFile(S.day)); }
    catch (e) { W.lastError = `save signals: ${e.message}`; }
  }
  function startDay(day) {
    S.day = day; S.signals = []; S.byKey.clear(); S.near = []; S.confirmLater = [];
    try {
      const j = JSON.parse(fs.readFileSync(sigFile(day), 'utf8'));
      for (const g of j.signals || []) { S.signals.push(g); S.byKey.set(g.key, g); if (['pending', 'waiting for broker', 'waiting for history', 'confirm failed', 'no exact candle yet'].includes(g.confirm)) { g.tries = 0; S.confirmQ.push(g.key); } }
    } catch (_) {}
  }
  function onClosed(t0, day) {
    const T = Date.now();
    if (S.day !== day) startDay(day);
    const mClose = minIST(t0 + 180e3);
    const [fh, fm] = SET.firstSignalHHMM.split(':').map(Number), [lh, lm] = SET.lastSignalHHMM.split(':').map(Number);
    const inTime = mClose >= fh * 60 + fm && mClose <= lh * 60 + lm;
    const near = [];
    for (const l of orb.S.legs.values()) {
      const past = W.hist.get(l.key); if (!past) continue;
      const tb = todayBars(l.cand, day, 3); if (!tb.length || tb[tb.length - 1].t !== t0) continue;
      const bars = past.concat(tb), i = bars.length - 1, I = indicators(bars, SET);
      const sc = stockCtx(l.sym, l.type, day);
      const ck = checkBar(bars, I, i, { orb: l.orb, stockTrend: sc.trend }, SET);
      const held = S.byKey.get(l.key);
      if (held) { trail(held, bars, I, i); continue; }
      const priceKeys = ['orb', 'ema9', 'ema21', 'ema50', 'ema200', 'supertrend'];
      const okN = priceKeys.filter((k) => ck.checks[k] === true).length;
      if (okN >= 5 && !ck.pass) near.push({ key: l.key, symbol: l.sym, type: l.type, strike: l.strike, tag: orb.tagOf(l), ltp: l.ltp, have: okN, missing: ck.missing.concat(ck.unknown.map((u) => u + '?')) });
      if (!ck.pass || !inTime) continue;
      const entry = r2(bars[i].c), sl = r2(Math.max(I.ema50[i], l.orb.l));
      const sz = sizing(entry, sl, l.lot, SET);
      const spread = l.bid && l.ask ? r2(((l.ask - l.bid) / ((l.ask + l.bid) / 2)) * 100) : null;
      const liq = spread === null ? 'no bid/ask' : spread > SET.spreadMaxPct ? `spread ${spread}%` : 'OK';
      const g = { key: l.key, symbol: l.sym, type: l.type, strike: l.strike, expiry: l.expiry, tag: orb.tagOf(l), time: hmOf(t0 + 180e3), at: t0 + 180e3,
        entry, liveAsk: l.ask, sl, valid: sl < entry, invalidWhy: sl < entry ? null : `SL ${sl} ≥ entry ${entry}`, trail: sl, ...sz,
        ema9: r2(I.ema9[i]), ema21: r2(I.ema21[i]), ema50: r2(I.ema50[i]), ema200: r2(I.ema200[i]), stLine: r2(I.stLine[i]),
        orbHigh: l.orb.h, orbLow: l.orb.l, volRatio: r2(bars[i].v / I.volAvg[i]), spreadPct: spread, liquidity: liq, oi: l.oi, lot: l.lot,
        stock: { close: r2(sc.stockClose), ema200: r2(sc.stockEma200), adx: r2(sc.adx) }, confirm: 'pending', outcome: null, t1Hit: false, delaySec: null };
      g.score = score(bars, I, i, { stockAdx: sc.adx, riskPct: g.riskPct }, liq);
      g.delaySec = Math.round((T - (t0 + 180e3)) / 100) / 10;
      S.byKey.set(l.key, g); S.signals.push(g);
      S.confirmQ.push(l.key);
      if (notify && g.valid) { try { notify(`🟢 ${g.symbol} ${g.strike} ${g.type} BUY ${g.time} | Entry ${g.entry} | SL ${g.sl} | T1 ${g.t1} | 2X ${g.x2} | Lots ${g.lots} | Score ${g.score}/10 | ${g.liquidity}`); } catch (_) {} }
    }
    /* ⭐ best per stock and side */
    const best = new Map();
    for (const g of S.signals) { if (!g.valid) continue; const k = g.symbol + g.type; const b = best.get(k); if (!b || g.score > b.score || (g.score === b.score && (g.spreadPct ?? 99) < (b.spreadPct ?? 99))) best.set(k, g); }
    for (const g of S.signals) g.star = best.get(g.symbol + g.type) === g;
    S.near = near.sort((a, b) => b.have - a.have).slice(0, 300);
    S.lastEval = { candle: `${hmOf(t0)}-${hmOf(t0 + 180e3)}`, at: new Date(T).toISOString() };
    S.evalMs = Date.now() - T;
    runJobs(day).catch(() => {});
  }
  function trail(g, bars, I, i) {
    const b = bars[i]; if (g.outcome && g.outcome.kind !== 'OPEN') return;
    if (minIST(b.t) >= SQ_MIN) { g.outcome = { kind: 'CLOSE 15:15', at: hmOf(b.t), price: b.c, r: g.risk ? r2((b.c - g.entry) / g.risk) : null }; return; }
    /* conservative: a candle that touches both the stop and 2X counts as the stop */
    if (b.l <= g.trail) { g.outcome = { kind: g.trail > g.sl ? 'TRAIL SL' : 'SL', at: hmOf(b.t + 180e3), price: g.trail, r: g.risk ? r2((g.trail - g.entry) / g.risk) : null }; return; }
    if (b.h >= g.x2) { g.outcome = { kind: '2X', at: hmOf(b.t + 180e3), price: g.x2, r: g.risk ? r2((g.x2 - g.entry) / g.risk) : null }; return; }
    if (!g.t1Hit && b.h >= g.t1) { g.t1Hit = true; g.t1At = hmOf(b.t + 180e3); }
    if (isNum(I.stLine[i]) && I.stDir[i] === 'UP' && I.stLine[i] > g.trail) g.trail = r2(I.stLine[i]);
    g.outcome = { kind: 'OPEN', at: hmOf(b.t + 180e3), price: b.c, r: g.risk ? r2((b.c - g.entry) / g.risk) : null };
  }
  async function confirmOne(key, day) {
    const g = S.byKey.get(key), l = orb.S.legs.get(key); if (!g || !l) return;
    try {
      const rows = await hist().intraday({ securityId: l.securityId, segment: l.segment, instrument: l.instrument || 'OPTSTK' }, { interval: '1', from: day, to: day });
      const tb = toTf(rows, 3).filter((b) => b.day === day);
      const c = tb.find((b) => b.t === g.at - 180e3), c0 = tb.find((b) => b.t === atIST(day, 9, 15));
      if (!c || !c0) { g.confirm = 'no exact candle yet'; return; }
      const past = W.hist.get(key) || [], bars = past.concat(tb.filter((b) => b.t <= c.t)), i = bars.length - 1, I = indicators(bars, SET);
      const sc = stockCtx(l.sym, l.type, day);
      /* the stock's history not warmed yet (just after a restart): no verdict — ask again in a minute */
      if (SET.use.stockTrend && sc.trend === null && (g.tries = (g.tries || 0) + 1) <= 30) { g.confirm = 'waiting for history'; S.confirmLater.push({ key, at: Date.now() + 60e3 }); return; }
      const ck = checkBar(bars, I, i, { orb: { h: c0.h, l: c0.l }, stockTrend: sc.trend }, SET);
      g.confirm = ck.pass ? 'confirmed' : 'cancelled';
      if (!ck.pass) g.cancelWhy = `on Dhan's exact candle: ${ck.missing.concat(ck.unknown).join(', ')}`;
    } catch (e) {
      /* both brokers busy (Dhan refusing, Upstox budget used): not a verdict — asked again in a minute */
      if (/DHAN_RESTING|DHAN_RATE|UPSTOX_BUDGET|UPSTOX_RATE/.test(String(e && e.code)) && (g.tries = (g.tries || 0) + 1) <= 30) {
        g.confirm = 'waiting for broker'; g.cancelWhy = e.message; S.confirmLater.push({ key, at: Date.now() + 60e3 }); return;
      }
      g.confirm = 'confirm failed'; g.cancelWhy = e.message;
    }
  }
  orb.onCandle((kind, p) => { if (kind === 'closed') onClosed(p.t, p.day); });

  /* warm-up driver: from 08:00, and whenever new contracts appear */
  let busy = false;
  async function tick() {
    if (busy) return; busy = true;
    try {
      const t = Date.now(), day = ymd(t), m = minIST(t);
      if (m < 8 * 60 || m > 15 * 60 + 35) return;
      if (S.day !== day) { startDay(day); W.hist.clear(); W.stockHist.clear(); W.queue = []; W.done = 0; W.failed = 0; W.startedAt = null; W.finishedAt = null; W.pauseUntil = 0; W.rateHits = 0; }
      if (!S.savedAt || t - S.savedAt > 60e3) { S.savedAt = t; saveSignals(); }
      enqueueWarm(day);
      const due = S.confirmLater.filter((x) => x.at <= t); if (due.length) { S.confirmLater = S.confirmLater.filter((x) => x.at > t); for (const x of due) S.confirmQ.push(x.key); }
      await runJobs(day);
    } finally { busy = false; }
  }
  if (!deps.noTimer) setInterval(() => { tick(); }, 5000);

  /* ── study: the same rule over the cached past sessions ── */
  function study({ days = 10, variants = ['full', 'stockTrendOnly', 'tf5'] } = {}) {
    const out = { at: new Date().toISOString(), notes: [], variants: {} };
    out.notes.push('Contracts are TODAY\'s ATM/ITM1/OTM1 set, replayed over their own past sessions: on a past day they may not have been the ATM — results lean to what the contract was, not what the ATM was.');
    out.notes.push('Outcome from 3-min candles: a candle touching both the stop and 2X counts as the stop (conservative). No brokerage/slippage.');
    for (const variant of variants) {
      const V = JSON.parse(JSON.stringify(SET));
      if (variant === 'stockTrendOnly') V.use.ema200 = false;
      if (variant === 'tf5') V.tf = 5;
      const res = [];
      for (const l of orb.S.legs.values()) {
        let past = W.hist.get(l.key); if (!past) continue;
        if (V.tf !== SET.tf) { try { const c = JSON.parse(fs.readFileSync(cacheFile('opt', l.securityId), 'utf8')); past = toTf(c.rows.map((r) => ({ ts: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] })), V.tf); } catch (_) { continue; } }
        const I = indicators(past, V);
        const stockPast = W.stockHist.get(l.sym) || [];
        const sI = stockPast.length ? TA.ema(stockPast.map((b) => b.c), 200) : [];
        const dayList = [...new Set(past.map((b) => b.day))].slice(-days);
        for (const d of dayList) {
          const idx = past.map((b, i) => (b.day === d ? i : -1)).filter((i) => i >= 0);
          if (!idx.length) continue;
          const first = past[idx[0]];
          if (first.t !== atIST(d, 9, 15)) continue;
          const orbBars = idx.filter((i) => past[i].t < atIST(d, 9, 18));
          const orbR = { h: Math.max(...orbBars.map((i) => past[i].h)), l: Math.min(...orbBars.map((i) => past[i].l)) };
          for (const i of idx) {
            const mc = minIST(past[i].t + V.tf * 60e3);
            if (mc < 9 * 60 + 21 || mc > 14 * 60 + 30) continue;
            let trend = null;
            const si = stockPast.findIndex((b) => b.t === past[i].t);
            if (si >= 0 && isNum(sI[si])) trend = l.type === 'CE' ? stockPast[si].c > sI[si] : stockPast[si].c < sI[si];
            const ck = checkBar(past, I, i, { orb: orbR, stockTrend: trend }, V);
            if (!ck.pass) continue;
            const entry = past[i].c, sl = Math.max(I.ema50[i], orbR.l); if (!(sl < entry)) break;
            const risk = entry - sl, t1 = entry + risk, x2 = 2 * entry;
            let trailSl = sl, kind = 'CLOSE', exit = null, t1Hit = false, mins = null;
            for (let k = i + 1; k < past.length && past[k].day === d; k++) {
              const b = past[k];
              if (minIST(b.t) >= SQ_MIN) { exit = b.c; kind = 'CLOSE'; break; }
              if (b.l <= trailSl) { exit = trailSl; kind = trailSl > sl ? 'TRAIL' : 'SL'; break; }
              if (b.h >= x2) { exit = x2; kind = '2X'; mins = (b.t - past[i].t) / 60e3; break; }
              if (b.h >= t1) t1Hit = true;
              if (I.stDir[k] === 'UP' && I.stLine[k] > trailSl) trailSl = I.stLine[k];
              exit = b.c;
            }
            if (exit === null) exit = entry;
            res.push({ day: d, type: l.type, tag: orb.tagOf(l), time: hmOf(past[i].t + V.tf * 60e3), kind, r: risk > 0 ? (exit - entry) / risk : 0, t1Hit, mins });
            break;                                   // one signal per contract per day
          }
        }
      }
      const agg = (a) => { const n = a.length; if (!n) return { n: 0 };
        const pc = (f) => r2((100 * a.filter(f).length) / n);
        const m2 = a.filter((x) => x.kind === '2X').map((x) => x.mins).sort((x, y) => x - y);
        return { n, t1Pct: pc((x) => x.t1Hit || x.kind === '2X'), x2Pct: pc((x) => x.kind === '2X'), slPct: pc((x) => x.kind === 'SL' || x.kind === 'TRAIL'), avgR: r2(a.reduce((s, x) => s + x.r, 0) / n), medianMinTo2x: m2.length ? m2[Math.floor(m2.length / 2)] : null }; };
      out.variants[variant] = { all: agg(res), CE: agg(res.filter((x) => x.type === 'CE')), PE: agg(res.filter((x) => x.type === 'PE')),
        byTag: Object.fromEntries(['ATM', 'ITM1', 'OTM1'].map((t) => [t, agg(res.filter((x) => x.tag === t))])),
        byTime: Object.fromEntries([['09:21-10:30', (x) => x.time <= '10:30'], ['10:30-12:30', (x) => x.time > '10:30' && x.time <= '12:30'], ['12:30-14:30', (x) => x.time > '12:30']].map(([k, f]) => [k, agg(res.filter(f))])),
        days: [...new Set(res.map((x) => x.day))].sort() };
    }
    return out;
  }

  /* ── routes ── */
  if (app && typeof app.get === 'function') {
    app.get('/api/orb-scanner/strategy', (_req, res) => {
      res.json({ ok: true, day: S.day, settings: SET, signals: S.signals.slice().sort((a, b) => b.at - a.at), near: S.near, lastEval: S.lastEval, evalMs: S.evalMs,
        warm: { contracts: orb.S.legs.size, warm: W.hist.size, stocksWarm: W.stockHist.size, queue: W.queue.length, done: W.done, failed: W.failed, source: W.source,
                rateHits: W.rateHits || 0, pausedSec: Math.max(0, Math.round(((W.pauseUntil || 0) - Date.now()) / 1000)), upstox: !!(up() && up().enabled && up().enabled()),
                startedAt: W.startedAt, finishedAt: W.finishedAt, lastError: W.lastError, etaMin: W.queue.length ? Math.ceil((W.queue.length * 1.2) / 60) : 0 },
        counts: { signals: S.signals.length, valid: S.signals.filter((g) => g.valid).length, stars: S.signals.filter((g) => g.star).length, confirmed: S.signals.filter((g) => g.confirm === 'confirmed').length },
        notes: ['Scanner only — not advice. 2X is a target, not a promise.', 'EMA200 needs 200 closed 3-min candles (~1.6 sessions); a contract with less history shows "—" and gets no signal.'] });
    });
    app.get('/api/orb-scanner/strategy/chart', (req, res) => {
      const l = orb.S.legs.get(String(req.query.key || '')); if (!l) return res.json({ ok: false, error: 'unknown contract' });
      const past = W.hist.get(l.key) || [], bars = past.concat(todayBars(l.cand, S.day || ymd(Date.now()), 3)); const I = indicators(bars, SET);
      const from = Math.max(0, bars.length - 250);
      res.json({ ok: true, key: l.key, symbol: l.sym, type: l.type, strike: l.strike, orb: l.orb, signal: S.byKey.get(l.key) || null,
        bars: bars.slice(from).map((b, k) => { const i = from + k; return [b.t, b.o, b.h, b.l, b.c, b.v, r2(I.ema9[i]), r2(I.ema21[i]), r2(I.ema50[i]), r2(I.ema200[i]), r2(I.stLine[i]), I.stDir[i]]; }) });
    });
    app.post('/api/orb-scanner/strategy/study', (req, res) => {
      if (!isLoopback(req)) return res.status(403).json({ ok: false, error: 'loopback only' });
      try { res.json({ ok: true, result: study({ days: Math.min(20, Math.max(1, Number((req.body || {}).days) || 10)) }) }); } catch (e) { res.json({ ok: false, error: e.message }); }
    });
    app.post('/api/orb-scanner/strategy/settings', (req, res) => {
      if (!isLoopback(req)) return res.status(403).json({ ok: false, error: 'loopback only' });
      const b = req.body || {}, next = JSON.parse(JSON.stringify(SET));
      const numIn = (k, lo, hi) => { if (b[k] === undefined) return true; const v = Number(b[k]); if (!(v >= lo && v <= hi)) return false; next[k] = v; return true; };
      if (!numIn('volX', 1, 10) || !numIn('spreadMaxPct', 0.1, 50) || !numIn('capital', 1000, 1e8) || !numIn('maxLots', 1, 50) || !numIn('stAtr', 2, 50) || !numIn('stFactor', 0.5, 10)) return res.json({ ok: false, error: 'a value is out of range' });
      for (const k of ['firstSignalHHMM', 'lastSignalHHMM']) if (b[k] !== undefined) { if (!/^(09|1[0-5]):[0-5]\d$/.test(String(b[k]))) return res.json({ ok: false, error: `${k} HH:MM` }); next[k] = String(b[k]); }
      if (b.use && typeof b.use === 'object') for (const k of Object.keys(DEFAULTS.use)) if (typeof b.use[k] === 'boolean') next.use[k] = b.use[k];
      Object.assign(SET, next);
      try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(setFile(), JSON.stringify(SET, null, 2)); } catch (e) { return res.json({ ok: false, error: e.message }); }
      res.json({ ok: true, settings: SET });
    });
  }
  return { S, W, SET, onClosed, tick, study, runJobs, warmOne, saveSignals, _internals: { toTf, indicators, checkBar, sizing, score } };
};
module.exports.toTf = toTf;
module.exports.checkBar = checkBar;
module.exports.indicators = indicators;
module.exports.DEFAULTS = DEFAULTS;
