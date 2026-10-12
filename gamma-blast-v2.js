/**
 * GAMMA-BLAST v2 — volume + OI + OI-change scorer, and a PAPER buyer that uses it.
 *
 * WHAT IT DOES, every time a live option chain arrives (about every 5 s):
 *   1. keeps a 30-minute memory of each strike's LTP, OI, IV and cumulative volume,
 *   2. reads DIRECTION from where OI is being added right now (put writing / call
 *      unwinding = bullish; call writing / put unwinding = bearish) plus the
 *      index's own 5-minute move,
 *   3. scores every CE and PE within ATM +/- 4 strikes from 1 to 10:
 *        direction   25%   does this side agree with OI flow + spot move
 *        volume      20%   last-5-min volume rate vs the day's average rate
 *        OI change   20%   price/OI build-up of THIS contract over 5 min
 *        momentum    15%   premium change over 5 min
 *        gamma/Rs    12%   Black-Scholes: % the premium gains if the index moves
 *                          0.3% this way, relative to the best strike in the chain
 *        liquidity    8%   bid/ask spread
 *      then adjusts: +1/-1 when AmiBroker's own index signal (v4 only, fresh)
 *      agrees/disagrees, -1 when IV is falling, -2 when a big OI wall sits right in
 *      the way, and caps at 3 when spread-verdict.js calls the contract NO-GO,
 *   4. names the best strike to BUY (CALL or PUT) with an entry / stop / T1 / T2
 *      plan (T2 = the premium if the index reaches the OI wall), and
 *   5. if paper trading is on, buys it and manages the exit. A RANDOM-ENTRY CONTROL
 *      runs beside it on the same days with the same exits, so the score has to
 *      beat chance to mean anything.
 *
 * It also LOGS every leg's score once a minute and what the premium did 5, 15 and
 * 30 minutes later (data/gb2-score-log/<day>.jsonl). That log is how the score is
 * judged and how the weights get re-fitted — see calibration().
 *
 * WHY THE EXIT IS WHERE THE PROFIT IS: gamma-blast-engine.js records it — expiry-day
 * ATM options, best gain from the open median +55% / p90 +266%, but HOLDING to the
 * close median -88%. So: fixed stop, half booked at +50% with the stop moved to
 * cost, the rest trailed once it has doubled, and an early exit when nothing
 * happens or the reason for the trade goes away.
 *
 * NOT KNOWN YET: whether a high score beats a random entry. PAPER only. No broker
 * import; it cannot place an order.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { roundTripCharges } = require('./charges.js');
const instrumentRegistry = require('./instrument-registry.js');
const safeWrite = require('./safe-write.js');
const { dataPath } = require('./data-paths.js');
const MC_ = (() => { try { return require('./market-calendar'); } catch (_) { return null; } })(); const isHol_ = (day) => !!(MC_ && MC_.isHoliday(day));   /* NSE holidays (config/market-holidays.json), 02-10-2026 */
let spreadVerdict = null;
try { spreadVerdict = require('./spread-verdict.js'); } catch (_) {}

const W = { dir: 0.25, vol: 0.20, oi: 0.20, mom: 0.15, gam: 0.12, liq: 0.08 };
const PARTS = Object.keys(W);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const num = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const hhmm = (s) => { const [a, b] = String(s).split(':').map(Number); return a * 60 + b; };
const fmtHM = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

function istOf(ms) {
  const d = new Date(ms + 5.5 * 3600 * 1000);
  return { date: d.toISOString().slice(0, 10), mins: d.getUTCHours() * 60 + d.getUTCMinutes(), dow: d.getUTCDay() };
}

/* ── Black-Scholes (r = 0, fine for a few days) ── */
function ncdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)); const d = 0.3989422804 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; }
function bs(S, K, T, sig, isCall) {
  if (!(S > 0 && K > 0 && T > 0 && sig > 0)) return null;
  const sq = sig * Math.sqrt(T), d1 = (Math.log(S / K) + 0.5 * sig * sig * T) / sq, d2 = d1 - sq;
  const price = isCall ? S * ncdf(d1) - K * ncdf(d2) : K * ncdf(-d2) - S * ncdf(-d1);
  const gamma = Math.exp(-d1 * d1 / 2) / Math.sqrt(2 * Math.PI) / (S * sq);
  return { price: Math.max(0, price), delta: isCall ? ncdf(d1) : ncdf(d1) - 1, gamma };
}

/* price / OI build-up of one contract over the window */
function buildup(premChgPct, oiChgPct) {
  const up = premChgPct > 0.5, dn = premChgPct < -0.5, oiUp = oiChgPct > 0.3, oiDn = oiChgPct < -0.3;
  if (up && oiDn) return { tag: 'SHORT_COVER', s: 1.0 };
  if (up && oiUp) return { tag: 'LONG_BUILD',  s: 0.8 };
  if (up)         return { tag: 'PRICE_UP',    s: 0.6 };
  if (dn && oiDn) return { tag: 'LONG_UNWIND', s: 0.2 };
  if (dn && oiUp) return { tag: 'SHORT_BUILD', s: 0.0 };
  if (dn)         return { tag: 'PRICE_DOWN',  s: 0.25 };
  return { tag: 'FLAT', s: 0.4 };
}

