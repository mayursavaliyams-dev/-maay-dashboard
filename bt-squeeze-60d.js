#!/usr/bin/env node
'use strict';
/**
 * bt-squeeze-60d.js — T155 (owner order 2026-10-13 item 6b): INDEX SQUEEZE-BREAKOUT, 60-DAY EVENT-LEVEL BACKTEST.
 * Paper / research only: no order code, no broker call, no network (0 Dhan calls). Reads stored files, writes
 * bt-data/squeeze-60d-result.json. Report: reports/squeeze-breakout-60d-2026-10-13.md.
 *
 *   node bt-squeeze-60d.js                 the full run (≈ 1-3 min)
 *   node bt-squeeze-60d.js --dry           compute + print, write nothing
 *
 * THE RULE IS NOT RE-IMPLEMENTED. Every evaluation calls alerts-engine.js AlertsEngine.prototype.evSqueeze itself
 * (the live function), with this.cfg.rules.squeezeBreakout built exactly as the live engine builds it
 * (config/alerts.json → validateConfig → applyOptionSystem(option-system) → validateConfig). Parameters are FROZEN:
 * whatever the live engine reads today (printed + hashed in the result). Only where the candles come from changes.
 *
 * ═══════════════ PRE-REGISTERED (written 2026-10-13 ~02:30 IST, before any event / outcome was computed) ═══════════════
 *  window      the last 60 sessions ending 2026-10-12 that have ≥ 300 NIFTY 1-min bars (bt-data/nifty-1min.json).
 *  candles     official Dhan 1-min index bars (bt-data/<idx>-1min.json) → 5-min bars with candlestick-patterns.aggregate
 *              (the /api/chart/candles grid, 09:15-anchored, prices rounded to 0.01 as the route does). The window handed
 *              to the rule = 15 calendar days back (the route's default for tf 5), only bars CLOSED at the evaluation
 *              time t (start + 5 min ≤ t). t = every 5-min bar close of the session (09:20 … 15:30).
 *  indices     NIFTY, BANKNIFTY, SENSEX (the three the live engine runs it on) + FINNIFTY, MIDCPNIFTY (data exists;
 *              the live engine does not run the rule on them — reported, never decisive).
 *  EVENT       one per index per squeeze: alerts of the same index in the same session chain into one event while the
 *              gap to the previous alert of that chain is < 60 min; a gap ≥ 60 min or a new session starts a new event.
 *              Event time / direction = its FIRST alert. Later alerts are folded (counted; opposite-side ones = flips).
 *  tradeable   the first alert's time t in [session.entry_start, session.entry_end] = 09:30 … 14:45 (option-system).
 *              Events outside are counted and shown as a sensitivity ("whole session", t ≤ 15:10), never decisive.
 *  legs        ATM = the rollingoption ATM label of the signal candle (Dhan's own ATM); OTM1 = the next listed strike
 *              out of the money (CE above, PE below). Primary = ATM. UP → CE, DOWN → PE.
 *  premium     bt-data/phase4/cache/ro (Dhan rollingoption 5-min, ≤ 2026-10-09); 2026-10-12 → bt-data/official-opt-1min
 *              (Dhan official 1-min) when that contract was fetched. Signal candle = the option candle ENDING at t, with
 *              volume > 0 (else "not traded"); path = that contract's REAL candles after it (no Black-Scholes fill, no
 *              neighbour strike). Missing → unmeasured, with the reason. Never invented.
 *  exits       bt-phase4-sim.js simulate() unchanged, values from config/option-system.json: SL −30 %, half at +40 %,
 *              rest +60 % or the trail (5-min close of the underlying vs EMA21 / Supertrend 10,3, after the partial),
 *              square-off 15:15; fill = signal close + half the measured spread + 2 ticks; lots = floor(₹25,000 ÷
 *              (fill × lot)), 0 lots → "0-lot" (no ₹ result); costs charges.js.
 *  direction   HIT = the index moved the signal's way from the signal 5-min close to the 15:15 close (1-min). Wilson 95 %.
 *              (+30 min also shown.)
 *  B0          the OTHER side at the same timestamp and the same moneyness (CE ATM ↔ PE ATM; CE OTM1 ↔ PE OTM1), same
 *              exits / costs. alert-scorecard.randomSide: 2,000 seeded coin draws per paired event → PF distribution.
 *  GATE        scope = NIFTY + BANKNIFTY + SENSEX, ATM leg, tradeable events with both sides measured in ₹ (paired):
 *              n ≥ 30 EVENTS AND PF after costs ≥ 1.3 AND PF > B0 p95 → QUALIFIES FOR PAPER; else INFO_ONLY.
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = __dirname; // was hardcoded to the old PC path (C:/Users/Admin/Downloads/...) — S3 MAILBOX 11-27 07:3x
const IST = 330 * 60000;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minOf = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const hhmm = (s) => Number(String(s).slice(0, 2)) * 60 + Number(String(s).slice(3, 5));
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const r1 = (v) => (isNum(v) ? Math.round(v * 10) / 10 : null);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const median = (a) => { const b = a.filter(isNum).sort((x, y) => x - y); if (!b.length) return null; const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };

const PREREG = Object.freeze({
  sessions: 60, endDay: '2026-10-12', minBarsPerSession: 300,
  windowCalendarDays: 15,
  liveInsts: Object.freeze(['NIFTY', 'BANKNIFTY', 'SENSEX']),
  extraInsts: Object.freeze(['FINNIFTY', 'MIDCPNIFTY']),
  chainGapMin: 60,
  primaryLeg: 'ATM',
  iter: 2000, seed: 20261013,
  gate: Object.freeze({ minN: 30, minPf: 1.3 }),
  wholeSessionLastMin: 15 * 60 + 10,
  hitHorizons: Object.freeze(['sq', '30m']),
  officialStaleMin: 3,
});

/* ═════════════════════════ the frozen rule (exactly as the live engine builds it) ═════════════════════════ */
function frozenRule() {
  const AE = require(path.join(ROOT, 'alerts-engine.js'));
  const OC = require(path.join(ROOT, 'option-config.js'));
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'alerts.json'), 'utf8'));
  const v = AE.validateConfig(raw);
  const base = v.ok ? v.config : AE.defaultConfig();
  const lay = AE.applyOptionSystem(base, OC.load());
  const v2 = AE.validateConfig(lay.config);
  if (!v2.ok) throw new Error('alerts config refused: ' + v2.errors.join('; '));
  const R = JSON.parse(JSON.stringify(v2.config.rules.squeezeBreakout));
  return { R, hash: crypto.createHash('sha1').update(JSON.stringify(R)).digest('hex').slice(0, 12), configOk: v.ok };
}

