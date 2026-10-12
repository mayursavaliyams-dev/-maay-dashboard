'use strict';
/**
 * writing-flow — CALL WRITING / PUT WRITING per strike, per closed candle (owner spec A, PHASE 1D;
 * docs/205 §A, built in docs/207-WRITING-FLOW.md).
 *
 * WHAT IT SAYS, AND WHAT IT DOES NOT
 *   Every label here is "estimated from OI + premium". A rise in a call's open interest while its
 *   premium falls is READ as call writing; nobody can see who opened the position. The repository
 *   has already measured the nearest thing — the OI panel's build-up reading — and found NO edge:
 *   48.6 % vs 51.6 % for simply following the market over 20 sessions, n = 2,281 (docs/204 §0).
 *   So this is descriptive. The two alert rules it feeds are tagged "unmeasured" and every alert is
 *   logged with the price 15 / 30 / 60 min later and at the close (outcomes-<day>.jsonl).
 *
 * CLASSIFICATION (one strike, one side, one candle [S, E) of tf minutes)
 *   OI Δ%  = (OI at the candle's close − OI at the previous candle's close) / that earlier OI
 *   prem Δ% the same for the option's last price
 *   OI ↑ (≥ +oi_change_min_pct) and premium not up (< +premium_change_min_pct) → CW (CE) / PW (PE)
 *   OI ↑ and premium ↑ (≥ +premium_change_min_pct)                            → CB / PB   (buying)
 *   OI ↓ (≤ −oi_change_min_pct) and premium ↑                                  → CSC / PSC (short covering)
 *   OI ↓ and premium not up                                                    → UNW       (unwinding)
 *   |OI Δ%| below the floor → no class. A "flat" premium groups with "down" on both sides — the
 *   spec's "premium ↓/flat" for writing, mirrored for unwinding.
 *
 * STRENGTH 1-10 = |OI Δ in contracts| ÷ that strike's average |OI Δ| over its previous 20 windows of
 *   the same timeframe (today, strictly before this candle), × 2.5, rounded, clamped to 1…10.
 *   So 1× its usual change → 3, 2× → 5, 2.8× → 7, 3.2× → 8, 4× → 10. The average is floored at one
 *   contract. Fewer than baseline_min (5) earlier windows → no strength ("—"), with the reason.
 *   The 2.5 is the same chosen mapping docs/204 uses (Opinion); the ratio is measured.
 *
 * CONTRACTS = OI ÷ lot. Dhan's option chain reports OI in units (measured 2026-10-09: HDFCBANK
 *   690 CE 1,879,150 ÷ lot 650 = 2,891.0 exactly). Lot unknown → contracts and strength "—".
 *
 * POINT IN TIME. A candle closing at E uses the newest observation in minute slots [E−2, E−1]
 *   (never before the candle opened) and, for the start, the newest in [S−2, S−1]. A minute slot m is
 *   written during minute m, so both are before E. A candle is used only once E ≤ the decision time.
 *   Missing on either end → "—" and the reason; nothing is carried forward further, nothing is filled.
 *
 * INPUTS (no broker call, no network):
 *   INDEX  the option chains alerts-engine already polls every minute (/api/*\/options/analytics, the
 *          same reader oi-mismatch.js uses). alerts-engine hands each poll to ingestChain(). The bot
 *          archives no index chain OI anywhere else, so every poll is also written here as a 'snap'
 *          line — that is what a restart is rebuilt from.
 *   STOCK  data/blast-watch/min/<day>.jsonl.gz: per-minute LTP, cumulative volume and OI of the
 *          ladder (ATM ±3 today; ±5 after the ladder config change — any ladder width is read).
 *          alerts-engine's own parse is attached (attachStock) so the bot holds it once.
 *   SWEEP  data/stock-options/<day>.jsonl (210-stock chain sweep) reaches a stock every ~42 min
 *          (measured, docs/204 §1). It CANNOT give 5- or 15-minute windows and is never used for one;
 *          the chart shows its wider total-OI profile with its own timestamp only.
 *
 * WRITES: data/writing-flow/<day>.jsonl — 'snap' (index chain polls) and 'candle' (per closed 5- and
 *   15-minute candle per symbol: classified rows, net CE/PE writing, PCR, walls) — and
 *   data/writing-flow/outcomes-<day>.jsonl. Nothing else. No order code.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { dataPath } = require('./data-paths.js');

const IST = 5.5 * 3600e3;
const OPEN = 9 * 60 + 15, CLOSE = 15 * 60 + 30;
const NMIN = CLOSE - OPEN + 1;                      // minute slots 09:15 … 15:30
const TFS = [3, 5, 15];
const PERSIST_TFS = [5, 15];
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const r1 = (v) => (isNum(v) ? Math.round(v * 10) / 10 : null);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const INDICES = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY', 'BANKEX']);
const LABEL = 'estimated from OI + premium';
/**
 * Is `day` an exchange session? The repo's one calendar (market-calendar.js: weekends + config/market-holidays.json);
 * a listed 'special' session (Muhurat) counts as one. Sat 2026-10-10 (docs/207 §12): the broker chain served
 * moving OI / LTP with the spot frozen at Friday's close (a test-session feed, not a market) and the board
 * showed 11 strength-10 "covering" events dated a Saturday. No session → no snapshot, no candle, no event.
 */
function defaultIsTradingDay(day) {
  try {
    const cal = require('./market-calendar.js');
    if (cal.isTradingDay(day)) return true;
    return (cal.list().special || []).some((s) => s && s.date === day);
  } catch (_) { const w = new Date(day + 'T00:00:00Z').getUTCDay(); return w !== 0 && w !== 6; }
}
const NOT_TRADING = 'not a trading day (market-calendar: weekend or listed holiday) — no session, so no snapshots, candles or events';

/* ── the numbers: config/option-system.json (option-config.js) is the single source; the spec's
      own defaults stand in only while that module is not there ─────────────────────────────── */
const SPEC = {
  writing: { snapshot_min: 5, oi_change_min_pct: 2.0, premium_change_min_pct: 1.0, marker_min_strength: 6, alert_heavy_strength: 8, alert_covering_strength: 7, lines_top_n: 3 },
  universe: { stock_strikes_each_side: 5, index_strikes_each_side: 10 },
  oi: { wall_near_atr: 0.5, wall_shift_strikes: 1 },
};
/* choices of this module (not in the spec), stated in docs/207 §3 */
const LOCAL = { baseline_windows: 20, baseline_min: 5, strength_scale: 2.5, dominance: 1.5, stale_slots: 2, flow_strikes_each_side: 5, atr_len: 14, atr_tf: 5 };
let _cfgWarned = false;
function loadConfig(override) {
  if (override) return { ...SPEC.writing, ...SPEC.universe, ...SPEC.oi, ...LOCAL, ...override, source: 'override' };
  let oc = null, err = null;
  try { oc = require('./option-config.js'); } catch (e) { err = e; }
  if (!oc || typeof oc.get !== 'function') {
    if (!_cfgWarned) { _cfgWarned = true; console.log('[writing-flow] option-config missing, using spec defaults' + (err && err.code !== 'MODULE_NOT_FOUND' ? ` (${String(err.message).slice(0, 120)})` : '')); }
    return { ...SPEC.writing, ...SPEC.universe, ...SPEC.oi, ...LOCAL, source: 'spec-defaults (option-config missing)' };
  }
  let bad = null;
  const pick = (sec) => { try { const v = oc.get(sec); return v && typeof v === 'object' ? v : {}; } catch (e) { bad = bad || String(e.message).slice(0, 160); return {}; } };
  const W = pick('writing'), U = pick('universe'), O = pick('oi');
  const num = (v, d) => (isNum(v) ? v : d);
  const out = { ...LOCAL, source: bad ? `spec-defaults (option-system config not readable: ${bad})` : 'config/option-system.json' };
  for (const [k, d] of Object.entries(SPEC.writing)) out[k] = num(W[k], d);
  for (const [k, d] of Object.entries(SPEC.universe)) out[k] = num(U[k], d);
  out.wall_near_atr = num(O.wall_near_atr, SPEC.oi.wall_near_atr);
  out.wall_shift_strikes = num(O.wall_shift_strikes, SPEC.oi.wall_shift_strikes);
  return out;
}

