'use strict';
/* ═══════════════════════════════════════════════════════════════════════════
   collect-depth-oi-iv — 5-level depth snapshots, per-contract 1-min OI and
   per-contract BSM implied volatility, from the ONE Dhan WebSocket feed.
                                         (T152, owner order 2026-10-13 item 3)

   SCOPE (to stay inside Dhan's limits): ONLY the A8 liquid-25 stocks
   (reports/a8-liquid25-list.md, frozen + hash-checked), the 5 indices and the
   option ladders the bot ALREADY streams for them (ws-bars: index ladder
   NIFTY / BANKNIFTY / SENSEX ATM ±10, ema-cross stock ladder ATM ±3).
   Nothing new is subscribed. The 25 stocks switch from QUOTE (RequestCode 17)
   to FULL (21) mode for their book (dhan-tick-feed setFull) — same instrument
   count. Option legs are FULL already; an index has no book.

   WHAT IS WRITTEN
     data/ticks/<day>/depth-<SEG>-<HH>.jsonl.gz  (tick-archive machinery: bounded
       queue, flush ≤ 5 s, gzip per segment-hour, never appended, writer lock)
       row { t exchange ms (LTT), r receive ms, id, b: [[price, qty, orders] ×≤5],
             a: [[price, qty, orders] ×≤5] } — only books that passed the feed's
       own sanity check (q.depthOk); a level with no price is left out (never 0).
       THROTTLE: ≤ 1 row per instrument per 1-s bucket of receive time — the LAST
       book of the bucket (its end state), skipped when identical to the last
       stored book (counted: same / superseded).
     data/ticks/<day>/depth-manifest.json
     <ws-bars dir>/<day>-oi-iv-1m.jsonl.gz  (data/ema-scanner/ws-bars, lock holder)
       one line per minute { t, m, tf: 1, oi: { key: [open, close, packets] },
       iv: { key: [ivPct, optionPrice, spot] }, ivFail: { key: reason },
       ivSource: 'bsm', flag: 'ESTIMATED', r, q } — keys = ws-bars option keys.

   IV (ESTIMATED): Black-Scholes-Merton on the LAST TRADE of each traded minute
   (exchange-time minute, like ws-bars); spot = the underlying's newest tick at
   the moment the option traded; r = config iv.r (6.5 %, an ASSUMPTION —
   THE-ONE-DOCUMENT F3); q = 0; T = contract expiry date 15:30 IST (the
   instrument-registry close rule) − trade time, / 365 days. A failure is
   COUNTED by reason and no IV is written: noSpot, staleSpot, noExpiry, expired,
   priceTooSmall, belowIntrinsic, aboveMax, volBelowMin, volAboveMax, lowVega,
   noConvergence. Untraded minutes are not attempted (no price to invert).

   OFF THE LIVE PATH: the feed calls tap() synchronously inside its packet loop.
   tap() does one Map lookup (out-of-scope packets stop there), copies a few
   numbers, and at most hands one small row to a bounded queue. No solve, no
   stringify, no I/O there; it never throws (try/catch, counted). The IV solve
   runs in the minute job; writes are async (zlib + fs.promises).

   No order code. No broker call. Paper and live are irrelevant: it records.
   ═══════════════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { readJsonSync } = require('./safe-write');
const TA = require('./tick-archive');

const IST_MS = 330 * 60e3;
const MIN = 60e3;
const YEAR_MS = 365 * 86400e3;
const EXPIRY_CLOSE_MIN = 15 * 60 + 30;          // instrument-registry.js: "Contracts stop trading at 15:30 IST on expiry day."
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const istDay = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const istHHMM = (ms) => new Date(ms + IST_MS).toISOString().slice(11, 16);
const DEFAULT_CONFIG = path.join(__dirname, 'config', 'collect.json');
const configFile = () => process.env.COLLECT_CONFIG || DEFAULT_CONFIG;
const FAIL_REASONS = Object.freeze(['noSpot', 'staleSpot', 'noExpiry', 'expired', 'badInput', 'priceTooSmall', 'belowIntrinsic', 'aboveMax',
  'volBelowMin', 'volAboveMax', 'lowVega', 'noConvergence']);

/* ── config: every key required, unknown keys refused (like option-config) ── */
const bool = (v) => typeof v === 'boolean';
const numIn = (lo, hi) => (v) => isNum(v) && v >= lo && v <= hi;
const intIn = (lo, hi) => (v) => Number.isInteger(v) && v >= lo && v <= hi;
const strArr = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x.length > 0);
const SCHEMA = Object.freeze({
  enabled: bool,
  'depth.enabled': bool, 'depth.minIntervalMs': intIn(250, 60000), 'depth.fullModeStocks': bool,
  'oi.enabled': bool,
  'iv.enabled': bool, 'iv.r': numIn(0, 0.2), 'iv.q': (v) => v === 0, 'iv.maxSpotAgeSec': intIn(1, 300), 'iv.minPrice': numIn(0, 100),
  'iv.volMin': numIn(0.001, 1), 'iv.volMax': numIn(0.5, 20), 'iv.tickSize': numIn(0.01, 1), 'iv.minVegaTicks': numIn(0, 100),
  'scope.indices': strArr, 'scope.stocks': strArr, 'scope.stocksFile': (v) => typeof v === 'string', 'scope.stocksSha256': (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v),
  'minute.graceMs': intIn(0, 30000), 'minute.write': bool,
  'limits.maxDepthQueue': intIn(100, 2000000), 'limits.maxReady': intIn(100, 2000000),
});
function flatten(o, pre = '', out = {}) {
  for (const [k, v] of Object.entries(o || {})) {
    if (k.startsWith('_')) continue;                                  // comments
    const p = pre ? `${pre}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, p, out); else out[p] = v;
  }
  return out;
}
/** → { ok, cfg, errors[], warnings[], file } — never throws */
function loadConfig(file = configFile(), { root = __dirname } = {}) {
  const errors = [], warnings = [];
  let raw = null;
  try { raw = readJsonSync(file, { fallback: null }); } catch (e) { errors.push(`${file}: ${e.message}`); }
  if (!raw && !errors.length) errors.push(`${file} not found`);
  if (errors.length) return { ok: false, cfg: null, errors, warnings, file };
  const flat = flatten(raw);
  for (const k of Object.keys(flat)) if (!SCHEMA[k]) errors.push(`unknown key ${k}`);
  for (const [k, test] of Object.entries(SCHEMA)) if (!(k in flat)) errors.push(`missing key ${k}`); else if (!test(flat[k])) errors.push(`bad value for ${k}: ${JSON.stringify(flat[k])}`);
  if (!errors.length && raw.iv.volMin >= raw.iv.volMax) errors.push('iv.volMin must be below iv.volMax');
  if (!errors.length) {
    /* the frozen A8 list: same hash rule as tools/a8-liquid25.js recut (canonical = {rule, window, excludedBadScale, list}) */
    const f = path.isAbsolute(raw.scope.stocksFile) ? raw.scope.stocksFile : path.join(root, raw.scope.stocksFile);
    let F = null;
    try { F = readJsonSync(f, { fallback: null }); } catch (e) { errors.push(`A8 list ${raw.scope.stocksFile}: ${e.message}`); }
    if (F) {
      const canon = JSON.stringify({ rule: F.rule, window: F.window, excludedBadScale: F.excludedBadScale, list: F.list });
      const h = crypto.createHash('sha256').update(canon).digest('hex');
      if (h !== raw.scope.stocksSha256 || F.sha256 !== raw.scope.stocksSha256) errors.push(`A8 list hash ${h.slice(0, 12)}… differs from the frozen ${raw.scope.stocksSha256.slice(0, 12)}… — refusing (the list changed after freezing)`);
      else if (JSON.stringify(F.list) !== JSON.stringify(raw.scope.stocks)) errors.push('scope.stocks differs from the frozen A8 list — refusing');
    } else if (!errors.length) warnings.push(`${raw.scope.stocksFile} not found — using the config's copy of the A8 list (not hash-checked)`);
  }
  return { ok: !errors.length, cfg: errors.length ? null : raw, errors, warnings, file };
}

