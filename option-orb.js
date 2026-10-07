'use strict';
/**
 * option-orb — ORB on the OPTION PREMIUM of every F&O stock, live.
 *
 * Owner, 2026-09-29: "1260 stock strike price nu real time ORB scanner, with price update".
 * 210 F&O stocks × 6 contracts = 1260: for each stock the ATM, 1 ITM and 1 OTM strike, CE
 * and PE, current expiry (the next one on expiry day). Owner's choices (asked):
 *   strikes : ATM, 1 ITM, 1 OTM × CE+PE; when the stock moves a strike, the new ATM set is
 *             ADDED (old contracts keep their ORB and stay on the page)
 *   rule    : premium ORB High break = BUY — a 3-min candle of the PREMIUM closes above the
 *             premium's 09:15–09:18 high, with a volume spike. SL = premium ORB Low,
 *             target = 2R. One signal per contract per day.
 *   page    : a new tab on the ORB page.
 *
 * PRICES: one quote basket every 2 s through the host's quoteBatch — which is the Dhan
 * WebSocket feed (dhan-tick-feed.js, full mode with bid/ask and OI for options) and REST
 * only for what the feed has not sent. Nothing here asks Dhan more often than that.
 *
 * HONESTY
 *  - Candles are built from the 2-s quote samples (exact:false). The first candle's range is
 *    the exchange's own day high/low at 09:18 — for the first candle of the day that IS its
 *    range. Every signal is then re-read from Dhan's 1-minute candles in the background and
 *    marked "confirmed" or "cancelled" — never silently changed.
 *  - A contract added after 09:18 has no ORB until its exact candles are read ("ORB pending").
 *  - A missing price is null ("—" on the page), never 0. Paper/scanner only: no order code.
 */
const fs = require('fs');
const path = require('path');
const MC_ = (() => { try { return require('./market-calendar'); } catch (_) { return null; } })(); const isHol_ = (day) => !!(MC_ && MC_.isHoliday(day));   /* NSE holidays (config/market-holidays.json), 02-10-2026 */

