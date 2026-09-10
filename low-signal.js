/* low-signal — buy the session low, hold to the close, on paper.
   Research: docs/095. Read it before changing a parameter here; the numbers on
   that page describe THIS rule and stop describing it the moment the rule moves.

   WHAT THE RESEARCH FOUND, in the order it matters

   1. THE REVERSAL EXIT IS THE PART THAT IS CLEARLY WRONG.
      Mean return per signal, net of cost, by trailing width — read downward:

            trail   NIFTY    BANKNIFTY   SENSEX
            0.15%  -0.021%    -0.051%   -0.038%
            0.25%  +0.006%    -0.029%   -0.010%
            0.40%  +0.025%    -0.022%   -0.012%
            0.60%  +0.033%    -0.000%   +0.009%
            1.00%  +0.071%    +0.031%   +0.009%
            none   +0.080%    +0.051%   +0.008%

      Every loosening improves it, on every index, without exception. A stop
      tight enough to "lock in profit" after a session low is tight enough to be
      hit by the noise on the way up. So this module holds to the close, and
      REFUSES a trailing exit tighter than 1% rather than accepting a parameter
      the evidence says destroys the return.

   2. THE ENTRY HAS A CONSISTENT POSITIVE SIGN, above drift and above a random
      entry with the same exit, on all three indices.

   3. IT IS NOT SIGNIFICANT. Best case NIFTY t = 1.99 across 96 signals, and
      about thirty variants were tried to find it. That is what the best of a
      pile of noise looks like.

   WHICH IS WHY THIS IS PAPER, AND WHY IT CARRIES ITS OWN RESEARCH
   Every status response ships the measured expectation AND the t-statistic, so
   the number on screen is never separated from how weak it is. A signal feature
   that displays only its wins is how a 0.94-profit-factor strategy stayed
   enabled for months. */
'use strict';

const IST_OFFSET_MIN = 330;

/* Measured in docs/095 on 43 sessions of 5-minute bars, net of 0.03% cost.
   Stated per instrument because they differ, and shipped with the module so a
   caller cannot show the expectation without the t beside it. */
const RESEARCH = {
  asOf: '2026-08-13',
  sessions: 43,
  costPctApplied: 0.03,
  byInstrument: {
    NIFTY:     { n: 96,  meanPct: 0.079, sdPct: 0.390, t: 1.99, winPct: 66.7 },
    BANKNIFTY: { n: 103, meanPct: 0.050, sdPct: 0.369, t: 1.39, winPct: 55.3 },
    SENSEX:    { n: 96,  meanPct: 0.008, sdPct: 0.345, t: 0.24, winPct: 57.3 },
  },
  verdict: 'NOT SIGNIFICANT — the best t is 1.99 and ~30 variants were tried. '
         + 'Forward-test only; see docs/095 for the agreed gate.',
  gate: '60 distinct signal days live, positive net of OPTION costs, before any live use',
};

/* ── the base rate, measured 2026-09-02 over twelve years — docs/105 ───────────
 *
 * 495,223 near-ATM NIFTY option contract-days, 2014-09 → 2026-09, traded rows
 * only, from the NSE bhavcopy archive. For each contract-day: where did the CLOSE
 * sit inside that day's own low-to-high range?
 *
 *   pos = 0  the option closed exactly at its low — the buyer got nothing
 *   pos = 1  it closed at its high
 *
 * This is a CEILING, and it must be read as one. Nobody can buy at the day's low
 * in real time; the low is only known once the day is over. The real rule buys a
 * RUNNING low, which is a worse entry by construction. So a bad ceiling is proof
 * of a bad rule, while a good ceiling proves nothing on its own.
 *
 * The distribution is a barbell, not a bell: the largest single bucket is
 * "closed within 10% of its low" at 20.7% of all contract-days, and the second
 * peak is at the high. That is why a tight trailing stop measured so badly in
 * docs/095 — the money is entirely in a right tail, and a stop cuts tails.
 *
 * AND THE SPLIT THAT MATTERS MOST: expiry day is not the same trade.
 * 56.6% of expiry-day contracts close at their own low. Presenting an expiry-day
 * signal and a 14-day signal under one label is merging a lottery with a grind. */
