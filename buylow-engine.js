'use strict';
/**
 * buylow-engine — buy one lot at an intraday low, trail the stop. PAPER ONLY.
 *
 * ── WHY THIS EXISTS, AND WHAT IT IS FOR ─────────────────────────────────────
 *
 * The owner asked for it after seeing the measurement, which is their decision
 * to make. The measurement is not hidden by building it — it is attached to it.
 *
 * `bt-buylow-trail.js` ran this exact rule over 38 days of one-minute option
 * candles (4.29M candles, real costs, stop always assumed to hit first):
 *
 *     5,681 trades   34.8% win   gross +117,224   charges -323,852
 *     net -206,628   =  -36.4 PER TRADE   PF 0.92
 *
 * So the expected value of running this is **negative and known**. That makes
 * this engine a FORWARD TEST, and a forward test is worth having: the backtest
 * says -36 a trade, and nobody has the live-paper number. Either it agrees — and
 * the rule is settled — or it disagrees, and the backtest has a flaw worth
 * finding. `status().vsBacktest` computes that comparison on every read, so the
 * engine reports its own verdict rather than waiting to be asked.
 *
 * ── PAPER, AND NOT NEGOTIABLE HERE ──────────────────────────────────────────
 *
 * `mode` is the string 'PAPER' and there is no branch that changes it. This file
 * has no broker import, no order call, and no code path that could place one.
 * `test/buylow-engine.test.js` asserts the absence rather than trusting it.
 *
 * ── THE FOSSIL LESSON, BUILT IN FROM THE START ──────────────────────────────
 *
 * `docs/124`: a NIFTY 24000 CE at entry 100 sat in another engine's open-position
 * file from July, was restored every boot, managed against a chain 550 points
 * away, and written to the ledger 37 times — carrying +421,393 of fabricated P&L
 * that made that engine look like the only thing working in the project.
 *
 * So a restored position here is checked against the chain it is about to be
 * managed against, on every tick, before anything else. If its strike is not in
 * that chain it is QUARANTINED: not managed, and **not closed**, because closing
 * writes a number to the ledger and a fabricated close is the thing being
 * prevented.
 */

const safeWrite = require('./safe-write');
const { dataPath } = require('./data-paths');
const { roundTripCharges } = require('./charges');
const registry = require('./instrument-registry');

const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const round = (v, d = 2) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);

/* What the backtest said this rule does. Kept as data so `status()` can compare
   the live paper result against it without a human remembering the figure. */
const BACKTEST = Object.freeze({
  source: 'bt-buylow-trail.js, docs/123',
  measuredAt: '2026-09-09',
  archive: '38 days · 23,907 legs · 4.29M one-minute candles',
  n: 5681, winPct: 34.8, netPerTrade: -36.4, profitFactor: 0.92,
  note: 'costs real, stop always assumed to hit first, spread NOT modelled — so the true '
      + 'expectation is worse than -36.4 a trade, not better',
});

