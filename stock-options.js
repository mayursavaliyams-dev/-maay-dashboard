'use strict';
/**
 * stock-options — the full option-data structure for every F&O stock, with the
 * source of every number written beside it.
 *
 * WHAT THIS IS (docs/155)
 *
 * One record per stock per sweep, built from the broker's option chain for the
 * nearest expiry, plus the deltas against the previous record. Every derived
 * indicator carries `src`: which rows it came from and which formula. A number
 * with no source is not published.
 *
 * WHAT IT REFUSES
 *
 *   null is not zero.   An OI the vendor did not send stays null; a strike with
 *                       OI 0 is a real 0. Totals over an all-null side are null.
 *   no spot, no ATM.    ATM, max pain distance and skew all need the underlying
 *                       price. Without it they are null, not "nearest the middle".
 *   deltas need two.    A change is only reported when the previous record is
 *                       from the same day; the first sweep of a day has no delta.
 *
 * STORAGE
 *   data/stock-options/<date>.jsonl — one line per record, append-only.
 *   Retention is a policy, not a loop: nothing here deletes.
 */

const fs = require('fs');
const path = require('path');
const { dataPath } = require('./data-paths.js');
const stockGreeks = require('./stock-option-greeks');

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const sumOrNull = (xs) => { let a = null; for (const x of xs) if (x !== null) a = (a ?? 0) + x; return a; };
const r2 = (v) => (v === null ? null : Math.round(v * 100) / 100);
const istDate = (ms) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10);


// Membership for the observational sweep comes from the already-held, dated
// NSE eligibility snapshot. This is not a ban clearance or an order permission.
const NSE_LOTS_SOURCE = 'https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv';
const INDEX_SYMBOLS = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTYNXT50', 'NIFTYFPI', 'SENSEX', 'BANKEX']);
function resolveUniverseSnapshot(snapshot, now) {
  const base = { source: NSE_LOTS_SOURCE, day: snapshot && typeof snapshot.day === 'string' ? snapshot.day : null,
    fetchedAt: snapshot && typeof snapshot.fetchedAt === 'string' ? snapshot.fetchedAt : null,
    basis: 'HELD_NSE_ELIGIBILITY_SNAPSHOT', tradingPermission: false };
  const fail = (reason) => ({ ...base, ok: false, reason, count: 0, symbols: [] });
  if (!Number.isFinite(now)) return fail('INVALID_CLOCK');
  if (!snapshot || typeof snapshot !== 'object') return fail('NO_ELIGIBILITY_SNAPSHOT');
  if (base.day !== istDate(now)) return fail('STALE_ELIGIBILITY_SNAPSHOT');
  const at = Date.parse(base.fetchedAt);
  if (!Number.isFinite(at) || at > now || istDate(at) !== base.day) return fail('INVALID_SNAPSHOT_TIME');
  if (!snapshot.source || snapshot.source.lots !== NSE_LOTS_SOURCE) return fail('UNVERIFIED_ELIGIBILITY_SOURCE');
  const rows = snapshot.symbols;
  if (!rows || typeof rows !== 'object' || Array.isArray(rows) || ![Object.prototype, null].includes(Object.getPrototypeOf(rows))) return fail('INVALID_ELIGIBILITY_SYMBOLS');
  const symbols = [], excludedIndices = [];
  for (const [symbol, row] of Object.entries(rows)) {
    if (INDEX_SYMBOLS.has(symbol)) { excludedIndices.push(symbol); continue; }
    if (!/^[A-Z0-9][A-Z0-9&-]*$/.test(symbol) || !row || typeof row !== 'object' || Array.isArray(row)
      || !Number.isSafeInteger(row.lot) || row.lot <= 0
      || typeof row.lotMonth !== 'string' || !/^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)-\d{2}$/.test(row.lotMonth)) return fail('INVALID_ELIGIBILITY_ROW');
    // The official first listed lot month can roll forward after expiry. Keep
    // that identity; do not invent a calendar-month admission or rename rule.
    symbols.push(symbol);
  }
  if (!symbols.length) return fail('EMPTY_ELIGIBILITY_SNAPSHOT');
  symbols.sort();
  return { ...base, ok: true, reason: null, count: symbols.length, symbols, excludedIndices };
}

