/**
 * BOUNCE ENGINE — buy-on-bounce / sell-on-target paper auto-trader.
 *
 * Logic (validated on live tick data — bounce 5% / target 30% / SL 15% was the
 * ONLY profitable config; trailing-exit variants all lost money):
 *   - Watch each ATM-area CE/PE premium. Track its running session LOW.
 *   - When price bounces >= BOUNCE% off that low → paper BUY (reversal confirmed,
 *     avoids the falling-knife of buying every new low).
 *   - Exit on +TARGET% (take profit) or -SL% (stop) from entry.
 *
 * PAPER ONLY by design. One position per strike-key at a time. Caller feeds it
 * the live chain each tick via update(inst, chain). Records closed trades for P&L.
 *
 * ⚠️ Validated on a SINGLE day of data — treat as experimental until multi-day
 * walk-forward confirms it. Off by default (BOUNCE_ENGINE_ENABLED).
 */
/* Contract size from the broker-verified registry. Returns null — never 1 —
   when the instrument is unknown, so a P&L is either right or absent. */
const _registry = require('./instrument-registry.js');
function _lotOf(inst) {
  try { const l = _registry.lotSize(String(inst || '').toUpperCase()); return Number.isFinite(l) && l > 0 ? l : null; }
  catch (_) { return null; }
}

class BounceEngine {
  constructor(cfg = {}) {
    this.enabled  = String(cfg.enabled ?? process.env.BOUNCE_ENGINE_ENABLED ?? 'false').toLowerCase() === 'true';
    this.bouncePct = parseFloat(cfg.bouncePct ?? process.env.BOUNCE_PCT ?? 5);   // % bounce off low to buy
    this.targetPct = parseFloat(cfg.targetPct ?? process.env.BOUNCE_TARGET_PCT ?? 30);
    this.slPct     = parseFloat(cfg.slPct ?? process.env.BOUNCE_SL_PCT ?? 15);
    this.maxStrikes = parseInt(cfg.maxStrikes ?? process.env.BOUNCE_MAX_STRIKES ?? 5); // ATM ± N to watch
    this.lotSize    = parseInt(cfg.lotSize ?? 1);
    this.qtyPerLeg  = parseInt(cfg.qtyPerLeg ?? process.env.BOUNCE_QTY ?? 1);

    this._state = new Map();   // key "strike_TYPE" -> { runLow, lowSeen, pos }
    this._open  = new Map();   // key -> open position
    this._closed = [];         // closed paper trades (today)
    this._date  = '';
    this.onTrade = null;       // optional callback(event, data)

    /* NOTHING HERE SURVIVED A RESTART, AND THE WIN RATE DID NOT SAY SO.
     *
     * `_open` and `_closed` were plain in-memory structures with no load and no
     * save. A restart mid-session therefore did two things at once: an open
     * paper position was never resumed and never closed — it simply ceased to
     * exist and never reached `_closed` — and every statistic below was reset.
     *
     * Measured 2026-09-08: this process is up 35.7% of wall-clock since
     * 2026-08-12. So `winRate` was computed over "trades that both opened AND
     * closed since the last restart", a denominator that excludes exactly the
     * positions a restart interrupted. Restarts are not random with respect to
     * outcome — a crash mid-move, a redeploy after a bad session — which makes
     * that survivorship, not noise.
     *
     * State is per-day by design (`_resetIfNewDay` clears everything), so what
     * is restored is only ever TODAY's. A file from a previous day is ignored
     * rather than merged: resuming yesterday's open position into today's book
     * would be worse than losing it. */
    /* PERSISTENCE IS OPT-IN, AND THAT IS DELIBERATE.
     *
     * The first version of this defaulted to the standard data/ path. Every
     * instance in a process then shared one file, which is right in production —
     * there is exactly one of these — and wrong everywhere else: test/bounce-engine.test.js
     * builds several engines in one process, and the second one restored the
     * first one's open position. The suite caught it immediately (9 failures),
     * and the fix is not to teach the test about the file. It is to stop the
     * engine having hidden shared state that nobody asked for.
     *
     * So a caller that wants durability names the file. `server.js` does. An
     * engine with no `bookFile` keeps everything in memory and SAYS so in
     * status() — `persisted: false` — rather than looking durable and not being.
     */
    this._file = cfg.bookFile
      || (cfg.persist === true
            ? require('./data-paths.js').dataPath('bounce-book.json', 'BOUNCE_BOOK_FILE')
            : null);
    this._safeWrite = this._file ? require('./safe-write.js') : null;
    if (this._file) this._restore();
  }