class BuyLowEngine {
  constructor(cfg = {}) {
    /* Default OFF. An engine with a measured negative expectation does not turn
       itself on because it was merged. */
    this.enabled = String(cfg.enabled ?? process.env.BUYLOW_ENGINE_ENABLED ?? 'false')
      .toLowerCase() === 'true';

    /* The rule, matching bt-buylow-trail's DEFAULTS so the forward test is
       comparable to the backtest. Changing one without the other makes the
       comparison meaningless, which is why the values are named identically. */
    this.lookback = num(cfg.lookback ?? process.env.BUYLOW_LOOKBACK) ?? 30;
    this.minPremium = num(cfg.minPremium ?? process.env.BUYLOW_MIN_PREMIUM) ?? 20;
    this.maxPremium = num(cfg.maxPremium ?? process.env.BUYLOW_MAX_PREMIUM) ?? 400;
    this.trailPct = num(cfg.trailPct ?? process.env.BUYLOW_TRAIL_PCT) ?? 15;
    this.armAtPct = num(cfg.armAtPct ?? process.env.BUYLOW_ARM_PCT) ?? 15;
    this.hardStopPct = num(cfg.hardStopPct ?? process.env.BUYLOW_STOP_PCT) ?? 25;
    this.entryCutoffMin = 15 * 60;          // 15:00 IST
    this.exitByMin = 15 * 60 + 20;          // 15:20 IST
    this.openFromMin = 9 * 60 + 15;         // 09:15 IST

    /* ONE LOT, as asked. Not configurable upward: the whole point of a forward
       test with a negative expectation is that it costs the smallest amount the
       instrument allows. */
    this.qty = 1;

    /* Caps. The backtest fired 138 times a day; at -36 a trade that is -5,000 a
       day of paper loss and a ledger nobody reads. These make the forward test a
       sample, not a firehose. */
    this.maxTradesPerDay = num(cfg.maxTradesPerDay ?? process.env.BUYLOW_MAX_TRADES) ?? 6;
    this.maxDailyLoss = num(cfg.maxDailyLoss ?? process.env.BUYLOW_MAX_DAILY_LOSS) ?? 3000;

    this._openFile = dataPath('buylow-open.json', 'BUYLOW_OPEN_FILE');
    this._tradesFile = dataPath('buylow-trades.json', 'BUYLOW_TRADES_FILE');

    this._hist = new Map();      // inst|strike|type -> [closes], the lookback window
    this._open = new Map();      // inst -> position
    this._orphans = new Map();   // inst -> quarantined position
    this._allTrades = [];
    this._day = null;
    this._tradesToday = 0;
    this._closedToday = [];
    this._lastSaveError = null;
    this._openCorrupt = false;
    this._skips = {};            // why entries did NOT happen, counted

    this._load();
  }

  /* ── persistence ──────────────────────────────────────────────────────── */

  _load() {
    try {
      const o = safeWrite.readJsonSync(this._openFile, { fallback: { open: [] } });
      for (const p of (o && o.open) || []) this._open.set(p.inst, p);
    } catch (e) {
      /* Unreadable is not empty. Saving is disabled so a partial write cannot
         land on top of a file we could not read. */
      this._openCorrupt = true;
      console.error(`[buylow] OPEN POSITIONS UNRECOVERABLE: ${e.message}. Saving disabled; `
        + 'file untouched. Reconcile by hand.');
    }
    try {
      const rows = safeWrite.readJsonSync(this._tradesFile, { fallback: [] });
      this._allTrades = Array.isArray(rows) ? rows : [];
    } catch (e) {
      this._allTrades = [];
      this._lastSaveError = `trades unreadable: ${e.message}`;
    }
  }

  _saveOpen() {
    if (this._openCorrupt) return;
    try {
      safeWrite.writeJsonSync(this._openFile, { open: [...this._open.values()] }, { backup: true });
    } catch (e) { this._lastSaveError = `open: ${e.message}`; }
  }

  _saveTrades() {
    try { safeWrite.writeJsonSync(this._tradesFile, this._allTrades.slice(-5000), { backup: true }); }
    catch (e) { this._lastSaveError = `trades: ${e.message}`; }
  }

  _ist() {
    const d = new Date(Date.now() + 5.5 * 3600 * 1000);
    return { date: d.toISOString().slice(0, 10), mins: d.getUTCHours() * 60 + d.getUTCMinutes() };
  }

  _resetIfNewDay(date) {
    if (this._day === date) return;
    this._day = date;
    this._tradesToday = 0;
    this._closedToday = [];
    this._skips = {};
    /* The lookback window is intraday. Carrying yesterday's closes into today
       would call this morning's first print a 30-minute low against a window
       that ended at yesterday's close. */
    this._hist.clear();
  }

  _skip(reason) { this._skips[reason] = (this._skips[reason] || 0) + 1; }

  lotOf(inst) {
    const m = registry.getMeta(inst) || {};
    return num(m.lotSize) ?? null;      // never a hardcoded fallback
  }