const IST = 5.5 * 3600e3;
const OPEN_MIN = 9 * 60 + 15, ORB_END_MIN = 9 * 60 + 18, CLOSE_MIN = 15 * 60 + 30, SQ_MIN = 15 * 60 + 15;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const atIST = (day, hh, mm) => Date.parse(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
const hmOf = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const pos = (v) => { const n = num(v); return n !== null && n > 0 ? n : null; };
const r2 = (v) => (v === null || v === undefined ? null : Math.round(v * 100) / 100);

/* owner's defaults, 29-09-2026 ("badha default ok") */
/* 05-10-2026 (owner: "F&O STOCK PAR J MAIN FOCUS"): indices OFF by default — stock options only.
   Index data stays as context elsewhere (Index Option Chain page); switch back with settings { indices: true }. */
const DEFAULTS = { volX: 1.5, lastSignalHHMM: '14:30', spreadMaxPct: 5, capital: 25000, maxLots: 2, rollIfDaysLeft: 1, targetR: 2, indices: false };
const INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'];

module.exports = function mountOptionOrb(app, deps) {
  const dir = deps.dir;
  const universe = deps.universe;
  const quoteBatch = deps.quoteBatch || null;
  const lotOf = deps.lotOf || (() => null);
  const isLoopback = deps.isLoopback || (() => false);
  const banList = deps.banList || null;                    // async () => { ok, symbols }
  const eventToday = deps.eventToday || null;              // (sym, day) => true/false/null
  const listeners = [];                                    // strategy modules: (kind, payload) on every closed candle
  let _hist = deps.hist || null;
  const hist = () => { if (!_hist) { const H = require('./dhan-history'); _hist = new H({}); } return _hist; };
  const file = (n) => path.join(dir, n);
  const SET = { ...DEFAULTS };
  try { Object.assign(SET, JSON.parse(fs.readFileSync(file('option-orb-settings.json'), 'utf8'))); } catch (_) {}

  const S = { day: null, legs: new Map(), bySym: new Map(), stocks: new Map(), banned: new Set(), banAt: 0, signals: [], evaluated: new Set(), queue: [], notes: [],
              polls: 0, lastPollAt: null, lastError: null, quoteMisses: 0, exactReads: 0, exactFailed: 0, pickedAt: null };
  const keyOf = (sym, type, strike, expiry) => `${sym}|${type}|${strike}|${expiry}`;
  const lastSigMin = () => { const [h, m] = String(SET.lastSignalHHMM).split(':').map(Number); return h * 60 + m; };

  function resetDay(day) {
    S.day = day; S.legs.clear(); S.bySym.clear(); S.stocks.clear(); S.signals = []; S.evaluated = new Set(); S.queue = []; S.notes = [];
    S.polls = 0; S.lastPollAt = null; S.quoteMisses = 0; S.exactReads = 0; S.exactFailed = 0; S.pickedAt = null;
    load(day);
  }

  /* ── which contracts ── */
  function expiryFor(sym, day) {
    const ex = hist().expiries(sym).filter((e) => e >= day);
    if (!ex.length) return null;
    const daysLeft = (Date.parse(ex[0]) - Date.parse(day)) / 86400e3;
    return daysLeft < SET.rollIfDaysLeft && ex[1] ? ex[1] : ex[0];
  }
  function nearestIdx(strikes, spot) {
    let bi = -1, bd = Infinity;
    strikes.forEach((k, i) => { const d = Math.abs(k - spot); if (d < bd - 1e-9) { bd = d; bi = i; } });
    return bi;
  }
  /* the 3 strikes around the ATM, CE and PE; added if missing (never removed) */
  function ensureLegs(sym, spot, day, t) {
    const b = S.bySym.get(sym) || { sym, expiry: expiryFor(sym, day), atm: null, spot: null, err: null };
    S.bySym.set(sym, b);
    b.spot = spot;
    if (!b.expiry) { b.err = 'no listed expiry'; return; }
    const ks = hist().strikes(sym, b.expiry);
    if (!ks.length) { b.err = 'no strikes in the contract master'; return; }
    const i = nearestIdx(ks, spot);
    if (i < 0) return;
    const atm = ks[i];
    if (b.atm === atm) return;
    b.atm = atm; b.err = null;
    const mine = [...S.legs.values()].filter((l) => l.sym === sym).length;
    for (const k of [ks[i - 1], atm, ks[i + 1]]) {
      if (!Number.isFinite(k)) continue;
      for (const type of ['CE', 'PE']) {
        const key = keyOf(sym, type, k, b.expiry);
        if (S.legs.has(key)) continue;
        if (mine >= 18) { S.notes.push(`${sym}: over 18 contracts today — no more added`); return; }
        const r = hist().resolveOption(sym, { expiry: b.expiry, strike: k, type });
        if (!r) continue;
        const leg = { key, sym, type, strike: k, expiry: b.expiry, securityId: String(r.securityId), segment: r.segment, instrument: r.instrument,
                      lot: num(r.lot) || lotOf(sym) || null, addedAt: t, cand: new Map(), snap: null, cumPrev: minIST(t) < ORB_END_MIN ? 0 : null, orb: null,
                      ltp: null, prevClose: null, vol: null, oi: null, bid: null, ask: null, dayHigh: null, dayLow: null, at: null, sig: null, lastRatio: null };
        S.legs.set(key, leg);
        /* added after the first candle closed: its ORB has to come from Dhan's own candles */
        if (minIST(t) >= ORB_END_MIN) S.queue.push({ kind: 'orb', key });
      }
    }
  }
  function tagOf(l) {
    const b = S.bySym.get(l.sym); if (!b || b.atm === null) return '—';
    const ks = hist().strikes(l.sym, l.expiry); const d = ks.indexOf(l.strike) - ks.indexOf(b.atm);
    if (d === 0) return 'ATM';
    const itm = l.type === 'CE' ? d < 0 : d > 0;
    return `${itm ? 'ITM' : 'OTM'}${Math.abs(d)}`;
  }

  /* ── quotes → sampled 3-min candles ── */
  /* 2026-09-30 09:35: Dhan refused REST quotes (429, "may result in the user being
     blocked"). Both live feeds are read first; an option whose order book failed the sanity
     check is still taken for its PRICE (bid/ask then show "—" and the spread check says
     "no bid/ask"), and an id neither feed has a packet for (not traded) is asked over REST
     at most once a minute while a feed is live. With both feeds down, REST as before. */
  const restAt = new Map();
  async function quoteAll(seg, ids) {
    const out = {}; let rest = ids, anyLive = false;
    try { const D = require('./dhan-tick-feed').peek(); if (D) { anyLive = anyLive || D.live(); D.want(seg, rest); const r = D.take(seg, rest, { noDepth: true }); Object.assign(out, r.out); rest = r.need; } } catch (_) {}
    try { const U = require('./upstox-tick-feed').peek(); if (U && U.enabled()) { anyLive = anyLive || U.live(); if (rest.length) { U.want(seg, rest); const r = U.take(seg, rest, { noDepth: true }); Object.assign(out, r.out); rest = r.need; } } } catch (_) {}
    const t = Date.now(), ask = anyLive ? rest.filter((id) => !((restAt.get(`${seg}:${id}`) || 0) > t - 60e3)) : rest;
    for (const id of ask) restAt.set(`${seg}:${id}`, t);
    S.restAsked = (S.restAsked || 0) + ask.length;
    /* Dhan REST refusing (its lane resting after 429s): do not wait on it — the feeds'
       prices are used and the tick goes on. A REST error never aborts the tick either. */
    const lane = (() => { try { return require('./dhan-rate').stats().quote || null; } catch (_) { return null; } })();
    if (ask.length && !(lane && lane.restingForSec > 0)) {
      try { for (let i = 0; i < ask.length; i += 1000) Object.assign(out, (await quoteBatch(seg, ask.slice(i, i + 1000))) || {}); }
      catch (e) { S.restError = `${new Date().toISOString().slice(11, 19)} ${e.message.slice(0, 120)}`; }
    } else if (ask.length) S.restSkipped = (S.restSkipped || 0) + ask.length;
    return out;
  }
  function bucketStart(day, m) { return atIST(day, 9, 15) + Math.floor((m - OPEN_MIN) / 3) * 180e3; }
  function sample(l, q, t, day) {
    const ltp = pos(q.last_price); if (ltp === null) return;
    const cum = num(q.volume), dh = pos(q.ohlc && q.ohlc.high), dl = pos(q.ohlc && q.ohlc.low);
    l.ltp = ltp; l.vol = cum; l.oi = num(q.oi); l.at = t; l.dayHigh = dh; l.dayLow = dl;
    const d = q.depth || {};
    l.bid = pos(d.buy && d.buy[0] && d.buy[0].price); l.ask = pos(d.sell && d.sell[0] && d.sell[0].price);
    if (pos(q.ohlc && q.ohlc.close)) l.prevClose = pos(q.ohlc.close);
    const m = minIST(t); if (m < OPEN_MIN || m >= CLOSE_MIN) return;
    const start = bucketStart(day, m);
    const sn = l.snap;
    if (!sn || sn.start !== start) {
      if (sn) closeCandle(l, sn, day);
      l.snap = { start, o: ltp, h: ltp, l: ltp, c: ltp, cumLast: cum, dh, dl };
      return;
    }
    sn.c = ltp; sn.h = Math.max(sn.h, ltp); sn.l = Math.min(sn.l, ltp); sn.cumLast = cum; sn.dh = dh; sn.dl = dl;
  }
  function closeCandle(l, sn, day) {
    const first = sn.start === atIST(day, 9, 15);
    /* the first candle of the day: the exchange's day high/low IS its range */
    const h = first && sn.dh ? Math.max(sn.h, sn.dh) : sn.h, lo = first && sn.dl ? Math.min(sn.l, sn.dl) : sn.l;
    /* volume of a candle = day volume at its end − at the previous candle's end. A contract
       added (or restored) mid-session has no previous end: its first candle's volume is
       unknown (null), never the whole day's volume */
    const v = sn.cumLast !== null && l.cumPrev !== null && l.cumPrev !== undefined ? Math.max(0, sn.cumLast - l.cumPrev) : null;
    if (sn.cumLast !== null) l.cumPrev = sn.cumLast;
    const c = { t: sn.start, o: sn.o, h, l: lo, c: sn.c, v, exact: false };
    const had = l.cand.get(sn.start);
    if (!(had && had.exact)) l.cand.set(sn.start, c);
    if (first && !(l.orb && l.orb.exact)) l.orb = { h, l: lo, exact: false };
  }
  /* the underlying's own sampled 3-min candles (the strategy's EMA200 trend check) */
  function sampleStock(sym, q, t, day) {
    const ltp = pos(q.last_price); if (ltp === null) return;
    const m = minIST(t); if (m < OPEN_MIN || m >= CLOSE_MIN) return;
    const x = S.stocks.get(sym) || { sym, cand: new Map(), snap: null, cumPrev: m > OPEN_MIN ? null : 0 };
    S.stocks.set(sym, x);
    const start = bucketStart(day, m), cum = num(q.volume);
    if (!x.snap || x.snap.start !== start) {
      if (x.snap) closeStock(x, day);
      x.snap = { start, o: ltp, h: ltp, l: ltp, c: ltp, cumLast: cum, dh: pos(q.ohlc && q.ohlc.high), dl: pos(q.ohlc && q.ohlc.low) };
      return;
    }
    const sn = x.snap; sn.c = ltp; sn.h = Math.max(sn.h, ltp); sn.l = Math.min(sn.l, ltp); sn.cumLast = cum;
    sn.dh = pos(q.ohlc && q.ohlc.high); sn.dl = pos(q.ohlc && q.ohlc.low);
  }
  function closeStock(x, day) {
    const sn = x.snap, first = sn.start === atIST(day, 9, 15);
    const h = first && sn.dh ? Math.max(sn.h, sn.dh) : sn.h, lo = first && sn.dl ? Math.min(sn.l, sn.dl) : sn.l;
    const v = sn.cumLast !== null && x.cumPrev !== null ? Math.max(0, sn.cumLast - x.cumPrev) : null;
    if (sn.cumLast !== null) x.cumPrev = sn.cumLast;
    x.cand.set(sn.start, { t: sn.start, o: sn.o, h, l: lo, c: sn.c, v, exact: false });
    x.snap = null;
  }

  /* ── the rule ── */
  function evaluate(t0, day) {
    const tClose = t0 + 180e3, mClose = minIST(tClose);
    if (t0 === atIST(day, 9, 15)) return;                           // the ORB candle itself
    if (!(mClose > ORB_END_MIN && mClose <= lastSigMin())) return;
    for (const l of S.legs.values()) {
      const c = l.cand.get(t0);
      if (!c || !l.orb || l.sig) { continue; }
      const prior = [...l.cand.values()].filter((x) => x.t < t0 && x.v !== null);
      const avg = prior.length ? prior.reduce((s, x) => s + x.v, 0) / prior.length : null;
      const ratio = avg > 0 && c.v !== null ? r2(c.v / avg) : null;
      l.lastRatio = ratio;
      if (!(c.c > l.orb.h)) continue;
      if (!(ratio !== null && ratio >= SET.volX)) continue;
      const entry = r2(c.c), sl = r2(l.orb.l), risk = r2(entry - sl);
      if (!(risk > 0)) continue;
      const spread = l.bid && l.ask ? r2(((l.ask - l.bid) / ((l.ask + l.bid) / 2)) * 100) : null;
      const liq = spread === null ? 'no bid/ask' : spread > SET.spreadMaxPct ? `spread ${spread}%` : 'OK';
      const lots = l.lot && entry ? Math.max(0, Math.min(SET.maxLots, Math.floor(SET.capital / (entry * l.lot)))) : null;
      const sig = { key: l.key, symbol: l.sym, type: l.type, strike: l.strike, expiry: l.expiry, tag: tagOf(l), time: hmOf(tClose), at: tClose,
                    candle: `${hmOf(t0)}-${hmOf(tClose)}`, entry, orbHigh: l.orb.h, orbLow: l.orb.l, orbExact: l.orb.exact, sl, target: r2(entry + SET.targetR * risk),
                    risk, volRatio: ratio, candleVol: c.v, bid: l.bid, ask: l.ask, spreadPct: spread, liquidity: liq, oi: l.oi, lot: l.lot,
                    oneLot: l.lot ? r2(entry * l.lot) : null, lots, total: lots !== null && l.lot ? r2(lots * entry * l.lot) : null,
                    lossAtSl: lots !== null && l.lot ? r2(lots * risk * l.lot) : null, spot: (S.bySym.get(l.sym) || {}).spot ?? null,
                    liveAsk: l.ask, event: eventToday ? eventToday(l.sym, day) : null,
                    confirm: 'pending', outcome: null, seenAt: Date.now() };
      l.sig = sig; S.signals.push(sig);
      S.queue.unshift({ kind: 'confirm', key: l.key });           // confirmation first, before any ORB backfill
    }
  }
  /* 05-10-2026 (04-10 audit: 01-10 had 400 of 1,222 signals with NO outcome): every signal now ends with
     TARGET / SL / SQUARE_OFF from candles, or NO DATA with the reason — never blank after 15:15. */
  function outcomes(now = Date.now()) {
    const final = minIST(now) >= SQ_MIN;
    for (const g of S.signals) {
      if (g.outcome && g.outcome.kind !== 'OPEN') continue;
      const l = S.legs.get(g.key);
      if (!l) { if (final) g.outcome = { kind: 'NO DATA', why: 'contract no longer in today\'s list (restart or roll) — no candles after the signal' }; continue; }
      const later = [...l.cand.values()].filter((c) => c.t >= g.at && minIST(c.t) < SQ_MIN).sort((a, b) => a.t - b.t);
      let res = null;
      for (const c of later) {
        if (c.l <= g.sl) { res = { kind: 'SL', at: hmOf(c.t + 180e3), price: g.sl }; break; }
        if (c.h >= g.target) { res = { kind: 'TARGET', at: hmOf(c.t + 180e3), price: g.target }; break; }
      }
      if (!res && later.length) { const c = later[later.length - 1]; res = { kind: final ? 'SQUARE_OFF' : 'OPEN', at: hmOf(c.t + 180e3), price: c.c }; }
      if (res) { res.r = g.risk > 0 ? r2((res.price - g.entry) / g.risk) : null; res.note = 'from sampled candles'; }
      else if (final) res = { kind: 'NO DATA', why: 'no price for this contract after the signal (no trade, or the feed did not send it)' };
      g.outcome = res;
    }
  }

  /* ── Dhan's exact 1-minute candles, one read at a time in the background ── */
  function to3m(rows, day) {
    const by = new Map();
    for (const r of rows) {
      const m = minIST(r.ts); if (m < OPEN_MIN || m >= CLOSE_MIN || r.day !== day) continue;
      const s = bucketStart(day, m);
      const x = by.get(s);
      if (!x) { by.set(s, { t: s, o: r.open, h: r.high, l: r.low, c: r.close, v: r.volume || 0, exact: true, last: r.ts }); continue; }
      x.h = Math.max(x.h, r.high); x.l = Math.min(x.l, r.low); x.v += r.volume || 0;
      if (r.ts >= x.last) { x.c = r.close; x.last = r.ts; }
    }
    return by;
  }
  const EXACT_TIMEOUT_MS = Math.max(5e3, Number(process.env.OPTION_ORB_EXACT_TIMEOUT_MS || 60e3));
  async function exactRead(l, day) {
    /* a read stuck in a broker queue must not hold the whole confirm queue (seen 30-09: one
       read waited 30 min behind Dhan's refusals) — give up after a minute, retried later */
    let timer = null;
    const rows = await Promise.race([
      hist().intraday({ securityId: l.securityId, segment: l.segment, instrument: l.instrument || 'OPTSTK' }, { interval: '1', from: day, to: day }),
      new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error(`no answer in ${EXACT_TIMEOUT_MS / 1000} s (broker queue)`), { code: 'DHAN_RESTING' })), EXACT_TIMEOUT_MS); }),
    ]).finally(() => clearTimeout(timer));
    S.exactReads++;
    const by = to3m(rows, day);
    const c0 = by.get(atIST(day, 9, 15));
    /* a 1-min candle stamped 09:15 only exists if the contract traded in the first minute;
       the ORB is still the first 3-minute candle's range */
    if (c0) l.orb = { h: c0.h, l: c0.l, exact: true };
    return by;
  }
  let jobBusy = false;
  async function runQueue(day) {
    if (jobBusy || !S.queue.length || Date.now() < (S.queuePauseUntil || 0)) return;
    jobBusy = true;
    try {
      for (let n = 0; n < 5 && S.queue.length; n++) {
        const q = S.queue.shift(); const l = S.legs.get(q.key); if (!l) continue;
        try {
          const by = await exactRead(l, day);
          if (q.kind === 'confirm' && l.sig) {
            const g = l.sig, c = by.get(g.at - 180e3);
            if (!c) g.confirm = 'no exact candle yet';
            else {
              g.exactClose = c.c; g.exactOrbHigh = l.orb ? l.orb.h : null;
              g.confirm = l.orb && l.orb.exact && c.c > l.orb.h ? 'confirmed' : 'cancelled';
              if (g.confirm === 'cancelled') g.cancelWhy = `exact close ${c.c} vs ORB high ${l.orb ? l.orb.h : '—'}`;
            }
            if (g.confirm === 'no exact candle yet' && (q.tries || 0) < 3) S.queue.push({ ...q, tries: (q.tries || 0) + 1 });
          }
        } catch (e) {
          S.exactFailed++; S.lastError = `exact ${l.sym} ${l.strike}${l.type}: ${e.message}`;
          /* both brokers busy (Dhan refusing, Upstox budget used): keep the job, try again in 30 s */
          if (/DHAN_RATE|DHAN_RESTING|UPSTOX_BUDGET|UPSTOX_RATE/.test(String(e && e.code)) && (q.busyTries || 0) < 60) {
            S.queue.unshift({ ...q, busyTries: (q.busyTries || 0) + 1 }); S.queuePauseUntil = Date.now() + 30e3; break;
          }
        }
      }
    } finally { jobBusy = false; }
  }

  /* ── the loop ── */
  let busy = false;
  async function tick() {
    if (busy || !quoteBatch) return; busy = true;
    try {
      const t = Date.now(), day = ymd(t), m = minIST(t), wd = new Date(t + IST).getUTCDay();
      if (wd === 0 || wd === 6 || isHol_(day)) return;
      if (S.day !== day) resetDay(day);
      if (m < 8 * 60 || m >= CLOSE_MIN + 2) return;
      /* F&O ban list: a banned stock gets no new contracts (owner: 210 stocks minus ban) */
      if (banList && t - S.banAt > 30 * 60e3) {
        S.banAt = t;
        try { const b = await banList(); if (b && b.ok && Array.isArray(b.symbols)) S.banned = new Set(b.symbols.map((x) => String(x).toUpperCase())); }
        catch (e) { S.notes.push(`ban list: ${e.message}`); }
      }
      const list = (universe() || []).map((x) => String(x).toUpperCase()).filter((x) => !S.banned.has(x));
      if (SET.indices) for (const ix of INDICES) if (!list.includes(ix)) list.push(ix);
      /* spots: stocks (NSE_EQ, the same basket the ORB scanner reads) and indices (IDX_I) */
      const segIds = new Map(), back = {};
      for (const s of list) {
        const r = hist().resolve(s); if (!r) continue;
        if (!segIds.has(r.segment)) segIds.set(r.segment, []);
        segIds.get(r.segment).push(r.securityId); back[`${r.segment}:${r.securityId}`] = s;
      }
      const eq = {};
      for (const [seg, ids] of segIds) { const got = await quoteAll(seg, ids); for (const [id, q] of Object.entries(got)) eq[`${seg}:${id}`] = q; }
      for (const [k, q] of Object.entries(eq)) if (back[k]) sampleStock(back[k], q, t, day);
      /* strikes: a first pick from 08:00 on the last price (so the strategy's history
         warm-up can start early), then from 09:14 (pre-open price) re-checked every 30 s */
      if (m < SQ_MIN && (!S.pickedAt || t - S.pickedAt >= 30e3)) {
        S.pickedAt = t;
        const live = m >= 9 * 60 + 14;
        for (const [k, s] of Object.entries(back)) {
          if (!live && S.bySym.has(s) && S.bySym.get(s).atm !== null) continue;
          const sp = pos(eq[k] && eq[k].last_price); if (sp) ensureLegs(s, sp, day, t);
        }
      }
      if (m < OPEN_MIN || !S.legs.size) return;
      const legs = [...S.legs.values()];
      const bySeg = new Map();
      for (const l of legs) { if (!bySeg.has(l.segment)) bySeg.set(l.segment, []); bySeg.get(l.segment).push(l); }
      for (const [seg, ls] of bySeg) {
        const raw = await quoteAll(seg, ls.map((l) => l.securityId));
        for (const l of ls) { const q = raw[l.securityId]; if (!q) { S.quoteMisses++; continue; } sample(l, q, t, day); }
      }
      S.polls++; S.lastPollAt = new Date(t).toISOString();
      /* close candles of quiet contracts too (no new sample after the boundary) and evaluate */
      const lastClosed = bucketStart(day, Math.min(m, CLOSE_MIN)) - 180e3;
      for (let b = atIST(day, 9, 15); b <= lastClosed; b += 180e3) {
        if (S.evaluated.has(b) || t < b + 180e3 + 1500) continue;
        for (const l of legs) if (l.snap && l.snap.start === b) { closeCandle(l, l.snap, day); l.snap = null; }
        for (const x of S.stocks.values()) if (x.snap && x.snap.start === b) closeStock(x, day);
        evaluate(b, day); S.evaluated.add(b);
        for (const fn of listeners) { try { fn('closed', { t: b, day }); } catch (e) { S.lastError = `listener: ${e.message}`; } }
      }
      outcomes(t);
      runQueue(day).catch(() => {});
      if (!S.savedAt || t - S.savedAt > 60e3) { S.savedAt = t; save(); }
      S.lastError = null;
    } catch (e) { S.lastError = e.message; }
    finally { busy = false; }
  }
  const TICK_MS = Math.max(1000, Number(process.env.OPTION_ORB_TICK_MS || 2000));
  if (!deps.noTimer) setInterval(() => { tick(); }, TICK_MS);

  /* ── a restart on the same day keeps the contracts, their ORB and the signals ── */
  function save() {
    if (!dir || !S.day) return;
    try {
      fs.mkdirSync(dir, { recursive: true });
      const legs = [...S.legs.values()].map((l) => ({ key: l.key, sym: l.sym, type: l.type, strike: l.strike, expiry: l.expiry, securityId: l.securityId, segment: l.segment,
        instrument: l.instrument, lot: l.lot, addedAt: l.addedAt, orb: l.orb, sig: !!l.sig }));
      const syms = [...S.bySym.values()].map((b) => ({ sym: b.sym, expiry: b.expiry, atm: b.atm }));
      fs.writeFileSync(file(`option-orb-${S.day}.json`), JSON.stringify({ day: S.day, savedAt: new Date().toISOString(), legs, syms, signals: S.signals, evaluated: [...S.evaluated] }));
    } catch (e) { S.lastError = `save: ${e.message}`; }
  }
  function load(day) {
    try {
      const j = JSON.parse(fs.readFileSync(file(`option-orb-${day}.json`), 'utf8'));
      for (const b of j.syms || []) S.bySym.set(b.sym, { sym: b.sym, expiry: b.expiry, atm: b.atm, spot: null, err: null });
      for (const x of j.legs || []) S.legs.set(x.key, { ...x, cand: new Map(), snap: null, cumPrev: null, ltp: null, vol: null, oi: null, bid: null, ask: null, dayHigh: null, dayLow: null, at: null, sig: null, lastRatio: null });
      S.signals = j.signals || [];
      for (const g of S.signals) { const l = S.legs.get(g.key); if (l) l.sig = g; }
      /* candles before the restart are gone (they were samples): later candles only */
      S.evaluated = new Set(j.evaluated || []);
      /* volume per candle restarts from the current day volume: the first candle after a
         restart has no honest volume, so it is never used for a signal */
      /* 2026-09-30: a restart used to forget which signals still waited for Dhan's exact
         candle — 437 stayed "pending" for good. They are asked again now, confirms first. */
      let again = 0;
      for (const g of S.signals) if ((g.confirm === 'pending' || g.confirm === 'no exact candle yet') && S.legs.has(g.key)) { S.queue.push({ kind: 'confirm', key: g.key }); again++; }
      if (again) S.notes.push(`${again} unconfirmed signals queued again for the exact-candle check`);
      S.notes.push(`restored ${S.legs.size} contracts and ${S.signals.length} signals from ${j.savedAt}`);
      S.restored = true;
    } catch (_) {}
  }

  /* ── routes ── */
  function view(opts = {}) {
    const t = Date.now();
    const rows = [];
    for (const l of S.legs.values()) {
      const where = l.orb && l.ltp ? (l.ltp > l.orb.h ? 'above' : l.ltp < l.orb.l ? 'below' : 'inside') : null;
      const dist = l.orb && l.ltp ? r2(((l.ltp - l.orb.h) / l.orb.h) * 100) : null;
      rows.push([l.sym, l.type, l.strike, tagOf(l), l.expiry, l.ltp, l.prevClose && l.ltp ? r2(((l.ltp - l.prevClose) / l.prevClose) * 100) : null,
        l.orb ? l.orb.h : null, l.orb ? l.orb.l : null, l.orb ? (l.orb.exact ? 1 : 0) : null, where, dist, l.vol, l.lastRatio, l.bid, l.ask, l.oi,
        l.sig ? l.sig.time : null, l.lot, l.at ? Math.round((t - l.at) / 1000) : null]);
    }
    const F = (() => { try { const f = require('./dhan-tick-feed').peek(); return f ? f.status() : null; } catch (_) { return null; } })();
    return { ok: true, day: S.day, at: new Date(t).toISOString(), settings: SET,
      cols: ['symbol', 'type', 'strike', 'tag', 'expiry', 'ltp', 'chgPct', 'orbHigh', 'orbLow', 'orbExact', 'where', 'distPct', 'volume', 'volRatio', 'bid', 'ask', 'oi', 'signal', 'lot', 'ageSec'],
      rows, signals: S.signals, counts: { stocks: S.bySym.size, contracts: S.legs.size, priced: rows.filter((r) => r[5] !== null).length,
        withOrb: rows.filter((r) => r[7] !== null).length, above: rows.filter((r) => r[10] === 'above').length, signals: S.signals.length },
      live: { polls: S.polls, lastPollAt: S.lastPollAt, lastError: S.lastError, quoteMisses: S.quoteMisses, exactReads: S.exactReads, exactFailed: S.exactFailed, queue: S.queue.length, restAsked: S.restAsked || 0, restSkipped: S.restSkipped || 0, restError: S.restError || null },
      feed: F ? { live: F.live, withData: F.withData, subscribed: F.subscribed, fellBack: F.fellBack } : null,
      errors: [...S.bySym.values()].filter((b) => b.err).map((b) => `${b.sym}: ${b.err}`), notes: S.notes.slice(-10) };
  }
  if (app && typeof app.get === 'function') {
    app.get('/api/orb-scanner/options', (req, res) => {
      const day = String(req.query.day || '');
      if (day && day !== S.day) {
        try { const j = JSON.parse(fs.readFileSync(file(`option-orb-${day}.json`), 'utf8')); return res.json({ ok: true, day, saved: true, signals: j.signals || [], rows: [], cols: [], counts: { signals: (j.signals || []).length }, settings: SET }); }
        catch (_) { return res.json({ ok: false, error: `no saved option ORB for ${day}` }); }
      }
      res.json(view());
    });
    app.post('/api/orb-scanner/options/settings', (req, res) => {
      if (!isLoopback(req)) return res.status(403).json({ ok: false, error: 'loopback only' });
      const b = req.body || {};
      const next = { ...SET };
      if (b.volX !== undefined) { const v = Number(b.volX); if (!(v >= 1 && v <= 10)) return res.json({ ok: false, error: 'volX 1..10' }); next.volX = v; }
      if (b.spreadMaxPct !== undefined) { const v = Number(b.spreadMaxPct); if (!(v > 0 && v <= 50)) return res.json({ ok: false, error: 'spreadMaxPct 0..50' }); next.spreadMaxPct = v; }
      if (b.capital !== undefined) { const v = Number(b.capital); if (!(v > 0)) return res.json({ ok: false, error: 'capital > 0' }); next.capital = v; }
      if (b.lastSignalHHMM !== undefined) { if (!/^(09|1[0-5]):[0-5]\d$/.test(String(b.lastSignalHHMM))) return res.json({ ok: false, error: 'lastSignalHHMM HH:MM' }); next.lastSignalHHMM = String(b.lastSignalHHMM); }
      Object.assign(SET, next);
      try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file('option-orb-settings.json'), JSON.stringify(SET, null, 2)); } catch (e) { return res.json({ ok: false, error: e.message }); }
      res.json({ ok: true, settings: SET });
    });
  }
  return { tick, S, SET, view, evaluate, closeCandle, runQueue, hist, tagOf, onCandle: (fn) => listeners.push(fn), bucketStart, INDICES, outcomes };
};