/* ════════════════ Black-Scholes-Merton (pure) ════════════════ */
/* The Abramowitz & Stegun 7.1.26 erf used by iv-oi-ema.js has |error| < 1.5e-7 — too coarse for a price → IV → price
   round trip at 1e-6 on a ₹25,000 underlying. This is Hart's double-precision cumulative normal as given by
   G. West (2005), "Better approximations to cumulative normal functions" (|error| ~1e-14; checked in the test). */
function normCdf(x) {
  const z = Math.abs(x);
  let c;
  if (z > 37) c = 0;
  else {
    const e = Math.exp(-z * z / 2);
    if (z < 7.07106781186547) {
      let n = 3.52624965998911e-2 * z + 0.700383064443688; n = n * z + 6.37396220353165; n = n * z + 33.912866078383; n = n * z + 112.079291497871; n = n * z + 221.213596169931; n = n * z + 220.206867912376;
      let d = 8.83883476483184e-2 * z + 1.75566716318264; d = d * z + 16.064177579207; d = d * z + 86.7807322029461; d = d * z + 296.564248779674; d = d * z + 637.333633378831; d = d * z + 793.826512519948; d = d * z + 440.413735824752;
      c = e * n / d;
    } else {
      let d = z + 0.65; d = z + 4 / d; d = z + 3 / d; d = z + 2 / d; d = z + 1 / d;
      c = e / d / 2.506628274631;
    }
  }
  return x > 0 ? 1 - c : c;
}
const normPdf = (x) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
/** BSM price of a European CE / PE. sigma and r, q are decimals a year; T in years (> 0). */
function bsmPrice({ S, K, T, r = 0, q = 0, sigma, type }) {
  const sq = sigma * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + sigma * sigma / 2) * T) / sq, d2 = d1 - sq;
  const dfr = Math.exp(-r * T), dfq = Math.exp(-q * T);
  return type === 'CE' ? S * dfq * normCdf(d1) - K * dfr * normCdf(d2) : K * dfr * normCdf(-d2) - S * dfq * normCdf(-d1);
}
/** dPrice / dSigma (per 1.00 of sigma) */
function bsmVega({ S, K, T, r = 0, q = 0, sigma }) {
  const sq = sigma * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + sigma * sigma / 2) * T) / sq;
  return S * Math.exp(-q * T) * normPdf(d1) * Math.sqrt(T);
}
/**
 * Implied volatility from a price. → { ok: true, iv (decimal), iters, vega } | { ok: false, reason }
 * Never returns a number it did not solve for: every refusal has a reason from FAIL_REASONS.
 */