  /* ── the tick ─────────────────────────────────────────────────────────────
   *
   * `feed` = { spot, atm, rows: [{strike, ce:{ltp}, pe:{ltp}}] } — the same shape
   * the other engines are fed with. */
  update(inst, feed) {
    if (!this.enabled) return;
    if (!feed || !Array.isArray(feed.rows) || !feed.rows.length) { this._skip('no-chain'); return; }
    inst = String(inst).toUpperCase();

    const { date, mins } = this._ist();
    this._resetIfNewDay(date);

    /* ── THE FOSSIL GUARD, before anything else ─────────────────────────────
       docs/124. A position is checked against the chain it is about to be
       managed against. Not closed — closing writes a number to the ledger, and
       a fabricated close is exactly what this prevents. */
    const pos = this._open.get(inst);
    if (pos) {
      const inChain = feed.rows.some((r) => Number(r.strike) === Number(pos.strike));
      if (!inChain) {
        if (!this._orphans.has(inst)) {
          console.error(`[buylow] ORPHANED POSITION — ${inst} ${pos.type} ${pos.strike} @ ${pos.entry} `
            + `is not in the live chain (atm ${feed.atm}). NOT managed, NOT closed. `
            + 'Reconcile data/buylow-open.json by hand.');
        }
        this._orphans.set(inst, { inst, type: pos.type, strike: pos.strike, entry: pos.entry,
          openedAt: pos.openedAt || null, chainAtm: feed.atm ?? null,
          detectedAt: new Date().toISOString(),
          reason: `strike ${pos.strike} is not in the live chain (atm ${feed.atm})` });
        return;
      }
      this._orphans.delete(inst);
      this._manage(inst, pos, feed, mins, date);
      return;                       // one position at a time, per instrument
    }

    /* ── history, then entry ───────────────────────────────────────────────*/
    this._record(inst, feed);

    if (mins < this.openFromMin) { this._skip('pre-open'); return; }
    if (mins > this.entryCutoffMin) { this._skip('after-entry-cutoff'); return; }
    if (this._tradesToday >= this.maxTradesPerDay) { this._skip('daily-trade-cap'); return; }
    if (this._dayPnl() <= -this.maxDailyLoss) { this._skip('daily-loss-cap'); return; }

    this._tryEnter(inst, feed, mins, date);
  }

  /** Keep the lookback window of closes per leg. */
  _record(inst, feed) {
    for (const r of feed.rows) {
      for (const type of ['CE', 'PE']) {
        const ltp = num(type === 'CE' ? r.ce && r.ce.ltp : r.pe && r.pe.ltp);
        if (ltp === null) continue;      // absent is not zero
        const key = `${inst}|${r.strike}|${type}`;
        const arr = this._hist.get(key) || [];
        arr.push(ltp);
        if (arr.length > this.lookback + 2) arr.shift();
        this._hist.set(key, arr);
      }
    }
  }