function corr(xs, ys) {
  const n = xs.length; if (n < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const a = xs[i] - mx, b = ys[i] - my; sxy += a * b; sxx += a * a; syy += b * b; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

class GammaBlastV2 {
  constructor(cfg = {}) {
    const E = process.env;
    this.name         = cfg.name || 'index';
    this.enabled      = cfg.enabled === true;
    this.minScore     = Number(cfg.minScore ?? E.GB2_MIN_SCORE ?? 8);
    this.expiryOnly   = String(cfg.expiryOnly ?? E.GB2_EXPIRY_ONLY ?? 'true') !== 'false';
    this.start        = hhmm(cfg.start ?? E.GB2_START ?? '09:45');
    this.end          = hhmm(cfg.end ?? E.GB2_END ?? '15:00');
    this.squareOff    = hhmm(cfg.squareOff ?? E.GB2_SQUAREOFF ?? '15:20');
    this.blastFrom    = hhmm(cfg.blastFrom ?? E.GB2_BLAST_FROM ?? '13:30');
    this.lots         = Math.max(1, parseInt(cfg.lots ?? E.GB2_LOTS ?? 2, 10));
    this.slPct        = Number(cfg.slPct ?? E.GB2_SL_PCT ?? 30);
    this.t1Pct        = Number(cfg.t1Pct ?? E.GB2_T1_PCT ?? 50);
    this.trailArmPct  = Number(cfg.trailArmPct ?? E.GB2_TRAIL_ARM_PCT ?? 100);
    this.trailGiveFrac= Number(cfg.trailGiveFrac ?? E.GB2_TRAIL_GIVEBACK ?? 0.35);
    this.noMoveMins   = Number(cfg.noMoveMins ?? E.GB2_NOMOVE_MIN ?? 12);
    this.maxTrades    = parseInt(cfg.maxTrades ?? E.GB2_MAX_TRADES ?? 3, 10);
    this.cooldownMins = Number(cfg.cooldownMins ?? E.GB2_COOLDOWN_MIN ?? 10);
    this.maxSpreadPct = Number(cfg.maxSpreadPct ?? E.GB2_MAX_SPREAD_PCT ?? 2);
    this.minPremium   = Number(cfg.minPremium ?? E.GB2_MIN_PREMIUM ?? 5);
    this.windowMin    = Number(cfg.windowMin ?? 5);
    this.depth        = Number(cfg.depth ?? 4);
    this.blastMovePct = Number(cfg.blastMovePct ?? 0.3);
    this.control      = cfg.control !== false;           // random-entry twin
    this.lotOf        = typeof cfg.lotOf === 'function' ? cfg.lotOf : (i) => instrumentRegistry.lotSize(i);
    this.amiIndex     = typeof cfg.amiIndex === 'function' ? cfg.amiIndex : null;
    this.logDir       = cfg.logDir === null ? null : (cfg.logDir || dataPath('gb2-score-log', 'GB2_LOG_DIR'));
    this.logEveryMs   = Number(cfg.logEveryMs ?? 60000);
    this.rand         = typeof cfg.rand === 'function' ? cfg.rand : Math.random;
    /* RULES ADDED 22-09-2026 from the score log (10,476 legs, 1 day — see docs in calibration()):
       a leg AGAINST the engine's own direction is capped (score 6+ against = -5.9% at 30 min, 0 of 41 reached +20%),
       and nothing scores above 6 before 09:30 (score 6+ before 09:30 = -14.8% at 30 min, 0 of 49 reached +20%). */
    this.againstBiasCap = Number(cfg.againstBiasCap ?? E.GB2_AGAINST_BIAS_CAP ?? 4);
    this.openCapUntil   = hhmm(cfg.openCapUntil ?? E.GB2_OPEN_CAP_UNTIL ?? '09:30');
    this.openCap        = Number(cfg.openCap ?? E.GB2_OPEN_CAP ?? 6);
    this.newsOf         = typeof cfg.newsOf === 'function' ? cfg.newsOf : null;   // inst -> { score 1-10, dir '+'|'−'|..., headline, source, time } | null
    this.weightsFile    = cfg.weightsFile || null;
    this.W = Object.assign({}, W);
    if (this.weightsFile) { try { const w = JSON.parse(fs.readFileSync(this.weightsFile, 'utf8')); if (w && w.weights) this._setWeights(w.weights); } catch (_) {} }

    this._snaps = {};  this._view = {};  this._confirm = {};  this._entryState = {};
    this._open = new Map();
    this._tradesToday = {};  this._lastExitAt = {};  this._ctlRoll = {};
    this._day = null;  this._closed = [];  this._ctlClosed = [];
    this._pending = [];  this._lastLog = {};  this._logStats = { written: 0, lastError: null };
    this._tradesFile = cfg.tradesFile || dataPath('gamma-blast-v2-trades.json', 'GB2_TRADES_FILE');
    this._openFile   = cfg.openFile   || dataPath('gamma-blast-v2-open.json', 'GB2_OPEN_FILE');
    this._ctlFile    = cfg.controlFile || dataPath('gamma-blast-v2-control.json', 'GB2_CONTROL_FILE');
    this._all = this._load(this._tradesFile);
    this._ctl = this._load(this._ctlFile);
    for (const p of this._load(this._openFile)) if (p && p.inst) this._open.set(p.key || p.inst, p);
    this.onTrade = null;
    this._calCache = null;
  }

  _setWeights(w) {
    const out = {}; let tot = 0;
    for (const k of PARTS) { const v = Number(w[k]); if (!Number.isFinite(v) || v < 0) throw new Error(`weight ${k} must be a number >= 0`); out[k] = v; tot += v; }
    if (!(tot > 0)) throw new Error('weights sum to 0');
    for (const k of PARTS) out[k] = +(out[k] / tot).toFixed(3);
    this.W = out; return out;
  }
  setWeights(w, meta = {}) {
    const out = this._setWeights(w);
    if (this.weightsFile) safeWrite.writeJsonSync(this.weightsFile, { weights: out, setAt: new Date().toISOString(), ...meta }, { backup: true });
    this._calCache = null; return out;
  }
  resetWeights() { this.W = Object.assign({}, W); if (this.weightsFile) { try { fs.unlinkSync(this.weightsFile); } catch (_) {} } this._calCache = null; return this.W; }

  _load(file) {
    try { const v = safeWrite.readJsonSync(file, { fallback: [] }); return Array.isArray(v) ? v : []; }
    catch (e) { console.error(`[gb2] cannot read ${file}: ${e.message}`); this._readError = e.message; return []; }
  }
  _save() {
    if (this._readError) return;               // never overwrite a ledger we could not read
    try {
      safeWrite.writeJsonSync(this._tradesFile, this._all.slice(-5000), { backup: true });
      safeWrite.writeJsonSync(this._ctlFile, this._ctl.slice(-5000), { backup: true });
      safeWrite.writeJsonSync(this._openFile, [...this._open.values()], { backup: true });
      this._saveError = null;
    } catch (e) { this._saveError = e.message; console.error(`[gb2] save failed: ${e.message}`); }
  }

  /* feed = { spot, atm, interval, expiry, at?, lot?, rows:[{strike, ce:{ltp,bid,ask,oi,changeOI,volume,iv,bidQty,askQty}, pe:{...}}] } */
  update(inst, feed) {
    if (!feed || !Array.isArray(feed.rows) || !feed.rows.length) return;
    inst = String(inst).toUpperCase();
    const now = num(feed.at) || Date.now();
    const ist = istOf(now);
    if (this._day !== ist.date) {
      this._day = ist.date; this._tradesToday = {}; this._closed = []; this._ctlClosed = []; this._snaps = {};
      this._flushPending(true);
    }

    const interval = Number(feed.interval) || 50;
    const spot = num(feed.spot) || num(feed.atm);
    if (!(spot > 0)) return;
    const atm = Math.round(spot / interval) * interval;
    const byStrike = new Map(feed.rows.map((r) => [Number(r.strike), r]));

    /* ── 1. memory ── */
    const snaps = this._snaps[inst] = this._snaps[inst] || [];
    const last = snaps[snaps.length - 1];
    if (!last || now - last.t >= 10000) {
      const legs = {};
      for (const r of feed.rows) {
        const k = Number(r.strike);
        if (Math.abs(k - atm) > (this.depth + 3) * interval) continue;
        for (const side of ['CE', 'PE']) {
          const L = side === 'CE' ? r.ce : r.pe;
          if (!L) continue;
          legs[k + side] = { ltp: num(L.ltp), oi: num(L.oi), vol: num(L.volume ?? L.vol), iv: num(L.iv) };
        }
      }
      snaps.push({ t: now, spot, legs });
      while (snaps.length && snaps[0].t < now - Math.max(30, this.windowMin * 3) * 60000) snaps.shift();
    }
    const want = now - this.windowMin * 60000;
    let base = null;
    for (const s of snaps) { if (s.t <= want) base = s; else break; }
    if (!base && snaps.length && now - snaps[0].t >= 2 * 60000) base = snaps[0];
    const warming = !base;
    const spanMin = base ? Math.max(0.5, (now - base.t) / 60000) : 0;

    /* ── 2. direction ── */
    let dCE = 0, dPE = 0, cCE = 0, cPE = 0, oiCE = 0, oiPE = 0;
    for (const r of feed.rows) {
      const k = Number(r.strike);
      if (Math.abs(k - atm) > 3 * interval) continue;
      cCE += num(r.ce?.changeOI) || 0; cPE += num(r.pe?.changeOI) || 0;
      oiCE += num(r.ce?.oi) || 0;      oiPE += num(r.pe?.oi) || 0;
      if (base) {
        const bc = base.legs[k + 'CE'], bp = base.legs[k + 'PE'];
        if (bc && bc.oi != null && num(r.ce?.oi) != null) dCE += num(r.ce.oi) - bc.oi;
        if (bp && bp.oi != null && num(r.pe?.oi) != null) dPE += num(r.pe.oi) - bp.oi;
      }
    }
    const ratio = (p, c) => (Math.abs(p) + Math.abs(c)) > 0 ? (p - c) / (Math.abs(p) + Math.abs(c)) : 0;
    const dayBias = ratio(cPE, cCE);
    const flowBias = base ? ratio(dPE, dCE) : 0;
    const oiBias = base ? 0.6 * flowBias + 0.4 * dayBias : dayBias;
    const spotMove = base ? (spot - base.spot) / base.spot * 100 : 0;
    const momBias = clamp(spotMove / (0.20 * this.windowMin / 5), -1, 1);
    const D = base ? 0.5 * oiBias + 0.5 * momBias : 0.5 * oiBias;
    const bias = D >= 0.2 ? 'CALL' : D <= -0.2 ? 'PUT' : 'NEUTRAL';

    /* ── OI walls: the biggest open interest above (calls) and below (puts) ── */
    let callWall = null, putWall = null;
    for (const r of feed.rows) {
      const k = Number(r.strike), co = num(r.ce?.oi), po = num(r.pe?.oi);
      if (k >= spot && co != null && (!callWall || co > callWall.oi)) callWall = { strike: k, oi: co };
      if (k <= spot && po != null && (!putWall || po > putWall.oi)) putWall = { strike: k, oi: po };
    }

    /* ── AmiBroker's own view of the index (v4 file only, fresh only) ── */
    let ami = null;
    if (this.amiIndex) { try { ami = this.amiIndex(inst); } catch (e) { ami = { usable: false, reason: e.message }; } }

    const isExpiryToday = String(feed.expiry || '') === ist.date;
    const expMs = feed.expiry ? Date.parse(feed.expiry + 'T15:30:00+05:30') : NaN;
    const T = Number.isFinite(expMs) ? Math.max(5 * 60000, expMs - now) / (365 * 24 * 3600 * 1000) : null;
    const atmRow = byStrike.get(atm) || {};
    const atmIv = num(atmRow.ce?.iv) || num(atmRow.pe?.iv) || null;
    const sinceOpen = Math.max(1, ist.mins - 555);
    const timeW = !isExpiryToday ? 0.85 : ist.mins >= this.blastFrom ? 1.0 : 0.95;
    const lot = num(feed.lot) || this.lotOf(inst) || null;

    /* ── 3. score every leg ── */
    const cands = [];
    for (const r of feed.rows) {
      const k = Number(r.strike);
      if (Math.abs(k - atm) > this.depth * interval) continue;
      for (const side of ['CE', 'PE']) {
        const L = side === 'CE' ? r.ce : r.pe;
        if (!L) continue;
        const ltp = num(L.ltp), bid = num(L.bid), ask = num(L.ask), oi = num(L.oi), vol = num(L.volume ?? L.vol), iv = num(L.iv);
        if (!(ltp > 0)) continue;
        const b = base && base.legs[k + side];
        const isCall = side === 'CE';

        const premChg = b && b.ltp > 0 ? (ltp - b.ltp) / b.ltp * 100 : null;
        const oiChg = b && b.oi > 0 && oi != null ? (oi - b.oi) / b.oi * 100 : null;
        const volRate = b && b.vol != null && vol != null ? Math.max(0, vol - b.vol) / spanMin : null;
        const avgRate = vol != null ? vol / sinceOpen : null;
        const volRatio = volRate != null && avgRate > 0 ? volRate / avgRate : null;
        const ivChg = b && b.iv != null && iv != null ? iv - b.iv : null;

        const sDir = isCall ? (D + 1) / 2 : (1 - D) / 2;
        const sVol = volRatio == null ? 0.4 : clamp((volRatio - 1) / 2, 0, 1);
        const prev = num(L.prevClose) || num(L.close);
        const chgOI = num(L.changeOI) ?? (num(L.prevOi) != null && oi != null ? oi - num(L.prevOi) : null);
        const bu = premChg == null || oiChg == null
          ? buildup(prev > 0 ? (ltp - prev) / prev * 100 : 0,
                    oi > 0 && chgOI != null ? chgOI / Math.max(1, oi - chgOI) * 100 : 0)
          : buildup(premChg, oiChg);
        const sMom = premChg == null ? 0.3 : clamp(premChg / 15, 0, 1);

        /* gamma per rupee: what a 0.3% move this way does to THIS premium */
        const sig = (iv || atmIv || 15) / 100;
        const g0 = T ? bs(spot, k, T, sig, isCall) : null;
        const dS = spot * this.blastMovePct / 100 * (isCall ? 1 : -1);
        const g1 = T ? bs(spot + dS, k, T, sig, isCall) : null;
        const blastGainPct = g0 && g1 ? (g1.price - g0.price) / ltp * 100 : null;

        const mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : null;
        const spreadPct = mid ? (ask - bid) / mid * 100 : null;
        const sLiq = spreadPct == null ? 0 : clamp((3 - spreadPct) / 2.5, 0, 1);
        const steps = (k - spot) / interval * (isCall ? 1 : -1);   // + = OTM

        cands.push({
          strike: k, side, ltp, bid, ask, oi, changeOI: chgOI, volume: vol, iv,
          bidQty: num(L.bidQty), askQty: num(L.askQty),
          _s: { dir: sDir, vol: sVol, oi: bu.s, mom: sMom, liq: sLiq }, _steps: steps,
          blastGainPct: blastGainPct == null ? null : +blastGainPct.toFixed(1),
          delta: g0 ? +g0.delta.toFixed(3) : null,
          volRatio: volRatio == null ? null : +volRatio.toFixed(2),
          premChg5: premChg == null ? null : +premChg.toFixed(2),
          oiChg5: oiChg == null ? null : +oiChg.toFixed(2),
          ivChg5: ivChg == null ? null : +ivChg.toFixed(2),
          buildup: bu.tag, spreadPct: spreadPct == null ? null : +spreadPct.toFixed(2),
          moneyness: Math.abs(steps) < 0.5 ? 'ATM' : steps > 0 ? `OTM${Math.round(steps)}` : `ITM${Math.round(-steps)}`,
        });
      }
    }
    const maxGain = Math.max(0, ...cands.map((c) => c.blastGainPct || 0));
    let newsNow = null;
    if (this.newsOf) { try { newsNow = this.newsOf(inst) || null; } catch (_) { newsNow = null; } }
    for (const c of cands) {
      const st = c._steps;
      const sGam = (c.blastGainPct != null && maxGain > 0) ? clamp(c.blastGainPct / maxGain, 0, 1)
        : Math.abs(st) < 0.5 ? 1 : (st >= 0.5 && st < 1.5) ? 0.85 : (st >= 1.5 && st < 2.5) ? 0.6 : (st <= -0.5 && st > -1.5) ? 0.7 : 0.3;
      const p = Object.assign({}, c._s, { gam: sGam });
      let raw = PARTS.reduce((a, k) => a + this.W[k] * p[k], 0) * timeW;
      let score = Math.round(1 + 9 * raw);
      const adj = [], caps = [], why = [];
      const dirSign = c.side === 'CE' ? 1 : -1;

      if (ami && ami.usable) {
        const a = ami.bias * dirSign;
        if (a >= 0.5) { score += 1; adj.push('AmiBroker agrees +1'); }
        else if (a <= -0.5) { score -= 1; adj.push('AmiBroker opposite -1'); }
      }
      if (c.ivChg5 != null && c.ivChg5 <= -1) { score -= 1; adj.push(`IV falling ${c.ivChg5} -1`); }
      const wall = c.side === 'CE' ? callWall : putWall;
      if (wall) {
        const room = (wall.strike - spot) * dirSign / interval;       // strikes of room before the wall
        if (room < 0.3) { score -= 2; adj.push(`${c.side === 'CE' ? 'call' : 'put'} wall ${wall.strike} right in the way -2`); }
      }

      let verdict = null;
      if (spreadVerdict && spreadVerdict.checkLeg) {
        try {
          verdict = spreadVerdict.checkLeg({ side: 'BUY', type: c.side, strike: c.strike, spreadPct: c.spreadPct,
            vol: c.volume, fill: c.ask > 0 ? c.ask : c.ltp, qty: lot ? lot * this.lots : 0,
            askQty: c.askQty, bidQty: c.bidQty, forced: !(c.bid > 0 && c.ask > 0) });
        } catch (_) { verdict = null; }
      }
      /* catalyst (stocks only): a fresh, strong news item on the same side +1, against -1 */
      if (newsNow && newsNow.score >= 6 && (newsNow.dir === '+' || newsNow.dir === '−')) {
        const same = (newsNow.dir === '+') === (c.side === 'CE');
        if (same) { score += 1; adj.push(`news ${newsNow.score}${newsNow.dir} agrees +1`); }
        else { score -= 1; adj.push(`news ${newsNow.score}${newsNow.dir} against -1`); }
      }
      score = clamp(score, 1, 10);
      if (bias !== 'NEUTRAL' && ((bias === 'CALL') !== (c.side === 'CE'))) { score = Math.min(score, this.againstBiasCap); caps.push(`against the direction (${bias})`); }
      if (ist.mins < this.openCapUntil) { score = Math.min(score, this.openCap); caps.push(`before ${fmtHM(this.openCapUntil)} — opening noise`); }
      if (c.spreadPct == null || c.spreadPct > 3) { score = Math.min(score, 3); caps.push('no two-sided quote / spread over 3%'); }
      if (c.ltp < this.minPremium) { score = Math.min(score, 3); caps.push(`premium under ${this.minPremium}`); }
      if (verdict && verdict.level === 'NO-GO') { score = Math.min(score, 3); caps.push('spread verdict NO-GO'); }
      if (warming) { score = Math.min(score, 6); caps.push('warming up - under 2 min of history'); }

      if (c.volRatio != null) why.push(`vol ${c.volRatio.toFixed(1)}x`);
      why.push(c.buildup.replace('_', ' ').toLowerCase());
      if (c.premChg5 != null) why.push(`prem ${c.premChg5 >= 0 ? '+' : ''}${c.premChg5.toFixed(1)}% ${Math.round(spanMin)}m`);
      if (c.oiChg5 != null) why.push(`OI ${c.oiChg5 >= 0 ? '+' : ''}${c.oiChg5.toFixed(1)}%`);
      if (c.blastGainPct != null) why.push(`0.3% move = +${c.blastGainPct.toFixed(0)}%`);
      if (c.spreadPct != null) why.push(`spread ${c.spreadPct.toFixed(1)}%`);

      c.score = score; c.raw = +raw.toFixed(3); c.adj = adj; c.caps = caps; c.why = why;
      c.parts = Object.fromEntries(PARTS.map((k) => [k, +p[k].toFixed(2)]));
      c.verdict = verdict ? { level: verdict.level, note: (verdict.notes.find((n) => n.level !== 'WORKABLE') || verdict.notes[0] || {}).msg || null } : null;
      delete c._s; delete c._steps;
    }
    cands.sort((a, b) => (b.score - a.score) || (b.raw - a.raw));
    const sideWanted = bias === 'CALL' ? 'CE' : bias === 'PUT' ? 'PE' : null;
    const best = (sideWanted ? cands.find((c) => c.side === sideWanted) : null) || cands[0] || null;
    const plan = best && lot ? this._plan(best, lot, { spot, T, sig: ((best.iv || atmIv || 15) / 100), callWall, putWall }) : null;

    this._view[inst] = {
      inst, at: new Date(now).toISOString(), spot: +spot.toFixed(2), atm, interval, expiry: feed.expiry || null,
      isExpiryToday, warming, historyMin: snaps.length ? +((now - snaps[0].t) / 60000).toFixed(1) : 0, windowMin: this.windowMin,
      bias, direction: +D.toFixed(2),
      directionParts: { oiFlow5m: +flowBias.toFixed(2), oiDay: +dayBias.toFixed(2), spotMove5mPct: +spotMove.toFixed(3) },
      pcrOI: oiCE > 0 ? +(oiPE / oiCE).toFixed(2) : null,
      pcrChgOI: cCE !== 0 ? +(cPE / cCE).toFixed(2) : null,
      walls: { call: callWall, put: putWall },
      ami: ami ? { usable: !!ami.usable, bias: ami.bias ?? null, reason: ami.reason || null, rows: ami.rows || [] } : null,
      timeWeight: timeW, atmIv,
      best, plan, lot, candidates: cands.slice(0, 18), news: newsNow,
    };

    /* ── 4. log + forward outcomes ── */
    this._track(inst, byStrike, now);
    if (this.logDir && !warming && ist.mins >= 555 && ist.mins < 930 && ist.dow >= 1 && ist.dow <= 5 && !isHol_(ist.date) && (!this._lastLog[inst] || now - this._lastLog[inst] >= this.logEveryMs)) {
      this._lastLog[inst] = now;
      for (const c of cands) {
        if (!(c.ask > 0)) continue;
        this._pending.push({ t: now, day: ist.date, mins: ist.mins, inst, strike: c.strike, side: c.side, score: c.score,
          parts: c.parts, bias, isExp: isExpiryToday, entry: c.ask, peak: c.bid > 0 ? c.bid : null, r5: null, r15: null, r30: null });
      }
    }

    /* ── 5. paper trading ── */
    this._trade(inst, this._view[inst], cands, ist, now);
    if (this.control) this._control(inst, this._view[inst], cands, ist, now);
  }

  _plan(c, lot, m) {
    const entry = c.ask > 0 ? c.ask : c.ltp;
    const units = lot * this.lots;
    const sl = entry * (1 - this.slPct / 100);
    const t1 = entry * (1 + this.t1Pct / 100);
    const arm = entry * (1 + this.trailArmPct / 100);
    const half = Math.floor(this.lots / 2);
    /* T2 = what the model says this premium is worth with the index AT the OI wall */
    let t2 = null, t2Wall = null;
    const wall = c.side === 'CE' ? m.callWall : m.putWall;
    if (wall && m.T && ((c.side === 'CE' && wall.strike > m.spot) || (c.side === 'PE' && wall.strike < m.spot))) {
      const now0 = bs(m.spot, c.strike, m.T, m.sig, c.side === 'CE');
      const atW = bs(wall.strike, c.strike, m.T, m.sig, c.side === 'CE');
      if (now0 && atW) { t2 = entry + (atW.price - now0.price); t2Wall = wall.strike; }
      if (t2 != null && t2 <= t1) { t2 = null; }
    }
    return {
      entry: +entry.toFixed(2), stop: +sl.toFixed(2), t1: +t1.toFixed(2), t2: t2 == null ? null : +t2.toFixed(2), t2Wall,
      trailArm: +arm.toFixed(2), lots: this.lots, lot, units, capital: Math.round(entry * units),
      maxLoss: Math.round((entry - sl) * units + roundTripCharges(entry, sl, units).total),
      atT1: half >= 1 ? Math.round((t1 - entry) * half * lot - roundTripCharges(entry, t1, half * lot).total) : null,
      blastGainPct: c.blastGainPct,
      verdict: c.verdict,
    };
  }

  /* ── forward outcomes for the score log ── */
  _track(inst, byStrike, now) {
    if (!this._pending.length) return;
    const keep = [];
    for (const p of this._pending) {
      if (p.inst !== inst) { keep.push(p); continue; }
      const r = byStrike.get(p.strike);
      const L = r && (p.side === 'CE' ? r.ce : r.pe);
      const bid = L ? num(L.bid) : null;
      const age = (now - p.t) / 60000;
      if (bid > 0) {
        if (p.peak == null || bid > p.peak) p.peak = bid;
        const ret = +((bid - p.entry) / p.entry * 100).toFixed(2);
        if (p.r5 == null && age >= 5) p.r5 = ret;
        if (p.r15 == null && age >= 15) p.r15 = ret;
        if (p.r30 == null && age >= 30) p.r30 = ret;
      }
      if (age >= 30 || istOf(now).mins >= 930) this._writeLog(p); else keep.push(p);
    }
    this._pending = keep;
  }
  _flushPending(all) { const rest = []; for (const p of this._pending) { if (all) this._writeLog(p); else rest.push(p); } this._pending = rest; }
  _writeLog(p) {
    if (!this.logDir) return;
    const rec = Object.assign({}, p, { mfe30: p.peak != null ? +((p.peak - p.entry) / p.entry * 100).toFixed(2) : null });
    try {
      fs.mkdirSync(this.logDir, { recursive: true });
      fs.appendFileSync(path.join(this.logDir, `${p.day}.jsonl`), JSON.stringify(rec) + '\n');
      this._logStats.written++;
      this._calCache = null;
    } catch (e) { this._logStats.lastError = e.message; }
  }

  /* How well does the score rank? Buckets by score, and each part's correlation
     with the best exit available in the next 30 minutes (mfe30). Weights are only
     SUGGESTED, and only once there is enough data; nothing changes on its own. */
  calibration() {
    if (!this.logDir) return { ok: false, reason: 'logging off' };
    if (this._calCache && Date.now() - this._calCache.at < 60000) return this._calCache.v;
    let files = [];
    try { files = fs.readdirSync(this.logDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort().slice(-40); } catch (_) {}
    const rows = [];
    for (const f of files) {
      let txt = ''; try { txt = fs.readFileSync(path.join(this.logDir, f), 'utf8'); } catch (_) { continue; }
      for (const line of txt.split('\n')) { if (!line) continue; try { const r = JSON.parse(line); if (r.mfe30 != null) rows.push(r); } catch (_) {} }
    }
    const bucketOf = (s) => (s >= 8 ? '8-10' : s >= 6 ? '6-7' : s >= 4 ? '4-5' : '1-3');
    const B = {};
    for (const r of rows) {
      const k = bucketOf(r.score); const b = B[k] = B[k] || { n: 0, mfe: [], r15: [], hit50: 0 };
      b.n++; b.mfe.push(r.mfe30); if (r.r15 != null) b.r15.push(r.r15); if (r.mfe30 >= 50) b.hit50++;
    }
    const med = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
    const buckets = ['8-10', '6-7', '4-5', '1-3'].map((k) => {
      const b = B[k]; if (!b) return { score: k, n: 0 };
      return { score: k, n: b.n, medianBest30: med(b.mfe), medianAt15: med(b.r15), hit50Pct: +(b.hit50 / b.n * 100).toFixed(1) };
    });
    const ys = rows.map((r) => r.mfe30);
    const corrs = {};
    for (const k of PARTS) { const xs = rows.map((r) => (r.parts ? Number(r.parts[k]) || 0 : 0)); const c = corr(xs, ys); corrs[k] = c == null ? null : +c.toFixed(3); }
    const days = new Set(rows.map((r) => r.day)).size;
    const expDays = new Set(rows.filter((r) => r.isExp).map((r) => r.day)).size;
    let suggested = null;
    const enough = rows.length >= 2000 && expDays >= 3;
    if (enough) {
      const pos = PARTS.map((k) => Math.max(0, corrs[k] || 0)); const tot = pos.reduce((a, b) => a + b, 0);
      if (tot > 0) suggested = Object.fromEntries(PARTS.map((k, i) => [k, +(pos[i] / tot).toFixed(2)]));
    }
    /* consistency: the same buckets day by day, plus the two rules' checks */
    const mean = (a) => a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : null;
    const byDay = {};
    for (const r of rows) (byDay[r.day] = byDay[r.day] || []).push(r);
    const perDay = Object.keys(byDay).sort().map((d) => {
      const rs = byDay[d]; const o = { day: d, n: rs.length, expiry: rs.some((r) => r.isExp) };
      for (const k of ['8-10', '6-7', '4-5', '1-3']) { const b = rs.filter((r) => bucketOf(r.score) === k); o[k] = { n: b.length, meanR30: mean(b.map((r) => r.r30).filter((x) => x != null)), medianBest30: med(b.map((r) => r.mfe30)) }; }
      return o;
    });
    const hi = rows.filter((r) => r.score >= 6 && r.r30 != null);
    const opp = (r) => r.bias && r.bias !== 'NEUTRAL' && ((r.bias === 'CALL') !== (r.side === 'CE'));
    const ruleCheck = {
      note: 'legs scored 6+ (logged before the caps were added, or with them)',
      withDirection: { n: hi.filter((r) => !opp(r)).length, meanR30: mean(hi.filter((r) => !opp(r)).map((r) => r.r30)) },
      againstDirection: { n: hi.filter(opp).length, meanR30: mean(hi.filter(opp).map((r) => r.r30)) },
      before0930: { n: hi.filter((r) => r.mins < 570).length, meanR30: mean(hi.filter((r) => r.mins < 570).map((r) => r.r30)) },
      from0930: { n: hi.filter((r) => r.mins >= 570).length, meanR30: mean(hi.filter((r) => r.mins >= 570).map((r) => r.r30)) },
    };
    const v = { ok: true, samples: rows.length, days, expiryDays: expDays, buckets, perDay, ruleCheck, correlation: corrs, currentWeights: this.W, defaultWeights: W,
      suggestedWeights: suggested,
      enough, need: 'at least 2,000 logged legs over 3 expiry days before weights are suggested',
      logFiles: files.length, written: this._logStats.written, pending: this._pending.length, lastError: this._logStats.lastError,
      note: 'medianBest30 = median of the best bid in the next 30 min vs the ask at the time of the score (%). If 8-10 is not clearly above 1-3, the score has no edge.' };
    this._calCache = { at: Date.now(), v };
    return v;
  }

  _trade(inst, v, cands, ist, now) {
    const pos = this._open.get(inst);
    if (pos) { this._manage(pos, v, cands, ist, now); return; }
    const block = (why) => { this._entryState[inst] = why; this._confirm[inst] = null; };
    if (!this.enabled) return block('paper trading off');
    if (this.expiryOnly && !v.isExpiryToday) return block('not an expiry day for ' + inst);
    if (isHol_(ist.date)) return block('market holiday');
    if (ist.mins < this.start || ist.mins > this.end) return block('outside entry window');
    if ((this._tradesToday[inst] || 0) >= this.maxTrades) return block('max trades today');
    if (this._lastExitAt[inst] && now - this._lastExitAt[inst] < this.cooldownMins * 60000) return block('cooldown after last exit');
    if (v.warming) return block('warming up');
    if (v.bias === 'NEUTRAL') return block('no clear direction');
    const c = v.best;
    if (!c || c.score < this.minScore) return block(`best score ${c ? c.score : '-'} under ${this.minScore}`);
    if (c.spreadPct == null || c.spreadPct > this.maxSpreadPct) return block('spread too wide');
    if (c.verdict && c.verdict.level === 'NO-GO') return block('spread verdict NO-GO');
    const key = c.strike + c.side;
    const cf = this._confirm[inst];
    this._confirm[inst] = cf && cf.key === key ? { key, n: cf.n + 1 } : { key, n: 1 };
    if (this._confirm[inst].n < 2) { this._entryState[inst] = 'waiting for 2nd confirming read'; return; }
    if (!v.lot) return block('lot size unknown');
    /* T130 (A17): shared paper risk gate, injected by server.js only (docs/244). The control twin is exempt (a benchmark). */
    let gateId = null;
    if (this.paperGate) {
      const g = this.paperGate.tryEnter({ engine: this._gateEngine(), symbol: inst, key: `${inst}|${key}` });
      if (!g.allow) return block(`risk gate: ${g.reasons.join('; ')}`);
      gateId = g.id;
    }
    this._openPos(inst, inst, c, v, ist, now, false, gateId);
    this._tradesToday[inst] = (this._tradesToday[inst] || 0) + 1;
    this._confirm[inst] = null;
    this._entryState[inst] = 'in trade';
  }

  /* Random-entry control: same days, same window, same exits, same trade count
     limit — but the strike side is a coin flip and the moment is random. */
  _control(inst, v, cands, ist, now) {
    const key = inst + '#R';
    const pos = this._open.get(key);
    if (pos) { this._manage(pos, v, cands, ist, now); return; }
    if (!this.enabled || v.warming || !v.lot) return;
    if (this.expiryOnly && !v.isExpiryToday) return;
    if (ist.mins < this.start || ist.mins > this.end) return;
    const done = this._ctlClosed.filter((t) => t.inst === inst).length;
    if (done >= this.maxTrades) return;
    if (this._ctlRoll[inst] === ist.mins) return;                    // one roll per minute
    this._ctlRoll[inst] = ist.mins;
    const p = this.maxTrades / Math.max(1, this.end - this.start);
    if (this.rand() >= p) return;
    const side = this.rand() < 0.5 ? 'CE' : 'PE';
    const c = cands.find((x) => x.side === side && x.moneyness === 'ATM' && x.ask > 0);
    if (!c) return;
    this._openPos(key, inst, c, v, ist, now, true);
  }

  _gateEngine() { return this.name === 'stocks' ? 'gb2-stocks' : 'gamma-blast-v2'; }

  _openPos(key, inst, c, v, ist, now, control, gateId = null) {
    const entry = c.ask > 0 ? c.ask : c.ltp;
    const p = {
      key, inst, control, strike: c.strike, side: c.side, expiry: v.expiry, entry: +entry.toFixed(2),
      lot: v.lot, lotsInit: this.lots, lotsOpen: this.lots, openAt: now, openMins: ist.mins,
      score: c.score, bias: v.bias, why: c.why, stop: +(entry * (1 - this.slPct / 100)).toFixed(2),
      t1Done: false, peak: entry, mark: entry, parts: [],
    };
    if (gateId) p.gateId = gateId;
    this._open.set(key, p);
    this._save();
    if (this.onTrade) try { this.onTrade('open', p); } catch (_) {}
  }

  _manage(p, v, cands, ist, now) {
    const c = cands.find((x) => x.strike === p.strike && x.side === p.side);
    if (c) {
      const m = c.bid > 0 ? c.bid : c.ltp;
      if (m > 0) p.mark = m;
      p.curScore = c.score;
    }
    if (p.mark > p.peak) p.peak = p.mark;
    const gain = (p.mark - p.entry) / p.entry * 100;
    const peakGain = (p.peak - p.entry) / p.entry * 100;
    const heldMin = (now - p.openAt) / 60000;
    const wantDir = p.side === 'CE' ? 1 : -1;

    if (!p.t1Done && gain >= this.t1Pct) {
      p.t1Done = true;
      p.stop = p.entry;
      const n = Math.floor(p.lotsOpen / 2);
      if (n >= 1) this._exitLots(p, n, p.mark, 'T1_HALF', ist, now);
    }
    let reason = null;
    if (p.mark <= p.stop) reason = p.t1Done ? 'BREAKEVEN_STOP' : 'STOP';
    else if (peakGain >= this.trailArmPct && gain <= peakGain * (1 - this.trailGiveFrac)) reason = 'TRAIL';
    else if (ist.mins >= this.squareOff) reason = 'SQUARE_OFF';
    else if (heldMin >= this.noMoveMins && peakGain < 10) reason = 'NO_MOVE';
    else if (!p.control && gain < 20 && heldMin >= 3 && p.curScore != null && p.curScore <= 4) reason = 'SCORE_DECAY';
    else if (!p.control && gain < 20 && heldMin >= 3 && v.direction * wantDir <= -0.4) reason = 'BIAS_FLIP';
    if (reason) this._exitLots(p, p.lotsOpen, p.mark, reason, ist, now);
    else this._save();
  }

  _exitLots(p, n, price, reason, ist, now) {
    const units = n * p.lot;
    const gross = (price - p.entry) * units;
    const ch = roundTripCharges(p.entry, price, units).total;
    p.parts.push({ lots: n, exit: +Number(price).toFixed(2), reason, pnl: +(gross - ch).toFixed(2), charges: +ch.toFixed(2), mins: ist.mins });
    p.lotsOpen -= n;
    if (p.lotsOpen > 0) { this._save(); return; }
    const pnl = +p.parts.reduce((s, x) => s + x.pnl, 0).toFixed(2);
    const invested = p.entry * p.lotsInit * p.lot;
    const rec = {
      date: this._day, inst: p.inst, control: !!p.control, strike: p.strike, side: p.side, expiry: p.expiry,
      entry: p.entry, peak: +p.peak.toFixed(2), lots: p.lotsInit, lot: p.lot, score: p.score, bias: p.bias,
      openMins: p.openMins, closeMins: ist.mins, parts: p.parts, reason: p.parts[p.parts.length - 1].reason,
      pnl, pnlPct: +(pnl / invested * 100).toFixed(1), peakPct: +((p.peak - p.entry) / p.entry * 100).toFixed(1),
    };
    if (this.paperGate && !p.control) this.paperGate.exit({ engine: this._gateEngine(), id: p.gateId || null, pnl, reason: rec.reason });
    this._open.delete(p.key || p.inst);
    if (p.control) { this._ctlClosed.push(rec); this._ctl.push(rec); }
    else { this._lastExitAt[p.inst] = now; this._closed.push(rec); this._all.push(rec); }
    this._save();
    if (this.onTrade) try { this.onTrade('close', rec); } catch (_) {}
  }

  _summary(t) {
    const n = t.length, wins = t.filter((x) => x.pnl > 0).length;
    const net = t.reduce((s, x) => s + x.pnl, 0);
    const gw = t.filter((x) => x.pnl > 0).reduce((s, x) => s + x.pnl, 0);
    const gl = -t.filter((x) => x.pnl < 0).reduce((s, x) => s + x.pnl, 0);
    return { trades: n, wins, winRate: n ? +(wins / n * 100).toFixed(1) : 0, netPnl: Math.round(net),
             avgPerTrade: n ? Math.round(net / n) : 0, profitFactor: gl > 0 ? +(gw / gl).toFixed(2) : (gw > 0 ? 99 : 0),
             bestPeakPct: n ? Math.max(...t.map((x) => x.peakPct || 0)) : 0 };
  }

  status() {
    const open = [...this._open.values()].map((p) => ({
      ...p, gainPct: +((p.mark - p.entry) / p.entry * 100).toFixed(1),
      openPnl: Math.round((p.mark - p.entry) * p.lotsOpen * p.lot + p.parts.reduce((s, x) => s + x.pnl, 0)),
    }));
    const main = this._summary(this._all), ctl = this._summary(this._ctl);
    return {
      name: this.name, enabled: this.enabled,
      config: { minScore: this.minScore, expiryOnly: this.expiryOnly, lots: this.lots, slPct: this.slPct,
        t1Pct: this.t1Pct, trailArmPct: this.trailArmPct, trailGiveFrac: this.trailGiveFrac, noMoveMins: this.noMoveMins,
        maxTrades: this.maxTrades, cooldownMins: this.cooldownMins, maxSpreadPct: this.maxSpreadPct, minPremium: this.minPremium,
        window: `${fmtHM(this.start)}-${fmtHM(this.end)}`, blastFrom: fmtHM(this.blastFrom), windowMin: this.windowMin,
        blastMovePct: this.blastMovePct, weights: this.W, defaultWeights: W,
        rules: { againstBiasCap: this.againstBiasCap, openCapUntil: fmtHM(this.openCapUntil), openCap: this.openCap, news: !!this.newsOf } },
      instruments: this._view,
      entryState: this._entryState,
      openPositions: open.filter((p) => !p.control),
      controlOpen: open.filter((p) => p.control),
      today: this._summary(this._closed),
      allTime: { ...main, since: this._all[0]?.date || null },
      control: { today: this._summary(this._ctlClosed), allTime: { ...ctl, since: this._ctl[0]?.date || null },
        recent: this._ctl.slice(-10).reverse(),
        verdict: main.trades < 20 || ctl.trades < 20 ? 'too few trades to compare (need 20+ each)'
          : main.avgPerTrade > ctl.avgPerTrade ? 'score beating random so far' : 'score NOT beating random so far' },
      recent: this._all.slice(-20).reverse(),
      log: { dir: this.logDir, written: this._logStats.written, pending: this._pending.length, lastError: this._logStats.lastError },
      saveError: this._saveError || null, readError: this._readError || null,
      note: 'PAPER only. The score ranks contracts by volume, OI and OI change right now; it is not a win probability. Compare it with the random-entry control over many expiries before trusting it.',
    };
  }
}

module.exports = GammaBlastV2;
module.exports._buildup = buildup;
module.exports._bs = bs;
