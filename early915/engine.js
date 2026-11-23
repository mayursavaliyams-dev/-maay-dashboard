'use strict';
/**
 * early915/engine — one session's EARLY MOMENTUM state. Deterministic: the same closed bars,
 * levels and confirm inputs give the same rows (live, replay and tests use this one class).
 *
 *   onBars(symbol, closedBars)  → re-evaluates A1–A7 + live tabs on the stock's CLOSED 1-min bars
 *   candidates(limit)           → the confirm queue (max 20): candidates ranked by tabs, RVOL, symbol
 *   setConfirm(symbol, C)       → C1/C2/C3 results ({pass, why, ...})
 *   finalize()                  → RESULT at 09:30 (WATCH CALL / WATCH PUT / WAIT + failed checks)
 *   rows()                      → the board rows (S2 tab "EARLY 9:15")
 *
 * Bars after 09:30 (minute 09:30 itself starts the next window) are ignored: the window is
 * 09:15–09:30, decided on the 09:29 bar (closed at 09:30). No order code.
 */
const R = require('./rules');

const LAST_MIN = 9 * 60 + 29;              // the 09:29 bar is the last bar of the window

class Early915 {
  constructor({ day, levels }) {
    this.day = day;
    this.levels = levels || {};             // { SYM: stockLevels() }
    this.state = new Map();                 // SYM → { ev, side, firstCandidateAt, confirm, result }
    this.finalized = false;
  }

  /** Only bars of `day`, inside 09:15..09:29 — later bars are dropped here (no look-ahead into the result). */
  windowBars(bars) {
    return (bars || []).filter((b) => b && R.istDay(b.t) === this.day && R.istMinute(b.t) >= R.OPEN_MIN && R.istMinute(b.t) <= LAST_MIN)
      .sort((a, b) => a.t - b.t);
  }

  onBars(symbol, bars) {
    const sym = String(symbol).toUpperCase();
    const lv = this.levels[sym];
    if (!lv || this.finalized) return null;
    const st = this.state.get(sym) || { symbol: sym, firstCandidateAt: null, confirm: null, result: null, excluded: lv.banned ? 'F&O ban' : null };
    if (st.excluded) { this.state.set(sym, st); return st; }
    const ev = R.evaluate(this.windowBars(bars), lv);
    const side = R.bestSide(ev);
    st.ev = ev; st.side = side;
    if (side && side.candidate && !st.firstCandidateAt) st.firstCandidateAt = ev.minute;
    this.state.set(sym, st);
    return st;
  }

  candidates(limit = R.TH.maxConfirm) {
    return [...this.state.values()].filter((s) => !s.excluded && s.side && s.side.candidate)
      .sort((a, b) => (b.side.tabCount - a.side.tabCount) || ((b.ev.rvol || 0) - (a.ev.rvol || 0)) || (a.symbol < b.symbol ? -1 : 1))
      .slice(0, limit);
  }

  setConfirm(symbol, C) { const st = this.state.get(String(symbol).toUpperCase()); if (st) st.confirm = C; return st; }

  /** DATA_LATE / C1_LATE: a candidate whose 09:29 bar or futures 09:25 bar was not served in time is WAIT, never judged on older data. */
  flag(symbol, f, why) { const st = this.state.get(String(symbol).toUpperCase()); if (st) { st.flags = st.flags || []; if (!st.flags.some((x) => x.flag === f)) st.flags.push({ flag: f, why }); } return st; }

  finalize() {
    const queue = new Set(this.candidates().map((s) => s.symbol));
    for (const st of this.state.values()) {
      if (st.excluded) { st.result = { result: 'EXCLUDED', failed: [st.excluded] }; continue; }
      if (st.side && st.side.candidate && !queue.has(st.symbol)) { st.result = { result: 'WAIT', failed: [`not in top ${R.TH.maxConfirm} confirm queue`] }; continue; }
      const late = (st.flags || []).filter((x) => x.flag === 'DATA_LATE' || x.flag === 'C1_LATE');
      if (late.length && st.side && st.side.candidate) { st.result = { result: 'WAIT', failed: late.map((x) => `${x.flag}: ${x.why}`) }; continue; }
      st.result = R.decide(st.side, st.confirm);
    }
    this.finalized = true;
    return this.rows();
  }

  rows() {
    const out = [];
    for (const st of this.state.values()) {
      const lv = this.levels[st.symbol] || {};
      const s = st.side, ev = st.ev || {}, C = st.confirm || {};
      const A = s ? s.checks : {};
      const decided = st.result ? st.result.result : (s && s.candidate ? 'WATCH-CANDIDATE' : 'WAIT');
      out.push({
        symbol: st.symbol,
        score: s ? R.score(A, C) : 1,
        sign: !s ? '±' : s.side === 'UP' ? '+' : '−',
        call: decided === 'WATCH CALL' ? 'CALL' : decided === 'WATCH PUT' ? 'PUT' : 'WAIT',
        result: decided,
        side: s ? s.side : null,
        candidate: !!(s && s.candidate),
        firstCandidateAt: st.firstCandidateAt,
        checks: A,
        tabs: s ? s.tabs : null, tabCount: s ? s.tabCount : 0,
        ltp: ev.ltp ?? null, chgPct: ev.chgPct ?? null, rvol: ev.rvol ?? null, vwap: ev.vwap ?? null, ema20_5m: ev.ema20_5m ?? null, asOf: ev.minute || null,
        pivots: lv.pivots || null, prevClose: lv.prevClose ?? null,
        buildup: C.C1 ? C.C1.intervals || null : null,
        option: C.option || null,
        confirm: { C1: C.C1 ? C.C1.pass : null, C2: C.C2 ? C.C2.pass : null, C3: C.C3 ? C.C3.pass : null },
        reasons: st.result ? st.result.failed : (s ? s.why : ['not evaluated']),
        excluded: st.excluded || null,
        flags: (st.flags || []).map((x) => x.flag),
        oneSide: st.oneSide || null,
      });
    }
    const rank = { 'WATCH CALL': 0, 'WATCH PUT': 0, 'WATCH-CANDIDATE': 1, WAIT: 2, EXCLUDED: 3 };
    return out.sort((a, b) => (rank[a.result] - rank[b.result]) || (b.score - a.score) || (a.symbol < b.symbol ? -1 : 1));
  }

  /** Later ONE-SIDE (STEP 3c) detection for the same stock → agree / disagree with the 09:30 side. */
  noteOneSide(symbol, direction, at) {
    const st = this.state.get(String(symbol).toUpperCase());
    if (!st || !st.side || st.oneSide) return null;
    st.oneSide = { direction, at, verdict: direction === st.side.side ? 'agree' : 'disagree' };
    return st.oneSide;
  }
}

/**
 * Replay a recorded day offline: bars per symbol (closed 1-min, any range), levels, and optional
 * recorded confirm inputs { SYM: {C1,C2,C3,option} }. Returns the finalized rows (pure).
 */
function replay(day, levels, barsBySym, confirms = {}) {
  const e = new Early915({ day, levels });
  for (const sym of Object.keys(levels).sort()) e.onBars(sym, barsBySym[sym] || []);
  for (const s of e.candidates()) if (confirms[s.symbol]) e.setConfirm(s.symbol, confirms[s.symbol]);
  return e.finalize();
}

module.exports = { Early915, replay, LAST_MIN };
