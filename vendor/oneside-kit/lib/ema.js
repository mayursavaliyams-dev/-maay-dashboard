'use strict';
// Incremental EMA (TradingView alpha = 2/(n+1)) + "cross trigger price".
// Trigger price = the close at which EMA-fast would equal EMA-slow on the NEXT bar,
// computed from the last CLOSED values — so it is known before the candle closes.

class Ema {
  constructor(n, value = null) { this.n = n; this.a = 2 / (n + 1); this.value = value; }
  next(close) { return this.value === null ? close : this.a * close + (1 - this.a) * this.value; }
  update(close) { this.value = this.next(close); return this.value; }
}

// fast, slow: Ema objects holding last CLOSED values. Returns { price, side }
// side 'UP' = a close ABOVE price makes a bullish cross; 'DOWN' = close BELOW price makes a bearish cross.
function crossTrigger(fast, slow) {
  if (fast.value === null || slow.value === null) return null;
  const af = fast.a, as = slow.a;
  const price = ((1 - as) * slow.value - (1 - af) * fast.value) / (af - as);
  if (fast.value < slow.value) return { price, side: 'UP' };
  if (fast.value > slow.value) return { price, side: 'DOWN' };
  return { price, side: null };
}

module.exports = { Ema, crossTrigger };