/* ── one chain → one record ─────────────────────────────────────────────────── */

/**
 * @param {string} symbol
 * @param {object} chain  { expiry, rows:[{ strike_price, underlying_spot_price, pcr,
 *                          call_options:{market_data, option_greeks}, put_options:{...} }] }
 *                        exactly the broker's shape, so provenance is honest
 * @param {object|null} prev  the previous record for this symbol (same day) or null
 * @param {object} ctx  { now, master } — master row from india_stock_master.json, optional
 */
function buildRecord(symbol, chain, prev, ctx = {}) {
  const now = ctx.now || Date.now();
  const rows = Array.isArray(chain && chain.rows) ? chain.rows : [];
  // Legacy StockChain responses omit source; Dhan names itself explicitly.
  // The supplied expiry may have been requested, so do not claim it is nearest.
  const chainSource = chain && chain.source;
  const expirySource = chainSource === 'dhan' ? 'dhan-chain.expiry'
    : chainSource == null || chainSource === '' || chainSource === 'upstox' ? 'upstox-contract (nearest)'
      : 'chain.expiry (source unverified)';
  const strikes = rows.map((x) => {
    const c = (x.call_options || {}).market_data || {}, p = (x.put_options || {}).market_data || {};
    const cg = (x.call_options || {}).option_greeks || {}, pg = (x.put_options || {}).option_greeks || {};
    return {
      k: num(x.strike_price),
      /* bidQty / askQty: the broker's top-of-book queue. Sent on every row and dropped
         here until 2026-09-17, when "are only buyers active?" needed it (option-flow.js). */
      /* `key`: the broker's instrument id for THIS contract, so an IV quote can name
         exactly which option it read (fo-watch quotes, docs/172). Kept in memory and in
         each IV quote; not in the daily sweep archive — a restored record reads null. */
      ce: { key: (x.call_options && x.call_options.instrument_key) || null, ltp: num(c.ltp), oi: num(c.oi), prevOi: num(c.prev_oi), vol: num(c.volume), bid: num(c.bid_price), ask: num(c.ask_price), bidQty: num(c.bid_qty), askQty: num(c.ask_qty), iv: num(cg.iv), ...stockGreeks.values(cg, chain) },
      pe: { key: (x.put_options && x.put_options.instrument_key) || null, ltp: num(p.ltp), oi: num(p.oi), prevOi: num(p.prev_oi), vol: num(p.volume), bid: num(p.bid_price), ask: num(p.ask_price), bidQty: num(p.bid_qty), askQty: num(p.ask_qty), iv: num(pg.iv), ...stockGreeks.values(pg, chain) },
    };
  }).filter((s) => s.k !== null).sort((a, b) => a.k - b.k);

  const spot = num(rows.length ? rows[0].underlying_spot_price : null);
  const ceOi = sumOrNull(strikes.map((s) => s.ce.oi)), peOi = sumOrNull(strikes.map((s) => s.pe.oi));
  const ceVol = sumOrNull(strikes.map((s) => s.ce.vol)), peVol = sumOrNull(strikes.map((s) => s.pe.vol));
  const cePrevOi = sumOrNull(strikes.map((s) => s.ce.prevOi)), pePrevOi = sumOrNull(strikes.map((s) => s.pe.prevOi));

  /* ATM = the listed strike nearest the spot. Needs the spot. */
  let atm = null;
  if (spot !== null && strikes.length) atm = strikes.reduce((b, s) => (Math.abs(s.k - spot) < Math.abs(b.k - spot) ? s : b), strikes[0]);

  /* Max pain: the strike where total intrinsic value owed to option holders is
     least. Needs OI on every strike that has one; strikes with null OI on both
     sides are skipped and counted. */
  let maxPain = null, maxPainSkipped = 0;
  if (strikes.length) {
    let best = null;
    for (const t of strikes) {
      let pain = 0, any = false;
      for (const s of strikes) {
        if (s.ce.oi === null && s.pe.oi === null) continue;
        any = true;
        if (s.ce.oi !== null && t.k > s.k) pain += (t.k - s.k) * s.ce.oi;
        if (s.pe.oi !== null && t.k < s.k) pain += (s.k - t.k) * s.pe.oi;
      }
      if (!any) { maxPainSkipped++; continue; }
      if (best === null || pain < best.pain) best = { k: t.k, pain };
    }
    maxPain = best ? best.k : null;
  }

  const ind = {
    /* the broker that actually answered, not a name frozen into the code */
    spot: { v: spot, src: `${chain && chain.source ? chain.source : 'upstox'}-chain.underlying_spot_price` },
    expiry: { v: chain && chain.expiry || null, src: expirySource },
    strikes: { v: strikes.length, src: `${chain && chain.source ? chain.source : 'upstox'}-chain rows` },
    ceOi: { v: ceOi, src: 'sum(ce.oi) over strikes with oi' }, peOi: { v: peOi, src: 'sum(pe.oi)' },
    ceVol: { v: ceVol, src: 'sum(ce.volume)' }, peVol: { v: peVol, src: 'sum(pe.volume)' },
    pcrOi: { v: (ceOi > 0 && peOi !== null) ? r2(peOi / ceOi) : null, src: 'peOi / ceOi' },
    pcrVol: { v: (ceVol > 0 && peVol !== null) ? r2(peVol / ceVol) : null, src: 'peVol / ceVol' },
    /* OI change vs the vendor's own prev_oi (yesterday's close), per side. */
    ceOiChgDay: { v: (ceOi !== null && cePrevOi !== null) ? ceOi - cePrevOi : null, src: 'sum(ce.oi) - sum(ce.prev_oi)' },
    peOiChgDay: { v: (peOi !== null && pePrevOi !== null) ? peOi - pePrevOi : null, src: 'sum(pe.oi) - sum(pe.prev_oi)' },
    atmStrike: { v: atm ? atm.k : null, src: 'strike nearest spot' },
    /* THE PREMIUM ITSELF. Everything else here describes the chain; this is the
       number a buyer pays and the only one whose movement is the trade. It was
       missing until 2026-09-16, so "the option moved" could not be said at all —
       only "open interest moved". */
    atmCeLtp: { v: atm ? atm.ce.ltp : null, src: 'atm.call_options.market_data.ltp' },
    atmPeLtp: { v: atm ? atm.pe.ltp : null, src: 'atm.put_options.market_data.ltp' },
    atmCeSpreadPct: { v: (atm && atm.ce.bid > 0 && atm.ce.ask > 0) ? r2(((atm.ce.ask - atm.ce.bid) / ((atm.ce.ask + atm.ce.bid) / 2)) * 100) : null,
                      src: '(ask - bid) / mid on the ATM call — what a round trip costs before it starts' },
    atmPeSpreadPct: { v: (atm && atm.pe.bid > 0 && atm.pe.ask > 0) ? r2(((atm.pe.ask - atm.pe.bid) / ((atm.pe.ask + atm.pe.bid) / 2)) * 100) : null,
                      src: '(ask - bid) / mid on the ATM put' },
    atmIvCe: { v: atm ? atm.ce.iv : null, src: 'atm.call_options.option_greeks.iv' },
    atmIvPe: { v: atm ? atm.pe.iv : null, src: 'atm.put_options.option_greeks.iv' },
    atmIv: { v: atm ? (atm.ce.iv !== null && atm.pe.iv !== null ? r2((atm.ce.iv + atm.pe.iv) / 2) : (atm.ce.iv ?? atm.pe.iv)) : null, src: 'mean of ATM call and put IV where both exist' },
    maxPain: { v: maxPain, src: `argmin over strikes of intrinsic value owed, ${maxPainSkipped} strike(s) skipped for null OI` },
    maxPainDistPct: { v: (maxPain !== null && spot > 0) ? r2(((maxPain - spot) / spot) * 100) : null, src: '(maxPain - spot) / spot' },
  };

  /* Premium percentage change, guarded on the ATM strike being the same contract
     in both records. Declared here so the delta block below reads as one thing. */
  const pctLtp = (k, cur, old) => {
    if (!old.ind.atmStrike || old.ind.atmStrike.v !== cur.atmStrike.v) return null;
    const a = cur[k].v, b = old.ind[k] ? old.ind[k].v : null;
    return (a !== null && b !== null && b > 0) ? r2(((a - b) / b) * 100) : null;
  };

  /* Deltas against the previous record of the same day. */
  let delta = null;
  if (prev && prev.day === istDate(now) && prev.ind) {
    const d = (k) => (ind[k].v !== null && prev.ind[k] && prev.ind[k].v !== null) ? ind[k].v - prev.ind[k].v : null;
    const pct = (k) => (ind[k].v !== null && prev.ind[k] && prev.ind[k].v > 0) ? r2(((ind[k].v - prev.ind[k].v) / prev.ind[k].v) * 100) : null;
    delta = {
      sinceMs: now - prev.at,
      ceOi: d('ceOi'), peOi: d('peOi'), ceOiPct: pct('ceOi'), peOiPct: pct('peOi'),
      ceVol: d('ceVol'), peVol: d('peVol'),
      atmIv: (ind.atmIv.v !== null && prev.ind.atmIv.v !== null) ? r2(ind.atmIv.v - prev.ind.atmIv.v) : null,
      /* Premium change, and ONLY when the ATM strike is the same in both records.
         When the spot crosses to the next strike the ATM moves with it, and
         comparing two different contracts would report a move that no holder of
         either one experienced. Different strike → null, never a number. */
      sameAtm: (ind.atmStrike.v !== null && prev.ind.atmStrike && prev.ind.atmStrike.v === ind.atmStrike.v),
      atmCeLtpPct: pctLtp('atmCeLtp', ind, prev),
      atmPeLtpPct: pctLtp('atmPeLtp', ind, prev),
      src: `this record minus the previous record ${Math.round((now - prev.at) / 60000)} min earlier`,
    };
  }

  return {
    v: 1, symbol, at: now, day: istDate(now),
    ok: strikes.length > 0,
    reason: strikes.length ? null : 'chain carried no strikes',
    ind, delta, strikes, greeksEvidence: stockGreeks.evidence(chain, now),
    /* Who is active on each side since the previous read (option-flow.js). */
    flow: require('./option-flow').assess({ strikes, ind, day: istDate(now), at: now }, prev),
    master: ctx.master ? {
      sector: ctx.master.sector ?? null, industry: ctx.master.industry ?? null,
      lot: num(ctx.master.lot_size_current), mcapCr: num(ctx.master.mcap_cr),
      avgVol22d: num(ctx.master.avg_volume_22d), annVolPct: num(ctx.master.ann_volatility_pct),
      banToday: ctx.master.fo_ban_today === 'Y', asOf: ctx.master.trade_date ?? null,
      src: 'market-data/india_stock_master.json',
    } : null,
  };
}

