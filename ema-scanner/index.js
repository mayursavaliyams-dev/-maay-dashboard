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
 *      each CandleBuilder's forming minute — sampled candles, for screening only.
 *   3. when a 3/5/15-minute bar closes, symbols whose EMA9/21 are within
 *      live.nearCrossAtr × ATR on the sampled bars (or already crossed) get their
 *      EXACT Dhan 1-min re-read (at most live.exactReadsPerBar per bar), and only
 *      those are evaluated by the signal engine. A sampled-only bar never produces a
 *      signal.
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
const I = require('./indicators');
const S = require('./signals');
const O = require('./options');
const { PaperBook } = require('./paper-book');
const R = require('./report');
const MC_ = (() => { try { return require('../market-calendar'); } catch (_) { return null; } })(); const isHol_ = (day) => !!(MC_ && MC_.isHoliday(day));   /* NSE holidays (config/market-holidays.json), 02-10-2026 */

const MIN = 60e3;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const minusDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') - n * 86400e3).toISOString().slice(0, 10);

module.exports = function mountEmaScanner(app, deps = {}) {
  const cfg = deps.cfg || CFG.load();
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
  const smallest = Math.min(...cfg.timeframes.signalMin);

  if (dir) fs.mkdirSync(dir, { recursive: true });
  const RETRY_MS = 10 * MIN;
  const book = new PaperBook({ cfg, file: dir ? path.join(dir, 'paper-book.json') : null, now, charges, safeWrite: sw, istDay: dayOf });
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
    health: { polls: 0, quoteMisses: 0, exactReads: 0, exactSkipped: 0, errors: 0, lastError: null, lastPollAt: null, lastQuoteAt: null },
  };
  const clients = new Set();

  const symbols = () => {
    const stocks = (universe() || []).map((s) => String(s).toUpperCase());
    return [...new Set([...cfg.live.indices.map((s) => s.toUpperCase()), ...stocks])];
  };
  function entry(s) {
    let x = st.sym.get(s);
    if (!x) {
      const id = hist.resolve(s);
      x = { symbol: s, id, kind: id ? id.kind : null, builder: new C.CandleBuilder(cfg, s), warm: false, warmError: id ? null : 'no Dhan securityId', warmErrorAt: null, daily: null, lastExactAt: null };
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
  const readJson = (f) => { try { return f && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; } catch (_) { return null; } };
  async function intradayCached(key, id, from, today, desc = null) {
    const f = warmFile(key, '1m');
    const c = readJson(f);
    let rows, hit = false;
    if (c && c.v === 1 && Array.isArray(c.rows) && c.lastDay && c.lastDay >= from && c.lastDay < today) {
      const keep = c.rows.filter((r) => { const d = dayOf(r[0]); return d >= from && d <= c.lastDay; })
        .map((r) => ({ ts: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5], oi: null }));
      const fresh = await rangeRows(desc, id, minusDays(c.lastDay, -1), today);
      rows = keep.concat(fresh); hit = true;
    } else rows = await rangeRows(desc, id, from, today);
    st.health[hit ? 'warmCacheHits' : 'warmCacheMisses'] = (st.health[hit ? 'warmCacheHits' : 'warmCacheMisses'] || 0) + 1;
    const lastDay = minusDays(today, 1);         // every day before today is now complete in `rows`
    if (f && (!c || c.lastDay !== lastDay)) {
      try {
        sw.writeJsonSync(f, { v: 1, key: String(key), lastDay, savedAt: new Date(now()).toISOString(),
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
      if (desc.kind === 'equity') past = past.filter((r) => minOf(r.ts) < cfg._derived.equityEndMin);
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
    if (c && c.v === 1 && c.forDay === today && Array.isArray(c.rows)) return c.rows;
    let d = null;
    if (desc && upUsable()) {
      try {
        d = await up.daily(desc, from, today);
        if (!d.length) throw Object.assign(new Error('Upstox returned no daily bars'), { code: 'UPSTOX_EMPTY' });
        st.health.upstoxDaily = (st.health.upstoxDaily || 0) + 1;
      } catch (e) { upFail(e, desc); d = null; }
    }
    if (!d) d = await histWarm.daily(id, { from, to: today });
    if (f) { try { sw.writeJsonSync(f, { v: 1, forDay: today, rows: d }); } catch (e) { err(e); } }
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
    const rows = await intradayCached(x.symbol, x.id, minusDays(today, plan.intradayCalendarDays), today, desc);
    x.builder.upsert1m(rows);
    loadTails(x, today, plan.intradayCalendarDays);
    const d = await dailyCached(x.symbol, x.id, minusDays(today, plan.dailyCalendarDays), today, desc);
    x.daily = S.dailyContext(d, today, cfg);
    x.dailyCloses = d.filter((r) => isNum(r.close)).map((r) => ({ day: r.day, close: r.close }));
    const b1 = x.builder.bars1m();
    if (!isNum(x.ltp) && b1.length) x.ltp = b1[b1.length - 1].c;       // the last traded price until the first quote arrives
    x.sessionDay = lastSessionOf(x.builder, today);
    if (x.sessionDay) { try { replayStock(x, x.sessionDay, d); } catch (e) { err(e); } }
    if (st.day === today && x.builder.bars1m().some((b) => dayOf(b.t) === today)) { try { replayStock(x, today, d, 'today'); } catch (e) { err(e); } }
    if (OC.enabled) ensureLegs(x);
    x.warm = true; x.warmError = null;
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
    for (const c of loadCards(day)) { st.last.cards.push(c); st.last.keys.add(cardKey(c)); }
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
  function replayStock(x, day, dRows, mode = 'last') {
    const today = mode === 'today';
    if (!today && !ensureLast(day)) return;
    const t = now();
    const closedBy = t - cfg.candles.finalizeLagSec * 1000;
    const keys = today ? new Set(st.cards.map(cardKey)) : st.last.keys;
    const daily = S.dailyContext(dRows, day, cfg);
    const t15 = x.builder.build(cfg.timeframes.trendMin, t);
    const eng = today ? st.engine : new S.SignalEngine(cfg);
    const orb = C.orb(x.builder.bars1m(), day, cfg);
    const banned = x.kind === 'index' ? false : (st.replayBan ? st.replayBan.has(x.symbol) : null);
    const eventToday = x.kind === 'index' ? false : eventTodayOf(x.symbol, day);
    for (const tf of cfg.timeframes.signalMin) {
      const bars = x.builder.build(tf, t).filter((b) => b.day <= day && C.barEnd(b) <= closedBy);
      if (bars.length < 2) continue;
      const full = I.computeAll(bars, cfg);
      for (let i = 1; i < bars.length; i++) {
        if (!S.crossAt(full.series.emaFast, full.series.emaSlow, i)) continue;
        if (today && bars[i].day !== day) continue;          // the live engine only sees today's bars
        const end = C.barEnd(bars[i]);
        const r = eng.onBars({ symbol: x.symbol, kind: x.kind, tf, bars: bars.slice(0, i + 1),
          ind: { series: full.series, warm: i + 1 >= cfg.warmup.minBars, bars: i + 1, last: {} },
          t15: S.trendContext(t15, end, cfg), daily, nowMs: end + cfg.candles.finalizeLagSec * 1000,
          ctx: { banned, eventToday, news: null, orb } });
        if (!r || bars[i].day !== day) continue;
        const card = { ...r.card, verdict: { status: r.verdict.status, score: r.verdict.score, abstainReason: r.verdict.abstainReason, reliability: r.verdict.reliability },
          source: today ? 'dhan 1-min history (catch-up after a restart)' : 'dhan 1-min history (last-session replay)', replay: true, catchUp: today || undefined };
        if (keys.has(cardKey(card))) continue;
        if (card.state === 'ELIGIBLE' || card.state === 'WATCH') card.pick = replayPick(x, card, day, today);
        keys.add(cardKey(card));
        if (today) { st.cards.push(card); saveCard(card); st.health.catchUpCards = (st.health.catchUpCards || 0) + 1; }
        else st.last.cards.push(card);
      }
    }
    (today ? st.cards : st.last.cards).sort((a, b) => a.barEnd - b.barEnd);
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
        const expected = Math.floor((minOf(barEnd) - cfg._derived.openMin) / tf);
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
        securityId: c.securityId, builder: new C.CandleBuilder(cfg, k), warm: false, warmError: null, warmErrorAt: null, ltp: null, replaced: old ? old.strike : null,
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
        const expected = Math.floor((minOf(barEnd) - cfg._derived.openMin) / tf);
        const ev = { k, symbol: l.symbol, kind: l.kind || null, moneyness: l.moneyness || 'ATM', type: l.type, strike: l.strike, expiry: l.expiry, lot: l.lot, tf, cross, barT: bars[i].t, barEnd,
          close: bars[i].c, emaFast: f[i], emaSlow: s[i], todayBars, expectedBars: expected,
          thin: expected > 0 && (100 * todayBars) / expected < OC.thinTodayPct, source: 'dhan 1-min (exact), option contract' };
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

  /* the equity tail (15:15-15:30) built from quotes on earlier days */
  const tailFile = (d) => (dir ? path.join(dir, 'tail', `${d}.json`) : null);
  function loadTails(x, today, days) {
    if (!dir || x.kind !== 'equity') return;
    for (let k = 1; k <= days; k++) {
      const f = tailFile(minusDays(today, k));
      if (!f || !fs.existsSync(f)) continue;
      try {
        const j = sw.readJsonSync(f, { fallback: null });
        const rows = j && j.symbols && j.symbols[x.symbol];
        if (rows) x.builder.upsert1m(rows.map(([ts, o, h, l, c, v]) => ({ ts, open: o, high: h, low: l, close: c, volume: v })));
      } catch (e) { err(e); }
    }
  }
  function saveTail(day) {
    if (!dir) return;
    const out = { day, note: 'equity 15:15-15:29 one-minute bars built from 10-s quotes (sampled: an extreme between two quotes can be missed). Dhan intraday does not serve these minutes.', symbols: {} };
    for (const x of st.sym.values()) {
      if (x.kind !== 'equity') continue;
      const rows = x.builder.bars1m().filter((b) => dayOf(b.t) === day && minOf(b.t) >= cfg._derived.equityEndMin && b.src === 'tick')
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
    /* with the WebSocket feed live the legs cost no request, so they are read on every
       poll; without it, every OC.quoteSec as before */
    const legSec = feedLive() ? cfg.live.pollSec : OC.quoteSec;
    if (OC.enabled && st.legs.size && !quotePaused() && (!st.legQuoteAt || t - st.legQuoteAt >= legSec * 1000 - 500)) {
      st.legQuoteAt = t;
      const legs = [...st.legs.values()];
      const bySegL = new Map();
      for (const l of legs) { if (!bySegL.has(l.id.segment)) bySegL.set(l.id.segment, []); bySegL.get(l.id.segment).push(l); }
      for (const [seg, list] of bySegL) {
        try {
          const raw = await Q(seg, list.map((l) => l.securityId));
          for (const l of list) {
            const q = raw && raw[String(l.securityId)];
            if (!q) continue;
            l.builder.onTick({ ts: t, ltp: q.last_price, dayVolume: q.volume });
            l.ltp = isNum(Number(q.last_price)) && Number(q.last_price) > 0 ? Number(q.last_price) : l.ltp;
          }
        } catch (e) { err(e); }
      }
    }
    st.health.lastQuoteAt = new Date(t).toISOString();
  }

  /* ── 3. closed bars → exact re-read → evaluate ── */
  function closedTfs(barEnd) {
    const m = minOf(barEnd) - cfg._derived.openMin;
    return cfg.timeframes.signalMin.filter((tf) => m > 0 && m % tf === 0);
  }
  function nearness(x, tf, t) {
    const bars = x.builder.build(tf, t);
    if (bars.length < 2) return null;
    const ind = I.computeAll(bars, cfg);
    const i = bars.length - 1, s = ind.series;
    if (S.crossAt(s.emaFast, s.emaSlow, i)) return 0;
    if (![s.emaFast[i], s.emaSlow[i], s.atr[i]].every(isNum) || s.atr[i] <= 0) return null;
    const d = Math.abs(s.emaFast[i] - s.emaSlow[i]) / s.atr[i];
    return d <= cfg.live.nearCrossAtr ? d : null;
  }
  async function onBarClose(barEnd, t) {
    const today = dayOf(barEnd);
    const closing = closedTfs(barEnd);
    if (!closing.length) return;
    const cands = [];
    for (const x of st.sym.values()) {
      if (!x.warm) continue;
      /* ~10 ms of indicator work per symbol; yield between symbols so 210 of them do
         not hold the event loop (and every other route of the bot) for seconds. */
      await new Promise((r) => setImmediate(r));
      let best = null;
      for (const tf of closing) { const n = nearness(x, tf, t); if (n !== null && (best === null || n < best)) best = n; }
      if (best !== null) cands.push({ x, best });
    }
    cands.sort((a, b) => a.best - b.best);
    const take = cands.slice(0, cfg.live.exactReadsPerBar);
    st.health.exactSkipped += cands.length - take.length;
    let banned = null;
    try { banned = deps.banList ? await deps.banList() : null; } catch (e) { err(e); }
    const banSet = banned && banned.ok && Array.isArray(banned.symbols) ? new Set(banned.symbols.map((s) => String(s).toUpperCase())) : null;
    for (const { x } of take) {
      try {
        x.builder.upsert1m(await hist.intraday(x.id, { interval: '1', from: today, to: today }));
        st.health.exactReads++; x.lastExactAt = t;
      } catch (e) { err(e); continue; }
      const t15 = x.builder.build(cfg.timeframes.trendMin, t);
      for (const tf of closing) {
        const bars = x.builder.build(tf, t);
        if (!bars.length || C.barEnd(bars[bars.length - 1]) !== barEnd) continue;   // the exact bar must be the one that just closed
        const r = st.engine.onBars({
          symbol: x.symbol, kind: x.kind, tf, bars, ind: I.computeAll(bars, cfg),
          t15: S.trendContext(t15, barEnd, cfg), daily: x.daily, nowMs: t,
          ctx: {
            banned: x.kind === 'index' ? false : (banSet ? banSet.has(x.symbol) : null),
            eventToday: x.kind === 'index' ? false : eventTodayOf(x.symbol, today),
            news: deps.newsFor ? deps.newsFor(x.symbol) : null,
            orb: C.orb(x.builder.bars1m(), today, cfg),
          },
        });
        if (r) await onResult(x, r, t);
      }
    }
  }
  const cardKey = (c) => `${c.symbol}:${c.tf}:${c.barT}`;
  async function onResult(x, r, t) {
    const card = { ...r.card, verdict: { status: r.verdict.status, score: r.verdict.score, abstainReason: r.verdict.abstainReason, reliability: r.verdict.reliability }, source: 'dhan 1-min (exact)' };
    st.cards.push(card);
    if (!scannerOnly) for (const c of book.onCross(card, t)) push('exit', c);
    saveCard(card);
    /* the option leg is shown for WATCH too (owner 2026-09-26: no blank option columns);
       only ELIGIBLE can ever reach the paper book */
    if (card.state === 'ELIGIBLE' || card.state === 'WATCH') {
      const pick = await pickFor(x, card, t);
      st.picks.set(cardKey(card), pick);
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
      r.card.pick = pick; st.picks.set(cardKey(r.card), pick);
      st.health.picksRetried = (st.health.picksRetried || 0) + 1;
      saveCard({ ...r.card, _update: true });
      push('card', r.card);
    }
  }

  /* Today's cards survive a restart: one JSON line per card (the pick, when there is
     one, is a second line for the same key; the later line wins on load). */
  const cardsFile = (d) => (dir ? path.join(dir, `cards-${d}.jsonl`) : null);
  function saveCard(card) {
    const f = cardsFile(card.day);
    if (!f) return;
    try { fs.appendFileSync(f, JSON.stringify(card) + '\n'); } catch (e) { err(e); }
  }
  function loadCards(d) {
    const f = cardsFile(d);
    if (!f || !fs.existsSync(f)) return [];
    const byKey = new Map();
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line) continue;
      try { const c = JSON.parse(line); delete c._update; byKey.set(cardKey(c), c); } catch (_) { /* a torn last line is skipped */ }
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
  function sideOf(x, tf, t) {
    const bars = x.builder.build(tf, t);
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
      for (const id of all) { const c = cachedQuote(id, fresh); const q = c ? O.parseQuote(c) : null; if (q) quotes.set(String(id), q); else ids.push(id); }
      if (!ids.length) continue;
      if (quotePaused()) break;
      try {
        const raw = await Q(seg, ids);
        for (const id of ids) { const q = O.parseQuote(raw && raw[String(id)]); if (q) quotes.set(String(id), q); }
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
        r.option[side] = q ? { ltp: q.ltp, bid: q.bid, ask: q.ask, oneLot: isNum(q.ltp) && r.option.lot ? q.ltp * r.option.lot : null } : null;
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
  function report(day) {
    const b = book.day(day);
    return R.build({ day, cards: st.cards.filter((c) => c.day === day), book: b, health: { ...st.health, warmup: { ...st.warmup } } }, cfg);
  }
  function writeReport(day) {
    const r = report(day);
    if (dir) {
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
      if (st.day !== day) {
        /* the day that just ended becomes the last session, as it was seen live */
        if (st.day && (st.cards.length || st.optCrosses.length)) {
          st.last = { day: st.day, cards: st.cards, optCrosses: st.optCrosses, source: 'live', keys: new Set(st.cards.map(cardKey)) };
        }
        st.day = day; st.optCrosses = []; st.cards = loadCards(day); st.picks.clear(); st.engine = new S.SignalEngine(cfg); st.lastBarEnd = null;
        /* a report already written today is final — a restart after 15:40 must not overwrite it with an empty day */
        if (dir && fs.existsSync(path.join(dir, `report-${day}.json`))) st.reportDone = day;
      }
      if (!cfg.live.enabled) return;
      /* warm-up may run any time (a weekend start is warm by Monday 09:15) */
      if (!st.warmup.running && !(st.warmup.pausedUntil > t) && (symbols().some((s) => needsWarm(entry(s), t)) || [...st.legs.values()].some((l) => needsWarmLeg(l, t)))) warmup().catch(err);
      /* market closed: the board still shows the last session (refreshed rarely — prices do not move) */
      const mk = marketOf(t);
      if (!mk.open && st.warmup.done && !st.warmup.running && (!st.boardAt || t - st.boardAt >= cfg.live.boardSec * 10 * 1000)) { st.boardAt = t; await refreshBoard(t); }
      if (wd === 0 || wd === 6 || isHol_(day)) return;
      if (!quoteBatch) { st.health.lastError = 'no quoteBatch from the host — live scanning is off'; return; }
      if (m >= cfg._derived.openMin && m < cfg._derived.closeMin) {
        await pollQuotes(t);
        try { await retryPicks(t); } catch (e) { err(e); }
        st.health.polls++; st.health.lastPollAt = new Date(t).toISOString();
        const lag = cfg.candles.finalizeLagSec * 1000;
        const open = C.istMs(day, cfg._derived.openMin, cfg);
        const lastEnd = open + Math.floor((t - lag - open) / (smallest * MIN)) * smallest * MIN;
        /* the bar-close work (exact Dhan re-reads) runs BESIDE the 10-s quote poll, never in
           front of it: measured 2026-09-28, polls fell to one a minute while re-reads waited
           in the data lane, and the prices went stale. One bar job at a time; a bar close
           that arrives while the previous job still runs is counted and skipped. */
        if (lastEnd > open && lastEnd !== st.lastBarEnd) {
          st.lastBarEnd = lastEnd;
          if (!st.barJob) {
            st.barJob = (async () => {
              try { await onBarClose(lastEnd, t); await onLegBarClose(lastEnd, t, closedTfs(lastEnd)); measureCards(now()); }
              catch (e) { err(e); }
              finally { st.barJob = null; }
            })();
          } else st.health.barJobsSkipped = (st.health.barJobsSkipped || 0) + 1;
        }
        if (deps.noTimer && st.barJob) await st.barJob;      // tests: deterministic, one tick = one step
        await markBook(t);
        if (!st.boardAt || t - st.boardAt >= cfg.live.boardSec * 1000) { st.boardAt = t; await refreshBoard(t); }
        /* the poll is 2 s now; the page does not need the full status that often */
        if (!st.pushAt || t - st.pushAt >= 5000) { st.pushAt = t; push('status', statusView(t)); }
      } else if (m >= cfg._derived.closeMin && book.wanted(t).length) {
        await markBook(t);                                  // square-off catches anything still open
      }
      if (m >= cfg._derived.reportMin && st.reportDone !== day) {
        measureCards(t); writeReport(day); st.reportDone = day;
        try { saveTail(day); st.tailSaved = day; } catch (e) { err(e); }
      }
    } catch (e) { err(e); }
    finally { busy = false; }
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
    const wd = new Date(t + cfg._derived.tzOffsetMs).getUTCDay(), m = minOf(t);
    const open = wd !== 0 && wd !== 6 && !isHol_(dayOf(t)) && m >= cfg._derived.openMin && m < cfg._derived.closeMin;
    return { open, lastSessionDay: st.last.day, lastSessionSource: st.last.source,
      holiday: MC_ ? MC_.holidayName(dayOf(t)) : null,
      note: open ? null : (MC_ && MC_.holidayName(dayOf(t)) ? `Market closed today (NSE holiday: ${MC_.holidayName(dayOf(t))}) — the last session is shown.` : 'Market closed — the last session is shown (like a broker chart after the close).') };
  }
  const countsOf = (cards) => ({ ELIGIBLE: cards.filter((c) => c.state === 'ELIGIBLE').length, WATCH: cards.filter((c) => c.state === 'WATCH').length, BLOCKED: cards.filter((c) => c.state === 'BLOCKED').length });
  function statusView(t = now()) {
    const syms = [...st.sym.values()];
    const ages = syms.filter((x) => x.warm).map((x) => x.builder.ageSec(t)).filter(isNum);
    return {
      day: st.day, at: new Date(t).toISOString(), market: marketOf(t),
      warmup: { ...st.warmup, warm: syms.filter((x) => x.warm).length, failed: syms.filter((x) => x.warmError).map((x) => ({ symbol: x.symbol, error: x.warmError })).slice(0, 30) },
      optionLegs: { total: st.legs.size, warm: [...st.legs.values()].filter((l) => l.warm).length, crossesToday: st.optCrosses.length },
      health: { ...st.health, quoteSource: quoteBatch ? (feedLive() ? 'dhan WebSocket feed (REST for the rest)' : 'dhan quoteBatch (host)') : null, feed: feedStatus(), quotePausedUntil: quotePaused(t) ? new Date(st.quotePauseUntil).toISOString() : null },
      stale: { maxAgeSec: ages.length ? Math.max(...ages) : null, limitSec: cfg.stale.candleMaxAgeSec, isStale: ages.length ? Math.max(...ages) > cfg.stale.candleMaxAgeSec : null },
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
      res.json({ ok: true, symbol: s, kind: x.kind, warm: x.warm, warmError: x.warmError, ageSec: x.builder.ageSec(t), daily: x.daily, timeframes: per, cards: st.cards.filter((c) => c.symbol === s) });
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

  return { tick, warmup, refreshBoard, report, writeReport, statusView, book, state: st, stop: () => { if (timer) clearInterval(timer); for (const r of clients) { try { r.end(); } catch (_) { /* gone */ } } clients.clear(); } };
};