/* ════════════════════════════════════════════════════════════════════════════════════════════════
   1. PURE FUNCTIONS
   ════════════════════════════════════════════════════════════════════════════════════════════════ */
const TYPES = {
  CW: { name: 'CALL writing', side: 'CE', bias: 'BEARISH', expect: -1, color: '#ff5470' },
  PW: { name: 'PUT writing', side: 'PE', bias: 'BULLISH', expect: +1, color: '#26d0a0' },
  CB: { name: 'CALL buying', side: 'CE', bias: 'BULLISH', expect: +1, color: '#7fb8ff' },
  PB: { name: 'PUT buying', side: 'PE', bias: 'BEARISH', expect: -1, color: '#c39bff' },
  CSC: { name: 'CALL short covering', side: 'CE', bias: 'BULLISH', expect: +1, color: '#ff8c42' },
  PSC: { name: 'PUT short covering', side: 'PE', bias: 'BEARISH', expect: -1, color: '#3d8bff' },
  UNW: { name: 'Unwinding', side: null, bias: 'NEUTRAL', expect: 0, color: '#8291a8' },
};
/** the class of one strike-side-window, or null when the OI change is under the floor / missing */
function classify(side, oiPct, premPct, c = SPEC.writing) {
  if (!isNum(oiPct) || !isNum(premPct)) return null;
  const up = oiPct >= c.oi_change_min_pct, dn = oiPct <= -c.oi_change_min_pct;
  const pUp = premPct >= c.premium_change_min_pct;
  if (up) return pUp ? (side === 'CE' ? 'CB' : 'PB') : (side === 'CE' ? 'CW' : 'PW');
  if (dn) return pUp ? (side === 'CE' ? 'CSC' : 'PSC') : 'UNW';
  return null;
}
/** strength 1-10 of |Δ contracts| against the previous windows' |Δ| (the last baseline_windows of them) */
function strengthOf(absC, prior, c = LOCAL) {
  if (!isNum(absC)) return { strength: null, why: 'no OI change in contracts' };
  const h = prior.slice(-c.baseline_windows);
  if (h.length < c.baseline_min) return { strength: null, n: h.length, why: `baseline ${h.length} window(s) < ${c.baseline_min}` };
  const avg = h.reduce((a, b) => a + b, 0) / h.length;
  const ratio = absC / Math.max(avg, 1);
  return { strength: Math.max(1, Math.min(10, Math.round(c.strength_scale * ratio))), ratio: r2(ratio), avg: r1(avg), n: h.length };
}
/** the newest real value in slots [lo, hi] (NaN = not observed). OI may be 0; a price must be > 0 */
function valAt(arr, lo, hi, price = false) {
  if (!arr) return null;
  for (let i = Math.min(hi, arr.length - 1); i >= Math.max(0, lo); i--) { const v = arr[i]; if (Number.isNaN(v) || v === null || v === undefined) continue; if (price ? v > 0 : v >= 0) return { v: Number(v), i }; }
  return null;
}
function fmtC(v) {
  if (!isNum(v)) return '—';
  const s = v > 0 ? '+' : v < 0 ? '−' : '', a = Math.abs(v);
  if (a >= 1e7) return `${s}${(a / 1e7).toFixed(2)}Cr`;
  if (a >= 1e5) return `${s}${(a / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `${s}${(a / 1e3).toFixed(1)}K`;
  return `${s}${Math.round(a)}`;
}
function candleOpenMs(day, tf, j) { return dayStart(day) + (OPEN + j * tf) * 60e3; }
function chartUrl(sym, tf, atMs) {
  const S = String(sym || '').toUpperCase();
  const q = [INDICES.has(S) ? `inst=${encodeURIComponent(S)}` : `q=${encodeURIComponent(S)}`, `tf=${tf}`];
  if (isNum(atMs)) q.push(`at=${Math.floor(atMs / 1000)}`);
  q.push('overlays=writing');
  return `/chart-any.html?${q.join('&')}`;
}
/** Wilder ATR on tf-minute bars built from minute values (high/low of minute closes — understates a true ATR) */
function atrFromMinutes(arr, tf, uptoSlot, n = 14) {
  const bars = [];
  for (let s = 0; s + tf <= uptoSlot + 1; s += tf) {
    let o = null, h = -Infinity, l = Infinity, c = null;
    for (let i = s; i < s + tf; i++) { const v = arr[i]; if (!(v > 0)) continue; if (o === null) o = v; h = Math.max(h, v); l = Math.min(l, v); c = v; }
    if (o !== null) bars.push({ h, l, c });
  }
  if (bars.length < n + 1) return null;
  const tr = []; for (let i = 1; i < bars.length; i++) { const b = bars[i], p = bars[i - 1]; tr.push(Math.max(b.h - b.l, Math.abs(b.h - p.c), Math.abs(b.l - p.c))); }
  let a = tr.slice(0, n).reduce((x, y) => x + y, 0) / n; for (let i = n; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n;
  return a;
}
const newArr = () => new Float64Array(NMIN).fill(NaN);

/* ════════════════════════════════════════════════════════════════════════════════════════════════
   2. THE STORE + COMPUTATION
   ════════════════════════════════════════════════════════════════════════════════════════════════ */
class WritingFlow {
  /**
   * @param {object} deps { dir, blastMinDir, sweepDir, now, lotOf(sym, expiry, src), config (override object),
   *                        readOnly (a past day's view: never writes) }
   */
  constructor(deps = {}) {
    this.deps = deps;
    this.now = deps.now || Date.now;
    this.dir = deps.dir || dataPath('writing-flow', 'WRITING_FLOW_DIR');
    this.blastMinDir = deps.blastMinDir || path.join(dataPath('blast-watch', 'BLAST_WATCH_DIR'), 'min');
    this.sweepDir = deps.sweepDir || dataPath('stock-options', 'STOCK_OPTIONS_DIR');
    this.readOnly = !!deps.readOnly;
    this.day = null;
    this.stats = { chainPolls: 0, snapsRestored: 0, candlesWritten: 0, alertsLogged: 0, outcomes: 0, lastError: null, stockAttachedAt: null, stockOwnReadAt: null };
    this._lots = new Map();
    this._st = new Map();
    this.ver = 0;
  }
  cfg() { return loadConfig(this.deps.config); }
  /** deps.isTradingDay(day) (tests) or the repo calendar; cached per day */
  tradingDay(day = this.day) {
    if (!day) return true;
    if (this._td && this._td.day === day) return this._td.v;
    let v = true; try { v = !!(this.deps.isTradingDay || defaultIsTradingDay)(day); } catch (_) { v = true; }
    this._td = { day, v }; return v;
  }

  /* ── day state ─────────────────────────────────────────────────────────────────────────────── */
  file(day) { return path.join(this.dir, `${day}.jsonl`); }
  outFile(day) { return path.join(this.dir, `outcomes-${day}.jsonl`); }
  setDay(day) {
    if (this.day === day) return;
    this.day = day; this.idx = new Map(); this.stock = null; this._stockGroups = null; this._own = null;
    this.persisted = new Map(); this.pending = new Map(); this._st = new Map(); this.ver++;
    /* a restart: index polls and what was already written come back from today's file (never on a
       non-trading day: a file written before the calendar guard existed is not replayed) */
    const td = this.tradingDay(day);
    for (const r of readJsonl(this.file(day))) {
      if (r.k === 'snap') { if (!td) { this.stats.snapsIgnoredNonTradingDay = (this.stats.snapsIgnoredNonTradingDay || 0) + 1; continue; } this._applySnap(r); this.stats.snapsRestored++; }
      else if (r.k === 'candle') { const key = `${r.sym}|${r.tf}`; if (!(this.persisted.get(key) >= r.close)) this.persisted.set(key, r.close); }
    }
    for (const r of readJsonl(this.outFile(day))) {
      if (r.kind === 'alert') this.pending.set(r.id, { row: r, done: new Set() });
      else if (r.kind === 'outcome' && this.pending.has(r.id)) this.pending.get(r.id).done.add(String(r.h));
    }
    for (const [id, p] of this.pending) if (p.done.size >= 4) this.pending.delete(id);
  }
  _append(file, lines) {
    if (this.readOnly || !lines.length) return;
    try { fs.mkdirSync(this.dir, { recursive: true }); fs.appendFileSync(file, lines.join('\n') + '\n'); }
    catch (e) { this.stats.lastError = 'write: ' + e.message; }
  }

  /* ── INDEX: one chain poll ({ at, spot, rows:[{ strike, ce:{ltp, oi}, pe:{ltp, oi} }] }) ──── */
  ingestChain(inst, ch, { persist = true } = {}) {
    if (!ch || !isNum(Number(ch.at)) || !(Number(ch.spot) > 0) || !Array.isArray(ch.rows)) return false;
    const at = Number(ch.at), day = ymd(at);
    if (!this.tradingDay(day)) { this.stats.refusedNonTradingDay = (this.stats.refusedNonTradingDay || 0) + 1; return false; }
    if (day !== this.day) this.setDay(day);
    const rows = [];
    for (const r of ch.rows) {
      const k = Number(r && r.strike); if (!isNum(k)) continue;
      const g = (leg, f) => (leg && leg[f] !== null && leg[f] !== undefined && isNum(Number(leg[f])) ? Number(leg[f]) : null);
      rows.push([k, g(r.ce, 'oi'), g(r.ce, 'ltp'), g(r.pe, 'oi'), g(r.pe, 'ltp')]);
    }
    if (!rows.length) return false;
    const snap = { k: 'snap', sym: String(inst).toUpperCase(), at, spot: Number(ch.spot), expiry: ch.expiry || null, rows };
    this._applySnap(snap); this.stats.chainPolls++;
    if (persist) this._append(this.file(this.day), [JSON.stringify(snap)]);
    return true;
  }
  _applySnap(s) {
    const i = minIST(s.at) - OPEN; if (i < 0 || i >= NMIN) return;
    let X = this.idx.get(s.sym);
    if (!X) { X = { sym: s.sym, src: 'INDEX', expiry: s.expiry || null, spot: newArr(), legs: new Map() }; this.idx.set(s.sym, X); }
    X.spot[i] = s.spot;
    for (const [k, ceOi, ceLtp, peOi, peLtp] of s.rows) {
      for (const [type, oi, ltp] of [['CE', ceOi, ceLtp], ['PE', peOi, peLtp]]) {
        const key = `${type}|${k}`; let L = X.legs.get(key);
        if (!L) { L = { type, strike: k, p: newArr(), oi: newArr() }; X.legs.set(key, L); }
        if (isNum(oi)) L.oi[i] = oi;
        if (isNum(ltp) && ltp > 0) L.p[i] = ltp;
      }
    }
    this.ver++;
  }

  /* ── STOCK: alerts-engine's parse of the blast-watch minute record ({ keys, c: Map(key → {p, oi}) }) ── */
  attachStock(S, day) {
    if (!S || !S.c) return;
    if (day && day !== this.day) this.setDay(day);
    if (this.stock !== S || (this._stockSig !== `${S.keys && S.keys.length}|${S.c.size}`)) this._stockGroups = null;
    this.stock = S; this._stockSig = `${S.keys && S.keys.length}|${S.c.size}`; this.stats.stockAttachedAt = this.now();
    this.ver++;
  }
  /** our own incremental read of the same file — used only when alerts-engine is not attaching */
  readStockMinutes(day) {
    const f = path.join(this.blastMinDir, `${day}.jsonl.gz`);
    if (!this._own || this._own.day !== day) this._own = { day, off: 0, keys: [], c: new Map(), lastM: null };
    const S = this._own;
    let st; try { st = fs.statSync(f); } catch (_) { return S; }
    if (st.size > S.off) {
      let buf; try { const fd = fs.openSync(f, 'r'); buf = Buffer.alloc(st.size - S.off); fs.readSync(fd, buf, 0, buf.length, S.off); fs.closeSync(fd); } catch (e) { this.stats.lastError = e.message; return S; }
      let text; try { text = zlib.gunzipSync(buf).toString('utf8'); } catch (_) { return S; }   // a minute still being written
      S.off = st.size;
      for (const line of text.split('\n')) {
        if (!line) continue; let x; try { x = JSON.parse(line); } catch (_) { continue; }
        if (x.keys) { S.keys = x.keys; continue; }
        if (!Array.isArray(x.p) || !isNum(x.m)) continue;
        const i = x.m - OPEN; if (i < 0 || i >= NMIN) continue;
        for (let j = 0; j < S.keys.length; j++) {
          const k = S.keys[j]; let c = S.c.get(k);
          if (!c) { c = { key: k, p: newArr(), oi: newArr() }; S.c.set(k, c); }
          const p = x.p[j]; if (isNum(p) && p > 0) c.p[i] = p;
          if (Array.isArray(x.oi) && isNum(x.oi[j])) c.oi[i] = x.oi[j];
        }
        S.lastM = x.m;
      }
    }
    this.stats.stockOwnReadAt = this.now();
    if (this.stock !== S) { this.stock = S; this._stockGroups = null; }
    this._stockSig = `${S.keys.length}|${S.c.size}`; this.ver++;
    return S;
  }
  _groups() {
    if (this._stockGroups) return this._stockGroups;
    const G = new Map(), S = this.stock;
    if (S && S.c) {
      const per = new Map();
      for (const [k, c] of S.c) {
        if (k.startsWith('S:')) continue;
        const [sym, type, ks, expiry] = k.split('|'); const strike = Number(ks);
        if (!sym || (type !== 'CE' && type !== 'PE') || !isNum(strike)) continue;
        const e = per.get(sym) || new Map(); const l = e.get(expiry) || []; l.push({ type, strike, p: c.p, oi: c.oi }); e.set(expiry, l); per.set(sym, e);
      }
      for (const [sym, byExp] of per) {
        /* one expiry per stock: the ladder's (most contracts); a carried BTST contract of another expiry is left out */
        let best = null; for (const [e, l] of byExp) if (!best || l.length > best[1].length) best = [e, l];
        const sp = S.c.get('S:' + sym);
        G.set(sym, { sym, src: 'STOCK', expiry: best[0], spot: sp ? sp.p : null, legs: new Map(best[1].map((L) => [`${L.type}|${L.strike}`, L])) });
      }
    }
    this._stockGroups = G; return G;
  }
  series(sym) { const S = String(sym || '').toUpperCase(); return (this.idx && this.idx.get(S)) || this._groups().get(S) || null; }
  symbols() { return [...(this.idx ? this.idx.keys() : []), ...this._groups().keys()]; }   // no day set yet (every poll refused): nothing

  lotOf(X) {
    const k = `${X.sym}|${X.expiry || ''}`;
    if (this._lots.has(k)) return this._lots.get(k);
    let v = null;
    try { v = this.deps.lotOf ? this.deps.lotOf(X.sym, X.expiry, X.src) : undefined; if (v === undefined) v = defaultLotOf(X.sym, X.expiry, X.src); } catch (_) { v = null; }
    v = isNum(v) && v > 0 ? v : null; this._lots.set(k, v); return v;
  }
  stepOf(X) {
    if (X.src === 'INDEX') { try { const s = require('./instrument-registry').step(X.sym); if (s > 0) return s; } catch (_) {} }
    const ks = [...new Set([...X.legs.values()].map((L) => L.strike))].sort((a, b) => a - b);
    let st = null; for (let i = 1; i < ks.length; i++) { const d = ks[i] - ks[i - 1]; if (d > 0 && (st === null || d < st)) st = d; }
    return st;
  }

  /**
   * Every closed tf-candle of one symbol up to `upto`. INCREMENTAL: a closed candle never changes
   * (its observations are all in minute slots that are already written), so each (symbol, tf) keeps
   * its state and only the newly closed candles are computed. Per candle it keeps the aggregates, the
   * marker events and the classified rows (compact, dropped once persisted); the full row set is kept
   * for the LAST candle only — that is what the board, the zones and the alerts read.
   * An `upto` earlier than what is already computed is answered from a fresh, uncached pass.
   * @returns {object} { ok, sym, src, tf, lot, step, candles:[…], lastRows, why }
   */
  compute(sym, tf, upto = this.now()) {
    if (!this.tradingDay(this.day || ymd(upto))) return { ok: false, sym: String(sym || '').toUpperCase(), tf, why: NOT_TRADING };
    const X = this.series(sym); const c = this.cfg();
    if (!X) return { ok: false, sym: String(sym || '').toUpperCase(), tf, why: 'no recorded series for this symbol today (index: chain polls via alerts-engine; stock: the blast-watch ladder)' };
    if (!TFS.includes(tf)) return { ok: false, sym: X.sym, tf, why: `tf must be one of ${TFS.join(', ')}` };
    const day = this.day; const sameDay = ymd(upto) === day;
    const lastE = sameDay ? Math.min(minIST(upto), CLOSE) : (upto > dayStart(day) ? CLOSE : OPEN);
    const nC = Math.max(0, Math.floor((lastE - OPEN) / tf));
    const sig = `${X.sym}|${tf}|${c.oi_change_min_pct}|${c.premium_change_min_pct}|${c.marker_min_strength}|${c.index_strikes_each_side}|${c.stock_strikes_each_side}|${c.baseline_windows}|${c.baseline_min}|${c.strength_scale}|${c.wall_shift_strikes}|${c.flow_strikes_each_side}|${c.stale_slots}`;
    if (!this._st) this._st = new Map();
    let S = this._st.get(sig);
    if (!S || S.X !== X) { S = this._newState(X, tf, c); this._st.set(sig, S); }
    if (nC < S.n) { S = this._newState(X, tf, c); }                    // an earlier decision time: recompute, do not cache
    while (S.n < nC) this._step(S, c);
    return { ok: true, sym: X.sym, src: X.src, tf, day, expiry: X.expiry || null, lot: S.lot, step: S.step, strikesEachSide: S.N, candles: S.candles.slice(0, nC), lastRows: S.lastRows };
  }
  _newState(X, tf, c) {
    const legs = [...X.legs.values()].sort((a, b) => a.strike - b.strike || (a.type < b.type ? -1 : 1));
    return { X, tf, n: 0, lot: this.lotOf(X), step: this.stepOf(X), N: X.src === 'INDEX' ? c.index_strikes_each_side : c.stock_strikes_each_side,
      legs, hist: new Map(legs.map((L) => [`${L.type}|${L.strike}`, []])), prevWall: { CE: null, PE: null }, candles: [], lastRows: [] };
  }
  _step(S, c) {
    const { X, tf, lot, step, N, legs } = S; const j = S.n, day = this.day, st = c.stale_slots;
    const sI = j * tf, eI = sI + tf;                                    // slots [sI, eI); the close observation is ≤ eI − 1
    const t = candleOpenMs(day, tf, j), close = t + tf * 60e3;
    const sp = X.spot ? valAt(X.spot, Math.max(sI, eI - 5), eI - 1, true) : null;
    const spot = sp ? sp.v : null;
    let atm = null; if (spot !== null) for (const L of legs) if (atm === null || Math.abs(L.strike - spot) < Math.abs(atm - spot)) atm = L.strike;
    const rows = [];
    for (const L of legs) {
      const key = `${L.type}|${L.strike}`;
      const o1 = valAt(L.oi, Math.max(sI, eI - st), eI - 1), o0 = valAt(L.oi, sI - st, sI - 1);
      const p1 = valAt(L.p, Math.max(sI, eI - st), eI - 1, true), p0 = valAt(L.p, sI - st, sI - 1, true);
      const inBand = atm !== null && step ? Math.abs(L.strike - atm) <= N * step + 1e-9 : false;
      const row = { strike: L.strike, type: L.type, cls: null, oiNow: o1 ? o1.v : null, oiNowC: o1 && lot ? r1(o1.v / lot) : null, dOI: null, dOIc: null, dOIpct: null, dPpct: null, strength: null, ratio: null, baseN: null, distPct: spot !== null ? r2((L.strike - spot) / spot * 100) : null, inBand, why: null };
      if (!o1 || !o0) row.why = !o0 ? (j === 0 ? 'first candle of the day: no earlier OI' : `no OI in ${hm(OPEN + sI - st)}–${hm(OPEN + sI - 1)}`) : `no OI in ${hm(OPEN + Math.max(sI, eI - st))}–${hm(OPEN + eI - 1)}`;
      else if (!p1 || !p0) row.why = 'no premium at one end of the window';
      if (o1 && o0) {
        row.dOI = o1.v - o0.v; row.dOIc = lot ? r1(row.dOI / lot) : null;
        row.dOIpct = o0.v > 0 ? r2(row.dOI / o0.v * 100) : null;
        if (row.dOIpct === null && !row.why) row.why = 'OI was 0 at the start: no % change';
        if (!lot && !row.why) row.why = 'lot unknown: no contracts';
      }
      if (p1 && p0) row.dPpct = r2((p1.v - p0.v) / p0.v * 100);
      if (!row.why || /lot unknown/.test(row.why)) row.cls = classify(L.type, row.dOIpct, row.dPpct, c);
      const H = S.hist.get(key);
      if (isNum(row.dOIc)) {
        const Z = strengthOf(Math.abs(row.dOIc), H, c); row.strength = Z.strength; row.ratio = Z.ratio ?? null; row.baseN = Z.n ?? H.length; if (Z.strength === null && !row.why) row.why = Z.why;
        H.push(Math.abs(row.dOIc)); if (H.length > c.baseline_windows) H.shift();
      }
      if (inBand) rows.push(row);
    }
    /* walls (the most OI at/above spot for CE, at/below for PE, inside the band), net flow (ATM ± flow_strikes_each_side), PCR */
    const wall = (type) => { let w = null; for (const r of rows) { if (r.type !== type || !isNum(r.oiNow) || spot === null) continue; if (type === 'CE' ? r.strike < spot : r.strike > spot) continue; if (!w || r.oiNow > w.oi) w = { strike: r.strike, oi: r.oiNow }; } return w; };
    const ceW = wall('CE'), peW = wall('PE');
    const shifts = [];
    for (const [side, w] of [['CE', ceW], ['PE', peW]]) {
      if (!w) continue;
      const prev = S.prevWall[side];
      if (prev === null) { S.prevWall[side] = w.strike; continue; }
      const steps = step ? Math.round((w.strike - prev) / step) : null;
      if (w.strike !== prev && (steps === null || Math.abs(steps) >= c.wall_shift_strikes)) { shifts.push({ side, from: prev, to: w.strike, steps }); S.prevWall[side] = w.strike; }
    }
    const flowBand = (r) => atm !== null && step && Math.abs(r.strike - atm) <= c.flow_strikes_each_side * step + 1e-9;
    let netCE = null, netPE = null, ceSum = 0, peSum = 0, nCe = 0, nPe = 0;
    for (const r of rows) {
      if (!flowBand(r)) continue;
      if (isNum(r.oiNow)) { if (r.type === 'CE') { ceSum += r.oiNow; nCe++; } else { peSum += r.oiNow; nPe++; } }
      if (!isNum(r.dOIc) || !isNum(r.dPpct)) continue;
      const notUp = r.dPpct < c.premium_change_min_pct;
      const v = r.dOIc > 0 && notUp ? r.dOIc : (r.dOIc < 0 && !notUp ? r.dOIc : 0);   // writing adds, covering subtracts
      if (r.type === 'CE') netCE = (netCE || 0) + v; else netPE = (netPE || 0) + v;
    }
    const events = rows.filter((r) => ['CW', 'PW', 'CSC', 'PSC'].includes(r.cls) && isNum(r.strength) && r.strength >= c.marker_min_strength)
      .sort((a, b) => b.strength - a.strength || Math.abs(b.dOIc) - Math.abs(a.dOIc))
      .map((r) => ({ strike: r.strike, type: r.type, cls: r.cls, strength: r.strength, dOIc: r.dOIc, dOIpct: r.dOIpct, dPpct: r.dPpct, distPct: r.distPct }));
    S.candles.push({ j, t, close, hmOpen: hm(OPEN + sI), hmClose: hm(OPEN + eI), spot, atm, events,
      crow: rows.filter((r) => r.cls).map((r) => [r.strike, r.type, r.cls, r.dOIc, r.dOIpct, r.dPpct, r.strength]),
      netCE: r1(netCE), netPE: r1(netPE), pcr: nCe && nPe && ceSum > 0 ? r2(peSum / ceSum) : null,
      ceWall: ceW ? ceW.strike : null, peWall: peW ? peW.strike : null, shifts });
    S.lastRows = rows; S.n++;
  }

  /* ── the chart answer ───────────────────────────────────────────────────────────────────────── */
  chart(sym, tf, upto = this.now()) {
    const R = this.compute(sym, tf, upto); const c = this.cfg();
    if (!R.ok) return { ...R, label: LABEL };
    const X = this.series(sym), lot = R.lot;
    const C = R.candles, last = C.length ? C[C.length - 1] : null;
    /* the OI profile as of the last fully elapsed minute (a minute slot is written during that minute) */
    const cur = Math.min(minIST(upto) - OPEN - 1, NMIN - 1), spotNow = valAt(X.spot, cur - 5, cur, true);
    const N = R.strikesEachSide, step = R.step;
    let atm = null; if (spotNow) for (const L of X.legs.values()) if (atm === null || Math.abs(L.strike - spotNow.v) < Math.abs(atm - spotNow.v)) atm = L.strike;
    const prof = new Map(); let firstAt = null;
    for (const L of X.legs.values()) {
      if (atm === null || !step || Math.abs(L.strike - atm) > N * step + 1e-9) continue;
      const now = valAt(L.oi, cur - c.stale_slots, cur);
      let first = null; for (let i = 0; i <= cur; i++) { const v = L.oi[i]; if (!Number.isNaN(v) && v >= 0) { first = { v, i }; break; } }
      const ago = valAt(L.oi, cur - 15 - c.stale_slots, cur - 15);
      if (first && (firstAt === null || first.i < firstAt)) firstAt = first.i;
      const P = prof.get(L.strike) || { strike: L.strike, ceOi: null, peOi: null, ceChgDay: null, peChgDay: null, ceChg15: null, peChg15: null };
      const s = L.type === 'CE' ? 'ce' : 'pe';
      const C2 = (v) => (lot && isNum(v) ? r1(v / lot) : null);
      if (now) { P[s + 'Oi'] = C2(now.v); if (first) P[s + 'ChgDay'] = C2(now.v - first.v); if (ago) P[s + 'Chg15'] = C2(now.v - ago.v); }
      prof.set(L.strike, P);
    }
    const profile = [...prof.values()].sort((a, b) => a.strike - b.strike);
    /* zones: the top-N CW and PW strikes of the last closed candle */
    const zone = (cls) => (last ? R.lastRows.filter((r) => r.cls === cls && isNum(r.dOIc)).sort((a, b) => b.dOIc - a.dOIc).slice(0, c.lines_top_n)
      .map((r) => ({ strike: r.strike, dOIc: r.dOIc, strength: r.strength, label: `${cls === 'CW' ? 'CE' : 'PE'} writing ${r.strike} ${fmtC(r.dOIc)}` })) : []);
    const shifts = []; for (const k of C) for (const s of k.shifts) shifts.push({ t: k.t, close: k.close, hm: k.hmClose, ...s, label: `${s.side} WALL ${s.from}→${s.to}` });
    const events = []; for (const k of C) for (const e of k.events) events.push({ t: k.t, close: k.close, hm: k.hmClose, strike: e.strike, type: e.type, cls: e.cls, name: TYPES[e.cls].name, strength: e.strength, dOIc: e.dOIc, dOIpct: e.dOIpct, dPpct: e.dPpct, distPct: e.distPct });
    const sr = this.srOf(sym, upto, last);
    const swp = X.src === 'STOCK' ? this.sweepOf(X.sym) : null;
    return { ok: true, label: LABEL, bars: 'sampled', barsWhy: 'OI / premium candles from REST chain polls (index) and blast-watch minute samples (stock)', sym: R.sym, src: R.src, tf, day: R.day, expiry: R.expiry, lot, step, strikesEachSide: N, asOf: new Date(upto).toISOString(),
      spot: spotNow ? spotNow.v : null, atm, config: { source: c.source, oi_change_min_pct: c.oi_change_min_pct, premium_change_min_pct: c.premium_change_min_pct, marker_min_strength: c.marker_min_strength, lines_top_n: c.lines_top_n },
      candles: C.map((k) => ({ t: k.t, close: k.close, hm: k.hmClose, spot: k.spot, atm: k.atm, netCE: k.netCE, netPE: k.netPE, pcr: k.pcr, ceWall: k.ceWall, peWall: k.peWall,
        events: k.events.map((e) => ({ strike: e.strike, type: e.type, cls: e.cls, strength: e.strength, dOIc: e.dOIc, dOIpct: e.dOIpct, dPpct: e.dPpct })) })),
      profile, profileAt: cur >= 0 ? hm(OPEN + cur) : null, profileFrom: firstAt === null ? null : hm(OPEN + firstAt),
      zones: { CW: zone('CW'), PW: zone('PW'), candle: last ? last.t : null, hm: last ? last.hmClose : null },
      walls: { ce: last ? last.ceWall : null, pe: last ? last.peWall : null, shifts }, events, sr,
      sweep: swp, sources: X.src === 'INDEX'
        ? { minute: 'index option chain polls (alerts-engine, every minute) — written here as snap lines', units: 'Dhan OI is in units; contracts = OI ÷ lot (instrument registry)' }
        : { minute: `data/blast-watch/min (per-minute LTP + OI of the ladder: ${X.legs.size / 2} strikes recorded)`, units: 'Dhan OI is in units; contracts = OI ÷ lot (contract master, this expiry)',
          sweep: 'data/stock-options sweep: ~42-min cadence per stock (docs/204) — it cannot give 5- or 15-minute windows and is not used for any window; shown as a wider total-OI profile with its own time only' } };
  }

  /** support / resistance, bias, and the score contribution — from the last closed 15-minute candle */
  srOf(sym, upto = this.now(), lastTf = null) {
    const c = this.cfg(); const R = this.compute(sym, 15, upto);
    const L15 = R.ok && R.candles.length ? R.candles[R.candles.length - 1] : null;
    const walls = lastTf || L15;
    if (!L15) return { support: walls ? walls.peWall : null, resistance: walls ? walls.ceWall : null, bias: null, text: 'no closed 15-minute candle yet — bias not computed', score: { CALL: 0, PUT: 0, why: 'no closed 15-minute candle' }, label: LABEL };
    const spot = L15.spot; const sum = (f) => R.lastRows.filter(f).reduce((a, r) => a + Math.abs(r.dOIc || 0), 0);
    const pwBelow = sum((r) => r.cls === 'PW' && spot !== null && r.strike <= spot), cwAbove = sum((r) => r.cls === 'CW' && spot !== null && r.strike >= spot);
    const ceCover = sum((r) => r.cls === 'CSC'), peCover = sum((r) => r.cls === 'PSC');
    const d = c.dominance;
    const bias = pwBelow > 0 && pwBelow > d * cwAbove ? 'BULLISH' : cwAbove > 0 && cwAbove > d * pwBelow ? 'BEARISH' : 'NEUTRAL';
    const CALL = bias === 'BULLISH' && ceCover > 0 ? 1 : 0, PUT = bias === 'BEARISH' && peCover > 0 ? 1 : 0;
    const support = walls.peWall, resistance = walls.ceWall;
    const text = `Support ${support ?? '—'} (PE WALL) · Resistance ${resistance ?? '—'} (CE WALL) · Bias ${bias} — PE writing below spot ${fmtC(pwBelow)} vs CE writing above ${fmtC(cwAbove)} contracts in ${L15.hmOpen}–${L15.hmClose}`;
    return { support, resistance, bias, window: `${L15.hmOpen}–${L15.hmClose}`, pwBelow: r1(pwBelow), cwAbove: r1(cwAbove), ceCover: r1(ceCover), peCover: r1(peCover), text, label: LABEL,
      score: { CALL, PUT, why: CALL ? `PE writing below spot dominates (×${d}) and CE writers cover ${fmtC(ceCover)}` : PUT ? `CE writing above spot dominates (×${d}) and PE writers cover ${fmtC(peCover)}` : 'neither side dominates with the other side covering',
        note: 'computed field only — not added to the EMA scanner\'s verified gates or score' } };
  }

  /* ── the latest sweep of one stock (wider total-OI profile, ~42-min cadence) — read incrementally ── */
  sweepOf(sym) {
    const day = this.day; if (!day) return null;
    const f = path.join(this.sweepDir, `${day}.jsonl`);
    if (!this._sw || this._sw.day !== day) this._sw = { day, off: 0, last: new Map() };
    const W = this._sw; let st; try { st = fs.statSync(f); } catch (_) { return { at: null, note: 'no sweep file today' }; }
    if (st.size < W.off) W.off = 0;
    if (st.size > W.off) {
      const len = Math.min(8 * 1024 * 1024, st.size - W.off);
      try {
        const fd = fs.openSync(f, 'r'); const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, W.off); fs.closeSync(fd);
        const txt = b.toString('utf8'); const cut = txt.lastIndexOf('\n');
        if (cut >= 0) {
          W.off += Buffer.byteLength(txt.slice(0, cut + 1));
          for (const line of txt.slice(0, cut).split('\n')) {
            if (!line) continue; let r; try { r = JSON.parse(line); } catch (_) { continue; }
            if (!r || !r.ok || !r.symbol || !Array.isArray(r.strikes)) continue;
            const cols = Array.isArray(r.strikeCols) ? r.strikeCols : ['k', 'ceLtp', 'ceOi', 'cePrevOi', 'ceVol', 'ceIv', 'peLtp', 'peOi', 'pePrevOi'];
            const ik = cols.indexOf('k'), ic = cols.indexOf('ceOi'), ip = cols.indexOf('peOi');
            W.last.set(String(r.symbol).toUpperCase(), { at: Number(r.at), strikes: r.strikes.filter(Array.isArray).map((a) => [a[ik], a[ic], a[ip]]) });
          }
        }
      } catch (e) { this.stats.lastError = 'sweep read: ' + e.message; }
    }
    const s = W.last.get(String(sym).toUpperCase()); if (!s) return { at: null, note: 'this stock is not in today\'s sweep yet' };
    const X = this.series(sym); const lot = X ? this.lotOf(X) : null;
    return { at: s.at, hm: hm(minIST(s.at)), ageMin: Math.round((this.now() - s.at) / 60e3), note: 'chain sweep, ~42-min cadence: total OI only, never a window',
      profile: s.strikes.map(([k, ce, pe]) => ({ strike: k, ceOi: lot && isNum(ce) ? r1(ce / lot) : null, peOi: lot && isNum(pe) ? r1(pe / lot) : null })) };
  }

  /* ── the Writing Board: today's strong events + the last closed candle ───────── */
  /**
   * The Writing Board. scope 'today' (default): every strong event of the day (CW / PW / CSC / PSC at strength ≥
   * marker_min_strength, kept per candle) plus every classified row of the last closed candle. scope 'last': only
   * the last closed candle, every class. Newest candle first, strongest first within a candle.
   */
  board({ tfs = [5, 15], upto = this.now(), type = null, minStrength = null, src = null, limit = 1000, scope = 'today' } = {}) {
    const rows = []; const skipped = {};
    const add = (R, tf, k, r) => {
      if (type && r.cls !== type) return;
      if (isNum(minStrength) && !(r.strength >= minStrength)) return;
      rows.push({ time: k.hmClose, t: k.t, close: k.close, tf, underlying: R.sym, src: R.src, strike: r.strike, side: r.type, type: r.cls, typeName: TYPES[r.cls].name,
        dOIc: r.dOIc, dOIpct: r.dOIpct, dPpct: r.dPpct, strength: r.strength, strengthWhy: r.strength === null ? (r.why || null) : null, distPct: r.distPct, bias: TYPES[r.cls].bias,
        chart: chartUrl(R.sym, tf, k.t) });
    };
    for (const sym of this.symbols()) {
      for (const tf of tfs) {
        const R = this.compute(sym, tf, upto);
        if (!R.ok) { skipped[R.why] = (skipped[R.why] || 0) + 1; continue; }
        if (src && R.src !== src) continue;
        const k = R.candles[R.candles.length - 1]; if (!k) continue;
        if (scope === 'today') for (const c of R.candles.slice(0, -1)) for (const e of c.events) add(R, tf, c, e);
        for (const r of R.lastRows) if (r.cls) add(R, tf, k, r);
      }
    }
    rows.sort((a, b) => b.close - a.close || (b.strength ?? -1) - (a.strength ?? -1) || Math.abs(b.dOIc || 0) - Math.abs(a.dOIc || 0));
    const td = this.tradingDay(this.day);
    return { ok: true, label: LABEL, bars: 'sampled', day: this.day, tradingDay: td, ...(td ? {} : { why: NOT_TRADING }), scope, asOf: new Date(upto).toISOString(), count: rows.length, rows: rows.slice(0, limit), skipped,
      columns: ['Time', 'Underlying', 'Strike', 'CE/PE', 'Type', 'OI Δ (contracts)', 'OI Δ %', 'Premium Δ %', 'Strength', 'Distance from spot %', 'Bias', 'Chart'],
      note: 'Time = the candle\'s close. scope today = the day\'s strong CW / PW / CSC / PSC events (strength ≥ marker_min_strength) + every class on the last closed candle. Bias = the classic reading of the type (CALL writing = resistance = bearish), not a measured forecast: OI build-up readings measured no edge (docs/204 §0).' };
  }

  /* ── per minute: write the newly closed 5- and 15-minute candles; resolve outcomes ─────────── */
  tick(t = this.now()) {
    const day = ymd(t); if (this.day !== day) this.setDay(day);
    if (!this.tradingDay(day)) return 0;                       // no session: nothing to close, nothing to write
    const lines = [];
    for (const sym of this.symbols()) for (const tf of PERSIST_TFS) {
      const R = this.compute(sym, tf, t); if (!R.ok) continue;
      const key = `${sym}|${tf}`; const done = this.persisted.get(key) || 0;
      for (const k of R.candles) {
        if (k.close <= done) continue;
        lines.push(JSON.stringify({ k: 'candle', sym, src: R.src, tf, t: k.t, close: k.close, spot: k.spot, atm: k.atm, lot: R.lot,
          rows: k.crow || [],
          netCE: k.netCE, netPE: k.netPE, pcr: k.pcr, ceWall: k.ceWall, peWall: k.peWall, shifts: k.shifts }));
        this.persisted.set(key, k.close);
      }
      for (const k of R.candles) if (k.close <= (this.persisted.get(key) || 0)) k.crow = null;   // persisted: the compact rows are no longer held
    }
    if (lines.length) { this._append(this.file(day), lines); this.stats.candlesWritten += lines.length; }
    this.resolveOutcomes(t);
    return lines.length;
  }

  /**
   * The alert-grade detections of the last closed candle (tf = snapshot_min), for alerts-engine.
   * heavy: CW / PW with strength ≥ alert_heavy_strength · covering: CSC / PSC with strength ≥
   * alert_covering_strength and the strike within wall_near_atr × ATR of spot (ATR14 of 5-min bars).
   */
  detections(t = this.now(), { minContracts = 0 } = {}) {
    const c = this.cfg(), tf = TFS.includes(c.snapshot_min) ? c.snapshot_min : 5;
    const out = [], why = {};
    const cur = Math.min(minIST(t) - OPEN - 1, NMIN - 1);
    for (const sym of this.symbols()) {
      const R = this.compute(sym, tf, t); if (!R.ok || !R.candles.length) continue;
      const k = R.candles[R.candles.length - 1];
      if (t - k.close > 2 * 60e3) continue;                       // only the candle that has just closed
      const X = this.series(sym);
      let atr = null;
      for (const r of R.lastRows) {
        if (!isNum(r.strength) || !isNum(r.dOIc) || Math.abs(r.dOIc) < minContracts) continue;
        if ((r.cls === 'CW' || r.cls === 'PW') && r.strength >= c.alert_heavy_strength) out.push({ kind: 'heavy', sym, src: R.src, tf, candle: k, row: r, spot: k.spot, lot: R.lot, expiry: R.expiry });
        else if ((r.cls === 'CSC' || r.cls === 'PSC') && r.strength >= c.alert_covering_strength) {
          if (atr === null) atr = (X.spot && atrFromMinutes(X.spot, c.atr_tf, cur, c.atr_len)) || false;
          if (!atr || !isNum(k.spot)) { why['no ATR yet (needs 15 closed 5-min bars of spot)'] = (why['no ATR yet (needs 15 closed 5-min bars of spot)'] || 0) + 1; continue; }
          const dist = Math.abs(r.strike - k.spot);
          if (dist > c.wall_near_atr * atr) { why['covering not near spot'] = (why['covering not near spot'] || 0) + 1; continue; }
          out.push({ kind: 'covering', sym, src: R.src, tf, candle: k, row: r, spot: k.spot, lot: R.lot, expiry: R.expiry, atr: r2(atr), distAtr: r2(dist / atr) });
        }
      }
    }
    return { detections: out, skips: why, tf, config: c };
  }

  /* ── forward outcome log (like rule #7): spot 15 / 30 / 60 min after each alert and at the close ── */
  recordAlert(x) {
    if (this.readOnly) return null;
    const day = ymd(x.at); if (this.day !== day) this.setDay(day);
    const row = { kind: 'alert', id: x.id, day, at: x.at, hm: hm(minIST(x.at)), sym: x.sym, rule: x.rule, cls: x.cls, strike: x.strike, type: x.type, strength: x.strength, price: x.spot, expect: TYPES[x.cls] ? TYPES[x.cls].expect : 0 };
    if (this.pending.has(row.id)) return row;
    this._append(this.outFile(day), [JSON.stringify(row)]); this.pending.set(row.id, { row, done: new Set() }); this.stats.alertsLogged++;
    return row;
  }
  resolveOutcomes(t = this.now()) {
    const rows = [], tol = 10;
    for (const [id, p] of this.pending) {
      const A = p.row, X = this.series(A.sym);
      const closeAt = dayStart(A.day) + CLOSE * 60e3;
      for (const h of ['15', '30', '60', 'close']) {
        if (p.done.has(h)) continue;
        let row = null;
        const target = h === 'close' ? null : A.at + Number(h) * 60e3;
        if (h === 'close') {
          if (t < closeAt + 60e3) continue;
          const v = X ? valAt(X.spot, NMIN - 1 - tol, NMIN - 1, true) : null;
          row = v && OPEN + v.i > minIST(A.at) ? this._outcome(A, h, v) : { kind: 'outcome', id, h, known: false, why: `no spot in the last ${tol} min before the close` };
        } else if (target > closeAt) row = { kind: 'outcome', id, h, known: false, why: 'horizon is after the close' };
        else {
          if (t < target + 60e3) continue;
          const s0 = minIST(target) - OPEN;
          let v = null; if (X) for (let i = s0; i <= Math.min(NMIN - 1, s0 + tol); i++) { const x = X.spot[i]; if (x > 0) { v = { v: x, i }; break; } }
          if (v) row = this._outcome(A, h, v);
          else if (t > target + (tol + 1) * 60e3) row = { kind: 'outcome', id, h, known: false, why: `no spot in [${hm(minIST(target))}, +${tol} min]` };
        }
        if (!row) continue;
        p.done.add(h); this._append(this.outFile(A.day), [JSON.stringify(row)]); rows.push(row); this.stats.outcomes++;
      }
      if (p.done.size >= 4) this.pending.delete(id);
    }
    return rows;
  }
  _outcome(A, h, v) {
    const movePct = (v.v - A.price) / A.price * 100;
    return { kind: 'outcome', id: A.id, h, known: true, hm: hm(OPEN + v.i), price: v.v, movePct: r2(movePct), hit: A.expect ? Math.sign(movePct) === A.expect : null };
  }
  scorecard({ force = false } = {}) {
    const t = this.now(); if (!force && this._sc && t - this._scAt < 10 * 60e3) return this._sc;
    let files = []; try { files = fs.readdirSync(this.dir).filter((f) => /^outcomes-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort(); } catch (_) {}
    const A = new Map(), O = [];
    for (const f of files) for (const r of readJsonl(path.join(this.dir, f))) { if (r.kind === 'alert') A.set(r.id, r); else if (r.kind === 'outcome') O.push(r); }
    const by = {};
    for (const a of A.values()) { const B = by[a.cls] || (by[a.cls] = { cls: a.cls, name: TYPES[a.cls] ? TYPES[a.cls].name : a.cls, alerts: 0, h: {} }); B.alerts++; }
    for (const o of O) { const a = A.get(o.id); if (!a || !by[a.cls]) continue; const H = by[a.cls].h[o.h] || (by[a.cls].h[o.h] = { n: 0, hits: 0, unknown: 0 }); if (!o.known || o.hit === null) { H.unknown++; continue; } H.n++; if (o.hit) H.hits++; }
    for (const B of Object.values(by)) { for (const H of Object.values(B.h)) H.hitPct = H.n >= 30 ? r1(H.hits / H.n * 100) : null; B.n60 = B.h['60'] ? B.h['60'].n : 0; B.measured = B.n60 >= 30; }
    this._sc = { ok: true, files: files.length, alerts: A.size, byType: by, gate: 'hit % shown from n ≥ 30; a type is "unmeasured" until its 60-min horizon has n ≥ 30', hit: 'the spot at the horizon moved the way the classic reading implies (CW, PSC ↓; PW, CSC ↑)' };
    this._scAt = t; return this._sc;
  }
  measuredOf(cls) { const B = this.scorecard().byType[cls]; return B ? { measured: B.measured, n: B.n60, hitPct: B.measured ? B.h['60'].hitPct : null } : { measured: false, n: 0, hitPct: null }; }

  status() {
    return { ok: true, day: this.day, dir: this.dir, indexSymbols: [...this.idx.keys()], stockSymbols: this._groups().size, stats: this.stats, pending: this.pending ? this.pending.size : 0, config: this.cfg(), label: LABEL };
  }
}

function defaultLotOf(sym, expiry, src) {
  if (src === 'INDEX') { try { return require('./instrument-registry').lotSize(sym); } catch (_) { return null; } }
  try { const dc = require('./dhan-contracts'); const r = dc.contracts(sym, { today: expiry || undefined }).find((x) => x.expiry === expiry); if (r && r.lot_size > 0) return r.lot_size; } catch (_) {}
  try { const v = require('./nse-sources').lotOf(sym); if (v > 0) return v; } catch (_) {}
  return null;
}
function readJsonl(f) {
  let txt; try { txt = fs.readFileSync(f, 'utf8'); } catch (_) { return []; }
  const out = []; for (const l of txt.split('\n')) { if (!l) continue; try { out.push(JSON.parse(l)); } catch (_) {} }
  return out;
}

/* tell config/option-system.json which keys this module reads (its settings page shows consumers per key) */
try {
  const OC = require('./option-config.js');
  if (OC && typeof OC.registerConsumer === 'function') {
    const keys = ['writing.snapshot_min', 'writing.oi_change_min_pct', 'writing.premium_change_min_pct', 'writing.marker_min_strength', 'writing.alert_heavy_strength',
      'writing.alert_covering_strength', 'writing.lines_top_n', 'universe.stock_strikes_each_side', 'universe.index_strikes_each_side', 'oi.wall_near_atr', 'oi.wall_shift_strikes'];
    OC.registerConsumer('writing-flow', keys.map((key) => ({ key, target: 'writing-flow.js ' + key.split('.')[1], status: 'wired', applies: 'next candle (read on every computation)',
      note: key === 'universe.stock_strikes_each_side' ? 'filters the recorded ladder; the ladder itself is ATM ±3 until blast-ladder is widened' : '' })));
  }
} catch (_) { /* option-config missing or a key not in its schema: loadConfig() falls back to the spec defaults and says so */ }

/* one instance per process: alerts-engine feeds it, the HTTP mount reads it */
let _shared = null;
function shared(deps) { if (!_shared) _shared = new WritingFlow(deps || {}); return _shared; }

module.exports = { WritingFlow, shared, isTradingDay: defaultIsTradingDay, NOT_TRADING, classify, strengthOf, valAt, atrFromMinutes, fmtC, chartUrl, loadConfig, TYPES, TFS, SPEC, LOCAL, LABEL, OPEN, CLOSE, NMIN, INDICES };
