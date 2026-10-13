'use strict';
/**
 * reaction-ladder.js — keep a results stock's ATM ± N option contracts on the WebSocket on its reaction days, re-centred
 * on the LIVE price every minute (owner order 2026-10-13: ICICIGI reaction day 15-Oct, ATM ±3, 27 OCT 2026, from 09:15).
 *
 * WHY: ema-cross's stock ladder (blast-ladder, ATM ±3) is re-centred ONCE, on the last price before the session. A results
 * gap at the open (ICICIGI: board meeting 14-Oct, results after hours → reaction 15-Oct) can move the ATM outside that
 * ladder, and then the reaction day's ATM contracts have no WebSocket candles and no option alerts.
 *
 * WHAT: config/reaction-ladder.json lists { symbol, from, to (IST days), expiry, strikesEachSide, why }. Every minute
 * 09:15–15:30 on those days: the underlying's live price (the Dhan feed packet of the stock ws-bars already routes),
 * the nearest listed strike of that expiry (Dhan master, contract-name.contractsOf) = ATM, and every CE/PE of ATM ± N
 * that ws-bars does not hold yet is registered with src 'STOCK' (same key shape as the ladder: SYM|CE|K|EXPIRY), so
 * alerts-engine's stock-option rules and the WS candles see it. It only ADDS: a contract once registered stays for the
 * day (its candles must not stop when the price moves away). Self-healing: a restart's ladder re-registration
 * (replace 'STOCK') drops added contracts; the next minute re-adds them.
 * Budget: at most (2N+1)×2 ids per re-centre (14 for ±3) under ws-bars' own 90 % WebSocket rule. No order code, no REST call.
 *
 * AUTO RULE (owner 2026-10-13, from config auto.from = 2026-10-16): every F&O stock with RESULTS today or yesterday runs
 * the same ladder automatically. Source: data/results-watch/<day>-watch.json (results-watch.js jobWatch; the newest file
 * of the last 7 days at or before the day). A stock is active on day D when its meetingDate is D (results today) or its
 * reactionSession is D (results yesterday / after hours); POSTPONED / CANCELLED / MOVED rows are skipped. Expiry = the
 * nearest NSE option expiry ≥ D in the Dhan master (BSE stock-option expiries are ignored). Only adds, never removes.
 */
const fs = require('fs');
const path = require('path');
const { readJsonSync } = require('./safe-write');
const { dataDir } = require('./data-paths');
const SKIP_STATES = new Set(['POSTPONED', 'CANCELLED', 'MOVED', 'WITHDRAWN']);

const MIN = 60e3, IST = 5.5 * 3600e3;
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const dayOf = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minOf = (ms) => Math.floor(((ms + IST) % 864e5) / MIN);

