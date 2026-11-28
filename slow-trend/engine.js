'use strict';

// One instance per verified NSE cash underlying. The feed adapter owns the dated
// eligibility, exchange calendar and completeness checks for its input stream.
const MINUTE = 60_000;
const STEP = 5 * MINUTE;
const DAY = 24 * 60 * MINUTE;
const IST = 330 * MINUTE;
const OPEN = 555 * MINUTE;
const DAY_KEY = /^\d{4}-\d\d-\d\d$/;
const goodVolume = value => Number.isSafeInteger(value) && value >= 0;
const defaultSlots = day => day >= '2026-08-03' ? 72 : 75;
const validSlots = slots => slots === 72 || slots === 75;

function buildRvolProfile(symbol, sessions, expectedDays) {
  // expectedDays must come from an independently resolved exchange calendar.
  if (!symbol || !Array.isArray(expectedDays) || expectedDays.length !== 20 ||
      !Array.isArray(sessions) || sessions.length !== 20) return null;
  const byDay = new Map(sessions.map(s => [s?.day, s]));
  const totalCumulative = Array(75).fill(0);
  const counts = Array(75).fill(0);
  for (let i = 0; i < expectedDays.length; i++) {
    const day = expectedDays[i];
    if (typeof day !== 'string' || !DAY_KEY.test(day) || (i && expectedDays[i - 1] >= day)) return null;
    const parsed = Date.parse(day + 'T00:00:00Z');
    if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== day) return null;
    const s = byDay.get(day);
    if (!s || s.normalSession !== true || (s.symbol !== undefined && s.symbol !== symbol)) return null;
    const slots = s.sessionBars ?? defaultSlots(day);
    if (!validSlots(slots) || !Array.isArray(s.volumes) || s.volumes.length !== slots) return null;
    let cumulative = 0;
    for (let j = 0; j < slots; j++) {
      if (!goodVolume(s.volumes[j])) return null;
      cumulative += s.volumes[j];
      totalCumulative[j] += cumulative;
      if (!Number.isSafeInteger(totalCumulative[j])) return null;
      counts[j]++;
    }
  }
  return Object.freeze({
    symbol, days: Object.freeze(expectedDays.slice()),
    meanCumulative: Object.freeze(totalCumulative.map((v, i) => counts[i] === 20 && v > 0 ? v / 20 : null)),
  });
}

// Scalar SMA seed and recursion mirror ema-scanner/indicators.ema(..., 'sma').
class Ema {
  constructor(period) {
    this.period = period;
    this.alpha = 2 / (period + 1);
    this.count = 0;
    this.sum = 0;
    this.value = null;
  }
  push(value) {
    if (this.value !== null) {
      this.value = this.alpha * value + (1 - this.alpha) * this.value;
    } else {
      this.sum += value;
      if (++this.count === this.period) this.value = this.sum / this.period;
    }
  }
}

function validPrice(bar) {
  return [bar.open, bar.high, bar.low, bar.close].every(v => Number.isFinite(v) && v > 0) &&
    bar.high >= Math.max(bar.open, bar.close) && bar.low <= Math.min(bar.open, bar.close);
}

function addPivot(points, price, startMs, recognizedMs) {
  if (points.length === 2) points.shift();
  points.push({ price, startMs, recognizedMs });
}

class SlowTrendEngine {
  constructor(symbol) {
    if (typeof symbol !== 'string' || !symbol.trim()) throw new TypeError('Underlying symbol required');
    this.symbol = symbol;
    this.day = null;
    this.fast = new Ema(9);
    this.slow = new Ema(21);
    this.gap = null;
    this.lastBar = null;
  }

  beginSession(day, slots, openMs, priorDay) {
    // Never carry yesterday's EMA across an unobserved close or session.
    if (this.day && (this.day !== priorDay || this.slot !== this.slots - 1 || this.gap)) {
      this.fast = new Ema(9);
      this.slow = new Ema(21);
    }
    this.day = day;
    this.openMs = openMs;
    this.slots = slots;
    this.slot = -1;
    this.priorDay = priorDay;
    this.window = [];
    this.highs = [];
    this.lows = [];
    this.active = null;
    this.lastSetup = { UP: null, DOWN: null };
    this.openingRange = null;
    this.pv = 0;
    this.cumulative = 0;
    this.volumeKnown = true;
    this.vwap = null;
    this.lastBar = null;
    this.gap = null;
  }

  markGap(reason = 'FEED_GAP') {
    // No prices are queued on this path. The adapter re-reads authoritative
    // held bars from the next expected slot and explicitly attests reconciliation.
    if (!this.gap) this.gap = { reason, through: (this.slot ?? -1) + 1 };
  }