const flowBrief = (f) => (f ? { state: f.state, why: f.why, buyPressure: f.buyPressure ?? null, sellersNotQuoting: f.sellersNotQuoting ?? null,
  premiumChangePct: f.premiumChangePct ?? null, buySideShare: f.buySideShare ?? null, leading: f.leading ?? null } : null);

/* ── the store + the sweep ──────────────────────────────────────────────────── */

/* Appended, never reordered: every archived line carries its own `strikeCols`, so lines
   written before the quote columns existed still decode (those read null). */
const LEGACY_STRIKE_COLS = ['k', 'ceLtp', 'ceOi', 'cePrevOi', 'ceVol', 'ceIv', 'peLtp', 'peOi', 'pePrevOi', 'peVol', 'peIv',
  'ceBid', 'ceAsk', 'ceBidQty', 'ceAskQty', 'peBid', 'peAsk', 'peBidQty', 'peAskQty'];
const STRIKE_COLS = [...LEGACY_STRIKE_COLS, 'ceDelta', 'ceGamma', 'ceTheta', 'ceVega', 'peDelta', 'peGamma', 'peTheta', 'peVega'];

class StockOptionsStore {
  /**
   * @param {object} opts
   * @param {object} opts.chain      an object with `getFull(symbol)` → { ok, expiry, rows, reason }
   * @param {Map}    opts.universe   symbol → row (f===1 are swept)
   * @param {Function} [opts.getUniverseSnapshot] held dated NSE membership; no fetch
   * @param {Map}    [opts.master]   symbol → india_stock_master row
   */
  constructor(opts = {}) {
    this.chain = opts.chain;
    this.universe = opts.universe || new Map();
    this.getUniverseSnapshot = typeof opts.getUniverseSnapshot === 'function' ? opts.getUniverseSnapshot : null;
    this.master = opts.master || new Map();
    this.dir = opts.dir || dataPath('stock-options', 'STOCK_OPTIONS_DIR');
    this.perTick = Number(opts.perTick) || 15;          // symbols per 60s tick → 210 in 14 ticks
    this.now = opts.now || (() => Date.now());
    this.latest = new Map();                             // symbol → record
    /* THE FIRST GOOD RECORD OF THE DAY, kept so "how far has this option moved
       since the market opened" is answerable. `latest` alone only ever supports
       "since the previous sweep", which is 15 minutes and misses the move. */
    this.dayFirst = new Map();                           // symbol → record
    /* THE DAY, READ BY READ (docs/172). Per symbol: every good read today (time, spot,
       ATM strike, ATM call/put premium, ATM IV) and, per strike, the call and put
       premium HIGH and LOW with the time each was seen. Built live on every refresh and
       rebuilt from the day's archive at boot. A high/low here is the highest/lowest
       premium AT OUR READS (~every 14 minutes) — not the exchange's traded high/low,
       which the chain does not send; every consumer is told so. */
    this.daySeries = new Map();                          // symbol → { day, reads:[], hl: Map(k → {ce, pe}) }
    this._queue = [];
    this._stats = { sweeps: 0, records: 0, failed: 0, lastSweepStartedAt: null, lastSweepDoneAt: null, lastSweepMs: null, writeErrors: 0, lastError: null };
    this._sweepStartedAt = null;
    this._sweepMembership = null;
    this._sweepDay = null;
    this._inflight = false;
  }

