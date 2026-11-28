'use strict';
/**
 * ema-cross — EMA 9 / 21 / 50 "fresh alignment" alert on 5-min candles, for the 210 F&O
 * stocks AND the 2940 option contracts of the owner's Upstox watchlists 01–16.
 *
 * Owner, 2026-09-29: "EMA 9-21-50 cross thay teni alert male?" — choices (asked):
 *   timeframe : 5 min
 *   rule      : BUY alert when, on a CLOSED 5-min candle,
 *                 EMA9 > EMA21  AND  EMA21 > EMA50  AND  close > EMA50
 *               becomes true and was false on the candle before (a NEW alignment:
 *               9 crossing 21 with both above 50, or 21 crossing 50, or price crossing 50).
 *   what      : both — the 210 stocks (spot) and the 2940 contracts
 *               (config/ema-cross-watchlist.json, built from the Upstox watchlists)
 *   where     : the scanner page only (tab "EMA Cross 5m", beep).
 *
 * PRICES: the host's quoteBatch (Dhan WebSocket feed first, REST only for what the feed
 * has not sent) every 3 s. Candles are built from those samples; EMAs use CLOSES only, so a
 * candle's open/high/low sampled late does not change the rule.
 * A 5-min bucket with no trade (day volume unchanged) makes NO candle — the same as Dhan's
 * own candles and the chart, which skip untraded minutes.
 *
 * HISTORY: EMA50 needs history, so each instrument's last 3 sessions of 1-minute candles are
 * read once (one Dhan request each, cached on disk in the SAME files option-strategy uses —
 * a contract both need is read once). Started after 09:15, the same request also brings
 * today's candles so far. Fewer than MIN_BARS candles → "short history", no alert (never a
 * guess). A poll gap longer than 2 minutes during the session → today is re-read for all.
 *
 * FINAL CANDLES ONLY (T77, 2026-10-12 — docs/198 no-repaint protocol; Phase 2 verify of 10-12: 25 of 124 stock
 * alerts had fired on a sampled close that the exchange candle did not have, 18 with the EMA 9/21 order the other way):
 *   · the candles built here from quote samples are PROVISIONAL (exact:false). They drive the page, the fast
 *     (NOT CONFIRMED) alert and ema-x — never an alert. A cross seen on one is only counted (final.heldProvisional).
 *   · a STOCK's cross is decided on the EMA scanner's FINAL 5-min bar (the scanner's candles.js finalAt: exchange
 *     1-min minutes, closed + finalize lag, finality() — the scanner's own door, read through the scanner
 *     module's peek(); no second candle implementation, no extra broker read). Buckets are decided
 *     in order, once; WAIT (with the scanner's reason) until FINAL. The alert is stamped with the candle CLOSE time.
 *   · a decided bucket is FROZEN: a later sample / refill / revision for it is not applied and is logged as
 *     LATE_TICK in ema-cross-late-ticks-<day>.jsonl (with the alerts it would have touched). An alert, once
 *     emitted, is never re-fired, moved or flipped (one stock alert per stock per bucket, write-once ids).
 *   · CONTRACTS: no exchange 1-minute source intraday (2,940 contracts) → their sampled candles never alert
 *     (WAIT "CANDLE NOT FINAL"); only exchange candles read after a late start (history) can.
 *   · buckets that closed before this process went live are decided as history (no stock alert, never late-fired).
 *
 * Scanner only: no order code. A missing number is null ("—"), never 0. No message channel (Telegram removed, A16).
 */
const fs = require('fs');
const path = require('path');
const TA = require('./ta');
const WSB = require('./ema-scanner/ws-bars');   /* T83/T84: latency summary + the WebSocket router (peek) */
const MC_ = (() => { try { return require('./market-calendar'); } catch (_) { return null; } })(); const isHol_ = (day) => !!(MC_ && MC_.isHoliday(day));   /* NSE holidays (config/market-holidays.json), 02-10-2026 */

const IST = 5.5 * 3600e3;
const OPEN_MIN = 9 * 60 + 15, CLOSE_MIN = 15 * 60 + 30;
const TF = 5, TF_MS = TF * 60e3, MIN_BARS = 100, WARM_SESSIONS = 3;
/* T77: no exchange equity minute after 15:14 (dhan-history) — a stock bucket ending after 15:15 is never FINAL */
const EQ_END_MIN = 15 * 60 + 15, TICK_SIZE = 0.05;
/* T77: the EMA scanner's finalize lag (its config's candles.finalizeLagSec, 5 s) — one number for both */
const SCANNER_LAG_MS = (() => { try { return require('./ema-scanner/config.js').load().candles.finalizeLagSec * 1000; } catch (e) { console.error('[ema-cross] scanner config:', e.message, '— finalize lag 5 s'); return 5000; } })();
/* Dhan answers 429 when the ACCOUNT reads candles too fast (every module shares it):
   stop reading for RATE_PAUSE_MS, put the instrument back in the queue, never count it failed */
