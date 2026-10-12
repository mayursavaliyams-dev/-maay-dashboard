'use strict';
/**
 * highlow-zones.js — HIGH-LOW ZONES (owner's high-low spec, steps 2B-2D; docs/222). Backend only, no route, no page
 * (the page is S2's), no broker call, no order code. Pure functions over data handed in; read by bt-highlow.js
 * (the 12-month real-premium backtest) and, later, by a live mount.
 *
 * 2B  LEVEL MAP per underlying — every level known at time T (nothing after T is read):
 *       PDH / PDL     previous session high / low
 *       PWH / PWL     previous calendar week (Mon-Sun) high / low
 *       ORBH / ORBL   today's opening range, 1-min bars orb_start ≤ m < orb_end (09:15-09:18); known from orb_end
 *       VWAP_UP / VWAP_DN   session VWAP ± vwap_band_sd σ (volume weighted, hlc3; an index has no volume → none)
 *       CPR_TC / CPR_BC     central pivot range of the previous session: P = (H+L+C)/3, BC = (H+L)/2, TC = 2P − BC
 *       CE_WALL / PE_WALL   biggest CE OI strike above spot (resistance) / PE OI strike below spot (support) —
 *                           iv-oi-ema.wallsOf, the live rule
 *       MAX_CW / MAX_PW     the strike with the most CE / PE OI ADDED today while its premium FELL (writing-flow
 *                           classify → CW / PW), day's first candle → the candle ending at T
 *     Levels within zone_merge_atr × ATR(daily, atr_period) merge into one ZONE (anchor rule: a level joins the zone
 *     while it is ≤ that distance above the zone's lowest level). strength = number of levels, capped at strength_cap.
 *
 * 2C  ENTRY CONFIRMATION on CLOSED 5-min candles (no repaint):
 *       A  touch: the previous close was outside the zone (above → LOW zone / support, below → HIGH zone /
 *          resistance) and A's low (high) reaches the zone; the zone (strength ≥ min_zone_strength) is the one
 *          known at A's START (built from data closed by then)
 *       A  rejection: A does not close through the zone and its lower (upper) wick ≥ wick_min_pct % of its range
 *       B  the NEXT candle closes back away: above max(zone top, A close) for a LOW zone (mirror for HIGH)
 *       vol   A's volume ≥ vol_x × the average of the vol_avg candles before A (index: no volume → null)
 *       writers  at the strike nearest the zone, over writers_window_min ending at B's close: PUT writing (LOW zone)
 *          / CALL writing (HIGH zone) by writing-flow classify with option-system writing.* thresholds and ≥ 1 lot of
 *          OI change. No OI for that strike → null (stated).
 *       market   NIFTY (an index: itself) 15-min EMA fast/slow NOT trending hard against (reversal-engine
 *          marketState, the live rule); sector: no sector series → not used (stated)
 *     A close THROUGH the zone (LOW: close < zone low; HIGH: close > zone high) = "Zone broken" (with "writers
 *     covering" when PSC / CSC at that strike) → no trade from that price range for the rest of the day.
 *
 * 2D  SCORE 1-10 ± and SIDE. CALL at a LOW zone (bounce), PUT at a HIGH zone (rejection); ATM + OTM1. Side is
 *     CALL / PUT only when every confirmation holds (null allowed for a check whose data does not exist, unless
 *     missing_data_blocks) AND every gate passes — the live gates of iv-oi-ema (expected move ≥ breakeven, time,
 *     IV TOO HIGH, spread, option volume, F&O ban, entry window, expiry, event day) plus "room to the next zone ≥
 *     room_to_run_x × the spot move needed for +target_pct %". Missing input → the gate FAILS (fail closed).
 *
 * Config: config/highlow.json (validated: unknown key → error) + config/option-system.json (session, gates,
 * option_trade, writing, ema). Adding a "highlow" section to option-system.json needs the owner.
 */
const fs = require('fs');
const path = require('path');
const IOE = require('./iv-oi-ema.js');
const WF = require('./writing-flow.js');

