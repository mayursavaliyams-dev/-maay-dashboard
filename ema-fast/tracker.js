'use strict';
// STEP 3b core (pure, no I/O, INFO_ONLY): incremental EMA9/21 per stock x timeframe,
// exact cross-trigger price, signal stages PROVISIONAL -> CONFIRMED -> VERIFIED | REJECTED.
// Strategy rules unchanged (EMA 9/21); this only adds speed + verification bookkeeping.
const { Ema, crossTrigger } = require('../vendor/oneside-kit/lib/ema');

const STAGES = Object.freeze(['PROVISIONAL', 'CONFIRMED', 'VERIFIED', 'REJECTED']);

class EmaFastTracker {
  constructor({ tolerancePct = 0.05, fast = 9, slow = 21 } = {}) {
    this.tol = tolerancePct; this.nf = fast; this.ns = slow;
    this.state = new Map();   // key sym|tf -> { fast, slow, trigger, bars, signal }
    this.signals = [];        // every signal ever, with stage history
  }
  _k(sym, tf) { return `${sym}|${tf}`; }
  _get(sym, tf) {
    const k = this._k(sym, tf);
    if (!this.state.has(k)) this.state.set(k, { fast: new Ema(this.nf), slow: new Ema(this.ns), trigger: null, bars: 0, open: null });
    return this.state.get(k);
  }
  // load precomputed last-closed EMAs (data/ema-state/<date>.json) - no warm-up fetch
  seed(sym, tf, fastValue, slowValue) {
    const s = this._get(sym, tf);
    s.fast.value = Number.isFinite(fastValue) ? fastValue : null;
    s.slow.value = Number.isFinite(slowValue) ? slowValue : null;
    s.trigger = crossTrigger(s.fast, s.slow);
    return s.trigger;
  }
  trigger(sym, tf) { const s = this.state.get(this._k(sym, tf)); return s ? s.trigger : null; }
  _stage(sig, stage, at, extra) { sig.stage = stage; sig.history.push({ stage, at, ...extra }); }
  // live LTP inside the open candle: grey "watch" row only, never an alert
  onTick(sym, tf, ltp, at) {
    const s = this.state.get(this._k(sym, tf));
    if (!s || !s.trigger || !s.trigger.side || !Number.isFinite(ltp)) return null;
    if (s.open && s.open.stage !== 'REJECTED') return s.open;
    const t = s.trigger;
    const hit = (t.side === 'UP' && ltp > t.price) || (t.side === 'DOWN' && ltp < t.price);
    if (!hit) return null;
    const sig = { sym, tf, side: t.side, triggerPrice: t.price, stage: null, history: [] };
    this._stage(sig, 'PROVISIONAL', at, { ltp });
    s.open = sig; this.signals.push(sig);
    return sig;
  }
  // WS bar closed: update EMAs in O(1), confirm/withdraw the open signal, recompute trigger
  onBarClose(sym, tf, close, at) {
    const s = this._get(sym, tf);
    const trig = s.trigger;
    let sig = s.open; s.open = null;
    const crossed = trig && trig.side && ((trig.side === 'UP' && close > trig.price) || (trig.side === 'DOWN' && close < trig.price));
    s.fast.update(close); s.slow.update(close); s.bars++;
    s.trigger = crossTrigger(s.fast, s.slow);
    if (crossed) {
      if (!sig) { sig = { sym, tf, side: trig.side, triggerPrice: trig.price, stage: null, history: [] }; this.signals.push(sig); }
      this._stage(sig, 'CONFIRMED', at, { close });
      sig.close = close; sig.pendingVerify = true;
      return sig;
    }
    if (sig) this._stage(sig, 'REJECTED', at, { reason: 'PROVISIONAL_NOT_CONFIRMED_AT_CLOSE', close });
    return null;
  }
  // REST candle for that stock only: agree within tolerance -> VERIFIED else REJECTED with reason
  verify(sig, restClose, at) {
    if (!sig || sig.stage !== 'CONFIRMED') return sig;
    sig.pendingVerify = false;
    if (!Number.isFinite(restClose)) { this._stage(sig, 'REJECTED', at, { reason: 'REST_MISSING' }); return sig; }
    const diffPct = Math.abs(restClose - sig.close) / sig.close * 100;
    const stillCrossed = (sig.side === 'UP' && restClose > sig.triggerPrice) || (sig.side === 'DOWN' && restClose < sig.triggerPrice);
    if (diffPct <= this.tol && stillCrossed) this._stage(sig, 'VERIFIED', at, { restClose, diffPct });
    else this._stage(sig, 'REJECTED', at, { reason: stillCrossed ? 'REST_DISAGREES' : 'REST_NOT_CROSSED', restClose, diffPct });
    return sig;
  }
  triggers() {
    const out = [];
    for (const [k, s] of this.state) if (s.trigger) { const [sym, tf] = k.split('|'); out.push({ sym, tf, ...s.trigger }); }
    return out;
  }
}
module.exports = { EmaFastTracker, STAGES };
