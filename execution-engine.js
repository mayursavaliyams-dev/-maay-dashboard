/**
 * ANTIGRAVITY EXECUTION ENGINE
 * Watches for ORB signals → enters ATM+2 option → manages SL/trail/target/EOD exit
 * Works in both paper mode (no real orders) and live mode (Dhan orders).
 *
 * Supports SENSEX (BSE_FNO, lot=20, interval=100) and NIFTY (NSE_FNO, lot=75, interval=50).
 */

const { roundTripCharges } = require('./charges');
const { placeGuarded } = require('./place-guarded');
const { maySendLive } = require('./live-permission');
const stopLoss = require('./stop-loss');
const { assertLimits } = require('./limits');

/* RISK LIMITS THROUGH limits.js — docs/089 §1B.

   Each of these was `parseInt(process.env.X || d)`. Measured against the real
   engine on 2026-08-10:

       AFTERNOON_MAX_TRADES=abc  ->  parseInt  ->  NaN
       tradesToday >= NaN  is false for EVERY count — the cap does not exist

   No error, no log, no test failure. Number() rather than parseInt, because
   parseInt("12abc") is 12: a typo silently becomes a DIFFERENT valid limit.

   A malformed value is a REFUSAL, not the default. Falling back to the default
   feels safe and converts an operator's typo into a silent policy change.

   Bounds are the operator's to set; these are the shipped defaults made
   explicit. */
  /* BOUNDS ARE A SANITY RAIL, NOT A POLICY.

     The first version of this bounded AFTERNOON_MAX_TRADES at 50 and refused to
     start: the deployed .env sets 100. The limits module was right and the bound
     was a guess — so these are now set from what is ACTUALLY configured
     (AFTERNOON_MAX_TRADES=100, MAX_TRADES_PER_DAY=100, MAX_CONSECUTIVE_LOSSES=8)
     with headroom, and their job is to catch a fat finger — a stray zero, a
     negative, a percentage written as a fraction — not to express an opinion
     about how much the operator may trade.

     A bound that refuses a real configuration is worse than no bound: it teaches
     whoever hits it to widen the rail rather than read it. */
const RISK_LIMITS = assertLimits({
  MAX_DAILY_LOSS_PERCENT: { default: 2,  min: 0, max: 100 },
  MAX_CONSECUTIVE_LOSSES: { default: 5,  min: 1, max: 1000, integer: true },
  MAX_DRAWDOWN_PERCENT:   { default: 20, min: 0, max: 100 },
});

const _registry = require('./instrument-registry');

/* The registry knows each instrument's expiry weekday and is broker-verified.
   A failure here must not throw inside an order path — it returns null, the
   risk layer's expiry-concentration check goes UNEVALUABLE, and the order
   blocks. Failing closed on an unknown expiry is correct. */