const CONFIG_FILE = path.join(__dirname, 'config', 'highlow.json');
const IST = 330 * 60000;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const hhmm = (s) => Number(String(s).slice(0, 2)) * 60 + Number(String(s).slice(3, 5));
const minOf = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const TF_MIN = 5;
const LEVEL_TYPES = Object.freeze(['PDH', 'PDL', 'PWH', 'PWL', 'ORBH', 'ORBL', 'VWAP_UP', 'VWAP_DN', 'CPR_TC', 'CPR_BC', 'CE_WALL', 'PE_WALL', 'MAX_CW', 'MAX_PW']);

/* ═════════════════════════ config ═════════════════════════ */
const SCHEMA = Object.freeze({
  zone_merge_atr: ['number', 0.01, 5], atr_period: ['int', 2, 100], strength_cap: ['int', 1, 50], min_zone_strength: ['int', 1, 50],
  orb_start: ['time'], orb_end: ['time'], vwap_band_sd: ['number', 0.1, 5], wick_min_pct: ['number', 1, 100], vol_x: ['number', 0, 20],
  vol_avg: ['int', 1, 200], writers_window_min: ['int', 5, 120], require_writers: ['bool'], require_volume: ['bool'], require_market: ['bool'],
  missing_data_blocks: ['bool'], one_trade_per_zone_per_day: ['bool'], score_weights: ['weights'], strength_bonus_at: ['int', 1, 50],
});
const WEIGHT_KEYS = Object.freeze(['strength', 'rejection', 'close_away', 'volume', 'writers', 'market', 'room']);
/** → { ok, errors[] }. Unknown key → error (keys starting with "_" are comments). Every key required. */
function validate(c) {
  const errors = [];
  if (!c || typeof c !== 'object' || Array.isArray(c)) return { ok: false, errors: ['config is not an object'] };
  for (const k of Object.keys(c)) if (!k.startsWith('_') && !(k in SCHEMA)) errors.push(`unknown key "${k}"`);
  for (const [k, s] of Object.entries(SCHEMA)) {
    const v = c[k];
    if (v === undefined) { errors.push(`missing key "${k}"`); continue; }
    if (s[0] === 'number' || s[0] === 'int') {
      if (!isNum(v) || (s[0] === 'int' && !Number.isInteger(v)) || v < s[1] || v > s[2]) errors.push(`"${k}" must be ${s[0]} in [${s[1]}, ${s[2]}] (got ${JSON.stringify(v)})`);
    } else if (s[0] === 'bool') { if (typeof v !== 'boolean') errors.push(`"${k}" must be true / false`); }
    else if (s[0] === 'time') { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) errors.push(`"${k}" must be HH:MM`); }
    else if (s[0] === 'weights') {
      if (!v || typeof v !== 'object') { errors.push(`"${k}" must be an object`); continue; }
      for (const w of Object.keys(v)) if (!WEIGHT_KEYS.includes(w)) errors.push(`unknown key "${k}.${w}"`);
      for (const w of WEIGHT_KEYS) if (!isNum(v[w]) || v[w] < 0 || v[w] > 10) errors.push(`"${k}.${w}" must be a number in [0, 10]`);
    }
  }
  if (!errors.length && hhmm(c.orb_end) <= hhmm(c.orb_start)) errors.push('"orb_end" must be after "orb_start"');
  return { ok: !errors.length, errors };
}
/** read + validate config/highlow.json (or `file`); throws naming every bad key */
function loadConfig(file = process.env.HIGHLOW_CONFIG || CONFIG_FILE) {
  /* T43 (2026-10-12): read through safe-write (validated read, .bak recovery, throws on corrupt / absent — never a
     default) — the module enters server.js's require graph with highlow.mount.js, so the perf ratchet counts it */
  const c = require('./safe-write.js').readJsonSync(file);
  const v = validate(c);
  if (!v.ok) throw new Error(`config/highlow.json invalid: ${v.errors.join('; ')}`);
  return c;
}
/** the option-system numbers this module reads (one place, so a live mount and the backtest read the same) */
function optionSystem() { return IOE.loadConfig(); }
const rawMax = (cfg) => WEIGHT_KEYS.reduce((a, k) => a + cfg.score_weights[k], 0);