function impliedVol({ price, S, K, T, r = 0, q = 0, type }, o = {}) {
  const volMin = o.volMin ?? 0.01, volMax = o.volMax ?? 5, tick = o.tickSize ?? 0.05, minVegaTicks = o.minVegaTicks ?? 1, minPrice = o.minPrice ?? 0;
  if (!(S > 0) || !(K > 0) || !isNum(price) || (type !== 'CE' && type !== 'PE') || !isNum(T)) return { ok: false, reason: 'badInput' };
  if (!(T > 0)) return { ok: false, reason: 'expired' };
  if (!(price > 0) || price < minPrice) return { ok: false, reason: 'priceTooSmall' };
  const dfr = Math.exp(-r * T), dfq = Math.exp(-q * T);
  const lower = type === 'CE' ? Math.max(0, S * dfq - K * dfr) : Math.max(0, K * dfr - S * dfq);
  const upper = type === 'CE' ? S * dfq : K * dfr;
  if (price <= lower) return { ok: false, reason: 'belowIntrinsic' };
  if (price >= upper) return { ok: false, reason: 'aboveMax' };
  const f = (s) => bsmPrice({ S, K, T, r, q, sigma: s, type }) - price;
  if (f(volMin) > 0) return { ok: false, reason: 'volBelowMin' };
  if (f(volMax) < 0) return { ok: false, reason: 'volAboveMax' };
  let lo = volMin, hi = volMax;
  /* start: Brenner-Subrahmanyam ATM guess, clamped into the bracket */
  let s = Math.min(hi * 0.99, Math.max(lo * 1.01, Math.sqrt(2 * Math.PI / T) * price / S));
  if (!isNum(s)) s = 0.3;
  let iters = 0, done = false;
  for (; iters < 100; iters++) {
    const fx = f(s);
    if (Math.abs(fx) < 1e-10 * Math.max(1, price)) { done = true; break; }
    if (fx > 0) hi = s; else lo = s;
    const v = bsmVega({ S, K, T, r, q, sigma: s });
    let n = v > 1e-12 ? s - fx / v : NaN;
    if (!(n > lo && n < hi)) n = (lo + hi) / 2;                       // Newton left the bracket: bisect
    if (hi - lo < 1e-12) { s = n; done = true; break; }
    s = n;
  }
  if (!done) return { ok: false, reason: 'noConvergence' };
  const vega = bsmVega({ S, K, T, r, q, sigma: s });
  /* identifiability: a price is quoted in ticks — when one vol point moves it by less than minVegaTicks ticks, the IV of a
     deep ITM / OTM contract is not determined by its price (any IV within ±1 pt prints the same price) */
  if (vega * 0.01 < minVegaTicks * tick) return { ok: false, reason: 'lowVega' };
  return { ok: true, iv: s, iters, vega };
}
/** years from ms to the expiry date's 15:30 IST close (the registry's close rule); null when the expiry is unknown */
function yearsToExpiry(ms, expiry) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(expiry || '')) || !isNum(ms)) return null;
  const close = Date.parse(`${expiry}T00:00:00Z`) + EXPIRY_CLOSE_MIN * 60e3 - IST_MS;
  return (close - ms) / YEAR_MS;
}

/* ════════════════ the depth archive: TickArchive's machinery, its own file family ════════════════ */
const DEPTH_ROW_FORMAT = '{t exchange ms (LTT), r receive ms, id, b: [[price, qty, orders] ×≤5 best first], a: [[price, qty, orders] ×≤5]} — ≤ 1 row per instrument per 1-s receive bucket (its last book); a level without a price is left out, never 0';
class DepthArchive extends TA.TickArchive {
  constructor(opts = {}) {
    super({ maxQueue: 100000, ...opts, prefix: 'depth-', manifestName: 'depth-manifest.json', rowFormat: DEPTH_ROW_FORMAT, dedupe: false });
  }
  /** one ready row { k, r, t, b, a } — the same bounded / counted path as TickArchive.push, never throws */
  pushRow(k, row) {
    this.c.hooked++;
    if (!this.enabled) return false;
    if (this.writer === null) this._decideWriter();
    if (!this.writer) { this.c.notWriter++; return false; }
    if (this.disk.floor) { this.c.drops.diskFloor++; return false; }
    if (this.queue.length >= this.maxQueue) { this.c.drops.queueFull++; return false; }
    row.k = k;
    this.queue.push(row);
    this.c.queued++;
    if (this.useTimer && !this._flushTimer) this._arm();
    return true;
  }
  _line(row) {
    return `{"t":${row.t === null || row.t === undefined ? 'null' : row.t},"r":${row.r},"id":${row.id},"b":${JSON.stringify(row.b)},"a":${JSON.stringify(row.a)}}\n`;
  }
}
const levels = (side) => {
  const out = [];
  for (const L of side || []) if (L && L.price > 0) out.push([L.price, isNum(L.quantity) ? L.quantity : null, isNum(L.orders) ? L.orders : null]);
  return out;
};
const sameLevels = (x, y) => {
  if (!x || x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i][0] !== y[i][0] || x[i][1] !== y[i][1] || x[i][2] !== y[i][2]) return false;
  return true;
};