/* ═════════════════════════ candles (the /api/chart/candles shape) ═════════════════════════ */
/** 1-min rows [{ts, open, high, low, close}] (all days, time order) → route candles [[ms, o, h, l, c]] on the 5-min grid */
function routeCandles(rows, tf = 5) {
  const CP = require(path.join(ROOT, 'candlestick-patterns.js'));
  const oneMin = { timestamp: [], open: [], high: [], low: [], close: [], volume: [] };
  for (const r of rows) { oneMin.timestamp.push(Math.round(r.ts / 1000)); oneMin.open.push(r.open); oneMin.high.push(r.high); oneMin.low.push(r.low); oneMin.close.push(r.close); oneMin.volume.push(0); }
  return CP.aggregate(oneMin, tf).map((b) => [b.t * 1000, +b.o.toFixed(2), +b.h.toFixed(2), +b.l.toFixed(2), +b.c.toFixed(2)]);
}

/**
 * Replay the LIVE rule over route candles. At every bar close t of a target day the rule is handed only the bars of
 * the 15-calendar-day window that are closed at t (no later bar exists in its input). → alerts [{ inst, day, barT, t, dir, side, rank, close, band, text }]
 */
function replay(inst, candles, days, R, { windowDays = PREREG.windowCalendarDays, fn = null } = {}) {
  const AE = require(path.join(ROOT, 'alerts-engine.js'));
  const ev = fn || AE.AlertsEngine.prototype.evSqueeze;
  const self = { cfg: { rules: { squeezeBreakout: R } }, hist: { squeezeBar: {} } };
  const out = [];
  let lo = 0;
  for (let i = 0; i < candles.length; i++) {
    const day = ymd(candles[i][0]);
    if (!days.has(day)) continue;
    const t = candles[i][0] + 5 * 60e3;
    const from = new Date(Date.parse(day) - windowDays * 86400e3).toISOString().slice(0, 10);
    while (lo < i && ymd(candles[lo][0]) < from) lo++;
    const win = candles.slice(lo, i + 1);
    /* final:true — official history bars are final at their close; the live engine's T156 rule (a chart bar is final
       only when fetched ≥ 90 s after its close) is about bars the chart route may still revise */
    const res = ev.call(self, { t, candles: { tf5: { [inst]: { ok: true, candles: win, final: true } } } }) || [];
    for (const a of res) {
      const barT = Number(String(a.onceKey).split('|')[2]);
      const dir = /UP$/.test(a.title) ? 'UP' : 'DOWN';
      out.push({ inst, day, barT, t, dir, side: a.fields && a.fields.side, rank: r1(a.rank), close: candles[i][4], text: a.fields && a.fields.extra2 ? a.fields.extra2.join(' · ') : null });
    }
  }
  return out;
}