/* ═════════════════════════ 2B — levels ═════════════════════════ */
/** previous session's {high, low, close} from daily bars strictly before `day` */
function prevDay(daily, day) { for (let i = daily.length - 1; i >= 0; i--) if (daily[i].day < day) return daily[i]; return null; }
/** previous calendar week (Mon-Sun before the week of `day`) high / low; null when no session in it */
function prevWeek(daily, day) {
  const d = new Date(day + 'T00:00:00Z'); const dow = (d.getUTCDay() + 6) % 7;      // Mon = 0
  const mon = new Date(d.getTime() - dow * 86400e3).toISOString().slice(0, 10);
  const pmon = new Date(Date.parse(mon + 'T00:00:00Z') - 7 * 86400e3).toISOString().slice(0, 10);
  let h = -Infinity, l = Infinity, n = 0;
  for (const b of daily) if (b.day >= pmon && b.day < mon) { if (b.high > h) h = b.high; if (b.low < l) l = b.low; n++; }
  return n ? { high: h, low: l, from: pmon, sessions: n } : null;
}
/** CPR of a session {high, low, close} → { p, tc, bc } with tc ≥ bc */
function cpr(b) {
  if (!b || !isNum(b.high) || !isNum(b.low) || !isNum(b.close)) return null;
  const p = (b.high + b.low + b.close) / 3, bc = (b.high + b.low) / 2, tc = 2 * p - bc;
  return { p, tc: Math.max(tc, bc), bc: Math.min(tc, bc) };
}
/** opening range from 1-min rows {ts, m, high, low}: complete only (every minute present) and only once T ≥ end */
function orbRange(rows1m, T, cfg) {
  const a = hhmm(cfg.orb_start), b = hhmm(cfg.orb_end);
  if (minOf(T) < b) return null;
  const w = rows1m.filter((r) => r.m >= a && r.m < b && r.ts + 60e3 <= T);
  if (w.length !== b - a) return null;
  return { high: Math.max(...w.map((r) => r.high)), low: Math.min(...w.map((r) => r.low)) };
}
/** session VWAP ± sd from 1-min rows that ENDED by T (no volume → null) */
function vwapAt(rows1m, T, sd) {
  const c = rows1m.filter((r) => r.ts + 60e3 <= T).map((r) => ({ t: r.ts, h: r.high, l: r.low, c: r.close, v: r.volume }));
  if (!c.length) return null;
  const v = IOE.vwapBands(c, sd); const last = v[v.length - 1];
  return last && isNum(last.vwap) ? { vwap: last.vwap, up: last.up, dn: last.dn } : null;
}
/** the bar of a 5-min series that ENDS exactly at T */
function barEnding(bars, T) { if (!bars) return null; for (let i = bars.length - 1; i >= 0; i--) { const e = bars[i].t + TF_MIN * 60e3; if (e === T) return bars[i]; if (e < T) return null; } return null; }
/** chain at T from the day's legs (Map 'CE|k' → bars) — the candle ending at T — plus EOD OI for strikes not held */
function chainAt(legs, T, eod = null) {
  const by = new Map();
  for (const [key, bars] of legs || []) {
    const [type, ks] = key.split('|'); const k = Number(ks);
    const b = barEnding(bars, T); if (!b || !isNum(b.oi)) continue;
    const row = by.get(k) || { k, ce: null, pe: null }; row[type === 'CE' ? 'ce' : 'pe'] = { oi: b.oi, ltp: b.c }; by.set(k, row);
  }
  if (eod) for (const [k, o] of eod) {
    const row = by.get(k) || { k, ce: null, pe: null, eod: true };
    if (!row.ce && isNum(o.ce)) row.ce = { oi: o.ce, ltp: null, eod: true };
    if (!row.pe && isNum(o.pe)) row.pe = { oi: o.pe, ltp: null, eod: true };
    by.set(k, row);
  }
  return { strikes: [...by.values()].sort((a, b) => a.k - b.k) };
}
/** max CE / PE writing strike: OI added (units) from the day's first candle to the candle ending at T, premium down */
function maxWriting(legs, T, wcfg, lot) {
  const best = { CE: null, PE: null };
  for (const [key, bars] of legs || []) {
    const [type, ks] = key.split('|'); const k = Number(ks);
    const first = bars.find((b) => b.t + TF_MIN * 60e3 <= T && isNum(b.oi) && b.oi > 0 && b.c > 0);
    const now = barEnding(bars, T);
    if (!first || !now || first === now || !isNum(now.oi) || !(now.c > 0)) continue;
    const dOi = now.oi - first.oi, oiPct = dOi / first.oi * 100, premPct = (now.c - first.c) / first.c * 100;
    if (isNum(lot) && Math.abs(dOi) < lot) continue;
    const cls = WF.classify(type, oiPct, premPct, wcfg);
    if (cls !== (type === 'CE' ? 'CW' : 'PW')) continue;
    if (!best[type] || dOi > best[type].added) best[type] = { k, added: dOi, oiPct: r2(oiPct), premPct: r2(premPct) };
  }
  return best;
}
/**
 * Every level known at T. inp: { day, daily (prior sessions), rows1m (today), legs, eod, spot, lot }.
 * → { levels: [{ type, price }], missing: [type…] (no data → not a level, never 0) }
 */