  universeStatus(at = this.now()) {
    if (this.getUniverseSnapshot) {
      try { return resolveUniverseSnapshot(this.getUniverseSnapshot(), at); }
      catch (_) { return { ...resolveUniverseSnapshot(null, at), reason: 'ELIGIBILITY_PROVIDER_FAILED' }; }
    }
    // Legacy explicitly supplied universes remain unchanged for other callers.
    const symbols = [...this.universe.values()].filter((r) => r && r.f === 1).map((r) => String(r.s).toUpperCase());
    return { ok: true, symbols, count: symbols.length, basis: 'LEGACY_SUPPLIED_UNIVERSE', source: null, day: null, fetchedAt: null, reason: null, tradingPermission: false };
  }

  symbols() { return this.universeStatus().symbols; }

  /** Add one good record to its symbol's day series and per-strike high/low. */
  _track(rec) {
    if (!rec || !rec.ok || !rec.ind) return;
    const at = Number(rec.at);
    if (!Number.isFinite(at)) return;
    const day = rec.day || istDate(at);
    let s = this.daySeries.get(rec.symbol);
    if (!s || s.day !== day) { s = { day, reads: [], hl: new Map() }; this.daySeries.set(rec.symbol, s); }
    if (s.reads.length && s.reads[s.reads.length - 1].at >= at) return;   // same or older read: already counted
    const iv = (k) => (rec.ind[k] ? rec.ind[k].v : null);
    s.reads.push({ at, spot: iv('spot'), atm: iv('atmStrike'), ce: iv('atmCeLtp'), pe: iv('atmPeLtp'), atmIv: iv('atmIv'),
                   ceOi: iv('ceOi'), peOi: iv('peOi'), restored: !!rec.restored });
    for (const st of rec.strikes || []) {
      if (!st || st.k === null || st.k === undefined) continue;
      let h = s.hl.get(st.k);
      if (!h) { h = { ce: null, pe: null }; s.hl.set(st.k, h); }
      for (const side of ['ce', 'pe']) {
        const ltp = st[side] ? num(st[side].ltp) : null;
        if (ltp === null || ltp <= 0) continue;                           // 0 = not traded; never a low of 0
        /* A contract with no volume today still carries a last price — an old one.
           Seen on POWERGRID 2026-09-17: CE 230 "34.8" at 09:25 with 0 traded. Only a
           side that has traded today (cumulative volume > 0) feeds the high/low;
           unknown volume counts as not traded. */
        const vol = st[side] ? num(st[side].vol) : null;
        if (!(vol > 0)) continue;
        const cur = h[side];
        if (!cur) { h[side] = { high: ltp, highAt: at, low: ltp, lowAt: at, first: ltp, firstAt: at, last: ltp, lastAt: at, reads: 1 }; continue; }
        if (ltp > cur.high) { cur.high = ltp; cur.highAt = at; }
        if (ltp < cur.low) { cur.low = ltp; cur.lowAt = at; }
        cur.last = ltp; cur.lastAt = at; cur.reads++;
      }
    }
  }