/** alerts (any order) → events: per index + session, chained while the gap to the previous alert < gapMin */
function toEvents(alerts, gapMin = PREREG.chainGapMin) {
  const by = new Map();
  for (const a of alerts) { const k = a.inst; if (!by.has(k)) by.set(k, []); by.get(k).push(a); }
  const out = [];
  for (const arr of by.values()) {
    arr.sort((x, y) => x.t - y.t);
    let cur = null;
    for (const a of arr) {
      if (!cur || cur.day !== a.day || a.t - cur.lastT >= gapMin * 60e3) {
        cur = { inst: a.inst, day: a.day, t: a.t, barT: a.barT, dir: a.dir, close: a.close, rank: a.rank, text: a.text, alerts: 1, flips: 0, lastT: a.t };
        out.push(cur);
      } else { cur.alerts++; if (a.dir !== cur.dir) cur.flips++; cur.lastT = a.t; }
    }
  }
  return out.sort((x, y) => x.t - y.t || (x.inst < y.inst ? -1 : 1));
}

/** signed % move of the index from c0 (signal close) to the 15:15 close and to t + 30 min (1-min rows of the day) */
function dirOutcome(rows, t, c0, dir, sqMin) {
  let cSq = null, c30 = null;
  for (const r of rows) {
    if (r.m + 1 <= sqMin && r.ts >= t - 60e3) cSq = r.close;            // last 1-min close at or before 15:15, after the signal
    if (r.ts + 60e3 <= t + 30 * 60e3 && r.ts >= t - 60e3) c30 = r.close;
  }
  const s = dir === 'UP' ? 1 : -1;
  const pct = (c) => (isNum(c) && c0 > 0 ? (s * 100 * (c - c0)) / c0 : null);
  return { sq: r2(pct(cSq)), m30: r2(pct(c30)), closeSq: cSq, close30: c30 };
}

/* ═════════════════════════ one leg (premium) ═════════════════════════ */
/**
 * a = { bars (the contract's candles, time order: {t, m, o, h, l, c, v}), tf (5 | 1), t (signal = candle end), type,
 *       spreadPct, lot, capital, cfg, trail, tick, slipTicks, stale }
 * → { measured, why? , fill, lots, netRs, exitWhy, maxMult, reached40, reached2x, gaps }
 */
function legTrade(a) {
  const SIM = require(path.join(ROOT, 'bt-phase4-sim.js'));
  const bars = a.bars || [];
  if (!bars.length) return { measured: false, why: 'contract not in the cache' };
  let sig = null;
  if (a.tf === 5) sig = bars.find((b) => b.t === a.t - 5 * 60e3) || null;
  else for (const b of bars) { if (b.t + 60e3 > a.t) break; if (b.t + 60e3 >= a.t - a.stale * 60e3) sig = b; }
  if (!sig) return { measured: false, why: 'no option candle ending at the signal' };
  if (!(sig.v > 0)) return { measured: false, why: 'signal candle not traded (volume 0)' };
  const path_ = bars.filter((b) => b.t > sig.t);
  if (!isNum(a.spreadPct)) return { measured: false, why: 'no measured spread' };
  if (!(a.lot > 0)) return { measured: false, why: 'lot unknown' };
  const args = { path: path_, ref: sig.c, half: a.spreadPct / 200, tick: a.tick, slipTicks: a.slipTicks, lot: a.lot, capital: a.capital, cfg: { ...a.cfg, tfMin: a.tf }, trail: a.trail, entryMs: a.t };
  const r = SIM.simulate(args);
  const zeroLot = !!(r.skipped && /^0-lot/.test(r.skipped));
  const m = zeroLot ? SIM.simulate({ ...args, capital: 1e15 }) : r;
  if (m.skipped) return { measured: false, why: m.skipped };
  const slots = Math.max(0, Math.floor((a.cfg.squareOffMin - minOf(a.t)) / a.tf));
  const have = path_.filter((b) => b.m + a.tf <= a.cfg.squareOffMin).length;
  return { measured: true, ref: r2(sig.c), fill: m.fill, lots: zeroLot ? 0 : r.lots, zeroLot, netRs: zeroLot ? null : r2(r.netRs), exitWhy: m.exitWhy,
    maxMult: r2(m.maxMult), reached40: m.maxMult >= 1.4 - 1e-9, reached2x: !!m.reached2x, holdMin: r1(m.holdMin), gaps: Math.max(0, slots - have) };
}

