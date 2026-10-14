'use strict';
/**
 * watchlist-fo.js — ONE live row per F&O stock (owner order 2026-10-14, docs/259). S2 shows it; INFO_ONLY.
 *
 * UNIVERSE: every NSE OPTSTK underlying in the Dhan instrument master (contract-name.foStocks) — counted, never a
 * hardcoded 213. ZERO Dhan REST calls: every field comes from what the process already holds —
 *   price / open / high / low / prevClose / day volume  the Dhan WebSocket quote packet of the stock (NSE_EQ)
 *   futures OI                                          the near-month FUTSTK on the same feed (FULL mode carries OI)
 *   20-day average volume, yesterday's futures OI       bt-data/bhav-equity/eq-<day>.csv.gz (the NSE bhavcopy, local)
 *   atmStrike + ATM CE / PE contractName                the Dhan master (nearest NSE expiry ≥ today, nearest strike)
 *   scannerScore / sign / side / emaStack               the EMA scanner's own board + today's cross cards (read only)
 *   runningStrikesCount                                 running-strikes' latest closed slot, |runScore| ≥ 7
 *   resultDate                                          results-watch (data/results-watch/<day>-watch.json)
 *   banFlag                                             nse-sources.banList() (NSE file, cached 10 min there)
 * The stock and its future are asked for on the feed (feed.want) — subscribing is free; no packet → null, never 0.
 *
 * DEFINITIONS (fixed, written — INFO_ONLY, not a signal):
 *   scannerScore  newest cross card of the stock today (5-min preferred, then 3, 15): round(score / 10), 1..10
 *   sign          that card's cross UP '+' / DOWN '−'; no card → from emaStack UP '+' / DOWN '−' / MIXED '±'
 *   side          card state ELIGIBLE → CALL (leg CE) / PUT (leg PE); anything else → WAIT
 *   emaStack      5-min EMA 9 > 21 > 50 → UP, 9 < 21 < 50 → DOWN, else MIXED
 *   volVsAvg20    day volume so far ÷ the 20-session average day volume (a ratio of a partial day, labelled)
 *   futOiChgPct   (live futures OI − yesterday's bhavcopy futures OI) ÷ yesterday × 100
 *   resultDate    a results board meeting within 3 sessions: { date, when: 'today' | 'next' | 'last' }
 *
 * The full table is rebuilt every second from memory; each changed field is queued and pushed on /ws/watchlist-fo at
 * most twice a second (one batch per 500 ms, only the fields that changed). GET /api/watchlist/fo-live?since=<ms> gives
 * the rows changed after that time (polling fallback, 10 s).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { dataDir } = require('./data-paths');
const { readJsonSync } = require('./safe-write');

const IST = 5.5 * 3600e3;
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const r2 = (x) => (isNum(x) ? Math.round(x * 100) / 100 : null);
const dayOf = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const REF_RECHECK_MS = 5 * 60e3;   // T236: re-list the bhav dir at most every 5 min (a file landing at 20:00 is used without a restart)
const FIELDS = ['ltp', 'chgPct', 'open', 'dayHigh', 'dayLow', 'prevClose', 'volume', 'volVsAvg20', 'futOI', 'futOiChgPct', 'atmStrike', 'atmCE', 'atmPE',
  'scannerScore', 'sign', 'side', 'emaStack', 'runningStrikesCount', 'resultDate', 'banFlag'];

function emaStackOf(e) {
  if (!e || !isNum(e['9']) || !isNum(e['21']) || !isNum(e['50'])) return null;
  if (e['9'] > e['21'] && e['21'] > e['50']) return 'UP';
  if (e['9'] < e['21'] && e['21'] < e['50']) return 'DOWN';
  return 'MIXED';
}
/** the stock's newest card today: tf 5 first, then 3, then 15 */
function cardOf(cards, sym, day) {
  let best = null;
  const pref = { 5: 0, 3: 1, 15: 2 };
  for (const c of cards || []) {
    if (!c || c.symbol !== sym || (day && c.day && c.day !== day)) continue;
    if (!best || (c.barEnd || 0) > (best.barEnd || 0) || ((c.barEnd || 0) === (best.barEnd || 0) && (pref[c.tf] ?? 9) < (pref[best.tf] ?? 9))) best = c;
  }
  return best;
}
function scoreView(card, stack) {
  const scannerScore = card && isNum(card.score) ? Math.max(1, Math.min(10, Math.round(card.score / 10))) : null;
  const sign = card ? (card.cross === 'UP' ? '+' : card.cross === 'DOWN' ? '−' : null) : stack === 'UP' ? '+' : stack === 'DOWN' ? '−' : stack === 'MIXED' ? '±' : null;
  const side = card && card.state === 'ELIGIBLE' ? (card.leg === 'CE' ? 'CALL' : card.leg === 'PE' ? 'PUT' : 'WAIT') : 'WAIT';
  return { scannerScore, sign, side };
}