/* ════════════════ the collector ════════════════ */
class Collector {
  constructor({ cfg, now, archive, wsBars, estimate, timer = true, log, registry } = {}) {
    this.cfg = cfg;
    this.now = now || (() => Date.now());
    this.enabled = !!(cfg && cfg.enabled);
    this.disabledWhy = cfg ? (cfg.enabled ? null : 'config/collect.json enabled:false') : 'no valid config';
    this.configErrors = []; this.configWarnings = [];
    this.archive = archive !== undefined ? archive : (cfg ? new DepthArchive({ maxQueue: cfg.limits.maxDepthQueue }) : null);
    this.wsBarsFn = wsBars || (() => { try { return require('./ema-scanner/ws-bars').peek(); } catch (e) { this._err('ws-bars', e); return null; } });
    this.estimateFn = estimate || null;
    this.registry = registry !== undefined ? registry : (() => { try { return require('./instrument-registry'); } catch (e) { this._err('instrument-registry', e); return null; } })();
    this.useTimer = timer;
    this.log = log || ((m) => console.warn(m));
    this.feed = null;
    this.scope = new Map();          // 'SEG:id' → entry
    this.ready = [];                 // closed minute records waiting for the minute job
    this.closedThrough = -Infinity;  // minutes < this are closed (late trades for them are counted, not applied)
    this.day = null;
    this.series = new Map();         // option key → [{ t, oi: [o, c, n] | null, iv: [ivPct, px, spot] | null, fail }]
    this.scopeInfo = { at: null, stocks: { wanted: 0, found: 0, missing: [] }, indices: { wanted: 0, found: 0, missing: [] }, options: { total: 0, bySrc: {} }, depthInstruments: 0, why: 'not built yet' };
    this.full = { asked: 0, added: 0, resubscribed: 0, refused: 0 };
    this.c = { packets: 0, depthSeen: 0, depthStored: 0, depthSame: 0, depthSuperseded: 0, depthNotQueued: 0, oiMinutes: 0, ivAttempts: 0, ivMinutes: 0, lateTrades: 0, noLtt: 0,
               fail: Object.fromEntries(FAIL_REASONS.map((k) => [k, 0])), drops: { ready: 0 }, expiryCheck: { match: 0, mismatch: 0, unknown: 0 }, minuteJobs: 0, minuteMsMax: 0,
               minuteLines: 0, minuteBytes: 0, minuteWriteErrors: 0, tapErrors: 0 };
    this.today = null;               // { day, oiMinutes, ivMinutes, fail, minuteBytes, firstAt, lastAt }
    this.errors = 0; this.lastError = null;
    this._writeChain = Promise.resolve();
    this._sweepTimer = null; this._minuteTimer = null;
    this.tap = (k, q) => { try { this.onPacket(k, q); } catch (e) { this.c.tapErrors++; this._err('tap', e); } };
  }

  _err(where, e) { this.errors++; this.lastError = { where, msg: String((e && e.message) || e).slice(0, 200), at: new Date(this.now()).toISOString() }; }
  _today(t) {
    const day = istDay(t);
    if (!this.today || this.today.day !== day) this.today = { day, oiMinutes: 0, ivMinutes: 0, ivAttempts: 0, fail: Object.fromEntries(FAIL_REASONS.map((k) => [k, 0])), minuteBytes: 0, minuteLines: 0, firstAt: null, lastAt: null };
    return this.today;
  }

  /* ── scope: rebuilt from ws-bars (what the bot already streams), filtered to the A8 stocks + the 5 indices ── */
  refreshScope(t = this.now()) {
    const W = this.wsBarsFn();
    if (!W || !W.routes || !W.opts) { this.scopeInfo.why = 'ws-bars router not created yet (the EMA scanner creates it)'; return this.scopeInfo; }
    const stocks = new Set(this.cfg.scope.stocks.map((s) => s.toUpperCase())), indices = new Set(this.cfg.scope.indices.map((s) => s.toUpperCase()));
    const next = new Map(), bySym = new Map(), foundS = new Set(), foundI = new Set(), bySrc = {};
    for (const r of W.routes.values()) {
      if (r.kind === 'OPTION') continue;
      const sym = String(r.key || '').toUpperCase();
      const isStock = r.kind === 'STOCK' && stocks.has(sym), isIndex = r.kind === 'INDEX' && indices.has(sym);
      if (!isStock && !isIndex) continue;
      const k = `${r.seg}:${r.id}`;
      const e = this.scope.get(k) || { k, seg: r.seg, id: r.id, kind: r.kind, sym, spot: null, spotR: null, dLast: null, pend: null, pSec: null };
      e.depth = isStock;                                             // an index has no book
      next.set(k, e); bySym.set(sym, e);
      (isStock ? foundS : foundI).add(sym);
    }
    for (const o of W.opts.values()) {
      const m = o.meta || {};
      const sym = String(m.sym || '').toUpperCase();
      const inScope = (m.src === 'INDEX' && indices.has(sym)) || (m.src === 'STOCK' && stocks.has(sym));
      if (!inScope) continue;
      const k = `${o.seg}:${o.id}`;
      let e = this.scope.get(k);
      if (!e || e.key !== o.key) e = { k, seg: o.seg, id: o.id, kind: 'OPTION', key: o.key, sym, dLast: null, pend: null, pSec: null, oiM: null, oiO: null, oiC: null, oiN: 0, lastVol: null, trM: null, px: null, tx: null, tr: null, sp: null, spR: null };
      e.type = m.type; e.strike = Number(m.strike); e.expiry = m.expiry || null; e.src = m.src; e.depth = true;
      next.set(k, e);
      bySrc[m.src] = (bySrc[m.src] || 0) + 1;
    }
    for (const e of next.values()) if (e.kind === 'OPTION') e.under = bySym.get(e.sym) || null;
    this.scope = next;
    const depthN = [...next.values()].filter((e) => e.depth).length;
    this.scopeInfo = { at: new Date(t).toISOString(), why: null,
      stocks: { wanted: stocks.size, found: foundS.size, missing: [...stocks].filter((s) => !foundS.has(s)) },
      indices: { wanted: indices.size, found: foundI.size, missing: [...indices].filter((s) => !foundI.has(s)) },
      options: { total: Object.values(bySrc).reduce((a, b) => a + b, 0), bySrc, withoutUnderlying: [...next.values()].filter((e) => e.kind === 'OPTION' && !e.under).length },
      depthInstruments: depthN };
    /* the 25 stocks: FULL mode for their book (same instrument count; the feed only re-sends the mode) */
    if (this.cfg.depth.enabled && this.cfg.depth.fullModeStocks && this.feed && typeof this.feed.setFull === 'function') {
      const bySeg = new Map();
      for (const e of next.values()) if (e.kind === 'STOCK') { if (!bySeg.has(e.seg)) bySeg.set(e.seg, []); bySeg.get(e.seg).push(e.id); }
      for (const [seg, ids] of bySeg) {
        try { const r = this.feed.setFull(seg, ids); this.full.asked = ids.length; this.full.added += r.added; this.full.resubscribed += r.resubscribed; this.full.refused += r.refused; }
        catch (e) { this._err('setFull', e); }
      }
    }
    return this.scopeInfo;
  }