/* ═════════════════════════ data per index ═════════════════════════ */
function trailBuilder(allRows, I, P) {
  const PH = require(path.join(ROOT, 'bt-phase4.js'));
  const u5 = PH.agg(allRows, 5);
  const u5i = new Map(u5.map((b, i) => [b.t, i]));
  const ema = I.ema(u5.map((b) => b.c), P.emaSlow, P.emaSeed);
  const st = I.supertrend(u5.map((b) => ({ h: b.h, l: b.l, c: b.c })), P.stLen, P.stMult);
  return (type, tf) => (bar) => {
    const end = bar.t + tf * 60e3;
    const i = u5i.get(end - 5 * 60e3); if (i === undefined) return false;   // only at a 5-min close of the underlying
    const c = u5[i].c, e = ema[i], d = st.dir[i];
    const emaX = isNum(e) ? (type === 'CE' ? c < e : c > e) : false;
    const stX = d ? (type === 'CE' ? d === 'DOWN' : d === 'UP') : false;
    return emaX || stX;
  };
}
function loadOfficialDay(day) {
  try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'bt-data', 'official-opt-1min', `${day}.json.gz`))).toString('utf8')); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

/* ═════════════════════════ statistics ═════════════════════════ */
function legStats(evs, leg, o = {}) {
  const SC = require(path.join(ROOT, 'alert-scorecard.js'));
  const SIM = require(path.join(ROOT, 'bt-phase4-sim.js'));
  const withLeg = evs.filter((e) => e.legs && e.legs[leg]);
  const own = withLeg.filter((e) => e.legs[leg].own.measured);
  const rs = own.filter((e) => isNum(e.legs[leg].own.netRs));
  const paired = rs.filter((e) => e.legs[leg].b0 && e.legs[leg].b0.measured && isNum(e.legs[leg].b0.netRs));
  const pairs = paired.map((e) => [e.legs[leg].own.netRs, e.legs[leg].b0.netRs]);
  const R = pairs.length ? SC.randomSide(pairs, { iter: o.iter || PREREG.iter, seed: (o.seed || PREREG.seed) + (o.salt || 0) }) : null;
  const pfOut = (v) => (v === Infinity ? 'inf' : r2(v));
  const net = paired.map((e) => e.legs[leg].own.netRs);
  const wins = net.filter((x) => x > 0).length;
  const exits = {}; for (const e of own) { const k = String(e.legs[leg].own.exitWhy || '').replace(/ \(gap through\)/, ''); exits[k] = (exits[k] || 0) + 1; }
  const unmeasured = {}; for (const e of withLeg) if (!e.legs[leg].own.measured) { const k = e.legs[leg].own.why; unmeasured[k] = (unmeasured[k] || 0) + 1; }
  const dd = SIM.drawdown(paired.slice().sort((a, b) => a.t - b.t).map((e) => e.legs[leg].own.netRs));
  const b0net = paired.map((e) => e.legs[leg].b0.netRs);
  return {
    events: withLeg.length, measured: own.length, withRs: rs.length, zeroLot: own.filter((e) => e.legs[leg].own.zeroLot).length, paired: paired.length,
    pf: pfOut(SC.pf(net)), netRs: Math.round(net.reduce((t, x) => t + x, 0)), avgRs: net.length ? Math.round(net.reduce((t, x) => t + x, 0) / net.length) : null,
    winPct: net.length ? r1((100 * wins) / net.length) : null, winWilson: SIM.wilson(wins, net.length),
    b0: R ? { pfOtherSide: pfOut(SC.pf(b0net)), median: pfOut(R.b0), p95: pfOut(R.p95), pct: R.pct, beats: R.beats, iter: R.iter } : null,
    reached40: own.length ? r1((100 * own.filter((e) => e.legs[leg].own.reached40).length) / own.length) : null,
    reached2x: own.length ? r1((100 * own.filter((e) => e.legs[leg].own.reached2x).length) / own.length) : null,
    medianMaxMult: r2(median(own.map((e) => e.legs[leg].own.maxMult))),
    exits, unmeasured, maxDD: Math.round(dd.maxDD), longestLosing: dd.longestLosing,
  };
}
function dirStats(evs) {
  const SIM = require(path.join(ROOT, 'bt-phase4-sim.js'));
  const m = evs.filter((e) => e.move && isNum(e.move.sq));
  const hits = m.filter((e) => e.move.sq > 0).length;
  const m30 = evs.filter((e) => e.move && isNum(e.move.m30));
  const h30 = m30.filter((e) => e.move.m30 > 0).length;
  const w = SIM.wilson(hits, m.length), w30 = SIM.wilson(h30, m30.length);
  return { n: m.length, hits, hitPct: r1(w.pct), lo: r1(w.lo), hi: r1(w.hi), medianSignedPct: r2(median(m.map((e) => e.move.sq))),
    n30: m30.length, hit30Pct: r1(w30.pct), lo30: r1(w30.lo), hi30: r1(w30.hi) };
}
function gateOf(s) {
  const why = [];
  const pf = s.pf === 'inf' ? Infinity : s.pf;
  if (!(s.paired >= PREREG.gate.minN)) why.push(`n ${s.paired} < ${PREREG.gate.minN}`);
  if (!(isNum(pf) && pf >= PREREG.gate.minPf)) why.push(`PF ${s.pf} < ${PREREG.gate.minPf}`);
  if (!(s.b0 && s.b0.beats)) why.push(`PF ${s.pf} does not beat B0 p95 ${s.b0 ? s.b0.p95 : '—'}`);
  return { decision: why.length ? 'INFO_ONLY' : 'QUALIFIES_FOR_PAPER', why };
}
const todBucket = (m) => (m < 570 ? 'a <09:30' : m < 630 ? 'b 09:30-10:30' : m < 720 ? 'c 10:30-12:00' : m < 810 ? 'd 12:00-13:30' : m <= 885 ? 'e 13:30-14:45' : 'f >14:45');