class WatchlistFo {
  constructor(o = {}) {
    this.now = o.now || (() => Date.now());
    this.cn = o.cn || require('./contract-name');
    this.feedFn = o.feedFn || (() => { try { return require('./dhan-tick-feed').peek(); } catch (e) { this._err('feed', e); return null; } });
    this.scannerFn = o.scannerFn || (() => { try { return require('./ema-scanner').peek(); } catch (e) { this._err('ema-scanner', e); return null; } });
    this.runningFn = o.runningFn || (() => { try { const L = require('./running-strikes.mount').peek(); return L && L.latest ? L.latest.rows : null; } catch (e) { this._err('running-strikes', e); return null; } });
    this.banFn = o.banFn || (async () => require('./nse-sources').banList());
    this.bhavDir = o.bhavDir || path.join(__dirname, 'bt-data', 'bhav-equity');
    this.watchDir = o.watchDir || dataDir('results-watch', 'RESULTS_WATCH_DIR');
    this.log = o.log || console;
    this.rows = new Map();        // symbol → row
    this.changedAt = new Map();   // symbol → ms of the last change
    this.pending = new Map();     // symbol → { field: value } not yet pushed
    this.listeners = new Set();
    this.ban = { at: 0, set: null, tradeDate: null };
    this.ref = { day: null, avg20: new Map(), prevOi: new Map(), files: [] };
    this.uni = { day: null, list: [], fut: new Map() };
    this.stats = { builds: 0, pushes: 0, pushedRows: 0, lastBuildMs: null, wanted: 0, errors: 0, lastError: null, dhanCalls: 0 };
    this._timers = [];
  }
  _err(where, e) { this.stats.errors++; this.stats.lastError = `${where}: ${String((e && e.message) || e).slice(0, 200)}`; if (this.stats.errors <= 5) this.log.warn(`[watchlist-fo] ${where}: ${e && e.message}`); }

