'use strict';
// STEP 3b verify queue (INFO_ONLY): CONFIRMED signals wait here for ONE REST candle per stock.
// Rate limit (maxPerSec) + daily budget are enforced here; fetchClose/now are injected (no network in this file).
class VerifyQueue {
  constructor({ tracker, fetchClose, maxPerSec = 4, dailyBudget = 2000, now = () => Date.now() } = {}) {
    if (!tracker || typeof fetchClose !== 'function') throw new Error('tracker + fetchClose required');
    this.tracker = tracker; this.fetchClose = fetchClose; this.rate = maxPerSec; this.budget = dailyBudget; this.now = now;
    this.q = []; this.used = 0; this.sent = [];   // timestamps of calls in the last second
    this.delays = [];                             // ms from CONFIRMED to final stage
  }
  enqueue(sig) { if (sig && sig.stage === 'CONFIRMED' && !this.q.includes(sig)) { sig._queuedAt = this.now(); this.q.push(sig); } return this.q.length; }
  // one pump: process as many as the per-second rate and the budget allow; returns processed signals
  async pump() {
    const out = [];
    const t = this.now();
    this.sent = this.sent.filter((x) => t - x < 1000);
    while (this.q.length && this.sent.length < this.rate) {
      const sig = this.q[0];
      if (this.used >= this.budget) {               // budget gone: reject with reason, never alert unverified
        this.q.shift(); this.tracker.verify(sig, NaN, this.now());
        sig.history[sig.history.length - 1].reason = 'BUDGET_EXHAUSTED'; out.push(sig); continue;
      }
      this.q.shift(); this.used++; this.sent.push(this.now());
      let close = NaN;
      try { close = await this.fetchClose(sig.sym, sig.tf); } catch (_) { close = NaN; }
      this.tracker.verify(sig, close, this.now());
      this.delays.push(this.now() - sig._queuedAt);
      out.push(sig);
    }
    return out;
  }
  stats() {
    const d = [...this.delays].sort((a, b) => a - b);
    const p = (q) => (d.length ? d[Math.min(d.length - 1, Math.floor(q * d.length))] : null);
    return { queued: this.q.length, used: this.used, verified: d.length, p50Ms: p(0.5), p90Ms: p(0.9) };
  }
}
module.exports = { VerifyQueue };