function buildLevels(inp, T, cfg, ocfg) {
  const levels = [], missing = [];
  /* inp.withhold (optional, T43 live mount): { TYPE: reason } — a level whose input is known to be incomplete (e.g. the
     previous session is not in the daily file) is reported missing instead of being computed from stale bars */
  const W = inp.withhold || null;
  const add = (type, v) => { if (!(W && W[type]) && isNum(v) && v > 0) levels.push({ type, price: v }); else missing.push(type); };
  const pd = prevDay(inp.daily || [], inp.day);
  add('PDH', pd && pd.high); add('PDL', pd && pd.low);
  const pw = prevWeek(inp.daily || [], inp.day);
  add('PWH', pw && pw.high); add('PWL', pw && pw.low);
  const orb = orbRange(inp.rows1m || [], T, cfg);
  add('ORBH', orb && orb.high); add('ORBL', orb && orb.low);
  const vw = vwapAt(inp.rows1m || [], T, cfg.vwap_band_sd);
  add('VWAP_UP', vw && vw.up); add('VWAP_DN', vw && vw.dn);
  const c = cpr(pd);
  add('CPR_TC', c && c.tc); add('CPR_BC', c && c.bc);
  const spot = isNum(inp.spot) ? inp.spot : null;
  const ch = chainAt(inp.legs, T, inp.eod);
  const w = spot ? IOE.wallsOf(ch, spot) : { ce: [], pe: [] };
  add('CE_WALL', w.ce[0] && w.ce[0].k); add('PE_WALL', w.pe[0] && w.pe[0].k);
  const mw = maxWriting(inp.legs, T, ocfg.writing, inp.lot);
  add('MAX_CW', mw.CE && mw.CE.k); add('MAX_PW', mw.PE && mw.PE.k);
  return { levels, missing };
}
/** merge levels into zones: sorted by price; a level joins the open zone while ≤ dist above the zone's first level */
function mergeZones(levels, atr, cfg) {
  if (!(atr > 0)) return [];
  const dist = cfg.zone_merge_atr * atr;
  const L = levels.filter((x) => isNum(x.price)).slice().sort((a, b) => a.price - b.price || (a.type < b.type ? -1 : 1));
  const zones = []; let cur = null;
  for (const x of L) {
    if (cur && x.price - cur.lo <= dist + 1e-9) { cur.levels.push(x); cur.hi = x.price; continue; }
    cur = { lo: x.price, hi: x.price, levels: [x] }; zones.push(cur);
  }
  return zones.map((z) => ({ lo: z.lo, hi: z.hi, mid: (z.lo + z.hi) / 2, count: z.levels.length, strength: Math.min(cfg.strength_cap, z.levels.length),
    types: [...new Set(z.levels.map((x) => x.type))].sort(), levels: z.levels }));
}
/** the zone map at T (levels + zones + what was missing) — the live / page snapshot */
function zonesAt(inp, T, cfg, ocfg) {
  const { levels, missing } = buildLevels(inp, T, cfg, ocfg);
  return { at: T, atr: inp.atrDaily, mergeDist: isNum(inp.atrDaily) ? cfg.zone_merge_atr * inp.atrDaily : null, levels, missing, zones: mergeZones(levels, inp.atrDaily, cfg) };
}