  /* ── the live path (synchronous, inside the feed's packet loop) ── */
  onPacket(k, q) {
    if (!this.enabled) return;
    const e = this.scope.get(k);
    if (!e) return;
    this.c.packets++;
    const r = isNum(q.at) ? q.at : this.now();
    if (e.kind !== 'OPTION') { if (q.last_price > 0) { e.spot = q.last_price; e.spotR = r; } }
    if (e.depth && this.cfg.depth.enabled && q.depthOk && q.depth) {
      this.c.depthSeen++;
      const sec = Math.floor(r / this.cfg.depth.minIntervalMs);
      if (e.pend && e.pSec !== sec) this._emitDepth(e);               // the previous bucket's last book
      else if (e.pend) this.c.depthSuperseded++;
      e.pend = { depth: q.depth, ltt: q.ltt, r }; e.pSec = sec;      // q.depth is a fresh object per packet (the feed's parser)
    }
    if (e.kind !== 'OPTION') return;
    if (this.cfg.oi.enabled && isNum(q.oi)) {
      const m = Math.floor(r / MIN) * MIN;
      if (e.oiM !== m) {
        if (e.oiM !== null) this._ready({ kind: 'oi', e, m: e.oiM, o: e.oiO, c: e.oiC, n: e.oiN });
        e.oiM = m; e.oiO = q.oi; e.oiC = q.oi; e.oiN = 1;
      } else { e.oiC = q.oi; e.oiN++; }
    }
    if (this.cfg.iv.enabled && isNum(q.volume)) {
      if (e.lastVol === null || q.volume < e.lastVol) { e.lastVol = q.volume; return; }   // first packet = baseline, never a trade
      if (q.volume === e.lastVol) return;                                                 // a book-only packet: no trade
      e.lastVol = q.volume;
      const tx = TA.lttMs(q.ltt, r);
      if (tx === null) { this.c.noLtt++; return; }
      const m = Math.floor(tx / MIN) * MIN;
      if (m < this.closedThrough || (e.trM !== null && m < e.trM)) { this.c.lateTrades++; return; }
      if (e.trM !== null && m !== e.trM) this._ready({ kind: 'tr', e, m: e.trM, px: e.px, tx: e.tx, tr: e.tr, sp: e.sp, spR: e.spR });
      const u = e.under;
      e.trM = m; e.px = q.last_price; e.tx = tx; e.tr = r; e.sp = u ? u.spot : null; e.spR = u ? u.spotR : null;
    }
  }
  _ready(rec) { if (this.ready.length >= this.cfg.limits.maxReady) { this.c.drops.ready++; return; } this.ready.push(rec); }
  _emitDepth(e) {
    const p = e.pend; e.pend = null; e.pSec = null;
    if (!p) return;
    const b = levels(p.depth.buy), a = levels(p.depth.sell);
    if (e.dLast && sameLevels(e.dLast.b, b) && sameLevels(e.dLast.a, a)) { this.c.depthSame++; return; }
    e.dLast = { b, a };
    if (!this.archive) return;
    if (this.archive.pushRow(e.k, { r: p.r, t: TA.lttMs(p.ltt, p.r), b, a })) this.c.depthStored++; else this.c.depthNotQueued++;
  }
  /** every second: books whose 1-s bucket has ended are stored (the bucket's last book) */
  sweepDepth(t = this.now()) {
    const sec = Math.floor(t / this.cfg.depth.minIntervalMs);
    for (const e of this.scope.values()) if (e.pend && e.pSec < sec) this._emitDepth(e);
  }