  seriesOf(symbol) { return this.daySeries.get(String(symbol || '').toUpperCase()) || null; }

  status() {
    const { symbols, ...universe } = this.universeStatus();
    return {
      symbols: symbols.length, universe, perTick: this.perTick, queued: this._queue.length,
      have: this.latest.size, ...this._stats,
      cadenceNote: `a full sweep takes ~${Math.ceil(symbols.length / this.perTick)} ticks of 60s`,
    };
  }

  /** Called once per 60s tick inside market hours. Processes `perTick` symbols. */
  async tick() {
    if (this._inflight) return { skipped: 'inflight' };
    this._inflight = true;
    try {
      const membership = this.universeStatus();
      if (!membership.ok) {
        this._queue = []; this._sweepStartedAt = null;
        return { skipped: 'universe_unavailable', reason: membership.reason, processed: 0, remaining: 0, done: [], sweepComplete: false };
      }
      if (this.getUniverseSnapshot) {
        if (this._sweepDay !== membership.day) { this._queue = []; this._sweepStartedAt = null; }
        if (this._queue.length && [membership.day, ...membership.symbols].join('\n') !== this._sweepMembership) this._sweepStartedAt = null;
        const allowed = new Set(membership.symbols);
        const filtered = this._queue.filter((s) => allowed.has(s));
        if (filtered.length !== this._queue.length) this._sweepStartedAt = null; // interrupted, not completed
        this._queue = filtered;
      }
      if (!this._queue.length) {
        if (this._sweepStartedAt) { this._stats.lastSweepDoneAt = this.now(); this._stats.lastSweepMs = this._stats.lastSweepDoneAt - this._sweepStartedAt; this._stats.sweeps++; }
        this._queue = membership.symbols.slice();
        this._sweepMembership = [membership.day, ...membership.symbols].join('\n');
        this._sweepDay = membership.day;
        this._sweepStartedAt = this.now(); this._stats.lastSweepStartedAt = this._sweepStartedAt;
      }
      const batch = this._queue.splice(0, this.perTick);
      const done = [];
      for (const sym of batch) {
        if (this.getUniverseSnapshot) {
          const current = this.universeStatus();
          if (!current.ok || current.day !== this._sweepDay) {
            this._queue = []; this._sweepStartedAt = null;
            return { skipped: 'universe_unavailable', reason: current.ok ? 'ELIGIBILITY_DAY_CHANGED' : current.reason, processed: done.length, remaining: 0, done, sweepComplete: false };
          }
          if ([current.day, ...current.symbols].join('\n') !== this._sweepMembership) this._sweepStartedAt = null;
          if (!current.symbols.includes(sym)) continue;
        }
        const rec = await this.refresh(sym);
        done.push({ symbol: sym, ok: rec.ok, reason: rec.reason || null });
      }
      // The final awaited request can cross midnight too. Never tell the caller
      // to run quote/moment assessment for an interrupted membership sweep.
      if (this.getUniverseSnapshot) {
        const current = this.universeStatus();
        if (!current.ok || current.day !== this._sweepDay) {
          this._queue = []; this._sweepStartedAt = null;
          return { skipped: 'universe_unavailable', reason: current.ok ? 'ELIGIBILITY_DAY_CHANGED' : current.reason, processed: done.length, remaining: 0, done, sweepComplete: false };
        }
        if ([current.day, ...current.symbols].join('\n') !== this._sweepMembership) this._sweepStartedAt = null;
      }
      return { processed: done.length, remaining: this._queue.length, done,
        sweepComplete: this._queue.length === 0 && this._sweepStartedAt !== null };
    } finally { this._inflight = false; }
  }