/* ═════════════════════════ 2C — confirmation ═════════════════════════ */
/** role of a touch: previous close above the zone → LOW (support); below → HIGH (resistance); inside → null */
function touchRole(prevClose, zone) { if (!isNum(prevClose)) return null; if (prevClose > zone.hi) return 'LOW'; if (prevClose < zone.lo) return 'HIGH'; return null; }
const touches = (bar, role, zone) => (role === 'LOW' ? bar.l <= zone.hi : bar.h >= zone.lo);
const closesThrough = (bar, role, zone) => (role === 'LOW' ? bar.c < zone.lo : bar.c > zone.hi);
/** rejection wick: LOW → lower wick (min(o,c) − l), HIGH → upper wick (h − max(o,c)), as % of the range */
function wickPct(bar, role) {
  const rng = bar.h - bar.l; if (!(rng > 0)) return null;
  const w = role === 'LOW' ? Math.min(bar.o, bar.c) - bar.l : bar.h - Math.max(bar.o, bar.c);
  return 100 * w / rng;
}
function isRejection(bar, role, zone, cfg) {
  if (!touches(bar, role, zone) || closesThrough(bar, role, zone)) return { ok: false, wickPct: wickPct(bar, role) };
  const w = wickPct(bar, role);
  return { ok: isNum(w) && w >= cfg.wick_min_pct, wickPct: r2(w) };
}
/** B closes back away from the zone and beyond A's close */
function closesAway(B, A, role, zone) { return role === 'LOW' ? B.c > Math.max(zone.hi, A.c) : B.c < Math.min(zone.lo, A.c); }
/** A's volume vs the average of the n candles before it (bars = continuous series, iA = A's index); null without volume */
function volumeCheck(bars, iA, cfg) {
  const a = bars[iA]; if (!a || !isNum(a.v) || !(iA >= cfg.vol_avg)) return { ok: null, x: null, why: !a || !isNum(a.v) ? 'no volume (index)' : 'warming up' };
  const prior = bars.slice(iA - cfg.vol_avg, iA).map((b) => b.v);
  if (prior.some((v) => !isNum(v))) return { ok: null, x: null, why: 'no volume in the average window' };
  const avg = prior.reduce((s, v) => s + v, 0) / prior.length; if (!(avg > 0)) return { ok: null, x: null, why: 'average volume 0' };
  const x = a.v / avg; return { ok: x >= cfg.vol_x, x: r2(x), why: null };
}
/** nearest listed strike to a price among the day's strikes */
function nearestStrike(strikes, price) { if (!strikes || !strikes.length || !isNum(price)) return null; return strikes.reduce((a, k) => (Math.abs(k - price) < Math.abs(a - price) ? k : a), strikes[0]); }
/**
 * writers at the zone strike over [T − window, T]: LOW zone → PE, HIGH → CE. writing-flow classify + ≥ 1 lot.
 * → { ok (adding), covering, cls, k, type, oiPct, premPct } ; ok null when the strike has no OI candle at both ends.
 */
function writersAt(legs, strikes, zone, role, T, cfg, ocfg, lot) {
  const type = role === 'LOW' ? 'PE' : 'CE';
  const k = nearestStrike(strikes, zone.mid);
  const bars = isNum(k) ? legs.get(`${type}|${k}`) : null;
  const now = barEnding(bars, T), then = barEnding(bars, T - cfg.writers_window_min * 60e3);
  if (!now || !then || !isNum(now.oi) || !isNum(then.oi) || !(then.oi > 0) || !(then.c > 0)) return { ok: null, covering: null, cls: null, k, type, why: `no ${type} ${k} OI candle at both ends of the window` };
  const dOi = now.oi - then.oi, oiPct = dOi / then.oi * 100, premPct = (now.c - then.c) / then.c * 100;
  const big = !isNum(lot) || Math.abs(dOi) >= lot;
  const cls = big ? WF.classify(type, oiPct, premPct, ocfg.writing) : null;
  const add = type === 'CE' ? 'CW' : 'PW', cov = type === 'CE' ? 'CSC' : 'PSC';
  return { ok: cls === add, covering: cls === cov, cls, k, type, oiPct: r2(oiPct), premPct: r2(premPct), why: null };
}
const marketOk = (st, role) => (!st || st.v === null || st.v === undefined ? null : role === 'LOW' ? st.hard !== 'DOWN' : st.hard !== 'UP');
const overlaps = (z, r) => z.lo <= r.hi && z.hi >= r.lo;