  /* ── the minute job: close minutes, solve IV, write one line per minute ── */
  closeMinute(t = this.now()) {
    const t0 = Date.now();
    const cur = Math.floor(t / MIN) * MIN;
    this.closedThrough = cur;
    for (const e of this.scope.values()) {
      if (e.kind !== 'OPTION') continue;
      if (e.oiM !== null && e.oiM < cur) { this._ready({ kind: 'oi', e, m: e.oiM, o: e.oiO, c: e.oiC, n: e.oiN }); e.oiM = null; }
      if (e.trM !== null && e.trM < cur) { this._ready({ kind: 'tr', e, m: e.trM, px: e.px, tx: e.tx, tr: e.tr, sp: e.sp, spR: e.spR }); e.trM = null; }
    }
    const recs = this.ready; this.ready = [];
    const lines = new Map();
    const lineOf = (m) => { let L = lines.get(m); if (!L) { L = { oi: {}, iv: {}, ivFail: {} }; lines.set(m, L); } return L; };
    const iv = this.cfg.iv;
    for (const rec of recs) {
      const e = rec.e, day = istDay(rec.m), T = this._today(rec.m);
      if (this.day !== day) { this.day = day; this.series = new Map(); }
      let s = this.series.get(e.key); if (!s) { s = new Map(); this.series.set(e.key, s); }
      let row = s.get(rec.m); if (!row) { row = { t: rec.m, oi: null, iv: null, fail: null }; s.set(rec.m, row); }
      const L = lineOf(rec.m);
      if (rec.kind === 'oi') { L.oi[e.key] = [rec.o, rec.c, rec.n]; row.oi = [rec.o, rec.c, rec.n]; this.c.oiMinutes++; T.oiMinutes++; continue; }
      this.c.ivAttempts++; T.ivAttempts++;
      const fail = (reason) => { this.c.fail[reason]++; T.fail[reason]++; L.ivFail[e.key] = reason; row.fail = reason; };
      if (!isNum(rec.sp) || !(rec.sp > 0)) { fail('noSpot'); continue; }
      if (rec.tr - rec.spR > iv.maxSpotAgeSec * 1000) { fail('staleSpot'); continue; }
      if (!e.expiry) { fail('noExpiry'); continue; }
      if (e.src === 'INDEX' && this.registry && typeof this.registry.nextExpiry === 'function') {
        let regExp = null; try { regExp = this.registry.nextExpiry(e.sym, new Date(rec.tx)); } catch (err) { this._err('registry nextExpiry', err); }
        if (!regExp) this.c.expiryCheck.unknown++; else if (regExp === e.expiry) this.c.expiryCheck.match++; else this.c.expiryCheck.mismatch++;
      }
      const yrs = yearsToExpiry(rec.tx, e.expiry);
      const res = impliedVol({ price: rec.px, S: rec.sp, K: e.strike, T: yrs, r: iv.r, q: iv.q, type: e.type }, iv);
      if (!res.ok) { fail(res.reason); continue; }
      const v = [Math.round(res.iv * 1e4) / 100, rec.px, rec.sp];
      L.iv[e.key] = v; row.iv = v; this.c.ivMinutes++; T.ivMinutes++;
    }
    this.c.minuteJobs++;
    if (lines.size) this._write(lines);
    this.c.minuteMsMax = Math.max(this.c.minuteMsMax, Date.now() - t0);
    return { minutes: lines.size, records: recs.length };
  }
  _write(lines) {
    if (!this.cfg.minute.write) return;
    const W = this.wsBarsFn();
    if (!W || !W.dir || !W.writer) return;                       // only the ws-bars lock holder writes next to its bars
    const byDay = new Map();
    for (const [m, L] of [...lines.entries()].sort((a, b) => a[0] - b[0])) {
      const day = istDay(m);
      const line = JSON.stringify({ t: m, m: istHHMM(m), tf: 1, oi: L.oi, iv: L.iv, ivFail: L.ivFail, ivSource: 'bsm', flag: 'ESTIMATED', r: this.cfg.iv.r, q: this.cfg.iv.q }) + '\n';
      byDay.set(day, (byDay.get(day) || '') + line);
    }
    for (const [day, text] of byDay) {
      const f = path.join(W.dir, `${day}-oi-iv-1m.jsonl.gz`);
      const T = this._today(Date.parse(`${day}T12:00:00Z`));
      this._writeChain = this._writeChain.then(() => new Promise((res) => {
        zlib.gzip(text, (err, buf) => {
          if (err) { this.c.minuteWriteErrors++; this._err('gzip minute', err); return res(); }
          fs.promises.mkdir(W.dir, { recursive: true }).then(() => fs.promises.appendFile(f, buf)).then(() => {
            this.c.minuteBytes += buf.length; this.c.minuteLines += text.split('\n').length - 1;
            if (T.day === day) { T.minuteBytes += buf.length; T.minuteLines += text.split('\n').length - 1; }
          }).catch((e2) => { this.c.minuteWriteErrors++; this._err('write minute', e2); }).then(res);
        });
      }));
    }
  }

  /** today's minutes of one option key (oi / iv / fail) */
  seriesOf(key) {
    const s = this.series.get(key);
    if (!s) return null;
    return [...s.values()].sort((a, b) => a.t - b.t).map((r) => ({ t: r.t, m: istHHMM(r.t), oi: r.oi, iv: r.iv, fail: r.fail }));
  }