/* ═════════════════════════ the run ═════════════════════════ */
function run(opts = {}) {
  const DATA = require(path.join(ROOT, 'bt-phase4-data.js'));
  const OC = require(path.join(ROOT, 'option-config.js'));
  const I = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
  const CFGMOD = require(path.join(ROOT, 'ema-scanner', 'config.js'));
  const ocfg = OC.load();
  const scfg = CFGMOD.validate(CFGMOD.applyOptionSystem(JSON.parse(fs.readFileSync(CFGMOD.DEFAULT_FILE, 'utf8')), ocfg).raw);
  const { R, hash, configOk } = frozenRule();
  const cfg = { slPct: ocfg.option_trade.sl_pct, targetPct: ocfg.option_trade.target_pct, partialPct: ocfg.option_trade.partial_book_pct, partialQtyPct: ocfg.option_trade.partial_book_qty_pct, squareOffMin: hhmm(ocfg.session.square_off) };
  const win = [hhmm(ocfg.session.entry_start), hhmm(ocfg.session.entry_end)];
  const trailP = { emaSlow: (ocfg.ema && ocfg.ema.slow) || 21, emaSeed: scfg.indicators.emaSeed, stLen: ocfg.indicators.supertrend_period, stMult: ocfg.indicators.supertrend_mult };
  const capital = ocfg.option_trade.capital_per_trade, slipTicks = ocfg.option_trade.slippage_ticks, tick = 0.05;

  /* the 60-session window from the NIFTY 1-min file */
  const niftySpot = DATA.loadSpot1m('NIFTY');
  const sessions = [...niftySpot.keys()].filter((d) => d <= PREREG.endDay && niftySpot.get(d).length >= PREREG.minBarsPerSession && !DATA.MUHURAT.has(d)).sort().slice(-PREREG.sessions);
  const daySet = new Set(sessions);
  const official = new Map(); for (const d of sessions) { const j = loadOfficialDay(d); if (j) official.set(d, j); }

  const insts = [...PREREG.liveInsts, ...PREREG.extraInsts];
  const allAlerts = [], allEvents = [], perInst = {};
  for (const inst of insts) {
    const t0 = Date.now();
    const spot = inst === 'NIFTY' ? niftySpot : DATA.loadSpot1m(inst);
    const allRows = []; for (const d of [...spot.keys()].sort()) for (const r of spot.get(d)) allRows.push(r);
    const candles = routeCandles(allRows, 5);
    const alerts = replay(inst, candles, daySet, R);
    const events = toEvents(alerts);
    allAlerts.push(...alerts);
    const opt = DATA.loadOptions(inst);
    const trail = trailBuilder(allRows, I, trailP);
    let roStep = null;
    for (const ev of events) {
      const m = minOf(ev.t);
      ev.hm = hm(m); ev.tod = todBucket(m);
      ev.tradeable = m >= win[0] && m <= win[1];
      ev.firstBar = minOf(ev.barT) === 555;
      const ex = DATA.expiryOn(inst, ev.day); ev.expiry = ex.expiry; ev.expiryDay = ex.expiry === ev.day; ev.sessionsLeft = ex.expiry ? DATA.sessionsTo(ev.day, ex.expiry) : null;
      const rowsD = spot.get(ev.day) || [];
      ev.move = dirOutcome(rowsD, ev.t, ev.close, ev.dir, cfg.squareOffMin);
      const prevD = DATA.prevDay(ev.day); const pRows = prevD ? spot.get(prevD) : null;
      ev.gapPct = pRows && pRows.length && rowsD.length ? r2((100 * (rowsD[0].open - pRows[pRows.length - 1].close)) / pRows[pRows.length - 1].close) : null;
      ev.legs = null;
      if (m > PREREG.wholeSessionLastMin) continue;                    // no option path left before square-off
      const lot = DATA.lotOn(inst, ev.day).lot;
      const calDte = ev.expiry ? Math.round((Date.parse(ev.expiry) - Date.parse(ev.day)) / 86400e3) : null;
      const type = ev.dir === 'UP' ? 'CE' : 'PE', other = type === 'CE' ? 'PE' : 'CE';
      const D = opt.days.get(ev.day);
      let src = null, getBars = null, atm = null, ladder = null, tf = null;
      if (D) {
        src = 'rollingoption 5-min'; tf = 5; ladder = D.strikes;
        atm = D.atm.get(ev.t - 5 * 60e3);
        getBars = (ty, k) => D.legs.get(`${ty}|${k}`) || [];
        if (!roStep) { for (let i = 1; i < ladder.length; i++) { const g = ladder[i] - ladder[i - 1]; if (g > 0 && (roStep === null || g < roStep)) roStep = g; } }
      } else if (official.has(ev.day) && ev.expiry) {
        const J = official.get(ev.day); src = 'official 1-min'; tf = 1;
        const legs = new Map();
        for (const [k, L] of Object.entries(J.legs || {})) {
          const [s, ty, ks, exp] = k.split('|'); if (s !== inst || exp !== ev.expiry || !Array.isArray(L.rows)) continue;
          legs.set(`${ty}|${Number(ks)}`, L.rows.filter((x) => isNum(x[0]) && x[4] > 0).map((x) => ({ t: x[0], m: minOf(x[0]), o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] })).sort((x, y) => x.t - y.t));
        }
        let step = roStep; if (!step) { try { step = require(path.join(ROOT, 'instrument-registry.js')).step(inst); } catch (_) { step = null; } }
        const spotNow = (() => { let c = null; for (const r of rowsD) { if (r.ts + 60e3 <= ev.t) c = r.close; else break; } return c; })();
        atm = isNum(spotNow) && step ? Math.round(spotNow / step) * step : null;
        ladder = isNum(atm) && step ? Array.from({ length: 41 }, (_, i) => atm + (i - 20) * step) : [];
        getBars = (ty, k) => legs.get(`${ty}|${k}`) || [];
      }
      const legOut = (ty, k, moneyness) => {
        if (!src) return { measured: false, why: 'no option data for the session (rollingoption cache ends 2026-10-09; no official file)' };
        if (!isNum(k)) return { measured: false, why: 'strike unknown (no ATM label at the signal candle)' };
        const sp = DATA.spreadPct(inst, { otmSteps: moneyness, calendarDte: calDte, tradingDte: ev.sessionsLeft });
        const r = legTrade({ bars: getBars(ty, k), tf, t: ev.t, type: ty, spreadPct: sp.pct, lot, capital, cfg, trail: trail(ty, tf), tick, slipTicks, stale: PREREG.officialStaleMin });
        return { ...r, strike: k, type: ty, src };
      };
      const otm1 = (ty) => { if (!isNum(atm) || !ladder || !ladder.length) return null; const i = ladder.indexOf(atm); if (i < 0) return null; const j = ty === 'CE' ? i + 1 : i - 1; return j >= 0 && j < ladder.length ? ladder[j] : null; };
      ev.atm = isNum(atm) ? atm : null; ev.optSrc = src;
      ev.legs = {
        ATM: { own: legOut(type, atm, 0), b0: legOut(other, atm, 0) },
        OTM1: { own: legOut(type, otm1(type), 1), b0: legOut(other, otm1(other), 1) },
      };
    }
    allEvents.push(...events);
    perInst[inst] = { alerts: alerts.length, events: events.length, ms: Date.now() - t0, optionDays: opt.days.size };
    if (!opts.quiet) console.log(`${inst}: ${alerts.length} alerts → ${events.length} events (${Date.now() - t0} ms)`);
  }

  /* ── parity with the live log (days the live engine ran: 2026-10-09, 2026-10-12) ── */
  const parity = [];
  for (const d of ['2026-10-09', '2026-10-12']) {
    const f = path.join(ROOT, 'data', 'alerts-engine', `alerts-${d}.jsonl`);
    let live = [];
    try { live = fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.includes('"squeezeBreakout"')).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) { live = []; }
    const L = live.map((a) => ({ inst: a.subject, barT: Number(String(a.onceKey).split('|')[2]), dir: /UP$/.test(a.title) ? 'UP' : 'DOWN', firedHm: hm(minOf(a.at)), firedDay: ymd(a.at) }));
    const key = (x) => `${x.inst}|${x.barT}|${x.dir}`;
    const rep = allAlerts.filter((a) => PREREG.liveInsts.includes(a.inst) && a.day === d);
    const ks = new Set(rep.map(key)), kl = new Set(L.map(key));
    /* a live alert that fired at the next session's 09:15 on the previous session's last bar is compared on that bar */
    parity.push({ day: d, live: L.length, replay: rep.length, matched: L.filter((x) => ks.has(key(x))).length,
      liveOnly: L.filter((x) => !ks.has(key(x))).map((x) => ({ ...x, bar: `${ymd(x.barT)} ${hm(minOf(x.barT))}` })),
      replayOnly: rep.filter((x) => !kl.has(key(x))).map((x) => ({ inst: x.inst, dir: x.dir, bar: `${ymd(x.barT)} ${hm(minOf(x.barT))}` })) });
  }

  /* ── statistics ── */
  const live3 = allEvents.filter((e) => PREREG.liveInsts.includes(e.inst));
  const T = (a) => a.filter((e) => e.tradeable);
  const block = (evs, salt) => ({ n: evs.length, days: new Set(evs.map((e) => e.day)).size, dir: dirStats(evs), ATM: legStats(evs, 'ATM', { salt }), OTM1: legStats(evs, 'OTM1', { salt: salt + 1 }) });
  const primary = block(T(live3), 0);
  const gate = gateOf(primary.ATM);
  const groups = {
    primaryLive3: primary,
    all5Tradeable: block(T(allEvents), 10),
    live3WholeSession: block(live3.filter((e) => e.legs), 20),
    byInst: Object.fromEntries(insts.map((s, i) => [s, block(T(allEvents.filter((e) => e.inst === s)), 100 + 10 * i)])),
    byTod: Object.fromEntries([...new Set(live3.map((e) => e.tod))].sort().map((k, i) => [k, block(live3.filter((e) => e.tod === k && e.legs), 200 + 10 * i)])),
    expiryDay: block(T(live3.filter((e) => e.expiryDay)), 300),
    notExpiryDay: block(T(live3.filter((e) => !e.expiryDay)), 310),
    firstBarLive3: block(live3.filter((e) => e.firstBar), 320),
    firstBarAll5: block(allEvents.filter((e) => e.firstBar), 330),
  };
  /* the 2026-10-12 NIFTY wrong-way case and the first-bar (09:15 bar) events with the gap's direction */
  const fb = allEvents.filter((e) => e.firstBar && isNum(e.gapPct));
  const firstBarGap = { n: fb.length, sameAsGap: fb.filter((e) => (e.dir === 'UP') === (e.gapPct > 0)).length, hits: fb.filter((e) => e.move && e.move.sq > 0).length };
  const case1012 = allEvents.filter((e) => e.day === '2026-10-12').map((e) => ({ inst: e.inst, hm: e.hm, dir: e.dir, alerts: e.alerts, flips: e.flips, tradeable: e.tradeable, gapPct: e.gapPct, moveSq: e.move.sq, move30: e.move.m30,
    atm: e.atm, src: e.optSrc, atmOwn: e.legs ? pickLeg(e.legs.ATM.own) : null, atmB0: e.legs ? pickLeg(e.legs.ATM.b0) : null }));
  /* co-firing: events of the 3 live indices whose first alert is the same bar and side (one market move, not 3) */
  const co = new Map(); for (const e of T(live3)) { const k = `${e.barT}|${e.dir}`; co.set(k, (co.get(k) || 0) + 1); }
  const coFire = { tradeableEvents: T(live3).length, distinctBarSide: co.size, sameBarIn2Plus: [...co.values()].filter((v) => v >= 2).length };

  return {
    ok: true, generatedAt: new Date().toISOString(), task: 'T155', dhanCalls: 0,
    prereg: PREREG, rule: { source: 'alerts-engine.js AlertsEngine.prototype.evSqueeze (called, not copied)', params: R, hash, alertsConfigValid: configOk },
    exits: { ...cfg, entryWindow: [hm(win[0]), hm(win[1])], capital, slipTicks, trail: trailP, costs: 'charges.js (bt-phase4-sim chargesFor) + half the measured spread each side + 2 ticks each side' },
    window: { first: sessions[0], last: sessions[sessions.length - 1], sessions: sessions.length, officialOptionDays: [...official.keys()] },
    perInst, alerts: allAlerts.length, events: allEvents.length, parity, gate, groups, firstBarGap, case1012, coFire,
    eventsList: allEvents.map((e) => ({ inst: e.inst, day: e.day, hm: e.hm, dir: e.dir, alerts: e.alerts, flips: e.flips, tradeable: e.tradeable, expiryDay: e.expiryDay, firstBar: e.firstBar, gapPct: e.gapPct, move: e.move, atm: e.atm, src: e.optSrc,
      ATM: e.legs ? { own: pickLeg(e.legs.ATM.own), b0: pickLeg(e.legs.ATM.b0) } : null, OTM1: e.legs ? { own: pickLeg(e.legs.OTM1.own), b0: pickLeg(e.legs.OTM1.b0) } : null })),
  };
}
function pickLeg(x) { if (!x) return null; return x.measured ? { k: x.strike, t: x.type, ref: x.ref, fill: x.fill, lots: x.lots, net: x.netRs, exit: x.exitWhy, maxX: x.maxMult, gaps: x.gaps } : { k: x.strike, t: x.type, why: x.why }; }