/**
 * Scan one session on CLOSED 5-min candles. Reads only data that had closed by each decision (tested by a poison
 * test: changing every bar after a signal changes nothing up to it).
 * inp: { sym, day, isIndex, bars5 (continuous underlying 5-min bars incl. earlier days: {t, m, day, o, h, l, c, v}),
 *        rows1m (today's 1-min rows {ts, m, open, high, low, close, volume}), daily (prior sessions), atrDaily,
 *        legs (Map 'CE|k' → today's 5-min option bars {t, c, oi, v}), strikes, eod (Map k → {ce, pe}) | null, lot,
 *        market (ms) → { v, hard } }
 * → { events: [{ kind: 'signal' | 'broken' | 'failed', … }] }
 */
function scanDay(inp, cfg, ocfg) {
  const events = [];
  const idx = []; for (let i = 0; i < inp.bars5.length; i++) if (inp.bars5[i].day === inp.day) idx.push(i);
  const broken = [], traded = [];
  let pending = [];
  const blocked = (z) => broken.some((r) => overlaps(z, r)) || (cfg.one_trade_per_zone_per_day && traded.some((r) => overlaps(z, r)));
  for (const i of idx) {
    const bar = inp.bars5[i], end = bar.t + TF_MIN * 60e3;
    /* 1) the pending sequences: this bar is B */
    const next = [];
    for (const p of pending) {
      if (blocked(p.zone)) continue;
      if (closesThrough(bar, p.role, p.zone)) { const w = writersAt(inp.legs, inp.strikes, p.zone, p.role, end, cfg, ocfg, inp.lot); broken.push(p.zone); events.push({ kind: 'broken', t: end, role: p.role, zone: slimZone(p.zone), covering: w.covering, label: w.covering ? 'Zone broken — writers covering' : 'Zone broken — closed through' }); continue; }
      if (!closesAway(bar, p.A, p.role, p.zone)) { events.push({ kind: 'failed', t: end, role: p.role, zone: slimZone(p.zone), why: 'next candle did not close back away' }); continue; }
      const vol = volumeCheck(inp.bars5, p.iA, cfg);
      const wr = writersAt(inp.legs, inp.strikes, p.zone, p.role, end, cfg, ocfg, inp.lot);
      const mk = marketOk(inp.market ? inp.market(end) : null, p.role);
      const checks = { strength: p.zone.strength, rejection: { ok: true, wickPct: p.wick }, closeAway: true, volume: vol, writers: wr, market: { ok: mk } };
      const conf = confirmation(checks, cfg);
      if (!conf.ok) { events.push({ kind: 'failed', t: end, role: p.role, zone: slimZone(p.zone), why: conf.reasons.join('; '), checks }); continue; }
      traded.push(p.zone);
      events.push({ kind: 'signal', t: end, tA: p.tA, role: p.role, side: p.role === 'LOW' ? 'CALL' : 'PUT', zone: slimZone(p.zone), spot: bar.c, checks, nulls: conf.nulls, m: minOf(end) });
    }
    pending = next;
    /* 2) this bar as A: zones known at its START */
    const prev = inp.bars5[i - 1];
    if (!prev) continue;
    const Z = zonesAt({ ...inp, spot: prev.c }, bar.t, cfg, ocfg).zones;
    const cand = { LOW: null, HIGH: null };
    for (const z of Z) {
      if (blocked(z)) continue;
      const role = touchRole(prev.c, z); if (!role || !touches(bar, role, z)) continue;
      if (closesThrough(bar, role, z)) {
        if (z.strength >= cfg.min_zone_strength) { const w = writersAt(inp.legs, inp.strikes, z, role, end, cfg, ocfg, inp.lot); broken.push(z); events.push({ kind: 'broken', t: end, role, zone: slimZone(z), covering: w.covering, label: w.covering ? 'Zone broken — writers covering' : 'Zone broken — closed through' }); }
        continue;
      }
      if (z.strength < cfg.min_zone_strength) continue;
      const rj = isRejection(bar, role, z, cfg); if (!rj.ok) continue;
      const c = cand[role];
      if (!c || z.strength > c.z.strength || (z.strength === c.z.strength && Math.abs(z.mid - bar.c) < Math.abs(c.z.mid - bar.c))) cand[role] = { z, wick: rj.wickPct };
    }
    for (const role of ['LOW', 'HIGH']) if (cand[role]) pending.push({ role, zone: cand[role].z, A: bar, iA: i, tA: end, wick: cand[role].wick });
  }
  return { events };
}
const slimZone = (z) => ({ lo: r2(z.lo), hi: r2(z.hi), mid: r2(z.mid), strength: z.strength, count: z.count, types: z.types });
/** the confirmation verdict: rejection + close-away required; volume / writers / market must be true (null = no data) */
function confirmation(ch, cfg) {
  const reasons = [], nulls = [];
  if (!(ch.strength >= cfg.min_zone_strength)) reasons.push(`zone strength ${ch.strength} < ${cfg.min_zone_strength}`);
  if (!ch.rejection || !ch.rejection.ok) reasons.push('no rejection candle');
  if (!ch.closeAway) reasons.push('no close back away');
  const req = [['volume', cfg.require_volume, ch.volume && ch.volume.ok, `volume < ${cfg.vol_x}× avg${cfg.vol_avg}`],
    ['writers', cfg.require_writers, ch.writers && ch.writers.ok, 'writers not adding at the zone strike'],
    ['market', cfg.require_market, ch.market && ch.market.ok, 'NIFTY trending hard against']];
  for (const [k, need, v, why] of req) {
    if (!need) continue;
    if (v === null || v === undefined) { nulls.push(k); if (cfg.missing_data_blocks) reasons.push(`${k}: no data`); }
    else if (v === false) reasons.push(why);
  }
  return { ok: !reasons.length, reasons, nulls };
}