  /* ── timers ── */
  start() {
    if (!this.useTimer || this._sweepTimer) return;
    this._sweepTimer = setInterval(() => { try { this.sweepDepth(); } catch (e) { this._err('sweep', e); } }, Math.min(1000, this.cfg.depth.minIntervalMs));
    if (this._sweepTimer.unref) this._sweepTimer.unref();
    this._armMinute();
  }
  _armMinute() {
    const wait = MIN - (Date.now() % MIN) + this.cfg.minute.graceMs;
    this._minuteTimer = setTimeout(() => {
      try { this.refreshScope(); } catch (e) { this._err('scope', e); }
      try { this.closeMinute(); } catch (e) { this._err('minute job', e); }
      this._armMinute();
    }, wait);
    if (this._minuteTimer.unref) this._minuteTimer.unref();
  }
  async stop() {
    if (this._sweepTimer) clearInterval(this._sweepTimer);
    if (this._minuteTimer) clearTimeout(this._minuteTimer);
    this._sweepTimer = null; this._minuteTimer = null;
    try { this.sweepDepth(Infinity); } catch (e) { this._err('stop sweep', e); }
    await this._writeChain;
    if (this.archive) await this.archive.close();
  }

  /* ── the 90 % WebSocket rule, recomputed for FULL mode ── */
  budget() {
    let OC = null, base = null, err = null;
    try {
      if (this.estimateFn) base = this.estimateFn();
      else { OC = require('./option-config.js'); base = OC.wsEstimate(OC.load()); }
    } catch (e) { err = e.message; this._err('wsEstimate', e); }
    if (!base) return { ok: false, why: `wsEstimate unavailable: ${err || 'none'}` };
    const nFull = this.cfg.depth.enabled && this.cfg.depth.fullModeStocks ? this.cfg.scope.stocks.length : 0;
    const worst = base.count + nFull;
    const worstPct = Math.round(worst / base.capacity * 1000) / 10;
    return {
      ok: worst <= base.limit,
      before: { count: base.count, pct: base.pct, limit: base.limit, capacity: base.capacity },
      after: { count: base.count, pct: base.pct, why: 'Dhan\'s 5,000 is a count of instruments per connection; a mode change does not add an instrument' },
      afterIfModeCountsTwice: { count: worst, pct: worstPct, over: worst > base.limit, why: `UNKNOWN whether Dhan counts a QUOTE→FULL re-subscribe as a second subscription: upper bound +${nFull}` },
      fullModeStocks: nFull,
      packetBytes: { ticker: 16, quote: 50, full: 162, grade: 'Verified (dhan-tick-feed.js parser lengths)' },
      bandwidth: { extraBytesPerSecUpper: nFull * 5 * 162, assumption: `${nFull} stocks × ≤ 5 FULL packets/s × 162 B (a FULL packet is also sent on book-only changes); measured feed total 1,386 packets/s on 2026-10-12 (docs/243 §5)`, grade: 'Estimated' },
    };
  }

  status() {
    const t = this.now();
    const a = this.archive ? (() => { try { return this.archive.status(); } catch (e) { this._err('archive status', e); return null; } })() : null;
    const T = this.today && this.today.day === istDay(t) ? this.today : null;
    const fails = Object.values(this.c.fail).reduce((x, y) => x + y, 0);
    /* bytes/day: the depth archive's own linear extrapolation + the minute file extrapolated the same way */
    const ist = new Date(t + IST_MS), min = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    const elapsed = Math.min(min, 15 * 60 + 30) - (9 * 60 + 15);
    const minuteEst = T && T.minuteBytes ? (min >= 15 * 60 + 31 ? T.minuteBytes : elapsed >= 5 ? Math.round(T.minuteBytes * 375 / elapsed) : null) : null;
    const depthEst = a ? a.estBytesPerDay : null;
    /* 50 B/row = the synthetic bench in test/collect-depth-oi-iv.test.js §12 (random-walk 5-level books, gzip level 6) */
    const upper = this.scopeInfo.depthInstruments * 22500 * 50 + Math.max(0, this.scopeInfo.options.total) * 375 * 60;
    return {
      ok: true, enabled: this.enabled, disabledWhy: this.disabledWhy, configErrors: this.configErrors, configWarnings: this.configWarnings,
      at: new Date(t).toISOString(), day: istDay(t),
      instruments: { ...this.scopeInfo, inScope: this.scope.size, fullMode: { ...this.full } },
      depth: { snapshotsStored: this.c.depthStored, sameAsLast: this.c.depthSame, superseded: this.c.depthSuperseded, booksSeen: this.c.depthSeen, notQueued: this.c.depthNotQueued, minIntervalMs: this.cfg ? this.cfg.depth.minIntervalMs : null,
               archive: a ? { writer: a.writer, lock: a.lock, today: a.today, process: a.process, disk: a.disk, errors: a.errors, lastError: a.lastError } : null },
      oi: { minutes: this.c.oiMinutes, today: T ? T.oiMinutes : 0 },
      iv: { minutes: this.c.ivMinutes, attempts: this.c.ivAttempts, today: T ? { minutes: T.ivMinutes, attempts: T.ivAttempts, failures: T.fail } : null,
            solverFailures: { total: fails, byReason: { ...this.c.fail } }, expiryCheck: { ...this.c.expiryCheck },
            ivSource: 'bsm', flag: 'ESTIMATED', r: this.cfg ? this.cfg.iv.r : null, q: this.cfg ? this.cfg.iv.q : null, lateTrades: this.c.lateTrades, noLtt: this.c.noLtt },
      drops: { ready: this.c.drops.ready, depthArchive: a ? a.process.drops : null, depthArchiveBy: a ? a.process.dropsBy : null, tapErrors: this.c.tapErrors, minuteWriteErrors: this.c.minuteWriteErrors },
      bytesPerDay: { depth: depthEst, depthWhy: a ? a.estWhy : 'no archive', minuteFile: minuteEst, total: isNum(depthEst) || isNum(minuteEst) ? (depthEst || 0) + (minuteEst || 0) : null,
                     upperBound: upper, upperBoundWhy: `${this.scopeInfo.depthInstruments} depth instruments × 22,500 s (09:15-15:30, a changed book EVERY second) × 50 B/row gz (synthetic bench) + ${this.scopeInfo.options.total} contracts × 375 min × ≤ 60 B (Estimated, docs/247 §6)` },
      minuteFile: { lines: this.c.minuteLines, bytes: this.c.minuteBytes, jobs: this.c.minuteJobs, jobMsMax: this.c.minuteMsMax },
      budget: this.cfg ? this.budget() : null,
      errors: this.errors, lastError: this.lastError,
    };
  }
}

