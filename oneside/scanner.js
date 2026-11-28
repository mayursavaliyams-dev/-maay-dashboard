'use strict';
/**
 * oneside/scanner — STEP 3 (continuous move scanner) + STEP 3c.2 (right-time alert rules), on the One-Side kit.
 *
 * Pure + deterministic: the same ctx, closed bars and news give the same states, events and alerts — live,
 * replay and tests share this class. Kit code is used read-only (vendor/oneside-kit, K.VERSION in every row).
 *
 *   ctx per stock (pre-market, prior data only):  atr = K.atrWilder(prior 15 daily {h,l,c})
 *                                                  sigma = K.noiseSigma(prior 14 sessions), priorSessions = 20
 *   onBars(sym, todayClosedBars)  → steps K.ContinuousState once per NEW closed bar (features on the prefix)
 *   events (CONT_STARTING/RUNNING/TIRING/ENDED) + alert decisions (laneFor) → caller writes / sends
 *
 * ALERT RULES (MASTER STEP 3c.2, owner 19-11; bar CLOSE time = bar start + 1 min):
 *   ONE-SIDE       close 09:30–10:00 : STARTING with relVolume ≥ 1.5, or RUNNING          → phone + board
 *   LATE ONE-SIDE  close 10:00–15:00 : STARTING with relVolume ≥ 3 (option side WAIT)       → phone + board
 *   everything else                  : screen only (logged as would-be alert with its lane = null)
 *   no phone alert after 15:00 · cooldown 15 min per symbol · side always WAIT (INFO_ONLY) on the board.
 * Missing ctx (atr or sigma null, or a null volume) → the stock is DATA_GAP all day (never invented).
 */
const K = require('../vendor/oneside-kit');

const MIN = 60e3;
const COOLDOWN_MS = 15 * MIN;
const hhmmOf = (t) => K.istHHMM(t);

/** which phone lane an event belongs to (null = screen only). closeT = bar close (epoch ms). */
function laneFor(ev, relVolume, closeT) {
  const h = hhmmOf(closeT);
  if (!ev || (ev.state !== 'STARTING' && ev.state !== 'RUNNING')) return null;
  if (h >= 930 && h <= 1000) {
    if (ev.state === 'RUNNING') return 'ONE-SIDE';
    if (typeof relVolume === 'number' && relVolume >= 1.5) return 'ONE-SIDE';
    return null;
  }
  if (h > 1000 && h <= 1500 && ev.state === 'STARTING' && typeof relVolume === 'number' && relVolume >= 3) return 'LATE ONE-SIDE';
  return null;
}

/** NEWS TAG: news for `sym` since the previous close 15:30 and ≤ alert time → "NEWS 12m: title (source)", else "NO NEWS" */
function newsTag(news, sym, alertT, prevCloseT) {
  const xs = (news || []).filter((n) => n && n.sym === sym && !n.backlog && n.t > prevCloseT && n.t <= alertT).sort((a, b) => b.t - a.t);
  if (!xs.length) return { tag: 'NO NEWS', item: null };
  const n = xs[0];
  /* t = published time for RSS rows (receivedAt kept beside it); lateFeed = received > 15 min after published */
  return { tag: `NEWS ${Math.round((alertT - n.t) / MIN)}m: ${n.title} (${n.source}${n.lateFeed ? ' · late feed' : ''})`, item: n };
}
/** news that arrived within 60 min AFTER the alert → "NEWS AFTER 25m: …" */
function newsAfter(news, sym, alertT) {
  const xs = (news || []).filter((n) => n && n.sym === sym && n.t > alertT && n.t <= alertT + 60 * MIN).sort((a, b) => a.t - b.t);
  return xs.length ? `NEWS AFTER ${Math.round((xs[0].t - alertT) / MIN)}m: ${xs[0].title} (${xs[0].source})` : null;
}

class OneSideScanner {
  /** ctxBy: { SYM: { atr, sigma, priorSessions, sector } } — built by buildCtx */
  constructor({ day, ctxBy }) {
    this.day = day;
    this.ctxBy = ctxBy || {};
    this.sym = new Map();   // SYM → { sm, n (bars stepped), last (features), lastR, dataGap, why, lastAlertT, alerts[] }
  }

