'use strict';
/**
 * ema-scanner — Step 5: the live loop, the routes and the SSE push.
 *
 *   require('./ema-scanner')(app, deps)        (mounted like orb-scanner; see
 *                                               docs/EMA-SCANNER-05-APPROVAL-PACKAGE.md)
 *
 * PAPER ONLY. There is no order code on any path in this directory, no order route,
 * and no order button on the page. The only writes are this module's own files under
 * data/ema-scanner/ (paper book, daily report, the equity tail bars).
 *
 * THE LOOP (every live.pollSec, default 10 s) — decision D1, hybrid:
 *   1. warm-up runs in the background, one symbol at a time on dhan-history's paced
 *      chart lane: 1-min history for the warm-up window + daily bars. A symbol is not
 *      scanned until its warm-up is done.
 *   2. one quote call for every stock (NSE_EQ) and one for the indices (IDX_I) feeds
 *      each CandleBuilder's forming minute — sampled candles, for DISPLAY only.
 *   3. FIX ROUND 1 (docs/199, 2026-10-09) — the decision path:
 *      · EVERY symbol is read exactly (Dhan REST 1-min, today) after EVERY bar close of
 *        any signal timeframe — one read per symbol serves 3m, 5m and 15m; no near-cross
 *        subset, no per-bar cap. The reads run as one continuous sweep, oldest-read first,
 *        paced by dhan-rate's data lane (see config live._sweep for the rate math).
 *      · each timeframe is decided at its OWN bar ends (3m at multiples of 3, 5m at every
 *        5-minute close, 15m at every 15-minute close), in order, each bar once.
 *      · a bar is decided only when it is FINAL: all its minutes are REST minutes read at
 *        least finalizeLagSec after they ended. Otherwise WAIT "CANDLE NOT FINAL" and the
 *        symbol is read again the next minute. A decided bar's minutes are FROZEN; a later
 *        revision is logged as LATE_TICK (late-ticks-<day>.jsonl), never applied silently.
 *      · ONE path decides live bars and bars that closed while the scanner was down
 *        (decideSymbol). A decision made after the cross bar stopped being the newest
 *        closed bar is a NEW event with its real timestamps and late: true.
 *      · the engine's state (and which bar each symbol+tf decided last) is saved with the
 *        ledger (engine-<day>.json) and loaded on restart.
 *      · the ledger (cards-<day>.jsonl) has ONE writer (scanner.lock) and write-once ids.
 *   4. an ELIGIBLE card → options.pickOption → paper-book.open. Any cross →
 *      paper-book.onCross (reverse exit). Open positions are marked from one NSE_FNO
 *      quote call each poll; SL / target / 15:15 square-off apply.
 *   5. at live.reportHHMM the day report is written (JSON + Gujarati markdown), and
 *      the equity 15:15-15:30 minutes built from quotes are saved so tomorrow's
 *      history is not missing them (Dhan's equity intraday stops at 15:14).
 *
 * TOKEN: this module never mints. dhan-history reads the existing token through
 * dhan-auth; quotes go through the host's quoteBatch (the live connector). No
 * WebSocket is opened (D1 option a is a separate, measured step).
 */

const fs = require('fs');
const path = require('path');
const CFG = require('./config');
const C = require('./candles');
const OF = require('../option-freshness');   // 26-11 owner: option LTP freshness on the board's option legs
const SESSION = require('./session');
const I = require('./indicators');
const S = require('./signals');
const O = require('./options');
const { PaperBook } = require('./paper-book');
const R = require('./report');
const IVOI = require('./ivoi');
const MC_ = (() => { try { return require('../market-calendar'); } catch (_) { return null; } })(); const isHol_ = (day) => !!(MC_ && MC_.isHoliday(day));   /* NSE holidays (config/market-holidays.json), 02-10-2026 */

const MIN = 60e3;
const LIVE = { current: null };       // T77: the mounted scanner's read-only FINAL-bar door (module.exports.peek)
const isNum =(v) => typeof v === 'number' && Number.isFinite(v);
const minusDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') - n * 86400e3).toISOString().slice(0, 10);
/* the warm cache format: v2 = written by fix round 1, ONE vendor (Dhan) — a v1 file may hold
   Upstox minutes (docs/199 C1) and is never read again */
const WARM_V = 2;

/* ── SINGLE WRITER (docs/199 D1: two scanner processes appended to one cards file) ──
   data/ema-scanner/scanner.lock holds { pid, startedAt }. A mount that cannot take it does
   not write the ledger, the engine state, the late-tick log, the report or the tail — it
   says so in health. A lock is stale (taken over) when its process is gone or it has not
   been refreshed for LOCK_STALE_MS; the holder refreshes it on every tick. */
const LOCK_STALE_MS = 3 * 60e3;
const HELD = global.__emaScannerLocks || (global.__emaScannerLocks = new Set());
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
function takeLock(dir) {
  const f = path.join(dir, 'scanner.lock');
  if (HELD.has(f)) return { ok: false, file: f, why: 'another scanner mount in this process holds the ledger' };
  const body = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() });
  try { fs.writeFileSync(f, body, { flag: 'wx' }); HELD.add(f); return { ok: true, file: f }; }
  catch (e) { if (e.code !== 'EEXIST') return { ok: false, file: f, why: e.message }; }
  let j = null, age = Infinity;
  try { j = require('../safe-write').readJsonSync(f, { fallback: null }); age = Date.now() - fs.statSync(f).mtimeMs; } catch (_) { /* unreadable = stale */ }
  if (j && j.pid && j.pid !== process.pid && pidAlive(j.pid) && age < LOCK_STALE_MS) return { ok: false, file: f, why: `process ${j.pid} holds the ledger (since ${j.startedAt})` };
  try { fs.writeFileSync(f, body); HELD.add(f); return { ok: true, file: f, tookOver: j ? j.pid : null }; } catch (e) { return { ok: false, file: f, why: e.message }; }
}