  /**
   * The same low as the backtest: the previous `lookback` samples were all
   * strictly higher, and the latest sample is higher than the one before it —
   * the turn is confirmed, so this is not a knife-catch.
   */
  _tryEnter(inst, feed, mins, date) {
    const lot = this.lotOf(inst);
    if (!lot) { this._skip('no-lot-size'); return; }

    let best = null;
    for (const r of feed.rows) {
      for (const type of ['CE', 'PE']) {
        const key = `${inst}|${r.strike}|${type}`;
        const h = this._hist.get(key);
        if (!h || h.length < this.lookback + 2) continue;

        const entry = h[h.length - 1];
        const prev = h[h.length - 2];
        if (!(entry > prev)) continue;                         // no confirmed turn
        if (entry < this.minPremium || entry > this.maxPremium) continue;

        const window = h.slice(0, h.length - 2);
        if (!window.every((p) => p > prev)) continue;           // prev was the low

        /* Closest to the money wins, because that is the most liquid leg and the
           spread — which the backtest does not model — is smallest there. */
        const dist = Math.abs(Number(r.strike) - Number(feed.atm ?? r.strike));
        if (!best || dist < best.dist) best = { strike: Number(r.strike), type, entry, dist };
      }
    }
    if (!best) { this._skip('no-signal'); return; }

    const pos = {
      inst, type: best.type, strike: best.strike,
      entry: round(best.entry), last: round(best.entry), peak: round(best.entry),
      qty: this.qty, lot, lotSource: 'instrument-registry',
      armed: false, openMins: mins, openDate: date,
      openedAt: new Date().toISOString(),
      mode: 'PAPER',
      rule: `low(${this.lookback}) + confirm · trail ${this.trailPct}% armed at +${this.armAtPct}% · hard stop ${this.hardStopPct}%`,
    };
    /* T130 (A17): shared paper risk gate, injected by server.js only (docs/244). Refused → no entry, counted. */
    if (this.paperGate) {
      const g = this.paperGate.tryEnter({ engine: 'buylow', symbol: inst, key: `${inst}|${pos.strike}|${pos.type}` });
      if (!g.allow) { this._skip('risk-gate'); return; }
      pos.gateId = g.id;
    }
    this._open.set(inst, pos);
    this._tradesToday++;
    this._saveOpen();
    console.log(`[buylow] OPEN ${inst} ${pos.type} ${pos.strike} @ ${pos.entry} `
      + `(1 lot × ${lot}) [PAPER]`);
    if (typeof this.onTrade === 'function') { try { this.onTrade('OPEN', pos); } catch (_) { /* a hook must not lose the position */ } }
  }

  _manage(inst, pos, feed, mins, date) {
    const row = feed.rows.find((r) => Number(r.strike) === Number(pos.strike));
    const ltp = num(pos.type === 'CE' ? row.ce && row.ce.ltp : row.pe && row.pe.ltp);
    /* No quote is not a price of zero. The position is left alone. */
    if (ltp === null) { this._skip('no-quote-on-open-position'); return; }

    pos.last = round(ltp);
    if (ltp > pos.peak) pos.peak = round(ltp);
    if (!pos.armed && pos.peak >= pos.entry * (1 + this.armAtPct / 100)) pos.armed = true;

    const stop = pos.armed ? pos.peak * (1 - this.trailPct / 100)
                           : pos.entry * (1 - this.hardStopPct / 100);

    let reason = null;
    if (ltp <= stop) reason = pos.armed ? 'TRAIL' : 'STOP';
    else if (mins >= this.exitByMin) reason = 'TIME';

    if (!reason) { this._saveOpen(); return; }
    this._close(inst, pos, ltp, reason, mins, date);
  }

  _close(inst, pos, exit, reason, mins, date) {
    const gross = (exit - pos.entry) * pos.lot * pos.qty;
    const ch = roundTripCharges(pos.entry, exit, pos.lot * pos.qty);
    const charges = num(ch && (ch.total ?? ch)) ?? 0;
    const trade = {
      ...pos, exit: round(exit), exitAt: new Date().toISOString(), closeMins: mins,
      closeDate: date, reason,
      gross: round(gross), charges: round(charges), pnl: round(gross - charges),
    };
    if (this.paperGate) this.paperGate.exit({ engine: 'buylow', id: pos.gateId || null, pnl: trade.pnl, reason });
    this._open.delete(inst);
    this._orphans.delete(inst);
    this._allTrades.push(trade);
    this._closedToday.push(trade);
    this._saveOpen();
    this._saveTrades();
    console.log(`[buylow] CLOSE ${inst} ${pos.type} ${pos.strike} @ ${round(exit)} `
      + `(${reason}) pnl ₹${trade.pnl} [PAPER]`);
    if (typeof this.onTrade === 'function') { try { this.onTrade('CLOSE', trade); } catch (_) { /* a hook must not lose the trade */ } }
    return trade;
  }

  _dayPnl() { return this._closedToday.reduce((a, t) => a + (t.pnl || 0), 0); }