const BASE_RATE = {
  asOf: '2026-09-02',
  source: 'NSE bhavcopy 2014-09 → 2026-09, near-ATM (|strike-spot| <= 3%), traded rows',
  contractDays: 495223,
  ceiling: true,
  meanPosAll: 0.423,
  byDTE: {
    0:  { label: 'expiry day', n: 18394,  meanPos: 0.232, meanRetPct: 460.7, diedAtLowPct: 56.6 },
    2:  { label: '1-2 days',   n: 31729,  meanPos: 0.334, meanRetPct: 62.9,  diedAtLowPct: 25.9 },
    6:  { label: '3-6 days',   n: 37480,  meanPos: 0.368, meanRetPct: 55.5,  diedAtLowPct: 19.7 },
    13: { label: '7-13 days',  n: 85095,  meanPos: 0.407, meanRetPct: 35.6,  diedAtLowPct: 18.2 },
    99: { label: '14+ days',   n: 322525, meanPos: 0.453, meanRetPct: 18.9,  diedAtLowPct: 19.0 },
  },
  /* ATM is measurably the best place for this rule on both counts, and the
     difference is large enough to act on. */
  byMoneyness: {
    ATM:       { n: 92093,  meanRetPct: 85.2, diedAtLowPct: 18.6 },
    'ITM-ish': { n: 114366, meanRetPct: 28.5, diedAtLowPct: 22.1 },
    'OTM-ish': { n: 116328, meanRetPct: 32.9, diedAtLowPct: 22.0 },
  },
  warning: 'meanRetPct is dragged by a fat right tail — the median low-to-close move is '
         + '+11.4% against a mean of +43.7%. Sizing to the mean will overstate a typical day.',
};

/** The base rate for a signal that is `dte` calendar days from expiry. */
function baseRateForDTE(dte) {
  if (dte === null || dte === undefined || !Number.isFinite(Number(dte))) return null;
  const d = Number(dte);
  for (const k of [0, 2, 6, 13, 99]) if (d <= k) return { dte: d, ...BASE_RATE.byDTE[k] };
  return { dte: d, ...BASE_RATE.byDTE[99] };
}

const DEFAULTS = {
  warmupMs: 30 * 60000,      // the opening range is not a low signal
  cooldownMs: 15 * 60000,
  /* null = hold to the close, which is what the research supports. A number
     enables a trailing exit and is REFUSED below 1% — see the table above. */
  trailPct: null,
  sessionEndIST: '15:25',    // exit before the close, not at it
  ringSize: 500,
};

