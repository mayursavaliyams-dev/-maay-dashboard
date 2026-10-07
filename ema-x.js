'use strict';
/**
 * ema-x — EMA CROSS ALERT SYSTEM (owner's spec, 30-09-2026). ALERT ONLY: no order code.
 *
 *   Default: EMA 9 × EMA 21, 5-minute candles, CONFIRMED mode (a cross is decided only when
 *   the candle has closed). Universe: the stock-option contracts of the owner's watchlist —
 *   first test RELIANCE ATM CE + PE (config/ema-x.json), then 10 → 100 → all 2940.
 *
 * WHERE THE CANDLES COME FROM: ema-cross.js already builds 5-min candles for all 2940
 * contracts from the Dhan and Upstox WebSocket prices (and replaces them with the exchange's
 * own candles after a restart). This module listens to its "bucket closed" event; it opens no
 * broker connection of its own. For EMA 50/80/200 it keeps a longer history per watched
 * contract (config pastSessions, default 10 sessions) read once through dhan-history (Upstox
 * while Dhan refuses) and cached in data/ema-x/past/.
 *
 * ONE CROSS = ONE ALERT: the signal key (symbol | exchange | tf | pair | direction | candle
 * start) is written once in the store; a reconnect, a refresh or a restart cannot alert it again.
 * Crosses found in today's candles when the module starts are recorded as HISTORY, never alerted.
 *
 * Refused, never guessed: a contract with too little history (under 105 candles), a candle
 * whose prices went stale (no price in the last 30 s of the bucket), today's candles with a
 * hole (started late and today not re-read yet) → no signal, and the reason is visible.
 */
const fs = require('fs');
const path = require('path');
const X = require('./ema-x-engine');
const { Store } = require('./ema-x-store');
const { renderSvg, shotName } = require('./ema-x-shot');
const MC_ = (() => { try { return require('./market-calendar'); } catch (_) { return null; } })(); const isHol_ = (day) => !!(MC_ && MC_.isHoliday(day));   /* NSE holidays (config/market-holidays.json), 02-10-2026 */

const IST = 5.5 * 3600e3;
const OPEN_MIN = 9 * 60 + 15, CLOSE_MIN = 15 * 60 + 30;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const atIST = (day, hh, mm) => Date.parse(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
const hmOf = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
const plusDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const weekday = (d) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w !== 0 && w !== 6 && !isHol_(d); };   // NSE holidays are not sessions either
const pastFrom = (day, n) => { let d = day, k = 0; while (k < n) { d = plusDays(d, -1); if (weekday(d)) k++; } return d; };
const prevWeekday = (day) => { let d = plusDays(day, -1); while (!weekday(d)) d = plusDays(d, -1); return d; };

const DEFAULTS = {
  mode: 'CONFIRMED',                       // CONFIRMED | LIVE (LIVE adds an UNCONFIRMED warning while the candle is open)
  tf: 5, pair: '9x21',
  universe: 'custom',                      // custom | all (every option contract of the ema-cross watchlist)
  watch: [{ symbol: 'RELIANCE', strikes: 'ATM', types: ['CE', 'PE'] }],
  pastSessions: 10,
  telegram: false,
  staleSec: 30,
  /* owner, 02-10: alert only when EMA 9 crosses ABOVE EMA 21, and only the RIGHT ones (see rightOf
     in ema-x-engine); the others are kept as WEAK on the page, without sound or message */
  directions: ['BUY'],
  rightOnly: true,
  lastEntry: '14:45',
  minPremium: 2,
  targetPct: 10,                           // an alert is a SUCCESS when the premium rises this much before closing below EMA 21
  holidays: [],                            // NSE trading holidays (config/ema-x.json): no candle decides anything that day
};

/** 1-min rows → tf-min candles with volume (IST session only), oldest first */
function toTf(rows, tf) {
  const TFM = tf * 60e3, by = new Map();
  for (const r of rows) {
    const m = minIST(r.ts); if (m < OPEN_MIN || m >= CLOSE_MIN) continue;
    const day = ymd(r.ts), s = atIST(day, 9, 15) + Math.floor((m - OPEN_MIN) / tf) * TFM;
    const x = by.get(s);
    if (!x) { by.set(s, { t: s, o: r.open, h: r.high, l: r.low, c: r.close, v: isNum(r.volume) ? r.volume : null, last: r.ts, day, exact: true, provider: 'history' }); continue; }
    x.h = Math.max(x.h, r.high); x.l = Math.min(x.l, r.low); if (isNum(r.volume)) x.v = (x.v || 0) + r.volume;
    if (r.ts >= x.last) { x.c = r.close; x.last = r.ts; }
  }
  return [...by.values()].sort((a, b) => a.t - b.t);
}