  /** the F&O universe of the day + each stock's near-month future (Dhan master; 0 calls) */
  universe(day) {
    if (this.uni.day === day && this.uni.list.length) return this.uni;
    const list = this.cn.foStocks();
    const fut = new Map();
    for (const s of list) { const f = this.cn.futureOf(s.symbol, day); if (f) fut.set(s.symbol, f); }
    this.uni = { day, list, fut };
    return this.uni;
  }
  /** keep every stock and its future on the WebSocket (free; the feed holds the id list) */
  subscribe() {
    const F = this.feedFn();
    if (!F || typeof F.want !== 'function') return 0;
    const eq = this.uni.list.map((s) => Number(s.eqSecurityId)).filter(Number.isFinite);
    const fut = [...this.uni.fut.values()].map((f) => Number(f.securityId)).filter(Number.isFinite);
    try { if (eq.length) F.want('NSE_EQ', eq); if (fut.length) F.want('NSE_FNO', fut); } catch (e) { this._err('feed.want', e); }
    this.stats.wanted = eq.length + fut.length;
    return this.stats.wanted;
  }
  /** 20-session average volume + yesterday's futures OI from the local bhavcopy files strictly before `day` */
  refs(day) {
    const t = this.now();
    if (this.ref.day === day && t - (this.ref.checkedAt || 0) < REF_RECHECK_MS) return this.ref;
    let names = [];
    try { names = fs.readdirSync(this.bhavDir).filter((f) => /^eq-\d{8}\.csv\.gz$/.test(f)).sort(); } catch (e) { this._err('bhav dir', e); }
    const before = names.filter((f) => `${f.slice(3, 7)}-${f.slice(7, 9)}-${f.slice(9, 11)}` < day).slice(-20);
    // T236: a bhav file that lands later (bhav-daily at 20:00) is picked up without a restart
    if (this.ref.day === day && before[before.length - 1] === this.ref.files[this.ref.files.length - 1]) { this.ref.checkedAt = t; return this.ref; }
    const avg20 = new Map(), prevOi = new Map(), closes = new Map(), files = [];
    const vols = new Map();
    for (let k = 0; k < before.length; k++) {
      let lines;
      try { lines = zlib.gunzipSync(fs.readFileSync(path.join(this.bhavDir, before[k]))).toString('utf8').split('\n'); } catch (e) { this._err(`bhav ${before[k]}`, e); continue; }
      files.push(before[k]);
      const head = lines[0].trim().split(','), iS = head.indexOf('sym'), iV = head.indexOf('vol'), iO = head.indexOf('futOi'), iC = head.indexOf('close');
      for (let i = 1; i < lines.length; i++) {
        const c = lines[i].split(','); if (!c[iS]) continue;
        const v = Number(c[iV]); if (v > 0) { const a = vols.get(c[iS]) || []; a.push(v); vols.set(c[iS], a); }
        if (k === before.length - 1) {
          const oi = Number(c[iO]); if (oi > 0) prevOi.set(c[iS], oi);
          const cl = Number(c[iC]); if (iC >= 0 && cl > 0) closes.set(c[iS], cl);
        }
      }
    }
    for (const [s, a] of vols) if (a.length >= 10) avg20.set(s, a.reduce((x, y) => x + y, 0) / a.length);
    const last = files[files.length - 1];
    const lastDay = last ? `${last.slice(3, 7)}-${last.slice(7, 9)}-${last.slice(9, 11)}` : null;
    this.ref = { day, avg20, prevOi, closes, lastDay, files, checkedAt: t };
    return this.ref;
  }
  /** results board meetings within 3 sessions: symbol → { date, when } */
  results(day) {
    const key = `${day}|${Math.floor(this.now() / 60e3)}`;
    if (this._res && this._res.key === key) return this._res.map;
    const out = new Map();
    let items = [];
    for (let k = 0; k <= 7; k++) {
      const d = new Date(Date.parse(day + 'T00:00:00Z') - k * 864e5).toISOString().slice(0, 10);
      const f = path.join(this.watchDir, `${d}-watch.json`);
      if (!fs.existsSync(f)) continue;
      try { const j = readJsonSync(f, { fallback: null }); items = (j && j.items) || []; } catch (e) { this._err('results watch', e); }
      break;
    }
    const sessions = (a, b) => { let n = 0; const s = Date.parse(a + 'T00:00:00Z'), e = Date.parse(b + 'T00:00:00Z'); const step = s <= e ? 864e5 : -864e5; for (let t = s; t !== e; t += step) { const wd = new Date(t + step).getUTCDay(); if (wd !== 0 && wd !== 6) n++; } return n; };
    for (const it of items) {
      if (!it || !it.symbol || !it.meetingDate || ['POSTPONED', 'CANCELLED', 'MOVED'].includes(String(it.state || '').toUpperCase())) continue;
      const when = it.meetingDate === day ? 'today' : it.meetingDate > day ? 'next' : 'last';
      if (when !== 'today' && sessions(day, it.meetingDate) > 3) continue;
      const prev = out.get(it.symbol);
      if (!prev || when === 'today' || (when === 'next' && prev.when === 'last')) out.set(it.symbol, { date: it.meetingDate, when });
    }
    this._res = { key, map: out };
    return out;
  }
  async refreshBan(t = this.now()) {
    if (t - this.ban.at < 10 * 60e3 && this.ban.at) return this.ban;
    this.ban.at = t;
    try { const b = await this.banFn(); if (b && b.ok && Array.isArray(b.symbols)) this.ban = { at: t, set: new Set(b.symbols.map((s) => String(s).toUpperCase())), tradeDate: b.tradeDate || null }; }
    catch (e) { this._err('ban list', e); }
    return this.ban;
  }