  /* ── status, which reports its own verdict ────────────────────────────────*/
  status() {
    const n = this._allTrades.length;
    const p = this._allTrades.map((t) => num(t.pnl)).filter((x) => x !== null);
    const wins = p.filter((x) => x > 0);
    const losses = p.filter((x) => x < 0);
    const total = p.reduce((a, b) => a + b, 0);

    const live = n ? {
      n, winPct: round(100 * wins.length / n, 1),
      net: round(total), netPerTrade: round(total / n, 1),
      charges: round(this._allTrades.reduce((a, t) => a + (num(t.charges) || 0), 0)),
      profitFactor: losses.length
        ? round(wins.reduce((a, b) => a + b, 0) / -losses.reduce((a, b) => a + b, 0), 2) : null,
    } : null;

    return {
      enabled: this.enabled,
      /* One string, no branch. There is no live path in this file. */
      mode: 'PAPER',
      qty: this.qty, lots: '1 lot, not configurable upward',
      rule: { lookback: this.lookback, trailPct: this.trailPct, armAtPct: this.armAtPct,
              hardStopPct: this.hardStopPct, minPremium: this.minPremium, maxPremium: this.maxPremium,
              entryCutoffMin: this.entryCutoffMin, exitByMin: this.exitByMin },
      caps: { maxTradesPerDay: this.maxTradesPerDay, maxDailyLoss: this.maxDailyLoss,
              tradesToday: this._tradesToday, dayPnl: round(this._dayPnl()) },
      open: [...this._open.values()],
      orphans: [...this._orphans.values()],
      orphanNote: this._orphans.size
        ? 'a restored position is not in the live chain. NOT managed and NOT auto-closed — closing '
        + 'would write a fabricated P&L. See docs/124.'
        : 'no quarantined positions',
      skips: this._skips,
      live,
      backtest: BACKTEST,
      /* The comparison, computed rather than remembered. */
      vsBacktest: this._vsBacktest(live),
      saveError: this._lastSaveError,
      openCorrupt: this._openCorrupt,
      warning: 'This rule was MEASURED to lose ' + BACKTEST.netPerTrade + ' per trade over '
             + BACKTEST.n + ' backtested trades (docs/123). It runs as a FORWARD TEST, in PAPER, '
             + 'to find out whether the live result agrees. It is not an edge and is not claimed '
             + 'to be one.',
    };
  }

  /**
   * Live paper against the backtest. Refuses a verdict on a sample too small to
   * carry one — 20 trades cannot distinguish -36 a trade from zero, and saying
   * so is the whole point of having a threshold rather than a colour.
   */
  _vsBacktest(live) {
    const MIN = 30;
    if (!live) {
      return { status: 'NO_TRADES', minTrades: MIN,
               note: 'nothing has been traded yet. That is not agreement with the backtest and it '
                   + 'is not disagreement — it is no evidence.' };
    }
    if (live.n < MIN) {
      return { status: 'TOO_FEW', n: live.n, minTrades: MIN,
               note: `${live.n} of a minimum ${MIN} trades. No comparison is published: at this `
                   + 'sample a run of luck and a real difference look identical.' };
    }
    const diff = round(live.netPerTrade - BACKTEST.netPerTrade, 1);
    return {
      status: 'COMPARABLE', n: live.n,
      livePerTrade: live.netPerTrade, backtestPerTrade: BACKTEST.netPerTrade, diffPerTrade: diff,
      note: Math.abs(diff) < 15
        ? 'the live paper result agrees with the backtest within 15 rupees a trade. The rule is '
        + 'behaving as measured, and as measured it loses.'
        : 'the live paper result DISAGREES with the backtest by more than 15 rupees a trade. One '
        + 'of the two is wrong, and that is worth finding — the backtest models no spread, which '
        + 'would make live WORSE, so live coming out BETTER is the surprising direction.',
    };
  }
}

module.exports = BuyLowEngine;
module.exports.BACKTEST = BACKTEST;