module.exports = function mountEmaX(app, deps) {
  const EX = deps.EX;
  const dir = deps.dir;
  const isLoopback = deps.isLoopback || (() => false);
  const notify = deps.notify || null;
  const cfgFile = deps.cfgFile || path.join(__dirname, 'config', 'ema-x.json');
  const store = deps.store || new Store(dir, { forceJsonl: !!deps.forceJsonl });
  const pastDir = path.join(dir, 'past'), shotDir = path.join(dir, 'shots');
  const hist = () => (deps.hist ? deps.hist() : EX.hist());

  function cfg() {
    let c = {}; try { c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}
    const o = store.getSetting('cfg', null) || {};
    const m = { ...DEFAULTS, ...c, ...o };
    if (!['CONFIRMED', 'LIVE'].includes(m.mode)) m.mode = 'CONFIRMED';
    try { X.pairOf(m.pair); } catch (_) { m.pair = '9x21'; }
    m.tf = 5;                                    // candles come from ema-cross, which builds 5-min candles
    m.directions = (Array.isArray(m.directions) ? m.directions : ['BUY']).filter((d) => d === 'BUY' || d === 'SELL'); if (!m.directions.length) m.directions = ['BUY'];
    if (!/^\d{2}:\d{2}$/.test(String(m.lastEntry))) m.lastEntry = '14:45';
    if (!isNum(m.minPremium) || m.minPremium < 0) m.minPremium = 2;
    if (!isNum(m.targetPct) || m.targetPct <= 0) m.targetPct = 10;
    m.rightOnly = m.rightOnly !== false;
    m.holidays = Array.isArray(m.holidays) ? m.holidays.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
    return m;
  }

  /* a market day: Monday–Friday and not an NSE holiday. On 02-10 (Gandhi Jayanti) the feed kept
     sending the last prices and three crosses were alerted on candles that never traded. */
  const marketDay = (day) => weekday(day) && !cfg().holidays.includes(day);
  const S = { day: null, watched: new Map(), notes: [], lastError: null, feed: [], lat: [], evals: 0, lastEvalAt: null, lastEvalMs: null, skipped: {} };
  const note = (m) => { S.notes.push(`${hmOf(Date.now())} ${m}`); if (S.notes.length > 40) S.notes.shift(); };
  const skip = (why) => { S.skipped[why] = (S.skipped[why] || 0) + 1; };

  /* ── which contracts ── */
  function atmFor(sym, day, strikes) {
    const k = `atm:${day}:${sym}`, fixed = store.getSetting(k, null);
    if (isNum(fixed) && strikes.includes(fixed)) return fixed;
    const st = EX.S.items.get('S:' + sym), spot = st ? (st.ltp || st.prevClose) : null;
    const pick = isNum(spot) ? strikes.slice().sort((a, b) => Math.abs(a - spot) - Math.abs(b - spot) || a - b)[0] : strikes[Math.floor(strikes.length / 2)];
    if (isNum(spot)) store.setSetting(k, pick);              // fixed for the day once a price is known
    if (isNum(spot) && (spot < strikes[0] || spot > strikes.at(-1))) {
      S.outside = S.outside || {};
      if (!S.outside[sym]) { S.outside[sym] = `${sym}: spot ${spot} is outside the watchlist strikes ${strikes[0]}–${strikes.at(-1)} — ${pick} is the nearest, not at the money (rebuild config/ema-cross-watchlist.json)`; note(S.outside[sym]); }
    }
    return pick;
  }
  function resolveWatch(day) {
    const C = cfg(), custom = new Set();
    const opts = [...EX.S.items.values()].filter((it) => it.kind !== 'STOCK');
    for (const w of C.watch || []) {
      if (typeof w === 'string') { if (EX.S.items.has(w)) custom.add(w); continue; }
      const sym = String(w.symbol || '').toUpperCase(), types = w.types || ['CE', 'PE'];
      const mine = opts.filter((it) => it.sym === sym);
      if (!mine.length) { note(`${sym}: no contracts in the ema-cross watchlist`); continue; }
      const strikes = [...new Set(mine.map((it) => it.strike))].sort((a, b) => a - b);
      const ks = w.strikes === 'ATM' || !w.strikes ? [atmFor(sym, day, strikes)] : [].concat(w.strikes).map(Number);
      for (const it of mine) if (types.includes(it.type) && ks.includes(it.strike)) custom.add(it.key);
    }
    /* universe "all": every contract of the ema-cross watchlist (2940); the custom ones keep the
       longer history (EMA 50/80/200), the broker fill after a restart and an automatic photo */
    const want = C.universe === 'all' ? new Set(opts.map((it) => it.key)) : custom;
    for (const k of [...S.watched.keys()]) if (!want.has(k)) S.watched.delete(k);
    for (const k of want) {
      let w = S.watched.get(k);
      if (!w) {
        const it = EX.S.items.get(k);
        w = { key: k, past: null, loading: false, pastError: null, replayed: false, pending: null, last: null, lastCross: null, why: 'history loading' };
        S.watched.set(k, w);
        store.upsert('instruments', { key: k, symbol: it.sym, underlying: it.sym, expiry: it.expiry || null, strike: it.strike ?? null, type: it.type || null, segment: it.segment, dhan_id: it.securityId, upstox_key: null, lot: it.lot ?? null, updated_at: Date.now() });
      }
      const was = w.custom; w.custom = custom.has(k);
      if (w.custom && !was && w.past && !w.longPast) { w.past = null; w.replayed = false; }   // became custom: read the longer history
    }
  }
  /* the past sessions ema-cross already holds (its disk cache, 3 sessions) — no broker call.
     Used for the 2940 contracts; a longer cached history from an earlier custom watch is preferred. */
  function pastFromHost(w, day) {
    const it = EX.S.items.get(w.key); if (!it) return false;
    try {
      const c = JSON.parse(fs.readFileSync(path.join(pastDir, `${it.securityId}.json`), 'utf8'));
      if (c && c.lastDay >= prevWeekday(day) && Array.isArray(c.rows)) { w.past = toTf(c.rows.map((r) => ({ ts: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] })).filter((r) => ymd(r.ts) < day), cfg().tf); w.longPast = true; w.why = null; return true; }
    } catch (_) {}
    if (!it.past) return false;
    w.past = it.past.filter((b) => b.day < day).map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: Number.isFinite(b.v) ? b.v : null, day: b.day, exact: true, provider: 'history' }));
    w.longPast = false; w.why = null; return true;
  }

  /* ── longer history for EMA 50/80/200 (cached, read once a day) ── */
  async function loadPast(w, day) {
    if (w.loading || w.past) return; w.loading = true;
    const it = EX.S.items.get(w.key); if (!it) { w.loading = false; return; }
    const C = cfg(), f = path.join(pastDir, `${it.securityId}.json`), yday = prevWeekday(day), from0 = pastFrom(day, C.pastSessions);
    try {
      let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}
      let rows = c && Array.isArray(c.rows) ? c.rows.map((r) => ({ ts: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] })) : [];
      if (!(c && c.lastDay >= yday && c.from <= from0)) {
        const from = c && c.from <= from0 && c.lastDay ? plusDays(c.lastDay, 1) : from0;
        const got = await hist().intraday({ securityId: it.securityId, segment: it.segment, instrument: it.instrument }, { interval: '1', from, to: yday });
        rows = rows.concat(got.map((r) => ({ ts: r.ts, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume })));
        const seen = new Set(); rows = rows.filter((r) => ymd(r.ts) >= from0 && ymd(r.ts) < day && !seen.has(r.ts) && seen.add(r.ts)).sort((a, b) => a.ts - b.ts);
        fs.mkdirSync(pastDir, { recursive: true });
        const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ from: from0, lastDay: yday, rows: rows.map((r) => [r.ts, r.open, r.high, r.low, r.close, r.volume]) })); fs.renameSync(tmp, f);
      }
      w.past = toTf(rows.filter((r) => ymd(r.ts) < day), C.tf); w.longPast = true;
      w.pastError = null; w.why = null;
      store.log('info', 'history', { key: w.key, candles: w.past.length });
    } catch (e) { w.pastError = e.message; w.why = `history: ${e.message.slice(0, 80)}`; store.log('warn', 'history failed', { key: w.key, error: e.message }); }
    finally { w.loading = false; }
  }

  /* ── the series the engine sees: long past + today's final candles ── */
  function series(w, day, upto = Infinity) {
    const it = EX.S.items.get(w.key); if (!it || !w.past) return null;
    const merged = new Map(it.cand);
    if (w.fill) for (const [t, b] of w.fill) if (!merged.has(t)) merged.set(t, b);          // buckets the bot missed while it was down
    const today = [...merged.values()].filter((b) => b.t <= upto).sort((a, b) => a.t - b.t)
      .map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: isNum(b.v) ? b.v : null, day, exact: !!b.exact, provider: b.provider || (b.exact ? 'exchange-candle' : null), lastTickAt: b.lastTickAt || null }));
    return w.past.filter((b) => b.day < day).concat(today);
  }
  const hole = (it, day) => it.liveFrom !== null && it.liveFrom >= atIST(day, 9, 15) + EX.TF_MS && !it.todayRead;

  function contractName(it) { return it.type ? `${it.sym} ${it.strike} ${it.type} ${it.expiry}` : it.sym; }

  /* ── one signal: store (once) → photo → alert ── */
  function record(w, it, bars, E, i, r, status, times, photo = true, extra = {}) {
    const C = cfg(), b = bars[i];
    const key = X.signalKey({ symbol: it.key, exchange: it.segment, tf: C.tf, pair: r.pair, dir: r.cross, t: b.t });
    if (store.hasSignal(key)) return null;
    const name = shotName({ symbol: it.sym, strike: it.strike, type: it.type, tf: C.tf, t: b.t, dir: r.cross });
    const provider = b.provider || (b.exact ? 'exchange-candle' : 'feed');
    const rec = {
      signal_key: key, day: ymd(b.t), symbol: contractName(it), instrument_key: `${it.segment}:${it.securityId}`, exchange: it.segment, provider, tf: C.tf, pair: r.pair,
      direction: r.cross, status, candle_start: b.t, candle_end: b.t + C.tf * 60e3, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v,
      ema9: r.ema[9], ema21: r.ema[21], ema50: r.ema[50], ema80: null, ema100: r.ema[100], ema200: r.ema[200],
      prev_fast: r.prev.fast, prev_slow: r.prev.slow, cur_fast: r.cur.fast, cur_slow: r.cur.slow, trend: r.trend, quality: r.quality,
      last_tick_at: times.lastTickAt || null, finalized_at: times.finalizedAt || null, ema_at: times.emaAt || null, detected_at: times.detectedAt || null, alerted_at: null,
      screenshot: null, meta: { key: it.key, sym: it.sym, type: it.type || null, strike: it.strike ?? null, expiry: it.expiry || null, securityId: it.securityId, bars: i + 1, file: name, ...extra },
      outcome: status === 'HISTORY' ? null : { result: 'RUNNING', dir: r.cross, entry: b.c, targetPct: C.targetPct, maxPct: 0, lastPct: 0, candles: 0 },
    };
    if (!store.addSignal(rec)) return null;              // written once — never again
    if (photo) writeShot(rec, it, bars, E, i, r, status, provider, name);
    return rec;
  }
  function writeShot(rec, it, bars, E, i, r, status, provider, name) {
    const C = cfg(), key = rec.signal_key;
    try {
      const Es = Object.fromEntries(X.PERIODS.map((p) => [p, E[p].map((_, k) => X.shown(E, p, k))]));   // only EMAs old enough to be shown
      const svg = renderSvg(bars, Es, i, { title: `${contractName(it)}`, dir: r.cross, status, tf: C.tf, provider, prev: r.prev, cur: r.cur, pair: r.pair });
      const d = path.join(shotDir, rec.day); fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, name + '.svg'), svg);
      rec.screenshot = `shots/${rec.day}/${name}.svg`; store.updateSignal(key, { screenshot: rec.screenshot });
    } catch (e) { store.log('warn', 'screenshot failed', { key, error: e.message }); }
    return rec.screenshot;
  }
  function alertOut(rec) {
    const t = Date.now();
    const a = { ...scored({ ...rec, meta: rec.meta }), alertedAt: t };
    S.feed.push(a); if (S.feed.length > 300) S.feed.shift();
    store.addAlert({ signal_key: rec.signal_key, channel: 'dashboard', sent_at: t, ok: true });
    if (cfg().telegram && notify) {
      const txt = [`EMA CROSS ALERT`, `${rec.symbol}`, `${rec.direction === 'BUY' ? 'BUY CROSS — EMA9 crossed ABOVE EMA21' : 'SELL CROSS — EMA9 crossed BELOW EMA21'}`,
        `${rec.tf} MIN · ${hmOf(rec.candle_end)}`, `Close ₹${rec.c} · EMA9 ${rec.ema9} · EMA21 ${rec.ema21}`, `Trend: ${rec.trend} · ${rec.status} · ${rec.provider}`].join('\n');
      Promise.resolve().then(() => notify(txt)).then(() => store.addAlert({ signal_key: rec.signal_key, channel: 'telegram', sent_at: Date.now(), ok: true }))
        .catch((e) => store.addAlert({ signal_key: rec.signal_key, channel: 'telegram', sent_at: Date.now(), ok: false, error: e.message }));
    }
    store.updateSignal(rec.signal_key, { alerted_at: t });
    rec.alerted_at = t;
    const close = rec.candle_end;
    S.lat.push({ key: rec.signal_key, tick: rec.last_tick_at ? rec.last_tick_at - close : null, finalized: rec.finalized_at - close, ema: rec.ema_at - close, detected: rec.detected_at - close, alerted: t - close });
    if (S.lat.length > 50) S.lat.shift();
  }

  /* ── alert outcome: SUCCESS / FAILED / OPEN, updated on every closed candle after the alert ── */
  function openOutcomes(day) {
    const m = new Map();
    for (const s of store.query({ day, limit: 5000 })) {
      if (!s.outcome || s.outcome.result !== 'RUNNING' || !s.meta) continue;
      if (!m.has(s.meta.key)) m.set(s.meta.key, []);
      m.get(s.meta.key).push(s);
    }
    return m;
  }
  function trackOutcome(s, bar, ema21, b, day) {
    if (!bar || bar.t !== b || b <= s.candle_start) return;
    let o = X.outcomeStep({ ...s.outcome, dir: s.direction }, bar, ema21, s.outcome.targetPct || cfg().targetPct);
    if (o.result === 'RUNNING' && b + EX.TF_MS >= atIST(day, 15, 30)) o = { ...o, result: 'OPEN', doneAt: b, exitPct: o.lastPct };   // session over
    store.updateSignal(s.signal_key, { outcome: o });
    s.outcome = o;
  }

  /* ── on every closed bucket (from ema-cross) ── */
  function onClose(b, day) {
    const finalizedAt = Date.now();
    if (S.day !== day) resetDay(day);
    const C = cfg(), T = Date.now();
    if (!marketDay(day)) { skip('market closed'); return; }
    const open = openOutcomes(day);
    store.tx(() => { for (const w of S.watched.values()) {
      const it = EX.S.items.get(w.key); if (!it) continue;
      if (!w.past) { skip('history not loaded'); continue; }
      if (hole(it, day)) { w.why = 'today has a hole (started late) — waiting for the broker candles'; skip('hole'); continue; }
      const bars = series(w, day); const i = bars.length - 1;
      if (i < 1 || bars[i].t !== b) { continue; }                          // no trade in this bucket → no candle, no decision
      /* a candle built from feed prices whose last price came more than staleSec before the candle
         closed: the feed stopped inside the candle — its close is not trustworthy */
      const lastTick = bars[i].lastTickAt;
      if (!bars[i].exact && isNum(lastTick) && lastTick < b + EX.TF_MS - C.staleSec * 1000) {
        w.why = `stale prices in ${hmOf(b)} candle — no decision`; skip('stale'); store.log('warn', 'stale candle', { key: w.key, candle: hmOf(b) }); continue;
      }
      const E = X.emasOf(bars); const emaAt = Date.now();
      const r = X.evaluateAt(bars, i, C.pair, E);
      w.last = { t: b, r, bars: bars.length }; w.pending = null;
      for (const o of open.get(w.key) || []) trackOutcome(o, bars[i], E[21] ? E[21][i] : null, b, day);   // earlier alerts of this contract: success or not
      if (!r.warm) { w.why = `history ${bars.length} of ${r.minBars} candles — no signal yet`; continue; }
      w.why = null;
      if (!r.cross) continue;
      if (!C.directions.includes(r.cross)) { skip(`${r.cross} not wanted`); continue; }
      const rt = X.rightOf({ dir: r.cross, trend: r.trend, o: bars[i].o, h: bars[i].h, l: bars[i].l, c: bars[i].c, v: bars[i].v, candleEnd: b + C.tf * 60e3 }, C);
      const status = rt.right || !C.rightOnly ? 'CONFIRMED' : 'WEAK';
      const rec = record(w, it, bars, E, i, r, status, { lastTickAt: lastTick, finalizedAt, emaAt, detectedAt: Date.now() }, !!w.custom && status === 'CONFIRMED', { right: rt.right, failed: rt.failed });
      if (rec) { w.lastCross = { dir: rec.direction, t: rec.candle_start, status }; if (status === 'CONFIRMED') alertOut(rec); else skip('weak cross (not alerted)'); }
    }
      /* the last candle of the session: every alert still running ends as OPEN at its last close */
      if (b + EX.TF_MS >= atIST(day, 15, 30)) for (const list of open.values()) for (const x of list) if (x.outcome.result === 'RUNNING') {
        const o = { ...x.outcome, result: 'OPEN', doneAt: b, exitPct: x.outcome.lastPct }; store.updateSignal(x.signal_key, { outcome: o }); x.outcome = o;
      }
    });
    S.evals++; S.lastEvalAt = new Date(T).toISOString(); S.lastEvalMs = Date.now() - T;
  }

  /* today's crosses before the module was watching: HISTORY (recorded, not alerted) */
  function replay(w, day) {
    const it = EX.S.items.get(w.key); if (!it || !w.past || hole(it, day)) return;
    const bars = series(w, day); if (!bars || bars.length < 2) return;
    const C = cfg(), { crosses, E } = X.findCrosses(bars, C.pair);
    for (const c of crosses) {
      if (bars[c.i].day !== day || !C.directions.includes(c.dir)) continue;
      const r = X.evaluateAt(bars, c.i, C.pair, E), x = bars[c.i];
      const rt = X.rightOf({ dir: r.cross, trend: r.trend, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v, candleEnd: x.t + C.tf * 60e3 }, C);
      const rec = record(w, it, bars.slice(0, c.i + 1), E, c.i, r, 'HISTORY', {}, !!w.custom && rt.right, { right: rt.right, failed: rt.failed });
      if (rec) w.lastCross = { dir: rec.direction, t: rec.candle_start, status: 'HISTORY' };
    }
    const i = bars.length - 1; w.last = { t: bars[i].t, r: X.evaluateAt(bars, i, C.pair, E), bars: bars.length };
    w.replayed = true;
  }

  /* after a restart during the session, the buckets closed while the bot was down are missing
     from the live candles: read today's exchange candles once for the watched contracts (only
     when there are few — for the whole universe ema-cross's own refill applies) */
  async function fillToday(w, day) {
    if (w.fillTried) return; w.fillTried = true;
    const it = EX.S.items.get(w.key); if (!it) return;
    const t = Date.now(), m = minIST(t); if (m < OPEN_MIN + 5 || S.watched.size > 50) return;
    try {
      const rows = await hist().intraday({ securityId: it.securityId, segment: it.segment, instrument: it.instrument }, { interval: '1', from: day, to: day });
      const tf = cfg().tf, closedBy = Date.now();
      w.fill = new Map(toTf(rows.filter((r) => ymd(r.ts) === day), tf).filter((b) => b.t + tf * 60e3 <= closedBy).map((b) => [b.t, { ...b, provider: 'exchange-candle' }]));
      const missing = [...w.fill.keys()].filter((k) => !it.cand.has(k)).length;
      if (missing) { note(`${contractName(it)}: ${missing} candle(s) missing in the live candles — filled from the exchange's own candles`); w.replayed = false; }
      store.log('info', 'today filled', { key: w.key, broker: w.fill.size, missing });
    } catch (e) { store.log('warn', 'today fill failed', { key: w.key, error: e.message }); }
  }

  /* a photo written before 30-09 13:10 had a raw "<" in SELL labels (not valid SVG): draw it again from the same candles */
  function fixShots(w, day) {
    if (w.shotsFixed) return; w.shotsFixed = true;
    const it = EX.S.items.get(w.key); const bars = series(w, day); if (!it || !bars) return;
    const C = cfg();
    for (const s of store.signals({ day, limit: 1000 })) {
      if (!s.meta || s.meta.key !== w.key || !s.screenshot) continue;
      const f = path.join(dir, s.screenshot); let txt = ''; try { txt = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
      if (!/EMA \d+ < EMA|> \d|< \d/.test(txt.replace(/<[a-zA-Z\/][^>]*>/g, ''))) continue;
      const i = bars.findIndex((b) => b.t === s.candle_start); if (i < 1) continue;
      const E = X.emasOf(bars.slice(0, i + 1)), Es = Object.fromEntries(X.PERIODS.map((p) => [p, E[p].map((_, k) => X.shown(E, p, k))]));
      try { fs.writeFileSync(f, renderSvg(bars.slice(0, i + 1), Es, i, { title: contractName(it), dir: s.direction, status: s.status, tf: C.tf, provider: s.provider, prev: { fast: s.prev_fast, slow: s.prev_slow }, cur: { fast: s.cur_fast, slow: s.cur_slow }, pair: s.pair })); store.log('info', 'photo redrawn', s.screenshot); } catch (_) {}
    }
  }

  /* LIVE mode: the candle still open — a warning only, never stored */
  function liveWarn(w, day) {
    const it = EX.S.items.get(w.key); if (!it || !w.past || !it.snap) { w.pending = null; return; }
    const bars = series(w, day); if (!bars) return;
    const sn = it.snap; bars.push({ t: sn.start, o: sn.o, h: sn.h, l: sn.l, c: sn.c, v: null, day });
    const r = X.evaluateAt(bars, bars.length - 1, cfg().pair);
    w.pending = r.warm && r.cross ? { dir: r.cross, t: sn.start, status: 'UNCONFIRMED CROSS', fast: r.cur.fast, slow: r.cur.slow, since: (w.pending && w.pending.t === sn.start && w.pending.dir === r.cross) ? w.pending.since : Date.now() } : null;
  }

  function resetDay(day) { S.day = day; S.watched = new Map(); S.feed = []; S.lat = []; S.skipped = {}; note(`day ${day}`); }

  let busy = false;
  async function tick() {
    if (busy) return; busy = true;
    try {
      const t = Date.now(), day = ymd(t);
      if (!marketDay(day)) { if (!S.closedNoted || S.closedNoted !== day) { S.closedNoted = day; note(`${day}: market closed (weekend / NSE holiday) — no signals`); } return; }
      if (!EX.S.day || EX.S.day !== day || !EX.S.items.size) return;
      if (S.day !== day) resetDay(day);
      resolveWatch(day);
      const live = cfg().mode === 'LIVE'; let replays = 0;
      store.tx(() => { for (const w of S.watched.values()) {
        if (w.custom) {
          if (!w.past && !w.loading && !(w.nextTry > t)) { w.nextTry = t + 60e3; loadPast(w, day).then(() => { if (w.past) store.tx(() => replay(w, day)); }).catch(() => {}); }
          else if (w.past && !w.replayed) replay(w, day);
          if (w.past && w.replayed) fixShots(w, day);
          if (w.past && !w.fillTried && EX.S.polls > 0) fillToday(w, day).catch(() => {});
        } else {
          if (!w.past) pastFromHost(w, day);
          if (w.past && !w.replayed && replays < 150) { replay(w, day); replays++; }     // 2940 contracts: spread over a few ticks
        }
        if (live) liveWarn(w, day); else w.pending = null;
      } });
      S.lastError = null;
    } catch (e) { S.lastError = e.message; }
    finally { busy = false; }
  }
  EX.onClose((b, day) => { try { onClose(b, day); } catch (e) { S.lastError = `onClose: ${e.message}`; store.log('error', 'onClose', e.message); } });
  if (!deps.noTimer) setInterval(() => { tick(); }, 3000);

  /* ── views ── */
  function feedStatus() {
    const pick = (m) => { try { const f = require(m).peek(); return f ? f.status() : null; } catch (_) { return null; } };
    const D = pick('./dhan-tick-feed'), U = pick('./upstox-tick-feed');
    let lanes = null; try { lanes = require('./dhan-rate').stats(); } catch (_) {}
    return {
      dhan: D ? { live: !!D.live, subscribed: D.subscribed ?? null, wanted: D.wanted ?? null, withData: D.withData ?? null, reconnects: D.stats ? D.stats.reconnects ?? D.stats.connects ?? null : null } : null,
      upstox: U ? { live: !!U.live, subscribed: U.mapped ?? null, withData: U.withData ?? null, reconnects: U.connects ?? null, lastError: U.lastError || null } : null,
      fivepaisa: (() => { try { const f = require('./fivepaisa').peek(); return f ? (({ enabled, loggedIn, live, wanted, withData, lastError }) => ({ enabled, loggedIn, live, wanted, withData, lastError }))(f.status()) : { enabled: require('./fivepaisa').configured().ok }; } catch (_) { return null; } })(),
      dhanCandleLane: lanes && lanes.data ? { refusedInARow: lanes.data.refusedInARow, restingForSec: lanes.data.restingForSec } : null,
    };
  }
  function wView(w) {
    const it = EX.S.items.get(w.key) || {}; const r = w.last && w.last.r;
    return { key: w.key, contract: contractName(it), symbol: it.sym, type: it.type, strike: it.strike, expiry: it.expiry, ltp: it.ltp ?? null, lastTickAt: it.at ?? null,
      bars: w.last ? w.last.bars : (w.past ? w.past.length : 0), historyCandles: w.past ? w.past.length : null, warm: r ? r.warm : false, why: w.why || w.pastError || null,
      ema: r ? r.ema : null, fast: r ? r.cur.fast : null, slow: r ? r.cur.slow : null, state: r && isNum(r.cur.fast) && isNum(r.cur.slow) ? (r.cur.fast > r.cur.slow ? 'EMA9 ABOVE EMA21' : r.cur.fast < r.cur.slow ? 'EMA9 BELOW EMA21' : 'EQUAL') : null,
      atmNote: S.outside && S.outside[it.sym] ? S.outside[it.sym] : null, trend: r ? r.trend : null, lastCandle: w.last ? hmOf(w.last.t) : null, lastCross: w.lastCross, pending: w.pending };
  }
  /* score 1–10, +/− and CALL/PUT/WAIT on every row that leaves the module (owner's rule for option lists) */
  function scored(s) {
    const m = X.moveScore({ dir: s.direction, type: s.meta && s.meta.type, trend: s.trend, quality: s.quality, o: s.o, c: s.c });
    return { ...s, score: m.score, sign: m.sign, side: m.side, scoreWhy: m.why };
  }
  function outcomeCounts(day) {
    const o = { RUNNING: 0, SUCCESS: 0, FAILED: 0, OPEN: 0 };
    for (const s of store.query({ day, status: 'CONFIRMED', limit: 5000 })) if (s.outcome && o[s.outcome.result] !== undefined) o[s.outcome.result]++;
    const done = o.SUCCESS + o.FAILED + o.OPEN; o.successPct = done ? Math.round((o.SUCCESS / done) * 100) : null;
    return o;
  }
  function state() {
    const day = S.day || ymd(Date.now()), cn = store.counts(day);
    const sig = store.query({ day, limit: 300 }).map(scored);
    const lat = S.lat.length ? S.lat.at(-1) : null, all = [...S.watched.values()];
    return { ok: true, day, at: new Date().toISOString(), cfg: cfg(), store: store.kind,
      counters: { monitored: S.watched.size, custom: all.filter((w) => w.custom).length, warm: all.filter((w) => w.last && w.last.r && w.last.r.warm).length,
                  withHistory: all.filter((w) => w.past).length, contractsWithPrices: [...EX.S.items.values()].filter((x) => x.ltp !== null).length,
                  bullToday: cn.BUY || 0, bearToday: cn.SELL || 0, historyToday: cn.HISTORY || 0, weakToday: cn.WEAK || 0, marketOpenDay: marketDay(day),
                  outcome: outcomeCounts(day),
                  lastTickAt: Math.max(0, ...all.map((w) => (EX.S.items.get(w.key) || {}).at || 0)) || null },
      feeds: feedStatus(), watched: all.filter((w) => w.custom).map(wView), signals: sig, recentAlerts: S.feed.slice(-20),
      latency: { last: lat, n: S.lat.length }, eval: { n: S.evals, lastAt: S.lastEvalAt, ms: S.lastEvalMs, skipped: S.skipped }, notes: S.notes.slice(-10), lastError: S.lastError };
  }
  /* photo on demand (the 2940-contract universe does not draw one per signal automatically) */
  function makeShot(key) {
    const s = store.getSignal(key); if (!s) return { ok: false, error: 'unknown signal' };
    if (s.screenshot && fs.existsSync(path.join(dir, s.screenshot))) return { ok: true, screenshot: s.screenshot };
    if (s.day !== (S.day || ymd(Date.now()))) return { ok: false, error: 'a photo can be drawn only on the signal\'s own day (the live candles of an old day are not in memory)' };
    const k = s.meta && s.meta.key, w = S.watched.get(k), it = EX.S.items.get(k); if (!w || !it || !w.past) return { ok: false, error: 'contract not loaded' };
    const bars = series(w, s.day), i = bars.findIndex((b) => b.t === s.candle_start); if (i < 1) return { ok: false, error: 'candle not found' };
    const E = X.emasOf(bars.slice(0, i + 1)), r = X.evaluateAt(bars, i, s.pair, E);
    const name = shotName({ symbol: it.sym, strike: it.strike, type: it.type, tf: s.tf, t: s.candle_start, dir: s.direction });
    const shot = writeShot(s, it, bars.slice(0, i + 1), E, i, { ...r, cross: s.direction, prev: { fast: s.prev_fast, slow: s.prev_slow }, cur: { fast: s.cur_fast, slow: s.cur_slow } }, s.status, s.provider, name);
    return shot ? { ok: true, screenshot: shot } : { ok: false, error: 'photo failed' };
  }
  function chartOf(key, nBars = 150) {
    const it = EX.S.items.get(key); if (!it) return { ok: false, error: 'unknown instrument' };
    const day = S.day || ymd(Date.now()), w = S.watched.get(key);
    const bars = w && w.past ? series(w, day) : (EX.seriesOf(it, day) || []).map((b) => ({ ...b, v: null }));
    if (!bars.length) return { ok: false, error: 'no candles yet' };
    const C = cfg(), { crosses, E } = X.findCrosses(bars, C.pair);
    const from = Math.max(0, bars.length - nBars), known = new Map(store.signals({ limit: 5000 }).filter((s) => s.meta && s.meta.key === key).map((s) => [s.candle_start, s]));
    const r = bars.length > 1 ? X.evaluateAt(bars, bars.length - 1, C.pair, E) : null;
    return { ok: true, key, contract: contractName(it), tf: C.tf, pair: C.pair, from, total: bars.length,
      bars: bars.slice(from).map((b) => [b.t, b.o, b.h, b.l, b.c]),
      ema: Object.fromEntries(X.PERIODS.map((p) => [p, bars.slice(from).map((_, k) => X.shown(E, p, from + k))])),
      crosses: crosses.filter((c) => c.i >= from).map((c) => ({ ...c, status: known.has(c.t) ? known.get(c.t).status : 'NOT ALERTED (before watch)', screenshot: known.has(c.t) ? known.get(c.t).screenshot : null })),
      now: r, lastCross: crosses.at(-1) || null, prevCross: crosses.at(-2) || null };
  }
  function search(q) {
    const s = String(q || '').trim().toUpperCase(); if (!s) return [];
    const day = S.day || ymd(Date.now()), C = cfg(), out = [];
    for (const it of EX.S.items.values()) {
      if (!(it.sym === s || it.sym.startsWith(s))) continue;
      const bars = (EX.seriesOf(it, day) || []);
      const fc = bars.length > 1 ? X.findCrosses(bars, C.pair) : { crosses: [], E: null };
      const r = bars.length > 1 ? X.evaluateAt(bars, bars.length - 1, C.pair, fc.E) : null;
      out.push({ key: it.key, contract: contractName(it), kind: it.kind, ltp: it.ltp ?? null, bars: bars.length, ema: r ? r.ema : null,
        state: r && isNum(r.cur.fast) && isNum(r.cur.slow) ? (r.cur.fast > r.cur.slow ? 'EMA9 ABOVE EMA21' : 'EMA9 BELOW EMA21') : null,
        lastCross: fc.crosses.at(-1) || null, prevCross: fc.crosses.at(-2) || null, watched: S.watched.has(it.key) });
      if (out.length >= 40) break;
    }
    return out;
  }
  const H = new Map();                         // history test cache: key|days → { at, result }
  async function historyTest(key, days) {
    const it = EX.S.items.get(key); if (!it) return { ok: false, error: 'unknown instrument' };
    const d = [30, 90, 365].includes(days) ? days : 30, ck = `${key}|${d}`, hit = H.get(ck);
    if (hit && Date.now() - hit.at < 10 * 60e3) return hit.result;
    const day = ymd(Date.now()), from = plusDays(day, -d), C = cfg();
    const rows = await hist().intraday({ securityId: it.securityId, segment: it.segment, instrument: it.instrument }, { interval: '1', from, to: day });
    const bars = toTf(rows, C.tf), { crosses } = X.findCrosses(bars, C.pair);
    const result = { ok: true, key, contract: contractName(it), days: d, from, to: day, candles: bars.length, pair: C.pair, tf: C.tf,
      note: 'Historical signal verification only — not a claim about future performance.',
      crosses: crosses.map((c) => ({ date: ymd(c.t), time: hmOf(c.t + C.tf * 60e3), candle: `${hmOf(c.t)}-${hmOf(c.t + C.tf * 60e3)}`, dir: c.dir, price: c.close, prev: c.prev, cur: c.cur, ema: c.ema, trend: c.trend })).reverse() };
    H.set(ck, { at: Date.now(), result }); if (H.size > 50) H.delete(H.keys().next().value);
    return result;
  }
  function shotPath(name) {
    const n = String(name || ''); if (!/^[A-Z0-9-]+\.(svg|png)$/.test(n)) return null;
    const dayM = n.match(/-(\d{4}-\d{2}-\d{2})-\d{4}-(BUY|SELL)-CROSS\./); if (!dayM) return null;
    return path.join(shotDir, dayM[1], n);
  }

  if (app && typeof app.get === 'function') {
    app.get('/api/ema-x/state', (_req, res) => res.json(state()));
    app.get('/api/ema-x/chart', (req, res) => res.json(chartOf(String(req.query.key || ''), Math.min(600, Number(req.query.n) || 150))));
    app.get('/api/ema-x/search', (req, res) => res.json({ ok: true, results: search(req.query.q) }));
    app.get('/api/ema-x/history', async (req, res) => { try { res.json(await historyTest(String(req.query.key || ''), Number(req.query.days) || 30)); } catch (e) { res.json({ ok: false, error: e.message }); } });
    /* the saved days: every past day's signals stay in the store and can be opened again */
    app.get('/api/ema-x/days', (_req, res) => res.json({ ok: true, today: S.day || ymd(Date.now()), days: store.days().map((d) => ({ ...d, outcome: outcomeCounts(d.day) })) }));
    app.get('/api/ema-x/logs', (_req, res) => res.json({ ok: true, logs: store.logs(100) }));
    app.get('/api/ema-x/signals', (req, res) => {
      const q = req.query || {}, day = /^\d{4}-\d{2}-\d{2}$/.test(String(q.day || '')) ? q.day : (S.day || ymd(Date.now()));
      const dir = ['BUY', 'SELL'].includes(q.dir) ? q.dir : null, status = ['CONFIRMED', 'HISTORY', 'WEAK'].includes(q.status) ? q.status : null;
      const result = ['RUNNING', 'SUCCESS', 'FAILED', 'OPEN'].includes(q.result) ? q.result : null;
      const min = Math.max(1, Math.min(10, Number(q.minScore) || 1));
      let rows = store.query({ day, dir, status, q: q.q ? String(q.q).slice(0, 20) : null, limit: min > 1 ? 5000 : Math.min(2000, Number(q.limit) || 500) }).map(scored).filter((x) => x.score >= min && (!result || (x.outcome && x.outcome.result === result)));
      if (q.sort === 'score') rows = rows.sort((a, b) => b.score - a.score || b.candle_start - a.candle_start);
      res.json({ ok: true, day, counts: store.counts(day), outcome: outcomeCounts(day), signals: rows.slice(0, Math.min(2000, Number(q.limit) || 500)) });
    });
    app.post('/api/ema-x/shot-make', (req, res) => {
      if (!isLoopback(req)) return res.status(403).json({ ok: false, error: 'only from this PC' });
      try { res.json(makeShot(String((req.body && req.body.key) || (req.query && req.query.key) || ''))); } catch (e) { res.json({ ok: false, error: e.message }); }
    });
    app.get('/api/ema-x/shot', (req, res) => {
      const p = shotPath(req.query.name); if (!p || !fs.existsSync(p)) return res.status(404).json({ ok: false, error: 'no such photo' });
      res.setHeader('Content-Type', p.endsWith('.svg') ? 'image/svg+xml' : 'image/png');
      const rs = fs.createReadStream(p); rs.on('error', () => { try { res.status(404).end(); } catch (_) {} }); rs.pipe(res);
    });
    /* PNG made in the dashboard from the SVG — sent as raw bytes (the JSON parser would refuse a big body) */
    app.post('/api/ema-x/shot-png', (req, res) => {
      if (!isLoopback(req)) return res.status(403).json({ ok: false, error: 'only from this PC' });
      const name = String(req.query.name || ''), p = shotPath(name);
      if (!p || !name.endsWith('.png') || !fs.existsSync(p.replace(/\.png$/, '.svg'))) return res.status(400).json({ ok: false, error: 'bad name' });
      if (fs.existsSync(p)) return res.json({ ok: true, exists: true });
      const chunks = []; let size = 0;
      req.on('data', (c) => { size += c.length; if (size > 8e6) { req.destroy(); return; } chunks.push(c); });
      req.on('error', () => {});
      req.on('end', () => {
        try {
          const buf = Buffer.concat(chunks);
          if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) return res.status(400).json({ ok: false, error: 'not a PNG' });
          fs.writeFileSync(p, buf); store.log('info', 'png saved', name); res.json({ ok: true, bytes: buf.length });
        } catch (e) { try { res.status(500).json({ ok: false, error: e.message }); } catch (_) {} }
      });
    });
    app.post('/api/ema-x/settings', (req, res) => {
      if (!isLoopback(req)) return res.status(403).json({ ok: false, error: 'only from this PC' });
      const b = req.body || {}, cur = store.getSetting('cfg', null) || {}, n = { ...cur }, bad = [];
      if (b.mode !== undefined) { if (['CONFIRMED', 'LIVE'].includes(b.mode)) n.mode = b.mode; else bad.push('mode'); }
      if (b.pair !== undefined) { if (X.PAIRS[b.pair]) n.pair = b.pair; else bad.push('pair'); }
      if (b.universe !== undefined) { if (['custom', 'all'].includes(b.universe)) n.universe = b.universe; else bad.push('universe'); }
      if (b.watch !== undefined) { if (Array.isArray(b.watch) && b.watch.length <= 3000) n.watch = b.watch; else bad.push('watch'); }
      if (b.telegram !== undefined) n.telegram = !!b.telegram;
      if (b.directions !== undefined) { if (Array.isArray(b.directions) && b.directions.length && b.directions.every((d) => d === 'BUY' || d === 'SELL')) n.directions = [...new Set(b.directions)]; else bad.push('directions'); }
      if (b.rightOnly !== undefined) n.rightOnly = !!b.rightOnly;
      if (b.lastEntry !== undefined) { if (/^(09|1[0-5]):[0-5]\d$/.test(String(b.lastEntry))) n.lastEntry = String(b.lastEntry); else bad.push('lastEntry'); }
      if (b.minPremium !== undefined) { const v = Number(b.minPremium); if (Number.isFinite(v) && v >= 0 && v <= 1000) n.minPremium = v; else bad.push('minPremium'); }
      if (b.targetPct !== undefined) { const v = Number(b.targetPct); if (Number.isFinite(v) && v > 0 && v <= 500) n.targetPct = v; else bad.push('targetPct'); }
      if (bad.length) return res.status(400).json({ ok: false, bad });
      store.setSetting('cfg', n); store.log('info', 'settings', n); res.json({ ok: true, cfg: cfg() });
    });
  }
  return { S, store, tick, onClose, resolveWatch, loadPast, replay, state, chartOf, search, historyTest, makeShot, cfg, _internals: { toTf, series } };
};
module.exports.toTf = toTf;