module.exports = { PREREG, frozenRule, routeCandles, replay, toEvents, dirOutcome, legTrade, legStats, dirStats, gateOf, todBucket, run };

if (require.main === module) {
  const dry = process.argv.includes('--dry');
  const res = run();
  const P = res.groups.primaryLive3;
  console.log(`window ${res.window.first} … ${res.window.last} (${res.window.sessions} sessions) · rule ${JSON.stringify(res.rule.params)} #${res.rule.hash}`);
  console.log(`alerts ${res.alerts} → events ${res.events}; primary (live 3, tradeable) n=${P.n}, ATM paired ${P.ATM.paired}, PF ${P.ATM.pf} vs B0 median ${P.ATM.b0 && P.ATM.b0.median} p95 ${P.ATM.b0 && P.ATM.b0.p95}; dir hit ${P.dir.hitPct}% [${P.dir.lo}–${P.dir.hi}]`);
  console.log(`GATE: ${res.gate.decision}${res.gate.why.length ? ' — ' + res.gate.why.join('; ') : ''}`);
  console.log('parity:', JSON.stringify(res.parity.map((p) => ({ day: p.day, live: p.live, replay: p.replay, matched: p.matched }))));
  if (!dry) { const f = path.join(ROOT, 'bt-data', 'squeeze-60d-result.json'); fs.writeFileSync(f + '.tmp', JSON.stringify(res, null, 1)); fs.renameSync(f + '.tmp', f); console.log('wrote', f); }
}