function safeExpiry(inst) {
  try { return _registry.nextExpiry(inst) || null; } catch (_) { return null; }
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const SQUARE_OFF_H  = 15;
const SQUARE_OFF_M  = 15;

function istNow() {
  return new Date(Date.now() + IST_OFFSET_MS);
}

function istMins(d) {
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

class ExecutionEngine {
  constructor({ live, getSignal, getPrice, getOrbLevels, getOpenPosition, setOpenPosition,
                pushClosedPosition, incrementTrades, getTradesToday, getMaxTrades, getVwap,
                // Phase 2.3 — the chokepoint. `broker` is the RiskGuardedBroker.
                // `live` remains for READS (quotes, chains); its placeOrder is
                // neutralised by the guard and will throw if anything calls it.
                broker, getRiskState, getMarginVerdict,
                // Instrument params
                lotSize, strikeInterval, atmRound, exchangeSegment, instrumentName }) {
    this.live             = live;
    this.broker           = broker || null;
    this.getRiskState     = getRiskState || null;
    this.getMarginVerdict = getMarginVerdict || null;
    this.getSignal        = getSignal;
    this.getPrice         = getPrice;
    this.getOrbLevels     = getOrbLevels;
    this.getOpenPosition  = getOpenPosition;
    this.setOpenPosition  = setOpenPosition;
    this.pushClosedPosition = pushClosedPosition;
    this.incrementTrades  = incrementTrades;
    this.getTradesToday   = getTradesToday;
    this.getMaxTrades     = getMaxTrades;
    this.getVwap          = getVwap;
    // Optional trend gate — server injects a function returning { recommend, confidence }
    // from /api/trend. When set, refuses entries whose direction contradicts the trend
    // (e.g. signal=CALL while trend=BUY_PUT). Set via engine.setTrendProvider(fn).
    this._getTrend        = null;

    // Instrument identity
    // Omitted legacy input keeps its default; explicit unknown/invalid lots stay unknown.
    this.lotSize         = lotSize === undefined ? 20 : lotSize;
    this.strikeInterval  = strikeInterval  || 100;
    this.atmRound        = atmRound        || 100;
    this.exchangeSegment = exchangeSegment || 'BSE_FNO';
    this.instrumentName  = instrumentName  || 'SENSEX';

    // Risk params from env
    // Default capital matches .env baseline (₹1,00,000). Was 500000 — a stale
    // default that would have 5×-oversized positions if .env ever loaded blank.
    this.capital       = parseFloat(process.env.CAPITAL_TOTAL           || 100000);
    this.riskPct       = parseFloat(process.env.CAPITAL_PER_TRADE_PERCENT|| 5) / 100;
    this.slPct         = parseFloat(process.env.STOP_LOSS_PERCENT        ||  5) / 100;
    this.trailMult     = parseFloat(process.env.TRAIL_AFTER_MULTIPLE     || 2);
    this.trailLockPct  = parseFloat(process.env.TRAIL_LOCK_PERCENT       || 50) / 100;
    this.targetMult    = parseFloat(process.env.TARGET_PERCENT           || 150) / 100 + 1; // 2.5x
    this.strikeOffset  = parseInt(process.env.STRIKE_OFFSET              || 2);
    // Charge-aware guard: skip a trade unless expected gross profit at target is
    // at least this multiple of the round-trip cost. 0 = disabled. 1.5 means the
    // edge must clear charges by 50% before the trade is worth taking.
    this.minEdgeMultiple = parseFloat(process.env.MIN_EDGE_OVER_CHARGES || 0);
    this.paperMode     = (process.env.TRADE_MODE || 'paper') !== 'live';
    /* How old a quote may be before the stop is declared unmeasured, and how long
       a PAPER position may stay unobservable before it is closed as FEED_STALE. */
    this.maxPriceAgeMs    = Number(process.env.MAX_PRICE_AGE_MS) || 45000;
    this.stalePaperExitMs = Number(process.env.STALE_PAPER_EXIT_MS) || 180000;

    // Per-instrument auto flag overrides the global AUTO_TRADE_ENABLED.
    // Order: SENSEX_AUTO_ENABLED / NIFTY_AUTO_ENABLED → AUTO_TRADE_ENABLED → false
    // Use this to enable NIFTY-only trading without firing the disabled SENSEX strategy.
    const perInstrumentKey = `${(this.instrumentName || '').toUpperCase()}_AUTO_ENABLED`;
    const perInstrumentVal = process.env[perInstrumentKey];
    this.autoEnabled = perInstrumentVal != null
      ? perInstrumentVal === 'true'
      : process.env.AUTO_TRADE_ENABLED === 'true';

    this.maxDailyLossPct = RISK_LIMITS.MAX_DAILY_LOSS_PERCENT / 100;
    this.maxConsecLosses = RISK_LIMITS.MAX_CONSECUTIVE_LOSSES;

    // Per-instrument premium cap — skip the trade if option LTP exceeds this.
    // Forces deeper-OTM strikes that fit the user's per-trade ₹ budget.
    const maxPremEnvKey = `${(this.instrumentName || '').toUpperCase()}_MAX_PREMIUM`;
    this.maxPremium = parseFloat(process.env[maxPremEnvKey] || 0) || null;
    // Per-instrument premium floor — skip ultra-cheap options where
    // brokerage (₹60 RT) eats any plausible gain (entry ₹0.05 × 65 lot = ₹3 deployed).
    const minPremEnvKey = `${(this.instrumentName || '').toUpperCase()}_MIN_PREMIUM`;
    this.minPremium = parseFloat(process.env[minPremEnvKey] || 0) || null;
    this._getDailyPnl  = null; // injected by server

    this._lastSignal      = 'WAIT';
    this._enteredToday    = false;
    this._todayDate       = '';
    this._consecLosses    = 0;     // resets only on a winning trade
    this._haltedReason    = null;  // 'DAILY_LOSS' | 'CONSEC_LOSSES' | 'DRAWDOWN' | null
    this._dailyLossHalt   = null;  // Phase 0: persisted { day, at, loss, limit } of today's DAILY_LOSS trip

    // Peak equity tracker for drawdown circuit. Initialized to starting capital;
    // updated on each profitable close. Drawdown = (peak - current) / peak.
    // Halts when drawdown exceeds MAX_DRAWDOWN_PERCENT (default 20%).
    this._peakEquity         = this.capital;
    this.maxDrawdownPct      = RISK_LIMITS.MAX_DRAWDOWN_PERCENT / 100;
  }

  // Runtime config update — called by /api/config PATCH to apply changes
  // without restarting the bot. Partial object: only provided keys are updated.
  setConfig(partial) {
    const applied = {};
    const num = (v) => { const n = Number(v); return isFinite(n) ? n : null; };
    if (partial.STOP_LOSS_PERCENT        != null && num(partial.STOP_LOSS_PERCENT)        != null) { this.slPct          = num(partial.STOP_LOSS_PERCENT) / 100;        applied.STOP_LOSS_PERCENT        = num(partial.STOP_LOSS_PERCENT); }
    if (partial.TARGET_PERCENT           != null && num(partial.TARGET_PERCENT)           != null) { this.targetMult     = num(partial.TARGET_PERCENT) / 100 + 1;       applied.TARGET_PERCENT           = num(partial.TARGET_PERCENT); }
    if (partial.TRAIL_AFTER_MULTIPLE     != null && num(partial.TRAIL_AFTER_MULTIPLE)     != null) { this.trailMult      = num(partial.TRAIL_AFTER_MULTIPLE);           applied.TRAIL_AFTER_MULTIPLE     = num(partial.TRAIL_AFTER_MULTIPLE); }
    if (partial.TRAIL_LOCK_PERCENT       != null && num(partial.TRAIL_LOCK_PERCENT)       != null) { this.trailLockPct   = num(partial.TRAIL_LOCK_PERCENT) / 100;       applied.TRAIL_LOCK_PERCENT       = num(partial.TRAIL_LOCK_PERCENT); }
    if (partial.CAPITAL_PER_TRADE_PERCENT!= null && num(partial.CAPITAL_PER_TRADE_PERCENT)!= null) { this.riskPct        = num(partial.CAPITAL_PER_TRADE_PERCENT)/100; applied.CAPITAL_PER_TRADE_PERCENT= num(partial.CAPITAL_PER_TRADE_PERCENT); }
    if (partial.MAX_DAILY_LOSS_PERCENT   != null && num(partial.MAX_DAILY_LOSS_PERCENT)   != null) { this.maxDailyLossPct= num(partial.MAX_DAILY_LOSS_PERCENT) / 100;   applied.MAX_DAILY_LOSS_PERCENT   = num(partial.MAX_DAILY_LOSS_PERCENT); }
    if (partial.CAPITAL_TOTAL            != null && num(partial.CAPITAL_TOTAL)            != null) { this._rebaseCapital(num(partial.CAPITAL_TOTAL));                    applied.CAPITAL_TOTAL            = num(partial.CAPITAL_TOTAL); }
    return applied;
  }

  getConfig() {
    return {
      STOP_LOSS_PERCENT:         +(this.slPct * 100).toFixed(2),
      TARGET_PERCENT:            +((this.targetMult - 1) * 100).toFixed(2),
      TRAIL_AFTER_MULTIPLE:      +this.trailMult.toFixed(2),
      TRAIL_LOCK_PERCENT:        +(this.trailLockPct * 100).toFixed(2),
      CAPITAL_PER_TRADE_PERCENT: +(this.riskPct * 100).toFixed(2),
      MAX_DAILY_LOSS_PERCENT:    +(this.maxDailyLossPct * 100).toFixed(2),
      CAPITAL_TOTAL:             this.capital
    };
  }

  _resetIfNewDay() {
    const d = istNow().toUTCString().slice(0, 16);
    if (d !== this._todayDate) {
      this._todayDate    = d;
      this._enteredToday = false;
      // Daily-loss halt resets each morning; consecutive-loss halt does NOT
      // (a 5-trade losing streak across days is still a streak — needs manual reset).
      if (this._haltedReason === 'DAILY_LOSS') this._haltedReason = null;
    }
  }

  // Called by _exit() after each trade closes. Tracks streaks and halts the
  // engine when MAX_CONSECUTIVE_LOSSES is hit (defends against the 2023-style
  // 9% win-rate regime burning through the account before it self-corrects).
  recordTradeResult({ pnl }) {
    // Half-compound (Rule B): on a profit, only PROFIT_REINVEST_PCT of the
    // profit goes back into the active capital used for sizing — the other
    // half is moved to a "reserve" pile that's protected from later losses.
    // Losses come out of active capital in full (reserve is safe).
    const PROFIT_REINVEST_PCT = Number(process.env.PROFIT_REINVEST_PCT || 0.5);
    if (this.reserve == null) this.reserve = 0;
    const beforeActive = this.capital, beforeReserve = this.reserve;

    /* PHASE 0 (2026-10-09) — WRITE-AHEAD. docs/APPROVAL-consec-losses-persisted-stale.md.
       The persist used to run BEFORE the loss counter was updated, so disk always held
       the streak one trade stale: a streak landing exactly on the limit restarted
       un-halted and took one more losing trade, and a win never persisted its reset.
       Now the NEXT state (capital, reserve, peak, streak) is computed first, written
       through safe-write (atomic + .bak), and only then applied to memory — so disk is
       never behind memory, and a crash between the two leaves disk AHEAD (fail-closed). */
    let nextCapital = this.capital, nextReserve = this.reserve;
    if (pnl > 0) {
      const toReserve = pnl * (1 - PROFIT_REINVEST_PCT);
      nextCapital += pnl - toReserve;
      nextReserve += toReserve;
    } else {
      nextCapital += pnl;
    }
    const nextTotal = nextCapital + (nextReserve || 0);
    const nextPeak = nextTotal > this._peakEquity ? nextTotal : this._peakEquity;
    const nextConsec = pnl > 0 ? 0 : this._consecLosses + 1;
    this._persistRiskState({ capital: nextCapital, reserve: nextReserve, consecLosses: nextConsec, peakEquity: nextPeak });

    this.capital = nextCapital;
    this.reserve = nextReserve;
    console.log(`[${this.instrumentName}] Equity: active ₹${beforeActive.toFixed(0)}→₹${this.capital.toFixed(0)}  reserve ₹${beforeReserve.toFixed(0)}→₹${this.reserve.toFixed(0)}  total ₹${(this.capital+this.reserve).toFixed(0)}`);

    // Drawdown circuit. Track peak equity (active + reserve); halt if current
    // drops more than MAX_DRAWDOWN_PERCENT below peak. Distinct from the daily
    // loss limit — catches slow multi-day bleeds the daily check misses.
    const totalEquity = this.capital + (this.reserve || 0);
    this._peakEquity = nextPeak;
    const drawdown = (this._peakEquity - totalEquity) / this._peakEquity;
    if (drawdown > this.maxDrawdownPct && this.autoEnabled) {
      this.autoEnabled = false;
      this._haltedReason = 'DRAWDOWN';
      console.warn(`[${this.instrumentName}] ⛔ Max drawdown ${(drawdown*100).toFixed(1)}% (peak ₹${this._peakEquity.toFixed(0)} → now ₹${totalEquity.toFixed(0)}) — auto trading DISABLED. Reset via /api/engine/reset?inst=${this.instrumentName}`);
    }

    if (pnl > 0) {
      if (this._consecLosses > 0) {
        console.log(`[${this.instrumentName}] ✅ Win — consecutive-loss counter reset (was ${this._consecLosses})`);
      }
      this._consecLosses = 0;
    } else {
      this._consecLosses += 1;
      console.log(`[${this.instrumentName}] ⚠️  Loss — consecutive losses: ${this._consecLosses}/${this.maxConsecLosses}`);
      if (this._consecLosses >= this.maxConsecLosses) {
        this._haltedReason = 'CONSEC_LOSSES';
        this.autoEnabled = false;
        console.warn(`[${this.instrumentName}] ⛔ HALT: ${this._consecLosses} losses in a row — auto trading DISABLED. Use POST /api/engine/reset to resume.`);
      }
    }
  }

  /* PHASE 0 (2026-10-09) — the ONE writer of data/equity-<inst>.json. Persisted risk
     state = capital + reserve + consecLosses + peakEquity (ADR-003) + dailyLossHalt.
     `next` overrides fields for a write-ahead; anything not given is the current value.
     Atomic write + .bak through safe-write (C3-07). Returns true when written. */
  _persistRiskState(next = {}) {
    try {
      const _path = require('path');
      const file = _path.resolve(`./data/equity-${this.instrumentName.toLowerCase()}.json`);
      const pick = (k, cur) => (Object.prototype.hasOwnProperty.call(next, k) ? next[k] : cur);
      require('./safe-write.js').writeJsonSync(file, {
        capital: pick('capital', this.capital), reserve: pick('reserve', this.reserve),
        consecLosses: pick('consecLosses', this._consecLosses), peakEquity: pick('peakEquity', this._peakEquity),
        dailyLossHalt: pick('dailyLossHalt', this._dailyLossHalt || null),   // { day, at, loss, limit } — same IST day only
        updatedAt: new Date().toISOString()
      }, { pretty: true, backup: true });
      return true;
    } catch (e) { console.warn(`[${this.instrumentName}] equity persist failed: ${e.message}`); return false; }
  }

  /* PHASE 0 — the DAILY_LOSS brake used to be session-only: the day's P&L is summed
     from in-memory closed positions, so a mid-day restart reset it to ~0 and the
     brake evaporated until it re-breached. A trip is now persisted (write-ahead)
     with its IST day; on restore the same day it re-applies, the next day it lapses
     exactly as _resetIfNewDay() always cleared it. */
  _dailyLossHaltActive() {
    const h = this._dailyLossHalt;
    return !!(h && h.day === istNow().toISOString().slice(0, 10));
  }
  _tripDailyLoss(loss) {
    const rec = { day: istNow().toISOString().slice(0, 10), at: new Date().toISOString(), loss: +(-loss).toFixed(0), limit: +(this.capital * this.maxDailyLossPct).toFixed(0) };
    this._persistRiskState({ dailyLossHalt: rec });
    this._dailyLossHalt = rec;
  }

  // Manual reset of the consecutive-loss halt. Called by server endpoint
  // when the operator has reviewed the situation and wants to resume.
  resetHalt() {
    const was = { consecLosses: this._consecLosses, haltedReason: this._haltedReason };
    this._consecLosses = 0;
    this._haltedReason = null;
    this._dailyLossHalt = null;   // Phase 0: in memory only, like the streak — the next trade's write-ahead persists it
    // Respect per-instrument flag (SENSEX_AUTO_ENABLED / NIFTY_AUTO_ENABLED),
    // falling back to global AUTO_TRADE_ENABLED. Was using only the global flag
    // — that re-enabled SENSEX (SENSEX_AUTO_ENABLED=false) on any reset, which
    // let SENSEX trade unintentionally.
    const perKey = `${(this.instrumentName || '').toUpperCase()}_AUTO_ENABLED`;
    const perVal = process.env[perKey];
    this.autoEnabled = perVal != null ? perVal === 'true' : process.env.AUTO_TRADE_ENABLED === 'true';
    console.log(`[${this.instrumentName}] 🔓 Halt cleared. Was: ${JSON.stringify(was)}. Auto = ${this.autoEnabled}`);
    return was;
  }

  // ADR-003: durable halts are a PURE FUNCTION of persisted state (consecLosses +
  // peakEquity survive a restart), so a halt can never be lost across a restart nor
  // overridden by a re-armed flag. Session-scoped DAILY_LOSS is handled separately
  // (re-checked live, cleared each morning). Returns a reason string or null.
  /**
   * Move the capital base, and carry the peak with it.
   *
   * Peak equity measures PERFORMANCE. Adding or removing capital is a deposit or a
   * withdrawal: it moves the peak by exactly the rupees it moves the equity. What
   * survives is the DISTANCE between peak and equity - a drawdown somebody actually
   * suffered. What cannot survive is a drawdown manufactured by editing a config
   * file, which is what halted SENSEX at a reported 96% on 2026-09-25 with no trade
   * between the two numbers. The peak is never left below current equity, because a
   * peak under today's equity is not a peak.
   */
  _rebaseCapital(next) {
    const before = this.capital;
    if (!Number.isFinite(next)) return;
    this.capital = next;
    if (next === before) return;
    const wasPeak = this._peakEquity;
    this._peakEquity = Math.max(this._peakEquity + (next - before), this.capital + (this.reserve || 0));
    console.log(`[${this.instrumentName}] capital base Rs${before.toFixed(0)} -> Rs${next.toFixed(0)}; peak equity carried Rs${wasPeak.toFixed(0)} -> Rs${this._peakEquity.toFixed(0)} - a deposit or withdrawal is not a drawdown`);
  }

  _isDurablyHalted() {
    if (this._haltedReason === 'EQUITY_STATE_CORRUPT') return 'EQUITY_STATE_CORRUPT';
    if (this._consecLosses >= this.maxConsecLosses)    return 'CONSEC_LOSSES';
    const eq = this.capital + (this.reserve || 0);
    if (this._peakEquity > 0 && (this._peakEquity - eq) / this._peakEquity > this.maxDrawdownPct) return 'DRAWDOWN';
    return null;
  }

  getHaltStatus() {
    // Re-derive so a restored streak/drawdown reads HALTED even if the transient flag
    // was reset by a restart (ADR-003). A session DAILY_LOSS flag is preserved.
    const durable = this._isDurablyHalted();
    if (durable) this._haltedReason = durable;
    else if (!this._haltedReason && this._dailyLossHaltActive()) this._haltedReason = 'DAILY_LOSS';   // Phase 0
    const totalEquity = this.capital + (this.reserve || 0);
    const dd = this._peakEquity > 0
      ? +((this._peakEquity - totalEquity) / this._peakEquity * 100).toFixed(2)
      : 0;
    return {
      halted: !!this._haltedReason,
      reason: this._haltedReason,
      consecLosses: this._consecLosses,
      maxConsecLosses: this.maxConsecLosses,
      autoEnabled: this.autoEnabled,
      peakEquity: +this._peakEquity.toFixed(0),
      currentEquity: +totalEquity.toFixed(0),
      drawdownPct: dd,
      maxDrawdownPct: +(this.maxDrawdownPct * 100).toFixed(2)
    };
  }

  // True if the TokenManager's token (dhan-auth.js → data/dhan-token.json) is
  // missing, malformed, or past its expiry. Paper mode never calls this.
  // docs/240: was process.env.DHAN_ACCESS_TOKEN — a source the connector did not use.
  _isTokenExpired() {
    try { return require('./dhan-auth').expiredSync(); }
    catch (_) { return true; }   // fail closed: an unreadable store blocks live entries
  }

  // ── Called every 5s by server bot loop ─────────────────────────
  async tick() {
    this._resetIfNewDay();

    const ist  = istNow();
    const mins = istMins(ist);

    // Hard square-off at 15:15
    if (mins >= SQUARE_OFF_H * 60 + SQUARE_OFF_M) {
      const pos = this.getOpenPosition();
      if (pos) {
        console.log(`[${this.instrumentName}] 15:15 square-off triggered`);
        await this._exit(pos, pos.currentPrice, 'EOD_SQUAREOFF');
      }
      return;
    }

    // Market not open yet (before 9:31 IST — let ORB form)
    if (mins < 9 * 60 + 31) return;

    // Monitor open position
    if (this.getOpenPosition()) {
      await this._monitorPosition();
      return;
    }

    // Don't enter if already traded today or auto disabled
    if (!this.autoEnabled)       return;
    if (this._enteredToday)      return;
    if (this.getTradesToday() >= this.getMaxTrades()) return;

    // Live mode + expired Dhan token = no order can succeed; refuse entry
    // and warn (rate-limited to once per minute) until operator refreshes
    // via /api/dhan/login. Paper mode bypasses (no broker call).
    if (!this.paperMode && this._isTokenExpired()) {
      if (!this._tokenWarnedAt || Date.now() - this._tokenWarnedAt > 60000) {
        console.warn(`[${this.instrumentName}] ⛔ Dhan token EXPIRED — auto entry paused. Refresh: http://localhost:${process.env.PORT || 3000}/api/dhan/login`);
        this._tokenWarnedAt = Date.now();
      }
      return;
    }

    // ADR-003: block entry on ANY durable halt (consec-loss / drawdown / corrupt),
    // derived from state so it survives a restart — not a flag that can reset to null.
    // Stays halted across days until the operator clears via POST /api/engine/reset.
    { const durable = this._isDurablyHalted(); if (durable) { this._haltedReason = durable; return; } }
    // Phase 0: a DAILY_LOSS trip persisted earlier TODAY still holds after a restart.
    if (this._dailyLossHaltActive()) { this._haltedReason = 'DAILY_LOSS'; return; }

    // Daily loss limit check
    if (this._getDailyPnl) {
      const todayLoss = this._getDailyPnl();
      if (todayLoss < -(this.capital * this.maxDailyLossPct)) {
        if (this.autoEnabled) {
          this._tripDailyLoss(todayLoss);   // Phase 0: persisted BEFORE the in-memory halt
          this.autoEnabled = false;
          this._haltedReason = 'DAILY_LOSS';
          console.warn(`[${this.instrumentName}] ⛔ Daily loss limit hit (₹${(-todayLoss).toFixed(0)}) — auto trading DISABLED until tomorrow`);
        }
        return;
      }
    }

    // Entry window — default 9:31-10:30 (validated by backtest). Override via
    // ENTRY_WINDOW_END_HOUR / ENTRY_WINDOW_END_MINUTE env vars when you want
    // the bot to fire later in the day (e.g. exploratory paper sessions).
    const entryEndH = parseInt(process.env.ENTRY_WINDOW_END_HOUR || 10);
    const entryEndM = parseInt(process.env.ENTRY_WINDOW_END_MINUTE || 30);
    if (mins > entryEndH * 60 + entryEndM) return;

    // Check for fresh signal
    const signal = this.getSignal();
    if ((signal === 'CALL' || signal === 'PUT') && this._lastSignal === 'WAIT') {
      // Trend gate — block entries that fight a STRONG, RECENT H/L trend.
      // Two guards to avoid false negatives:
      //  (a) confidence must be ≥ 70 (was 50 — caused stale morning trend to
      //      block legitimate afternoon counter-direction breakouts).
      //  (b) the last opposite break must be < 60 min ago for the trend to be
      //      considered "live" — if the market has reversed since, the morning
      //      structure shouldn't veto a fresh afternoon break.
      //
      // Override the gate entirely with TREND_GATE_ENABLED=false in .env.
      // Default: OFF — backtest proved it cuts returns 52% in current form.
      if (this._getTrend && (process.env.TREND_GATE_ENABLED ?? 'false').toLowerCase() === 'true') {
        try {
          const t = this._getTrend();
          if (t && t.confidence >= 70) {
            const oppose = (signal === 'CALL' && t.recommend === 'BUY_PUT')
                        || (signal === 'PUT'  && t.recommend === 'BUY_CALL');
            const sticky = t.lastOppositeMinsAgo == null || t.lastOppositeMinsAgo < 60;
            if (oppose && sticky) {
              console.warn(`[${this.instrumentName}] ⛔ ${signal} blocked: ${t.trend} ${t.confidence}% (opposite break ${t.lastOppositeMinsAgo ?? '?'}m ago) — ${t.reason || ''}`);
              this._lastSignal = signal;
              this._blockedByTrendCount = (this._blockedByTrendCount || 0) + 1;
              return;
            }
          }
        } catch (e) {
          /* T11 FAIL-CLOSED (2026-10-11, docs/228 §3). The gate is ON (the operator asked for it)
             and it could not run. Until this date the entry went through un-gated (fails OPEN).
             A gate that cannot answer now BLOCKS this signal edge, exactly like a gate that said
             "oppose": counted, logged, and `_lastSignal` set so the same edge is not retried every
             tick. It never crashes tick(). With the gate OFF (the default) this code is not reached. */
          this._trendGateErrors = (this._trendGateErrors || 0) + 1;
          this._blockedByTrendGateErrorCount = (this._blockedByTrendGateErrorCount || 0) + 1;
          this._lastTrendGateError = { at: new Date().toISOString(), signal, error: String((e && e.message) || e).slice(0, 200) };
          console.warn(`[${this.instrumentName}] ⛔ ${signal} blocked: trend gate is ON and failed (x${this._trendGateErrors}): ${(e && e.message) || e}`);
          this._lastSignal = signal;
          return;
        }
      }
      await this._enter(signal);
    }
    this._lastSignal = signal;
  }

  setTrendProvider(fn) { this._getTrend = fn; }

  // Restore active capital + reserve from disk (called by server after construct).
  // No-op if file missing or stale (>30 days old — fresh paper run instead).
  //
  // C3-07, FAIL-CLOSED FIX. This used to end with
  //     catch (e) { console.warn(`equity restore failed: ${e.message}`); }
  // so a corrupt data/equity-<inst>.json was swallowed and `_consecLosses` stayed at
  // its default 0 — SILENTLY DISARMING the halt-after-N-consecutive-losses brake,
  // precisely when a crash had just happened and the file was most likely to be torn.
  //
  // For a risk brake, "state unknown" must mean "brake ON". A corrupt file now
  // recovers from .bak; if it cannot be recovered the engine HALTS and says so rather
  // than trading on with a fabricated clean slate. Resume via POST /api/engine/reset
  // after manual review. (Same fix already live in afternoon-engine.js.)
  restoreEquity() {
    try {
      const _fs = require('fs'); const _path = require('path');
      const file = _path.resolve(`./data/equity-${this.instrumentName.toLowerCase()}.json`);
      if (!_fs.existsSync(file)) return;
      const s = require('./safe-write.js').readJsonSync(file, {
        onRecover: (reason, bak) => console.warn(`[${this.instrumentName}] equity state was corrupt (${reason}); recovered from ${bak}.`),
      });
      const ageMs = Date.now() - new Date(s.updatedAt || 0).getTime();
      if (ageMs > 30 * 24 * 3600 * 1000) {
        console.log(`[${this.instrumentName}] equity file stale (${Math.round(ageMs/86400000)} days) — keeping baseline ₹${this.capital}`);
        return;
      }
      if (Number.isFinite(s.capital))      this.capital      = s.capital;
      if (Number.isFinite(s.reserve))      this.reserve      = s.reserve;
      if (Number.isFinite(s.consecLosses)) this._consecLosses = s.consecLosses;
      if (Number.isFinite(s.peakEquity))   this._peakEquity  = s.peakEquity;   // ADR-003: restore peak so drawdown-halt survives restart
      // Phase 0: today's DAILY_LOSS trip survives a mid-day restart; another day's lapses.
      if (s.dailyLossHalt && typeof s.dailyLossHalt.day === 'string') {
        this._dailyLossHalt = s.dailyLossHalt;
        if (this._dailyLossHaltActive()) {
          this._haltedReason = 'DAILY_LOSS'; this.autoEnabled = false;
          console.warn(`[${this.instrumentName}] ⛔ DAILY_LOSS halt restored from disk (tripped ${s.dailyLossHalt.at}, loss ₹${s.dailyLossHalt.loss}) — auto stays OFF until tomorrow or POST /api/engine/reset`);
        }
      }
      console.log(`[${this.instrumentName}] 📥 Restored equity: active ₹${this.capital.toFixed(0)} + reserve ₹${(this.reserve||0).toFixed(0)} = ₹${((this.capital + (this.reserve||0))).toFixed(0)} (consec losses: ${this._consecLosses})`);
    } catch (e) {
      this._haltedReason = 'EQUITY_STATE_CORRUPT';
      this.autoEnabled = false;
      console.error(`[${this.instrumentName}] ⛔ EQUITY STATE UNRECOVERABLE: ${e.message}`);
      console.error(`[${this.instrumentName}] ⛔ Cannot know the loss streak — HALTING (fail closed). POST /api/engine/reset after manual review.`);
    }
  }

  // ── Find option security ID and LTP from live chain ────────────
  // Walks OTM strikes from `strikeOffset` outward (up to MAX_OFFSET=12) and
  // picks the first one whose LTP fits between MIN_PREMIUM and MAX_PREMIUM
  // for the instrument. Matches backtest behavior (was previously fixed at
  // offset=2 with no premium cap check — engine entered trades way above
  // deployment cap, or missed entries when first strike had no liquidity).
  async _getOption(signal) {
    const spot   = this.getPrice();
    const atm    = Math.round(spot / this.atmRound) * this.atmRound;
    const type   = signal === 'CALL' ? 'CE' : 'PE';
    const inst   = this.instrumentName.toUpperCase();
    const MAX_PREM = parseFloat(process.env[`${inst}_MAX_PREMIUM`] || 0) || null;
    const MIN_PREM = parseFloat(process.env[`${inst}_MIN_PREMIUM`] || 0) || null;
    const MAX_OFFSET = parseInt(process.env.STRIKE_WALK_MAX_OFFSET || 12);

    let chain = null;
    try { chain = await this._getChain(spot); }
    catch (err) { console.warn(`[${this.instrumentName}] chain fetch failed:`, err.message); }

    // Walk from configured base offset outward
    const startOff = Math.max(1, this.strikeOffset || 2);
    for (let off = startOff; off <= MAX_OFFSET; off++) {
      const signedOff = signal === 'CALL' ? off : -off;
      const strike    = atm + signedOff * this.strikeInterval;
      const row       = chain?.strikes.find(s => Number(s.strike) === Number(strike));
      const side      = row ? (signal === 'CALL' ? row.ce : row.pe) : null;
      const ltp       = side?.ltp;
      if (!side?.securityId || !ltp || ltp <= 0) {
        console.log(`[${this.instrumentName}] off=${off} ${strike}${type} — no live data, walk further`);
        continue;
      }
      if (MAX_PREM && ltp > MAX_PREM) {
        console.log(`[${this.instrumentName}] off=${off} ${strike}${type} ₹${ltp.toFixed(2)} > cap ₹${MAX_PREM} — walk deeper OTM`);
        continue;
      }
      if (MIN_PREM && ltp < MIN_PREM) {
        console.log(`[${this.instrumentName}] off=${off} ${strike}${type} ₹${ltp.toFixed(2)} < floor ₹${MIN_PREM} — too cheap, stop walk`);
        break;       // deeper OTM will be even cheaper; bail
      }
      console.log(`[${this.instrumentName}] off=${off} ${strike}${type} ₹${ltp.toFixed(2)} ✓ fits caps`);
      return { strike, type, securityId: side.securityId, ltp };
    }

    // No real, placeable contract fits the configured premium range.
    const fallbackStrike = atm + (signal === 'CALL' ? this.strikeOffset : -this.strikeOffset) * this.strikeInterval;
    return { strike: fallbackStrike, type, securityId: null, ltp: null };
  }

  async _getChain(spot) {
    if (this.instrumentName === 'NIFTY') {
      return this.live.getNiftyOptionChain(spot);
    }
    return this.live.getOptionChain(spot);
  }

  // ── Enter trade ─────────────────────────────────────────────────
  // Manual test entry — bypasses signal/window/auto checks. For end-to-end
  // pipeline validation (sizing → strike walk → slippage → exit → equity).
  // Honors all the real entry mechanics; only the *trigger* is manual.
  // Refuses in live mode unless force flag passed, to avoid accidental real orders.
  async forceEntry(signal, { allowLive = false } = {}) {
    if (!this.paperMode && !allowLive) {
      return { ok: false, error: 'forceEntry blocked in LIVE mode (pass allowLive to override)' };
    }
    if (this.getOpenPosition()) {
      return { ok: false, error: 'position already open' };
    }
    if (signal !== 'CALL' && signal !== 'PUT') {
      return { ok: false, error: 'signal must be CALL or PUT' };
    }
    console.log(`[${this.instrumentName}] 🧪 MANUAL TEST entry: ${signal}`);
    await this._enter(signal);
    const pos = this.getOpenPosition();
    return pos
      ? { ok: true, position: pos }
      : { ok: false, error: 'entry did not open — check premium caps / chain data (see logs)' };
  }

  async _enter(signal) {
    // Entry only: never turn a disabled/unknown registry lot into another instrument's lot.
    // Monitoring and reducing exits continue to use the stored position quantity.
    if (!Number.isSafeInteger(this.lotSize) || this.lotSize <= 0) {
      console.warn(`[${this.instrumentName}] SKIP - lot size unavailable or invalid; entry refused`);
      return;
    }
    console.log(`[${this.instrumentName}] Signal ${signal} — attempting entry`);

    const { strike, type, securityId, ltp } = await this._getOption(signal);
    if (!ltp || ltp <= 0) {
      console.warn(`[${this.instrumentName}] Could not determine option LTP — skipping`);
      return;
    }

    // A real chain security ID is required for both paper and live execution.
    if (!securityId) {
      console.warn(`[${this.instrumentName}] SKIP — no real chain securityId for ${strike}${type}. Not a placeable trade.`);
      return;
    }

    if (this.maxPremium && ltp > this.maxPremium) {
      console.log(`[${this.instrumentName}] SKIP — option LTP ₹${ltp.toFixed(2)} > cap ₹${this.maxPremium} (${strike}${type})`);
      return;
    }
    if (this.minPremium && ltp < this.minPremium) {
      console.log(`[${this.instrumentName}] SKIP — option LTP ₹${ltp.toFixed(2)} < floor ₹${this.minPremium} (${strike}${type}) — too cheap, brokerage eats it`);
      return;
    }
    // Compounded position sizing: lots = floor(equity × riskPct / cost-per-lot).
    // Min 1 lot — even if budget < 1 lot, take it (per-trade ₹ cap above
    // already filtered overpriced premiums). As equity grows, lots scale.
    const riskAmount = this.capital * this.riskPct;
    const lots       = Math.max(1, Math.floor(riskAmount / (ltp * this.lotSize)));
    const quantity   = lots * this.lotSize;
    const deployed   = lots * ltp * this.lotSize;
    console.log(`[${this.instrumentName}] Sizing: equity ₹${this.capital.toFixed(0)} × ${(this.riskPct*100).toFixed(1)}% = ₹${riskAmount.toFixed(0)} budget → ${lots} lot(s) (${quantity} qty) @ ₹${ltp.toFixed(2)} = ₹${deployed.toFixed(0)} deployed`);

    // ── Charge-aware guard ──────────────────────────────────────────
    // At high trade frequency, brokerage + STT + slippage can erase the edge.
    // Skip unless expected gross profit at target clears the round-trip cost by
    // the configured margin. Uses the shared charges model so the check matches
    // any P&L accounting. Disabled when MIN_EDGE_OVER_CHARGES=0.
    if (this.minEdgeMultiple > 0) {
      const targetExit   = ltp * this.targetMult;
      const expectedGain = deployed * (this.targetMult - 1);
      const { total: rtCost } = roundTripCharges(ltp, targetExit, quantity);
      if (expectedGain < rtCost * this.minEdgeMultiple) {
        console.log(`[${this.instrumentName}] SKIP — charge guard: expected gain ₹${expectedGain.toFixed(0)} < ₹${rtCost.toFixed(0)} round-trip cost × ${this.minEdgeMultiple} (${strike}${type} @ ₹${ltp.toFixed(2)}, ${lots} lot)`);
        return;
      }
    }

    let orderId = `PAPER-${Date.now()}`;

    /* TWO KEYS. docs/085, docs/089 §1D.
         KEY 1  TRADE_MODE=live  — this engine may act at all  (this.paperMode)
         KEY 2  ALLOW_LIVE       — it may reach a broker

       One key gives you PAPER, not live: without ALLOW_LIVE the entry falls
       through and is recorded as a paper trade, loudly. Returning instead would
       be worse — it would silently drop a signal the engine believed in, and the
       operator would be debugging a missing trade rather than a missing flag.

       The EXIT path below deliberately has no key 2. An exit that needs a
       permission is a position that cannot be closed during the incident that
       made closing necessary — the same reason flatten.js is exempt. */
    const _perm = !this.paperMode
      ? maySendLive({ capability: true, capabilityFlag: 'TRADE_MODE', liveFlag: 'ALLOW_LIVE' })
      : { allowed: false, reason: 'paper mode', key: 1 };
    if (!this.paperMode && !_perm.allowed) {
      console.warn(`[${this.instrumentName}] LIVE ENTRY BLOCKED — ${_perm.reason}. Recording as paper.`);
    }

    /* T130 (A17): the shared PAPER risk gate (paper-gate.js, docs/244), injected by server.js only. A live entry
       (both keys + a security id) never reaches it — it stays on placeGuarded below, unchanged. */
    let _gateId = null;
    if (this.paperGate && !(!this.paperMode && _perm.allowed && securityId)) {
      const g = this.paperGate.tryEnter({ engine: `execution-engine ${this.instrumentName}`, symbol: this.instrumentName, key: `${this.instrumentName}|${signal}|${strike}${type}` });
      if (!g.allow) { console.log(`[${this.instrumentName}] SKIP — paper risk gate: ${g.reasons.join('; ')}`); return; }
      _gateId = g.id;
    }

    if (!this.paperMode && _perm.allowed && securityId) {
      try {
        /* Phase 2.3 — through the chokepoint. This is an ENTRY: it adds risk,
           so it is evaluated in full and may be refused. A refusal is a return,
           not a fallback — there is no other way to the broker from here. */
        const res = await placeGuarded({
          broker: this.broker,
          intent: {
            strategy: 'ORB', instrument: this.instrumentName,
            strike, optionType: type, side: 'BUY',
            expiry: safeExpiry(this.instrumentName),
            stopDistance: ltp * this.slPct,
            lotSize: this.lotSize, requestedLots: lots,
            // No verdict means the margin check is UNEVALUABLE and the order
            // blocks. That is deliberate: this engine may not go live until a
            // margin source is wired to it.
            marginVerdict: this.getMarginVerdict ? this.getMarginVerdict({ instrument: this.instrumentName, strike, type, lots }) : null,
          },
          state: this.getRiskState ? this.getRiskState() : null,
          order: {
            securityId,
            exchangeSegment: this.exchangeSegment,
            transactionType: 'BUY',
            productType:     'INTRADAY',
            orderType:       'MARKET',
            quantity
          },
        });
        orderId = res.orderId || orderId;
        console.log(`[${this.instrumentName}] LIVE BUY order placed: ${orderId}`);
      } catch (err) {
        console.error(`[${this.instrumentName}] Order placement failed (${err.code || 'ERROR'}):`, err.message);
        return;
      }
    } else {
      console.log(`[${this.instrumentName}] PAPER BUY ${quantity} × ${strike}${type} @ ${ltp.toFixed(1)}`);
    }

    // Apply realistic slippage on entry — backtest builds in 2% slip on every
    // fill, but live engine was previously using raw LTP. Without parity, live
    // P&L overstates by ~4% per round-trip vs backtest curves. Reads
    // SLIPPAGE_PERCENT from .env (default 2%) — both buy fills and exit fills
    // are adjusted in the unfavorable direction.
    const slipPct = parseFloat(process.env.SLIPPAGE_PERCENT || 2) / 100;
    const filledEntry = ltp * (1 + slipPct);    // buy fills above quote

    const pos = {
      instrument:   this.instrumentName,
      signal,
      type,
      strike,
      securityId,
      quotedEntry:  ltp,                          // raw quote at signal time
      slippagePct:  slipPct,
      entryPrice:   filledEntry,                  // actual book entry incl. slip
      currentPrice: ltp,
      lots,
      quantity,
      deployed,
      orderId,
      enteredAt:    new Date().toISOString(),
      sl:           filledEntry * (1 - this.slPct),
      trailAt:      filledEntry * this.trailMult,
      trailLocked:  false,
      lockedFloor:  null,
      peakPrice:    filledEntry,
      movingStop:   filledEntry * (1 - this.slPct),
      autoMovingStop: true,
      status:       'OPEN',
      paperMode:    this.paperMode,
      orbHigh:      this.getOrbLevels().high,
      orbLow:       this.getOrbLevels().low,
      vwap:         this.getVwap()
    };

    if (_gateId) pos.gateId = _gateId;
    this.setOpenPosition(pos);
    this.incrementTrades();
    this._enteredToday = true;

    console.log(`[${this.instrumentName}] ENTERED ${signal} ${strike}${type} @ ${ltp.toFixed(1)} | ${lots} lots | deployed ₹${deployed.toFixed(0)} | SL ${pos.sl.toFixed(1)}`);
  }

  // ── Monitor open position ───────────────────────────────────────
  async _monitorPosition() {
    const pos = this.getOpenPosition();
    if (!pos) return;

    let ltp = pos.currentPrice, fresh = false;
    try {
      const spot  = this.getPrice();
      const chain = await this._getChain(spot);
      const row   = chain.strikes.find(s => Number(s.strike) === Number(pos.strike));
      if (row) {
        const side = pos.type === 'CE' ? row.ce : row.pe;
        if (side.ltp > 0) { ltp = side.ltp; fresh = true; }
      }
    } catch (e) { pos.lastPriceError = String(e && e.message || e); }

    pos.currentPrice = ltp;

    /* ── A STOP MEASURED AGAINST A FROZEN PRICE IS NOT A STOP ─────────────────
       Until 2026-09-15 this loop kept `ltp = pos.currentPrice` whenever the chain
       call failed and carried on: the trail, the target and `ltp <= pos.sl` were
       all evaluated against the last price that ever worked, for as long as the
       outage lasted. The position reported OPEN with a steady P&L while nothing
       was measuring it. test/engine-stale-price.test.js proved it on the live
       code before this block existed.

       Now every fresh quote stamps `pos.priceAt`; stop-loss.freshness() decides
       whether the price can be trusted; and an unobservable position is
       (a) marked PRICE_STALE with its age, (b) NOT evaluated for stop/target/trail
       on the frozen number, and (c) in PAPER mode closed as FEED_STALE once it has
       been unobservable for `stalePaperExitMs`, at the last known price and
       labelled so. In LIVE mode there is no honest price to close at, so it stays
       PRICE_STALE and loud — that is the supervisor's and the operator's problem
       to act on, not a number to invent. */
    const nowMs = Date.now();
    if (fresh) { pos.priceAt = nowMs; pos.priceStale = false; pos.priceAgeMs = 0; pos.staleSince = null; }
    const fr = stopLoss.freshness({ priceAt: pos.priceAt ?? null, now: nowMs, maxAgeMs: this.maxPriceAgeMs });
    if (!fr.trusted) {
      if (!pos.staleSince) pos.staleSince = nowMs;
      pos.priceStale = true;
      pos.priceAgeMs = fr.ageMs;
      pos.status = 'PRICE_STALE';
      pos.priceStaleReason = fr.reason;
      if (!this._lastStaleLogMs || nowMs - this._lastStaleLogMs > 60000) {
        this._lastStaleLogMs = nowMs;
        console.error(`[${this.instrumentName}] PRICE STALE — ${fr.reason}. The stop at ${pos.movingStop ?? pos.sl} is NOT being measured.`);
      }
      const unobservedMs = nowMs - pos.staleSince;
      if (this.paperMode && unobservedMs >= this.stalePaperExitMs) {
        console.error(`[${this.instrumentName}] FEED_STALE for ${Math.round(unobservedMs / 1000)}s — paper position closed at the last known price ${ltp}. This exit is a labelled assumption, not a fill.`);
        return this._exit(pos, ltp, 'FEED_STALE');
      }
      this.setOpenPosition(pos);
      return;
    }
    if (ltp > pos.peakPrice) pos.peakPrice = ltp;

    // Trail activation
    if (!pos.trailLocked && ltp >= pos.entryPrice * this.trailMult) {
      const gain       = pos.peakPrice - pos.entryPrice;
      const lockedGain = gain * this.trailLockPct;
      pos.trailLocked  = true;
      pos.lockedFloor  = pos.entryPrice + lockedGain;
      console.log(`[${this.instrumentName}] TRAIL LOCKED @ ${pos.lockedFloor.toFixed(1)}`);
    }

    if (pos.trailLocked) {
      const gain       = pos.peakPrice - pos.entryPrice;
      const lockedGain = gain * this.trailLockPct;
      const newFloor   = pos.entryPrice + lockedGain;
      if (newFloor > pos.lockedFloor) pos.lockedFloor = newFloor;
    }

    pos.movingStop = Math.max(pos.sl || 0, pos.lockedFloor || 0);
    pos.autoMovingStop = true;
    pos.stopDistance = +(ltp - pos.movingStop).toFixed(2);
    pos.stopDistancePct = pos.movingStop > 0 ? +(((ltp / pos.movingStop) - 1) * 100).toFixed(2) : 0;

    pos.status = 'OPEN';
    if (pos.trailLocked) pos.status = 'TRAIL_ACTIVE';

    const mult   = ltp / pos.entryPrice;
    const pnlPct = ((mult - 1) * 100).toFixed(1);
    /* The GROSS mark. Kept under its original name so nothing that already reads
       pos.pnlAbs changes meaning underneath it. */
    const pnlAbs = ((mult - 1) * pos.deployed).toFixed(0);
    /* And the number the operator is actually asking for.
       `pos.pnlAbs` is displayed as this position's P&L, and it is read as "what I
       get if I exit now" — which is net of the round trip. Showing gross there
       overstates every open position by the charge, and it overstates it most
       exactly when the position is small and the decision is closest. Same
       reasoning as the realised path in _exit(); see the note there. */
    const _mtmQty = Number(pos.quantity)
      || (Number(pos.lots) > 0 && Number(this.lotSize) > 0 ? Number(pos.lots) * Number(this.lotSize) : null);
    let _mtmCharges = null;
    if (_mtmQty && Number.isFinite(pos.entryPrice) && Number.isFinite(ltp)) {
      try { _mtmCharges = roundTripCharges(pos.entryPrice, ltp, _mtmQty).total; }
      catch (_) { _mtmCharges = null; }
    }
    const pnlAbsNet = _mtmCharges === null ? null : ((mult - 1) * pos.deployed - _mtmCharges).toFixed(0);

    if (mult >= this.targetMult) {
      console.log(`[${this.instrumentName}] TARGET HIT ${mult.toFixed(2)}x`);
      return this._exit(pos, ltp, 'TARGET');
    }

    if (pos.trailLocked && ltp < pos.lockedFloor) {
      console.log(`[${this.instrumentName}] TRAIL STOP hit @ ${ltp.toFixed(1)} (floor ${pos.lockedFloor.toFixed(1)})`);
      return this._exit(pos, ltp, 'TRAIL_STOP');
    }

    if (ltp <= pos.sl) {
      console.log(`[${this.instrumentName}] STOP LOSS hit @ ${ltp.toFixed(1)}`);
      return this._exit(pos, ltp, 'STOP_LOSS');
    }

    pos.mult   = mult.toFixed(3);
    pos.pnlPct = pnlPct;
    pos.pnlAbs = pnlAbs;
    /* null when the contract count could not be resolved — an unknown charge is
       not a zero charge, and a reader must be able to tell the two apart. */
    pos.pnlAbsNet = pnlAbsNet;
    pos.mtmCharges = _mtmCharges === null ? null : +_mtmCharges.toFixed(2);
    pos.pnlBasis = _mtmCharges === null
      ? 'pnlAbs is GROSS; charges could not be computed'
      : 'pnlAbs is GROSS, pnlAbsNet is net of the round trip';
    this.setOpenPosition(pos);
  }

  // ── Exit trade ──────────────────────────────────────────────────
  async _exit(pos, rawExitPrice, reason) {
    // Apply slippage on exit (sell fills below quote). Backtest assumes 2%
    // haircut per fill; live engine now matches.
    const slipPct = pos.slippagePct ?? (parseFloat(process.env.SLIPPAGE_PERCENT || 2) / 100);
    const exitPrice = rawExitPrice * (1 - slipPct);
    if (!this.paperMode && pos.securityId) {
      try {
        /* Phase 2.3 — through the chokepoint, but as a REDUCING order. It still
           passes the gate, is recorded, and is counted by the breaker; it is
           never refused by it. A kill switch or a breached limit that could
           block an exit would hold the position open in precisely the
           conditions that tripped it. */
        if (!this.broker) throw Object.assign(new Error('no guarded broker wired for exit'), { code: 'ORDER_NO_BROKER' });
        const d = this.broker.approveReducing({
          strategy: 'ORB', instrument: this.instrumentName,
          strike: pos.strike, optionType: pos.type, side: 'SELL',
          requestedLots: pos.lots ?? null,
        });
        await this.broker.placeOrder({
          instrument:      this.instrumentName,
          strike:          pos.strike,
          optionType:      pos.type,
          side:            'SELL',
          lots:            pos.lots ?? null,
          securityId:      pos.securityId,
          exchangeSegment: this.exchangeSegment,
          transactionType: 'SELL',
          productType:     'INTRADAY',
          orderType:       'MARKET',
          quantity:        pos.quantity,
          approval:        d.approval,
        });
        console.log(`[${this.instrumentName}] LIVE SELL order placed`);
      } catch (err) {
        console.error(`[${this.instrumentName}] Exit order failed (${err.code || 'ERROR'}):`, err.message);
      }
    }

    const mult   = exitPrice / pos.entryPrice;
    const pnlPct = ((mult - 1) * 100).toFixed(1);
    const grossAbs = (mult - 1) * pos.deployed;

    /* CHARGES ARE APPLIED HERE, NOT ONLY IN THE PRE-TRADE GUARD.
     *
     * `roundTripCharges` was imported by this file and used in exactly one place:
     * the edge guard at entry, which decides whether a trade is worth taking. The
     * realised P&L was GROSS — and `recordTradeResult` compounds that figure into
     * `this.capital` and persists it to data/equity-*.json. So the engine's own
     * equity curve drifted UPWARD by the full charge amount on every round trip,
     * and that equity is what sizing and the day-loss brake read. A paper book
     * that quietly pays no brokerage is not a paper book; it is a different
     * strategy with better economics than the one that would be run live.
     *
     * The quantity is contracts, not lots — charges are on turnover.
     * If it cannot be determined the charge is UNKNOWN, and an unknown charge is
     * not zero: the trade is booked gross and SAYS SO on the row, so nothing
     * downstream can mistake it for a net figure. */
    const qty = Number(pos.quantity)
      || (Number(pos.lots) > 0 && Number(this.lotSize) > 0 ? Number(pos.lots) * Number(this.lotSize) : null);
    let charges = null;
    if (qty && Number.isFinite(pos.entryPrice) && Number.isFinite(exitPrice)) {
      try { charges = roundTripCharges(pos.entryPrice, exitPrice, qty).total; }
      catch (e) { charges = null; console.warn(`[${this.instrumentName}] charge calculation failed: ${e.message}`); }
    }
    const netAbs = charges === null ? grossAbs : (grossAbs - charges);
    const pnlAbs = netAbs.toFixed(0);

    const closed = {
      ...pos,
      exitPrice,
      exitAt:      new Date().toISOString(),
      exitReason:  reason,
      finalMult:   mult.toFixed(3),
      finalPnlPct: pnlPct,            // still the GROSS move on the premium
      finalPnlAbs: pnlAbs,            // net of charges when they could be computed
      grossPnlAbs: grossAbs.toFixed(0),
      charges:     charges === null ? null : +charges.toFixed(2),
      /* The one field a reader must check before treating finalPnlAbs as net. */
      pnlBasis:    charges === null ? 'GROSS — charges could not be computed' : 'NET of charges',
      status:      reason
    };

    this.pushClosedPosition(closed);
    if (this.paperGate && (pos.gateId || pos.paperMode !== false)) this.paperGate.exit({ engine: `execution-engine ${this.instrumentName}`, id: pos.gateId || null, pnl: parseFloat(pnlAbs), reason });
    this.setOpenPosition(null);

    // Update consecutive-loss counter — may halt the engine if streak limit hit.
    this.recordTradeResult({ pnl: parseFloat(pnlAbs) });

    const emoji = netAbs >= 0 ? '✅' : '❌';
    const chTxt = charges === null ? ' | charges UNKNOWN' : ` | charges ₹${charges.toFixed(0)}`;
    console.log(`[${this.instrumentName}] ${emoji} EXIT ${reason} | ${pos.signal} ${pos.strike}${pos.type} | ${mult.toFixed(2)}x | ${pnlPct}% | net ₹${pnlAbs}${chTxt}`);
  }

  setAutoEnabled(v) {
    // ADR-003 invariant: auto may never be effectively true while durably halted.
    const durable = v && (this._isDurablyHalted() || (this._dailyLossHaltActive() ? 'DAILY_LOSS' : null));   // Phase 0: + persisted daily-loss trip
    this.autoEnabled = !!v && !durable;
    if (durable) console.warn(`[${this.instrumentName}] ⛔ refused to arm auto — halted (${durable}). Clear via POST /api/engine/reset.`);
    else console.log(`[${this.instrumentName}] autoEnabled=${this.autoEnabled} | paper=${this.paperMode}`);
  }

  setTradeMode(mode) {
    this.paperMode = mode !== 'live';
    console.log(`[${this.instrumentName}] tradeMode=${mode} | paper=${this.paperMode}`);
  }

  status() {
    return {
      instrument:   this.instrumentName,
      autoEnabled:  this.autoEnabled,
      paperMode:    this.paperMode,
      capital:      this.capital,
      riskPct:      this.riskPct * 100,
      lotSize:      this.lotSize,
      strikeOffset: this.strikeOffset,
      sl:           this.slPct * 100,
      trailMult:    this.trailMult,
      targetMult:   this.targetMult,
      enteredToday: this._enteredToday
    };
  }
}

module.exports = ExecutionEngine;
