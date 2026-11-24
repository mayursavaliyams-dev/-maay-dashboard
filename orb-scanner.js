/**
 * orb-scanner.js — live 3-minute ORB BUY scanner for every NSE F&O stock, with a
 * volume-spike trigger and a news check for every spiking stock.
 *
 * RULES (owner's spec, 22-09-2026)
 *   ORB       high / low of the 09:15-09:18 candle, reset daily
 *   SPIKE     closed candle volume > 1.5 x average of the previous 20 closed
 *             candles (yesterday's candles fill the average early in the day)
 *   ORB BUY   on a CLOSED candle: close > ORB high, spike on the same candle,
 *             close > EMA20 and EMA9 > EMA20, candle closes 09:18-14:30,
 *             first valid signal of the day only; never repainted
 *   LEVELS    entry = signal close, SL = ORB low,
 *             target = entry + 2 x (entry - ORB low), square-off 15:15
 *   NEWS      every spiking stock, at most once per 30 minutes, last 24 hours
 *   STRENGTH  ORB BUY + news >= 6 "+" = મજબૂત; ORB BUY + no/weak news = સામાન્ય;
 *             ORB BUY + news "−" = સાવધાન; spike without ORB BUY = નજરમાં રાખો
 *
 * DATA
 *   universe  NSE's own F&O list (fo_mktlots via nse-sources), instrument keys
 *             from data/stock-universe.json
 *   candles   Upstox 1-minute candles grouped into 3-minute ones. Live, one quote
 *             call for all stocks every 10 s builds the running candle (high/low
 *             from the day high/low moving, volume from the day volume moving);
 *             every stock that looks like a spike is then re-read from Upstox's
 *             own 1-minute candles and decided on THOSE, so a signal never rests
 *             on the sampled candle. The ORB candle is read exactly for all.
 *   news      the bot's own sources only: NSE filings RSS + NSE announcements
 *             log, media feeds already collected by the news engine, NSE
 *             bulk/block deals, F&O ban list, Business Standard broker reports,
 *             sector peers spiking together. No web search from inside the bot;
 *             that gap is stated on every news answer.
 *
 * Nothing here places an order. The news score is an estimate, not a forecast.
 */
'use strict';

const fs = require('fs');
const path = require('path');
let lastIoError = null; // last swallowed cache/settings I/O error (kept for diagnosis, never thrown)
const MC_ = (() => { try { return require('./market-calendar'); } catch (_) { return null; } })(); const isHol_ = (day) => !!(MC_ && MC_.isHoliday(day));   /* NSE holidays (config/market-holidays.json), 02-10-2026 */

const IST = 5.5 * 3600e3;
const BASE = 'https://api.upstox.com/v2';
const istNow = () => new Date(Date.now() + IST);
const ymd = (d) => d.toISOString().slice(0, 10);
const hmOf = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const r2 = (v) => (v === null || v === undefined ? null : Math.round(v * 100) / 100);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* minutes after midnight IST for an epoch ms */
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
/* epoch ms of HH:MM IST on a given IST day string */
const atIST = (day, hh, mm) => Date.parse(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);

const OPEN_MIN = 9 * 60 + 15, ORB_END_MIN = 9 * 60 + 18, SIGNAL_LAST_MIN = 14 * 60 + 30, SQUARE_MIN = 15 * 60 + 15, CLOSE_MIN = 15 * 60 + 30;
const SPIKE_X = 1.5, AVG_N = 20, NEWS_GAP_MS = 30 * 60e3;
/* 05-10-2026 (owner: "ORB ne EMA na alert ma time delay na ave"): a closed candle is evaluated EVAL_DELAY_MS after
   its close (was a fixed 20 s), a due candle goes before the background ORB reads and option retries, and the signal
   is shown / sent BEFORE its option premium and news are looked up (those fill the same row a moment later,
   EXACT_PAR stocks at a time). */
const EVAL_DELAY_MS = Math.max(0, Number(process.env.ORB_EVAL_DELAY_SEC ?? 5)) * 1000, EXACT_PAR = 5;
const r1x = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);

/* ── candles ─────────────────────────────────────────────────────────────── */
/* Upstox candle: [ts, o, h, l, c, v, oi], newest first */
function to3m(rows1m) {
  const by = new Map();
  for (const c of rows1m) {
    const t = Date.parse(c[0]); if (!Number.isFinite(t)) continue;
    const m = minIST(t); if (m < OPEN_MIN || m >= CLOSE_MIN) continue;
    const b = Math.floor((m - OPEN_MIN) / 3);
    const day = ymd(new Date(t + IST));
    const start = atIST(day, 9, 15) + b * 180e3;
    let x = by.get(start);
    const o = num(c[1]), h = num(c[2]), l = num(c[3]), cl = num(c[4]), v = num(c[5]) || 0;
    if (!x) { x = { t: start, o, h, l, c: cl, v, n: 1, first: t, last: t }; by.set(start, x); continue; }
    if (t < x.first) { x.o = o; x.first = t; }
    if (t >= x.last) { x.c = cl; x.last = t; }
    x.h = Math.max(x.h, h); x.l = Math.min(x.l, l); x.v += v; x.n++;
  }
  return [...by.values()].sort((a, b) => a.t - b.t).map((x) => ({ t: x.t, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v, mins: x.n, exact: true }));
}
function emaSeries(closes, n) {
  const k = 2 / (n + 1); const out = []; let e = null;
  for (let i = 0; i < closes.length; i++) {
    if (i < n - 1) { out.push(null); continue; }
    if (e === null) { let s = 0; for (let j = i - n + 1; j <= i; j++) s += closes[j]; e = s / n; }
    else e = closes[i] * k + e * (1 - k);
    out.push(e);
  }
  return out;
}

/* ── news direction and score ─────────────────────────────────────────────── */
const POS = /\b(order|orders|contract win|wins?|won|bags?|secures?|award(ed)?|upgrade[sd]?|buy|outperform|overweight|target (raised|hiked|increased)|raises? target|approv(al|es|ed)|nod|clearance|profit (up|rises|jumps|surges)|record (profit|revenue|sales)|beats?|bonus|buyback|dividend|stake (buy|hike|increase)|acquir(e|es|ed|ition)|expansion|capacity addition|launch(es|ed)?|partnership|tie-?up|mou|gas find|discovery|rating upgrade|inclusion)\b/i;
const NEG = /\b(downgrade[sd]?|sell|underperform|underweight|target (cut|lowered|reduced)|cuts? target|penalt(y|ies)|fine[sd]?|fraud|raid|search(es)?|probe|investigation|sebi order|show.?cause|resign(s|ed|ation)?|exit|steps down|loss|net loss|profit (falls|drops|declines|slumps)|miss(es|ed)?|decline|warning letter|import alert|observations?|form 483|recall|pledge|stake sale|block sale|promoter sell|default|insolvency|nclt|strike|shutdown|fire|accident|ban|suspension|litigation|court (order|stays))\b/i;
function directionOf(text) {
  const t = String(text || '');
  const p = POS.test(t), n = NEG.test(t);
  if (p && !n) return '+'; if (n && !p) return '−'; if (p && n) return '±'; return '?';
}
function scoreNews(item, spikeAt) {
  /* impact 0-3, freshness 0-3, surprise 0-2, reliability 0-2 → 1..10 */
  const text = `${item.headline} ${item.detail || ''}`;
  const dir = item.dir || directionOf(text);
  let impact = 1;
  if (/order|contract|acquisition|merger|demerger|results?|profit|loss|penalt|fraud|raid|sebi|rbi|usfda|court|ceo|md\b|resign|block|bulk|stake|upgrade|downgrade/i.test(text)) impact = 2;
  if (item.kind === 'BAN' || /record|biggest|largest|crore order|₹\s?\d{3,}|\d{3,}\s?(cr|crore)/i.test(text)) impact = 3;
  const age = item.at ? (spikeAt || Date.now()) - item.at : null;
  const fresh = age === null ? 0 : age < 60 * 60e3 && age > -60 * 60e3 ? 3 : Math.abs(age) < 4 * 3600e3 ? 2 : Math.abs(age) < 24 * 3600e3 ? 1 : 0;
  const surprise = dir === '?' || dir === '±' ? 0 : /upgrade|downgrade|order|approv|penalt|raid|fraud|resign|gas find|discovery|surprise|unexpected/i.test(text) ? 2 : 1;
  const rel = item.tier === 'A1' || item.kind === 'BAN' || item.kind === 'DEAL' ? 2 : item.kind === 'BROKER' ? 2 : 1;
  const score = Math.max(1, Math.min(10, impact + fresh + surprise + rel));
  return { score, dir, parts: { impact, fresh, surprise, rel } };
}

/* Telegram removed (owner 2026-09-14, A16 2026-10-12): ema-cross still stamps a 'telegram' label on each fast alert,
   stock alert and writer trap (its own file, another agent's). Its routes are mounted through this app view, which
   leaves every telegram-named key out of the answer; the module's state and saved files are not touched. */
const TG_KEY = /telegram/i;
const dropTelegramKeys = (v) => (Array.isArray(v) ? v.map(dropTelegramKeys)
  : v && typeof v === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(v))
    ? Object.fromEntries(Object.entries(v).filter(([k]) => !TG_KEY.test(k)).map(([k, x]) => [k, dropTelegramKeys(x)])) : v);
function withoutTelegramKeys(app) {
  if (!app || typeof app.get !== 'function') return app;
  const wrap = (fn) => (typeof fn !== 'function' ? fn : (req, res, next) => {
    const json = res.json.bind(res); res.json = (b) => json(dropTelegramKeys(b)); return fn(req, res, next);
  });
  return new Proxy(app, { get: (t, p) => (p === 'get' ? (route, ...fns) => t.get(route, ...fns.map(wrap)) : (typeof t[p] === 'function' ? t[p].bind(t) : t[p])) });
}

