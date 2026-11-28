'use strict';
// Continuous Move Score 0–10 and the STARTING/RUNNING/TIRING/ENDED state machine.
// Weights and thresholds are FIXED here (pre-registered). Change = new trial.
const { isNum } = require('./bars');

const WEIGHTS = Object.freeze({ N: 2.0, E: 2.0, P: 2.0, V: 1.5, R: 1.5, S: 1.0 }); // sum 10
const REQUIRED = ['N', 'E', 'P', 'V'];

function comp(f) {
  return {
    N: isNum(f.noiseZ) ? (f.noiseZ >= 1.0 ? 1 : f.noiseZ >= 0.7 ? 0.5 : 0) : null,
    E: isNum(f.ker30) ? (f.ker30 >= 0.45 ? 1 : f.ker30 >= 0.30 ? 0.5 : 0)
      : isNum(f.kerSession) ? (f.kerSession >= 0.45 ? 1 : f.kerSession >= 0.30 ? 0.5 : 0) : null,
    // Pullback is only defined after 0.25 ATR of move; before that use 0.5 (neutral), not 0.
    P: isNum(f.pullback) ? (f.pullback <= 0.25 ? 1 : f.pullback <= 0.35 ? 0.5 : 0)
      : (isNum(f.moveATR) ? 0.5 : null),
    V: isNum(f.vwapSide) ? ((f.vwapSide >= 0.9 && f.vwapSlope === f.dir) ? 1 : f.vwapSide >= 0.75 ? 0.5 : 0) : null,
    R: isNum(f.relVolume) ? (f.relVolume >= 2.0 ? 1 : f.relVolume >= 1.5 ? 0.5 : 0) : null,
    S: isNum(f.r2_30) ? (f.r2_30 >= 0.7 ? 1 : f.r2_30 >= 0.5 ? 0.5 : 0) : null,
  };
}

function score(f) {
  const c = comp(f);
  if (REQUIRED.some(k => c[k] === null)) return { score: null, components: c, partial: true, dataGap: true };
  let num = 0, den = 0, partial = false;
  for (const k of Object.keys(WEIGHTS)) {
    if (c[k] === null) { partial = true; continue; }
    num += WEIGHTS[k] * c[k]; den += WEIGHTS[k];
  }
  return { score: Math.round((10 * num / den) * 10) / 10, components: c, partial, dataGap: false };
}

const TH = Object.freeze({
  START_MOVE: 0.4, START_KER: 0.35, START_VWAP: 0.75, START_SCORE: 6, START_BARS: 3,
  RUN_MOVE: 0.8, RUN_PB: 0.35, RUN_VWAP: 0.9, RUN_SCORE: 7.5,
  TIRE_MOVE: 1.5, TIRE_PB_LO: 0.35, TIRE_PB_HI: 0.50, TIRE_KER_FALL_BARS: 10, TIRE_RVOL: 1.0,
  END_PB: 0.50, END_WRONG_VWAP_BARS: 5, END_HHMM: 1515,
  FIRST_HHMM: 930,
});

// Incremental state machine. Feed one closed bar's features at a time.
class ContinuousState {
  constructor(symbol) {
    this.symbol = symbol;
    this.state = 'IDLE';
    this.dir = 0;
    this.goodBars = 0;
    this.wrongVwap = 0;
    this.kerHist = [];
    this.events = [];
    this.runningSince = null;
  }
  _go(state, f, s, reason) {
    this.state = state;
    const ev = { symbol: this.symbol, state, dir: this.dir, confirmedAtTime: f.t, score: s.score,
      moveATR: f.moveATR, pullback: f.pullback, reason: reason || null };
    this.events.push(ev);
    return ev;
  }
  step(f, hhmm) {
    const s = score(f);
    this.kerHist.push(f.ker30);
    if (this.kerHist.length > 20) this.kerHist.shift();
    if (s.dataGap) return { state: this.state, score: null, dataGap: true, event: null };
    if (f.vwap !== null && this.dir !== 0) this.wrongVwap = ((f.close - f.vwap) * this.dir < 0) ? this.wrongVwap + 1 : 0;

    let event = null;
    const active = this.state === 'STARTING' || this.state === 'RUNNING' || this.state === 'TIRING';
    if (active) {
      // END checks first
      if ((isNum(f.pullback) && f.pullback > TH.END_PB) || this.wrongVwap >= TH.END_WRONG_VWAP_BARS
        || hhmm >= TH.END_HHMM || f.dir !== this.dir) {
        event = this._go('ENDED', f, s, f.dir !== this.dir ? 'DIRECTION_FLIP' : hhmm >= TH.END_HHMM ? 'TIME'
          : this.wrongVwap >= TH.END_WRONG_VWAP_BARS ? 'VWAP_WRONG_SIDE' : 'PULLBACK');
        return { state: this.state, score: s.score, components: s.components, event };
      }
    }
    if (this.state === 'IDLE' || this.state === 'ENDED') {
      if (hhmm < TH.FIRST_HHMM || hhmm >= TH.END_HHMM || f.dir === 0) { this.goodBars = 0; }
      else {
        const ok = isNum(f.moveATR) && f.moveATR >= TH.START_MOVE
          && isNum(f.ker30 ?? f.kerSession) && (f.ker30 ?? f.kerSession) >= TH.START_KER
          && isNum(f.vwapSide) && f.vwapSide >= TH.START_VWAP && s.score >= TH.START_SCORE;
        this.goodBars = ok ? this.goodBars + 1 : 0;
        if (this.goodBars >= TH.START_BARS) {
          this.dir = f.dir; this.wrongVwap = 0;
          event = this._go('STARTING', f, s);
        }
      }
    } else if (this.state === 'STARTING') {
      if (f.moveATR >= TH.RUN_MOVE && (!isNum(f.pullback) || f.pullback <= TH.RUN_PB)
        && f.vwapSide >= TH.RUN_VWAP && s.score >= TH.RUN_SCORE) {
        this.runningSince = f.t;
        event = this._go('RUNNING', f, s);
      }
    } else if (this.state === 'RUNNING') {
      const kerFalling = this.kerHist.length > TH.TIRE_KER_FALL_BARS &&
        this.kerHist.slice(-TH.TIRE_KER_FALL_BARS - 1).every((k, i, a) => i === 0 || (isNum(k) && isNum(a[i - 1]) && k < a[i - 1]));
      const pbMid = isNum(f.pullback) && f.pullback > TH.TIRE_PB_LO && f.pullback <= TH.TIRE_PB_HI;
      const volFade = isNum(f.relVolume) && f.relVolume < TH.TIRE_RVOL && f.moveATR >= TH.TIRE_MOVE;
      if (kerFalling || pbMid || volFade) event = this._go('TIRING', f, s, kerFalling ? 'KER_FALLING' : pbMid ? 'PULLBACK_35_50' : 'VOLUME_FADE');
    }
    return { state: this.state, score: s.score, components: s.components, partial: s.partial, event };
  }
}

module.exports = { WEIGHTS, TH, comp, score, ContinuousState };