/* ═════════════════════════ 2D — score, gates, side ═════════════════════════ */
/** room to the next zone beyond spot in the side's direction (any strength), excluding the traded zone */
function nextZone(zones, spot, side, traded) {
  const z = zones.filter((x) => !(traded && overlaps(x, traded)));
  if (side === 'CALL') { const a = z.filter((x) => x.lo > spot).sort((p, q) => p.lo - q.lo); return a[0] || null; }
  const a = z.filter((x) => x.hi < spot).sort((p, q) => q.hi - p.hi); return a[0] || null;
}
function gateRoomZone({ side, spot, zone, premium, delta }, ocfg) {
  const L = 'Room to next zone';
  if (!(spot > 0) || !(premium > 0) || !isNum(delta) || delta === 0) return { id: 'room', label: L, status: 'FAIL', reason: 'data missing: spot / premium / delta', missing: true };
  if (!zone) return { id: 'room', label: L, status: 'FAIL', reason: `data missing: no zone ${side === 'CALL' ? 'above' : 'below'} spot`, missing: true };
  const need = (ocfg.option_trade.target_pct / 100) * premium / Math.abs(delta);
  const dist = side === 'CALL' ? zone.lo - spot : spot - zone.hi;
  const ok = dist >= ocfg.gates.room_to_run_x * need;
  return { id: 'room', label: L, status: ok ? 'PASS' : 'FAIL', reason: `next zone ${r2(side === 'CALL' ? zone.lo : zone.hi)}: ${r2(dist)} pts vs ${ocfg.gates.room_to_run_x} × ${r2(need)} needed for +${ocfg.option_trade.target_pct}%`, distPts: dist, needPts: need };
}
/** score: raw = Σ weights of the checks that hold; shown = clamp(round(raw × 10 / rawMax), 1, 10); sign + CALL / − PUT */
function scoreOf(sig, roomOk, cfg) {
  const W = cfg.score_weights, c = sig.checks, parts = [];
  const st = c.strength >= cfg.strength_bonus_at ? W.strength : c.strength >= cfg.min_zone_strength ? W.strength / 2 : 0;
  parts.push(['strength', st]);
  parts.push(['rejection', c.rejection && c.rejection.ok ? W.rejection : 0]);
  parts.push(['close_away', c.closeAway ? W.close_away : 0]);
  parts.push(['volume', c.volume && c.volume.ok === true ? W.volume : 0]);
  parts.push(['writers', c.writers && c.writers.ok === true ? W.writers : 0]);
  parts.push(['market', c.market && c.market.ok === true ? W.market : 0]);
  parts.push(['room', roomOk ? W.room : 0]);
  const raw = parts.reduce((a, p) => a + p[1], 0), max = rawMax(cfg);
  const shown = clamp(Math.round(raw * 10 / max), 1, 10);
  return { raw, rawMax: max, shown, signed: sig.side === 'PUT' ? -shown : shown, parts: Object.fromEntries(parts) };
}
/**
 * Side for a confirmed signal. o: { spot, premium, delta, bid, ask, volUnits, lot, ivNow, ivc {avg7, pct, pctDays},
 * eventDays, eventToday, isIndex, banned, sessionsLeft, atr15, atrDaily, zones (at the decision) }.
 * → { side: CALL | PUT | WAIT, reasons, gates, score }
 */