  onBars(symbol, bars) {
    const sym = String(symbol).toUpperCase();
    const ctx = this.ctxBy[sym];
    let st = this.sym.get(sym);
    if (!st) {
      st = { symbol: sym, sm: new K.ContinuousState(sym), n: 0, last: null, lastR: null, dataGap: false, why: null, lastAlertT: null, alerts: [], timeline: [] };
      if (!ctx || ctx.atr == null || ctx.sigma == null) { st.dataGap = true; st.why = !ctx ? 'no ctx' : ctx.atr == null ? 'ATR (prior daily) missing' : 'noise band (prior 14 sessions) missing'; }
      this.sym.set(sym, st);
    }
    const out = [];
    if (st.dataGap) return out;
    const xs = (bars || []).filter((b) => b && K.istHHMM(b.t) >= 915).sort((a, b) => a.t - b.t);
    if (xs.some((b) => b.v === null || b.v === undefined)) { st.dataGap = true; st.why = 'null volume in today\'s bars'; return out; }
    for (let i = Math.max(st.n, 1); i < xs.length; i++) {   // features need ≥ 2 bars
      const pre = xs.slice(0, i + 1);
      const f = K.computeFeatures(pre, { atr: ctx.atr, sigma: ctx.sigma, priorSessions: ctx.priorSessions, sectorShare: null });
      if (!f) continue;
      const r = st.sm.step(f, K.istHHMM(f.t));
      st.last = f; st.lastR = r;
      st.timeline.push({ t: f.t, close: f.close, score: r.score, state: r.state, moveATR: f.moveATR, relVolume: f.relVolume });
      if (r.event) {
        const closeT = f.t + MIN;
        const lane = laneFor(r.event, f.relVolume, closeT);
        const e = { ...r.event, closeT, relVolume: f.relVolume, lane, kitVersion: K.VERSION };
        if (lane && st.lastAlertT !== null && closeT - st.lastAlertT < COOLDOWN_MS) { e.lane = null; e.suppressed = 'cooldown 15 min'; }
        if (e.lane) st.lastAlertT = closeT;
        out.push(e);
      }
    }
    st.n = Math.max(st.n, xs.length);
    return out;
  }

  row(sym) {
    const st = this.sym.get(sym);
    if (!st) return null;
    const f = st.last || {}, r = st.lastR || {}, ctx = this.ctxBy[sym] || {};
    const pct = (x) => (typeof x === 'number' ? Math.round(x * 1000) / 10 : null);
    const rd = (x, k = 100) => (typeof x === 'number' ? Math.round(x * k) / k : null);
    return {
      symbol: sym, sector: ctx.sector || null,
      state: st.dataGap ? 'DATA_GAP' : (r.dataGap ? 'DATA_GAP' : st.sm.state), dir: st.sm.dir || f.dir || 0,
      score: r.score ?? null, partial: !!r.partial,
      runningSinceMin: st.sm.runningSince && f.t ? Math.round((f.t - st.sm.runningSince) / MIN) : null,
      moveATR: rd(f.moveATR), pullbackPct: pct(f.pullback), ker30: rd(f.ker30), vwapSidePct: pct(f.vwapSide), r2_30: rd(f.r2_30), relVolume: rd(f.relVolume),
      sectorRunning: null, option: null, side: 'WAIT', asOf: f.t ? f.t + MIN : null, close: f.close ?? null, why: st.why, kitVersion: K.VERSION,
    };
  }
  rows() {
    const rows = [...this.sym.keys()].sort().map((s) => this.row(s));
    const run = {};
    for (const r of rows) if (r.state === 'RUNNING' && r.sector) { const k = `${r.sector}|${r.dir}`; run[k] = (run[k] || 0) + 1; }
    for (const r of rows) if (r.sector && r.state === 'RUNNING') r.sectorRunning = run[`${r.sector}|${r.dir}`];
    return rows;
  }
  sectors() {
    const m = new Map();
    for (const r of this.rows()) {
      if (!r.sector) continue;
      const x = m.get(r.sector) || { sector: r.sector, runningUp: 0, runningDown: 0, total: 0 };
      x.total++;
      if (r.state === 'RUNNING') { if (r.dir > 0) x.runningUp++; else if (r.dir < 0) x.runningDown++; }
      m.set(r.sector, x);
    }
    return [...m.values()].sort((a, b) => (b.runningUp + b.runningDown) - (a.runningUp + a.runningDown) || (a.sector < b.sector ? -1 : 1));
  }
}

/** ctx for one stock from the store (prior regular sessions) + 15 prior daily rows. */
function buildCtx({ priorSessions, daily15, sector }) {
  const ps = priorSessions || [];
  return {
    atr: daily15 && daily15.length >= 15 ? K.atrWilder(daily15, 14) : null,
    sigma: ps.length >= 14 ? K.noiseSigma(ps, 14) : null,
    priorSessions: ps.slice(-20), sector: sector || null, sessions: ps.length,
  };
}

/** replay a recorded day (pure): bars by symbol → { events, rows } — used for the ×2 identical check */
function replayDay(day, ctxBy, barsBySym) {
  const s = new OneSideScanner({ day, ctxBy });
  const events = [];
  for (const sym of Object.keys(ctxBy).sort()) {
    const bars = barsBySym[sym] || [];
    for (let i = 1; i <= bars.length; i++) events.push(...s.onBars(sym, bars.slice(0, i)));   // incremental, bar by bar (live path)
  }
  return { events, rows: s.rows() };
}

module.exports = { OneSideScanner, buildCtx, replayDay, laneFor, newsTag, newsAfter, COOLDOWN_MS };