  async refresh(symbol) {
    const sym = String(symbol || '').toUpperCase();
    const now = this.now();
    let full;
    try { full = await this.chain.getFull(sym); }
    catch (e) { full = { ok: false, reason: 'THREW', detail: e.message, rows: [] }; }
    if (!full || !full.ok) {
      this._stats.failed++;
      const rec = { v: 1, symbol: sym, at: now, day: istDate(now), ok: false, reason: full ? full.reason : 'NO_RESULT', detail: full ? full.detail : null, ind: null, delta: null, strikes: [] };
      /* A failed refresh does NOT replace the last good record; it is recorded beside it. */
      const prev = this.latest.get(sym);
      this.latest.set(sym, prev && prev.ok ? { ...prev, lastAttemptAt: now, lastAttemptFailed: rec.reason } : rec);
      return rec;
    }
    const rec = buildRecord(sym, full, this.latest.get(sym) || null, { now, master: this.master.get(sym) || null });
    this.latest.set(sym, rec);
    this._track(rec);
    const first = this.dayFirst.get(sym);
    if (rec.ok && (!first || first.day !== rec.day)) this.dayFirst.set(sym, rec);
    this._stats.records++;
    this._append(rec);
    return rec;
  }

  /**
   * Rebuild `latest` and `dayFirst` from TODAY's archive, once, at boot.
   *
   * WHY. Both maps lived only in memory. Measured 2026-09-17 after three restarts:
   * the 210-stock table was empty for ~14 minutes after each, and POWERGRID's ATM
   * call read "since open -3.95%" and "since last sweep -3.95%" — identical,
   * because the "first record of the day" was the first one AFTER the restart,
   * not the 09:15 one. A restart silently redefined "open".
   *
   * The disk line is compact (strikes as arrays in STRIKE_COLS order, no master,
   * Greek columns appended after the legacy quote columns), so a restored record carries every `ind` value
   * exactly as swept; absent named columns stay null, never guessed, and
   * `restored: true`. Only ok records are restored; a bad line is counted.
   */
  restoreToday() {
    const now = this.now();
    const file = path.join(this.dir, `${istDate(now)}.jsonl`);
    const out = { file, lines: 0, restored: 0, symbols: 0, badLines: 0, skippedNotOk: 0 };
    if (!fs.existsSync(file)) return { ...out, note: 'no archive for today yet' };
    const cols = LEGACY_STRIKE_COLS;

    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      if (!line) continue;
      out.lines++;
      let r; try { r = JSON.parse(line); } catch (_) { out.badLines++; continue; }
      if (!r || !r.symbol || !r.ok) { out.skippedNotOk++; continue; }
      const sc = Array.isArray(r.strikeCols) ? r.strikeCols : cols;
      const at = (arr, name) => { const i = sc.indexOf(name); return i < 0 ? null : num(arr[i]); };
      const greekAt = (arr, side) => Object.fromEntries(stockGreeks.FIELDS.map(k => { const i = sc.indexOf(side + k[0].toUpperCase() + k.slice(1)); return [k, i < 0 ? null : stockGreeks.number(arr[i])]; }));
      const rec = {
        ...r, strikeCols: undefined, restored: true,
        strikes: (r.strikes || []).map((a) => Array.isArray(a) ? {
          k: at(a, 'k'),
          ce: { key: null, ltp: at(a, 'ceLtp'), oi: at(a, 'ceOi'), prevOi: at(a, 'cePrevOi'), vol: at(a, 'ceVol'), bid: at(a, 'ceBid'), ask: at(a, 'ceAsk'), bidQty: at(a, 'ceBidQty'), askQty: at(a, 'ceAskQty'), iv: at(a, 'ceIv'), ...greekAt(a, 'ce') },
          pe: { key: null, ltp: at(a, 'peLtp'), oi: at(a, 'peOi'), prevOi: at(a, 'pePrevOi'), vol: at(a, 'peVol'), bid: at(a, 'peBid'), ask: at(a, 'peAsk'), bidQty: at(a, 'peBidQty'), askQty: at(a, 'peAskQty'), iv: at(a, 'peIv'), ...greekAt(a, 'pe') },
        } : a),
        master: this.master.get(r.symbol) ? buildRecord(r.symbol, { rows: [] }, null, { now, master: this.master.get(r.symbol) }).master : null,
      };
      if (!this.dayFirst.has(r.symbol)) this.dayFirst.set(r.symbol, rec);
      this._track(rec);
      const cur = this.latest.get(r.symbol);
      if (!cur || (Number(cur.at) || 0) <= (Number(rec.at) || 0)) this.latest.set(r.symbol, rec);
      out.restored++;
    }