function decide(sig, o, cfg, ocfg) {
  const nz = nextZone(o.zones || [], o.spot, sig.side, sig.zone);
  const room = gateRoomZone({ side: sig.side, spot: o.spot, zone: nz, premium: o.premium, delta: o.delta }, ocfg);
  const score = scoreOf(sig, room.status === 'PASS', cfg);
  const em = IOE.expectedMove({ atr15: o.atr15, atrDaily: o.atrDaily, bars: IOE.barsLeft(sig.m, ocfg) }).value;
  const be = IOE.breakevenMove(o.premium, o.delta);
  const gates = [room, IOE.gateExpMove({ em, be }), IOE.gateTime({ m: sig.m, shown: score.shown }, ocfg),
    IOE.gateIv({ ivNow: o.ivNow, avg7: o.ivc && o.ivc.avg7, pct: o.ivc && o.ivc.pct, pctDays: o.ivc && o.ivc.pctDays, eventDays: o.eventDays }, ocfg),
    IOE.gateSpread({ bid: o.bid, ask: o.ask }, ocfg), IOE.gateVolume({ volUnits: o.volUnits, lot: o.lot }, ocfg),
    IOE.gateBan({ banned: o.banned, isIndex: o.isIndex }, ocfg), IOE.gateWindow({ m: sig.m }, ocfg),
    IOE.gateExpiry({ sessionsLeft: o.sessionsLeft }, ocfg), IOE.gateEvent({ eventToday: o.eventToday, isIndex: o.isIndex }, ocfg)];
  const reasons = gates.filter((g) => g.status !== 'PASS').map((g) => `${g.label}: ${g.reason}`);
  return { side: reasons.length ? 'WAIT' : sig.side, reasons, gates: gates.map((g) => ({ id: g.id, status: g.status, reason: g.reason })), score, nextZone: nz ? slimZone(nz) : null, em: r2(em), be: r2(be) };
}

module.exports = { CONFIG_FILE, LEVEL_TYPES, WEIGHT_KEYS, SCHEMA, validate, loadConfig, optionSystem, rawMax,
  prevDay, prevWeek, cpr, orbRange, vwapAt, barEnding, chainAt, maxWriting, buildLevels, mergeZones, zonesAt,
  touchRole, touches, closesThrough, wickPct, isRejection, closesAway, volumeCheck, nearestStrike, writersAt, marketOk, confirmation, scanDay,
  nextZone, gateRoomZone, scoreOf, decide };