class ReactionLadder {
  constructor({ file, wsBarsFn, feedFn, contractsOf, expiriesOf, watchDir, now, timer = false, log = console } = {}) {
    this.file = file || path.join(__dirname, 'config', 'reaction-ladder.json');
    this.watchDir = watchDir || dataDir('results-watch', 'RESULTS_WATCH_DIR');
    this.expiriesOf = expiriesOf || ((u) => require('./contract-name').expiriesOf(u));
    this.wsBarsFn = wsBarsFn || (() => { try { return require('./ema-scanner/ws-bars').peek(); } catch (e) { this._err('ws-bars', e); return null; } });
    this.feedFn = feedFn || (() => { try { return require('./dhan-tick-feed').peek(); } catch (e) { this._err('feed', e); return null; } });
    this.contractsOf = contractsOf || ((u, e) => require('./contract-name').contractsOf(u, e));
    this.now = now || (() => Date.now());
    this.log = log;
    this.state = new Map();      // `${day}|${symbol}` → { atm, spot, added:Set, at, why }
    this.stats = { runs: 0, added: 0, errors: 0, lastError: null, lastRunAt: null };
    this._timer = null;
    if (timer) this._arm();
  }
  _err(where, e) { this.stats.errors++; this.stats.lastError = `${where}: ${String((e && e.message) || e).slice(0, 200)}`; if (this.stats.errors <= 5) this.log.warn(`[reaction-ladder] ${where}: ${e && e.message}`); }
  _raw() {
    try { return readJsonSync(this.file, { fallback: null }) || {}; }
    catch (e) { this._err('config', e); return {}; }
  }
  config() {
    const j = this._raw();
    return Array.isArray(j.symbols) ? j.symbols.filter((x) => x && x.symbol && /^\d{4}-\d{2}-\d{2}$/.test(x.from) && /^\d{4}-\d{2}-\d{2}$/.test(x.to) && /^\d{4}-\d{2}-\d{2}$/.test(x.expiry)) : [];
  }
  autoConfig() {
    const a = this._raw().auto;
    return a && a.enabled === true && /^\d{4}-\d{2}-\d{2}$/.test(a.from || '') ? { from: a.from, strikesEachSide: Number.isInteger(a.strikesEachSide) ? a.strikesEachSide : 3 } : null;
  }
  /** the newest results-watch file at or before `day` (≤ 7 days back) → its items, or [] */
  watchItems(day) {
    for (let k = 0; k <= 7; k++) {
      const d = new Date(Date.parse(day + 'T00:00:00Z') - k * 864e5).toISOString().slice(0, 10);
      const file = path.join(this.watchDir, `${d}-watch.json`);
      if (!fs.existsSync(file)) continue;
      try { const j = readJsonSync(file, { fallback: null }); return Array.isArray(j && j.items) ? j.items : []; }
      catch (e) { this._err(`watch ${d}`, e); return []; }
    }
    return [];
  }
  /** auto rows: F&O stocks with results today (meetingDate) or yesterday (reactionSession = today) */
  autoRows(day) {
    const a = this.autoConfig();
    if (!a || day < a.from) return [];
    const out = [], seen = new Set();
    for (const it of this.watchItems(day)) {
      const sym = String(it && it.symbol || '').toUpperCase();
      if (!sym || seen.has(sym) || SKIP_STATES.has(String(it.state || '').toUpperCase())) continue;
      if (it.meetingDate !== day && it.reactionSession !== day) continue;
      let expiry = null;
      for (const e of this.expiriesOf(sym)) { if (e < day) continue; if (this.contractsOf(sym, e).some((c) => c.exchange === 'NSE')) { expiry = e; break; } }
      if (!expiry) continue;                                 // not an NSE F&O stock (no listed option)
      seen.add(sym);
      out.push({ symbol: sym, from: day, to: day, expiry, strikesEachSide: a.strikesEachSide, auto: true,
        why: it.meetingDate === day ? `results today (board meeting ${it.meetingDate})` : `results yesterday (meeting ${it.meetingDate}, reaction ${it.reactionSession})` });
    }
    return out;
  }
  /** explicit config rows win over an auto row for the same symbol */
  active(day) {
    const rows = this.config().filter((x) => x.from <= day && day <= x.to);
    const have = new Set(rows.map((x) => String(x.symbol).toUpperCase()));
    return rows.concat(this.autoRows(day).filter((x) => !have.has(x.symbol)));
  }

  /** the live price of a stock ws-bars routes (its own Dhan feed packet) */
  spotOf(W, F, sym) {
    if (!W || !W.routes || !F || !F.last) return null;
    for (const r of W.routes.values()) {
      if (r.kind !== 'STOCK' || String(r.key).toUpperCase() !== sym) continue;
      const q = F.last.get(`${r.seg}:${r.id}`);
      if (q && isNum(q.last_price) && q.last_price > 0) return q.last_price;
    }
    return null;
  }