module.exports = function mountEmaScanner(app, deps = {}) {
  const cfg = deps.cfg || CFG.load();
  const sessionCalendar = deps.calendar || MC_;
  const now = deps.now || (() => Date.now());
  const dayOf = (ms) => C.istParts(ms, cfg).day;
  const minOf = (ms) => C.istParts(ms, cfg).minOfDay;
  /* the scanner's own history reader goes AHEAD of bulk backfills in the shared data lane
     (same lane, same gap — only the order of waiting calls changes; see dhan-rate) */
  const hist = deps.hist || new (require('../dhan-history'))({ priority: 'high' });
  /* 2026-09-29: warm-up reads (days of history) go at ORDINARY priority. Measured today:
     after a mid-day restart the warm-up held the shared Dhan data lane at high priority
     for ~15 minutes and the ORB scanner's reads waited behind it. The bar-close exact
     re-reads (the ones that decide a signal) keep the high-priority instance. */
  const histWarm = deps.hist || new (require('../dhan-history'))({});
  /* ONE VENDOR (fix round 1, docs/199 C1): dhan-history answers 1-min calls from Upstox / 5paisa
     while Dhan refuses. The scanner's own instances never do: a refused read is a WAIT
     ("STALE DATA") and is retried, never a different vendor's minute in the EMA history. */
  if (!deps.hist) { hist.noUpstoxFallback = true; histWarm.noUpstoxFallback = true; }
  const quoteBatch = deps.quoteBatch || null;
  const universe = deps.universe || (() => []);
  const dir = deps.dir || null;                     // null = memory only (tests)
  /* PAST DAYS from Upstox (owner, 2026-09-28: "upstox connector banavo"): the warm-up's
     history before today comes from the separate Upstox account, so it no longer waits in
     Dhan's shared data lane. Today's bars — the ones a cross is decided on — stay on Dhan.
     No token, an unmapped instrument, a refused call or a bad reply → the whole range is
     read from Dhan exactly as before (never a half-filled history). */
  const HC = cfg.history || {};
  const upSource = HC.priorDaysSource === 'upstox';
  const up = deps.upstox !== undefined ? deps.upstox
    : (upSource ? new (require('./upstox-history').UpstoxHistory)({ dir: dir ? require('path').join(dir, 'warm') : null }) : null);
  let upAuthFailAt = 0;
  const upUsable = () => !!(up && upSource && up.enabled() && (!upAuthFailAt || now() - upAuthFailAt > (Number(HC.upstoxAuthRetryMin) || 30) * 60e3));
  /* SCANNER ONLY (the owner's choice, 2026-09-26: "only scanner … baki hu joish"):
     crosses, score, gates and the matching option are shown; no paper position is
     opened, marked or reported. The decision is the owner's. */
  const scannerOnly = !!deps.scannerOnly;
  const sw = deps.safeWrite || require('../safe-write');
  const charges = deps.charges || require('../charges').roundTripCharges;
  const tfs = [...new Set([...cfg.timeframes.signalMin, cfg.timeframes.trendMin])].sort((a, b) => a - b);


  if (dir) fs.mkdirSync(dir, { recursive: true });
  const lock = dir ? takeLock(dir) : { ok: true, file: null };
  const writer = lock.ok;                           // false → this mount never writes the ledger
  const RETRY_MS = 10 * MIN;
  const lagMs = cfg.candles.finalizeLagSec * 1000;
  const DEC_TFS = [...cfg.timeframes.signalMin].sort((a, b) => a - b);
  /* no signal from a bar that ends after 15:15 (equity intraday end; Dhan serves no equity
     minute after 15:14) — applied to every symbol so the rule is one rule */
  const lastDecMin = cfg._derived.equityEndMin;   // base value; per day use lastDecMinFor(day)
  const lastDecMinFor = (day) => { const m = require('./config').equityEndMinFor(cfg, day); return m === null ? lastDecMin : m; };
  const tzSuffix = (() => { const m = cfg.session.tzOffsetMin, a = Math.abs(m); return `${m < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`; })();
  const isoLocal = (ms) => new Date(ms + cfg._derived.tzOffsetMs).toISOString().slice(0, 19) + tzSuffix;
  /* the stable, write-once event id (docs/199 D2): SYMBOL_<TF>M_<cross close ISO IST>_<BULL|BEAR> */
  const idOf = (c) => c.id || `${c.symbol}_${c.tf}M_${isoLocal(c.barEnd)}_${c.cross === 'UP' ? 'BULL' : 'BEAR'}`;
  const book = new PaperBook({ cfg, file: dir ? path.join(dir, 'paper-book.json') : null, now, charges, safeWrite: sw, istDay: dayOf, paperGate: deps.paperGate || null });
  if (deps.paperGate && typeof deps.paperGate.register === 'function') deps.paperGate.register('ema-scanner-paper', () => book.day(dayOf(now())).open.map((p) => p.gateId));
  const st = {
    day: null, engine: new S.SignalEngine(cfg),
    sym: new Map(),          // symbol → { kind, builder, warm, warmError, daily, lastExactAt, lastCard }
    cards: [],               // today's cross cards (all states), newest last
    picks: new Map(),        // card key → pick
    lastBarEnd: null,        // last processed smallest-tf bar end
    legs: new Map(),         // 'SYM|CE' → the ATM option leg with its own candle builder (option-chart EMA)
    optCrosses: [],          // today's EMA crosses on option premium charts
    /* the LAST SESSION (owner, 2026-09-26: "kal no hoy old data show thavo joie, jem broker ma"):
       like a broker chart after the close, the previous trading day's crosses stay visible —
       either kept from the live run, or replayed from Dhan's 1-min history after warm-up */
    last: { day: null, cards: [], optCrosses: [], source: null, keys: new Set() },
    replayBan: undefined,
    reportDone: null, tailSaved: null, repick: [],
    warmup: { running: false, done: 0, total: 0, errors: 0, startedAt: null, finishedAt: null },
    health: { polls: 0, quoteMisses: 0, exactReads: 0, exactFailed: 0, decided: 0, errors: 0, lastError: null, lastPollAt: null, lastQuoteAt: null,
      waits: {}, lateTicks: 0, duplicateRefused: 0, writer, lock: lock.ok ? (lock.tookOver ? `taken over from stale pid ${lock.tookOver}` : 'held') : `REFUSED — ${lock.why}` },
    startedAt: now(),        // bars that closed before this are decided as catch-up (late, real timestamps)
    ids: new Set(),          // today's event ids in the ledger (write-once)
    doneBy: {},              // symbol → { tf → last decided bar start } restored from engine-<day>.json
    waitLog: [],             // the newest WAIT decisions/reasons (for the page)
    spot: { sig: null, since: null, frozen: false },
  };
  if (!writer) { st.health.errors++; st.health.lastError = `ledger lock not taken (${lock.why}) — this mount does not write cards`; }
  /* T83 / T84 (owner 2026-10-12, docs/198 §46-58): the Dhan WebSocket trades into these builders' WS layer (stocks,
     indices) and into one builder per option contract — ema-scanner/ws-bars.js routes, candles.js builds. */
  const ws = cfg.ws && cfg.ws.enabled ? require('./ws-bars').create({ cfg, now, dir: dir ? path.join(dir, 'ws-bars') : null, writer,
    /* a test with a fake broker (deps.hist) never reaches the real process feed unless it hands one in (deps.wsFeed) */
    feed: deps.wsFeed !== undefined ? deps.wsFeed : deps.hist ? () => null : undefined, estimate: deps.wsEstimate, calendar: deps.wsCalendar || sessionCalendar, timer: !deps.noTimer }) : null;
  /* IV + OI, point-in-time (fix round 2, docs/199 X10 — ema-scanner/ivoi.js). The store keeps every
     observation with the time the bot knew it; a decision reads only what was known by its bar's
     close. Only the ledger-lock holder writes data/ema-scanner/iv-history/. */
  const IVON = !!(cfg.ivoi && cfg.ivoi.enabled);
  const ivs = new IVOI.IvOiStore({ cfg, dir, writer, now, dayOf });
  /* THE OI CONTRACTS of a symbol for the day: the CE and the PE at the listed strike nearest the
     PREVIOUS session's close, current expiry — chosen from data known before the open, FIXED for the
     whole day. So a restart picks exactly the same contracts, and a 15-minute OI change is always
     one contract against itself. (The option-chart legs re-pick when the stock moves; an OI series
     that followed them would depend on when that re-pick happened.) On a big-move day the contract
     drifts away from the money; its OI change is still that contract's, and the card names the strike. */
  function oiLegsOf(x) {
    if (!IVON || !st.day || !x.id) return null;
    if (x.oiLegs && x.oiLegs.day === st.day) return x.oiLegs.ok ? x.oiLegs : null;
    const fail = (why) => { x.oiLegs = { day: st.day, ok: false, why: String(why || 'unknown').slice(0, 120) }; return null; };
    let ref = null;
    const prior = (x.dailyCloses || []).filter((r) => r.day < st.day);
    if (prior.length) ref = prior[prior.length - 1].close;
    if (!isNum(ref)) { const b = x.builder.bars1m().filter((m) => dayOf(m.t) < st.day); if (b.length) ref = b[b.length - 1].c; }
    if (!isNum(ref)) return fail('no previous close');
    try {
      const ex = O.pickExpiry(hist.expiries(x.symbol), st.day, cfg);
      if (!ex.expiry) return fail(ex.why);
      const ks = hist.strikes(x.symbol, ex.expiry);
      const k = O.chooseStrike(ks, ref, 'CE', { ...cfg, option: { ...cfg.option, strikeMode: 'ATM' } });
      if (k === null) return fail('no listed strike');
      const ce = hist.resolveOption(x.symbol, { expiry: ex.expiry, strike: k, type: 'CE' });
      const pe = hist.resolveOption(x.symbol, { expiry: ex.expiry, strike: k, type: 'PE' });
      if (!ce || !pe) return fail('ATM contract not in the scrip master');
      x.oiLegs = { day: st.day, ok: true, ref, strike: k, expiry: ex.expiry,
        ce: { securityId: String(ce.securityId), segment: ce.segment }, pe: { securityId: String(pe.securityId), segment: pe.segment } };
      return x.oiLegs;
    } catch (e) { return fail(e.message); }
  }
  /* the IV records the host holds now (no call): stocks from the chain sweep, indices from the
     connector's chain cache. Only records of the scanner's own day are taken (a record of an
     earlier day must never be appended to that day's history after the fact). */
  function observeHostIv() {
    if (!IVON || !deps.optionSnap || !st.day) return;
    for (const x of st.sym.values()) {
      if (!x.warm) continue;
      let snap = null;
      try { snap = deps.optionSnap(x.symbol); } catch (e) { err(e); continue; }
      if (snap && isNum(Number(snap.at)) && dayOf(Number(snap.at)) === st.day) ivs.observeIv(x.symbol, snap);
    }
  }
  const clients = new Set();

  const symbols = () => {
    const stocks = (universe() || []).map((s) => String(s).toUpperCase());
    return [...new Set([...cfg.live.indices.map((s) => s.toUpperCase()), ...stocks])];
  };
  function entry(s) {
    let x = st.sym.get(s);
    if (!x) {
      const id = hist.resolve(s);
      x = { symbol: s, id, kind: id ? id.kind : null, builder: new C.CandleBuilder(cfg, s, ['SENSEX', 'BANKEX'].includes(s) ? 'BSE_INDEX' : id && id.segment || 'NSE_EQ', sessionCalendar), warm: false, warmError: id ? null : 'no Dhan securityId', warmErrorAt: null, daily: null, lastExactAt: null,
        done: { ...(st.doneBy[s] || {}) }, wait: {}, lastReadAt: null, lastTryAt: null, retryAt: null };
      /* a WebSocket trade for a sealed minute goes to the light ws-bars log (they can come by the hundred) */
      x.builder.onLate = (e) => (e.kind === 'WS_LATE_TICK' && ws ? ws.late(x.symbol, e) : lateTick(x, e));
      if (ws && id) ws.registerUnderlying(id.segment, id.securityId, x.builder, { symbol: s, kind: id.kind });
      st.sym.set(s, x);
    }
    return x;
  }
  const err = (e) => { st.health.errors++; st.health.lastError = String((e && e.message) || e).slice(0, 200); };

  /* ── SSE (D2) ── */
  function push(event, data) {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) { try { res.write(msg); } catch (_) { clients.delete(res); } }
  }

  /* ── WARM CACHE (owner, 2026-09-28: "scanning saru thay") ──
     A restart used to download every symbol's ~15 calendar days of 1-min bars again:
     3 intraday windows + 1 daily call per symbol, 215 symbols + 440 option legs, on the
     same Dhan chart lane the rest of the bot uses — measured 2026-09-28 13:16, 14 symbols
     warmed in 10 minutes. The days BEFORE today never change, so they are kept on disk
     (data/ema-scanner/warm/) and only the missing days are asked for: a same-day restart
     is 1 intraday call per symbol, the daily bars 0. Today's bars always come from Dhan. */
  const warmDir = dir ? path.join(dir, 'warm') : null;
  if (warmDir) {
    fs.mkdirSync(warmDir, { recursive: true });
    try {        // expired option contracts' files: kept 20 days, then dropped (the scanner's own cache, never user data)
      for (const f of fs.readdirSync(warmDir)) { const p = path.join(warmDir, f); if (Date.now() - fs.statSync(p).mtimeMs > 20 * 86400e3) fs.unlinkSync(p); }
    } catch (_) { /* a cache that cannot be tidied is still a cache */ }
  }
  const warmFile = (key, kind) => (warmDir ? path.join(warmDir, `${String(key).replace(/[^A-Za-z0-9_-]/g, '_')}.${kind}.json`) : null);
  const readJson = (f) => { try { return f && fs.existsSync(f) ? require('../safe-write').readJsonSync(f, { fallback: null }) : null; } catch (_) { return null; } };
  async function intradayCached(key, id, from, today, desc = null) {
    const f = warmFile(key, '1m');
    const c = readJson(f);
    let rows, hit = false;
    const vendor = upSource ? 'upstox+dhan' : 'dhan';
    if (c && c.v === WARM_V && c.vendor === vendor && Array.isArray(c.rows) && c.lastDay && c.lastDay >= from && c.lastDay < today) {
      const keep = c.rows.filter((r) => { const d = dayOf(r[0]); return d >= from && d <= c.lastDay; })
        .map((r) => ({ ts: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5], oi: null }));
      const fresh = await rangeRows(desc, id, minusDays(c.lastDay, -1), today);
      rows = keep.concat(fresh); hit = true;
    } else rows = await rangeRows(desc, id, from, today);
    st.health[hit ? 'warmCacheHits' : 'warmCacheMisses'] = (st.health[hit ? 'warmCacheHits' : 'warmCacheMisses'] || 0) + 1;
    const lastDay = minusDays(today, 1);         // every day before today is now complete in `rows`
    if (f && (!c || c.lastDay !== lastDay)) {
      try {
        sw.writeJsonSync(f, { v: WARM_V, vendor, key: String(key), lastDay, savedAt: new Date(now()).toISOString(),
          rows: rows.filter((r) => dayOf(r.ts) < today).map((r) => [r.ts, r.open, r.high, r.low, r.close, r.volume ?? null]) });
      } catch (e) { err(e); }
    }
    return rows;
  }
  /* 1-min rows [from .. today]: days before today from Upstox when usable, today from Dhan. */
  async function rangeRows(desc, id, from, today) {
    const lastPast = minusDays(today, 1);
    if (!desc || from > lastPast || !upUsable()) return histWarm.intraday(id, { interval: '1', from, to: today });
    let past;
    try {
      past = await up.intraday1m(desc, from, lastPast);
      /* Dhan's equity series ends at 15:14 (measured); Upstox's runs to 15:29. The extra
         bars would shift every EMA against the bot's own (Dhan) chart, so they are cut. */
      if (desc.kind === 'equity') past = past.filter((r) => minOf(r.ts) < lastDecMinFor(dayOf(r.ts)));
      /* no bars at all for the past days: a weekend / holiday gap after a cached day (the
         usual case) — or an instrument Upstox has no history for. Either way Dhan reads the
         same short range; this is not counted as an Upstox failure. */
      if (!past.length) { st.health.upstoxEmpty = (st.health.upstoxEmpty || 0) + 1; return histWarm.intraday(id, { interval: '1', from, to: today }); }
    } catch (e) {
      upFail(e, desc);
      return histWarm.intraday(id, { interval: '1', from, to: today });
    }
    const todayRows = await histWarm.intraday(id, { interval: '1', from: today, to: today });
    st.health.upstoxWarm = (st.health.upstoxWarm || 0) + 1;
    return past.concat(todayRows);
  }
  function upFail(e, desc) {
    st.health.upstoxFail = (st.health.upstoxFail || 0) + 1;
    st.health.upstoxLastFail = `${desc.symbol}: ${String(e.message || e).slice(0, 140)}`;
    if (e.code === 'UPSTOX_AUTH') upAuthFailAt = now();
  }
  async function dailyCached(key, id, from, today, desc = null) {
    const f = warmFile(key, 'daily');
    const c = readJson(f);
    const vendor = upSource ? 'upstox+dhan' : 'dhan';
    if (c && c.v === WARM_V && c.vendor === vendor && c.forDay === today && Array.isArray(c.rows)) return c.rows;
    let d = null;
    if (desc && upUsable()) {
      try {
        d = await up.daily(desc, from, today);
        if (!d.length) throw Object.assign(new Error('Upstox returned no daily bars'), { code: 'UPSTOX_EMPTY' });
        st.health.upstoxDaily = (st.health.upstoxDaily || 0) + 1;
      } catch (e) { upFail(e, desc); d = null; }
    }
    if (!d) d = await histWarm.daily(id, { from, to: today });
    if (f) { try { sw.writeJsonSync(f, { v: WARM_V, vendor, forDay: today, rows: d }); } catch (e) { err(e); } }
    return d;
  }

  /* ── EVENT DAY after a restart (measured 2026-09-28 14:03) ──
     The host answers "is there a board meeting today?" from its catalyst calendar, which it
     refreshes on its HOURLY scan. After a restart that calendar is empty ("NOT_CALLED")
     for up to an hour, the eventDay gate reads UNKNOWN, and with eventDayUnknown = block
     40 of 42 crosses were BLOCKED. When the host has no answer, the scanner reads the same
     NSE board-meeting calendar itself (one refresh, then hourly) — the same source, never
     a guess; still null if that read fails too. */
  let ownCal = null, ownCalAt = 0, ownCalOk = false, ownCalBusy = false;
  function refreshOwnCalendar() {
    if (ownCalBusy || deps.ownCalendar === false) return;
    ownCalBusy = true;
    (async () => {
      try {
        if (!ownCal) ownCal = deps.calendarFactory ? deps.calendarFactory() : new (require('../catalyst-calendar').CatalystCalendar)({});
        const c = await ownCal.refresh();
        ownCalOk = !!(c && c.bmOk);
        st.health.ownCalendar = { at: new Date(now()).toISOString(), ok: ownCalOk, meetings: c ? c.meetings : null, reason: c ? c.bmReason : null };
      } catch (e) { ownCalOk = false; err(e); }
      finally { ownCalAt = now(); ownCalBusy = false; }
    })();
  }
  function eventTodayOf(sym, day) {
    const v = deps.eventToday ? deps.eventToday(sym, day) : null;
    if (v === true || v === false) return v;
    if (!deps.eventToday) return null;                      // no host calendar at all: unchanged behaviour
    if (ownCalOk && ownCal) return ownCal.isMeetingDay(sym, day);
    if (!ownCalAt || now() - ownCalAt > (ownCalOk ? 60 : 5) * MIN) refreshOwnCalendar();
    return null;
  }

  /* ── 1. warm-up ── */
  async function warmOne(x, today) {
    const plan = C.warmupPlan(cfg, x.kind === 'index' ? 'index' : 'equity');
    const desc = { kind: x.kind === 'index' ? 'index' : 'equity', symbol: x.symbol };
    const readAt = now();
    const rows = await intradayCached(x.symbol, x.id, minusDays(today, plan.intradayCalendarDays), today, desc);
    /* today's minutes count as REST only when they had ended finalizeLagSec before the read */
    x.builder.upsert1m(rows, { settledBy: readAt });
    if (st.day === today) { x.lastReadAt = readAt; x.lastTryAt = readAt; }
    /* fix round 1 (docs/199 C2): the quote-sampled 15:15-15:29 tail files are NOT loaded into
       the EMA history any more — the history is Dhan REST minutes only, as every replay has */
    const d = await dailyCached(x.symbol, x.id, minusDays(today, plan.dailyCalendarDays), today, desc);
    x.daily = S.dailyContext(d, today, cfg);
    x.dailyRows = d;
    x.dailyCloses = d.filter((r) => isNum(r.close)).map((r) => ({ day: r.day, close: r.close }));
    const b1 = x.builder.bars1m();
    if (!isNum(x.ltp) && b1.length) x.ltp = b1[b1.length - 1].c;       // the last traded price until the first quote arrives
    x.sessionDay = lastSessionOf(x.builder, today);
    if (x.sessionDay) { try { replayStock(x, x.sessionDay, d); } catch (e) { err(e); } }
    if (OC.enabled) ensureLegs(x);
    /* IV records of today the host read while the scanner was down (restart): known
       ivoi.iv.knownLagSec after their stamp, flagged backfilled */
    if (IVON && deps.optionSeries && st.day === today) {
      try { for (const r of deps.optionSeries(x.symbol) || []) if (r && dayOf(Number(r.at)) === today && Number(r.at) <= now()) ivs.observeIv(x.symbol, r, { backfill: true }); } catch (e) { err(e); }
    }
    x.warm = true; x.warmError = null;
    /* CATCH-UP is not a separate path any more: the bars of today that closed while the
       scanner was down or warming are decided by the SAME decideSymbol as live bars, now,
       with real timestamps (a decision after its bar is late: true). */
    if (st.day === today) await decideSymbol(x, now());
  }
  /* the latest day before today that has 1-min bars = the last session */
  function lastSessionOf(builder, today) {
    const b = builder.bars1m();
    for (let i = b.length - 1; i >= 0; i--) { const d = dayOf(b[i].t); if (d < today) return d; }
    return null;
  }
  /* change % is measured against the close of the day BEFORE the day the price belongs to —
     so on a holiday the last session's change is shown, as a broker shows it */
  function prevCloseOf(x) {
    const b = x.builder.bars1m();
    if (!b.length || !x.dailyCloses) return null;
    const basis = dayOf(b[b.length - 1].t);
    const prior = x.dailyCloses.filter((r) => r.day < basis);
    return prior.length ? prior[prior.length - 1].close : null;
  }
  function ensureLast(day) {
    if (st.last.day === day) return true;
    if (st.last.day && st.last.day > day) return false;
    st.last = { day, cards: [], optCrosses: [], source: 'replay', keys: new Set() };
    /* crosses the live run saved that day win (they carry the option price at the time) */
    for (const c of loadCards(day)) { st.last.cards.push(c); st.last.keys.add(idOf(c)); }
    if (st.last.cards.length) st.last.source = 'live + replay';
    return true;
  }
  /* Replays the last session through the SAME engine on Dhan's 1-min history: every
     closed-bar cross, its score and gates. The ban list is the one readable now. */
  /* mode 'last': the last session, into st.last (fresh engine).
     mode 'today' (CATCH-UP, owner 2026-09-28 "scanning saru thay"): the bars of TODAY that
     closed while the scanner was down or still warming — a restart at 13:16 used to lose
     every cross until the symbol was warm again. Replayed through the LIVE engine (so its
     cooldown / whipsaw / day cap continue from them), into today's cards, never twice. */
  /* ONE evaluation of ONE bar — shared by the live decision path (decideSymbol) and the
     last-session display replay. `full` = computeAll over the timeframe's closed bars (the
     indicators are causal, so series[i] depends on bars 0..i only — verified by the poison /
     truncation runs in docs/199). nowMs = when the decision is computed (live: the real
     clock; the replay: the bar's close + lag, and the card says it is a replay). */
  function evalBar(eng, x, tf, bars, i, full, nowMs, daily, ctx) {
    const end = C.barEnd(bars[i]);
    const t15 = S.trendContext(x.builder.build(cfg.timeframes.trendMin, Math.max(nowMs, end + lagMs)), end, cfg);
    return eng.onBars({ symbol: x.symbol, kind: x.kind, tf, bars: bars.slice(0, i + 1),
      ind: { series: full.series, warm: i + 1 >= cfg.warmup.minBars, bars: i + 1, last: {} },
      t15, daily, nowMs, ctx });
  }
  /* LAST SESSION (display): the previous trading day replayed bar by bar through evalBar with
     a fresh engine, AS OF each bar's close — the same finality and 15:15 rules as live. */
  function replayStock(x, day, dRows) {
    if (!day || !marketOf(C.istMs(day,600,cfg)).strategySessionSupported) return;
    if (!ensureLast(day)) return;
    const t = now();
    const keys = st.last.keys;
    const daily = S.dailyContext(dRows, day, cfg);
    const eng = new S.SignalEngine(cfg);
    const ctx = { banned: x.kind === 'index' ? false : (st.replayBan ? st.replayBan.has(x.symbol) : null),
      eventToday: x.kind === 'index' ? false : eventTodayOf(x.symbol, day), news: null, orb: C.orb(x.builder.bars1m(), day, cfg) };
    for (const tf of DEC_TFS) {
      const bars = x.builder.build(tf, t).filter((b) => b.day <= day);
      if (bars.length < 2) continue;
      const full = I.computeAll(bars, cfg);
      for (let i = 1; i < bars.length; i++) {
        const b = bars[i];
        if (b.day !== day || minOf(C.barEnd(b)) > lastDecMinFor(day)) continue;
        const fin = x.builder.finality(b);
        if (!fin.final || fin.gap) continue;                       // WAIT, as live
        if (!S.crossAt(full.series.emaFast, full.series.emaSlow, i)) continue;
        const r = evalBar(eng, x, tf, bars, i, full, C.barEnd(b) + lagMs, daily, { ...ctx, ivoi: IVON ? ivs.snapshot(x.symbol, C.barEnd(b)) : null });
        if (!r) continue;
        const card = { ...r.card, verdict: { status: r.verdict.status, score: r.verdict.score, abstainReason: r.verdict.abstainReason, reliability: r.verdict.reliability },
          source: 'dhan 1-min REST (last-session replay, as of each bar close)', replay: true, replayedAt: new Date(t).toISOString() };
        card.id = idOf(card);
        if (keys.has(card.id)) continue;
        if (card.state === 'ELIGIBLE' || card.state === 'WATCH') card.pick = replayPick(x, card, day, false);
        keys.add(card.id);
        st.last.cards.push(card);
      }
    }
    st.last.cards.sort((a, b) => a.barEnd - b.barEnd);
  }
  /* the ATM strike at the cross, from the contract master — no price (the live price then is not known) */
  function replayPick(x, card, day, today = false) {
    try {
      const ex = O.pickExpiry(hist.expiries(x.symbol), day, cfg);
      if (!ex.expiry) return { status: 'NO_DATA', why: [ex.why] };
      const k = O.chooseStrike(hist.strikes(x.symbol, ex.expiry), card.close, card.leg, cfg);
      const o = k === null ? null : hist.resolveOption(x.symbol, { expiry: ex.expiry, strike: k, type: card.leg });
      const L = O.lotFor({ kind: x.kind, nseLot: deps.nseLot ? deps.nseLot(x.symbol) : null, dhanLot: (o || {}).lot, registryLot: deps.registryLot ? deps.registryLot(x.symbol) : null });
      return { strike: k, expiry: ex.expiry, rolled: !!ex.rolled, lot: L.lot, bid: null, ask: null, ltp: null, sizing: { oneLot: null },
        status: today ? 'caught up after a restart — strike at the cross, price not recorded' : 'last session — strike at the cross, price not recorded', why: [] };
    } catch (e) { return { status: 'NO_DATA', why: [e.message] }; }
  }
  /* option-chart crosses of the last session, from the leg's own 1-min history */
  function replayLeg(l, day, mode = 'last') {
    const today = mode === 'today';
    if (!day || !marketOf(C.istMs(day,600,cfg)).strategySessionSupported) return;
    if (!day || (!today && !ensureLast(day))) return;
    const list = today ? st.optCrosses : st.last.optCrosses;
    const t = now();
    const closedBy = t - cfg.candles.finalizeLagSec * 1000;
    for (const tf of cfg.timeframes.signalMin) {
      const bars = l.builder.build(tf, t).filter((b) => b.day <= day && C.barEnd(b) <= closedBy);
      if (bars.length < OC.minBars) continue;
      const cl = bars.map((b) => b.c);
      const f = I.ema(cl, cfg.indicators.emaFast, cfg.indicators.emaSeed), s = I.ema(cl, cfg.indicators.emaSlow, cfg.indicators.emaSeed);
      let dayBars = 0;
      for (let i = 0; i < bars.length; i++) {
        if (bars[i].day !== day) continue;
        dayBars++;
        if (i < 1 || i + 1 < OC.minBars) continue;
        const cross = S.crossAt(f, s, i);
        if (!cross) continue;
        const k = `${l.key}:${tf}:${bars[i].t}`;
        if (list.some((o) => o.k === k)) continue;
        const barEnd = C.barEnd(bars[i]);
        const expected = Math.floor((minOf(barEnd) - SESSION.forDay(dayOf(barEnd), cfg, sessionCalendar).openMin) / tf);
        list.push({ k, symbol: l.symbol, kind: l.kind || null, moneyness: l.moneyness || 'ATM', type: l.type, strike: l.strike, expiry: l.expiry, lot: l.lot, tf, cross, barT: bars[i].t, barEnd,
          close: bars[i].c, emaFast: f[i], emaSlow: s[i], todayBars: dayBars, expectedBars: expected,
          thin: expected > 0 && (100 * dayBars) / expected < OC.thinTodayPct,
          source: today ? 'dhan 1-min history (catch-up after a restart), option contract' : 'dhan 1-min history (last-session replay), option contract', replay: true, catchUp: today || undefined });
      }
    }
    list.sort((a, b) => a.barEnd - b.barEnd);
  }
  const needsWarm = (x, t) => x.id && !x.warm && (!x.warmErrorAt || t - x.warmErrorAt > RETRY_MS);

  /* ── option-chart EMA (owner, 2026-09-26: "Option na chart par EMA") ──────────
     Every symbol's ATM CE and PE (current expiry) get their OWN candles: warmed from
     Dhan's 1-min history of that contract (available for a live contract since it
     listed — docs/184), then fed from the same 10-s quote call as the stocks (all legs
     in one NSE_FNO call). When the stock moves a strike, the new ATM legs replace the
     old ones and are warmed on the next pass. A thinly traded contract has missing
     minutes — its bars are what traded, and the page marks it "thin". */
  const OC = cfg.optionChart;
  const legKey = (s, type) => `${s}|${type}`;
  const needsWarmLeg = (l, t) => !l.warm && (!l.warmErrorAt || t - l.warmErrorAt > RETRY_MS);
  function ensureLegs(x) {
    const a = atmFor(x);
    if (!a || a.error) return;
    /* ATM CE + PE for every symbol; for an INDEX also the CE and PE indexOtmSteps strikes
       out of the money (owner, 2026-09-27: "call put index option ema cross alert") */
    const want = [];
    for (const type of ['CE', 'PE']) {
      const c = a[type.toLowerCase()];
      if (c) want.push({ key: legKey(x.symbol, type), type, c, strike: a.strike, moneyness: 'ATM' });
      const o = a.otm && a.otm[type.toLowerCase()];
      if (o) want.push({ key: `${legKey(x.symbol, type)}|OTM${OC.indexOtmSteps}`, type, c: o, strike: o.strike, moneyness: `OTM${OC.indexOtmSteps}` });
    }
    /* One decision per SYMBOL, taken on its ATM leg, so the ATM and OTM legs always move
       together: keep them for the day unless the underlying has moved repickSteps strikes
       away from the ATM they were picked at AND they are older than repickMin — a stock
       swinging around a strike does not trigger a new history download every few minutes. */
    const primary = st.legs.get(legKey(x.symbol, 'CE')) || st.legs.get(legKey(x.symbol, 'PE'));
    let repick = !primary || primary.day !== st.day;
    if (!repick && primary.atmRef !== a.strike) {
      const step = isNum(a.halfStep) ? 2 * a.halfStep : Infinity;
      const far = isNum(x.ltp) && Math.abs(x.ltp - primary.atmRef) > OC.repickSteps * step;
      repick = far && now() - primary.pickedAt >= OC.repickMin * 60e3;
    }
    if (repick) {       // a leg of the old pair with no counterpart now (no listed OTM strike) is dropped, not left behind
      const keep = new Set(want.map((w) => w.key));
      for (const [k, l] of st.legs) if (l.symbol === x.symbol && !keep.has(k)) st.legs.delete(k);
    }
    for (const w of want) {
      const k = w.key, c = w.c, old = st.legs.get(k);
      if (old && old.securityId === c.securityId) continue;
      if (old && !repick) continue;
      st.legs.set(k, { key: k, symbol: x.symbol, kind: x.kind, type: w.type, moneyness: w.moneyness, strike: w.strike, atmRef: a.strike, expiry: a.expiry, lot: a.lot,
        id: { securityId: c.securityId, segment: c.segment, instrument: c.instrument, kind: 'option' },
        securityId: c.securityId, builder: new C.CandleBuilder(cfg, k, c.segment, sessionCalendar), warm: false, warmError: null, warmErrorAt: null, ltp: null, replaced: old ? old.strike : null,
        day: st.day, pickedAt: now() });
    }
  }
  async function warmLegs(today) {
    const t0 = now();
    const list = [...st.legs.values()].filter((l) => needsWarmLeg(l, t0));
    st.optWarm = { total: st.legs.size, pending: list.length, errors: (st.optWarm && st.optWarm.errors) || 0 };
    for (const l of list) {
      try {
        l.builder.upsert1m(await intradayCached(`opt_${l.securityId}`, l.id, minusDays(today, OC.warmCalendarDays), today,
          { kind: 'option', symbol: l.symbol, expiry: l.expiry, strike: l.strike, type: l.type }));
        l.warm = true; l.warmError = null; st.optWarm.pending--;
        const b1 = l.builder.bars1m();
        if (!isNum(l.ltp) && b1.length) l.ltp = b1[b1.length - 1].c;     // last traded premium until a quote arrives
        const x = st.sym.get(l.symbol);
        try { replayLeg(l, x ? x.sessionDay : lastSessionOf(l.builder, today)); } catch (e) { err(e); }
        if (st.day === today) { try { replayLeg(l, today, 'today'); } catch (e) { err(e); } }
      } catch (e) {
        l.warmError = String(e.message || e).slice(0, 160); l.warmErrorAt = now(); st.optWarm.errors++; err(e);
        if (e.code === 'NO_TOKEN') { st.warmup.pausedUntil = now() + RETRY_MS; return; }
      }
      push('warmup', { ...st.warmup, leg: l.key });
    }
  }
  /* option-chart crosses at a bar close: near-cross legs re-read exactly (budgeted), then checked */
  async function onLegBarClose(barEnd, t, closing) {
    if (!marketOf(t).strategySessionSupported) return;
    if (!OC.enabled) return;
    const today = dayOf(barEnd);
    const cands = [];
    for (const l of st.legs.values()) {
      if (!l.warm) continue;
      let best = null;
      for (const tf of closing) {
        const bars = l.builder.build(tf, t);
        if (bars.length < OC.minBars) continue;
        const cl = bars.map((b) => b.c), i = cl.length - 1;
        const f = I.ema(cl, cfg.indicators.emaFast, cfg.indicators.emaSeed), s = I.ema(cl, cfg.indicators.emaSlow, cfg.indicators.emaSeed);
        const a = I.atr(bars, cfg.indicators.atrPeriod);
        if (S.crossAt(f, s, i)) best = 0;
        else if ([f[i], s[i], a[i]].every(isNum) && a[i] > 0) { const d = Math.abs(f[i] - s[i]) / a[i]; if (d <= cfg.live.nearCrossAtr && (best === null || d < best)) best = d; }
      }
      if (best !== null) cands.push({ l, best });
      await new Promise((r) => setImmediate(r));
    }
    cands.sort((a, b) => a.best - b.best);
    const take = cands.slice(0, OC.exactReadsPerBar);
    st.health.optExactSkipped = (st.health.optExactSkipped || 0) + cands.length - take.length;
    for (const { l } of take) {
      try { l.builder.upsert1m(await hist.intraday(l.id, { interval: '1', from: today, to: today })); st.health.optExactReads = (st.health.optExactReads || 0) + 1; }
      catch (e) { err(e); continue; }
      for (const tf of closing) {
        const bars = l.builder.build(tf, t);
        if (bars.length < OC.minBars || C.barEnd(bars[bars.length - 1]) !== barEnd) continue;
        const cl = bars.map((b) => b.c), i = cl.length - 1;
        const f = I.ema(cl, cfg.indicators.emaFast, cfg.indicators.emaSeed), s = I.ema(cl, cfg.indicators.emaSlow, cfg.indicators.emaSeed);
        const cross = S.crossAt(f, s, i);
        if (!cross) continue;
        const k = `${l.key}:${tf}:${bars[i].t}`;
        if (st.optCrosses.some((o) => o.k === k)) continue;
        const todayBars = bars.filter((b) => b.day === today).length;
        const expected = Math.floor((minOf(barEnd) - SESSION.forDay(dayOf(barEnd), cfg, sessionCalendar).openMin) / tf);
        const news = deps.newsFor ? deps.newsFor(l.symbol) : null;
        const ev = { k, symbol: l.symbol, kind: l.kind || null, moneyness: l.moneyness || 'ATM', type: l.type, strike: l.strike, expiry: l.expiry, lot: l.lot, tf, cross, barT: bars[i].t, barEnd,
          close: bars[i].c, emaFast: f[i], emaSlow: s[i], todayBars, expectedBars: expected,
          thin: expected > 0 && (100 * todayBars) / expected < OC.thinTodayPct, source: 'dhan 1-min (exact), option contract',
          newsContext: news ? { score: news.score, dir: news.dir, title: news.title } : null };
        st.optCrosses.push(ev);
        push('optcross', ev);
      }
    }
  }
  async function warmup() {
    if (st.warmup.running) return;
    const today = dayOf(now());
    const t0 = now();
    const list = symbols().map(entry).filter((x) => needsWarm(x, t0));
    Object.assign(st.warmup, { running: true, total: st.warmup.done + list.length, startedAt: new Date(now()).toISOString(), finishedAt: null });
    if (st.replayBan === undefined) {
      try { const b = deps.banList ? await deps.banList() : null; st.replayBan = b && b.ok && Array.isArray(b.symbols) ? new Set(b.symbols.map((s) => String(s).toUpperCase())) : null; }
      catch (e) { st.replayBan = null; err(e); }
    }
    for (const x of list) {
      try { await warmOne(x, today); st.warmup.done++; }
      catch (e) {
        x.warmError = String(e.message || e).slice(0, 160); x.warmErrorAt = now(); st.warmup.errors++; err(e);
        if (e.code === 'NO_TOKEN') { st.warmup.pausedUntil = now() + RETRY_MS; break; }   // every next call would say the same
      }
      push('warmup', { ...st.warmup, symbol: x.symbol });
    }
    if (OC.enabled && !(st.warmup.pausedUntil > now())) await warmLegs(today);
    st.warmup.running = false; st.warmup.finishedAt = new Date(now()).toISOString();
    try { st.boardAt = now(); await refreshBoard(now()); } catch (e) { err(e); }
    push('status', statusView());
  }

  /* the equity tail (15:15-15:30) built from quotes — saved for DISPLAY only (fix round 1, docs/199 C2:
     it is never loaded into the EMA history any more) */
  const tailFile = (d) => (dir ? path.join(dir, 'tail', d + '.json') : null);
  function saveTail(day) {
    if (!dir || !writer) return;
    const out = { day, note: 'equity 15:15-15:29 one-minute bars built from 10-s quotes (sampled: an extreme between two quotes can be missed). Dhan intraday does not serve these minutes.', symbols: {} };
    for (const x of st.sym.values()) {
      if (x.kind !== 'equity') continue;
      const rows = x.builder.bars1m().filter((b) => dayOf(b.t) === day && minOf(b.t) >= lastDecMinFor(day) && b.src === 'tick')
        .map((b) => [b.t, b.o, b.h, b.l, b.c, b.v]);
      if (rows.length) out.symbols[x.symbol] = rows;
    }
    fs.mkdirSync(path.join(dir, 'tail'), { recursive: true });
    sw.writeJsonSync(tailFile(day), out);
  }

  /* ── 2. quotes ──
     Every scanner quote call goes through Q(): after Dhan answers 429 / 805 ("Too many
     requests … may result in the user being blocked") the scanner makes no quote call
     for live.backoffSec. Each answer is kept (qcache) so the board and the option pick
     reuse a fresh quote instead of asking Dhan again. */
  const qcache = new Map();              // securityId → { at, raw }
  const quotePaused = (t = now()) => st.quotePauseUntil > t;
  async function Q(seg, ids) {
    if (quotePaused()) throw Object.assign(new Error('scanner quote calls paused after a Dhan 429'), { code: 'QUOTE_PAUSE' });
    try {
      const raw = await quoteBatch(seg, ids);
      const at = now();
      if (raw) for (const id of ids) { const q = raw[String(id)]; if (q) qcache.set(String(id), { at, raw: q }); }
      if (qcache.size > 5000) qcache.delete(qcache.keys().next().value);
      return raw;
    } catch (e) {
      if (/\b429\b|\b805\b|too many requests/i.test(String((e && e.message) || e))) {
        st.quotePauseUntil = now() + cfg.live.backoffSec * 1000;
        st.health.rate429 = (st.health.rate429 || 0) + 1;
        st.health.last429At = new Date(now()).toISOString();
      }
      throw e;
    }
  }
  /* the process-wide Dhan WebSocket feed (dhan-tick-feed.js), if the connector started one */
  const feedLive = () => { try { const f = require('../dhan-tick-feed').peek(); return !!(f && f.live()); } catch (_) { return false; } };
  const feedStatus = () => { try { const f = require('../dhan-tick-feed').peek(); return f ? f.status() : null; } catch (_) { return null; } };
  const cachedQuote = (id, maxAgeMs) => { const c = qcache.get(String(id)); return c && now() - c.at <= maxAgeMs ? c.raw : null; };
  async function pollQuotes(t) {
    if (quotePaused(t)) { st.health.pausedPolls = (st.health.pausedPolls || 0) + 1; return; }
    const warm = [...st.sym.values()].filter((x) => x.warm);
    const bySeg = new Map();
    for (const x of warm) {
      if (!bySeg.has(x.id.segment)) bySeg.set(x.id.segment, []);
      bySeg.get(x.id.segment).push(x);
    }
    for (const [seg, list] of bySeg) {
      const raw = await Q(seg, list.map((x) => x.id.securityId));
      for (const x of list) {
        const q = raw && raw[String(x.id.securityId)];
        if (!q) { st.health.quoteMisses++; continue; }
        x.builder.onTick({ ts: t, ltp: q.last_price, dayVolume: x.kind === 'index' ? null : q.volume });
        if (isNum(Number(q.last_price))) { x.ltp = Number(q.last_price); x.ltpLive = true; }
      }
    }
    /* FROZEN SPOT (holiday / dead feed): every price unchanged for stale.quoteMaxAgeSec while the
       calendar says open. Shown in status; it cannot produce a signal — decisions need REST minutes. */
    const sig = warm.map((x) => x.ltp).join(',');
    if (sig && sig === st.spot.sig) st.spot.frozen = t - st.spot.since > cfg.stale.quoteMaxAgeSec * 1000;
    else st.spot = { sig, since: t, frozen: false };
    /* with the WebSocket feed live the legs cost no request, so they are read on every
       poll; without it, every OC.quoteSec as before */
    const legSec = feedLive() ? cfg.live.pollSec : OC.quoteSec;
    /* the option legs (premium charts) and the OI contracts (fix round 2) are quoted in the same
       call per segment: one id list, each id once */
    const oiList = IVON ? warm.map((x) => ({ x, L: oiLegsOf(x) })).filter((o) => o.L) : [];
    const legsOn = OC.enabled && st.legs.size > 0;
    if ((legsOn || oiList.length) && !quotePaused() && (!st.legQuoteAt || t - st.legQuoteAt >= legSec * 1000 - 500)) {
      st.legQuoteAt = t;
      const legs = legsOn ? [...st.legs.values()] : [];
      const bySegL = new Map();
      const addId = (seg, id) => { if (!bySegL.has(seg)) bySegL.set(seg, new Set()); bySegL.get(seg).add(String(id)); };
      for (const l of legs) addId(l.id.segment, l.securityId);
      for (const { L } of oiList) { addId(L.ce.segment, L.ce.securityId); addId(L.pe.segment, L.pe.securityId); }
      const got = new Map();                          // id → { q, tq }
      for (const [seg, ids] of bySegL) {
        try {
          const raw = await Q(seg, [...ids]);
          const tq = now();                            // the moment the answer (and its OI) was known
          for (const id of ids) { const q = raw && raw[id]; if (q) got.set(id, { q, tq }); }
        } catch (e) { err(e); }
      }
      for (const l of legs) {
        const g = got.get(String(l.securityId));
        if (!g) continue;
        l.builder.onTick({ ts: t, ltp: g.q.last_price, dayVolume: g.q.volume });
        l.ltp = isNum(Number(g.q.last_price)) && Number(g.q.last_price) > 0 ? Number(g.q.last_price) : l.ltp;
      }
      for (const { x, L } of oiList) for (const side of ['ce', 'pe']) {
        const g = got.get(L[side].securityId);
        if (g && g.q.oi !== undefined && g.q.oi !== null) ivs.observeOi(`${x.symbol}|${side.toUpperCase()}`, L[side].securityId, L.strike, g.tq, g.q.oi);
      }
    }
    st.health.lastQuoteAt = new Date(t).toISOString();
  }

  /* ── 3. FINAL bars → decide (fix round 1, docs/199 G1 C4 N1 R3 M1 O1 S1 T1 K1) ── */
  /* timeframes whose bar ends at `barEnd` (used by the option-premium charts) */
  function closedTfs(barEnd) {
    const m = minOf(barEnd) - SESSION.forDay(dayOf(barEnd), cfg, sessionCalendar).openMin;
    return cfg.timeframes.signalMin.filter((tf) => m > 0 && m % tf === 0);
  }
  /* The newest bar end of ANY signal timeframe that is closed by the wall clock (end + lag ≤ t),
     on the ONE-MINUTE grid: 09:18 (3m), 09:20 (5m), 09:21 (3m), 09:24, 09:25, 09:27, 09:30 …
     capMin caps it (decisions stop at 15:15; the option charts run to the close). null = none yet. */
  function lastBoundary(t, capMin = null, segment = 'NSE_FNO') {
    const day = dayOf(t), span = SESSION.forDay(day, cfg, sessionCalendar, segment);
    if (!span.tradingDay) return null;
    const open = C.istMs(day, span.openMin, cfg);
    const cap = capMin === null ? (span.special ? span.closeMin : lastDecMinFor(day)) : Math.min(capMin, span.closeMin);
    let m = Math.min(Math.floor((t - lagMs - open) / MIN), cap - span.openMin);
    while (m > 0 && !DEC_TFS.some((tf) => m % tf === 0)) m--;
    return m > 0 ? open + m * MIN : null;
  }
  const nextMinute = (t) => Math.floor(t / MIN) * MIN + MIN + lagMs;
  /* WAIT bookkeeping (§38): the newest reason per symbol+tf, counted once per bar+reason */
  function noteWait(x, tf, b, reason, detail) {
    const w = x.wait[tf];
    if (w && w.barT === b.t && w.reason === reason) return;
    x.wait[tf] = { barT: b.t, barEnd: C.barEnd(b), reason, detail, since: now() };
    st.health.waits[reason] = (st.health.waits[reason] || 0) + 1;
    st.waitLog.push({ symbol: x.symbol, tf, bar: isoLocal(C.barEnd(b)), reason, detail, at: new Date(now()).toISOString() });
    if (st.waitLog.length > 300) st.waitLog.splice(0, st.waitLog.length - 300);
  }
  /* the ban list, read at most once a minute for the decisions */
  let banCache = { at: 0, set: null };
  async function banSetNow(t) {
    if (t - banCache.at < MIN && banCache.at) return banCache.set;
    let b = null;
    try { b = deps.banList ? await deps.banList() : null; } catch (e) { err(e); }
    banCache = { at: t, set: b && b.ok && Array.isArray(b.symbols) ? new Set(b.symbols.map((s) => String(s).toUpperCase())) : null };
    return banCache.set;
  }
  /* is the 15-minute bar that the trend vote would use (the latest 15m bar ending at or before
     `end`) FINAL? null = no such bar today (the vote then reads the previous session) */
  function trendFinality(x, end, t) {
    const b15 = x.builder.build(cfg.timeframes.trendMin, t).filter((b) => C.barEnd(b) <= end);
    const last = b15[b15.length - 1];
    if (!last || last.day !== st.day) return null;
    return x.builder.finality(last);
  }
  /**
   * THE ONE DECISION PATH. Every timeframe of one symbol, every bar of today that has closed
   * and is not decided yet, in order:
   *   bar ends after 15:15            → decided as WAIT "SESSION END" (no signal)
   *   not FINAL                       → WAIT "CANDLE NOT FINAL" / "STALE DATA"; stop this tf; retry next minute
   *   its 15m vote not FINAL          → WAIT "15M NOT CLOSED"; stop; retry
   *   FINAL with a hole               → decided as WAIT "DATA GAP" (no signal)
   *   FINAL                           → evaluated once; its minutes are frozen; a cross → event
   * Live bars, bars that closed during a restart and bars retried after an outage all come
   * through here, with the real clock as the decision time.
   */
  async function decideSymbol(x, t) {
    if (!x.warm || !st.day || x.deciding) return;
    if (!marketOf(t).strategySessionSupported) return;
    const day = st.day;
    const session = SESSION.forDay(day, cfg, sessionCalendar);
    if (!session.tradingDay || session.readOnly) return; // special-session collection never promotes strategy signals
    x.deciding = true;
    let changed = false;
    try {
      for (const tf of DEC_TFS) {
        const bars = x.builder.build(tf, t);
        const doneT = isNum(x.done[tf]) ? x.done[tf] : -Infinity;
        let i = bars.findIndex((b) => b.day === day && b.t > doneT);
        if (i < 0) continue;
        let full = null;
        for (; i < bars.length; i++) {
          const b = bars[i], end = C.barEnd(b);
          if (minOf(end) > lastDecMinFor(dayOf(end))) { x.done[tf] = b.t; changed = true; noteWait(x, tf, b, 'SESSION END', 'no signal from a bar ending after 15:15 (no exchange equity minute after 15:14)'); continue; }
          const fin = x.builder.finality(b);
          if (!fin.final) { noteWait(x, tf, b, fin.reason, fin.detail); x.retryAt = nextMinute(t); break; }
          const f15 = trendFinality(x, end, t);
          if (f15 && !f15.final) { noteWait(x, tf, b, '15M NOT CLOSED', `the 15-minute candle before ${isoLocal(end)} is not final: ${f15.detail}`); x.retryAt = nextMinute(t); break; }
          x.done[tf] = b.t; changed = true;
          x.builder.freezeThrough(end);
          st.health.decided++;
          if (fin.gap) { noteWait(x, tf, b, 'DATA GAP', fin.detail); continue; }
          if (x.wait[tf] && x.wait[tf].barT <= b.t) delete x.wait[tf];
          if (!full) full = I.computeAll(bars, cfg);
          if (!S.crossAt(full.series.emaFast, full.series.emaSlow, i)) { st.engine.markSeen(x.symbol, tf, b.t); continue; }
          const calcStart = now();
          const ban = x.kind === 'index' ? null : await banSetNow(calcStart);
          const r = evalBar(st.engine, x, tf, bars, i, full, calcStart, x.daily, {
            banned: x.kind === 'index' ? false : (ban ? ban.has(x.symbol) : null),
            eventToday: x.kind === 'index' ? false : eventTodayOf(x.symbol, day),
            news: deps.newsFor ? deps.newsFor(x.symbol) : null,
            orb: C.orb(x.builder.bars1m(), day, cfg),
            /* as of the bar's CLOSE, however late this decision is computed */
            ivoi: IVON ? ivs.snapshot(x.symbol, end) : null,
          });
          if (r) await onResult(x, r, calcStart, now());
        }
      }
    } finally { x.deciding = false; }
    if (changed) saveState();
  }
  /* one exact read of today's 1-min bars for one symbol, then decide */
  async function readAndDecide(x) {
    const t0 = now();
    x.lastTryAt = t0;
    let rows;
    try { rows = await hist.intraday(x.id, { interval: '1', from: st.day, to: st.day }); }
    catch (e) {
      err(e); st.health.exactFailed++; x.retryAt = nextMinute(now());
      for (const tf of DEC_TFS) {
        const pend = x.builder.build(tf, now()).find((b) => b.day === st.day && b.t > (isNum(x.done[tf]) ? x.done[tf] : -Infinity));
        if (pend) noteWait(x, tf, pend, 'STALE DATA', `exact Dhan read failed: ${String(e.message || e).slice(0, 120)}`);
      }
      return;
    }
    x.builder.upsert1m(rows, { settledBy: t0 });
    x.lastReadAt = t0; x.lastExactAt = t0; x.retryAt = null;
    st.health.exactReads++;
    await decideSymbol(x, now());
  }
  /* a symbol needs a read when a bar of any signal timeframe has closed since its last read,
     or when it is WAITING on a not-final bar and the next minute has come */
  function needsRead(x, t) {
    if (!x.warm || !x.id || x.deciding) return false;
    const span = SESSION.forDay(dayOf(t), cfg, sessionCalendar, x.builder.segment);
    if (!span.tradingDay) return false;
    const lb = lastBoundary(t, span.special ? span.closeMin : lastDecMinFor(dayOf(t)), x.builder.segment);
    if (lb === null) return false;
    if (!(x.lastTryAt >= lb + lagMs)) return true;
    return !!(x.retryAt && t >= x.retryAt);
  }
  /* THE SWEEP (rate math in config live._sweep): every pending symbol, oldest read first, one
     read each, until none is pending. hist is the scanner's high-priority instance on dhan-rate's
     shared data lane; when ordinary callers are queued behind it, the sweep leaves one lane slot
     to them after each of its reads, so it never takes more than half the lane from them. */
  const LANE_GAP_MS = Number(process.env.DHAN_CHART_MIN_GAP_MS || 1100);       // dhan-history DATA_GAP_MS
  async function yieldLane() {
    if (deps.hist) return;                                   // a fake broker in tests: no shared lane
    let q = 0;
    try { const s = require('../dhan-rate').stats(); q = (s.data && s.data.queued) || 0; } catch (_) { q = 0; }
    await new Promise((r) => setTimeout(r, q > 0 ? LANE_GAP_MS : 0));
  }
  async function sweep() {
    const t0 = now();
    let reads = 0;
    for (;;) {
      const t = now();
      const list = [];
      for (const x of st.sym.values()) if (needsRead(x, t)) list.push(x);
      if (!list.length) break;
      list.sort((a, b) => (a.lastTryAt || 0) - (b.lastTryAt || 0) || (a.symbol < b.symbol ? -1 : 1));
      await readAndDecide(list[0]);
      reads++;
      await yieldLane();
    }
    if (reads) st.health.lastSweep = { at: new Date(t0).toISOString(), reads, sec: Math.round((now() - t0) / 100) / 10 };
    /* after 15:15 no read is needed (no signal can come), but the bars that close are still
       answered — WAIT "SESSION END" — once a minute, from the bars already held */
    const t1 = now();
    if (minOf(t1) > lastDecMinFor(dayOf(t1)) && Math.floor(t1 / MIN) !== st.sessionEndMin) {
      st.sessionEndMin = Math.floor(t1 / MIN);
      for (const x of st.sym.values()) await decideSymbol(x, t1);
    }
    saveState('dirty');
  }

  /* ── engine state with the ledger (restart: no duplicate, no resurrection) ── */
  const stateFile = (d) => (dir ? path.join(dir, `engine-${d}.json`) : null);
  let stateAt = 0;
  /* mode 'now' (after an event: the engine's lastSignal / day count changed), 'dirty' (end of
     a sweep: only if something changed), otherwise throttled to one write per 30 s */
  function saveState(mode) {
    const f = stateFile(st.day);
    if (!f || !writer) return;
    if (mode === 'dirty' && !st.stateDirty) return;
    if (!mode && now() - stateAt < 30e3) { st.stateDirty = true; return; }
    const done = {};
    for (const x of st.sym.values()) if (Object.keys(x.done).length) done[x.symbol] = x.done;
    try { sw.writeJsonSync(f, { v: 1, day: st.day, savedAt: new Date(now()).toISOString(), engine: st.engine.toJSON(), done }); stateAt = now(); st.stateDirty = false; }
    catch (e) { err(e); }
  }
  function loadState(d) {
    const j = readJson(stateFile(d));
    if (!j || j.v !== 1 || j.day !== d) return false;
    st.engine.load(j.engine);
    st.doneBy = j.done || {};
    return true;
  }

  /* ── LATE_TICK (§3): a revision of a minute whose bar was already decided ── */
  const lateFile = (d) => (dir ? path.join(dir, `late-ticks-${d}.jsonl`) : null);
  function lateTick(x, e) {
    st.health.lateTicks++;
    const d = dayOf(e.minute);
    const targets = [];
    const b1 = x.builder.bars1m();
    for (const tf of [...new Set([...DEC_TFS, cfg.timeframes.trendMin])]) {
      const slot = C.aggregate([{ t: e.minute, o: 1, h: 1, l: 1, c: 1, v: 0 }], tf, cfg)[0];
      if (!slot) continue;
      const inSlot = b1.filter((m) => m.t >= slot.t && m.t < slot.t + tf * MIN);
      const oldBar = C.aggregate(inSlot, tf, cfg)[0] || null;
      const newBar = e.new ? C.aggregate(inSlot.filter((m) => m.t !== e.minute).concat([{ t: e.minute, ...e.new }]), tf, cfg)[0] : null;
      const ohlcv = (b) => (b ? { o: b.o, h: b.h, l: b.l, c: b.c, v: b.v } : null);
      targets.push({ tf, candle: `${isoLocal(slot.t)}..${isoLocal(slot.t + tf * MIN)}`, old: ohlcv(oldBar), new: ohlcv(newBar),
        signalAffected: st.cards.filter((c) => c.symbol === x.symbol && c.tf === tf && c.barT === slot.t).map((c) => c.id) });
    }
    const rec = { at: new Date(now()).toISOString(), symbol: x.symbol, kind: e.kind, minute: isoLocal(e.minute), oldMinute: e.old || null, newMinute: e.new || (isNum(e.ltp) ? { ltp: e.ltp, ts: e.ts } : null),
      reason: e.kind === 'REST_REVISION' ? 'the vendor revised a minute of a bar that was already decided (FINAL, frozen) — not applied' : e.kind === 'OUT_OF_ORDER_TICK' ? 'a quote older than the newest applied one — not applied' : 'a quote for a minute whose bar was already decided — not applied',
      targets };
    const f = lateFile(d);
    if (f && writer) { try { fs.appendFileSync(f, JSON.stringify(rec) + '\n'); } catch (er) { err(er); } }
  }

  async function onResult(x, r, calcStart, calcEnd) {
    const t = calcEnd;
    if (!marketOf(t).strategySessionSupported) return;
    if (SESSION.at(t, cfg, sessionCalendar).readOnly) return;
    const card = { ...r.card, verdict: { status: r.verdict.status, score: r.verdict.score, abstainReason: r.verdict.abstainReason, reliability: r.verdict.reliability },
      source: 'dhan 1-min REST (final)' };
    card.id = idOf(card);
    /* §32 timing, the real clock: close ≤ calcStartAt ≤ calcEndAt ≤ emittedAt */
    card.calcStartAt = new Date(calcStart).toISOString();
    card.calcEndAt = new Date(calcEnd).toISOString();
    card.decisionLagSec = Math.round((calcStart - card.barEnd) / 100) / 10;
    card.catchUp = card.barEnd + lagMs < st.startedAt || undefined;          // closed before this process started
    card.late = card.barsSinceCross > 0 || !!card.catchUp;
    if (card.catchUp) card.source = 'dhan 1-min REST (final) — decided after a restart';
    if (st.ids.has(card.id)) { st.health.duplicateRefused++; return; }       // write-once: already in the ledger
    card.emittedAt = new Date(now()).toISOString();
    st.cards.push(card);
    if (!scannerOnly) for (const c of book.onCross(card, t)) push('exit', c);
    saveState('now');
    saveCard(card);
    /* the option leg is shown for WATCH too (owner 2026-09-26: no blank option columns);
       only ELIGIBLE can ever reach the paper book */
    if (card.state === 'ELIGIBLE' || card.state === 'WATCH') {
      const pick = await pickFor(x, card, t);
      st.picks.set(idOf(card), pick);
      card.pick = pick;
      /* the option quote could not be read because the scanner is backing off after a
         Dhan 429 (measured 2026-09-28 14:31: 3 of 5 picks said so) — asked again once the
         pause ends, instead of leaving "—" on a live ELIGIBLE card */
      if (quotePausedPick(pick)) st.repick.push({ x, card, tries: 0 });
      if (!scannerOnly && card.state === 'ELIGIBLE') {
        const o = book.open(card, pick, t);
        card.paper = o.ok ? { opened: o.position.id } : { rejected: o.reason };
      }
    }
    push('card', card);
    if (card.pick) saveCard({ ...card, _update: true });
  }
  const quotePausedPick = (p) => p && p.status === 'NO_DATA' && (p.why || []).some((w) => /quote calls paused/.test(String(w)));
  async function pickFor(x, card, t) {
      let pick;
      try {
        pick = await O.pickOption(card, isNum(x.ltp) ? x.ltp : card.close, {
          expiries: (s) => hist.expiries(s), strikes: (s, e) => hist.strikes(s, e),
          resolveOption: (s, o) => hist.resolveOption(s, o),
          quote: async (seg, id) => { const c = cachedQuote(id, OC.quoteSec * 1000); if (c) return c; const m = await Q(seg, [id]); return m ? m[String(id)] : null; },
          sessionFrac: () => Math.min(1, Math.max(0, (minOf(t) - cfg._derived.openMin) / (cfg._derived.closeMin - cfg._derived.openMin))),
          nseLot: (s) => (deps.nseLot ? deps.nseLot(s) : null), registryLot: (s) => (deps.registryLot ? deps.registryLot(s) : null),
          iv: deps.optionIv || null, charges, now,
        }, cfg, card.day);
      } catch (e) { err(e); pick = { status: 'NO_DATA', why: [e.message] }; }
      return pick;
  }
  /* picks that waited out a quote pause: re-read, at most 10 per poll, never older than 15 min */
  async function retryPicks(t) {
    if (!st.repick.length || quotePaused(t)) return;
    const batch = st.repick.splice(0, 10);
    for (const r of batch) {
      if (t - r.card.barEnd > 15 * MIN) continue;
      const pick = await pickFor(r.x, r.card, t);
      pick.retried = true;
      if (quotePausedPick(pick) && ++r.tries < 3) { st.repick.push(r); continue; }
      r.card.pick = pick; st.picks.set(idOf(r.card), pick);
      st.health.picksRetried = (st.health.picksRetried || 0) + 1;
      saveCard({ ...r.card, _update: true });
      push('card', r.card);
    }
  }

  /* Today's cards survive a restart: one JSON line per card (the pick, when there is
     one, is a second line for the same key; the later line wins on load). */
  const cardsFile = (d) => (dir ? path.join(dir, `cards-${d}.jsonl`) : null);
  /* WRITE-ONCE (docs/199 D1/D2): an id is appended once; a second event line for the same id is
     refused and counted. The only later line allowed for an id is its _update (the option pick,
     which never changes cross / state / score). Only the lock holder writes. */
  function saveCard(card) {
    const f = cardsFile(card.day);
    if (!f || !writer) return false;
    const id = idOf(card);
    if (!card._update) {
      if (card.day === st.day && st.ids.has(id)) { st.health.duplicateRefused++; return false; }
      if (card.day === st.day) st.ids.add(id);
    }
    try { fs.appendFileSync(f, JSON.stringify({ ...card, id }) + '\n'); return true; } catch (e) { err(e); return false; }
  }
  function loadCards(d) {
    const f = cardsFile(d);
    if (!f || !fs.existsSync(f)) return [];
    const byKey = new Map();
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line) continue;
      try {
        const c = JSON.parse(line); const upd = !!c._update; delete c._update;
        const id = idOf(c); c.id = id;
        if (!byKey.has(id) || upd) byKey.set(id, c);              // the first event line wins; an _update adds the pick
      } catch (_) { /* a torn last line is skipped */ }
    }
    return [...byKey.values()].sort((a, b) => a.barEnd - b.barEnd);
  }

  /* ── 4. marking ── */
  /* ── the BOARD: every symbol, its EMA side on each timeframe, and its ATM CE/PE ──
     Owner, 2026-09-26: "all 210 stock with stock option". Refreshed every
     live.boardSec: EMA sides from the closed bars already held (no broker call), and
     ONE NSE_FNO quote call for every symbol's ATM CE and PE (≤ 1000 ids per call). */
  /* EMA categories on the board (owner, 2026-09-26: "EMA category … 9, 21, 50, 200"):
     price against each EMA, and the three standard pairs 9×21, 21×50, 50×200.
     Every value is from CLOSED bars; an EMA without enough bars is null ("—"). */
  const BOARD_EMAS = [9, 21, 50, 200];
  const BOARD_PAIRS = [[9, 21], [21, 50], [50, 200]];
  /* BOARD = DECIDED BARS ONLY (fix round 1, docs/199 B1): for a scanned symbol the board's EMA
     sides and "last cross" are computed from the bars the decision path has already decided
     (FINAL, frozen) — never from quote-sampled minutes — so a shown cross cannot move, flip or
     vanish later. The 9×21 last cross of today is the stored event (its id is attached). The
     option legs (no decision path) keep their sampled bars and say so. */
  function sideOf(x, tf, t) {
    let bars = x.builder.build(tf, t);
    if (x.done) { const d = isNum(x.done[tf]) ? x.done[tf] : -Infinity, today = st.day || dayOf(t); bars = bars.filter((b) => (b.day < today) || (b.day === today && b.t <= d)); }
    const i = bars.length - 1;
    if (i < 1) return { side: null, bars: bars.length };
    const closes = bars.map((b) => b.c);
    const E = {};
    for (const n of BOARD_EMAS) E[n] = bars.length >= Math.max(n, cfg.warmup.minBars) || n <= 21 ? I.ema(closes, n, cfg.indicators.emaSeed) : null;
    const close = closes[i];
    const ema = {}, vs = {};
    for (const n of BOARD_EMAS) {
      const v = E[n] && isNum(E[n][i]) ? E[n][i] : null;
      ema[n] = v;
      vs[n] = v === null ? null : { side: close > v ? 'UP' : close < v ? 'DOWN' : null, distPct: (100 * (close - v)) / v };
    }
    const pairs = {};
    for (const [a, b] of BOARD_PAIRS) {
      const f = E[a], s = E[b];
      if (!f || !s || !isNum(f[i]) || !isNum(s[i])) { pairs[`${a}x${b}`] = null; continue; }
      let k = i;
      while (k > 0 && !S.crossAt(f, s, k)) k--;
      const crossed = k > 0 ? S.crossAt(f, s, k) : null;
      pairs[`${a}x${b}`] = { side: f[i] > s[i] ? 'UP' : f[i] < s[i] ? 'DOWN' : null, gapPct: (100 * (f[i] - s[i])) / s[i],
        lastCross: crossed, lastCrossEnd: crossed ? C.barEnd(bars[k]) : null, barsSince: crossed ? i - k : null };
    }
    const p = pairs['9x21'];
    if (p && p.lastCross && x.done) { const ev = st.cards.find((c) => c.symbol === x.symbol && c.tf === tf && c.barEnd === p.lastCrossEnd); p.eventId = ev ? ev.id : null; }
    const warm = bars.length >= cfg.warmup.minBars;
    return { close, ema, vs, pairs, bars: bars.length, warm,
      /* the 9×21 fields stay at the top level: the crosses tab and older pages read them */
      side: warm && p ? p.side : null, emaFast: ema[9], emaSlow: ema[21], gapPct: p ? p.gapPct : null,
      lastCross: p ? p.lastCross : null, lastCrossEnd: p ? p.lastCrossEnd : null, barsSince: p ? p.barsSince : null };
  }
  function atmFor(x) {
    const ltp = x.ltp;
    if (!isNum(ltp)) return null;
    const c = x.atm;
    if (c && c.day === st.day && Math.abs(ltp - c.strike) <= c.halfStep) return c;
    try {
      const ex = O.pickExpiry(hist.expiries(x.symbol), st.day || dayOf(now()), cfg);
      if (!ex.expiry) return (x.atm = { day: st.day, error: ex.why });
      const ks = hist.strikes(x.symbol, ex.expiry);
      const k = O.chooseStrike(ks, ltp, 'CE', { ...cfg, option: { ...cfg.option, strikeMode: 'ATM' } });
      if (k === null) return (x.atm = { day: st.day, error: 'no listed strike' });
      const idx = ks.indexOf(k);
      const step = Math.min(...[ks[idx + 1] - k, k - ks[idx - 1]].filter((v) => isNum(v) && v > 0));
      const ce = hist.resolveOption(x.symbol, { expiry: ex.expiry, strike: k, type: 'CE' });
      const pe = hist.resolveOption(x.symbol, { expiry: ex.expiry, strike: k, type: 'PE' });
      const L = O.lotFor({ kind: x.kind, nseLot: deps.nseLot ? deps.nseLot(x.symbol) : null, dhanLot: (ce || pe || {}).lot, registryLot: deps.registryLot ? deps.registryLot(x.symbol) : null });
      const ref = (o, strike) => (o ? { strike, securityId: o.securityId, segment: o.segment, instrument: o.instrument } : null);
      let otm = null;
      if (x.kind === 'index' && OC.indexOtmSteps > 0) {
        const n = OC.indexOtmSteps, kc = ks[idx + n], kp = ks[idx - n];
        otm = { ce: isNum(kc) ? ref(hist.resolveOption(x.symbol, { expiry: ex.expiry, strike: kc, type: 'CE' }), kc) : null,
                pe: isNum(kp) ? ref(hist.resolveOption(x.symbol, { expiry: ex.expiry, strike: kp, type: 'PE' }), kp) : null };
      }
      x.atm = { day: st.day, expiry: ex.expiry, rolled: !!ex.rolled, strike: k, halfStep: isNum(step) ? step / 2 : Infinity, lot: L.lot, lotNote: L.note,
        ce: ref(ce, k), pe: ref(pe, k), otm };
      return x.atm;
    } catch (e) { return (x.atm = { day: st.day, error: e.message }); }
  }
  async function refreshBoard(t) {
    const rows = [];
    let n = 0;
    for (const x of st.sym.values()) {
      if (!x.id) continue;
      if (++n % 20 === 0) await new Promise((r) => setImmediate(r));
      const tf = {};
      if (x.warm) for (const m of cfg.timeframes.signalMin) tf[m] = sideOf(x, m, t);
      const a = x.warm ? atmFor(x) : null;
      if (x.warm && OC.enabled) ensureLegs(x);
      const pc = prevCloseOf(x);
      rows.push({ symbol: x.symbol, kind: x.kind, warm: x.warm, ltp: isNum(x.ltp) ? x.ltp : null, ltpSrc: x.ltpLive ? 'live' : (isNum(x.ltp) ? 'last close' : null),
        chgPct: isNum(x.ltp) && isNum(pc) && pc > 0 ? (100 * (x.ltp - pc)) / pc : null, prevClose: isNum(pc) ? pc : null,
        ageSec: x.builder.ageSec(t), tf, option: a && !a.error ? { expiry: a.expiry, rolled: a.rolled, strike: a.strike, lot: a.lot, lotNote: a.lotNote, ce: null, pe: null } : (a ? { error: a.error } : null), _atm: a });
    }
    /* one quote call per segment for every ATM CE and PE */
    const bySeg = new Map();
    for (const r of rows) for (const side of ['ce', 'pe']) {
      const leg = r._atm && r._atm[side];
      if (!leg) continue;
      if (!bySeg.has(leg.segment)) bySeg.set(leg.segment, []);
      bySeg.get(leg.segment).push(leg.securityId);
    }
    const quotes = new Map();
    /* the legs' own poll already quoted most of these contracts: reuse, ask only for the rest */
    const fresh = Math.max(cfg.live.boardSec, OC.quoteSec) * 1000;
    for (const [seg, all] of bySeg) {
      const ids = [];
      for (const id of all) { const c = cachedQuote(id, fresh); const q = c ? O.parseQuote(c) : null; if (q) { if (q.recvAt == null) { const e = qcache.get(String(id)); q.recvAt = e ? e.at : null; } quotes.set(String(id), q); } else ids.push(id); }
      if (!ids.length) continue;
      if (quotePaused()) break;
      try {
        const raw = await Q(seg, ids);
        const tq = now();
        for (const id of ids) { const q = O.parseQuote(raw && raw[String(id)]); if (q) { if (q.recvAt == null) q.recvAt = tq; quotes.set(String(id), q); } }
      } catch (e) { if (e.code !== 'QUOTE_PAUSE') err(e); }
    }
    for (const r of rows) {
      if (OC.enabled) {
        r.optionChart = {};
        for (const type of ['CE', 'PE']) {
          const l = st.legs.get(legKey(r.symbol, type));
          if (!l) { r.optionChart[type.toLowerCase()] = null; continue; }
          const tf = {};
          if (l.warm) for (const m of cfg.timeframes.signalMin) { const v = sideOf(l, m, t); tf[m] = v.bars >= OC.minBars ? v : { side: null, bars: v.bars }; }
          r.optionChart[type.toLowerCase()] = { strike: l.strike, expiry: l.expiry, ltp: l.ltp, warm: l.warm, warmError: l.warmError, tf };
        }
      }
      if (r.option && !r.option.error) for (const side of ['ce', 'pe']) {
        const leg = r._atm[side];
        const q = leg ? quotes.get(String(leg.securityId)) : null;
        const fr = q ? OF.classify({ recvAgeMs: isNum(q.recvAt) ? Math.max(0, t - q.recvAt) : null, lttAgeMs: isNum(q.lttAt) ? Math.max(0, t - q.lttAt) : null, ltp: q.ltp, bid: q.bid, ask: q.ask }) : null;
        r.option[side] = q ? { ltp: q.ltp, bid: q.bid, ask: q.ask, oneLot: isNum(q.ltp) && r.option.lot ? q.ltp * r.option.lot : null,
          fresh: fr.state, freshWhy: fr.why, ref: fr.ref, refSrc: fr.refSrc } : null;
      }
      delete r._atm;
    }
    st.board = { at: new Date(t).toISOString(), rows, market: marketOf(t) };
    push('board', { at: st.board.at, n: rows.length });
  }

  async function markBook(t) {
    if (scannerOnly) return;
    const want = book.wanted(t);
    if (!want.length) { book.mark(new Map(), t); return; }
    const bySeg = new Map();
    for (const w of want) { if (!bySeg.has(w.segment)) bySeg.set(w.segment, []); bySeg.get(w.segment).push(w.securityId); }
    const quotes = new Map();
    for (const [seg, ids] of bySeg) {
      const raw = await Q(seg, ids);
      for (const id of ids) { const q = O.parseQuote(raw && raw[String(id)]); if (q) quotes.set(String(id), q); }
    }
    for (const c of book.mark(quotes, t)) push('exit', c);
  }

  /* ── measure + report ── */
  function measureCards(t) {
    for (const c of st.cards) {
      if (c.outcome && cfg.measure.horizonBars.every((N) => c.outcome[N])) continue;
      const x = st.sym.get(c.symbol); if (!x) continue;
      c.outcome = R.measure(c, x.builder.build(c.tf, t), cfg);
    }
  }
  function measureOptCrosses(t) {
    for (const ev of st.optCrosses) {
      if (ev.premiumOutcome && cfg.measure.horizonBars.every((N) => ev.premiumOutcome[N])) continue;
      const leg = st.legs.get(`${ev.symbol}:${ev.type}`);
      ev.premiumOutcome = R.measureOptPremium(ev, leg, t, cfg);
    }
  }
  function report(day) {
    const b = book.day(day);
    return R.build({ day, cards: st.cards.filter((c) => c.day === day), book: b, health: { ...st.health, warmup: { ...st.warmup } } }, cfg);
  }
  function writeReport(day) {
    const r = report(day);
    if (dir && writer) {
      sw.writeJsonSync(path.join(dir, `report-${day}.json`), r.json, { pretty: 1 });
      sw.writeFileAtomicSync(path.join(dir, `report-${day}.md`), r.markdown);
    }
    push('report', { day });
    return r;
  }

  /* ── the tick ── */
  let busy = false;
  async function tick() {
    if (busy) return; busy = true;
    const t = now();
    try {
      const day = dayOf(t), m = minOf(t), wd = new Date(t + cfg._derived.tzOffsetMs).getUTCDay();
      const session = SESSION.at(t, cfg, sessionCalendar);
      if (st.day !== day) {
        /* the day that just ended becomes the last session, as it was seen live */
        if (st.day && (st.cards.length || st.optCrosses.length)) {
          st.last = { day: st.day, cards: st.cards, optCrosses: st.optCrosses, source: 'live', keys: new Set(st.cards.map(idOf)) };
        }
        st.day = day; st.optCrosses = []; st.cards = loadCards(day); st.picks.clear(); st.engine = new S.SignalEngine(cfg); st.lastBarEnd = null;
        st.ids = new Set(st.cards.map(idOf));
        /* RESTART: the engine's memory and the last decided bar per symbol+tf come back with
           the ledger; without a state file every bar of today is decided again through the
           same path (existing ids are never written twice) */
        st.doneBy = {};
        st.stateRestored = loadState(day);
        ivs.ensureDay(day);                                   // today's IV / OI observations back from disk (restart)
        ivs.prune(minusDays(day, 7));
        const dayStart = C.istMs(day, 0, cfg);
        for (const x of st.sym.values()) {
          x.done = { ...(st.doneBy[x.symbol] || {}) }; x.wait = {}; x.retryAt = null; x.lastReadAt = null; x.lastTryAt = null;
          x.builder.purgeSamples(dayStart);                 // yesterday's quote samples never enter EMA history
        }
        /* a report already written today is final — a restart after 15:40 must not overwrite it with an empty day */
        if (dir && fs.existsSync(path.join(dir, `report-${day}.json`))) st.reportDone = day;
      }
      /* the ledger lock's heartbeat (a lock not refreshed for LOCK_STALE_MS is taken over) */
      if (lock.file && writer && (!st.lockTouchAt || Date.now() - st.lockTouchAt > 30e3)) { st.lockTouchAt = Date.now(); try { const tt = new Date(); fs.utimesSync(lock.file, tt, tt); } catch (_) { /* heartbeat best effort */ } }
      if (!cfg.live.enabled) return;
      /* T83/T84: the WebSocket router — subscribe, stale check, index option ladder, the option minute job; after the
         close the reconcile (stocks from their own REST minutes, index options one governed read per tick) */
      if (ws) {
        try { ws.tick(t, { hist, spotOf: (s) => { const y = st.sym.get(s); if (!y) return null; if (isNum(y.ltp)) return y.ltp; const b = y.builder.bars1m(); return b.length ? b[b.length - 1].c : null; } }); } catch (e) { err(e); }
        if (m >= session.closeMin + 5 && session.tradingDay) {
          try { ws.reconcileUnderlyings(day); } catch (e) { err(e); }
          if (!st.wsRecJob) st.wsRecJob = ws.reconcileIndexStep(t, histWarm).catch(err).finally(() => { st.wsRecJob = null; });
        }
      }
      /* warm-up may run any time (a weekend start is warm by Monday 09:15) */
      if (!st.warmup.running && !(st.warmup.pausedUntil > t) && (symbols().some((s) => needsWarm(entry(s), t)) || [...st.legs.values()].some((l) => needsWarmLeg(l, t)))) warmup().catch(err);
      /* market closed: the board still shows the last session (refreshed rarely — prices do not move) */
      const mk = marketOf(t);
      if (!mk.open && st.warmup.done && !st.warmup.running && (!st.boardAt || t - st.boardAt >= cfg.live.boardSec * 10 * 1000)) { st.boardAt = t; await refreshBoard(t); }
      if (!session.tradingDay) return;
      if (!quoteBatch) { st.health.lastError = 'no quoteBatch from the host — live scanning is off'; return; }
      if (session.inMarketHours && (mk.open || session.readOnly)) {
        await pollQuotes(t);
        try { observeHostIv(); } catch (e) { err(e); }
        if (mk.open && !session.readOnly) { try { await retryPicks(t); } catch (e) { err(e); } }
        st.health.polls++; st.health.lastPollAt = new Date(t).toISOString();
        /* the decision sweep runs BESIDE the 2-s quote poll, never in front of it (measured
           2026-09-28: polls fell to one a minute while re-reads waited in the data lane). One
           sweep at a time; it ends when no symbol has an undecided closed bar, and the next
           tick starts the next one. */
        if (!st.barJob) {
          st.barJob = (async () => {
            try { await sweep(); measureCards(now()); measureOptCrosses(now()); }
            catch (e) { err(e); }
            finally { st.barJob = null; }
          })();
        }
        /* the option-premium charts: on the ONE-MINUTE grid, each timeframe at its own bar end */
        const legEnd = lastBoundary(t, session.closeMin);
        if (legEnd && legEnd !== st.lastBarEnd) {
          st.lastBarEnd = legEnd;
          if (!st.legJob) {
            st.legJob = (async () => {
              try { await onLegBarClose(legEnd, t, closedTfs(legEnd)); }
              catch (e) { err(e); }
              finally { st.legJob = null; }
            })();
          } else st.health.legJobsSkipped = (st.health.legJobsSkipped || 0) + 1;
        }
        if (deps.noTimer) { if (st.barJob) await st.barJob; if (st.legJob) await st.legJob; }   // tests: one tick = one step
        if (!session.readOnly && mk.strategySessionSupported) await markBook(t);
        else if (m >= cfg._derived.squareOffMin && book.wanted(t).length && sessionCalendar.sessionAt(t,{segment:'NSE_FNO'}).inMarketHours===true) await markBook(t);
        if (!st.boardAt || t - st.boardAt >= cfg.live.boardSec * 1000) { st.boardAt = t; await refreshBoard(t); }
        /* the poll is 2 s now; the page does not need the full status that often */
        if (!st.pushAt || t - st.pushAt >= 5000) { st.pushAt = t; push('status', statusView(t)); }
      } else if (m >= cfg._derived.squareOffMin && book.wanted(t).length && sessionCalendar.sessionAt(t,{segment:'NSE_FNO'}).inMarketHours===true) {
        await markBook(t);                                  // square-off needs an actual executable exchange session
      }
      if (m >= Math.max(cfg._derived.reportMin, session.special ? session.closeMin + 1 : 0) && st.reportDone !== day) {
        measureCards(t); measureOptCrosses(t); writeReport(day); st.reportDone = day;
        try { saveTail(day); st.tailSaved = day; } catch (e) { err(e); }
      }
    } catch (e) { err(e); }
    finally { try { ivs.flush(); } catch (e) { err(e); } busy = false; }
  }
  let timer = null;
  if (!deps.noTimer) timer = setInterval(() => { tick(); }, cfg.live.pollSec * 1000);

  /* ── views ── */
  /* ── option chain, direct from Dhan (fallback for stocks the bot's sweep has not read) ── */
  const chainCache = new Map();          // symbol → { at, data }
  let chainSrc = null;
  function chainSource() {
    if (deps.chain) return deps.chain;
    if (!chainSrc) chainSrc = new (require('../dhan-chain').DhanChain)();
    return chainSrc;
  }
  function maxPainOf(strikes) {
    let best = null;
    for (const x of strikes) {
      let pain = 0;
      for (const s of strikes) {
        if (isNum(s.ce.oi) && x.k > s.k) pain += (x.k - s.k) * s.ce.oi;
        if (isNum(s.pe.oi) && x.k < s.k) pain += (s.k - x.k) * s.pe.oi;
      }
      if (!best || pain < best.pain) best = { k: x.k, pain };
    }
    return best ? best.k : null;
  }
  async function chainOf(sym) {
    const t = now();
    const ttl = (marketOf(t).open ? 5 : 60) * MIN;
    const c = chainCache.get(sym);
    if (c && t - c.at < ttl) return { ...c.data, cached: true };
    const src = chainSource();
    const full = await src.getFull(sym);
    if (!full || !full.ok) return { ok: false, symbol: sym, reason: (full && full.reason) || 'NO_CHAIN', error: (full && full.detail) || null, source: 'dhan option chain (direct)' };
    const ids = typeof src.ids === 'function' ? src.ids(sym) : null;
    const lot = ids && ids.lot > 0 ? ids.lot : null;
    const money = (p) => (lot && isNum(p) && p > 0 ? Math.round(p * lot) : null);
    const leg = (o) => {
      const m = (o && o.market_data) || {}, g = (o && o.option_greeks) || {};
      return { ltp: m.ltp ?? null, cost: money(m.ltp), oi: m.oi ?? null, oiChg: isNum(m.oi) && isNum(m.prev_oi) ? m.oi - m.prev_oi : null,
        vol: m.volume ?? null, iv: g.iv ?? null, bid: m.bid_price ?? null, ask: m.ask_price ?? null, prevClose: m.close_price ?? null };
    };
    const strikes = full.rows.map((r) => ({ k: r.strike_price, ce: leg(r.call_options), pe: leg(r.put_options) }));
    const spot = full.rows.length ? full.rows[0].underlying_spot_price : null;
    let atm = null;
    if (isNum(spot)) for (const x of strikes) if (atm === null || Math.abs(x.k - spot) < Math.abs(atm - spot)) atm = x.k;
    const a = strikes.find((x) => x.k === atm);
    const data = { ok: true, symbol: sym, at: t, spot, expiry: full.expiry, atmStrike: atm, maxPain: maxPainOf(strikes), lot, strikes,
      cost: a ? { ce: a.ce.cost, pe: a.pe.cost, lot } : null,
      source: 'dhan option chain (direct)', note: marketOf(t).open ? null : 'Market closed — the chain shows the last traded values.' };
    chainCache.set(sym, { at: t, data });
    if (chainCache.size > 400) chainCache.delete(chainCache.keys().next().value);
    return data;
  }
  function marketOf(t) {
    const session = SESSION.at(t, cfg, sessionCalendar);
    const raw = sessionCalendar?.sessionAt ? sessionCalendar.sessionAt(t,{segment:'NSE_CASH',cashClass:'UNKNOWN'}) : null;
    const policy = require('../strategy-session').regularSession(raw);
    return {...policy,open:policy.inMarketHours,readOnly:session.readOnly,
      collectionOpen:session.inMarketHours,collectionSegment:'NSE_FNO',
      sessionOpenMin:session.openMin,sessionCloseMin:session.closeMin,sessionSource:session.source,
      lastSessionDay:st.last.day,lastSessionSource:st.last.source,
      note:session.readOnly && session.inMarketHours ? 'Special exchange session: data collection only; strategy signals and entries remain WAIT.' : policy.inMarketHours ? null : policy.strategyReason || raw?.reason || 'Market closed — the last session is shown.'};
  }
  const countsOf = (cards) => ({ ELIGIBLE: cards.filter((c) => c.state === 'ELIGIBLE').length, WATCH: cards.filter((c) => c.state === 'WATCH').length, BLOCKED: cards.filter((c) => c.state === 'BLOCKED').length });
  function statusView(t = now()) {
    const syms = [...st.sym.values()];
    const ages = syms.filter((x) => x.warm).map((x) => x.builder.ageSec(t)).filter(isNum);
    return {
      day: st.day, at: new Date(t).toISOString(), market: marketOf(t),
      warmup: { ...st.warmup, warm: syms.filter((x) => x.warm).length, failed: syms.filter((x) => x.warmError).map((x) => ({ symbol: x.symbol, error: x.warmError })).slice(0, 30) },
      optionLegs: { total: st.legs.size, warm: [...st.legs.values()].filter((l) => l.warm).length, crossesToday: st.optCrosses.length },
      health: { ...st.health, quoteSource: quoteBatch ? (feedLive() ? 'dhan WebSocket feed (REST for the rest)' : 'dhan quoteBatch (host)') : null, feed: feedStatus(), quotePausedUntil: quotePaused(t) ? new Date(st.quotePauseUntil).toISOString() : null,
        ws: ws ? ws.status(t) : { enabled: false } },
      stale: { maxAgeSec: ages.length ? Math.max(...ages) : null, limitSec: cfg.stale.candleMaxAgeSec, isStale: ages.length ? Math.max(...ages) > cfg.stale.candleMaxAgeSec : null, frozenSpot: st.spot.frozen },
      ivoi: IVON ? { ...ivs.status(), rule: 'OI Δ and IV as known at the bar close; missing → WAIT OI/IV DATA MISSING (config ivoi)' } : { enabled: false },
      decisions: { rule: 'every symbol, every bar close of 3/5/15m, on FINAL (all-REST) candles only; one Dhan read per symbol per pass',
        stateRestored: !!st.stateRestored, waitingNow: (() => { const w = {}; for (const x of syms) for (const v of Object.values(x.wait || {})) w[v.reason] = (w[v.reason] || 0) + 1; return w; })(),
        recentWaits: st.waitLog.slice(-20) },
      counts: { ELIGIBLE: st.cards.filter((c) => c.state === 'ELIGIBLE').length, WATCH: st.cards.filter((c) => c.state === 'WATCH').length, BLOCKED: st.cards.filter((c) => c.state === 'BLOCKED').length },
      book: book.status(t),
      history: { priorDaysSource: upSource ? 'upstox' : 'dhan', upstox: up ? up.status() : null,
        upstoxPausedUntil: upAuthFailAt && !upUsable() && up && up.enabled() ? new Date(upAuthFailAt + (Number(HC.upstoxAuthRetryMin) || 30) * 60e3).toISOString() : null },
    };
  }
  const HONESTY = [
    'Paper only — no order is placed, and there is no order button.',
    'Directional option buying has no measured edge here (PF 0.94). The paper book is a measurement, not a strategy claim.',
    'The engine is unmeasured: reliability null, veto-only.',
    'Signals are decided on Dhan\'s own 1-min bars, re-read at the close; sampled bars only choose which stocks to re-read.',
    '"—" means the data was not available. It is never 0.',
    'IV and OI are read as they were known at the bar close (ATM CE/PE open interest change over 15 min, ATM IV); a missing or too-old value means WAIT, never a guess. Thresholds are in config ivoi and are not measured as an edge.',
  ];

  if (app && typeof app.get === 'function') {
    app.get('/api/ema-scanner', (req, res) => {
      const t = now();
      const limit = Math.min(500, Number(req.query.limit) || 300);
      res.json({ ok: true, ...statusView(t), cards: st.cards.slice(-limit),
        lastSession: st.last.day ? { day: st.last.day, source: st.last.source, counts: countsOf(st.last.cards), cards: st.last.cards.slice(-limit),
          note: 'Replayed crosses use the ban list readable now and show the ATM strike at the cross without a price.' } : null,
        paper: scannerOnly ? null : book.day(dayOf(t)), scannerOnly, honesty: HONESTY,
        rules: { ema: `${cfg.indicators.emaFast}/${cfg.indicators.emaSlow}`, timeframes: cfg.timeframes.signalMin, window: `${cfg.gates.firstSignalHHMM}-${cfg.gates.lastSignalHHMM}`, squareOff: cfg.gates.squareOffHHMM, eligibleMin: cfg.score.eligibleMin } });
    });
    app.get('/api/ema-scanner/stream', (req, res) => {
      res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      if (res.flushHeaders) res.flushHeaders();
      res.write(`event: status\ndata: ${JSON.stringify(statusView())}\n\n`);
      clients.add(res);
      const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch (_) { /* closed */ } }, cfg.live.sseHeartbeatSec * 1000);
      req.on('close', () => { clearInterval(hb); clients.delete(res); });
    });
    app.get('/api/ema-scanner/symbol/:sym', (req, res) => {
      const s = String(req.params.sym || '').toUpperCase();
      const x = st.sym.get(s);
      if (!x) return res.status(404).json({ ok: false, error: `${s} is not in the scanner universe` });
      const t = now();
      const per = {};
      for (const tf of tfs) {
        const bars = x.builder.build(tf, t);
        const ind = I.computeAll(bars, cfg);
        per[tf] = { bars: ind.bars, warm: ind.warm, last: ind.last };
      }
      /* 2026-11-13 (one-side tracking, read-only): the newest held day's first and last 3-minute bar, so a reader can
         measure "how far from today's open" on the SAME bars the one-side detector uses (its no-chase rule reads
         today[0].o). Held bars only — nothing is fetched. null when no 3-minute bar is held. */
      let sessionBars = null;
      try {
        const b3 = x.builder.build(3, t), lastBar = b3.length ? b3[b3.length - 1] : null, firstBar = lastBar ? b3.find((b) => b.day === lastBar.day) : null;
        if (firstBar) sessionBars = { day: lastBar.day, firstT: firstBar.t, open: firstBar.o, lastT: lastBar.t, lastClose: lastBar.c };
      } catch (_) { sessionBars = null; }
      res.json({ ok: true, symbol: s, kind: x.kind, warm: x.warm, warmError: x.warmError, ageSec: x.builder.ageSec(t), daily: x.daily, timeframes: per, sessionBars, cards: st.cards.filter((c) => c.symbol === s) });
    });
    app.get('/api/ema-scanner/report', (req, res) => {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.day || '')) ? String(req.query.day) : dayOf(now());
      const f = dir ? path.join(dir, `report-${day}.json`) : null;
      if (f && fs.existsSync(f)) return res.json({ ok: true, source: 'file', report: sw.readJsonSync(f) });
      if (day === st.day) return res.json({ ok: true, source: 'live (not final)', report: report(day).json });
      res.status(404).json({ ok: false, error: `no report for ${day}` });
    });
    app.get('/api/ema-scanner/board', async (_req, res) => {
      if (!st.board) { try { await refreshBoard(now()); } catch (e) { return res.status(500).json({ ok: false, error: e.message }); } }
      res.json({ ok: true, ...st.board, timeframes: cfg.timeframes.signalMin, emas: BOARD_EMAS, pairs: BOARD_PAIRS.map(([a, b]) => `${a}x${b}`) });
    });
    app.get('/api/ema-scanner/option-crosses', (_req, res) => {
      res.json({ ok: true, enabled: OC.enabled, day: st.day, legs: st.legs.size, warm: [...st.legs.values()].filter((l) => l.warm).length,
        exactReads: st.health.optExactReads || 0, rows: st.optCrosses.slice(-500),
        lastSession: st.last.day ? { day: st.last.day, source: st.last.source, rows: st.last.optCrosses.slice(-500) } : null });
    });
    /* ONE stock's whole option chain, read from Dhan directly (owner, 2026-09-26: "add option
       chains all option stocks"). The page asks the bot's own sweep first
       (/api/stock-options/chain); this route is the fallback when the sweep has not read the
       stock — e.g. after a restart on a weekend, when the sweep does not run. Every call goes
       through dhan-rate's process-wide 'chain' lane (one request per ~3 s for the account),
       and a chain is kept for chainCacheMin before it is asked again. */
    app.get('/api/ema-scanner/chain', async (req, res) => {
      const s = String(req.query.s || '').trim().toUpperCase();
      if (!/^[A-Z0-9&_-]{1,20}$/.test(s)) return res.status(400).json({ ok: false, error: 'bad symbol' });
      try { res.json(await chainOf(s)); } catch (e) { err(e); res.json({ ok: false, symbol: s, reason: 'ERROR', error: e.message }); }
    });
    /* Proof that the two vendors agree (owner's rule: "pela data perfect karvano che").
       One symbol, one past day: Dhan's and Upstox's 1-min bars side by side — how many
       minutes each has, and where closes or volumes differ. Two broker calls; nothing cached. */
    app.get('/api/ema-scanner/verify-sources', async (req, res) => {
      const s = String(req.query.s || '').trim().toUpperCase();
      const day = String(req.query.day || '');
      if (!/^[A-Z0-9&_-]{1,20}$/.test(s)) return res.status(400).json({ ok: false, error: 'bad symbol' });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day >= dayOf(now())) return res.status(400).json({ ok: false, error: 'day must be a past day YYYY-MM-DD' });
      if (!up || !up.enabled()) return res.status(503).json({ ok: false, error: 'Upstox not configured (UPSTOX_ACCESS_TOKEN)' });
      const x = st.sym.get(s);
      if (!x || !x.id) return res.status(404).json({ ok: false, error: `${s} not in the scanner universe` });
      const desc = { kind: x.kind === 'index' ? 'index' : 'equity', symbol: s };
      try {
        const [a, b] = await Promise.all([hist.intraday(x.id, { interval: '1', from: day, to: day }), up.intraday1m(desc, day, day)]);
        const A = new Map(a.map((r) => [r.ts, r])), B = new Map(b.map((r) => [r.ts, r]));
        const both = [...A.keys()].filter((k) => B.has(k)).sort((p, q) => p - q);
        const tol = Math.max(0.05, 0.0001 * ((a[0] && a[0].close) || 0));
        const closeDiff = [], volDiff = [];
        for (const k of both) {
          const p = A.get(k), q = B.get(k);
          for (const f of ['open', 'high', 'low', 'close']) if (Math.abs(p[f] - q[f]) > tol) { closeDiff.push({ time: p.time, field: f, dhan: p[f], upstox: q[f] }); break; }
          if (isNum(p.volume) && isNum(q.volume) && p.volume !== q.volume) volDiff.push({ time: p.time, dhan: p.volume, upstox: q.volume });
        }
        const only = (M, N) => [...M.values()].filter((r) => !N.has(r.ts)).map((r) => r.time);
        const sum = (rows) => rows.reduce((t, r) => t + (isNum(r.volume) ? r.volume : 0), 0);
        res.json({ ok: true, symbol: s, day, dhanBars: a.length, upstoxBars: b.length, common: both.length,
          priceMismatches: closeDiff.length, priceTolerance: tol, volumeMismatches: volDiff.length,
          dhanVolume: sum(a), upstoxVolume: sum(b), onlyDhan: only(A, B).slice(0, 40), onlyUpstox: only(B, A).slice(0, 40),
          samples: { price: closeDiff.slice(0, 20), volume: volDiff.slice(0, 20) } });
      } catch (e) { res.status(502).json({ ok: false, error: String(e.message || e).slice(0, 200), code: e.code || null }); }
    });
    app.get('/api/ema-scanner/config', (_req, res) => res.json({ ok: true, config: cfg }));
  }

  /* T77 (2026-10-12): a READ-ONLY door for ema-cross — its 5-min crosses are decided on the SAME FINAL bars this
     scanner decides on (C.finalAt = closed + finalize lag + finality(), on this symbol's own builder of exchange
     1-min minutes). Nothing is read from the broker for it and nothing here changes. */
  LIVE.current = {
    finalAt: (symbol, tf, barT, t = now()) => {
      const x = st.sym.get(String(symbol || '').toUpperCase());
      if (!x) return { state: 'WAIT', reason: 'NO FINAL SOURCE', detail: `${symbol} is not in the EMA scanner universe` };
      if (!x.warm) return { state: 'WAIT', reason: 'WARMUP INCOMPLETE', detail: `the EMA scanner is still warming ${x.symbol}` };
      /* T83: the WebSocket-tick bar (closed at end + candles.wsCloseGraceMs) first; a bar the feed did not cover → the REST door */
      return C.finalAt(x.builder, tf, barT, t, ws ? { ws: true, feedAt: ws.feedAt() } : {});
    },
    /* watchlist-fo (owner 2026-10-14, docs/259): READ-ONLY views of what the scanner already holds — the last board
       (st.board, refreshed by the scanner itself) and today's cross cards. No refresh, no fetch, no copy of state. */
    board: () => st.board || null,
    cards: () => st.cards || [],
    /* T83: the 15:35 reconcile of one symbol's WebSocket answers against its own REST minutes (the official bars) */
    reconcile: (symbol, tf, day) => {
      const x = st.sym.get(String(symbol || '').toUpperCase());
      return x ? x.builder.wsReconcile(tf, day, null) : null;
    },
    ws,
  };
  return { tick, warmup, refreshBoard, report, writeReport, statusView, book, state: st, ivoi: ivs, ws, stop: () => { if (timer) clearInterval(timer); if (ws) ws.stop(); try { ivs.flush(); } catch (_) { /* best effort */ }
    if (lock.file && writer && HELD.has(lock.file)) { HELD.delete(lock.file); try { const j = require('../safe-write').readJsonSync(lock.file, { fallback: null }); if (j && j.pid === process.pid) fs.unlinkSync(lock.file); } catch (_) { /* already gone */ } } for (const r of clients) { try { r.end(); } catch (_) { /* gone */ } } clients.clear(); } };
};
/* T77: the mounted scanner's FINAL-bar door for ema-cross (null until mounted) */
module.exports.peek = () => LIVE.current;