/* ── the process-wide collector, chained on the process-wide feed's tap ── */
let _shared = null;
function attach(feed, { configPath } = {}) {
  if (!feed) return null;
  if (_shared && _shared.feed === feed) return _shared;
  const L = loadConfig(configPath);
  const col = new Collector({ cfg: L.ok ? L.cfg : null, archive: L.ok && L.cfg.enabled ? undefined : null });
  col.configErrors = L.errors; col.configWarnings = L.warnings;
  if (!L.ok) { col.enabled = false; col.disabledWhy = `config/collect.json refused: ${L.errors.slice(0, 3).join(' · ')}`; }
  const url = String(process.env.DHAN_WS_URL || '');
  if (col.enabled && url && !/dhan\.co/i.test(url) && !process.env.TICK_ARCHIVE_DIR) { col.enabled = false; col.disabledWhy = `DHAN_WS_URL is not Dhan's (${url.slice(0, 40)}) — a test feed is not collected`; }
  _shared = col;
  col.feed = feed;
  if (!col.enabled) return col;                                  // the feed is left exactly as it was
  /* one writer per machine: the depth files share the tick archive's writer.lock decision (same process, same folder);
     without an attached tick archive the depth archive takes the lock itself — decided here, never inside the packet loop */
  const ta = TA.peek();
  if (col.archive && ta && ta.writer !== null && path.resolve(ta.dir) === path.resolve(col.archive.dir)) {
    col.archive.useLock = false; col.archive.writer = !!ta.writer;
    col.archive.lockWhy = ta.writer ? 'shares the tick archive\'s data/ticks/writer.lock (same process)' : `the tick archive is not the writer (${ta.lockWhy}) — no depth files from this process`;
  } else if (col.archive && col.archive.writer === null) col.archive._decideWriter();
  const prev = feed.tap;
  feed.tap = (k, q, b) => {
    if (prev) { try { prev(k, q, b); } catch (e) { col._err('previous tap', e); } }
    col.tap(k, q);
  };
  try { col.refreshScope(); } catch (e) { col._err('scope', e); }
  col.start();
  return col;
}
function peek() { return _shared; }
async function _resetShared() { if (_shared) { const c = _shared; _shared = null; await c.stop(); } }

/* ── reader (tools / tests): one day's depth rows ── */
const DEPTH_FILE_RE = /^depth-([A-Z_]+)-(\d{2})(?:-p(\d+))?\.jsonl\.gz$/;
function readDepthSync(day, { dir = TA.defaultDir(), seg = null, ids = null, stats = {} } = {}) {
  let names = [];
  try { names = fs.readdirSync(path.join(dir, day)); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const want = ids ? new Set([...ids].map(Number)) : null, out = [];
  stats.files = 0; stats.badLines = 0;
  for (const n of names.sort()) {
    const m = DEPTH_FILE_RE.exec(n); if (!m || (seg && m[1] !== seg)) continue;
    stats.files++;
    const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, day, n)), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('utf8');
    for (const line of text.split('\n')) {
      if (!line) continue;
      let row;
      try { row = JSON.parse(line); } catch (e) { stats.badLines++; stats.lastBad = e.message; continue; }   // a crash-truncated last line: counted
      if (!want || want.has(row.id)) out.push({ seg: m[1], ...row });
    }
  }
  return out;
}

/** GET /api/collect/status · GET /api/collect/series?key=  — mount from server.js: require('./collect-depth-oi-iv').mount(app) */
function mount(app) {
  app.get('/api/collect/status', (_req, res) => {
    try {
      const c = peek();
      if (!c) {
        const L = loadConfig();
        return res.json({ ok: true, attached: false, why: 'the Dhan tick feed has not been created in this process yet (dhan-tick-feed.shared() attaches the collector)', configOk: L.ok, configErrors: L.errors, enabledInConfig: L.ok ? L.cfg.enabled : null });
      }
      res.json({ attached: true, ...c.status() });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });
  app.get('/api/collect/series', (req, res) => {
    try {
      const c = peek(), key = String((req.query && req.query.key) || '');
      if (!c) return res.status(404).json({ ok: false, error: 'collector not attached' });
      const s = c.seriesOf(key);
      if (!s) return res.status(404).json({ ok: false, error: `no minutes for ${key} today`, keys: [...c.series.keys()].slice(0, 50) });
      res.json({ ok: true, key, day: c.day, ivSource: 'bsm', flag: 'ESTIMATED', r: c.cfg.iv.r, q: c.cfg.iv.q, minutes: s });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });
  return { routes: ['/api/collect/status', '/api/collect/series'] };
}

module.exports = { Collector, DepthArchive, attach, peek, _resetShared, mount, loadConfig, readDepthSync,
  bsmPrice, bsmVega, impliedVol, yearsToExpiry, normCdf, FAIL_REASONS, levels };