module.exports = function mountOrbScanner(app, deps) {
  const dir = deps.dir;                                   // data/orb-scanner
  const sources = deps.sources;                           // nse-sources.js
  const universe = deps.universe;                         // () => [symbols] (NSE F&O list)
  /* ── WHICH BROKER ANSWERS ───────────────────────────────────────────────────
   * Named, never inferred — the same discipline connector-select.js uses. ORB_SOURCE
   * wins; otherwise this follows whichever broker the rest of the bot is reading, so
   * one env change does not leave this module alone on a token nobody renews.
   *
   * Dhan is missing the last 15 minutes of an equity's intraday day (measured, see
   * dhan-history.js). It does not touch this module: the opening range is 09:15-09:18
   * and the scanner squares off at 15:15, which is exactly where Dhan's data stops.
   */
  const SOURCE = String(process.env.ORB_SOURCE || process.env.STOCK_CHAIN_SOURCE || process.env.LIVE_CONNECTOR || 'upstox').trim().toLowerCase();
  if (SOURCE !== 'upstox' && SOURCE !== 'dhan') throw new Error(`orb-scanner: unknown ORB_SOURCE ${SOURCE} — name a broker this module has a path for`);
  const dhanQuote = deps.quoteBatch || null;      // (segment, ids) => Promise<map>
  let _hist = null;
  const hist = () => {
    if (!_hist) { const H = require('./dhan-history'); _hist = new H({}); }
    return _hist;
  };
  /* ORDER MATTERS HERE: SOURCE must be declared before keyOf reads it. With it placed
     after, the mount threw "Cannot access 'SOURCE' before initialization" and the
     scanner never started — measured on the 2026-09-26 boot. node --check cannot catch
     that; only running the module can, which is what test/orb-source.test.js does. */
  /* The identifier this module carries for a symbol. On Upstox it is the instrument
     key; on Dhan the symbol IS the handle, because dhan-history resolves it to a
     securityId itself and returns null for anything it cannot place. Either way a
     falsy key still means "this stock cannot be read", which every call site tests. */
  const keyOfUpstox = deps.keyOf;                         // symbol -> 'NSE_EQ|ISIN' or null
  const keyOf = SOURCE === 'dhan' ? ((s) => (hist().resolve(s) ? String(s).toUpperCase() : null)) : keyOfUpstox;
  const nameOf = deps.nameOf || (() => null);
  const sectorOf = deps.sectorOf || (() => null);
  const newsItems = deps.newsItems || (() => []);         // bot's collected news (filings + media)
  const token = () => String(process.env.UPSTOX_ACCESS_TOKEN || '').trim();
  const isLoopback = (req) => /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(String(req.socket && req.socket.remoteAddress || ''));

  /* ── broker calls, paced ── */
  const api = { calls: 0, ok: 0, failed: 0, rateLimited: 0, lastError: null, gapMs: 260 };
  let _q = Promise.resolve(), _last = 0;
  function upstox(p) {
    const run = async () => {
      const wait = _last + api.gapMs - Date.now(); if (wait > 0) await sleep(wait);
      _last = Date.now(); api.calls++;
      for (let attempt = 0; attempt < 3; attempt++) {
        const r = await fetch(BASE + p, { headers: { Authorization: `Bearer ${token()}`, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
        if (r.status === 429) { api.rateLimited++; const ra = Number(r.headers.get('retry-after')); await sleep((Number.isFinite(ra) && ra > 0 ? ra : 2 + attempt * 3) * 1000); continue; }
        const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch (_) { j = null; }
        if (!r.ok || !j || j.status === 'error') { api.failed++; api.lastError = `${r.status} ${(j && j.errors && j.errors[0] && j.errors[0].message) || txt.slice(0, 100)}`; throw new Error(api.lastError); }
        api.ok++; return j;
      }
      api.failed++; api.lastError = '429 three times'; throw new Error(api.lastError);
    };
    const p2 = _q.then(run, run); _q = p2.catch(() => {}); return p2;
  }
  const enc = encodeURIComponent;
  async function candles1m(key, day) {
    if (SOURCE === 'dhan') {
      /* One shape for both brokers: [ts, o, h, l, c, v, oi], newest first. Dhan serves
         today and an earlier day from the same endpoint, so there is no intraday/
         historical split to get wrong. */
      api.calls++;
      try {
        const rows = await hist().candlesUpstoxShape(key, { interval: '1', from: day, to: day });
        api.ok++; return rows;
      } catch (e) { api.failed++; api.lastError = String(e.message || e).slice(0, 120); throw e; }
    }
    const today = ymd(istNow());
    const j = day === today
      ? await upstox(`/historical-candle/intraday/${enc(key)}/1minute`)
      : await upstox(`/historical-candle/${enc(key)}/1minute/${day}/${day}`);
    return (j && j.data && j.data.candles) || [];
  }

  /* ── state ── */
  const S = { trapZone: [], early: [], day: null, prevDay: null, syms: new Map(), signals: [], spikes: [], news: new Map(), failed: new Map(),
              lastEval: null, evalBusy: false, orbDone: false, prevLoaded: 0, notes: [], replay: null, mode: 'live' };
  function sym(s) {
    let x = S.syms.get(s);
    if (!x) { x = { sym: s, key: keyOf(s), prev: [], today: new Map(), orb: null, snap: null, sigCE: null, sigPE: null, lastSpikeAt: 0, exactAt: 0 }; S.syms.set(s, x); }
    return x;
  }
  const file = (name) => path.join(dir, name);
  function save() {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const out = { day: S.day, prevDay: S.prevDay, savedAt: new Date().toISOString(), mode: S.mode, settings: SET, signals: S.signals, early: S.early, trapZone: S.trapZone, spikes: S.spikes,
        news: Object.fromEntries(S.news), failed: Object.fromEntries(S.failed), notes: S.notes };
      const f = file(`${S.day}${S.mode === 'replay' ? '.replay' : ''}.json`);
      fs.writeFileSync(f + '.tmp', JSON.stringify(out)); fs.renameSync(f + '.tmp', f);
    } catch (e) { S.notes.push(`save failed: ${e.message}`); }
  }

  async function findPrevDay(day, probeKey) {
    const d0 = new Date(day + 'T00:00:00Z');
    for (let i = 1; i <= 7; i++) {
      const d = new Date(d0.getTime() - i * 86400000); if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
      const ds = ymd(d);
      try { const c = await candles1m(probeKey, ds); if (c.length) return ds; } catch (_) {}
    }
    return null;
  }
  /* yesterday's 3-min candles for every stock, cached on disk for the day */
  async function loadPrev(day) {
    const cache = file(`prev-for-${day}.json`);
    try {
      const j = JSON.parse(fs.readFileSync(cache, 'utf8'));
      S.prevDay = j.prevDay; let n = 0;
      for (const [s, arr] of Object.entries(j.candles || {})) { sym(s).prev = arr; n++; }
      S.prevLoaded = n; if (n >= (universe() || []).length - 2) return;
    } catch (e) { lastIoError = { at: Date.now(), where: 'prev-cache-load', msg: e.message }; }
    const list = universe() || [];
    for (const pk of [keyOf('RELIANCE'), keyOf(list[0]), keyOf(list[1])].filter(Boolean)) { if (S.prevDay) break; S.prevDay = await findPrevDay(day, pk); }
    if (!S.prevDay) { S.notes.push('previous trading day not found — spike averages start empty'); return; }
    const out = {};
    for (const s of list) {
      const x = sym(s); if (x.prev.length) { out[s] = x.prev; continue; }
      if (!x.key) { S.failed.set(s, 'no instrument key'); continue; }
      try { x.prev = to3m(await candles1m(x.key, S.prevDay)); out[s] = x.prev; }
      catch (e) { S.failed.set(s, `prev-day candles: ${e.message}`); }
    }
    S.prevLoaded = Object.keys(out).length;
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(cache, JSON.stringify({ prevDay: S.prevDay, candles: out })); } catch (e) { lastIoError = { at: Date.now(), where: 'candle-cache', msg: e.message }; }
  }
  /* today's exact 3-min candles for one stock (replaces the sampled ones) */
  async function exact(x, day) {
    if (!x.key) { S.failed.set(x.sym, 'no instrument key'); return false; }
    try {
      const arr = to3m(await candles1m(x.key, day));
      for (const c of arr) x.today.set(c.t, c);
      if (arr.length && minIST(arr[0].t) === OPEN_MIN) x.orb = { h: arr[0].h, l: arr[0].l, exact: true };
      x.exactAt = Date.now(); S.failed.delete(x.sym); return true;
    } catch (e) { S.failed.set(x.sym, `candles: ${e.message}`); return false; }
  }

  /* ── evaluation of one closed candle for one stock ── */
  function series(x, uptoT) {
    const today = [...x.today.values()].filter((c) => c.t <= uptoT).sort((a, b) => a.t - b.t);
    return x.prev.concat(today);
  }
  function evalCandle(x, t) {
    const all = series(x, t); const i = all.findIndex((c) => c.t === t); if (i < 0) return null;
    const c = all[i]; const prior = all.slice(Math.max(0, i - AVG_N), i);
    const avg = prior.length ? prior.reduce((s, y) => s + (y.v || 0), 0) / prior.length : null;
    const ratio = avg > 0 ? r2(c.v / avg) : null;
    const closes = all.slice(0, i + 1).map((y) => y.c);
    const e9 = emaSeries(closes, 9), e20 = emaSeries(closes, 20);
    return { c, avg, ratio, spike: ratio !== null && ratio > SPIKE_X, avgN: prior.length, ema9: r2(e9[i]), ema20: r2(e20[i]) };
  }

  /* ── news for one stock ── */
  let banCache = { at: 0, v: null };
  async function banList() { if (Date.now() - banCache.at < 10 * 60e3 && banCache.v) return banCache.v; try { banCache = { at: Date.now(), v: await sources.banList() }; } catch (e) { banCache = { at: Date.now(), v: { ok: false, error: e.message } }; } return banCache.v; }
  async function findNews(s, spikeAt, day, sectorPeers) {
    const cut = (spikeAt || Date.now()) - 24 * 3600e3;
    const out = [], checked = [], errors = [];
    /* 1. NSE filings (RSS + announcements log) and media already collected by the news engine */
    try {
      for (const it of newsItems() || []) {
        if (!(it.symbols || []).includes(s)) continue;
        const at = Date.parse(it.publishedAt || it.capturedAt || ''); if (!Number.isFinite(at) || at < cut) continue;
        out.push({ kind: it.tier === 'A1' ? 'FILING' : 'MEDIA', tier: it.tier, headline: it.title, detail: it.summary || null, link: it.url || null,
          source: it.tier === 'A1' ? 'NSE filing' : (it.sourceName || it.source || 'media'), at });
      }
      checked.push('NSE filings RSS + media feeds');
    } catch (e) { errors.push('news feeds: ' + e.message); }
    try {
      const rows = sources.filingsOfDay(day, s) || [];
      for (const r of rows) {
        const at = Date.parse(String(r.sortTime || '').replace(' ', 'T') + '+05:30'); if (!Number.isFinite(at) || at < cut) continue;
        if (out.some((o) => o.kind === 'FILING' && Math.abs(o.at - at) < 120e3)) continue;
        out.push({ kind: 'FILING', tier: 'A1', headline: r.subject || 'NSE announcement', detail: r.detail || null,
          link: r.file || null, source: 'NSE announcements', at });
      }
      checked.push('NSE announcements log');
    } catch (e) { errors.push('announcements: ' + e.message); }
    /* 2. bulk/block deals, F&O ban */
    try { const d = await sources.deals(s); if (d.ok) { for (const r of d.rows) out.push({ kind: 'DEAL', tier: 'A1', headline: `${r.kind} deal: ${r.client || '?'} ${r.side || ''} ${r.qty != null ? r.qty.toLocaleString('en-IN') : '?'} @ ${r.price ?? '?'}`, link: 'https://www.nseindia.com/market-data/large-deals', source: 'NSE bulk/block', at: null, date: r.date, dir: /sell/i.test(r.side || '') ? '−' : /buy/i.test(r.side || '') ? '+' : '?' }); checked.push('NSE bulk/block deals'); } else errors.push('deals: ' + d.error); } catch (e) { errors.push('deals: ' + e.message); }
    try { const b = await banList(); if (b && b.ok) { checked.push('F&O ban list'); if ((b.symbols || []).includes(s)) out.push({ kind: 'BAN', tier: 'A1', headline: `F&O ban (${b.tradeDate})${(b.entered || []).includes(s) ? ' — નવો પ્રવેશ' : ''}`, link: b.url || 'https://nsearchives.nseindia.com/content/fo/fo_secban.csv', source: 'NSE ban list', at: null, dir: '−' }); } else if (b) errors.push('ban: ' + b.error); } catch (e) { errors.push('ban: ' + e.message); }
    /* 3. brokerage rating / target (Business Standard), last 24 h by date */
    try {
      const r = await sources.research();
      if (r.ok) {
        checked.push('Business Standard broker reports');
        const today = ymd(istNow());
        for (const x of sources.researchFor(r.rows, s, nameOf(s), 2)) {
          out.push({ kind: 'BROKER', tier: 'B', headline: `${x.broker}: ${x.rating}${x.target ? ' — target ' + x.target : ''} (${x.stock})`, link: x.pdf || 'https://www.business-standard.com/markets/research-report',
            source: 'Business Standard', at: null, date: x.date, dir: /buy|accumulate|add|outperform|overweight/i.test(x.rating) ? '+' : /sell|reduce|underperform|underweight/i.test(x.rating) ? '−' : '?', dateOnly: true, today });
        }
      } else errors.push('broker reports: ' + r.error);
    } catch (e) { errors.push('broker reports: ' + e.message); }
    /* 4. sector: 3+ peers spiking together (computed by the caller) */
    const sector = sectorOf(s);
    if (sector && sectorPeers && sectorPeers.length >= 3) out.push({ kind: 'SECTOR', tier: 'B', headline: `${sector}: ${sectorPeers.length} stocks spiking together (${sectorPeers.slice(0, 6).join(', ')})`, link: null, source: 'bot (sector)', at: spikeAt, dir: '?' });
    checked.push('sector peers');
    /* score each, then the stock */
    for (const n of out) {
      const sc = scoreNews(n, spikeAt); n.score = sc.score; n.dir = sc.dir; n.parts = sc.parts;
      n.time = n.at ? hmOf(n.at) : (n.date || null);
      n.vsSpike = n.at ? (n.at <= spikeAt ? 'BEFORE' : 'AFTER') : (n.kind === 'BAN' ? 'BEFORE' : 'તારીખ જ ખબર, સમય નહીં');
    }
    out.sort((a, b) => b.score - a.score || (b.at || 0) - (a.at || 0));
    const top = out.find((n) => n.kind !== 'SECTOR') || out[0] || null;
    const dirs = new Set(out.filter((n) => n.score >= 5 && (n.dir === '+' || n.dir === '−')).map((n) => n.dir));
    return {
      symbol: s, checkedAt: Date.now(), spikeAt, items: out.slice(0, 8),
      score: top ? top.score : 0, dir: top ? (dirs.size > 1 ? '±' : top.dir === '?' ? '?' : top.dir) : '—',
      found: out.filter((n) => n.kind !== 'SECTOR').length > 0,
      checked, errors, notChecked: ['web search (Moneycontrol/ET/BS/Livemint/Reuters) — બોટ અંદરથી વેબ શોધ નથી; media feeds માં આવેલું જ દેખાય', 'BSE filings', 'SEBI/RBI/court/USFDA site'],
      label: 'આ અંદાજ છે, ખાતરી નથી.',
    };
  }
  function strengthOf(sig, news) {
    if (!sig) return 'નજરમાં રાખો';
    const want = sig.side === 'CE' ? '+' : '−', against = sig.side === 'CE' ? '−' : '+';
    if (news && news.found && (news.dir === against || news.dir === '±')) return 'સાવધાન';
    if (news && news.found && news.dir === want && news.score >= 6) return 'મજબૂત';
    return 'સામાન્ય';
  }

  /* ── settings (inputs) ── */
  const DEF = { capital: 100000, slPct: 30, tgtPct: 60, strike: 'ATM', nextExpiryIfDaysLeft: 2, maxSpreadPct: 3, minVolContracts: 500 };
  let SET = Object.assign({}, DEF);
  try { Object.assign(SET, JSON.parse(fs.readFileSync(file('settings.json'), 'utf8'))); } catch (e) { lastIoError = { at: Date.now(), where: 'settings', msg: e.message }; }

  /* ── option for a signal: strike, expiry, premium, liquidity, rupee amounts ── */
  const contractsCache = new Map();
  async function expiries(key) {
    const hit = contractsCache.get(key); if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.v;
    const j = await upstox(`/option/contract?instrument_key=${enc(key)}`);
    const v = [...new Set(((j && j.data) || []).map((c) => c.expiry).filter(Boolean))].sort();
    contractsCache.set(key, { at: Date.now(), v }); return v;
  }
  function pickExpiry(list, day) {
    const cur = list.find((e) => e >= day); if (!cur) return { expiry: null, why: 'expiry list empty' };
    const daysLeft = Math.round((Date.parse(cur) - Date.parse(day)) / 86400000);
    if (daysLeft <= SET.nextExpiryIfDaysLeft) { const nx = list.find((e) => e > cur); return { expiry: nx || cur, daysLeft, rolled: !!nx, why: nx ? `current ${cur} has ${daysLeft} day(s) left → next expiry` : 'next expiry not listed' }; }
    return { expiry: cur, daysLeft, rolled: false };
  }
  function chooseStrike(strikes, spot, side) {
    const ks = strikes.slice().sort((a, b) => a - b); if (!ks.length) return null;
    let i = 0; for (let j = 1; j < ks.length; j++) if (Math.abs(ks[j] - spot) < Math.abs(ks[i] - spot)) i = j;
    if (SET.strike === '1ITM') i = side === 'CE' ? Math.max(0, i - 1) : Math.min(ks.length - 1, i + 1);
    return ks[i];
  }
  function amounts(o, lot) {
    if (!(o.premium > 0) || !(lot > 0)) return null;
    const one = r2(o.premium * lot), lots = Math.floor(SET.capital / one), total = r2(lots * one);
    const slPrem = r2(o.premium * (1 - SET.slPct / 100)), tgtPrem = r2(o.premium * (1 + SET.tgtPct / 100));
    const lossLot = r2((o.premium - slPrem) * lot), profLot = r2((tgtPrem - o.premium) * lot);
    return { oneLot: one, lots, total, slPremium: slPrem, lossPerLot: lossLot, totalLoss: r2(lossLot * lots), tgtPremium: tgtPrem, profitPerLot: profLot, totalProfit: r2(profLot * lots),
             capital: SET.capital, slPct: SET.slPct, tgtPct: SET.tgtPct, note: lots === 0 ? `1 lot (₹${one}) is more than the capital ₹${SET.capital}` : null };
  }
  function liquidity(o, lot) {
    const why = [];
    if (o.bid > 0 && o.ask > 0 && o.premium > 0) { const g = (o.ask - o.bid) / o.premium * 100; o.spreadPct = r2(g); if (g > SET.maxSpreadPct) why.push(`bid-ask ${r2(g)}% > ${SET.maxSpreadPct}%`); }
    else why.push('bid/ask નથી');
    o.volContracts = o.vol !== null && lot ? Math.round(o.vol / lot) : null;
    if (o.volContracts === null) why.push('volume નથી'); else if (o.volContracts < SET.minVolContracts) why.push(`volume ${o.volContracts} < ${SET.minVolContracts} contracts`);
    return { ok: !why.length, why };
  }
  async function optionLive(s, key, side, spot, day) {
    const ex = pickExpiry(await expiries(key), day); if (!ex.expiry) return { error: ex.why };
    const j = await upstox(`/option/chain?instrument_key=${enc(key)}&expiry_date=${ex.expiry}`);
    const rows = (j && j.data) || []; if (!rows.length) return { error: 'option chain empty' };
    const k = chooseStrike(rows.map((r) => Number(r.strike_price)), spot, side);
    const r = rows.find((x) => Number(x.strike_price) === k); const L = (side === 'CE' ? r.call_options : r.put_options) || {}; const md = L.market_data || {}, g = L.option_greeks || {};
    return { strike: k, expiry: ex.expiry, daysLeft: ex.daysLeft, rolled: ex.rolled, expiryNote: ex.why || null, premium: num(md.ltp), bid: num(md.bid_price), ask: num(md.ask_price),
             vol: num(md.volume), oi: num(md.oi), iv: num(g.iv), src: 'Upstox option chain (live, at the signal)', readAt: hmOf(Date.now()) };
  }
  /* replay: the bot's own chain archive (one read per stock about every 14 min, nearest expiry only) */
  const archCache = new Map();
  function archiveOf(day) {
    if (archCache.has(day)) return archCache.get(day);
    const by = new Map();
    try {
      for (const line of fs.readFileSync(path.join(deps.archiveDir, day + '.jsonl'), 'utf8').split('\n')) {
        if (!line) continue; let r; try { r = JSON.parse(line); } catch (_) { continue; }
        if (!r || !r.ok || !Array.isArray(r.strikes)) continue;
        if (!by.has(r.symbol)) by.set(r.symbol, []); by.get(r.symbol).push(r);
      }
    } catch (e) { lastIoError = { at: Date.now(), where: 'archive-load', msg: e.message }; }
    archCache.set(day, by); while (archCache.size > 8) archCache.delete(archCache.keys().next().value); return by;
  }
  function optionArchive(s, side, spot, day, atMs) {
    const reads = (archiveOf(day).get(s) || []).slice().sort((a, b) => a.at - b.at);
    let r = null; for (const x of reads) { if (x.at <= atMs + 60e3) r = x; }
    if (!r) r = reads.find((x) => x.at > atMs && x.at - atMs < 15 * 60e3) || null;
    if (!r) return { error: 'આ સમયનું option chain archive માં નથી' };
    const cols = r.strikeCols; const rows = r.strikes.map((a) => Array.isArray(a) ? Object.fromEntries(cols.map((c, i) => [c, a[i]])) : a);
    const exp = r.ind && r.ind.expiry ? r.ind.expiry.v : null;
    const daysLeft = exp ? Math.round((Date.parse(exp) - Date.parse(day)) / 86400000) : null;
    const k = chooseStrike(rows.map((x) => Number(x.k)), spot, side); const x = rows.find((y) => Number(y.k) === k) || {};
    const pre = side === 'CE' ? 'ce' : 'pe';
    return { strike: k, expiry: exp, daysLeft, rolled: false, expiryNote: daysLeft !== null && daysLeft <= SET.nextExpiryIfDaysLeft ? 'next expiry is not in the archive — current expiry shown' : null,
             premium: num(x[pre + 'Ltp']), bid: num(x[pre + 'Bid']), ask: num(x[pre + 'Ask']), vol: num(x[pre + 'Vol']), oi: num(x[pre + 'Oi']), iv: num(x[pre + 'Iv']),
             src: `bot chain archive, read ${hmOf(r.at)} (signal ${hmOf(atMs)})`, readAt: hmOf(r.at) };
  }
  async function optionFor(sig, day) {
    const s = sig.symbol, x = sym(s), lot = deps.lotOf ? deps.lotOf(s) : null;
    let o;
    /* The option chain is always read from Upstox, whichever broker feeds the candles.
       With ORB_SOURCE=dhan, x.key is the bare symbol (Dhan's handle), and Upstox answered
       every chain call with "400 Invalid Instrument key" — measured 2026-09-29: 219 of 219
       signals had no premium. The Upstox instrument key comes from keyOfUpstox. */
    const ukey = keyOfUpstox ? keyOfUpstox(s) : (SOURCE === 'upstox' ? x.key : null);
    try {
      if (S.mode === 'replay-running') o = optionArchive(s, sig.side, sig.spot, day, sig.at);
      else if (!ukey) o = { error: 'Upstox instrument key નથી (option chain વાંચી શકાતી નથી)' };
      else if (!token()) o = { error: 'UPSTOX_ACCESS_TOKEN નથી (option chain Upstox થી આવે છે)' };
      else o = await optionLive(s, ukey, sig.side, sig.spot, day);
    }
    catch (e) { o = { error: e.message }; }
    o.lot = lot;
    /* a premium read well after the signal candle is labelled, never passed off as the price at the signal */
    if (S.mode !== 'replay-running' && !o.error && sig.at && Date.now() - sig.at > 6 * 60e3) o.lateNote = `premium read ${hmOf(Date.now())}, signal ${sig.time} — later price, not the price at the signal`;
    if (o.error) { o.status = 'ડેટા મળ્યો નથી'; return o; }
    if (!(o.premium > 0)) { o.status = 'ડેટા મળ્યો નથી'; o.error = 'premium નથી'; return o; }
    if (!(lot > 0)) { o.status = 'ડેટા મળ્યો નથી'; o.error = 'lot size નથી (NSE lot file)'; return o; }
    o.liquidity = liquidity(o, lot);
    o.amounts = amounts(o, lot);
    o.status = o.liquidity.ok ? 'OK' : 'ઓછી લિક્વિડિટી';
    return o;
  }

  /* ── one pass after candle t closed ── */
  async function evaluate(t, day, opts = {}) {
    const list = universe() || [];
    const approx = [];
    for (const s of list) {
      const x = sym(s);
      const e = x.today.has(t) ? evalCandle(x, t) : null;
      if (e && e.ratio !== null && e.ratio > (opts.allExact ? SPIKE_X : 1.3)) approx.push(s);
    }
    /* decide on the broker's own 1-minute candles, not the sampled ones. One at a time on purpose: both brokers'
       candle lanes are serial (dhan-rate / the Upstox queue), so parallel calls would only queue there. */
    if (!opts.allExact) for (const s of approx) { const x = sym(s); if (x.exactAt < t + 180e3) await exact(x, day); }
    const spk = [];
    for (const s of approx) {
      const x = sym(s); const e = evalCandle(x, t);
      if (!e || !e.spike) continue;
      spk.push({ s, x, e });
    }
    /* sector groups for this candle */
    const bySector = new Map();
    for (const k of spk) { const sec = sectorOf(k.s); if (!sec) continue; if (!bySector.has(sec)) bySector.set(sec, []); bySector.get(sec).push(k.s); }
    const tClose = t + 180e3, mClose = minIST(tClose);
    const fresh = [];
    for (const { s, x, e } of spk) {
      const c = e.c;
      const rec = { symbol: s, name: nameOf(s), candle: `${hmOf(t)}-${hmOf(tClose)}`, at: tClose, close: c.c, high: c.h, volume: c.v, avg20: Math.round(e.avg || 0), ratio: e.ratio, avgN: e.avgN,
        ema9: e.ema9, ema20: e.ema20, orbHigh: x.orb ? x.orb.h : null, orbLow: x.orb ? x.orb.l : null, exact: !!c.exact };
      /* CALL BUY / PUT BUY — one per side per stock per day */
      let sig = null;
      const why = [];
      const inTime = mClose > ORB_END_MIN && mClose <= SIGNAL_LAST_MIN;
      if (!x.orb) why.push('ORB નથી');
      if (!inTime) why.push('સમય 09:18-14:30 બહાર');
      if (x.orb && inTime) {
        const upOk = c.c > x.orb.h && e.ema20 !== null && c.c > e.ema20 && e.ema9 > e.ema20;
        const dnOk = c.c < x.orb.l && e.ema20 !== null && c.c < e.ema20 && e.ema9 < e.ema20;
        const side = upOk ? 'CE' : dnOk ? 'PE' : null;
        if (!side) {
          if (c.c > x.orb.h) why.push('ORB High ઉપર, પણ EMA શરત નથી');
          else if (c.c < x.orb.l) why.push('ORB Low નીચે, પણ EMA શરત નથી');
          else why.push('close ORB ની અંદર');
        } else if ((side === 'CE' && x.sigCE) || (side === 'PE' && x.sigPE)) why.push(`આજનો ${side === 'CE' ? 'CALL' : 'PUT'} signal પહેલેથી`);
        else {
          const spot = r2(c.c);
          const spotSl = side === 'CE' ? r2(x.orb.l) : r2(x.orb.h);
          const risk = r2(Math.abs(spot - spotSl));
          sig = { symbol: s, name: nameOf(s), side, kind: side === 'CE' ? 'CALL BUY' : 'PUT BUY', time: hmOf(tClose), at: tClose, spot, entry: spot,
                  orbHigh: x.orb.h, orbLow: x.orb.l, sl: spotSl, spotSl, target: side === 'CE' ? r2(spot + 2 * risk) : r2(spot - 2 * risk),
                  risk, riskPct: r2(risk / spot * 100), volRatio: e.ratio, ema9: e.ema9, ema20: e.ema20, exact: !!c.exact, outcome: null };
          if (side === 'CE') x.sigCE = sig; else x.sigPE = sig;
          sig.decidedAt = Date.now(); sig.lagSec = S.mode === 'live' ? r1x((sig.decidedAt - tClose) / 1000) : null;
          sig.option = { status: 'checking…' };
          S.signals.push(sig);
          sig.alert = `${s} ${side} BUY | spot ${spot} | SL ${spotSl} | TGT ${sig.target} | option & news: checking…`;
          /* a candle read back after a restart (backfill) or replayed is history: shown, labelled LATE, never sent */
          if (S.mode === 'live' && !opts.allExact && Date.now() - tClose < 5 * 60e3) sendOrb(sig); else sig.late = true;
        }
      }
      rec.orbBuy = !!sig; rec.side = sig ? sig.side : null; rec.noSignalWhy = sig ? null : why;
      const cached = S.news.get(s);
      rec.newsScore = cached ? cached.score : null; rec.newsDir = cached ? cached.dir : null; rec.newsFound = cached ? cached.found : null;
      rec.newsTop = cached ? cached.items.find((n) => n.kind !== 'SECTOR') || null : null; rec.strength = cached ? strengthOf(sig, cached) : (sig ? 'checking…' : strengthOf(null, null));
      S.spikes.push(rec);
      fresh.push({ s, rec, sig });
    }
    S.lastEval = { candle: `${hmOf(t)}-${hmOf(tClose)}`, at: new Date().toISOString(), candidates: approx.length, spikes: spk.length };
    if (S.mode === 'live') resolveEarlyOrb(t);
    checkTraps(t);
    trackTraps(t, day);
    if (fresh.some((f) => f.sig) && S.mode === 'live') save();
    /* then the slower part, after the signal is out: option premium and news, EXACT_PAR stocks at a time */
    for (let i = 0; i < fresh.length; i += EXACT_PAR) await Promise.all(fresh.slice(i, i + EXACT_PAR).map(async ({ s, rec, sig }) => {
      if (sig) sig.option = await optionFor(sig, day);
      /* news, once per stock per 30 minutes */
      let news = S.news.get(s);
      if (!news || Date.now() - news.checkedAt >= NEWS_GAP_MS || opts.freshNews) {
        news = await findNews(s, tClose, day, bySector.get(sectorOf(s)) || null);
        S.news.set(s, news);
      }
      rec.newsScore = news.score; rec.newsDir = news.dir; rec.newsFound = news.found;
      rec.newsTop = news.items.find((n) => n.kind !== 'SECTOR') || null;
      rec.strength = strengthOf(sig, news);
      if (sig) {
        sig.newsScore = news.score; sig.newsDir = news.dir; sig.strength = rec.strength; sig.detailAt = Date.now();
        const o = sig.option || {}, a = o.amounts;
        sig.alert = o.status === 'OK' || o.status === 'ઓછી લિક્વિડિટી'
          ? `${s} ${sig.side} ${o.strike} BUY | Prem ${o.premium} | Lot ${o.lot} | 1 lot ₹${a ? a.oneLot : '—'} | ${a ? a.lots : '—'} lots = ₹${a ? a.total : '—'} | SL ₹${a ? a.totalLoss : '—'} | TGT ₹${a ? a.totalProfit : '—'} | News ${news.score} ${news.dir} | ${rec.strength}${o.status !== 'OK' ? ' | ' + o.status : ''}`
          : `${s} ${sig.side} BUY | spot ${sig.spot} | option: ${o.status || 'ડેટા મળ્યો નથી'} (${o.error || ''}) | News ${news.score} ${news.dir} | ${rec.strength}`;
      }
    }));
  }
  /* the signal is shown the moment it is decided; option and news follow on the page. Telegram was REMOVED by the owner
     (2026-09-14, A16 2026-10-12): telegram-notify refuses every send, so sentAt stays unset unless an injected notifier queued it */
  let _tg = null;
  function orbNotify(text) {
    try { if (deps.notifyOrb === false) return false; if (!_tg) _tg = deps.notifyOrb || ((t) => require('./telegram-notify').shared().send(t, {})); const r = _tg(text); return !(r && r.queued === false); } catch (_) { return false; }
  }
  function sendOrb(sig) {
    try {
      if (deps.notifyOrb === false) return;
      if (!_tg) _tg = deps.notifyOrb || ((t) => require('./telegram-notify').shared().send(t, {}));
      const r = _tg(`ORB ${sig.side === 'CE' ? 'CALL BUY ▲' : 'PUT BUY ▼'} — ${sig.symbol} ${sig.time}\nspot ${sig.spot} · ORB ${sig.orbHigh}/${sig.orbLow} · SL ${sig.sl} · target ${sig.target} · vol ×${sig.volRatio}\nlag ${sig.lagSec ?? '—'} s after the candle close · option & news follow on the page\nAlert only — no order.`);
      if (!(r && r.queued === false)) sig.sentAt = Date.now();
    } catch (e) { lastIoError = { at: Date.now(), where: 'alert-send', msg: e.message }; }
  }
  /* paper outcome of each signal on later candles: SL / target / 15:15 */
  function outcomes(day) {
    const sq = atIST(day, 15, 15);
    for (const g of S.signals) {
      const x = S.syms.get(g.symbol); if (!x) continue;
      const later = [...x.today.values()].filter((c) => c.t >= g.at).sort((a, b) => a.t - b.t);
      let res = null;
      for (const c of later) {
        if (c.t >= sq) { res = { kind: 'SQUARE_OFF', at: hmOf(c.t), price: c.o }; break; }
        const up = g.side !== 'PE';
        const hitSl = up ? c.l <= g.sl : c.h >= g.sl, hitT = up ? c.h >= g.target : c.l <= g.target;
        if (hitSl && hitT) { res = { kind: 'SL (same candle as target — SL assumed first)', at: hmOf(c.t + 180e3), price: g.sl }; break; }
        if (hitSl) { res = { kind: 'SL', at: hmOf(c.t + 180e3), price: g.sl }; break; }
        if (hitT) { res = { kind: 'TARGET', at: hmOf(c.t + 180e3), price: g.target }; break; }
      }
      if (!res && later.length) { const l = later[later.length - 1]; res = { kind: 'OPEN', at: hmOf(l.t + 180e3), price: l.c }; }
      if (res) { res.price = r2(res.price); const mv = g.side === 'PE' ? g.entry - res.price : res.price - g.entry; res.spotMovePct = r2(mv / g.entry * 100); res.r = g.risk > 0 ? r2(mv / g.risk) : null; res.note = 'spot move only; the option premium path is not tracked'; }
      g.outcome = res;
    }
  }

  /* ── live loop ── */
  const live = { polls: 0, lastPollAt: null, lastError: null, quoteMisses: 0 };
  function resetDay(day) {
    S.day = day; S.prevDay = null; S.syms.clear(); S.signals = []; S.early = []; S.trapZone = []; S.trapTg = []; S.spikes = []; S.news.clear(); S.failed.clear();
    S.orbDone = false; S.prevLoaded = 0; S.notes = []; S.lastEval = null; S.mode = 'live'; S.evaluated = new Set();
    S.backfilled = false; S.prevTriedAt = 0; S.orbQueue = [];
    /* a restart rebuilds the day from exact candles (the backfill below), so nothing is restored from the saved file */
  }
  /**
   * One poll of the whole universe, as a map symbol -> { last_price, volume, ohlc }.
   *
   * Upstox needed 250 instrument keys per URL; Dhan takes the whole basket in one
   * POST and allows one a second, so the 210-stock universe costs a single request.
   * A symbol the broker did not answer for is simply absent — it is never filled in
   * with a zero, which is what the quoteMisses counter is there to show.
   */
  async function quoteAll(list) {
    if (SOURCE === 'dhan') {
      if (!dhanQuote) throw new Error('orb-scanner: ORB_SOURCE=dhan but no quoteBatch was supplied by the host');
      const ids = [], back = new Map();
      for (const s of list) {
        const r = hist().resolve(s);
        if (!r) continue;
        ids.push(r.securityId); back.set(String(r.securityId), String(s).toUpperCase());
      }
      api.calls++;
      let raw;
      try { raw = await dhanQuote('NSE_EQ', ids); api.ok++; }
      catch (e) { api.failed++; api.lastError = String(e.message || e).slice(0, 120); throw e; }
      const out = new Map();
      for (const [id, v] of Object.entries(raw || {})) {
        const s = back.get(String(id)); if (!s || !v) continue;
        out.set(s, { last_price: v.last_price, volume: v.volume, ohlc: v.ohlc || {} });
      }
      return out;
    }
    const keys = list.map((s) => sym(s).key).filter(Boolean);
    const out = new Map(); const byTok = new Map();
    for (let i = 0; i < keys.length; i += 250) {
      const j = await upstox(`/market-quote/quotes?instrument_key=${keys.slice(i, i + 250).map(enc).join(',')}`);
      for (const [k, v] of Object.entries((j && j.data) || {})) {
        if (!v) continue;
        if (v.instrument_token) byTok.set(v.instrument_token, v);
        out.set(String(k).split(':').pop().toUpperCase(), v);
      }
    }
    for (const s of list) { const x = sym(s); if (x.key && byTok.has(x.key)) out.set(String(s).toUpperCase(), byTok.get(x.key)); }
    return out;
  }

  async function pollQuotes() {
    const list = universe() || [];
    {
      const bySym = await quoteAll(list);
      const now = Date.now(), m = minIST(now);
      if (m < OPEN_MIN || m >= CLOSE_MIN) return;
      const b = Math.floor((m - OPEN_MIN) / 3), start = atIST(S.day, 9, 15) + b * 180e3;
      for (const s of list) {
        const x = sym(s); if (!x.key) continue;
        const q = bySym.get(String(s).toUpperCase()); if (!q) { live.quoteMisses++; continue; }
        const ltp = num(q.last_price), cum = num(q.volume), dh = num(q.ohlc && q.ohlc.high), dl = num(q.ohlc && q.ohlc.low);
        if (!(ltp > 0)) continue;
        const sn = x.snap;
        if (!sn || sn.start !== start) {
          /* close the previous sampled candle (unless an exact one already exists) */
          if (sn && !(x.today.get(sn.start) || {}).exact) {
            /* the first candle of the day: the exchange's day high/low IS its range */
            const first = sn.start === atIST(S.day, 9, 15);
            const h = first && sn.dh > 0 ? Math.max(sn.h, sn.dh) : sn.h, l = first && sn.dl > 0 ? Math.min(sn.l, sn.dl) : sn.l;
            x.today.set(sn.start, { t: sn.start, o: sn.o, h, l, c: sn.c, v: cum !== null && sn.cum0 !== null ? Math.max(0, cum - sn.cum0) : 0, exact: false });
          }
          x.snap = { start, o: ltp, h: ltp, l: ltp, c: ltp, cum0: sn ? cum : null, dh, dl };
          continue;
        }
        sn.c = ltp; sn.h = Math.max(sn.h, ltp); sn.l = Math.min(sn.l, ltp);
        if (dh !== null && sn.dh !== null && dh > sn.dh) sn.h = Math.max(sn.h, dh);
        if (dl !== null && sn.dl !== null && dl < sn.dl) sn.l = Math.min(sn.l, dl);
        sn.dh = dh; sn.dl = dl;
        try { earlyOrb(x, ltp, cum, start, now); } catch (e) { S.notes.push(`early: ${e.message}`); }
      }
    }
  }
  /* FAST ALERT (05-10-2026, owner chose it) — a rule, not a backtest. ⚡ on the poll the live price passes the ORB high
     (CALL) / low (PUT) by EARLY_BUF, the candle's volume SO FAR (never projected) is already ≥ 1.5 × the average of the 20
     candles before, and EMA9 vs EMA20 holds at the live price — 2 polls in a row. CONFIRMED / CANCELLED when the candle
     is evaluated. The closed-candle signal is unchanged. */
  const EARLY_BUF = 0.0005, EARLY_POLLS = 2;
  /* TRAP (owner, 05-10-2026: "TRAP NE PARFECT EK DEEP RESARCH KARINE BANAVO") — MEASURED on 6 months of 3-min candles
     (01-04 → 01-10-2026, all 213 F&O stocks, 126 sessions, Upstox exchange candles), discovered on Apr–Jul, checked on Aug–Sep:
     • A breakout of the 09:15-09:18 range (ORB) fails — a close back inside within 5 candles — 53–56 % of the time.
     • After a BEAR TRAP (broke below the ORB low, closed back above): a ≥ 1.5 % UP move within 60 min came 5.8 % / 3.6 %
       of the time (Apr–Jul / Aug–Sep) vs 3.0 % / 1.5 % from a random moment, and a ≥ 1.5 % DOWN move only 3.6 % / 1.8 % →
       "CALL WATCH" (big-up odds about 2× random, both periods).
     • After a BULL TRAP (broke above, closed back below) the bigger move was STILL UP (≥ 1.5 % up 7.4 % / 4.1 % vs down
       4.0 % / 1.7 %) — it is a SHAKEOUT, not a sell signal → no PUT. If price then RE-BREAKS the ORB high:
       ≥ 1.5 % up in 60 min 6.8 % / 4.1 % vs random 3.0 % / 1.5 % (≈ 2.5×) → "CALL WATCH (re-break)".
     • As a trade with the stop at the trap extreme and a 2R target, none of these is a positive-expectancy rule (≈ 0 R),
       and filters picked on Apr–Jul did NOT hold on Aug–Sep (volume, wick, time, breadth…) — so they are not used.
     So: TRAP = a WARNING on our own ORB signals + a WATCH list of where big moves are about twice as likely, never a
     buy/sell rule. Each live trap's move after 15 / 30 / 60 min is recorded so the numbers keep being checked. */
  const TRAP_CANDLES = 5, TRAP_TG_PER_HOUR = 5, TRAP_TG_VOLX = 2;
  const TRAP_ODDS = { 'BEAR TRAP': '≥1.5% up in 60 min ≈ 2× a random moment (6 months, both halves)', 'RE-BREAK UP': '≥1.5% up in 60 min ≈ 2.5× a random moment', 'BULL TRAP': 'shakeout — the bigger move after it was still UP; no PUT', 'RE-BREAK DOWN': 'not supported by the data — no side' };
  const TRAP_WATCH = { 'BEAR TRAP': 'CALL WATCH', 'RE-BREAK UP': 'CALL WATCH', 'BULL TRAP': null, 'RE-BREAK DOWN': null };
  const TRAP_NOTE = '6 months / 213 stocks: 53–56% of ORB breakouts fail within 5 candles; a warning and a watch, not an exit or entry rule';
  /* our own ORB signals: a close back inside the range within TRAP_CANDLES candles */
  function checkTraps(t) {
    const tClose = t + 180e3;
    for (const g of S.signals) {
      if (g.trap || g.trapDone || !(t >= g.at)) continue;
      const x = S.syms.get(g.symbol); if (!x) continue;
      const n = Math.round((t - g.at) / 180e3) + 1;               // candles after the signal candle
      if (n > TRAP_CANDLES) { g.trapDone = true; continue; }
      const c = x.today.get(t); if (!c) continue;
      const slHit = g.side === 'CE' ? c.l <= g.sl : c.h >= g.sl;
      const inside = g.side === 'CE' ? c.c < g.orbHigh : c.c > g.orbLow;
      if (!inside) { if (slHit) g.trapDone = true; continue; }
      const e = evalCandle(x, t);
      const volX = e && e.ratio !== null ? e.ratio : null;
      const kind = g.side === 'CE' ? 'BULL TRAP' : 'BEAR TRAP';
      g.trap = { kind, time: hmOf(tClose), at: tClose, close: r2(c.c), level: g.side === 'CE' ? g.orbHigh : g.orbLow, candlesAfter: n, volX,
                 watch: TRAP_WATCH[kind], odds: TRAP_ODDS[kind], note: TRAP_NOTE, late: !!g.late };
      if (S.mode === 'live' && !g.late && g.sentAt) orbNotify(`⚠ ${kind} — ${g.symbol} ${g.kind} of ${g.time} failed: closed back ${g.side === 'CE' ? 'below the ORB high' : 'above the ORB low'} ₹${g.trap.level} at ₹${g.trap.close} (${g.trap.time}).\n${g.side === 'CE' ? 'SHAKEOUT risk — 6 months of data: the bigger move after such a failure was still UP; do not flip to PUT. Watch a re-break of the ORB high.' : 'CALL WATCH — 6 months of data: a ≥1.5% UP move within 60 min about 2× as likely as at a random moment.'}\nA warning / watch, not an exit or entry rule. Alert only — no order.`);
    }
  }
  /* every F&O stock (not only our signals): first ORB break → trap within 5 candles → re-break, one of each per stock per day */
  function trackTraps(t, day) {
    if (S.mode === 'replay-running') return;
    const tClose = t + 180e3, mClose = minIST(tClose);
    for (const s of universe() || []) {
      const x = sym(s); if (!x.orb) continue;
      const c = x.today.get(t); if (!c || !(c.c > 0)) continue;
      const H = x.orb.h, L = x.orb.l, st = x.trapSt || (x.trapSt = { up: null, dn: null });
      for (const [side, lvl] of [['up', H], ['dn', L]]) {
        const sg = side === 'up' ? 1 : -1, beyond = (c.c - lvl) * sg > 0, k = st[side];
        if (!k) { if (beyond && mClose > ORB_END_MIN && mClose <= SIGNAL_LAST_MIN) st[side] = { phase: 'broke', at: t, ext: side === 'up' ? c.h : c.l }; continue; }
        if (k.phase === 'broke') {
          k.ext = side === 'up' ? Math.max(k.ext, c.h) : Math.min(k.ext, c.l);
          const n = Math.round((t - k.at) / 180e3);
          if (!beyond && n <= TRAP_CANDLES) { k.phase = 'trapped'; k.trapAt = t; addTrap(x, side === 'up' ? 'BULL TRAP' : 'BEAR TRAP', c, lvl, n, tClose, t); }
          else if (n > TRAP_CANDLES) k.phase = 'held';
        } else if (k.phase === 'trapped' && beyond && mClose <= SIGNAL_LAST_MIN) { k.phase = 'rebroke'; addTrap(x, side === 'up' ? 'RE-BREAK UP' : 'RE-BREAK DOWN', c, lvl, Math.round((t - k.trapAt) / 180e3), tClose, t); }
      }
    }
    trapMeasure(tClose);
  }
  function addTrap(x, kind, c, lvl, n, tClose, t) {
    const e = evalCandle(x, t); const volX = e && e.ratio !== null ? e.ratio : null;
    const tr = { id: `${x.sym}|${kind}|${t}`, symbol: x.sym, kind, time: hmOf(tClose), at: tClose, close: r2(c.c), level: r2(lvl), candles: n, volX,
                 watch: TRAP_WATCH[kind], odds: TRAP_ODDS[kind], late: S.mode !== 'live' || Date.now() - tClose > 5 * 60e3, up60: null, dn60: null, m30: null };
    S.trapZone.push(tr);
    if (tr.watch && !tr.late && volX !== null && volX >= TRAP_TG_VOLX) {
      S.trapTg = (S.trapTg || []).filter((q) => Date.now() - q < 3600e3);
      if (S.trapTg.length < TRAP_TG_PER_HOUR) { S.trapTg.push(Date.now()); tr.sent = orbNotify(`🪤 ${kind} — ${x.sym} ${tr.time} · ₹${tr.close} vs ORB ${kind.includes('UP') || kind === 'BULL TRAP' ? 'high' : 'low'} ₹${tr.level} · volume ×${volX}\n${tr.watch}: ${tr.odds}.\nA watch, not an entry rule (as a trade it measured ≈ 0 R). Alert only — no order.`); }
      else tr.sent = false;
    }
  }
  /* live check of the measured numbers: the biggest move up / down within 60 min after each trap */
  function trapMeasure(nowClose) {
    for (const tr of S.trapZone) {
      if (tr.up60 !== null || nowClose < tr.at + 60 * 60e3) continue;
      const x = S.syms.get(tr.symbol); if (!x) continue;
      const after = [...x.today.values()].filter((c) => c.t >= tr.at && c.t < tr.at + 60 * 60e3);
      if (!after.length) continue;
      tr.up60 = r2(Math.max(0, (Math.max(...after.map((c) => c.h)) / tr.close - 1) * 100)); tr.dn60 = r2(Math.max(0, (1 - Math.min(...after.map((c) => c.l)) / tr.close) * 100));
      const c30 = after.find((c) => c.t + 180e3 >= tr.at + 30 * 60e3); tr.m30 = c30 ? r2((c30.c / tr.close - 1) * 100) : null;
    }
  }
  function trapCard() {
    const out = {};
    for (const kind of ['BEAR TRAP', 'BULL TRAP', 'RE-BREAK UP', 'RE-BREAK DOWN']) {
      const a = S.trapZone.filter((q) => q.kind === kind), m = a.filter((q) => q.up60 !== null);
      out[kind] = { n: a.length, measured: m.length, up15: m.length ? Math.round((m.filter((q) => q.up60 >= 1.5).length / m.length) * 1000) / 10 : null,
                    dn15: m.length ? Math.round((m.filter((q) => q.dn60 >= 1.5).length / m.length) * 1000) / 10 : null };
    }
    return out;
  }
  function earlyOrb(x, ltp, cum, start, now) {
    if (!x.orb || S.mode !== 'live' || x.sigCE && x.sigPE) return;
    const closeAt = start + 180e3, mc = minIST(closeAt);
    if (!(mc > ORB_END_MIN && mc <= SIGNAL_LAST_MIN)) return;
    const upPx = ltp > x.orb.h * (1 + EARLY_BUF) && !x.sigCE, dnPx = ltp < x.orb.l * (1 - EARLY_BUF) && !x.sigPE;
    x.earlyHits = x.earlyHits || {};
    if (!upPx) x.earlyHits['CE|' + start] = 0;
    if (!dnPx) x.earlyHits['PE|' + start] = 0;
    if (!upPx && !dnPx) return;
    const sn = x.snap; if (!sn || sn.cum0 === null || cum === null) return;
    const all = series(x, start - 1), prior = all.slice(-AVG_N);
    const avg = prior.length ? prior.reduce((p, y) => p + (y.v || 0), 0) / prior.length : null;
    const runVol = cum - sn.cum0;
    if (!(avg > 0) || runVol < SPIKE_X * avg) return;
    const closes = all.map((y) => y.c).concat([ltp]), i = closes.length - 1;
    const e9 = emaSeries(closes, 9)[i], e20 = emaSeries(closes, 20)[i];
    if (e9 == null || e20 == null) return;
    for (const [side, ok] of [['CE', upPx && ltp > e20 && e9 > e20], ['PE', dnPx && ltp < e20 && e9 < e20]]) {
      const hk = side + '|' + start;
      if (!ok) { x.earlyHits[hk] = 0; continue; }
      x.earlyHits[hk] = (x.earlyHits[hk] || 0) + 1;
      if (x.earlyHits[hk] < EARLY_POLLS) continue;
      const id = `${x.sym}|${side}|${start}`; if (S.early.some((e) => e.id === id)) continue;
      const e = { id, symbol: x.sym, side, kind: side === 'CE' ? 'CALL BUY' : 'PUT BUY', level: side === 'CE' ? x.orb.h : x.orb.l, price: r2(ltp), volSoFar: runVol,
                  volX: r2(runVol / avg), triggerAt: now, time: hmOf(now), candleClose: closeAt, closesAt: hmOf(closeAt), secondsGained: Math.round((closeAt - now) / 1000),
                  status: 'NOT CONFIRMED', sent: false };
      S.early.push(e);
      e.sent = orbNotify(`⚡ ORB ${e.kind} — ${x.sym} NOT CONFIRMED · ₹${e.price} past ORB ${side === 'CE' ? 'high' : 'low'} ₹${e.level} · volume so far ×${e.volX} · candle closes ${e.closesAt}\nConfirmation (✅ / ❌) at the candle close. A rule, not a backtest. Alert only — no order.`);
    }
  }
  function resolveEarlyOrb(t) {
    const tClose = t + 180e3;
    for (const e of S.early) {
      if (e.candleClose !== tClose || e.status !== 'NOT CONFIRMED') continue;
      const sg = S.signals.find((g) => g.symbol === e.symbol && g.side === e.side && g.at === tClose);
      e.status = sg ? 'CONFIRMED' : 'CANCELLED'; e.resolvedAt = Date.now();
      if (e.sent) orbNotify(`${sg ? '✅ CONFIRMED' : '❌ CANCELLED'} — ORB ${e.kind} ${e.symbol} (⚡ ${e.time}) · candle closed ${e.closesAt}`);
    }
  }
  function earlyCard() {
    const done = S.early.filter((e) => e.status !== 'NOT CONFIRMED'), conf = done.filter((e) => e.status === 'CONFIRMED');
    const g = done.map((e) => e.secondsGained).sort((a, b) => a - b);
    return { alerts: S.early.length, open: S.early.length - done.length, confirmed: conf.length, cancelled: done.length - conf.length,
             confirmedPct: done.length ? Math.round((conf.length / done.length) * 1000) / 10 : null, medianSecondsGained: g.length ? g[Math.floor(g.length / 2)] : null };
  }
  /* signals whose option read failed (token expired, chain call refused) are re-read
     up to 3 times, 2 minutes apart; the late read is labelled by optionFor */
  async function retryOptions(day) {
    for (const g of S.signals) {
      const o = g.option || {};
      if (o.status !== 'ડેટા મળ્યો નથી' || (o.retries || 0) >= 3 || Date.now() - (o.retriedAt || 0) < 2 * 60e3) continue;
      const tries = (o.retries || 0) + 1;
      g.option = await optionFor(g, day);
      g.option.retries = tries; g.option.retriedAt = Date.now();
      const n = g.option, a = n.amounts;
      if (n.status === 'OK' || n.status === 'ઓછી લિક્વિડિટી') g.alert = `${g.symbol} ${g.side} ${n.strike} BUY | Prem ${n.premium} (later read) | Lot ${n.lot} | 1 lot ₹${a ? a.oneLot : '—'} | ${a ? a.lots : '—'} lots = ₹${a ? a.total : '—'} | ${g.strength || ''}${n.status !== 'OK' ? ' | ' + n.status : ''}`;
    }
  }
  let _tickBusy = false;
  /* 2026-09-29 (owner: "prices on time"): the quote poll never waits for broker candle
     reads again. Before, the 09:18 exact read of all 210 stocks (about 4 minutes in the
     data lane) and every candle's candidate reads ran INSIDE the poll, so no price was
     read while they ran. Now the poll runs every tick; the slow work runs as ONE
     background job at a time, and a candle that is due is evaluated before the
     all-stock ORB reads continue (10 stocks per job). A stock's ORB used before its
     exact read is the sampled first candle, marked exact:false — and every signal
     candidate is exact-read (ORB included) before it is decided, as before. */
  let _job = null;
  const job = { name: null, startedAt: null, lastError: null, runs: 0 };
  function runJob(name, fn) {
    if (_job) return false;
    job.name = name; job.startedAt = new Date().toISOString(); job.runs++;
    _job = (async () => { try { await fn(); } catch (e) { job.lastError = `${name}: ${e.message}`; } finally { _job = null; job.name = null; } })();
    return true;
  }
  function dueCandles(day, m) {
    const out = [], lastClosedB = Math.floor((Math.min(m, CLOSE_MIN) - OPEN_MIN) / 3) - 1;
    for (let b = 0; b <= lastClosedB; b++) {
      const t = atIST(day, 9, 15) + b * 180e3;
      if (S.evaluated.has(t) || Date.now() < t + 180e3 + EVAL_DELAY_MS) continue;
      out.push(t);
    }
    return out;
  }
  /* ORB from the sampled first candle, until the exact read replaces it */
  function provisionalOrb(day) {
    const t0 = atIST(day, 9, 15);
    for (const s of universe() || []) {
      const x = sym(s); if (x.orb) continue;
      const c = x.today.get(t0);
      if (c && c.h > 0 && c.l > 0) x.orb = { h: c.h, l: c.l, exact: false };
    }
  }
  async function tick() {
    if (_tickBusy || S.mode === 'replay-running') return; _tickBusy = true;
    try {
      const d = istNow(), day = ymd(d), wd = d.getUTCDay(), m = minIST(Date.now());
      if (wd === 0 || wd === 6 || isHol_(day)) return;
      if (S.day !== day) { if (_job) return; resetDay(day); }
      if (SOURCE === 'upstox' && !token()) { live.lastError = 'no UPSTOX_ACCESS_TOKEN'; return; }
      if (SOURCE === 'dhan' && !dhanQuote) { live.lastError = 'ORB_SOURCE=dhan but the host supplied no quoteBatch'; return; }
      if (m >= 9 * 60 && m < CLOSE_MIN + 5 && S.prevLoaded === 0 && !_job && Date.now() - (S.prevTriedAt || 0) > 10 * 60e3) { S.prevTriedAt = Date.now(); runJob('previous day', () => loadPrev(day)); }
      if (m < OPEN_MIN || m >= CLOSE_MIN + 2) return;
      if (m < CLOSE_MIN) {
        await pollQuotes(); live.polls++; live.lastPollAt = new Date().toISOString();
        if (m >= ORB_END_MIN) provisionalOrb(day);
      }
      if (!_job) {
        if (!S.backfilled && m > ORB_END_MIN + 1) {
          /* started late: rebuild today from exact candles once */
          runJob('backfill', async () => {
            S.backfilled = true;
            for (const s of universe() || []) await exact(sym(s), day);
            S.orbDone = true; S.orbQueue = [];
            for (const t of dueCandles(day, minIST(Date.now()))) { await evaluate(t, day, { allExact: true }); S.evaluated.add(t); }
            outcomes(day); save();
          });
        } else {
          if (!S.orbDone && m >= ORB_END_MIN && Date.now() > atIST(day, 9, 18) + 20e3) {
            S.orbDone = true; S.backfilled = true;
            S.orbQueue = (universe() || []).slice();
          }
          const due = dueCandles(day, m);
          if (due.length || (S.orbQueue && S.orbQueue.length) || S.signals.some((g) => (g.option || {}).status === 'ડેટા મળ્યો નથી' && ((g.option || {}).retries || 0) < 3 && Date.now() - ((g.option || {}).retriedAt || 0) >= 2 * 60e3)) {
            runJob(due.length ? 'evaluate' : 'orb exact', async () => {
              for (const t of due) { await evaluate(t, day, {}); S.evaluated.add(t); outcomes(day); save(); }
              /* then up to 10 stocks' exact ORB, so a due candle never waits 4 minutes */
              for (let i = 0; i < 10 && S.orbQueue && S.orbQueue.length; i++) {
                if (dueCandles(day, minIST(Date.now())).length) break;          // a closed candle waits for nothing
                const x = sym(S.orbQueue.shift());
                if (!(x.orb && x.orb.exact)) await exact(x, day);
              }
              if (!dueCandles(day, minIST(Date.now())).length) await retryOptions(day);
            });
          }
        }
      }
      live.lastError = null;
    } catch (e) { live.lastError = e.message; }
    finally { _tickBusy = false; }
  }
  /* 2026-09-29: 2 s (was 10 s). With the Dhan WebSocket feed the quotes cost no request;
     without it dhan-connector reuses a REST answer for 9 s, so REST load is unchanged. */
  const TICK_MS = Math.max(1000, Number(process.env.ORB_TICK_MS || 2000));
  if (!deps.noTimer) setInterval(() => { tick(); }, TICK_MS);

  /* ── replay a whole past (or today's closed) session from exact candles ── */
  async function replay(day) {
    S.mode = 'replay-running';
    const keep = { day: S.day, syms: S.syms, signals: S.signals, spikes: S.spikes, news: S.news, failed: S.failed, prevDay: S.prevDay, evaluated: S.evaluated, orbDone: S.orbDone, backfilled: S.backfilled, prevLoaded: S.prevLoaded, notes: S.notes };
    S.day = day; S.syms = new Map(); S.signals = []; S.spikes = []; S.news = new Map(); S.failed = new Map(); S.prevDay = null; S.notes = [];
    S.replay = { day, startedAt: new Date().toISOString(), progress: 0, total: (universe() || []).length, done: false };
    try {
      await loadPrev(day);
      let i = 0;
      for (const s of universe() || []) { await exact(sym(s), day); S.replay.progress = ++i; }
      const n = Math.floor((CLOSE_MIN - OPEN_MIN) / 3);
      for (let b = 0; b < n; b++) await evaluate(atIST(day, 9, 15) + b * 180e3, day, { allExact: true });
      outcomes(day);
      S.mode = 'replay'; save();
      S.replay.done = true; S.replay.result = { day, prevDay: S.prevDay, signals: S.signals, spikes: S.spikes, news: Object.fromEntries(S.news), failed: Object.fromEntries(S.failed), notes: S.notes };
    } catch (e) { S.replay.error = e.message; }
    finally { Object.assign(S, keep); S.mode = 'live'; }
  }

  /* ── routes ── */
  function view(src) {
    const spikes = src.spikes || [], signals = src.signals || [], news = src.news instanceof Map ? Object.fromEntries(src.news) : (src.news || {});
    const noNews = [...new Set(spikes.filter((r) => !r.newsFound).map((r) => r.symbol))];
    return { early: (src.early || []).slice().sort((a, b) => b.triggerAt - a.triggerAt), earlyCard: src === S ? earlyCard() : null,
      traps: signals.filter((g) => g.trap).map((g) => ({ symbol: g.symbol, kind: g.kind, signalTime: g.time, ...g.trap })),
      trapZone: (src.trapZone || []).slice().sort((a, b) => b.at - a.at), trapCard: src === S ? trapCard() : null,
      trapRule: 'TRAP (measured on 6 months of 3-min candles, 213 F&O stocks, Apr–Jul found / Aug–Sep checked): 53–56% of ORB breakouts fail within 5 candles. BEAR TRAP (failed breakdown) → CALL WATCH: a ≥1.5% up move within 60 min about 2× as likely as at a random moment. BULL TRAP (failed breakout up) → SHAKEOUT, the bigger move after it was still up, so NO PUT; a RE-BREAK of the ORB high after it → CALL WATCH (≈2.5×). As trades (stop at the trap extreme, 2R) all measured ≈ 0 R and filters did not hold out of sample — a warning and a watch list, not an entry rule.',
      earlyRule: 'FAST ALERT (a rule, not a backtest): ⚡ when the live price passes the ORB high / low by 0.05 %, the candle volume so far is already ≥ 1.5 × the last-20 average and EMA9 vs EMA20 holds at the live price (2 polls in a row); CONFIRMED / CANCELLED when the candle closes.',
      signals, calls: signals.filter((g) => g.side === 'CE'), puts: signals.filter((g) => g.side === 'PE'), spikes, news, noNews,
      failed: src.failed instanceof Map ? Object.fromEntries(src.failed) : (src.failed || {}), alerts: signals.map((g) => g.alert), settings: src.settings || SET };
  }
  /* 2026-09-29: prove the Dhan WebSocket feed with a real reply, even after the close.
     Asks the connector for a few stocks twice, 4 s apart: the second answer should come
     from the feed (feedAt set) with no REST call. Loopback only; read-only; no token shown. */
  app.get('/api/orb-scanner/feed-check', async (req, res) => {
    if (!isLoopback(req)) return res.status(403).json({ ok: false, error: 'loopback only' });
    if (!dhanQuote) return res.json({ ok: false, error: 'no quoteBatch from the host' });
    try {
      /* ?seg=NSE_FNO&ids=123,456 for any segment, or ?s=RELIANCE,SBIN for stocks */
      const seg = String(req.query.seg || 'NSE_EQ').toUpperCase();
      let ids = [], back = {};
      if (req.query.ids) ids = String(req.query.ids).split(',').map((x) => Number(x)).filter(Number.isFinite).slice(0, 40);
      else {
        const want = String(req.query.s || 'RELIANCE,SBIN,HDFCBANK,INFY,TATASTEEL').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean).slice(0, 20);
        for (const s of want) { const r = hist().resolve(s); if (r) { ids.push(r.securityId); back[String(r.securityId)] = s; } }
      }
      await dhanQuote(seg, ids);                       // subscribes on the feed
      await sleep(Math.min(15000, Math.max(1000, Number(req.query.waitMs) || 4000)));
      const viaBot = await dhanQuote(seg, ids);        // what the scanners get now
      const F = (() => { try { return require('./dhan-tick-feed').peek(); } catch (_) { return null; } })();
      const rest = F && F.restQuote ? await F.restQuote(seg, ids) : {};
      const top = (q, side) => { const d = q && q.depth && q.depth[side]; return d && d[0] ? d[0].price : null; };
      const rows = ids.map((id) => {
        const k = String(id), b = (viaBot || {})[k] || {}, r = rest[k] || {}, raw = F ? F.last.get(`${seg}:${id}`) : null;
        return { id, symbol: back[k] || null, fromFeed: !!b.feedAt,
          feed: raw ? { ltp: raw.last_price, vol: raw.volume, oi: raw.oi ?? null, high: raw.ohlc && raw.ohlc.high, low: raw.ohlc && raw.ohlc.low, bid: top(raw, 'buy'), ask: top(raw, 'sell'), depthOk: raw.depthOk ?? null } : null,
          rest: { ltp: r.last_price ?? null, vol: r.volume ?? null, oi: r.oi ?? null, high: r.ohlc && r.ohlc.high, low: r.ohlc && r.ohlc.low, bid: top(r, 'buy'), ask: top(r, 'sell') },
          upstox: (() => { try { const U = require('./upstox-tick-feed').peek(); const u = U ? U.last.get(U.map.get(`${seg}:${id}`)) : null;
            return u ? { ltp: u.last_price, vol: u.volume, oi: u.oi ?? null, high: u.ohlc && u.ohlc.high, low: u.ohlc && u.ohlc.low, bid: top(u, 'buy'), ask: top(u, 'sell'), depthOk: u.depthOk } : null; } catch (_) { return null; } })() };
      });
      const UF = (() => { try { const U = require('./upstox-tick-feed').peek(); return U ? U.status() : null; } catch (_) { return null; } })();
      res.json({ ok: true, seg, feed: F ? F.status() : null, upstoxFeed: UF, rows, fromFeed: rows.filter((r) => r.fromFeed).length, of: rows.length });
    } catch (e) { res.json({ ok: false, error: e.message }); }
  });
  app.get('/api/orb-scanner', (req, res) => {
    const d = String(req.query.day || '');
    if (d) {
      /* a saved day: the live file when it holds anything, else the replay of that day */
      let best = null;
      for (const f of [`${d}.json`, `${d}.replay.json`]) { try { const j = JSON.parse(fs.readFileSync(file(f), 'utf8')); if (!best || ((j.spikes || []).length && !(best.j.spikes || []).length)) best = { f, j }; } catch (e) { lastIoError = { at: Date.now(), where: 'spike-cache-read', msg: e.message }; } }
      if (best) return res.json({ ok: true, day: d, from: best.f, prevDay: best.j.prevDay, ...view(best.j) });
      return res.json({ ok: false, error: `no saved scan for ${d}` });
    }
    res.json({ ok: true, source: SOURCE, feed: (() => { try { const f = require('./dhan-tick-feed').peek(); return f ? f.status() : null; } catch (_) { return null; } })(), job: { ...job, orbQueue: (S.orbQueue || []).length }, day: S.day, prevDay: S.prevDay, mode: S.mode, lastEval: S.lastEval, prevLoaded: S.prevLoaded, universe: (universe() || []).length,
      live, api, notes: S.notes, replay: S.replay ? { day: S.replay.day, progress: S.replay.progress, total: S.replay.total, done: S.replay.done, error: S.replay.error || null } : null,
      ...view(S),
      rules: 'ORB = 09:15-09:18 candle; spike = volume > 1.5 x last-20 avg; CALL BUY = close > ORB High + spike + close > EMA20 + EMA9 > EMA20; PUT BUY = close < ORB Low + spike + close < EMA20 + EMA9 < EMA20; 09:18-14:30, one per side per stock per day; option = ATM (or 1 ITM), current expiry (next if 2 days or less left); amounts from premium x NSE lot; square-off 15:15. Paper only — no order is placed.' });
  });
  app.post('/api/orb-scanner/settings', require('express').json(), (req, res) => {
    if (!isLoopback(req)) return res.status(403).json({ ok: false, error: 'loopback only' });
    const b = req.body || {}, n = Object.assign({}, SET), bad = [];
    const setNum = (k, lo, hi) => { if (b[k] === undefined) return; const v = Number(b[k]); if (Number.isFinite(v) && v >= lo && v <= hi) n[k] = v; else bad.push(`${k} must be ${lo}-${hi}`); };
    setNum('capital', 1000, 1e8); setNum('slPct', 1, 95); setNum('tgtPct', 1, 1000); setNum('nextExpiryIfDaysLeft', 0, 10); setNum('maxSpreadPct', 0.1, 50); setNum('minVolContracts', 0, 1e6);
    if (b.strike !== undefined) { if (['ATM', '1ITM'].includes(b.strike)) n.strike = b.strike; else bad.push('strike must be ATM or 1ITM'); }
    if (bad.length) return res.status(400).json({ ok: false, error: bad.join('; '), settings: SET });
    SET = n; try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file('settings.json'), JSON.stringify(SET, null, 2)); } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
    res.json({ ok: true, settings: SET, note: 'applies to signals from now on; signals already shown keep the amounts they were made with' });
  });
  app.post('/api/orb-scanner/replay', async (req, res) => {
    if (!isLoopback(req)) return res.status(403).json({ ok: false, error: 'loopback only' });
    const day = String(req.query.day || ymd(istNow()));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return res.status(400).json({ ok: false, error: 'day=YYYY-MM-DD' });
    if (S.mode === 'replay-running') return res.json({ ok: false, error: 'a replay is already running', replay: S.replay });
    if (_job) return res.json({ ok: false, error: `the live scanner is busy (${job.name}); try again in a minute` });
    const m = minIST(Date.now());
    if (day === ymd(istNow()) && m >= OPEN_MIN && m < CLOSE_MIN) return res.json({ ok: false, error: 'market is open — the live scanner is running; replay today after 15:30' });
    replay(day);
    res.json({ ok: true, started: day, note: 'about 420 broker calls at ~4 per second; poll GET /api/orb-scanner for replay.progress, then GET /api/orb-scanner?day=' + day });
  });
  /* ── STUDY: the same rules over several past days and several settings, to see
     which version holds up. Candles are cached per day on disk (one broker call
     per stock per day, once). Option result uses the bot's own chain archive:
     entry = first archived read AT or AFTER the signal (you only know the signal
     after the candle closes), then each later read until 15:15; +tgt% first =
     TARGET, -sl% first = SL. Reads are ~14 min apart, so an intra-read touch can
     be missed — stated on the answer. News is not part of the study. ── */
  const ST = { running: false, progress: null, result: null, error: null };
  async function dayCandles(day) {
    const f = file(`candles-${day}.json`);
    try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (Object.keys(j).length >= (universe() || []).length - 3) return j; } catch (e) { lastIoError = { at: Date.now(), where: 'day-cache-read', msg: e.message }; }
    const out = {};
    for (const s of universe() || []) {
      const k = keyOf(s); if (!k) continue;
      try { out[s] = to3m(await candles1m(k, day)).map((c) => [c.t, c.o, c.h, c.l, c.c, c.v]); } catch (e) { lastIoError = { at: Date.now(), where: 'day-candles', msg: e.message }; }
      if (ST.progress) ST.progress.calls++;
    }
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, JSON.stringify(out)); } catch (e) { lastIoError = { at: Date.now(), where: 'day-cache', msg: e.message }; }
    return out;
  }
  function tradingDaysBack(n) {
    const out = []; const d = istNow(); d.setUTCHours(0, 0, 0, 0);
    const today = ymd(d); const m = minIST(Date.now());
    let t = new Date(d);
    if (m < CLOSE_MIN + 5) t = new Date(t.getTime() - 86400000);   // today only after the close
    while (out.length < n + 1) { if (t.getUTCDay() !== 0 && t.getUTCDay() !== 6) out.push(ymd(t)); t = new Date(t.getTime() - 86400000); }
    return out.reverse();   // oldest first; the first one is only used as "previous day"
  }
  function optionPath(day, s, side, at) {
    const reads = (archiveOf(day).get(s) || []).slice().sort((a, b) => a.at - b.at);
    const i = reads.findIndex((r) => r.at >= at && r.at - at <= 15 * 60e3); if (i < 0) return null;
    const pre = side === 'CE' ? 'ce' : 'pe';
    const rowsOf = (r) => r.strikes.map((a) => Array.isArray(a) ? Object.fromEntries(r.strikeCols.map((c, j) => [c, a[j]])) : a);
    const r0 = reads[i]; const spot0 = r0.ind && r0.ind.spot ? r0.ind.spot.v : null;
    const k = chooseStrike(rowsOf(r0).map((x) => Number(x.k)), spot0, side);
    const leg = (r) => { const x = rowsOf(r).find((y) => Number(y.k) === k); return x ? { ltp: num(x[pre + 'Ltp']), bid: num(x[pre + 'Bid']), ask: num(x[pre + 'Ask']), vol: num(x[pre + 'Vol']) } : null; };
    const e = leg(r0); if (!e || !(e.ltp > 0)) return null;
    const entry = e.ask > 0 ? e.ask : e.ltp;     // a buyer pays the ask when one is known
    const sq = atIST(day, 15, 15);
    let exit = null;
    for (let j = i + 1; j < reads.length; j++) {
      const r = reads[j]; const L = leg(r); if (!L || !(L.ltp > 0)) continue;
      const px = L.bid > 0 ? L.bid : L.ltp;       // a seller gets the bid
      if (r.at >= sq) { exit = { kind: 'SQUARE_OFF', px, at: r.at }; break; }
      if (px >= entry * (1 + SET.tgtPct / 100)) { exit = { kind: 'TARGET', px, at: r.at }; break; }
      if (px <= entry * (1 - SET.slPct / 100)) { exit = { kind: 'SL', px, at: r.at }; break; }
      exit = { kind: 'LAST_READ', px, at: r.at };
    }
    if (!exit) return null;
    const spr = e.bid > 0 && e.ask > 0 ? (e.ask - e.bid) / e.ltp * 100 : null;
    return { strike: k, entry, exit: exit.px, kind: exit.kind, retPct: (exit.px - entry) / entry * 100,
             liquid: spr !== null && spr <= SET.maxSpreadPct && (e.vol || 0) / (deps.lotOf ? deps.lotOf(s) || 1 : 1) >= SET.minVolContracts, hasQuote: spr !== null };
  }
  function signalsFor(day, cand, prevCand, cfg) {
    const out = [];
    for (const [s, rows] of Object.entries(cand)) {
      if (!rows.length || minIST(rows[0][0]) !== OPEN_MIN) continue;
      const prev = (prevCand[s] || []).map((r) => ({ t: r[0], c: r[4], v: r[5], h: r[2], l: r[3] }));
      const today = rows.map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));
      const all = prev.concat(today), off = prev.length;
      const ema9 = emaSeries(all.map((x) => x.c), 9), ema20 = emaSeries(all.map((x) => x.c), 20);
      const orb = today[0]; const done = { CE: false, PE: false };
      for (let i = 1; i < today.length; i++) {
        const c = today[i], gi = off + i, tClose = c.t + 180e3, mC = minIST(tClose);
        if (mC > cfg.lastMin) break;
        const pr = all.slice(Math.max(0, gi - AVG_N), gi); const avg = pr.length ? pr.reduce((a, y) => a + y.v, 0) / pr.length : 0;
        const ratio = avg > 0 ? c.v / avg : 0; if (!(ratio > cfg.spikeX)) continue;
        const e9 = ema9[gi], e20 = ema20[gi]; if (e20 === null) continue;
        let side = null;
        if (!done.CE && c.c > orb.h && c.c > e20 && e9 > e20) side = 'CE';
        else if (!done.PE && c.c < orb.l && c.c < e20 && e9 < e20) side = 'PE';
        if (!side) continue;
        done[side] = true;
        const sl = side === 'CE' ? orb.l : orb.h, risk = Math.abs(c.c - sl), tgt = side === 'CE' ? c.c + 2 * risk : c.c - 2 * risk;
        let res = null;
        for (let j = i + 1; j < today.length; j++) {
          const d = today[j]; if (d.t >= atIST(day, 15, 15)) { res = { kind: 'SQUARE_OFF', px: d.o }; break; }
          const hs = side === 'CE' ? d.l <= sl : d.h >= sl, ht = side === 'CE' ? d.h >= tgt : d.l <= tgt;
          if (hs) { res = { kind: 'SL', px: sl }; break; } if (ht) { res = { kind: 'TARGET', px: tgt }; break; }
        }
        if (!res) res = { kind: 'OPEN', px: today[today.length - 1].c };
        const mv = side === 'CE' ? res.px - c.c : c.c - res.px;
        out.push({ day, s, side, time: hmOf(tClose), at: tClose, spot: c.c, ratio: r2(ratio), riskPct: r2(risk / c.c * 100), spotKind: res.kind, r: risk > 0 ? mv / risk : 0,
                   opt: optionPath(day, s, side, tClose) });
      }
    }
    return out;
  }
  function stats(list) {
    const n = list.length; if (!n) return { n: 0 };
    const avg = (a) => a.length ? r2(a.reduce((x, y) => x + y, 0) / a.length) : null;
    const withOpt = list.filter((x) => x.opt);
    const liq = withOpt.filter((x) => x.opt.liquid);
    const o = (a) => ({ n: a.length, avgRetPct: avg(a.map((x) => x.opt.retPct)), win: a.length ? r2(a.filter((x) => x.opt.retPct > 0).length / a.length * 100) : null,
      tgt: a.filter((x) => x.opt.kind === 'TARGET').length, sl: a.filter((x) => x.opt.kind === 'SL').length });
    return { n, spotAvgR: avg(list.map((x) => x.r)), spotTargetPct: r2(list.filter((x) => x.spotKind === 'TARGET').length / n * 100), spotSlPct: r2(list.filter((x) => x.spotKind === 'SL').length / n * 100),
             option: o(withOpt), optionLiquidOnly: o(liq) };
  }
  async function study(nDays) {
    ST.running = true; ST.error = null; ST.progress = { calls: 0, day: null, started: new Date().toISOString() };
    try {
      const days = tradingDaysBack(nDays);
      const cand = {};
      for (const d of days) { ST.progress.day = d; const c = await dayCandles(d); if (Object.keys(c).length) cand[d] = c; }
      const valid = days.filter((d) => cand[d]);
      const grid = [];
      const spikes = [1.5, 2, 3, 5], ends = [{ k: '14:30', m: SIGNAL_LAST_MIN }, { k: '11:00', m: 11 * 60 }, { k: '10:15', m: 10 * 60 + 15 }];
      const allSig = {};
      for (const sx of spikes) for (const en of ends) {
        const cfg = { spikeX: sx, lastMin: en.m }, key = `x${sx}-${en.k}`;
        const sig = [];
        for (let i = 1; i < valid.length; i++) sig.push(...signalsFor(valid[i], cand[valid[i]], cand[valid[i - 1]] || {}, cfg));
        allSig[key] = sig;
        grid.push({ spikeX: sx, lastTime: en.k, all: stats(sig), CE: stats(sig.filter((x) => x.side === 'CE')), PE: stats(sig.filter((x) => x.side === 'PE')),
                    perDay: valid.slice(1).map((d) => ({ day: d, ...stats(sig.filter((x) => x.day === d)) })) });
      }
      const dayMoves = {};
      for (const d of valid.slice(1)) {
        const ch = Object.values(cand[d]).map((r) => r.length ? (r[r.length - 1][4] - r[0][1]) / r[0][1] * 100 : null).filter((x) => x !== null);
        dayMoves[d] = { up: ch.filter((x) => x > 0).length, down: ch.filter((x) => x < 0).length };
      }
      ST.result = { at: new Date().toISOString(), days: valid.slice(1), prevOnly: valid[0], settings: SET, dayMoves, grid,
        sample: (allSig['x3-11:00'] || []).slice(0, 60).map((x) => ({ day: x.day, s: x.s, side: x.side, time: x.time, ratio: x.ratio, spot: r2(x.spot), spotKind: x.spotKind, r: r2(x.r), opt: x.opt ? { strike: x.opt.strike, entry: x.opt.entry, exit: x.opt.exit, kind: x.opt.kind, retPct: r2(x.opt.retPct), liquid: x.opt.liquid } : null })),
        notes: ['spot R: SL = ORB other side, target = 2R, 15:15 exit, SL assumed first when both touch in one candle',
                `option: entry = ask at the first archived chain read after the signal, exit = bid at later reads; +${SET.tgtPct}% / -${SET.slPct}% checked only at reads (~14 min apart); no charges`,
                'days without a chain archive give spot results only; 17-09 archive has no bid/ask (LTP used, liquidity unknown)',
                'news is not part of the study'] };
      try { fs.writeFileSync(file(`study-${ymd(istNow())}.json`), JSON.stringify(ST.result)); } catch (e) { lastIoError = { at: Date.now(), where: 'study-write', msg: e.message }; }
    } catch (e) { ST.error = e.message; }
    finally { ST.running = false; }
  }
  app.post('/api/orb-scanner/study', (req, res) => {
    if (!isLoopback(req)) return res.status(403).json({ ok: false, error: 'loopback only' });
    if (ST.running) return res.json({ ok: false, error: 'already running', progress: ST.progress });
    const m = minIST(Date.now()); if (m >= OPEN_MIN - 10 && m < CLOSE_MIN) return res.json({ ok: false, error: 'market hours — run after 15:30' });
    const n = Math.max(2, Math.min(20, Number(req.query.days) || 6));
    study(n); res.json({ ok: true, started: true, days: n });
  });
  app.get('/api/orb-scanner/study', (_req, res) => {
    if (!ST.result && !ST.running) {
      try { const f = fs.readdirSync(dir).filter((x) => /^study-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().pop(); if (f) ST.result = JSON.parse(fs.readFileSync(file(f), 'utf8')); } catch (e) { lastIoError = { at: Date.now(), where: 'study-load', msg: e.message }; }
    }
    res.json({ ok: true, running: ST.running, progress: ST.progress, error: ST.error, result: ST.result });
  });

  console.log('[orb-scanner] mounted');
  /* ── 2026-09-29: Option ORB (1260 contracts), ORB + EMA 9/21/50/200 + Supertrend "2X"
     strategy and the live-data health watch (Telegram removed by owner 2026-09-14; notify is refused). Each is its own module;
     a failure here never stops the stock ORB above. ── */
  let OO = null, OST = null, HL = null, TG = null, EX = null, XE = null, BT = null, NSP = null, OFX = null, DP = null;
  try {
    if (dhanQuote) {
      TG = require('./telegram-notify').shared();
      const notify = (text, o) => TG.send(text, o || {});
      OO = require('./option-orb')(app, { dir, universe, quoteBatch: dhanQuote, lotOf: deps.lotOf, isLoopback, banList: () => banList(), noTimer: deps.noTimer });
      /* 2026-09-30: past candles from Upstox first (a separate account's budget), Dhan as the
         fallback — Dhan's chart lane answered 429 for hours on the night of 29-09 */
      let UPH = null; try { UPH = require('./upstox-candles').shared({ dir: path.join(dir, 'warm') }); } catch (_) { UPH = null; }
      OST = require('./option-strategy')(app, { orb: OO, dir, isLoopback, notify, noTimer: deps.noTimer, upstox: UPH });
      /* 2026-09-29: EMA 9/21/50 new-alignment alert, 5-min, 210 stocks + the 2940 Upstox-watchlist
         contracts; page only (owner's choice). Its own try: a failure never stops the rest. */
      try { EX = require('./ema-cross')(withoutTelegramKeys(app), { orb: OO, dir, quoteBatch: dhanQuote, isLoopback, notify, noTimer: deps.noTimer }); }   /* 05-10: notify = STOCK alerts only (volume-confirmed, 10/hour max) */
      catch (e) { console.error('[orb-scanner] ema-cross mount failed:', e.message); }
      /* 2026-09-30: EMA 9×21 exact-cross alert (owner's spec) on the SAME 5-min candles —
         stock options, alert only, one cross = one alert, photo per signal. Own try. */
      try { if (EX) XE = require('./ema-x')(app, { EX, dir: path.join(dir, '..', 'ema-x'), isLoopback, notify, noTimer: deps.noTimer }); }
      catch (e) { console.error('[orb-scanner] ema-x mount failed:', e.message); }
      /* 2026-09-30: BTST (buy today, sell tomorrow) — the 7 rules of the owner's research PDF over the same
         2940 contracts, 14:30 preview, 15:05 pick, next-session outcome. Alert only. Own try. */
      try { if (EX) BT = require('./btst')(app, { EX, dir: path.join(dir, '..', 'btst'), isLoopback, notify, banList: () => banList(), noTimer: deps.noTimer }); }
      catch (e) { console.error('[orb-scanner] btst mount failed:', e.message); }
      /* 2026-10-02: Option Watchlist page — the 2940 contracts as a broker-style table (LTP, change, bid/ask,
         volume, OI, OHLC, avg) from ema-cross's own prices; last snapshot when the market is shut. Read only. */
      try { if (EX) require('./opt-watch')(app, { EX, dir: path.join(dir, '..', 'opt-watch'), noTimer: deps.noTimer }); }
      catch (e) { console.error('[orb-scanner] opt-watch mount failed:', e.message); }
      /* 2026-10-02: Data Panel — which broker feed / REST lane is slow, measured from their own counters (read only) */
      /* 2026-10-03: the 2940 watchlist rolls to the next monthly expiry by itself (expiry day from 17:30, NSE
         bhavcopy close, ATM ±3 on the listed grid, old file kept). ema-cross re-reads it next session. */
      try { require('./expiry-roll')(app, { EX, hist: () => (EX && EX.hist ? EX.hist() : null), notify, isLoopback, noTimer: deps.noTimer }); }
      catch (e) { console.error('[orb-scanner] expiry-roll mount failed:', e.message); }
      /* 2026-10-03: OI Panel — every F&O stock's OI build-up (end of day from NSE's bhavcopy; live from NSE OI + the 2940) */
      try { require('./oi-panel')(app, { EX, dir: path.join(dir, '..', 'oi-panel'), btstDir: path.join(dir, '..', 'btst'), noTimer: deps.noTimer }); }
      catch (e) { console.error('[orb-scanner] oi-panel mount failed:', e.message); }
      /* 2026-10-04: Master Task — every open job in one page, each with a live check of the bot's own data */
      try { require('./master-task')(app, { dir: path.join(dir, '..', 'master-task'), isLocalNet: require('./fast-news').isLocalNet }); }
      catch (e) { console.error('[orb-scanner] master-task mount failed:', e.message); }
      /* 2026-10-03: Big Multiplier study — how often a stock option made +400 % / +2500 % (NSE bhavcopy), read only */
      try { require('./bt-big-multiplier').mount(app); }
      catch (e) { console.error('[orb-scanner] big-multiplier mount failed:', e.message); }
      /* 2026-10-03: AmiBroker signals into the bot — beside the bot's own EMA state, 1–10 score, CALL/PUT/WAIT,
         page alert at 8+ (Telegram removed by owner). Read only, alert only. Mounted before the Data Panel, which reports its freshness. */
      let AF = null;
      try { if (require('./ami-integration').enabled) AF = require('./ami-feed')(app, { EX, notify, noTimer: deps.noTimer }); }
      catch (e) { console.error('[orb-scanner] ami-feed mount failed:', e.message); }
      /* 2026-10-03: Blast Watch — the 2940 contracts minute by minute: premium ×2 in 15 min scored 1–10, page alert at 7+ (Telegram removed by owner)
         and at 3x / 5x of the day's first price; every minute recorded to learn the hour of the big moves. Alert only. */
      try { require('./blast-watch')(app, { EX, notify, dir: path.join(dir, '..', 'blast-watch'), noTimer: deps.noTimer }); }
      catch (e) { console.error('[orb-scanner] blast-watch mount failed:', e.message); }
      try { DP = require('./data-panel')(app, { EX, dir: path.join(dir, '..', 'data-panel'), originStatus: () => (OFX ? OFX.status() : []), ami: AF ? () => AF.status() : null, noTimer: deps.noTimer }); }
      catch (e) { console.error('[orb-scanner] data-panel mount failed:', e.message); }
      /* 2026-10-02: one NSE holiday list for the pages (/api/market-calendar, config/market-holidays.json) */
      try { require('./market-calendar').mount(app); } catch (e) { console.error('[orb-scanner] market-calendar mount failed:', e.message); }
      /* 2026-10-02: News Speed — where news starts (NSE filings, SEC 8-K/6-K, press wires, PIB), how late we see
         each source, the filing → newspaper trail, and the 06:00 daily news report (built 05:40, saved per day) */
      try {
        const OF = require('./origin-feeds').create({ dir: path.join(dir, '..', 'origin-news') }); OFX = OF;
        const foSyms = () => { try { const s = require('./nse-sources').foSymbols(); if (s.length) return s; } catch (_) {} try { const W = JSON.parse(fs.readFileSync(path.join(__dirname, 'config', 'ema-cross-watchlist.json'), 'utf8')); return [...new Set(W.lists.flatMap((l) => l.stocks.map((x) => x.symbol)))]; } catch (_) { return []; } };
        /* 2026-10-02 (owner: "a lot of news reaches us first"): items he pastes from WhatsApp / broker app / TV, measured against when the bot got the same news */
        const FN = require('./fast-news'), FNI = FN.create({ dir: path.join(dir, '..', 'fast-news'), foSymbols: foSyms });
        NSP = require('./news-speed').mount(app, { origin: OF, fast: FNI, dataDir: path.join(dir, '..'), foSymbols: foSyms, isLoopback, isLocalNet: FN.isLocalNet, noTimer: deps.noTimer });
        /* 2026-10-03 (owner: "make a separate news panel; a lot of news does not update"): every source on its own
           clock, 24×7 — NSE filings RSS 60 s (the 20-row API logger missed 45% of 03-10's filings), SEBI / RBI /
           deals (were read only hourly 08–17), 12 live media feeds (Moneycontrol's was dead since 2024), your pasted items (Telegram removed by owner) */
        try { require('./news-panel')(app, { fast: FNI, origin: OF, foSymbols: foSyms, dir: path.join(dir, '..', 'news-panel'), noTimer: deps.noTimer }); }
        catch (e) { console.error('[orb-scanner] news-panel mount failed:', e.message); }
      } catch (e) { console.error('[orb-scanner] news-speed mount failed:', e.message); }
      const tokenHoursLeft = () => {
        try {
          /* docs/240: the TokenManager's view only (DHAN_ACCESS_TOKEN is no longer read) */
          return require('./dhan-auth').view().hoursLeft;
        } catch (_) { return null; }
      };
      HL = require('./scanner-health')({ notify, optionOrb: OO, tokenHoursLeft, rateStats: () => { try { return require('./dhan-rate').stats(); } catch (_) { return null; } } });
      if (!deps.noTimer) setInterval(() => { try { HL.check(); } catch (_) {} }, 60e3);
    } else console.warn('[orb-scanner] option ORB not mounted: it needs the Dhan quote basket (quoteBatch)');
  } catch (e) { console.error('[orb-scanner] option ORB / strategy mount failed:', e.message); }
  /* 2026-09-30: Global Market — world prices + news → NIFTY / BANKNIFTY lean (its own module,
     no broker: Yahoo chart prices and public RSS). A failure here never stops the rest. */
  let GM = null;
  try { GM = require('./global-market')(app, { dir: path.join(dir, 'global'), isLoopback, noTimer: deps.noTimer }); }
  catch (e) { console.error('[orb-scanner] global-market mount failed:', e.message); }
  app.get('/api/orb-scanner/health', (_req, res) => {
    const F = (() => { try { const f = require('./dhan-tick-feed').peek(); return f ? f.status() : null; } catch (_) { return null; } })();
    const UF = (() => { try { const f = require('./upstox-tick-feed').peek(); return f ? f.status() : null; } catch (_) { return null; } })();
    const LN = (() => { try { return require('./dhan-rate').stats(); } catch (_) { return null; } })();
    const FP = (() => { try { const f = require('./fivepaisa').peek(); return f ? f.status() : { enabled: require('./fivepaisa').configured().ok, missing: require('./fivepaisa').configured().missing }; } catch (_) { return null; } })();
    res.json({ ok: true, health: HL ? HL.H : null, feed: F, upstoxFeed: UF, fivepaisa: FP, dhanLanes: LN, optionOrb: !!OO, strategy: !!OST, emaCross: !!EX, emaX: XE ? { store: XE.store.kind, watched: XE.S.watched.size } : false, btst: BT ? { scans: BT.S.scans, at: BT.S.at, pickAt: BT.S.pickAt, counts: BT.S.counts } : false, newsSpeed: !!NSP, globalMarket: !!GM });
  });
  return { tick, replay, S, optionOrb: OO, strategy: OST, emaCross: EX, emaX: XE, btst: BT, globalMarket: GM };
};

module.exports.to3m = to3m;
module.exports.emaSeries = emaSeries;
module.exports.directionOf = directionOf;
module.exports.scoreNews = scoreNews;
module.exports.withoutTelegramKeys = withoutTelegramKeys;
module.exports.dropTelegramKeys = dropTelegramKeys;