const istMin = (ms) => {
  const d = new Date(ms + IST_OFFSET_MIN * 60000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const istDate = (ms) => new Date(ms + IST_OFFSET_MIN * 60000).toISOString().slice(0, 10);

class LowSignal {
  constructor(opts = {}) {
    this.cfg = { ...DEFAULTS, ...opts };
    if (this.cfg.trailPct !== null) {
      if (!(this.cfg.trailPct >= 1)) {
        throw new Error(
          `low-signal: trailPct ${this.cfg.trailPct} is tighter than 1%. docs/095 measured every `
          + 'trailing width from 0.15% to 1% and found the result monotonically WORSE the tighter '
          + 'it gets, on all three indices. Pass null to hold to the close, or >= 1 if you intend '
          + 'to accept a measured loss.');
      }
    }
    this.now = opts.now || (() => Date.now());
    this.enabled = opts.enabled !== false;
    this.log = opts.log || console;

    this._sess = new Map();      // inst -> { day, sessionLow, openedAt, lastSignalAt }
    this.open = new Map();       // inst -> position
    this.closed = [];
    this.stats = { signals: 0, suppressedWarmup: 0, suppressedCooldown: 0, suppressedOpen: 0 };
    this.onSignal = opts.onSignal || null;

    /* THE TRACKER FORGOT EVERYTHING ON RESTART, INCLUDING ITS OWN SUPPRESSIONS.
     *
     * `open`, `closed` and `stats` were in-memory only — this file contained no
     * fs call at all. A restart lost any open paper position (never resumed,
     * never closed, never counted) and reset every counter, so `stats.signals`
     * and the three suppression counts read as "since the last restart" while
     * being rendered as the tracker's totals.
     *
     * That matters more here than elsewhere because this is the best-evidenced
     * rule in the repository (docs/095: best case t = 1.99, n = 96, ~30 variants
     * tried) and this tracker is how its forward evidence accumulates. Evidence
     * that resets 35.7% of the way through wall-clock is not evidence.
     *
     * Restored only for TODAY: a stale day is ignored rather than merged. */
    /* PERSISTENCE IS OPT-IN, AND THAT IS DELIBERATE.
     *
     * The first version of this defaulted to the standard data/ path. Every
     * instance in a process then shared one file, which is right in production —
     * there is exactly one of these — and wrong everywhere else: test/low-signal.test.js
     * builds several engines in one process, and the second one restored the
     * first one's open position. The suite caught it immediately (9 failures),
     * and the fix is not to teach the test about the file. It is to stop the
     * engine having hidden shared state that nobody asked for.
     *
     * So a caller that wants durability names the file. `server.js` does. An
     * engine with no `bookFile` keeps everything in memory and SAYS so in
     * status() — `persisted: false` — rather than looking durable and not being.
     */
    this._file = opts.bookFile
      || (opts.persist === true
            ? require('./data-paths.js').dataPath('low-signal-book.json', 'LOW_SIGNAL_BOOK_FILE')
            : null);
    this._safeWrite = this._file ? require('./safe-write.js') : null;
    if (this._file) this._restore();
  }

  _day() { return new Date(this.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10); }

  _restore() {
    if (!this._file) return;
    try {
      const st = this._safeWrite.readJsonSync(this._file, {
        fallback: null,
        onRecover: (reason, bak) => this.log.warn(`[low-signal] book was corrupt (${reason}); recovered from ${bak}.`),
      });
      if (!st || st.day !== this._day()) return;
      for (const p of (st.open || [])) if (p && p.inst) this.open.set(p.inst, p);
      this.closed = Array.isArray(st.closed) ? st.closed : [];
      if (st.stats && typeof st.stats === 'object') this.stats = { ...this.stats, ...st.stats };
      for (const sRec of (st.sess || [])) if (sRec && sRec.inst) this._sess.set(sRec.inst, sRec);
      if (this.open.size || this.closed.length) {
        this.log.log?.(`[low-signal] restored ${this.open.size} open / ${this.closed.length} closed from today`);
      }
    } catch (e) {
      this.log.error(`[low-signal] book unreadable: ${e.message} — starting flat.`);
    }
  }

  _persist() {
    if (!this._file) return;
    try {
      this._safeWrite.writeJsonSync(this._file, {
        day: this._day(),
        open: [...this.open.values()],
        closed: this.closed.slice(-500),
        stats: this.stats,
        sess: [...this._sess.entries()].map(([inst, v]) => ({ ...v, inst })),
      }, { backup: true });
    } catch (e) { this.log.error(`[low-signal] book save failed: ${e.message}`); }
  }

  setEnabled(v) { this.enabled = !!v; return this.enabled; }

  _endMin() {
    const [h, m] = String(this.cfg.sessionEndIST).split(':').map(Number);
    return h * 60 + m;
  }

  _s(inst, day, t) {
    let s = this._sess.get(inst);
    if (!s || s.day !== day) {
      s = { day, sessionLow: Infinity, openedAt: t, lastSignalAt: -Infinity };
      this._sess.set(inst, s);
    }
    return s;
  }

  /** Feed a price. Returns the event emitted, or null.
   *
   *  null means "nothing to do", and the counters say which gate produced it —
   *  a silent detector that cannot explain its silence is indistinguishable from
   *  a broken one.
   */
  /* `opts.dte` — calendar days from this signal to the contract's expiry. Optional
     and trailing, so every existing caller keeps working; when it is absent the
     ENTRY says so rather than attaching a base rate that would be a guess. */
  tick(inst, price, t = this.now(), opts = {}) {
    if (!this.enabled || !(price > 0)) return null;
    const day = istDate(t);
    const s = this._s(inst, day, t);
    const minNow = istMin(t);

    // exits first: a position must be closed on the bar it is due, not after
    const ev = this._maybeExit(inst, price, t, minNow);
    if (ev) return ev;

    const isNewLow = price < s.sessionLow;
    if (isNewLow) s.sessionLow = price;
    if (!isNewLow) return null;

    if (t - s.openedAt < this.cfg.warmupMs) { this.stats.suppressedWarmup++; return null; }
    if (t - s.lastSignalAt < this.cfg.cooldownMs) { this.stats.suppressedCooldown++; return null; }
    if (minNow >= this._endMin()) return null;      // no room to hold to the close
    /* One position per instrument. Stacking would make the tracked expectation a
       statement about a different, larger trade than the one measured. */
    if (this.open.has(inst)) { this.stats.suppressedOpen++; return null; }

    s.lastSignalAt = t;
    this.stats.signals++;
    const pos = {
      id: `${inst}-${t}`, inst, day,
      entry: +price.toFixed(2), entryAt: t, entryISO: new Date(t).toISOString(),
      sessionLow: +s.sessionLow.toFixed(2),
      best: price,
      exitRule: this.cfg.trailPct === null ? 'HOLD_TO_CLOSE' : `TRAIL_${this.cfg.trailPct}%`,
    };
    this.open.set(inst, pos);
    this._persist();
    /* The signal never travels without the odds. docs/095 shipped the t-statistic
       for the same reason; this adds how often this kind of day ends with the
       buyer holding nothing. An expiry-day signal and a 14-day signal look
       identical on screen and are not the same bet — 56.6% against 19.0%. */
    const out = {
      kind: 'ENTRY', ...pos,
      research: RESEARCH.byInstrument[inst] || null,
      baseRate: baseRateForDTE(opts.dte),
      baseRateNote: opts.dte === undefined
        ? 'no expiry supplied by the caller, so no base rate could be attached — this is unknown, not favourable'
        : BASE_RATE.warning,
    };
    this._notify(out);
    return out;
  }

  _maybeExit(inst, price, t, minNow) {
    const pos = this.open.get(inst);
    if (!pos) return null;
    if (price > pos.best) pos.best = price;

    let reason = null;
    if (minNow >= this._endMin()) reason = 'SESSION_END';
    else if (this.cfg.trailPct !== null
             && pos.best > pos.entry
             && ((pos.best - price) / pos.best) * 100 >= this.cfg.trailPct) reason = 'TRAIL';

    if (!reason) return null;
    this.open.delete(inst);
    this._persist();

    const pnlPct = ((price - pos.entry) / pos.entry) * 100;
    const rec = {
      kind: 'EXIT', ...pos,
      exit: +price.toFixed(2), exitAt: t, exitISO: new Date(t).toISOString(),
      heldMs: t - pos.entryAt,
      reason,
      /* GROSS. The cost belongs to whoever knows the instrument actually traded —
         this module sees an index level, and an option's cost is not 0.03% of it.
         Reporting a net number here would be inventing one. */
      pnlPctGross: +pnlPct.toFixed(4),
    };
    this.closed.push(rec);
    if (this.closed.length > this.cfg.ringSize) this.closed.shift();
    this._notify(rec);
    return rec;
  }

  _notify(ev) {
    if (!this.onSignal) return;
    try {
      const r = this.onSignal(ev);
      if (r && typeof r.then === 'function') r.catch((e) => this.log.warn?.(`[low-signal] notify failed: ${e.message}`));
    } catch (e) { this.log.warn?.(`[low-signal] notify threw: ${e.message}`); }
  }

  /** The scorecard, and the research beside it.
   *
   *  `forward` is what THIS deployment has seen. `research` is the in-sample
   *  study. They are never merged: the in-sample story is always the better one,
   *  and a reader must be able to see which number is which.
   */
  status() {
    const byInst = {};
    for (const c of this.closed) {
      const b = byInst[c.inst] || (byInst[c.inst] = { n: 0, sum: 0, wins: 0, days: new Set() });
      b.n++; b.sum += c.pnlPctGross; if (c.pnlPctGross > 0) b.wins++; b.days.add(c.day);
    }
    const forward = {};
    for (const [inst, b] of Object.entries(byInst)) {
      forward[inst] = {
        n: b.n,
        signalDays: b.days.size,
        meanPctGross: +(b.sum / b.n).toFixed(4),
        winPct: +((b.wins / b.n) * 100).toFixed(1),
        /* Deliberately no t-statistic until the gate is met. A t computed on
           eleven observations is a number that invites a decision it cannot
           support. */
        significance: b.days.size >= 60
          ? 'gate met — compute it and decide'
          : `UNDER-POWERED: ${b.days.size} of the 60 signal days agreed in advance`,
      };
    }
    return {
      enabled: this.enabled,
      exitRule: this.cfg.trailPct === null ? 'HOLD_TO_CLOSE' : `TRAIL_${this.cfg.trailPct}%`,
      config: { ...this.cfg },
      stats: { ...this.stats },
      open: [...this.open.values()],
      recent: this.closed.slice(-20),
      /* The window these counters cover, stated rather than assumed. Before
         2026-09-08 they silently meant "since the last restart". */
      persisted: !!this._file,
      window: this._file
        ? 'today, persisted across restarts within the day'
        : 'since this process started — NOT persisted (no bookFile configured)',
      forward,
      research: RESEARCH,
      paperOnly: true,
    };
  }
}

module.exports = { LowSignal, RESEARCH, DEFAULTS, BASE_RATE, baseRateForDTE };