  /** one row from memory */
  rowOf(sym, ctx) {
    const { feed, board, cards, running, ref, res, day } = ctx;
    const u = this.uni.list.find((s) => s.symbol === sym);
    const q = feed && feed.last && u ? feed.last.get(`NSE_EQ:${Number(u.eqSecurityId)}`) : null;
    const fut = this.uni.fut.get(sym);
    const fq = feed && feed.last && fut ? feed.last.get(`NSE_FNO:${Number(fut.securityId)}`) : null;
    const b = board ? board.get(sym) : null;
    const ltp = q && isNum(q.last_price) && q.last_price > 0 ? q.last_price : b && isNum(b.ltp) && b.ltp > 0 ? b.ltp : null;
    let prevClose = q && isNum(q.prevClose) && q.prevClose > 0 ? q.prevClose : q && q.ohlc && isNum(q.ohlc.close) && q.ohlc.close > 0 ? q.ohlc.close : b && isNum(b.prevClose) && b.prevClose > 0 ? b.prevClose : null;
    /* T236: a PREV_CLOSE packet received at/after 15:30 IST of this day (subscribed after the close) carries TODAY's
       close → use the bhav close of the previous trading session, or null — never today's close (chgPct 0) */
    if (q && isNum(q.prevCloseAt) && dayOf(q.prevCloseAt) === day && new Date(q.prevCloseAt + IST).toISOString().slice(11, 16) >= '15:30') {
      let prevDay = null;
      try { prevDay = require('./market-calendar').prevTradingDay(day); } catch (e) { this._err('market-calendar', e); }
      const cl = ref.closes && ref.closes.get(sym);
      prevClose = prevDay && ref.lastDay === prevDay && cl > 0 ? cl : null;
    }
    const o = q && q.ohlc ? q.ohlc : {};
    const volume = q && isNum(q.volume) && q.volume > 0 ? q.volume : null;
    const avg = ref.avg20.get(sym);
    const futOI = fq && isNum(fq.oi) && fq.oi > 0 ? fq.oi : null;
    const pOi = ref.prevOi.get(sym);
    /* ATM: nearest listed strike of the nearest NSE option expiry ≥ today */
    let atmStrike = null, atmCE = null, atmPE = null;
    if (ltp !== null) {
      const ek = `${day}|${sym}`;
      let ex = this._exp && this._exp.get(ek);
      if (!ex) {
        let exp = null;
        for (const e of this.cn.expiriesOf(sym)) { if (e < day) continue; const cs = this.cn.contractsOf(sym, e); if (cs.some((c) => c.exchange === 'NSE')) { exp = e; break; } }
        ex = { exp, ks: exp ? [...new Set(this.cn.contractsOf(sym, exp).map((c) => c.strike))] : [] };
        if (!this._exp || this._exp.day !== day) { this._exp = new Map(); this._exp.day = day; }
        this._exp.set(ek, ex);
      }
      const exp = ex.exp;
      if (exp) {
        const ks = ex.ks;
        if (ks.length) {
          atmStrike = ks.reduce((a, k) => (Math.abs(k - ltp) < Math.abs(a - ltp) ? k : a), ks[0]);
          atmCE = this.cn.formatContract({ underlying: sym, expiryDate: exp, optionType: 'CE', strike: atmStrike });
          atmPE = this.cn.formatContract({ underlying: sym, expiryDate: exp, optionType: 'PE', strike: atmStrike });
        }
      }
    }
    const stack = b && b.tf && b.tf['5'] ? emaStackOf(b.tf['5'].ema) : null;
    const sv = scoreView(cardOf(cards, sym, day), stack);
    /* null = Running Strikes scored no contract of this stock (not measured); 0 = scored, none at |runScore| ≥ 7 */
    const mine = running ? running.filter((r) => r && r.underlying === sym && isNum(r.runScore)) : [];
    const rs = mine.length ? mine.filter((r) => Math.abs(r.runScore) >= 7).length : null;
    return {
      symbol: sym, ltp, chgPct: ltp !== null && prevClose ? r2((ltp / prevClose - 1) * 100) : null,
      open: isNum(o.open) && o.open > 0 ? o.open : null, dayHigh: isNum(o.high) && o.high > 0 ? o.high : null, dayLow: isNum(o.low) && o.low > 0 ? o.low : null,
      prevClose, volume, volVsAvg20: volume !== null && avg ? r2(volume / avg) : null,
      futOI, futOiChgPct: futOI !== null && pOi ? r2(((futOI - pOi) / pOi) * 100) : null,
      atmStrike, atmCE, atmPE, scannerScore: sv.scannerScore, sign: sv.sign, side: sv.side, emaStack: stack,
      runningStrikesCount: rs, resultDate: res.get(sym) || null,
      banFlag: this.ban.set ? this.ban.set.has(sym) : null,
      info: 'INFO_ONLY',
    };
  }