  /** one pass: re-centre every active symbol; returns [{symbol, atm, added}] */
  run(t = this.now()) {
    const day = dayOf(t), m = minOf(t);
    this.stats.runs++; this.stats.lastRunAt = new Date(t).toISOString();
    if (m < 9 * 60 + 15 || m > 15 * 60 + 30) return [];
    const list = this.active(day);
    if (!list.length) return [];
    const W = this.wsBarsFn(), F = this.feedFn();
    if (!W || typeof W.registerOptions !== 'function') { this._err('run', new Error('ws-bars not mounted')); return []; }
    const out = [];
    for (const x of list) {
      const sym = String(x.symbol).toUpperCase(), n = Number.isInteger(x.strikesEachSide) ? x.strikesEachSide : 3;
      const k = `${day}|${sym}`;
      let st = this.state.get(k); if (!st) { st = { atm: null, spot: null, added: new Set(), at: null, why: null }; this.state.set(k, st); }
      const spot = this.spotOf(W, F, sym);
      if (!isNum(spot)) { st.why = 'no live price for the stock yet (feed packet)'; out.push({ symbol: sym, atm: st.atm, added: 0, why: st.why }); continue; }
      const cs = this.contractsOf(sym, x.expiry);
      const strikes = [...new Set(cs.map((c) => c.strike))].sort((a, b) => a - b);
      if (!strikes.length) { st.why = `no listed ${x.expiry} option of ${sym} in the Dhan master`; out.push({ symbol: sym, atm: null, added: 0, why: st.why }); continue; }
      let i = 0; for (let j = 1; j < strikes.length; j++) if (Math.abs(strikes[j] - spot) < Math.abs(strikes[i] - spot)) i = j;
      const want = new Set(strikes.slice(Math.max(0, i - n), i + n + 1));
      const reg = [];
      for (const c of cs) {
        if (!want.has(c.strike)) continue;
        const key = `${sym}|${c.optionType}|${c.strike}|${x.expiry}`;
        const have = W.opts && W.opts.get(key);
        if (have && String(have.id) === String(c.securityId)) continue;
        reg.push({ key, seg: c.exchange === 'BSE' ? 'BSE_FNO' : 'NSE_FNO', id: Number(c.securityId), sym, type: c.optionType, strike: c.strike, expiry: x.expiry, src: 'STOCK' });
      }
      let added = 0;
      if (reg.length) {
        try { added = W.registerOptions(reg); for (const r of reg) st.added.add(r.key); this.stats.added += added; }
        catch (e) { this._err(`register ${sym}`, e); }
      }
      st.atm = strikes[i]; st.spot = spot; st.at = new Date(t).toISOString(); st.why = null;
      out.push({ symbol: sym, atm: strikes[i], spot, added });
      if (added) this.log.log(`[reaction-ladder] ${sym} ${x.expiry}: ATM ${strikes[i]} (price ${spot}) → +${added} contract(s) on the WebSocket (ATM ±${n})`);
    }
    return out;
  }
  _arm() {
    const wait = MIN - (Date.now() % MIN) + 5000;
    this._timer = setTimeout(() => { try { this.run(this.now()); } catch (e) { this._err('timer', e); } this._arm(); }, wait);
    if (this._timer.unref) this._timer.unref();
  }
  stop() { if (this._timer) clearTimeout(this._timer); this._timer = null; }
  status() {
    const day = dayOf(this.now());
    return { ok: true, day, config: this.config(), auto: this.autoConfig(), activeToday: this.active(day).map((x) => ({ symbol: x.symbol, expiry: x.expiry, auto: !!x.auto, why: x.why || null })), timer: !!this._timer,
      state: [...this.state.entries()].map(([k, v]) => ({ key: k, atm: v.atm, spot: v.spot, added: [...v.added], at: v.at, why: v.why })), stats: { ...this.stats } };
  }
}

function mount(app, opts = {}) {
  const R = new ReactionLadder({ timer: opts.timer !== false, ...opts });
  app.get('/api/reaction-ladder/status', (req, res) => res.json(R.status()));
  return R;
}

module.exports = { ReactionLadder, mount };