const RATE_PAUSE_MS = 120e3;
const isRate = (e) => (e && e.code === 'DHAN_RESTING') || /429|rate limit|too many requests/i.test(String(e && e.message));
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const atIST = (day, hh, mm) => Date.parse(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
const hmOf = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const pos = (v) => { const n = num(v); return n !== null && n > 0 ? n : null; };
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const plusDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const bucketOf = (day, m) => atIST(day, 9, 15) + Math.floor((m - OPEN_MIN) / TF) * TF_MS;

/* 1-min rows → 5-min candles (IST session only), oldest first */
function to5m(rows) {
  const by = new Map();
  for (const r of rows) {
    const m = minIST(r.ts); if (m < OPEN_MIN || m >= CLOSE_MIN) continue;
    const day = ymd(r.ts), s = bucketOf(day, m);
    const x = by.get(s);
    const vv = Number.isFinite(r.volume) ? r.volume : null;
    if (!x) { by.set(s, { t: s, o: r.open, h: r.high, l: r.low, c: r.close, v: vv, last: r.ts, day }); continue; }
    x.h = Math.max(x.h, r.high); x.l = Math.min(x.l, r.low); if (vv !== null) x.v = (x.v || 0) + vv;
    if (r.ts >= x.last) { x.c = r.close; x.last = r.ts; }
  }
  return [...by.values()].sort((a, b) => a.t - b.t);
}
/* the three parts of the rule on one bar; null when an EMA is not there yet */
function parts(c, e9, e21, e50) {
  if (![c, e9, e21, e50].every(isNum)) return null;
  return { x921: e9 > e21, x2150: e21 > e50, p50: c > e50 };
}
const aligned = (p) => (p ? p.x921 && p.x2150 && p.p50 : null);
/* 05-10-2026 (04-10 audit: 1,373 alerts in one day, BUY only): the bearish mirror, for STOCK alerts only */
function partsDown(c, e9, e21, e50) {
  if (![c, e9, e21, e50].every(isNum)) return null;
  return { x921: e9 < e21, x2150: e21 < e50, p50: c < e50 };
}
/* STOCK ALERTS (owner's "START", 05-10-2026) — a rule, not a backtest:
   one alert per STOCK per side per cooldownMin, only between fromMin and toMin, bullish (CALL side) and bearish
   (PUT side) alignment of the stock's own 5-min EMA 9/21/50. Score 1–10: 5 + 2 if the candle's volume ≥ volX × the
   average of the 20 before + 1 if 2+ of its same-side contracts are aligned + 1 if the day's move agrees.
   CALL / PUT at 7+, else WAIT. Page only: Telegram was REMOVED by the owner (2026-09-14, A16 2026-10-12) — no message
   is sent from here and no row carries a message field (T77). deps.notify is ignored.
   The contract alignments stay in the raw list (counts, page filter) but no longer alert one by one. */
const SA_DEFAULTS = { cooldownMin: 60, fromMin: 9 * 60 + 30, toMin: 15 * 60, volX: 1.5, earlyAlert: true, earlyBufferPct: 0.05, earlyTicks: 2,
                      writerTrap: true, wallBufferPct: 0.2, oiDropPct: 5 };
/* OI / WRITER TRAP (owner, 05-10-2026: "TRAPING … bot ma add karvanu", both kinds chosen) — a rule, NOT a backtest
   (no intraday OI history exists to measure it; the move after every one is recorded from today):
   the CALL wall = the stock's CE strike (of its 7 in the watchlist) with the most OI at the open. A 5-min close above
   that strike (by wallBufferPct) while that CE's OI has FALLEN ≥ oiDropPct since the open = CALL WRITERS TRAPPED
   (they are buying back → short-covering push up → CALL side). Mirror for the PUT wall = PUT WRITERS TRAPPED → PUT side.
   Once per stock per side per day. Score 6 + 1 OI fall ≥ 10 % + 1 candle volume ≥ volX × + 1 the day's move agrees.
   DEEP RESEARCH (05-10-2026, 554 days of NSE bhavcopy, 16,186 wall breaks): the day a stock closed beyond its previous
   day's biggest-OI CE / PE strike while that OI fell ≥ 5 %, the NEXT day moved on in that direction only 50 % (CE) /
   47 % (PE) of the time — no edge. Intraday it cannot be measured (no intraday OI history), so it stays a WATCH:
   side always WAIT and page only, until the live record (+15 / +30 / +60 min) shows otherwise. */
/* FAST ALERT (05-10-2026, owner chose it): the price at which the FORMING 5-min candle would complete the alignment.
   With k = 2/(n+1) and the EMAs of the last closed candle, EMA_n(c) = k·c + (1−k)·e_n, so
     EMA9 > EMA21  ⇔ c > ((1−k21)·e21 − (1−k9)·e9) / (k9 − k21)
     EMA21 > EMA50 ⇔ c > ((1−k50)·e50 − (1−k21)·e21) / (k21 − k50)
     close > EMA50 ⇔ c > e50
   all three are "c above a line": bullish trigger = the highest, bearish (mirror) = the lowest. Exact, no guessing. */
const K9 = 2 / 10, K21 = 2 / 22, K50 = 2 / 51;
function triggers(e9, e21, e50) {
  if (![e9, e21, e50].every(isNum)) return null;
  const c1 = ((1 - K21) * e21 - (1 - K9) * e9) / (K9 - K21), c2 = ((1 - K50) * e50 - (1 - K21) * e21) / (K21 - K50);
  return { up: Math.max(c1, c2, e50), down: Math.min(c1, c2, e50), c1, c2, c3: e50 };
}
const r1 = (v) => (isNum(v) ? Math.round(v * 10) / 10 : null);
/* every NEW alignment in a series of closes (index i where it is true and i-1 is false) */
function crossings(closes) {
  const e9 = TA.ema(closes, 9), e21 = TA.ema(closes, 21), e50 = TA.ema(closes, 50);
  const out = [];
  for (let i = 1; i < closes.length; i++) {
    const a = parts(closes[i], e9[i], e21[i], e50[i]), b = parts(closes[i - 1], e9[i - 1], e21[i - 1], e50[i - 1]);
    if (aligned(a) === true && aligned(b) === false) out.push({ i, what: ['x921', 'x2150', 'p50'].filter((k) => !b[k]), ema9: e9[i], ema21: e21[i], ema50: e50[i] });
  }
  return { out, e9, e21, e50 };
}
const WHAT = { x921: 'EMA9 × 21', x2150: 'EMA21 × 50', p50: 'price × 50' };

module.exports = function mountEmaCross(app, deps) {
  const dir = deps.dir;
  const quoteBatch = deps.quoteBatch || null;
  const isLoopback = deps.isLoopback || (() => false);
  const hist = () => (deps.hist ? deps.hist : deps.orb.hist());
  const exchangeSession = t => WSB.sessionAt(t, { _derived: { openMin: OPEN_MIN, closeMin: CLOSE_MIN, equityEndMin: 915, tzOffsetMs: IST } }, MC_);
  const cfgFile = deps.cfgFile || path.join(__dirname, 'config', 'ema-cross-watchlist.json');
  const warmDir = path.join(dir, 'warm');
  const file = (n) => path.join(dir, n);

  const SAC = { ...SA_DEFAULTS, ...(deps.stockAlert || {}) };
  /* T77: the finalize lag (the scanner's), and where a STOCK's FINAL 5-min bar comes from — the mounted EMA scanner
     (production) or a test's / replay's fake { finalAt(symbol, tf, barT, nowMs) } with the same answers */
  const lagMs = isNum(deps.finalizeLagMs) ? deps.finalizeLagMs : SCANNER_LAG_MS;
  const finalSource = () => {
    if (deps.finalSource !== undefined) return deps.finalSource;
    try { const m = require('./ema-scanner'); return typeof m.peek === 'function' ? m.peek() : null; } catch (e) { S.final.sourceError = e.message; return null; }
  };
  const newFinal = () => ({ decided: 0, noTrade: 0, gap: 0, waits: {}, heldProvisional: 0, provisional: 0, provisionalCloseOff: 0, provisionalCrossDiffers: 0, lateTicks: 0, history: 0, examples: [], sourceError: null,
    bySrc: { ws: 0, rest: 0 }, decideLatMs: [] });
  const S = { writerTraps: [], wtDone: new Set(), early: [], stockAlerts: [], saLast: new Map(), saSkipped: {}, saBuckets: new Set(), day: null, items: new Map(), alerts: [], alertIds: new Set(), unresolved: [], notes: [], cfg: null,
              polls: 0, lastPollAt: null, lastPollMs: null, lastError: null, closed: new Set(), lastEval: null, evalMs: null, alignedNow: 0, final: newFinal(), lateSeen: new Set(), liveSince: null };
  const W = { queue: [], qmap: new Map(), done: 0, failed: 0, running: false, startedAt: null, finishedAt: null, lastError: null, cache: 0, reads: 0 };

  function loadCfg() {
    try { S.cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); }
    catch (e) { S.cfg = null; S.notes.push(`watchlist file: ${e.message}`); }
    return S.cfg;
  }
  /* 2026-10-09 (docs/203): the strike ladder is re-centred on the last price before every session and rolls to the
     next expiry by itself (blast-ladder.js). ensure() runs before the file is read at the start of a session, and in
     the evening (so the next session's new contracts are in the night's history read). Off in tests (they pass
     cfgFile / noTimer) unless a test hands one in as deps.ladder. */
  const ladder = deps.ladder !== undefined ? deps.ladder
    : (!deps.cfgFile && !deps.noTimer ? (() => { try { return require('./blast-ladder').create({ cfgFile }); } catch (e) { console.error('[ema-cross] blast-ladder:', e.message); return null; } })() : null);
  const livePrice = (sym) => { const it = S.items.get('S:' + sym); return it && isNum(it.ltp) && isNum(it.at) ? { p: it.ltp, at: it.at } : null; };
  function ensureLadder() {
    if (!ladder) return null;
    let r = null;
    try { r = ladder.ensure({ live: livePrice }); } catch (e) { r = { ok: false, error: e.message }; }
    S.ladder = r;
    if (r && r.error) S.notes.push(`strike ladder not rebuilt: ${r.error}`);
    else if (r && r.built) S.notes.push(`strike ladder re-centred for ${r.target}: ${r.contracts} contracts, ${r.changed} stocks moved, ${r.expiry} expiry${r.rolledFrom ? ` (rolled from ${r.rolledFrom})` : ''}`);
    return r;
  }
  /* ── the instruments: every stock once, and its 14 contracts ── */
  function itemsOf(cfg, day, into, unresolved) {
    for (const L of cfg.lists || []) for (const st of L.stocks || []) {
      const sym = String(st.symbol).toUpperCase();
      const r = hist().resolve(sym);
      if (!r) unresolved.push(`${sym} (stock)`);
      else into.set('S:' + sym, mk({ key: 'S:' + sym, kind: 'STOCK', sym, list: L.list, securityId: String(r.securityId), segment: r.segment, instrument: r.segment === 'IDX_I' ? 'INDEX' : 'EQUITY' }));
      if (cfg.expiry && cfg.expiry < day) continue;
      for (const k of st.strikes || []) for (const type of ['CE', 'PE']) {
        const o = hist().resolveOption(sym, { expiry: cfg.expiry, strike: k, type });
        if (!o) { unresolved.push(`${sym} ${k} ${type}`); continue; }
        const key = `${sym}|${type}|${k}|${cfg.expiry}`;
        into.set(key, mk({ key, kind: type, sym, list: L.list, type, strike: k, expiry: cfg.expiry, securityId: String(o.securityId), segment: o.segment, instrument: o.instrument || 'OPTSTK' }));
      }
    }
    return into;
  }
  function build(day) {
    ensureLadder();                                   // before the items are cleared: it may use their last prices
    S.items.clear(); S.unresolved = [];
    const cfg = loadCfg(); if (!cfg) return;
    if (cfg.expiry && cfg.expiry < day) S.notes.push(`the contracts expired on ${cfg.expiry} — rebuild config/ema-cross-watchlist.json for the next expiry (stocks still run)`);
    itemsOf(cfg, day, S.items, S.unresolved);
  }
  function mk(x) {
    return { ...x, past: null, short: false, cand: new Map(), snap: null, cumEnd: null, ltp: null, prevClose: null, at: null, liveFrom: null,
             todayRead: false, warming: false, warmFails: 0, state: null, lastAlertAt: null, e9: null, e21: null, e50: null, decidedT: null, wait: null, provX: null };
  }

  /* ── warm-up: past sessions (shared disk cache) + today when started late ── */
  const pastFrom = (day) => { let d = day, n = 0; while (n < WARM_SESSIONS) { d = plusDays(d, -1); const w = new Date(d + 'T00:00:00Z').getUTCDay(); if (w !== 0 && w !== 6 && !isHol_(d)) n++; } return d; };
  const cacheFile = (it) => path.join(warmDir, `${it.kind === 'STOCK' ? 'stock' : 'opt'}-${it.securityId}.json`);
  async function warmOne(it, day, needToday) {
    const f = cacheFile(it); let c = null;
    try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}
    const yesterday = plusDays(day, -1);
    let rows = c && Array.isArray(c.rows) ? c.rows.map((r) => ({ ts: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] })) : [];
    const fresh = c && c.lastDay >= yesterday;
    let today = [];
    if (fresh && !needToday) W.cache++;
    else {
      const from = fresh ? day : c && c.lastDay ? plusDays(c.lastDay, 1) : pastFrom(day);
      const to = needToday ? day : yesterday;
      const got = await hist().intraday({ securityId: it.securityId, segment: it.segment, instrument: it.instrument }, { interval: '1', from, to });
      W.reads++;
      today = got.filter((r) => ymd(r.ts) === day);
      if (!fresh) {
        rows = rows.concat(got.filter((r) => ymd(r.ts) < day));
        const keepFrom = Date.parse(pastFrom(day) + 'T00:00:00Z');
        rows = rows.filter((r) => r.ts >= keepFrom).sort((a, b) => a.ts - b.ts);
        try { fs.mkdirSync(warmDir, { recursive: true }); const tmp = f + '.' + process.pid + '.tmp';
          fs.writeFileSync(tmp, JSON.stringify({ v: 1, lastDay: yesterday, rows: rows.map((r) => [r.ts, r.open, r.high, r.low, r.close, r.volume]) })); fs.renameSync(tmp, f); } catch (_) {}
      }
    }
    it.past = to5m(rows.filter((r) => ymd(r.ts) < day));
    if (needToday) applyToday(it, today, day);
  }
  /* the exchange's exact candles for every bucket that has fully closed; the live samples
     keep the bucket in progress */
  function applyToday(it, today, day) {
    const now = Date.now();
    /* closed + the scanner's finalize lag (T77); a bucket already decided FINAL is frozen (LATE_TICK if it differs) */
    for (const b of to5m(today)) if (b.t + TF_MS + lagMs <= now) {
      const nb = { t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? null, exact: true, provider: 'exchange-candle' };
      if (!frozen(it, nb, 'REFILL_AFTER_FINAL')) it.cand.set(b.t, nb);
    }
    it.todayRead = true;
    replayToday(it, day);
  }
  function pastFromCache(it, day) {
    try {
      const c = JSON.parse(fs.readFileSync(cacheFile(it), 'utf8'));
      /* the cache must hold the previous SESSION (Friday for a Monday, the day before a holiday) */
      let prev = plusDays(day, -1); while ([0, 6].includes(new Date(prev + 'T00:00:00Z').getUTCDay()) || isHol_(prev)) prev = plusDays(prev, -1);
      if (!(c && c.lastDay >= prev && Array.isArray(c.rows))) return false;
      it.past = to5m(c.rows.map((r) => ({ ts: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] })).filter((r) => ymd(r.ts) < day));
      return true;
    } catch (_) { return false; }
  }
  /* TODAY's candles from Upstox (its own account budget) for a late start / restart — the
     Dhan chart lane is about one request a second and was answering 429 */
  async function upTodayLoop(day) {
    if (W.upRunning || Date.now() < (W.upPause || 0)) return;
    const U = upstox(); if (!U || typeof U.intradayToday !== 'function') return;
    /* leave 40% of Upstox's budget for the ORB/strategy confirms (they need it while Dhan refuses) */
    try { const st = U.status(); if (st.used30m >= 0.6 * st.budget30m) { W.upPause = Date.now() + 60e3; return; } } catch (e) { W.lastError = `upstox budget status: ${e.message}`; }
    W.upRunning = true;
    try {
      for (let n = 0; n < 200 && S.day === day; n++) {
        const i = W.queue.findIndex((q) => q.today && !q.noUp); if (i < 0) break;
        const q = W.queue.splice(i, 1)[0]; W.qmap.delete(q.key);
        const it = S.items.get(q.key); if (!it) continue;
        if (!it.past && !pastFromCache(it, day)) {
          /* no past candles on disk: Dhan must read them (with today when still needed) */
          if (q.upOnlyRefill) { q.upOnlyRefill = false; q.today = !it.todayRead; } else q.noUp = true;
          W.queue.push(q); W.qmap.set(q.key, q); continue;
        }
        try { const st = U.status(); if (st.used30m >= 0.6 * st.budget30m) { W.queue.unshift(q); W.qmap.set(q.key, q); W.upPause = Date.now() + 60e3; break; } } catch (e) { W.lastError = `upstox budget status: ${e.message}`; }
        it.warming = true;
        try {
          const desc = it.kind === 'STOCK' ? { kind: 'equity', symbol: it.sym } : { kind: 'option', symbol: it.sym, expiry: it.expiry, strike: it.strike, type: it.type };
          applyToday(it, await U.intradayToday(desc), day); W.upToday = (W.upToday || 0) + 1;
        } catch (e) {
          const code = e && e.code;
          if (code === 'UPSTOX_RATE' || code === 'UPSTOX_BUDGET') { W.upPause = Date.now() + (code === 'UPSTOX_BUDGET' ? 60e3 : 120e3); W.queue.unshift(q); W.qmap.set(q.key, q); break; }
          if (!q.upOnlyRefill) { q.noUp = true; W.queue.push(q); W.qmap.set(q.key, q); }   // a refill Upstox cannot do is dropped (the restored candles stand)
          W.lastError = `upstox today ${it.sym}: ${e.message}`;
        } finally { it.warming = false; }
      }
    } finally { W.upRunning = false; }
  }
  async function warmLoop(day) {
    if (W.running || Date.now() < (W.pauseUntil || 0)) return; W.running = true;
    try {
      while (W.queue.length && S.day === day) {
        /* Dhan and Upstox both read today's candles (in parallel, one shared queue); only a
           refill after a restart is left to Upstox (the restored candles already stand) */
        const qi = W.queue.findIndex((x) => !x.upOnlyRefill); if (qi < 0) break;
        const q = W.queue.splice(qi, 1)[0]; W.qmap.delete(q.key); const it = S.items.get(q.key); if (!it) continue;
        if (!W.startedAt) W.startedAt = new Date().toISOString();
        it.warming = true;
        try { await warmOne(it, day, q.today); W.done++; }
        catch (e) {
          if (isRate(e)) { W.rateHits = (W.rateHits || 0) + 1; W.pauseUntil = Date.now() + RATE_PAUSE_MS; W.lastError = `Dhan rate limit — paused 2 min (${it.sym})`; it.warming = false; want(it, q.today); break; }
          W.failed++; it.warmFails = (it.warmFails || 0) + 1; W.lastError = `${it.sym}${it.type ? ' ' + it.strike + it.type : ''}: ${e.message}`;
        }
        finally { it.warming = false; }
      }
      if (!W.queue.length && W.startedAt && !W.finishedAt) W.finishedAt = new Date().toISOString();
    } finally { W.running = false; }
  }
  /* one queue entry per instrument; `today` is only ever upgraded */
  function want(it, today) {
    if (it.warming || it.warmFails >= 3) return;
    const q = W.qmap.get(it.key);
    if (q) { q.today = q.today || today; return; }
    const e = { key: it.key, today }; W.queue.push(e); W.qmap.set(it.key, e); W.finishedAt = null;
  }

  /* ── quotes → 5-min candles ── */
  /* 2026-09-30 09:35: Dhan answered 429 on REST quotes ("may result in the user being
     blocked"). This module only needs a price and the day volume — never the order book —
     so it reads BOTH live feeds without their order-book check, and asks REST only for an id
     neither feed has a packet for, at most once a minute per id (a contract that has not
     traded keeps its last price either way). */
  const restAt = new Map();
  /* the three live feeds (tests pass fakes as deps.feeds) */
  const feed = (n) => {
    if (deps.feeds && n in deps.feeds) return deps.feeds[n];
    try { return n === 'upstox' ? require('./upstox-tick-feed').peek() : n === 'dhan' ? require('./dhan-tick-feed').peek() : require('./fivepaisa').shared(); } catch (_) { return null; }
  };
  async function quoteAll(seg, ids) {
    const out = {}; let rest = ids, anyLive = false;
    /* each price carries where it came from (_src): the ema-x audit records the provider of every candle */
    const tag = (o, src) => { for (const [k, v] of Object.entries(o || {})) out[k] = v && typeof v === 'object' ? { ...v, _src: src } : v; };
    /* 03-10-2026 (roadmap step 2, "Upstox feed first"): Upstox answers first; Dhan fills the rest.
       Dhan is asked to stream only what Upstox could not serve, so Dhan's limited slots go to the
       ids Upstox lacks (more of the 2940 covered by the two feeds together). Dhan keeps what it
       already streams, so it stays a warm spare (its list is never shrunk).
       A price from Upstox's light (ltpc) connection has NO day volume, and without volume a
       5-min bucket with no trade would still make a candle (unlike the Dhan chart) — so for
       those ids Dhan's packet wins when Dhan has one; Upstox's price is used only when it does not. */
    let ltpOnly = {};
    try {
      const U = feed('upstox');
      if (U && U.enabled()) {
        anyLive = anyLive || U.live(); U.want(seg, rest);
        const r = U.take(seg, rest, { noDepth: true }), full = {};
        for (const [k, v] of Object.entries(r.out)) (v && Number.isFinite(Number(v.volume)) && v.volume !== null ? full : ltpOnly)[k] = v;
        tag(full, 'upstox'); rest = r.need.concat(Object.keys(ltpOnly));
      }
    } catch (_) {}
    try { const D = feed('dhan'); if (D) { anyLive = anyLive || D.live(); D.want(seg, rest); const r = D.take(seg, rest, { noDepth: true }); tag(r.out, 'dhan'); rest = r.need; } } catch (_) {}
    /* ids only Upstox's light connection had: its price, without volume */
    if (Object.keys(ltpOnly).length) { const keep = {}; const left = new Set(rest.map(String)); for (const [k, v] of Object.entries(ltpOnly)) if (left.has(k)) keep[k] = v; tag(keep, 'upstox-ltp'); rest = rest.filter((id) => !(String(id) in keep)); }
    { const by = S.bySrc = S.bySrc || {}; for (const v of Object.values(out)) if (v && v._src) by[v._src] = (by[v._src] || 0) + 1; }
    try { const F = rest.length ? feed('5paisa') : null; if (F) { F.want(seg, rest); const r = F.take(seg, rest, { noDepth: true }); tag(r.out, '5paisa'); rest = r.need; } } catch (_) {}
    /* with a live feed, an id it has no packet for has not traded: once a minute is plenty.
       With both feeds down, REST is the only source and every id is asked as before */
    const t = Date.now(), ask = anyLive ? rest.filter((id) => !((restAt.get(`${seg}:${id}`) || 0) > t - 60e3)) : rest;
    for (const id of ask) restAt.set(`${seg}:${id}`, t);
    S.restAsked = (S.restAsked || 0) + ask.length; S.fromFeeds = (S.fromFeeds || 0) + Object.keys(out).length;
    /* Dhan REST refusing (its lane resting after 429s): do not wait on it — the feeds'
       prices are used and the tick goes on. A REST error never aborts the tick either. */
    const lane = (() => { try { return require('./dhan-rate').stats().quote || null; } catch (_) { return null; } })();
    if (ask.length && !(lane && lane.restingForSec > 0)) {
      try { for (let i = 0; i < ask.length; i += 1000) tag((await quoteBatch(seg, ask.slice(i, i + 1000))) || {}, 'dhan-rest'); }
      catch (e) { S.restError = `${new Date().toISOString().slice(11, 19)} ${e.message.slice(0, 120)}`; }
    } else if (ask.length) S.restSkipped = (S.restSkipped || 0) + ask.length;
    return out;
  }
  function sample(it, q, t, day) {
    const ltp = pos(q.last_price); if (ltp === null) return;
    it.ltp = ltp; it.at = t;
    if (pos(q.ohlc && q.ohlc.close)) it.prevClose = pos(q.ohlc.close);
    /* 02-10: the full quote row for the Option Watchlist page (opt-watch.js) — read only, nothing decides on it */
    const d0 = (side) => (q.depth && Array.isArray(q.depth[side]) && q.depth[side][0] ? pos(q.depth[side][0].price) : null);
    it.q = { o: pos(q.ohlc && q.ohlc.open), h: pos(q.ohlc && q.ohlc.high), l: pos(q.ohlc && q.ohlc.low), v: num(q.volume), oi: num(q.oi), atp: pos(q.atp || q.average_price),
             bid: d0('buy'), ask: d0('sell'), ucl: pos(q.upper_circuit_limit), lcl: pos(q.lower_circuit_limit), src: q._src || null,
             /* 26-11 owner: when this price was traded / received (option-freshness.js), so a page never shows an old trade as current */
             lttAt: isNum(q.lttAt) ? q.lttAt : null, recvAt: isNum(q.priceAt) ? q.priceAt : isNum(q.feedAt) ? q.feedAt : t };
    if (it.kind !== 'STOCK' && isNum(it.q.oi) && it.q.oi > 0 && !isNum(it.oi0)) it.oi0 = it.q.oi;   // OI at the first price of the day (writer trap)
    const m = minIST(t); if (m < OPEN_MIN || m >= CLOSE_MIN) return;
    if (it.kind === 'STOCK' && SAC.earlyAlert) { try { early(it, ltp, t, day); } catch (e) { S.lastError = `early: ${e.message}`; } }
    if (it.liveFrom === null) {
      it.liveFrom = t;
      /* first price after a (re)start with day volume 0: nothing has traded today, so there is no
         missing part of today to read — the contract is not waiting on a broker read (30-09) */
      if (!it.todayRead && num(q.volume) === 0) it.todayRead = true;
    }
    const start = bucketOf(day, m), cum = num(q.volume);
    const sn = it.snap;
    const src = q._src || null;
    if (!sn || sn.start !== start) {
      if (sn) closeSnap(it, sn);
      it.snap = { start, o: ltp, h: ltp, l: ltp, c: ltp, cumFirst: cum, cumLast: cum, lastAt: t, src, srcs: src ? [src] : [] };
      return;
    }
    sn.c = ltp; sn.h = Math.max(sn.h, ltp); sn.l = Math.min(sn.l, ltp); sn.cumLast = cum; sn.lastAt = t;
    if (src && !sn.srcs.includes(src)) sn.srcs.push(src);
    sn.src = src || sn.src;
  }
  function closeSnap(it, sn) {
    /* no trade in the bucket → no candle, as on the chart. The day volume decides:
       it moved since the previous bucket ended = traded; 0 = nothing traded today;
       unknown volume → keep the candle */
    let traded;
    if (sn.cumLast === null) traded = true;
    else if (sn.cumLast === 0) traded = false;
    else if (it.cumEnd !== null) traded = sn.cumLast > it.cumEnd;
    else traded = sn.start === atIST(ymd(sn.start), 9, 15) ? true : sn.cumLast > sn.cumFirst;
    /* the bucket's own volume: day volume at its end minus at the previous bucket's end (null when unknown) */
    const vol = sn.cumLast !== null && it.cumEnd !== null && sn.cumLast >= it.cumEnd ? sn.cumLast - it.cumEnd : null;
    if (sn.cumLast !== null) it.cumEnd = sn.cumLast;
    it.snap = null;
    if (!traded) return;
    const had = it.cand.get(sn.start);
    /* provider: one feed, or "mixed" when the bucket's samples came from both feeds (a failover inside the candle) */
    const brokers = [...new Set((sn.srcs || []).map((x) => String(x).split('-')[0]))];
    const provider = brokers.length > 1 ? 'mixed:' + sn.srcs.join('+') : (sn.srcs && sn.srcs.length ? sn.srcs.join('+') : null);
    const nb = { t: sn.start, o: sn.o, h: sn.h, l: sn.l, c: sn.c, v: vol, exact: false, lastTickAt: sn.lastAt || null, provider };
    /* T83: the WebSocket bar is decided 1.5 s after the close — usually BEFORE this bucket's own sampled (display) candle is
       closed on the next 3-s tick. Its samples all came inside the bucket, so it is not a late write: counted, not applied */
    if (isNum(it.decidedT) && nb.t <= it.decidedT && isNum(sn.lastAt) && sn.lastAt < sn.start + TF_MS) { S.final.provisionalAfterFinal = (S.final.provisionalAfterFinal || 0) + 1; return; }
    if (frozen(it, nb, 'TICK_AFTER_FINAL')) return;
    if (!(had && had.exact)) it.cand.set(sn.start, nb);
  }
  /* ── T77: FROZEN buckets + LATE_TICK ──
     A bucket decided on its FINAL bar never changes again. A later write (a quote sample, a broker refill after a
     restart, a revision) that would change it is NOT applied: it is logged once per distinct value as LATE_TICK
     (symbol, candle, old / new OHLCV, the alerts it would have touched, why) — never a silent rewrite. */
  function frozen(it, nb, kind) {
    if (!(isNum(it.decidedT) && nb.t <= it.decidedT)) return false;
    const old = it.cand.get(nb.t) || null;
    const same = old && ['o', 'h', 'l', 'c'].every((k) => old[k] === nb[k]) && (old.v ?? null) === (nb.v ?? null);
    if (!same) lateTick(it, nb.t, kind, old, nb);
    return true;
  }
  function lateTick(it, t, kind, old, nb, extra) {
    const k = `${it.key}|${t}|${kind}|${nb ? [nb.o, nb.h, nb.l, nb.c, nb.v].join('/') : ''}`;
    if (S.lateSeen.has(k)) return; S.lateSeen.add(k);
    S.final.lateTicks++;
    const ohlcv = (b) => (b ? { o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? null, exact: !!b.exact } : null);
    const touched = S.alerts.filter((a) => a.key === it.key && a.at === t + TF_MS).map((a) => a.id)
      .concat(S.stockAlerts.filter((a) => it.kind === 'STOCK' && a.symbol === it.sym && a.at === t + TF_MS).map((a) => a.id));
    const row = { at: new Date(Date.now()).toISOString(), kind, key: it.key, symbol: it.sym, candle: `${hmOf(t)}-${hmOf(t + TF_MS)}`, barT: t, old: ohlcv(old), new: ohlcv(nb),
      alertsTouched: touched, applied: false, reason: kind === 'PROVISIONAL_CROSS_DIFFERS' ? 'the sampled candle would have decided differently from the FINAL one — decided on the FINAL bar only'
        : 'the bucket was decided on its FINAL bar and is frozen — not applied', ...(extra || {}) };
    if (!dir || !S.day) return;
    try { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(file(`ema-cross-late-ticks-${S.day}.jsonl`), JSON.stringify(row) + '\n'); }
    catch (e) { S.lastError = `late-tick log: ${e.message}`; }
  }

  /* ── the rule ── */
  function seriesOf(it, day) {
    const today = [...it.cand.values()].sort((a, b) => a.t - b.t).map((b) => ({ ...b, day }));
    return (it.past || []).concat(today);
  }
  /* T78: the label of the bar an alert was decided on — ws = WebSocket trades, an exact non-ws bar = exchange 1-min (official), else a quote-sampled candle */
  const barsOf = (bar) => (bar && bar.src === 'ws' ? 'ws-trades' : bar && bar.exact ? 'official' : 'sampled');
  function mkAlert(it, bar, x, fromHistory) {
    return { lagSec: fromHistory ? null : r1((Date.now() - (bar.t + TF_MS)) / 1000), id: `${it.key}|${bar.t}`, key: it.key, kind: it.kind, symbol: it.sym, list: it.list, type: it.type || null, strike: it.strike ?? null, expiry: it.expiry || null,
      time: hmOf(bar.t + TF_MS), at: bar.t + TF_MS, candle: `${hmOf(bar.t)}-${hmOf(bar.t + TF_MS)}`, close: r2(bar.c), ema9: r2(x.ema9), ema21: r2(x.ema21), ema50: r2(x.ema50),
      what: x.what.map((k) => WHAT[k]), exact: !!bar.exact, final: !!bar.exact, candleCloseAt: bar.t + TF_MS, fromHistory: !!fromHistory, seenAt: Date.now(),
      src: bar.src || null, bars: barsOf(bar), latencyMs: fromHistory ? null : Date.now() - (bar.t + TF_MS) };
  }
  /* write-once: an id already emitted is never emitted again, changed or removed */
  function push(a) { if (S.alertIds.has(a.id)) return false; S.alertIds.add(a.id); S.alerts.push(a); return true; }
  /* after today's candles were read from Dhan: the day's earlier alignments, marked "history".
     T77: only on EXCHANGE candles (every today bar up to it exact); a STOCK's are decided on the scanner's FINAL bars instead */
  function replayToday(it, day) {
    const bars = seriesOf(it, day); if (bars.length < MIN_BARS) { it.short = !!it.past; return; }
    const { out, e9, e21, e50 } = crossings(bars.map((b) => b.c));
    if (it.kind !== 'STOCK') for (const x of out) if (bars[x.i].day === day && bars[x.i].t >= atIST(day, 9, 15) && bars.slice(0, x.i + 1).every((b) => b.day !== day || b.exact)) push(mkAlert(it, bars[x.i], x, true));
    const i = bars.length - 1; it.e9 = e9[i]; it.e21 = e21[i]; it.e50 = e50[i]; it.state = aligned(parts(bars[i].c, e9[i], e21[i], e50[i]));
  }
  function early(it, ltp, t, day) {
    if (!it.past || it.short || !isNum(it.e9)) return;
    const tr = triggers(it.e9, it.e21, it.e50); if (!tr) return;
    const b = bucketOf(day, minIST(t)), closeAt = b + TF_MS, mc = minIST(closeAt);
    if (mc < SAC.fromMin || mc > SAC.toMin) return;
    it.trig = { up: r2(tr.up), down: r2(tr.down), for: closeAt };
    const buf = SAC.earlyBufferPct / 100;
    for (const [lean, hit, notYet] of [['CALL', ltp >= tr.up * (1 + buf), it.state !== true], ['PUT', ltp <= tr.down * (1 - buf), it.stateDown !== true]]) {
      const hk = `${lean}|${b}`; it.earlyHits = it.earlyHits || {};
      if (!hit || !notYet) { it.earlyHits[hk] = 0; continue; }
      it.earlyHits[hk] = (it.earlyHits[hk] || 0) + 1;
      if (it.earlyHits[hk] < SAC.earlyTicks) continue;
      const id = `${it.sym}|${lean}|${b}`; if (S.early.some((x) => x.id === id)) continue;
      const last = S.saLast.get(`${it.sym}|${lean}`); if (last && closeAt - last < SAC.cooldownMin * 60e3) continue;
      const e = { id, symbol: it.sym, lean, sign: lean === 'CALL' ? '+' : '−', trigger: lean === 'CALL' ? r2(tr.up) : r2(tr.down), price: r2(ltp), triggerAt: t, time: hmOf(t),
                  candleClose: closeAt, closesAt: hmOf(closeAt), secondsGained: Math.round((closeAt - t) / 1000), status: 'NOT CONFIRMED', closeAtCandle: null };
      S.early.push(e);
    }
  }
  /* T77: resolved on the FINAL close (decideBar), never on the sampled one */
  function resolveEarly(it, t0, up, dn, close) {
    for (const e of S.early) {
      if (e.symbol !== it.sym || e.candleClose !== t0 + TF_MS || e.status !== 'NOT CONFIRMED') continue;
      e.closeAtCandle = r2(close); e.status = (e.lean === 'CALL' ? up : dn) ? 'CONFIRMED' : 'CANCELLED'; e.resolvedAt = Date.now();
    }
  }
  function earlyCard() {
    const done = S.early.filter((e) => e.status !== 'NOT CONFIRMED'), conf = done.filter((e) => e.status === 'CONFIRMED');
    const g = done.map((e) => e.secondsGained).sort((a, b) => a - b);
    return { alerts: S.early.length, open: S.early.length - done.length, confirmed: conf.length, cancelled: done.length - conf.length,
             confirmedPct: done.length ? r1((conf.length / done.length) * 100) : null, medianSecondsGained: g.length ? g[Math.floor(g.length / 2)] : null };
  }
  function writerTrap(it, bars, i, T) {
    const bar = bars[i], close = bar.c, closeAt = bar.t + TF_MS, m = minIST(closeAt);
    if (m < SAC.fromMin || m > SAC.toMin || !isNum(close)) return [];
    const ces = [], pes = [];
    for (const c of S.items.values()) if (c.sym === it.sym && c.kind !== 'STOCK' && c.q && isNum(c.q.oi) && isNum(c.oi0) && c.oi0 > 0 && isNum(c.strike)) (c.type === 'CE' ? ces : pes).push(c);
    if (ces.length < 3 || pes.length < 3) return [];
    const wall = (arr) => arr.reduce((a, b) => (b.oi0 > a.oi0 ? b : a));
    const cw = wall(ces), pw = wall(pes), buf = SAC.wallBufferPct / 100;
    const chg = (c) => r2(((c.q.oi - c.oi0) / c.oi0) * 100);
    const found = [];
    for (const [lean, w, hit] of [['CALL', cw, close > cw.strike * (1 + buf) && chg(cw) <= -SAC.oiDropPct], ['PUT', pw, close < pw.strike * (1 - buf) && chg(pw) <= -SAC.oiDropPct]]) {
      const key = `${it.sym}|${lean}`; if (!hit || S.wtDone.has(key)) continue;
      const prior = bars.slice(Math.max(0, i - 20), i).map((b) => b.v).filter((v) => isNum(v) && v > 0);
      const avg = prior.length >= 5 ? prior.reduce((p, v) => p + v, 0) / prior.length : null;
      const volX = isNum(bar.v) && avg ? r2(bar.v / avg) : null;
      const dayChg = isNum(it.ltp) && isNum(it.prevClose) && it.prevClose > 0 ? r2((it.ltp / it.prevClose - 1) * 100) : null;
      const oiChg = chg(w); let score = 6; const why = [`${w.type} ${w.strike} OI ${oiChg}% since the open (${w.oi0} → ${w.q.oi})`];
      if (oiChg <= -10) score += 1;
      if (volX !== null && volX >= SAC.volX) { score += 1; why.push(`volume ×${volX}`); }
      if (dayChg !== null && (lean === 'CALL' ? dayChg > 0 : dayChg < 0)) { score += 1; why.push(`day ${dayChg > 0 ? '+' : ''}${dayChg}%`); }
      const e = { id: `${key}|${bar.t}`, symbol: it.sym, lean, kind: lean === 'CALL' ? 'CALL WRITERS TRAPPED' : 'PUT WRITERS TRAPPED', wall: w.strike, oiStart: w.oi0, oiNow: w.q.oi, oiChgPct: oiChg,
                  score, sign: lean === 'CALL' ? '+' : '−', side: 'WAIT', close: r2(close), time: hmOf(closeAt), at: closeAt, volX, dayChgPct: dayChg, why: why.join(' · '),
                  m15: null, m30: null, m60: null, delivery: 'page only (no measured edge yet)' };
      S.wtDone.add(key); S.writerTraps.push(e); found.push(e);
    }
    return found;
  }
  let passWait = null;                                     // T244: set by decideFinal per stock (the wait that held it)
  function stockAlert(it, bars, i, lean, x, T) {
    const bar = bars[i], closeAt = bar.t + TF_MS, m = minIST(closeAt);
    if (m < SAC.fromMin || m > SAC.toMin) { S.saSkipped.time = (S.saSkipped.time || 0) + 1; return null; }
    const k = `${it.sym}|${lean}`, last = S.saLast.get(k);
    /* T77: one stock alert per stock per BUCKET, whichever side — an emitted alert is never re-fired or flipped */
    const bk = `${it.sym}|${bar.t}`;
    if (S.saBuckets.has(bk)) { S.saSkipped.alreadyDecided = (S.saSkipped.alreadyDecided || 0) + 1; return null; }
    if (last && closeAt - last < SAC.cooldownMin * 60e3) { S.saSkipped.cooldown = (S.saSkipped.cooldown || 0) + 1; return null; }
    const prior = bars.slice(Math.max(0, i - 20), i).map((b) => b.v).filter((v) => isNum(v) && v > 0);
    const avg = prior.length >= 5 ? prior.reduce((p, v) => p + v, 0) / prior.length : null;
    const volX = isNum(bar.v) && avg ? r2(bar.v / avg) : null;
    const type = lean === 'CALL' ? 'CE' : 'PE'; let same = 0, of = 0;
    for (const c of S.items.values()) if (c.sym === it.sym && c.kind !== 'STOCK' && c.type === type) { of++; if (c.state === true) same++; }
    const dayChg = isNum(it.ltp) && isNum(it.prevClose) && it.prevClose > 0 ? r2((it.ltp / it.prevClose - 1) * 100) : null;
    let score = 5; const why = [];
    if (volX !== null && volX >= SAC.volX) { score += 2; why.push(`volume ×${volX}`); } else why.push(volX === null ? 'volume not known' : `volume ×${volX} (under ${SAC.volX})`);
    if (same >= 2) { score += 1; why.push(`${same}/${of} ${type} contracts aligned`); }
    if (dayChg !== null && (lean === 'CALL' ? dayChg > 0 : dayChg < 0)) { score += 1; why.push(`day ${dayChg > 0 ? '+' : ''}${dayChg}%`); }
    score = Math.max(1, Math.min(10, score));
    const sa = { id: `${it.sym}|${lean}|${bar.t}`, symbol: it.sym, list: it.list, lean, side: score >= 7 ? lean : 'WAIT', sign: lean === 'CALL' ? '+' : '−', score,
      time: hmOf(closeAt), at: closeAt, close: r2(bar.c), ema9: r2(x.ema9), ema21: r2(x.ema21), ema50: r2(x.ema50), volX, contracts: { same, of }, dayChgPct: dayChg,
      why: why.join(' · '), seenAt: T, lagSec: r1((T - closeAt) / 1000), candleCloseAt: closeAt, final: !!bar.exact, m15: null, m30: null, m60: null,
      /* T83: which FINAL bar decided it (ws = WebSocket trades closed at end + grace; rest = exchange 1-min REST) and how long after the close */
      src: bar.src || null, bars: barsOf(bar), latencyMs: Math.max(T, Date.now()) - closeAt, reconcile: null };   // measured at EMISSION (after this bucket's compute)
    S.saLast.set(k, closeAt); S.saBuckets.add(bk); S.stockAlerts.push(sa);
    /* T244: the WAIT that held this stock's decisions until the pass that emits this alert (its candle may be earlier —
       buckets decide in order), so a late alert names its cause (e.g. WARMUP INCOMPLETE after a mid-day boot); null = no wait */
    const w = passWait && passWait.reason ? passWait : null;
    const lastWait = w ? { reason: w.reason, candle: w.candle, forMs: Math.max(0, Math.max(T, Date.now()) - w.since) } : null;
    latencyRow({ kind: 'STOCK_ALERT', id: sa.id, symbol: sa.symbol, lean, candle: `${hmOf(bar.t)}-${sa.time}`, candleCloseAt: closeAt, alertAt: closeAt + sa.latencyMs, latencyMs: sa.latencyMs, src: sa.src, lastWait });
    return sa;
  }
  /* T83: one row per stock alert (alert time − candle close) + one DAY_SUMMARY row after the close → ema-cross-latency-<day>.jsonl */
  function latencyRow(row) {
    if (!dir || !S.day) return;
    try { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(file(`ema-cross-latency-${S.day}.jsonl`), JSON.stringify({ at: new Date(Date.now()).toISOString(), ...row }) + '\n'); }
    catch (e) { S.lastError = `latency log: ${e.message}`; }
  }
  function latencyView() {
    const live = S.stockAlerts.filter((a) => isNum(a.latencyMs) && a.latencyMs >= 0 && a.at >= (S.liveSince || 0));
    const by = (src) => WSB.latencySummary(live.filter((a) => (a.src || 'rest') === src).map((a) => a.latencyMs));
    return { rule: 'alert time − 5-min candle close; target ≤ 5 s, limit ≤ 30 s (owner T83)', stockAlerts: WSB.latencySummary(live.map((a) => a.latencyMs)),
      over30s: live.filter((a) => a.latencyMs > 30e3).length, bySource: { ws: by('ws'), rest: by('rest') },
      decisions: WSB.latencySummary(S.final.decideLatMs || []), file: S.day ? `ema-cross-latency-${S.day}.jsonl` : null };
  }
  /* the move after each stock alert, in the alert's direction, at the close of the candle 15 / 30 / 60 min later */
  function measure(nowClose) {
    for (const sa of [...S.stockAlerts, ...S.writerTraps]) {
      if (sa.m60 !== null) continue;
      const it = S.items.get('S:' + sa.symbol); if (!it) continue;
      for (const [f, mins] of [['m15', 15], ['m30', 30], ['m60', 60]]) {
        if (sa[f] !== null || nowClose < sa.at + mins * 60e3) continue;
        /* T77: a sampled (exact:false) candle is not a measured close — wait for the FINAL one */
        const c = [...it.cand.values()].filter((b) => b.t + TF_MS >= sa.at + mins * 60e3).sort((p, q) => p.t - q.t)[0];
        if (c && c.exact === false) continue;
        if (c && isNum(c.c) && sa.close) sa[f] = r2(((c.c - sa.close) / sa.close) * 100 * (sa.lean === 'CALL' ? 1 : -1));
      }
    }
  }
  function scorecard() {
    const out = {};
    for (const side of ['CALL', 'PUT']) {
      const a = S.stockAlerts.filter((x) => x.lean === side), m = a.filter((x) => x.m30 !== null);
      out[side] = { alerts: a.length, measured30: m.length, hit30: m.length ? r1((m.filter((x) => x.m30 > 0).length / m.length) * 100) : null,
                    avg30: m.length ? r2(m.reduce((p, x) => p + x.m30, 0) / m.length) : null };
    }
    return out;
  }
  function evaluate(t0, day) {
    const T = Date.now(); let aligned9 = 0;
    for (const it of S.items.values()) {
      if (!it.past) continue;
      /* started after 09:15 and today not read yet: the series has a hole — wait for it */
      if (it.liveFrom !== null && it.liveFrom >= atIST(day, 9, 15) + TF_MS && !it.todayRead) continue;
      const bars = seriesOf(it, day);
      if (bars.length < MIN_BARS) { it.short = true; continue; }
      it.short = false;
      const closes = bars.map((b) => b.c), i = bars.length - 1;
      const e9 = TA.ema(closes, 9), e21 = TA.ema(closes, 21), e50 = TA.ema(closes, 50);
      const a = parts(closes[i], e9[i], e21[i], e50[i]), b = parts(closes[i - 1], e9[i - 1], e21[i - 1], e50[i - 1]);
      it.e9 = e9[i]; it.e21 = e21[i]; it.e50 = e50[i]; it.state = aligned(a);
      if (it.state) aligned9++;
      if (it.kind === 'STOCK') it.stateDown = aligned(partsDown(closes[i], e9[i], e21[i], e50[i]));
      if (bars[i].t !== t0) continue;                    // no candle in this bucket (no trade)
      /* T77: the PROVISIONAL pass. A cross on a sampled candle is NOT an alert — it is counted and remembered so the
         FINAL decision can report when the two disagree (what the pre-T77 code would have repainted) */
      const up = aligned(a) === true && aligned(b) === false;
      const dn = it.kind === 'STOCK' && aligned(partsDown(closes[i], e9[i], e21[i], e50[i])) === true && aligned(partsDown(closes[i - 1], e9[i - 1], e21[i - 1], e50[i - 1])) === false;
      it.provX = { t: t0, up, dn, c: closes[i], exact: !!bars[i].exact };
      if ((up || dn) && !bars[i].exact) S.final.heldProvisional++;
    }
    S.alignedNow = aligned9;
    measure(t0 + TF_MS);
    S.lastEval = { candle: `${hmOf(t0)}-${hmOf(t0 + TF_MS)}`, at: new Date(T).toISOString() };
    S.evalMs = Date.now() - T;
  }

  /* ── T77: the FINAL decision — every STOCK bucket of today, in order, once, on the EMA scanner's FINAL bar ── */
  function noteWait(it, b, f) {
    if (it.wait && it.wait.barT === b && it.wait.reason === f.reason) return;
    it.wait = { barT: b, candle: `${hmOf(b)}-${hmOf(b + TF_MS)}`, reason: f.reason || 'CANDLE NOT FINAL', detail: f.detail || null, since: Date.now() };
    S.final.waits[it.wait.reason] = (S.final.waits[it.wait.reason] || 0) + 1;
  }
  function finalOf(it, b, T) {
    const src = finalSource();
    if (!src || typeof src.finalAt !== 'function') return { state: 'WAIT', reason: 'NO FINAL SOURCE', detail: 'the EMA scanner is not mounted — no exchange 1-minute bars to decide on' };
    try { return src.finalAt(it.sym, TF, b, T) || { state: 'WAIT', reason: 'NO FINAL SOURCE', detail: 'empty answer' }; }
    catch (e) { return { state: 'WAIT', reason: 'NO FINAL SOURCE', detail: e.message }; }
  }
  function decideFinal(day, T = Date.now()) {
    if (exchangeSession(atIST(day, 12, 0)).readOnly) return 0;
    const open = atIST(day, 9, 15);
    const lastB = bucketOf(day, Math.min(minIST(T), CLOSE_MIN)) - TF_MS;          // newest bucket whose end has passed
    let n = 0;
    for (const it of S.items.values()) {
      if (it.kind !== 'STOCK') continue;
      passWait = it.wait || null;                                                // T244: what held this stock until this pass
      for (let b = isNum(it.decidedT) && it.decidedT >= open ? it.decidedT + TF_MS : open; b <= lastB; b += TF_MS) {
        if (minIST(b + TF_MS) > EQ_END_MIN) { it.decidedT = b; continue; }        // SESSION END: no exchange equity minute after 15:14
        const f = finalOf(it, b, T);
        if (!f || f.state === 'WAIT' || !f.state) { noteWait(it, b, f || {}); break; }
        decideBar(it, b, f, day, T); it.decidedT = b; it.wait = null; n++;
      }
    }
    passWait = null;
    if (n) measure(T);
    return n;
  }
  function decideBar(it, b, f, day, T) {
    const old = it.cand.get(b) || null;
    if (f.state === 'NO_TRADE') {                       // the exchange has no minute in the slot: no candle, as on the chart
      S.final.noTrade++;
      if (old && !old.exact) it.cand.delete(b);
      return;
    }
    const fb = f.bar, src = f.src === 'ws' ? 'ws' : 'rest';
    const bar = { t: b, o: fb.o, h: fb.h, l: fb.l, c: fb.c, v: isNum(fb.v) ? fb.v : null, exact: true, final: true, src,
      provider: src === 'ws' ? 'ws-trades FINAL (EMA scanner builder, close + grace)' : 'exchange-1m FINAL (EMA scanner)', lastTickAt: old ? old.lastTickAt || null : null };
    S.final.decided++; S.final.bySrc[src]++;
    if (isNum(S.liveSince) && b + TF_MS >= S.liveSince && S.final.decideLatMs.length < 50000) S.final.decideLatMs.push(T - (b + TF_MS));
    if (old && !old.exact) {
      S.final.provisional++;
      if (Math.abs(old.c - bar.c) > TICK_SIZE + 1e-9) { S.final.provisionalCloseOff++; if (S.final.examples.length < 8) S.final.examples.push(`${it.sym} ${hmOf(b + TF_MS)}: sampled close ${old.c} → FINAL ${bar.c}`); }
    }
    it.cand.set(b, bar);
    if (f.gap) { S.final.gap++; noteWait(it, b, { reason: 'DATA GAP', detail: f.detail }); return; }   // decided, no signal (as the scanner)
    const bars = (f.bars || []).map((x) => ({ t: x.t, c: x.c, v: isNum(x.v) ? x.v : null, exact: true }));
    const i = bars.length - 1;
    if (i < MIN_BARS - 1 || bars[i].t !== b) { noteWait(it, b, { reason: 'WARMUP INCOMPLETE', detail: `${bars.length} FINAL 5-min bars (need ${MIN_BARS})` }); return; }
    bars[i].src = src;
    const closes = bars.map((x) => x.c);
    const e9 = TA.ema(closes, 9), e21 = TA.ema(closes, 21), e50 = TA.ema(closes, 50);
    const a = parts(closes[i], e9[i], e21[i], e50[i]), pb = parts(closes[i - 1], e9[i - 1], e21[i - 1], e50[i - 1]);
    const ad = partsDown(closes[i], e9[i], e21[i], e50[i]), bd = partsDown(closes[i - 1], e9[i - 1], e21[i - 1], e50[i - 1]);
    const up = aligned(a) === true && aligned(pb) === false, dn = aligned(ad) === true && aligned(bd) === false;
    it.finalState = { barT: b, up: aligned(a), down: aligned(ad), ema9: r2(e9[i]), ema21: r2(e21[i]), ema50: r2(e50[i]) };
    /* what the sampled candle would have decided (the pre-T77 alert) vs the FINAL decision */
    const px = it.provX && it.provX.t === b && !it.provX.exact ? it.provX : null;
    if (px && (px.up !== up || px.dn !== dn)) {
      S.final.provisionalCrossDiffers++;
      lateTick(it, b, 'PROVISIONAL_CROSS_DIFFERS', old, bar, { provisional: { up: px.up, down: px.dn, close: px.c }, final: { up, down: dn, close: bar.c } });
    }
    /* closed before this process went live → history: recorded, never fired late as a stock alert */
    const history = isNum(S.liveSince) && b + TF_MS + lagMs < S.liveSince;
    if (history) S.final.history++;
    const fbar = { ...bars[i], o: bar.o, h: bar.h, l: bar.l, exact: true, src };
    if (up) {
      const x = { what: ['x921', 'x2150', 'p50'].filter((k) => !pb[k]), ema9: e9[i], ema21: e21[i], ema50: e50[i] };
      if (push(mkAlert(it, fbar, x, history))) it.lastAlertAt = b + TF_MS;
    }
    resolveEarly(it, b, aligned(a) === true, aligned(ad) === true, bar.c);
    if (history) return;
    if (up || dn) stockAlert(it, bars, i, up ? 'CALL' : 'PUT', { ema9: e9[i], ema21: e21[i], ema50: e50[i] }, T);
    if (SAC.writerTrap) writerTrap(it, bars, i, T);
  }

  /* ── evening/night (15:40–08:00): the session's candles go into the disk cache, so the next
     08:00 warm-up is a cache read and not ~1 hour of paced Dhan requests (the chart lane
     allows about one request a second, shared by every module) ── */
  /* Two lanes read at the same time from ONE queue: Dhan (the account's chart lane, about
     one request a second, shared with every module) and Upstox (a separate account with its
     own limits, the read-only analytics token the host already holds). Past exchange
     candles are the same whichever vendor serves them. Each lane pauses on its own when its
     broker says "too many requests"; an instrument Upstox cannot map goes to Dhan only. */
  const L = () => ({ running: false, pauseUntil: 0, done: 0, rateHits: 0, lastError: null });
  const E = { day: null, queue: [], done: 0, failed: 0, finishedAt: null, lastError: null, lanes: { dhan: L(), upstox: L() } };
  let _up = deps.upstox !== undefined ? deps.upstox : undefined;
  const upstox = () => {
    if (_up === undefined) { try { _up = require('./upstox-candles').shared({ dir: warmDir }); } catch (_) { _up = null; } }
    return _up && _up.enabled && _up.enabled() ? _up : null;
  };
  async function readLane(lane, it, from, to) {
    if (lane === 'dhan') return hist().intraday({ securityId: it.securityId, segment: it.segment, instrument: it.instrument }, { interval: '1', from, to });
    const desc = it.kind === 'STOCK' ? { kind: 'equity', symbol: it.sym } : { kind: 'option', symbol: it.sym, expiry: it.expiry, strike: it.strike, type: it.type };
    return (await upstox().intraday1m(desc, from, to)).map((r) => ({ ts: r.ts, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume }));
  }
  function nextFor(lane) {
    const i = lane === 'upstox' ? E.queue.findIndex((x) => !x.noUpstox) : 0;
    return i < 0 ? null : E.queue.splice(i, 1)[0];
  }
  async function laneRun(lane, day) {
    const Ln = E.lanes[lane];
    if (Ln.running || Date.now() < Ln.pauseUntil || !E.queue.length) return;
    if (lane === 'upstox' && !upstox()) return;
    Ln.running = true;
    try {
      let tomorrow = plusDays(day, 1); while ([0, 6].includes(new Date(tomorrow + 'T00:00:00Z').getUTCDay()) || isHol_(tomorrow)) tomorrow = plusDays(tomorrow, 1);
      const keepFrom = Date.parse(pastFrom(tomorrow) + 'T00:00:00Z');
      for (let n = 0; n < 60 && E.queue.length && E.day === day; n++) {
        const it = nextFor(lane); if (!it) break;
        const f = cacheFile(it);
        try {
          let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}
          if (c && c.lastDay >= day) { E.done++; continue; }
          const from = c && c.lastDay && Date.parse(plusDays(c.lastDay, 1) + 'T00:00:00Z') >= keepFrom ? plusDays(c.lastDay, 1) : pastFrom(tomorrow);
          const got = await readLane(lane, it, from, day);
          let rows = c && Array.isArray(c.rows) ? c.rows.map((r) => ({ ts: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] })) : [];
          const seen = new Set(rows.map((r) => r.ts));
          rows = rows.concat(got.filter((r) => !seen.has(r.ts))).filter((r) => r.ts >= keepFrom).sort((a, b) => a.ts - b.ts);
          fs.mkdirSync(warmDir, { recursive: true }); const tmp = f + '.' + process.pid + '.' + lane + '.tmp';
          fs.writeFileSync(tmp, JSON.stringify({ v: 1, lastDay: day, src: lane, rows: rows.map((r) => [r.ts, r.open, r.high, r.low, r.close, r.volume]) })); fs.renameSync(tmp, f);
          E.done++; Ln.done++;
          /* T84: the official minutes just read are the reconcile reference for this contract's WebSocket bars (no extra call) */
          if (it.kind !== 'STOCK') { const W = wsb(); if (W) { try { W.reconcileKey(it.key, got.filter((r) => ymd(r.ts) === day), lane, day); } catch (e) { Ln.lastError = `ws reconcile ${it.key}: ${e.message}`; } } }
        } catch (e) {
          const code = e && e.code;
          if (isRate(e) || code === 'UPSTOX_RATE' || code === 'UPSTOX_BUDGET') {
            Ln.rateHits++; Ln.pauseUntil = Date.now() + (code === 'UPSTOX_BUDGET' ? 60e3 : RATE_PAUSE_MS); E.queue.unshift(it);
            Ln.lastError = `${lane} limit — paused ${code === 'UPSTOX_BUDGET' ? 1 : 2} min`; break;
          }
          if (lane === 'upstox' && (code === 'UPSTOX_UNMAPPED' || code === 'UPSTOX_AUTH' || code === 'UPSTOX_NO_TOKEN')) {
            it.noUpstox = true; E.queue.push(it); Ln.lastError = `${it.sym}: ${e.message}`;
            if (code === 'UPSTOX_AUTH') { Ln.pauseUntil = Date.now() + 30 * 60e3; break; }
            continue;
          }
          it.eFails = (it.eFails || 0) + 1;
          if (it.eFails < 3) E.queue.push(it); else E.failed++;
          E.lastError = Ln.lastError = `${lane} ${it.sym}${it.type ? ' ' + it.strike + it.type : ''}: ${e.message}`;
        }
      }
      if (!E.queue.length && !E.finishedAt) E.finishedAt = new Date().toISOString();
    } finally { Ln.running = false; }
  }
  async function eveningWarm(day) {
    if (E.day !== day) {
      E.day = day; E.done = 0; E.failed = 0; E.finishedAt = null; E.lastError = null; E.lanes = { dhan: L(), upstox: L() }; E.ladderDone = false; E.ladderAt = 0; E.ladderAdded = 0;
      if (S.day !== day || !S.items.size) { S.day = null; resetDay(day); }
      E.queue = [...S.items.values()].sort((a, b) => (a.kind === 'STOCK' ? 0 : 1) - (b.kind === 'STOCK' ? 0 : 1));
      for (const it of E.queue) { it.eFails = 0; it.noUpstox = false; }
    }
    /* the next session's ladder (docs/203): built now, so its new contracts are read tonight with the rest.
       Retried every 5 min until done (an expiry evening waits for expiry-roll's bhavcopy roll). */
    if (ladder && !E.ladderDone && Date.now() - (E.ladderAt || 0) >= 5 * 60e3) {
      E.ladderAt = Date.now();
      const r = ensureLadder();
      if (r && r.ok && !r.deferred) {
        E.ladderDone = true;
        let cfg = null; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}
        if (cfg && r.target) {
          const queued = new Set(E.queue.map((x) => x.key)), extra = [];
          for (const it of itemsOf(cfg, r.target, new Map(), []).values()) if (!S.items.has(it.key) && !queued.has(it.key)) { it.eFails = 0; it.noUpstox = false; extra.push(it); }
          if (extra.length) { E.queue.push(...extra); E.finishedAt = null; E.ladderAdded = extra.length; }
        }
      }
    }
    if (!E.queue.length) return;
    await Promise.all([laneRun('dhan', day), laneRun('upstox', day)]);
  }

  /* ── the loop ── */
  function resetDay(day) {
    S.day = day; S.alerts = []; S.alertIds = new Set(); S.writerTraps = []; S.wtDone = new Set(); S.early = []; S.stockAlerts = []; S.saLast = new Map(); S.saSkipped = {}; S.saBuckets = new Set(); S.closed = new Set(); S.notes = []; S.polls = 0; S.lastPollAt = null; S.lastPollMs = null; S.alignedNow = 0;
    S.final = newFinal(); S.lateSeen = new Set(); S.liveSince = Date.now();
    W.queue = []; W.qmap = new Map(); W.done = 0; W.failed = 0; W.startedAt = null; W.finishedAt = null; W.lastError = null; W.cache = 0; W.reads = 0;
    build(day); load(day);
  }
  /* other modules (ema-x) are told when a 5-min bucket has closed and its candles are final */
  const closeListeners = [];
  let busy = false;
  async function tick() {
    if (busy || !quoteBatch) return; busy = true;
    try {
      const t = Date.now(), day = ymd(t), m = minIST(t), wd = new Date(t + IST).getUTCDay();
      const special = exchangeSession(t);
      S.specialSession = special.special ? special : null;
      if (special.special) {
        if (special.tradingDay && m >= special.openMin - 15 && m < special.closeMin + 1) {
          if (S.day !== day) resetDay(day);
          wsRegister(day); // data-only stock-option registration; no strategy evaluation or entries
        }
        return;
      }
      if (wd === 0 || wd === 6) return;
      const holiday = isHol_(day);            // NSE holiday: no session, no evening cache of it — the night cache of the previous session still runs
      /* after the close, and through the night until 08:00: fill the disk cache for the next
         session (at night the session to cache is the previous weekday) */
      if (m >= CLOSE_MIN + 5 && !holiday && S.day === day && S.recDay !== day) reconcileDay(day);   // T83: 15:35
      if (m >= 15 * 60 + 40 && !holiday) { eveningWarm(day).catch(() => {}); return; }
      if (m < 8 * 60) { let pd = plusDays(day, -1); while ([0, 6].includes(new Date(pd + 'T00:00:00Z').getUTCDay()) || isHol_(pd)) pd = plusDays(pd, -1); eveningWarm(pd).catch(() => {}); return; }
      if (holiday) return;
      if (m < 8 * 60 || m >= CLOSE_MIN + 2) return;
      if (S.day !== day) resetDay(day);
      wsRegister(day);                                                       // T84 (no-op once registered for the day)
      /* warm-up from 08:00; after the open, instruments that joined late also read today */
      const late = m >= OPEN_MIN + TF, holeFrom = atIST(day, 9, 15) + TF_MS;
      for (const pass of ['STOCK', 'OPT']) for (const it of S.items.values()) {      // stocks first
        if ((it.kind === 'STOCK') !== (pass === 'STOCK')) continue;
        /* past sessions straight from the disk cache when they are there (no request) */
        if (!it.past && !it.warming && !it.cacheTried) { it.cacheTried = true; if (pastFromCache(it, day)) W.cache++; }
        const needToday = late && !it.todayRead && (it.liveFrom === null || it.liveFrom >= holeFrom);
        if (!it.past || needToday) want(it, needToday);
      }
      warmLoop(day).catch(() => {});
      upTodayLoop(day).catch(() => {});
      if (m < OPEN_MIN) return;
      const bySeg = new Map();
      for (const it of S.items.values()) { if (!bySeg.has(it.segment)) bySeg.set(it.segment, []); bySeg.get(it.segment).push(it); }
      for (const [seg, list] of bySeg) {
        const raw = await quoteAll(seg, list.map((x) => x.securityId));
        for (const it of list) { const q = raw[it.securityId]; if (q) sample(it, q, t, day); }
      }
      /* a poll gap over 2 minutes in the session leaves holes: read today again for all */
      if (S.lastPollMs && t - S.lastPollMs > 120e3 && m < CLOSE_MIN) {
        S.notes.push(`poll gap ${Math.round((t - S.lastPollMs) / 1000)} s at ${hmOf(t)} — today re-read`);
        for (const it of S.items.values()) { it.todayRead = false; it.liveFrom = t; }
      }
      S.polls++; S.lastPollAt = new Date(t).toISOString(); S.lastPollMs = t;
      const lastClosed = bucketOf(day, Math.min(m, CLOSE_MIN)) - TF_MS;
      for (let b = atIST(day, 9, 15); b <= lastClosed; b += TF_MS) {
        if (S.closed.has(b) || t < b + TF_MS + 1500) continue;
        for (const it of S.items.values()) if (it.snap && it.snap.start === b) closeSnap(it, it.snap);
        evaluate(b, day); S.closed.add(b);
        for (const fn of closeListeners) { try { fn(b, day); } catch (e) { S.lastError = `close listener: ${e.message}`; } }
      }
      /* T77: the decisions — only on FINAL bars (closed + lag + exchange minutes); a WAIT is retried every tick */
      decideFinal(day, t);
      if (!S.savedAt || t - S.savedAt > 60e3) { S.savedAt = t; save(); }
      S.lastError = null;
    } catch (e) { S.lastError = e.message; }
    finally { busy = false; }
  }
  const TICK_MS = Math.max(1000, Number(process.env.EMA_CROSS_TICK_MS || 3000));
  if (!deps.noTimer) setInterval(() => { tick(); }, TICK_MS);

  /* ── T83: decide every 5-min bucket at its close + the WebSocket close grace (option-system candles.close_grace_ms,
     1.5 s), not on the next 3-s tick. The scanner's FINAL door answers from the WebSocket-trade bar; a bucket the feed did
     not cover still waits on the REST door (retried by every tick, as before). ── */
  const GRACE_MS = isNum(deps.closeGraceMs) ? deps.closeGraceMs
    : (() => { try { return require('./ema-scanner/config.js').load().candles.wsCloseGraceMs; } catch (e) { console.error('[ema-cross] scanner config:', e.message, '— close grace 1.5 s'); return 1500; } })();
  function onBoundary(t = Date.now()) {
    if (exchangeSession(t).readOnly) return 0;
    const day = ymd(t), m = minIST(t);
    if (S.day !== day || m < OPEN_MIN || m > CLOSE_MIN + 1) return 0;
    try { const n = decideFinal(day, t); if (n) S.boundary = { at: new Date(t).toISOString(), decided: n }; return n; }
    catch (e) { S.lastError = `boundary: ${e.message}`; return 0; }
  }
  function armBoundary() {
    const t = Date.now();
    let next = Math.floor(t / TF_MS) * TF_MS + GRACE_MS + 150;            // IST 5-min marks are epoch multiples of 5 min (+5:30)
    if (next <= t) next += TF_MS;
    const h = setTimeout(() => { onBoundary(); armBoundary(); }, next - t);
    if (h.unref) h.unref();
  }
  if (!deps.noTimer) armBoundary();

  /* ── T84: ema-cross's stock ladder (ATM ±3, blast-ladder) gets one WebSocket candle builder per contract (ws-bars) ── */
  const wsb = () => (deps.wsBars !== undefined ? deps.wsBars : deps.noTimer ? null : WSB.peek());
  function wsRegister(day) {
    const W = wsb(); if (!W || (S.wsReg && S.wsReg.W === W && S.wsReg.day === day)) return false;
    const list = [...S.items.values()].filter((it) => it.kind !== 'STOCK').map((it) => ({ key: it.key, seg: it.segment, id: it.securityId, sym: it.sym, type: it.type, strike: it.strike, expiry: it.expiry, src: 'STOCK' }));
    if (!list.length) return false;
    try { W.registerOptions(list, { replace: 'STOCK' }); S.wsReg = { W, day, contracts: list.length }; return true; }
    catch (e) { S.lastError = `ws register: ${e.message}`; return false; }
  }

  /* ── T83: the 15:35 RECONCILE — every WebSocket-decided stock bar against the official exchange minutes (the scanner's REST
     minutes, already read by its sweep: no new call). Every mismatching bar → ema-cross-reconcile-<day>.jsonl; an alert on it
     KEEPS everything it said and gets a `reconcile` flag. ── */
  function reconcileDay(day) {
    S.recDay = day;
    const src = finalSource(), at = new Date(Date.now()).toISOString();
    if (!src || typeof src.reconcile !== 'function') { S.reconcile = { day, at, error: 'no reconcile source (the EMA scanner is not mounted)' }; return S.reconcile; }
    const sum = { day, at, stocks: 0, bars: 0, match: 0, mismatch: 0, unverifiable: 0, alertsChecked: 0, alertsFlagged: 0, alertsOfficial: 0 };
    const byBar = new Map();
    for (const a of S.stockAlerts) { const k = `${a.symbol}|${a.at - TF_MS}`; if (!byBar.has(k)) byBar.set(k, []); byBar.get(k).push(a); }
    for (const a of S.alerts) if (a.kind === 'STOCK' && !a.fromHistory) { const k = `${a.symbol}|${a.at - TF_MS}`; if (!byBar.has(k)) byBar.set(k, []); byBar.get(k).push(a); }
    const out = [];
    for (const it of S.items.values()) {
      if (it.kind !== 'STOCK') continue;
      let rows = [];
      try { rows = src.reconcile(it.sym, TF, day) || []; } catch (e) { S.lastError = `reconcile ${it.sym}: ${e.message}`; continue; }
      if (!rows.length) continue;
      sum.stocks++;
      for (const r of rows) {
        sum.bars++; sum[r.status === 'MATCH' ? 'match' : r.status === 'MISMATCH' ? 'mismatch' : 'unverifiable']++;
        const touched = byBar.get(`${it.sym}|${r.t}`) || [];
        for (const a of touched) { a.reconcile = { status: r.status, fields: r.fields, ws: r.ws, official: r.official, at }; sum.alertsChecked++; if (r.status === 'MISMATCH') sum.alertsFlagged++; }
        if (r.status === 'MISMATCH') out.push({ at, kind: 'BAR_MISMATCH', symbol: it.sym, candle: `${hmOf(r.t)}-${hmOf(r.t + TF_MS)}`, barT: r.t, fields: r.fields, ws: r.ws, official: r.official,
          alerts: touched.map((a) => a.id), alertKept: true, note: 'the alert stays as emitted; this bar differs from the official exchange bar' });
      }
    }
    /* T128: a process restarted after 15:35 holds no WebSocket-decided bar of the day → it cannot reconcile; its zeros
       would overwrite the real summary. Keep the earlier process's DAY_SUMMARY (restored), else unknown = null, never 0. */
    if (!sum.stocks && !((S.final && S.final.decideLatMs) || []).length) {   // decided nothing in this process (a WS-dead day still decides via REST → keeps its summary)
      let prev = null;
      try { for (const l of fs.readFileSync(file(`ema-cross-latency-${day}.jsonl`), 'utf8').split('\n')) { if (!l) continue; let r; try { r = JSON.parse(l); } catch (e) { continue; } if (r && r.kind === 'DAY_SUMMARY' && r.reconcile && r.reconcile.stocks > 0) prev = r.reconcile; } }
      catch (e) { if (e.code !== 'ENOENT') S.lastError = `reconcile restore: ${e.message}`; }
      const why = 'this process holds no WebSocket-decided bar of the day (restarted after the 15:35 reconcile)';
      S.reconcile = prev ? { ...prev, restored: true, restoredAt: at, why: `${why}; numbers restored from the earlier process's DAY_SUMMARY` }
        : { day, at, stocks: 0, bars: null, match: null, mismatch: null, unverifiable: null, alertsChecked: null, alertsFlagged: null, alertsOfficial: null, restored: false, why: `${why}; no earlier DAY_SUMMARY for ${day} → unknown` };
      return S.reconcile;
    }
    for (const a of S.stockAlerts) if (!a.reconcile && a.src === 'rest') { a.reconcile = { status: 'OFFICIAL', fields: [], at }; sum.alertsOfficial++; }
    if (dir && out.length) { try { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(file(`ema-cross-reconcile-${day}.jsonl`), out.map((r) => JSON.stringify(r)).join('\n') + '\n'); } catch (e) { S.lastError = `reconcile log: ${e.message}`; } }
    S.reconcile = sum;
    latencyRow({ kind: 'DAY_SUMMARY', day, ...latencyView(), reconcile: sum });
    save();
    return sum;
  }

  function save() {
    if (!dir || !S.day) return;
    try {
      fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file(`ema-cross-${S.day}.json`), JSON.stringify({ day: S.day, savedAt: new Date().toISOString(), alerts: S.alerts, stockAlerts: S.stockAlerts, early: S.early, writerTraps: S.writerTraps }));
      /* today's closed candles (closes only — the EMAs need nothing else), so a restart does
         not have to read the whole day again from a broker */
      const items = {}; for (const it of S.items.values()) if (it.cand.size) items[it.key] = [...it.cand.values()].map((c) => [c.t, c.c, c.exact ? 1 : 0, c.o, c.h, c.l, c.provider || null, c.v ?? null]);   // OHLC kept (30-09): the ema-x chart and photos draw real candles after a restart
      const tmp = file(`ema-cross-candles-${S.day}.json.tmp`);
      /* T77: the last FINAL-decided bucket per stock, so a restart neither re-decides nor re-fires */
      const decided = {}; for (const it of S.items.values()) if (isNum(it.decidedT)) decided[it.key] = it.decidedT;
      fs.writeFileSync(tmp, JSON.stringify({ day: S.day, savedAt: Date.now(), lastClosed: S.closed.size ? Math.max(...S.closed) : null, items, decided })); fs.renameSync(tmp, file(`ema-cross-candles-${S.day}.json`));
    } catch (e) { S.lastError = `save: ${e.message}`; }
  }
  function load(day) {
    try { const j = JSON.parse(fs.readFileSync(file(`ema-cross-${day}.json`), 'utf8')); for (const a of j.alerts || []) push(a);
      for (const sa of j.stockAlerts || []) { if (S.stockAlerts.some((x) => x.id === sa.id)) continue; S.stockAlerts.push(sa); S.saBuckets.add(`${sa.symbol}|${sa.at - TF_MS}`); const k = `${sa.symbol}|${sa.lean}`; if (!(S.saLast.get(k) > sa.at)) S.saLast.set(k, sa.at); }
      for (const e of j.early || []) if (!S.early.some((x) => x.id === e.id)) S.early.push(e);
      for (const w of j.writerTraps || []) if (!S.writerTraps.some((x) => x.id === w.id)) { S.writerTraps.push(w); S.wtDone.add(`${w.symbol}|${w.lean}`); }
      S.notes.push(`restored ${S.alerts.length} alerts (${S.stockAlerts.length} stock alerts, ${S.early.length} fast alerts) from ${j.savedAt}`); } catch (_) {}
    try {
      const j = JSON.parse(fs.readFileSync(file(`ema-cross-candles-${day}.json`), 'utf8')); let n = 0;
      for (const [k, rows] of Object.entries(j.items || {})) { const it = S.items.get(k); if (!it) continue; for (const [t, c, ex, o, h, l, pv, v] of rows) it.cand.set(t, { t, o: o ?? c, h: h ?? c, l: l ?? c, c, v: v ?? null, exact: !!ex, provider: pv || null }); it.todayRead = true; it.restored = true; n++; }
      for (const [k, t] of Object.entries(j.decided || {})) { const it = S.items.get(k); if (it && isNum(t)) it.decidedT = t; }   // T77: frozen from here on
      if (j.lastClosed) for (let b = atIST(day, 9, 15); b <= j.lastClosed; b += TF_MS) S.closed.add(b);
      /* candles closed between the save and now are missing: evaluated as they are, and
         re-read from Upstox in the background to fill the gap exactly */
      /* 2026-09-30: a refill is one Upstox call per instrument (3142) — three restarts spent
         Upstox's whole budget and the ORB confirms starved. The EMAs use closes only and the
         feeds carry on from the restart, so a short gap (< 10 min) is not re-read. */
      const gapMin = (Date.now() - Number(j.savedAt || 0)) / 60e3;
      if (gapMin >= 10) for (const it of S.items.values()) if (it.restored) { const e = { key: it.key, today: true, upOnlyRefill: true }; W.queue.push(e); W.qmap.set(it.key, e); }
      S.notes.push(`restored today's candles of ${n} instruments (saved ${hmOf(j.savedAt)}); ${gapMin >= 10 ? 'the gap since then is re-read from Upstox' : 'gap under 10 min — not re-read (feeds carry on)'}`);
    } catch (_) {}
  }

  /* A16 (owner, 2026-10-12): no message-channel field in any answer — rows restored from an older file may still carry one */
  const noMsg = (o) => { if (!o || typeof o !== 'object') return o; const { telegram, ...rest } = o; void telegram; return rest; };
  function view() {
    const t = Date.now(), its = [...S.items.values()];
    const F = (() => { try { const f = require('./dhan-tick-feed').peek(); return f ? f.status() : null; } catch (_) { return null; } })();
    const byKey = S.items;
    const alerts = S.alerts.slice(-1500).sort((a, b) => b.at - a.at || a.symbol.localeCompare(b.symbol)).map((a) => {
      const it = byKey.get(a.key);
      return { ...a, ltp: it ? it.ltp : null, chgFromAlert: it && it.ltp && a.close ? r2(((it.ltp - a.close) / a.close) * 100) : null, stillAligned: it ? it.state : null };
    });
    return { ok: true, day: S.day, at: new Date(t).toISOString(), candleBars: 'sampled', candleBarsWhy: 'the live 5-min candles shown here are quote samples (display only); every alert carries its own .bars (ws-trades / official) — alerts never fire on a sampled candle (T77)',
      rule: 'FINAL 5-min candle (the EMA scanner\'s own bar: WebSocket trades closed at end + close grace; where the feed did not cover the bar, exchange 1-min minutes closed + finalize lag): EMA9 > EMA21 > EMA50 and close > EMA50, false on the candle before (new alignment). Stamped with the candle close time; never re-fired or flipped. Raw list: every instrument, BUY side; contracts only on exchange candles (no intraday exchange source → their sampled candles never alert).',
      stockRule: `STOCK ALERTS (a rule, not a backtest): the stock's own 5-min EMA 9/21/50 on FINAL candles newly aligned up (CALL side) or down (PUT side); one per stock per side per ${SAC.cooldownMin} min; only between minute ${SAC.fromMin} and ${SAC.toMin} of the day (09:30–15:00 by default); score 5 + 2 volume ≥ ${SAC.volX}× + 1 two same-side contracts aligned + 1 day move agrees; CALL/PUT at 7+, else WAIT; page only.`,
      stockAlerts: S.stockAlerts.slice().sort((p, q) => q.at - p.at || q.score - p.score).map((sa) => { const it = byKey.get('S:' + sa.symbol);
        return { ...noMsg(sa), info: 'INFO_ONLY', ltp: it ? it.ltp : null, sinceAlertPct: it && it.ltp && sa.close ? r2(((it.ltp - sa.close) / sa.close) * 100 * (sa.lean === 'CALL' ? 1 : -1)) : null }; }),
      /* owner 2026-10-13 item 6a: stock EMA cross alerts stay INFO_ONLY (label only — alerts-engine emaCross is off; docs/249 §5) */
      stockAlertsInfo: 'INFO_ONLY',
      scorecard: scorecard(), stockSkipped: S.saSkipped,
      latency: latencyView(), reconcile: S.reconcile || null, wsLadder: S.wsReg ? { day: S.wsReg.day, contracts: S.wsReg.contracts } : null,
      final: { source: (() => { const s = finalSource(); return s && typeof s.finalAt === 'function' ? (s.ws ? 'EMA scanner FINAL bars — WebSocket trades (close + grace), REST 1-min where the feed did not cover' : 'EMA scanner FINAL bars (exchange 1-min)') : null; })(),
               finalizeLagSec: lagMs / 1000, closeGraceMs: GRACE_MS,
               ...S.final, decideLatMs: undefined, bySrc: { ...S.final.bySrc }, waits: { ...S.final.waits }, examples: S.final.examples.slice(),
               waiting: its.filter((x) => x.kind === 'STOCK' && x.wait).slice(0, 20).map((x) => ({ symbol: x.sym, candle: x.wait.candle, reason: x.wait.reason, detail: x.wait.detail })),
               lateTickFile: S.day ? `ema-cross-late-ticks-${S.day}.jsonl` : null },
      early: S.early.slice().sort((p, q) => q.triggerAt - p.triggerAt).map((e) => ({ ...noMsg(e), info: 'INFO_ONLY' })), earlyCard: earlyCard(),
      writerTraps: S.writerTraps.slice().sort((p, q) => q.at - p.at).map((w) => { const st = byKey.get('S:' + w.symbol); return { ...noMsg(w), ltp: st ? st.ltp : null }; }),
      writerRule: `OI / WRITER TRAP — WATCH ONLY: 554 days of NSE bhavcopy showed no next-day edge (50% / 47%), so side is always WAIT and nothing is sent; the move after each is recorded live. Definition: a 5-min close beyond the stock's biggest-OI CE (or PE) strike of the open, while that contract's OI has fallen ≥ ${SAC.oiDropPct}% since the open = those writers are trapped and buying back (short-covering). Once per stock per side per day. Score 6 + OI fall ≥ 10% + volume ≥ ${SAC.volX}× + day move agrees; CALL/PUT at 7+, else WAIT.`,
      earlyRule: 'FAST ALERT (a rule, not a backtest): ⚡ when the live price passes the price at which the forming 5-min candle would complete the EMA 9/21/50 alignment (by 0.05 %, 2 ticks in a row); CONFIRMED or CANCELLED at the candle close. The closed-candle stock alert is unchanged.',
      counts: { instruments: its.length, stocks: its.filter((x) => x.kind === 'STOCK').length, contracts: its.filter((x) => x.kind !== 'STOCK').length,
                priced: its.filter((x) => x.ltp !== null).length, warm: its.filter((x) => x.past).length, short: its.filter((x) => x.short).length,
                alignedNow: S.alignedNow, stockAlerts: S.stockAlerts.length, alerts: S.alerts.length, alertsLive: S.alerts.filter((a) => !a.fromHistory).length, unresolved: S.unresolved.length },
      warm: { queue: W.queue.length, done: W.done, failed: W.failed, rateHits: W.rateHits || 0, upstoxToday: W.upToday || 0, restAsked: S.restAsked || 0, bySrc: S.bySrc || {}, restSkipped: S.restSkipped || 0, restError: S.restError || null, fromFeeds: S.fromFeeds || 0, reads: W.reads, cache: W.cache, startedAt: W.startedAt, finishedAt: W.finishedAt, lastError: W.lastError, etaMin: W.queue.length ? Math.ceil((W.queue.length * 0.3) / 60) : 0 },
      live: { polls: S.polls, lastPollAt: S.lastPollAt, lastError: S.lastError, lastEval: S.lastEval, evalMs: S.evalMs },
      feed: F ? { live: F.live, wanted: F.wanted, subscribed: F.subscribed, overLimit: F.stats ? F.stats.overLimit : null } : null,
      evening: { day: E.day, queue: E.queue.length, done: E.done, failed: E.failed, finishedAt: E.finishedAt, lastError: E.lastError, upstox: !!upstox(),
                 lanes: Object.fromEntries(Object.entries(E.lanes).map(([k, v]) => [k, { done: v.done, rateHits: v.rateHits, pausedSec: Math.max(0, Math.round((v.pauseUntil - Date.now()) / 1000)), lastError: v.lastError }])) },
      expiry: S.cfg ? S.cfg.expiry : null, lists: S.cfg ? (S.cfg.lists || []).map((l) => l.list) : [],
      ladder: ladder ? { lastEnsure: S.ladder || null, eveningAdded: E.ladderAdded || 0, file: S.cfg && S.cfg.ladder ? S.cfg.ladder : null } : null,
      alerts, unresolved: S.unresolved.slice(0, 50), notes: S.notes.slice(-10) };
  }
  if (app && typeof app.get === 'function') {
    app.get('/api/orb-scanner/ema-cross', (_req, res) => res.json(view()));
  }
  return { S, W, E, SAC, tick, eveningWarm, view, evaluate, decideFinal, warmOne, closeSnap, seriesOf, hist, onClose: (fn) => closeListeners.push(fn),
           TF_MS, lagMs, onBoundary, reconcileDay, latencyView, wsRegister, GRACE_MS,
           _internals: { to5m, crossings, parts, aligned, quoteAll, stockAlert, partsDown, triggers, early, resolveEarly, writerTrap, measure, applyToday, frozen, save, load } };
};
module.exports.to5m = to5m;
module.exports.crossings = crossings;
module.exports.triggers = triggers;