  result(status, reason, bar, event = null, rvol = null) {
    return {
      status, reason, event, direction: event?.direction ?? this.active?.direction ?? null,
      closeMs: bar && Number.isSafeInteger(bar.startMs) ? bar.startMs + STEP : null,
      price: Number.isFinite(bar?.close) ? bar.close : null, rvol,
      vwap: this.vwap ?? null, ema9: this.fast.value, ema21: this.slow.value,
      openingRange: this.openingRange && this.slot >= 2 ? { ...this.openingRange } : null,
    };
  }

  updatePivots(bar) {
    if (this.window.length === 5) this.window.shift();
    this.window.push({ startMs: bar.startMs, high: bar.high, low: bar.low });
    if (this.window.length !== 5) return;
    const c = this.window[2];
    if (this.window.every((b, i) => i === 2 || c.high > b.high))
      addPivot(this.highs, c.high, c.startMs, bar.startMs + STEP);
    if (this.window.every((b, i) => i === 2 || c.low < b.low))
      addPivot(this.lows, c.low, c.startMs, bar.startMs + STEP);
  }

  onBar(bar, ctx = {}) {
    const t = bar?.startMs;
    const at = ctx.asOfMs ?? Date.now();
    if (!Number.isSafeInteger(t) || t < 0 || t >= 8.64e15 - DAY || !Number.isSafeInteger(at)) {
      return this.result('WAIT', 'INVALID_CLOCK', null);
    }
    const midnight = Math.floor((t + IST) / DAY) * DAY - IST;
    const openMs = midnight + OPEN;
    const slot = (t - openMs) / STEP;
    const day = this.day && this.openMs === openMs ? this.day : new Date(midnight + IST).toISOString().slice(0, 10);
    const slots = ctx.sessionBars ?? defaultSlots(day);
    if (ctx.normalSession !== true || !validSlots(slots) || !Number.isInteger(slot) || slot < 0 || slot >= slots) {
      return this.result('WAIT', 'OUTSIDE_VERIFIED_NORMAL_CASH_SESSION', bar);
    }
    if (this.day && this.day > day) return this.result('STALE', 'OLDER_SESSION', bar);
    if (at < t + STEP) return this.result('WAIT', 'CANDLE_NOT_CLOSED', bar);
    if (this.day !== day) {
      const initialGap = !this.day && this.gap;
      this.beginSession(day, slots, openMs, ctx.priorSessionDay);
      if (initialGap) this.gap = initialGap;
    }
    if (slots !== this.slots) {
      this.markGap('SESSION_BOUNDS_CHANGED');
      this.gap.rebuild = true;
      return this.result('GAP', this.gap.reason, bar);
    }
    if (slot < this.slot) return this.result('STALE', 'OUT_OF_ORDER', bar);
    if (slot === this.slot) {
      if (bar.complete === true && ['open','high','low','close','volume'].every(k => bar[k] === this.lastBar[k])) {
        if (ctx.stale === true || (at >= t + 2 * STEP && ctx.reconciled !== true))
          return this.result('STALE', 'STALE_PRICE', bar);
        const lastStatus = this.active?.status === 'CONFIRMED' && this.lastRvol === null ? 'WATCH' : this.active?.status;
        return this.result(this.gap ? 'GAP' : lastStatus ?? 'WAIT', 'DUPLICATE', bar);
      }
      this.markGap('CONFLICTING_FINAL_CANDLE_REBUILD');
      // A changed accepted bar affects historical EMA and VWAP. Only an
      // authoritative session rebuild can reconcile this conflict.
      this.gap.rebuild = true;
      return this.result('GAP', this.gap.reason, bar);
    }
    if (slot > this.slot + 1 || bar.complete !== true || !validPrice(bar)) {
      this.markGap(slot > this.slot + 1 ? 'MISSING_5M_CANDLE' : 'INCOMPLETE_OR_INVALID_CANDLE');
      this.gap.through = Math.max(this.gap.through, slot);
      return this.result('GAP', this.gap.reason, bar);
    }
    if (ctx.stale === true || (at >= t + 2 * STEP && ctx.reconciled !== true)) {
      this.markGap('STALE_PRICE');
      return this.result('STALE', 'STALE_PRICE', bar);
    }
    if (this.gap && (this.gap.rebuild || ctx.reconciled !== true)) return this.result('GAP', this.gap.reason, bar);
    const repairing = !!this.gap;
    if (repairing && slot >= this.gap.through) this.gap = null;
    this.slot = slot;
    this.lastBar = { startMs:t, open:bar.open, high:bar.high, low:bar.low, close:bar.close, volume:bar.volume };
    const prevFast = this.fast.value, prevSlow = this.slow.value;
    this.fast.push(bar.close);
    this.slow.push(bar.close);
    this.updatePivots(bar);
    if (slot < 3) {
      if (!this.openingRange) this.openingRange = { high: bar.high, low: bar.low };
      this.openingRange.high = Math.max(this.openingRange.high, bar.high);
      this.openingRange.low = Math.min(this.openingRange.low, bar.low);
    }
    if (!goodVolume(bar.volume)) this.volumeKnown = false;
    if (this.volumeKnown) {
      this.cumulative += bar.volume;
      this.pv += ((bar.high + bar.low + bar.close) / 3) * bar.volume;
    }
    this.vwap = this.volumeKnown && this.cumulative > 0 ? this.pv / this.cumulative : null;
    const p = ctx.rvolProfile;
    const expectedPrior = ctx.priorNormalSessionDay ?? ctx.priorSessionDay ?? this.priorDay;
    const correctProfile = p?.symbol === this.symbol && p.days?.length === 20 &&
      p.days[19] === expectedPrior && expectedPrior < day;
    const denominator = correctProfile ? p.meanCumulative?.[slot] : null;
    const rvol = this.volumeKnown && Number.isFinite(denominator) && denominator > 0 ? this.cumulative / denominator : null;
    this.lastRvol = rvol;
    const high = this.highs.at(-1), low = this.lows.at(-1);
    const eventFor = (type, setup) => ({
      type, symbol: this.symbol, day, direction: setup.direction, setupId: setup.id,
      closeMs: t + STEP, firstWatchCloseMs: setup.firstWatchCloseMs, observedMs: at, price: bar.close, rvol,
      breakoutLevel: setup.breakout, invalidationPivot: setup.stop, vwap: this.vwap,
      timeliness: setup.late || ctx.late === true || at >= t + 2 * STEP ? 'LATE' : 'ON_TIME',
    });
    if (this.active) {
      const setup = this.active, up = setup.direction === 'UP';
      setup.breakout = up ? high.price : low.price;
      setup.stop = up ? Math.max(setup.stop, low.price) : Math.min(setup.stop, high.price);
      const s = up ? 1 : -1;
      if (s * (bar.close - setup.stop) < 0 || (this.vwap !== null && s * (bar.close - this.vwap) < 0)) {
        const event = eventFor('CANCELLED', setup);
        this.active = null;
        return this.result(this.gap ? 'GAP' : 'WAIT', 'VWAP_OR_PIVOT_INVALIDATED', bar, event, rvol);
      }
      if (this.gap) return this.result('GAP', 'RECONCILING_MISSING_CANDLES', bar, null, rvol);
      if (setup.status === 'WATCH' && s * (bar.close - setup.breakout) > 0 && rvol !== null &&
          rvol >= 1.5 && this.vwap !== null && ctx.late !== true && at < t + 2 * STEP) {
        setup.status = 'CONFIRMED';
        return this.result('CONFIRMED', 'BREAKOUT_WITH_RVOL', bar, eventFor('CONFIRMED', setup), rvol);
      }
      return this.result(rvol === null ? 'WATCH' : setup.status, rvol === null ? 'RVOL_UNAVAILABLE' : 'SETUP_ACTIVE', bar, null, rvol);
    }
    if (this.gap) return this.result('GAP', 'RECONCILING_MISSING_CANDLES', bar, null, rvol);
    if (slot < 3 || prevFast === null || prevSlow === null || !high || !low || this.highs.length < 2 || this.lows.length < 2 ||
        this.vwap === null) return this.result('WAIT', this.vwap === null ? 'VWAP_UNAVAILABLE' : 'WARMUP_OR_STRUCTURE', bar, null, rvol);
    const deltas = [bar.close - this.vwap, this.fast.value - this.slow.value, this.fast.value - prevFast,
      this.slow.value - prevSlow, high.price - this.highs[0].price, low.price - this.lows[0].price];
    const direction = deltas.every(x => x > 0) ? 'UP' : deltas.every(x => x < 0) ? 'DOWN' : null;
    if (!direction || (direction === 'UP' ? bar.close < low.price : bar.close > high.price))
      return this.result('WAIT', 'TREND_NOT_ALIGNED', bar, null, rvol);
    const id = [this.symbol, day, direction, high.startMs, low.startMs].join('|');
    if (this.lastSetup[direction] === id) return this.result('WAIT', 'SETUP_ALREADY_SEEN', bar, null, rvol);
    const late = ctx.late === true || at >= t + 2 * STEP;
    const setup = { direction, id, firstWatchCloseMs: t + STEP, breakout: direction === 'UP' ? high.price : low.price,
      stop: direction === 'UP' ? low.price : high.price, status: 'WATCH', late };
    this.active = setup;
    this.lastSetup[direction] = id;
    return this.result(late ? 'LATE' : 'WATCH', late ? 'DELAYED_OBSERVATION' : 'TREND_ALIGNED',
      bar, eventFor(late ? 'LATE' : 'WATCH', setup), rvol);
  }
}

module.exports = { SlowTrendEngine, buildRvolProfile };