  /** rebuild every row from memory; queue the fields that changed */
  build(t = this.now()) {
    const t0 = Date.now();
    const day = dayOf(t);
    this.universe(day);
    const scanner = this.scannerFn();
    const bv = scanner && typeof scanner.board === 'function' ? scanner.board() : null;
    const board = new Map(((bv && bv.rows) || []).map((r) => [r.symbol, r]));
    const ctx = { feed: this.feedFn(), board, cards: scanner && typeof scanner.cards === 'function' ? scanner.cards() : [], running: this.runningFn(),
      ref: this.refs(day), res: this.results(day), day };
    for (const s of this.uni.list) {
      const row = this.rowOf(s.symbol, ctx);
      const prev = this.rows.get(s.symbol);
      const diff = {};
      for (const k of FIELDS) if (!prev || JSON.stringify(prev[k]) !== JSON.stringify(row[k])) diff[k] = row[k];
      if (Object.keys(diff).length) {
        row.updatedAt = new Date(t).toISOString();
        this.changedAt.set(s.symbol, t);
        const p = this.pending.get(s.symbol) || {}; Object.assign(p, diff, { updatedAt: row.updatedAt }); this.pending.set(s.symbol, p);
      } else row.updatedAt = prev.updatedAt;
      this.rows.set(s.symbol, row);
    }
    for (const sym of [...this.rows.keys()]) if (!this.uni.list.some((s) => s.symbol === sym)) { this.rows.delete(sym); this.changedAt.delete(sym); }
    this.stats.builds++; this.stats.lastBuildMs = Date.now() - t0;
    return this.rows.size;
  }
  /** one batch of the changed fields (called every 500 ms → at most 2 pushes a second) */
  flush(t = this.now()) {
    if (!this.pending.size) return null;
    const rows = [...this.pending.entries()].map(([symbol, f]) => ({ symbol, ...f }));
    this.pending.clear();
    const msg = { type: 'delta', channel: 'watchlist-fo', at: new Date(t).toISOString(), ts: t, n: rows.length, rows };
    this.stats.pushes++; this.stats.pushedRows += rows.length;
    for (const fn of this.listeners) { try { fn(msg); } catch (e) { this._err('listener', e); } }
    return msg;
  }
  snapshot({ since = null } = {}) {
    const all = [...this.rows.values()];
    const rows = Number.isFinite(since) ? all.filter((r) => (this.changedAt.get(r.symbol) || 0) > since) : all;
    return { ok: true, info: 'INFO_ONLY', channel: 'watchlist-fo', ws: '/ws/watchlist-fo', universe: { source: 'Dhan instrument master NSE OPTSTK underlyings', count: this.uni.list.length, day: this.uni.day },
      refs: { bhavFiles: this.ref.files.length, lastBhav: this.ref.files[this.ref.files.length - 1] || null, banTradeDate: this.ban.tradeDate },
      since, ts: this.now(), n: rows.length, rows, dhanCalls: 0, definitions: DEFINITIONS };
  }
  start() {
    const tick = () => { try { this.build(); } catch (e) { this._err('build', e); } };
    tick(); this.subscribe(); this.refreshBan().catch((e) => this._err('ban', e));
    this._timers.push(setInterval(tick, 1000), setInterval(() => this.flush(), 500), setInterval(() => { this.subscribe(); this.refreshBan().catch((e) => this._err('ban', e)); }, 60e3));
    for (const tm of this._timers) if (tm.unref) tm.unref();
  }
  stop() { for (const tm of this._timers) clearInterval(tm); this._timers = []; }
}

const DEFINITIONS = {
  scannerScore: 'newest EMA-scanner cross card of the stock today (5-min first): round(score ÷ 10), 1..10; null = no card',
  sign: "that card's cross UP '+' / DOWN '−'; no card → emaStack UP '+' / DOWN '−' / MIXED '±'",
  side: 'card state ELIGIBLE → CALL (CE leg) / PUT (PE leg); else WAIT — INFO_ONLY, not a trade',
  emaStack: '5-min EMA 9 > 21 > 50 → UP; 9 < 21 < 50 → DOWN; else MIXED',
  volVsAvg20: 'day volume so far ÷ 20-session average day volume (bhavcopy) — a partial day during the session',
  futOiChgPct: '(live near-month futures OI − yesterday bhavcopy futures OI) ÷ yesterday × 100',
  runningStrikesCount: 'contracts of this stock in the latest Running Strikes slot with |runScore| ≥ 7; null = none of its contracts was scored',
  resultDate: 'results board meeting within 3 sessions: today / next / last',
  nulls: 'null = no data (never 0)',
};

module.exports = { WatchlistFo, emaStackOf, cardOf, scoreView, FIELDS, DEFINITIONS };