  _restore() {
    if (!this._file) return;
    try {
      const st = this._safeWrite.readJsonSync(this._file, {
        fallback: null,
        onRecover: (reason, bak) => console.warn(`[bounce] book was corrupt (${reason}); recovered from ${bak}.`),
      });
      if (!st || st.date !== this._today()) return;      // a different day is not our state
      this._date = st.date;
      for (const p of (st.open || [])) if (p && p.key) this._open.set(p.key, p);
      this._closed = Array.isArray(st.closed) ? st.closed : [];
      if (this._open.size || this._closed.length) {
        console.log(`[bounce] restored ${this._open.size} open / ${this._closed.length} closed from today`);
      }
    } catch (e) {
      console.error(`[bounce] book unreadable: ${e.message} — starting flat. Any open position is now unmanaged.`);
    }
  }

  _persist() {
    if (!this._file) return;
    try {
      this._safeWrite.writeJsonSync(this._file, {
        date: this._date || this._today(),
        open: [...this._open.entries()].map(([key, p]) => ({ ...p, key })),
        closed: this._closed.slice(-500),
      }, { backup: true });
    } catch (e) { console.error(`[bounce] book save failed: ${e.message}`); }
  }

  _today() { return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10); }
  _resetIfNewDay() {
    const d = this._today();
    if (d !== this._date) { this._date = d; this._state.clear(); this._open.clear(); this._closed = []; this._persist(); }
  }
  _hms() { return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(11, 19); }

  // Feed the live chain. inst e.g. 'NIFTY'; chain = { atm, interval, rows:[{strike,ce,pe}] }
  update(inst, chain) {
    if (!this.enabled || !chain || !chain.rows) return;
    this._resetIfNewDay();
    const atm = chain.atm, step = chain.interval || 50;
    for (const row of chain.rows) {
      if (Math.abs((row.strike - atm) / step) > this.maxStrikes) continue; // only ATM±N
      for (const type of ['ce', 'pe']) {
        const leg = row[type]; if (!leg) continue;
        const ltp = Number(leg.ltp || 0); if (!(ltp > 0)) continue;
        this._tick(inst, row.strike, type.toUpperCase(), ltp);
      }
    }
  }

  _tick(inst, strike, type, ltp) {
    const key = `${inst}_${strike}_${type}`;
    let st = this._state.get(key);
    if (!st) { st = { runLow: ltp, lowSeen: true, pos: null }; this._state.set(key, st); return; }

    if (!st.pos) {
      if (ltp < st.runLow) { st.runLow = ltp; }
      // BUY when bounced >= bouncePct off the running low
      if (st.runLow > 0 && (ltp - st.runLow) / st.runLow >= this.bouncePct / 100) {
        /* T130 (A17): shared paper risk gate, injected by server.js only (docs/244). Refused → no entry; the
           running low restarts here so the next attempt needs a FRESH bounce (as after a close). */
        let gateId = null;
        if (this.paperGate) {
          const g = this.paperGate.tryEnter({ engine: 'bounce-book', symbol: inst, key });
          if (!g.allow) { st.runLow = ltp; return; }
          gateId = g.id;
        }
        st.pos = { inst, strike, type, entry: ltp, entryAt: this._hms(), peak: ltp, qty: this.qtyPerLeg };
        if (gateId) st.pos.gateId = gateId;
        this._open.set(key, st.pos);
        this._persist();
        if (this.onTrade) try { this.onTrade('BUY', { ...st.pos, key }); } catch (e) { this.lastCallbackError = 'onTrade BUY: ' + e.message; }
      }
    } else {
      const pos = st.pos;
      if (ltp > pos.peak) pos.peak = ltp;

      /* MARK THE POSITION TO MARKET, HERE, WHERE THE PRICE ALREADY IS.
         This engine saw `ltp` on every tick and kept only `peak`, so an open
         position carried no current price and no P&L. positions-book already
         maps `mtm: p.ltp` and `pnl: p.pnl` — the adapter was wired for numbers
         that were never set, and 28 open positions showed "—" on the dashboard
         while the engine had the price in hand.

         The contract size comes from the registry. If it is unknown the P&L
         stays NULL rather than being computed against an assumed lot of 1 — a
         wrong rupee figure on a live panel is worse than a blank one. */
      pos.ltp = ltp;
      pos.ltpAt = this._hms();
      const lot = _lotOf(pos.inst);
      pos.pnl = lot != null ? +(((ltp - pos.entry) * pos.qty * lot).toFixed(2)) : null;
      pos.pnlPct = pos.entry > 0 ? +((((ltp - pos.entry) / pos.entry) * 100).toFixed(2)) : null;

      const tgtHit = (ltp - pos.entry) / pos.entry >= this.targetPct / 100;
      const slHit  = (pos.entry - ltp) / pos.entry >= this.slPct / 100;
      if (tgtHit || slHit) {
        const pnlPct = ((ltp - pos.entry) / pos.entry) * 100;
        /* pnlAbs was (exit - entry) * qty — the CONTRACT SIZE was missing, so
           every closed-trade rupee figure was understated by the lot (65 for
           NIFTY). Found 2026-07-31 while wiring the live panel. Null when the
           lot is unknown, never a number computed against an assumed 1. */
        const closed = { ...pos, exit: ltp, exitAt: this._hms(), pnlPct: +pnlPct.toFixed(1),
                         pnlAbs: lot != null ? +((ltp - pos.entry) * pos.qty * lot).toFixed(2) : null,
                         lot, reason: slHit ? 'SL' : 'TARGET' };
        this._closed.push(closed);
        this._persist();
        if (this.paperGate) this.paperGate.exit({ engine: 'bounce-book', id: pos.gateId || null, pnl: closed.pnlAbs, reason: closed.reason });
        this._open.delete(key);
        st.pos = null; st.runLow = ltp; // reset, look for next bounce
        if (this.onTrade) try { this.onTrade('SELL', { ...closed, key }); } catch (e) { this.lastCallbackError = 'onTrade SELL: ' + e.message; }
      }
    }
  }

  status() {
    const wins = this._closed.filter(t => t.pnlPct > 0).length;
    const net = this._closed.reduce((s, t) => s + t.pnlPct, 0);
    return {
      enabled: this.enabled,
      config: { bouncePct: this.bouncePct, targetPct: this.targetPct, slPct: this.slPct, maxStrikes: this.maxStrikes },
      openPositions: [...this._open.values()],
      /* Live totals, computed where the positions are. The dashboard renders;
         it does not compute (see the DASHBOARD RULE in dashboard.html). Unknown
         legs are COUNTED, not silently dropped from the sum. */
      openPnl: (() => {
        const known = [...this._open.values()].filter(p => typeof p.pnl === 'number');
        return known.length ? +known.reduce((a, p) => a + p.pnl, 0).toFixed(2) : null;
      })(),
      openPnlKnown: [...this._open.values()].filter(p => typeof p.pnl === 'number').length,
      openPnlUnknown: [...this._open.values()].filter(p => typeof p.pnl !== 'number').length,
      closedToday: this._closed.length,
      wins,
      /* null, not 0: no closed trades is not a 0% win rate. */
      winRate: this._closed.length ? +(100 * wins / this._closed.length).toFixed(0) : null,
      /* The denominator, stated. These figures cover TODAY only — the engine
         resets at the day boundary by design — and they now survive a restart
         within the day. Before 2026-09-08 they covered "since the last restart",
         which on a process up ~36% of wall-clock is not a window a reader could
         have guessed. */
      /* The denominator, stated. Without a bookFile these cover only the time
         since this process started, which on a server up ~36%% of wall-clock is
         not a window a reader could have guessed. */
      persisted: !!this._file,
      window: this._file
        ? 'today, persisted across restarts within the day'
        : 'since this process started — NOT persisted (no bookFile configured)',
      netPnlPct: +net.toFixed(1),
      recent: this._closed.slice(-12).reverse(),
    };
  }
}

module.exports = BounceEngine;