    out.symbols = this.latest.size;
    this._stats.restored = { at: now, lines: out.lines, symbols: out.symbols, badLines: out.badLines };
    return out;
  }

  _append(rec) {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      /* Compact on disk. Measured 2026-09-15: full objects were ~7 KB a record,
         which is ~37 MB a day across 210 symbols at 15-minute sweeps. Strikes are
         written as arrays in a fixed column order (STRIKE_COLS), master is not
         written (it is a lookup), and the in-memory record keeps the full shape. */
      const line = JSON.stringify({ ...rec, master: undefined, strikeCols: STRIKE_COLS,
        /* the flow's per-strike detail is derivable from the strikes; only its verdicts are kept */
        flow: rec.flow ? { sinceMin: rec.flow.sinceMin, ce: flowBrief(rec.flow.ce), pe: flowBrief(rec.flow.pe) } : undefined,
        strikes: rec.strikes.map((s) => [s.k, s.ce.ltp, s.ce.oi, s.ce.prevOi, s.ce.vol, s.ce.iv, s.pe.ltp, s.pe.oi, s.pe.prevOi, s.pe.vol, s.pe.iv,
          s.ce.bid, s.ce.ask, s.ce.bidQty ?? null, s.ce.askQty ?? null, s.pe.bid, s.pe.ask, s.pe.bidQty ?? null, s.pe.askQty ?? null,
          s.ce.delta ?? null, s.ce.gamma ?? null, s.ce.theta ?? null, s.ce.vega ?? null, s.pe.delta ?? null, s.pe.gamma ?? null, s.pe.theta ?? null, s.pe.vega ?? null]) });
      fs.appendFileSync(path.join(this.dir, `${rec.day}.jsonl`), line + '\n');
    } catch (e) { this._stats.writeErrors++; this._stats.lastError = e.message; }
  }
}

module.exports = { buildRecord, StockOptionsStore, STRIKE_COLS, num, sumOrNull, istDate, resolveUniverseSnapshot };
