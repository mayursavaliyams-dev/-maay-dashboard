/**
 * STRANGLE ENGINE — short-strangle premium-selling paper auto-trader.
 *
 * ⚠️ THE BACKTEST THIS ENGINE CITES IS VOID. Read this before trusting the engine.
 *
 * This header used to read: "Implements EXACTLY the config validated in
 * bt-strategies.js on 120 days of real NIFTY bhavcopy data (the SHORT_STRANGLE
 * leaderboard winner): 89% win · +₹53k / ₹1L · max drawdown 4.3%".
 *
 * That result is produced by look-ahead. `bt-lib.js:22` exposes `underlying` =
 * UDiFF column 20 = the day's CLOSING level, and both `bt-strategies.js:94-95`
 * and `bt-strangle-costs.js:45-47` centre the strangle on it, then sell at the
 * SAME day's open. Removed, the strategy is a net loser at profit factor 0.55
 * (88.4% → 46.5% win). See docs/REVIEW-selling-edge-invalidated.md.
 *
 * `bt-validate.js` independently returns FAIL (likely overfit) on it — deflated
 * Sharpe 0.9999 → 0.0008 (docs/002).
 *
 * And when STRANGLE_FORCE_CONDOR is set — as it is in data/config-overrides.json
 * today — this engine does not run a strangle at all. It runs an iron condor.
 *
 * What survives, and is NOT what this engine does: docs/104 measured weekly
 * expiry-day selling with NO stop at t = 2.50 over 303 expiries. This engine
 * carries stopMult 2.0 — the mechanism docs/109 measured as strictly worse in
 * 400 of 400 seeded runs once real stop-fill slippage is applied.
 *
 * ⚠️ AND THE CONDOR HAS NOW BEEN MEASURED — docs/115, 2026-09-08.
 *
 * "No valid backtest exists" was true until that run. It is no longer, and the
 * answer is worse than not knowing: over 448 expiries with the strike taken from
 * the PRIOR session, this exact structure — 1.5% OTM shorts, 200-point wings,
 * held to the close — returns a MEAN OF -0.4 POINTS PER EXPIRY. Weekly t = 0.57.
 *
 * The wings work: the worst expiry in twelve years is -162 against the naked
 * structure's -521. They cost 5.2 points of mean P&L to do it, and the naked
 * mean is 4.8 — so the protection costs more than the position earns.
 *
 * That measurement is the FAVOURABLE reading: no stop, no slippage, daily bars.
 * `node bt-condor-clean.js`.
 *
 * Logic per weekly cycle:
 *   - SELL one ~OTM CE (≈ ATM + 1.5%) + one ~OTM PE (≈ ATM − 1.5%) for a credit.
 *   - Hold to expiry; exit the whole position when:
 *       · either leg's premium rises to STOP_MULT × its entry  → STOP, or
 *       · combined premium decays to TAKE_PROFIT_PCT of credit → take profit, or
 *       · expiry day close (let theta finish).
 *   - One open strangle per instrument at a time. Re-enter only after the
 *     current weekly expiry passes (matches the backtest's weekly cadence).
 *
 * ⚠️ PREMIUM SELLING = UNDEFINED RISK on a naked strangle. PAPER ONLY by design;
 * never places a live order. Validated on a single favorable 120-day window —
 * forward-test in paper before trusting. Off by default (STRANGLE_ENGINE_ENABLED).
 *
 * ── MIGRATION C1 (2026-07-09): P&L CALCULATION v2 ──────────────────────────
 * DEFECT (v1): closed-trade P&L was `pnlPerUnit × qty`, where `qty` is LOTS. It
 *   omitted the contract multiplier (lotSize) entirely, and applied ZERO transaction
 *   costs — unlike every other engine (gamma-blast-engine.js:116-118,
 *   agents-engine.js:522-525) which compute `units = qty × lot` and subtract
 *   `roundTripCharges(...)`. Strangle ₹P&L was therefore understated ~65×/30×/20×
 *   and reported GROSS, making it non-comparable to the engines sharing the dashboard.
 *
 * FIX (v2): pnl = (pnlPerUnit × qty × lotSize) − charges, where lotSize comes from
 *   instrument-registry.js (broker contract master, not a hardcoded guess) and charges
 *   use the SAME per-leg method as agents-engine._closeCondor.
 *
 * LEGACY PRESERVATION (approved migration Option A):
 *   • Historical records in data/strangle-trades.json are NEVER rewritten.
 *   • Existing records carry no `calcVersion` and are therefore v1 by definition.
 *   • New records carry `calcVersion: 2`, the corrected `pnlAbs`, AND `pnlAbsLegacy`
 *     (exactly what v1 would have produced) plus `gross`, `charges`, `lot`, `units`.
 *   • status().allTime.calc splits legacy vs current so every report can label them.
 *   • Every v2 close appends to data/migrations/C1-strangle-pnl.jsonl.
 *
 * KNOWN LIMITATION (engine-wide, not introduced here): `charges.roundTripCharges` is
 *   modelled for a LONG option (STT on the sell leg, stamp on the buy leg). For a SHORT
 *   structure the open leg is the sell. We deliberately reuse the exact per-leg method
 *   agents-engine already uses so the engines stay comparable; correcting the STT/stamp
 *   side is a separate, engine-wide change.
 */
const { roundTripCharges } = require('./charges.js');
const instrumentRegistry = require('./instrument-registry.js');
const safeWrite = require('./safe-write.js');   // C3-02: atomic, fail-closed ledger writes
/* A ledger path a test cannot redirect is a ledger a test will corrupt.
   See docs/129 — this is how the fossil got in. */
const { dataPath } = require('./data-paths');

// Human-readable calculation-method labels recorded on every trade + report.
const PNL_CALC_V1 = 'v1-legacy: pnlPerUnit × lots (NO lot multiplier, NO charges)';
const PNL_CALC_V2 = 'v2: (pnlPerUnit × lots × lotSize) − per-leg roundTripCharges';
const PNL_CALC_V1_FALLBACK = 'v1-fallback: lot size unknown for instrument — legacy math retained and flagged';

class StrangleEngine {
  constructor(cfg = {}) {
    this.enabled    = String(cfg.enabled ?? process.env.STRANGLE_ENGINE_ENABLED ?? 'false').toLowerCase() === 'true';
    this.otmPct     = parseFloat(cfg.otmPct ?? process.env.STRANGLE_OTM_PCT ?? 1.5);     // % OTM for each leg
    this.stopMult   = parseFloat(cfg.stopMult ?? process.env.STRANGLE_STOP_MULT ?? 2.0); // leg premium ×N = stop
    this.tpPct      = parseFloat(cfg.tpPct ?? process.env.STRANGLE_TP_PCT ?? 50);        // take profit at % of credit captured
    this.qtyPerLeg  = parseInt(cfg.qtyPerLeg ?? process.env.STRANGLE_QTY ?? 1);          // lots per leg
    /* Tier-1 #2 — IV-regime filter. Sell only when IV percentile >= ivPctMin (0..1);
       0 disables.

       This comment used to read: "Backtest (300d) showed selling ONLY when IV is in
       the upper half of its recent range nearly doubles net/trade and lowers
       drawdown." WITHDRAWN 2026-09-08 — that backtest is bt-strangle-regime.js,
       which chooses strikes from the day's CLOSING price and trades them at the
       same day's open. It is marked VOID in its own header.

       The filter itself is a defensible prior: the variance-risk-premium
       literature says sell when premium is rich. It is not a measured result, and
       0.5 is a round number rather than a fitted one. */
    this.ivPctMin   = parseFloat(cfg.ivPctMin ?? process.env.STRANGLE_IV_PCT_MIN ?? 0.5);
    this.ivWindow   = parseInt(cfg.ivWindow ?? process.env.STRANGLE_IV_WINDOW ?? 40);    // trailing days for the percentile
    // Tier-1 #3 — TAIL-SAFE. When IV percentile is VERY high (>= tailSafePct), a
    // gap/event is most likely; switch from naked strangle to a defined-risk IRON
    // CONDOR (buy wings wingPts beyond each short) so a stop-failing gap can't blow
    // up the account. Costs ~half the credit, so only used in the danger regime.
    this.tailSafePct = parseFloat(cfg.tailSafePct ?? process.env.STRANGLE_TAILSAFE_PCT ?? 0.8); // >1 disables
    this.wingPts     = parseInt(cfg.wingPts ?? process.env.STRANGLE_WING_PTS ?? 200);
    /* ALWAYS hedge: buy wings every entry → defined-risk iron CONDOR regardless of
       IV-percentile, and avoid naked strangles when IV history is too thin to
       classify the regime.

       This used to say "the backtest-validated structure (81% win, capped tail)".
       Both halves are now measured and only one survives:

         capped tail   TRUE. docs/115: worst expiry in 12 years -162 with wings,
                       -521 without. That is what the wings are for and they do it.
         81% win       FALSE for this structure. The figure came from a naked
                       strangle backtest with look-ahead. Measured clean, the
                       CONDOR wins 53% of 444 expiries at a mean of -0.4 points.

       Keeping the wings is a decision about survivability, not about edge. */
    this.forceCondor = String(cfg.forceCondor ?? process.env.STRANGLE_FORCE_CONDOR ?? 'false').toLowerCase() === 'true';
    // Tier-2 — margin-aware, fractional-Kelly, IV-scaled sizing. Surfaces the
    // recommended REAL-capital lot count (paper still trades qtyPerLeg unless
    // useSizer). Stats default to the validated strangle backtest.
    this._sizer    = require('./position-sizer.js');
    this.capital   = parseFloat(cfg.capital ?? process.env.STRANGLE_CAPITAL ?? 100000);
    this.useSizer  = String(cfg.useSizer ?? process.env.STRANGLE_USE_SIZER ?? 'false').toLowerCase() === 'true';
    this._stats    = { winRate: 0.94, avgWin: 2959, avgLoss: -3498 };   // from cost-net backtest
    // Tier-3 — (#7) trend kill-switch: don't sell premium into a strong trend.
    // OFF by default (backtest showed only marginal everyday benefit; rationale
    // is crisis protection — AQR). Set trendSkipPct e.g. 0.015 to enable.
    // (#6) adjustMult: early-warning when a leg reaches this × entry (before the
    // 2x stop) → emit an ADJUST signal so the untested side can be rolled.
    this.trendSkipPct = parseFloat(cfg.trendSkipPct ?? process.env.STRANGLE_TREND_SKIP_PCT ?? 0); // 0 disables
    this.trendSmaN    = parseInt(cfg.trendSmaN ?? process.env.STRANGLE_TREND_SMA ?? 10);
    this.adjustMult   = parseFloat(cfg.adjustMult ?? process.env.STRANGLE_ADJUST_MULT ?? 1.5);    // < stopMult

    this._open  = new Map();   // inst -> open strangle position
    this._closed = [];         // closed paper trades (today/session)
    this._cycleExp = new Map();// inst -> expiry date we entered for (re-entry guard)
    this._date  = '';
    this._ivHist = {};         // inst -> [{date, iv}] (persisted, one per day)
    this._ivRecorded = {};     // inst -> last date IV was recorded
    this._lastIv = {};         // inst -> { iv, pct } (latest, for status)
    this._ivFile = dataPath('strangle-iv.json', 'STRANGLE_IV_FILE');
    this._loadIv();
    // Persistent ALL-TIME forward-test trade log — survives restarts and accrues
    // across days (_closed purges daily; this never does). The whole point of the
    // paper forward-test: accumulate real win-rate / P&L on the validated edge.
    this._tradesFile = dataPath('strangle-trades.json', 'STRANGLE_TRADES_FILE');
    this._allTrades = this._loadTrades();
    this.onTrade = null;       // optional callback(event, data)

    // Forward-test logger: if FORWARD_TEST_DATE_FROM is set, isolates trades
    // from that date onward into a separate shard (data/forward-test/{date}-*.jsonl/json)
    // for independent validation before live approval.
    //
    // MIGRATION C1a (2026-07-09): forward-test-logger.js exports a CLASS. This line
    // previously assigned the constructor itself, so `_ftLogger.status()` threw
    // (TypeError → HTTP 500 on GET /api/strangle/status) and `_ftLogger.logTrade()`
    // threw into a silent catch, meaning no strangle trade was ever written to the
    // forward-test shard. Instantiate it. Constructing is side-effect-free unless
    // FORWARD_TEST_DATE_FROM is set.
    const ForwardTestLogger = require('./forward-test-logger.js');
    this._ftLogger = new ForwardTestLogger();
  }

  // ── persistence (MIGRATION C3-02: atomic + fail-closed) ────────────────────
  //
  // These four methods used to be:
  //   _loadTrades() { try { return JSON.parse(readFileSync(...)) || []; } catch { return []; } }
  //   _saveTrades() { try { writeFileSync(file, JSON.stringify(...)); } catch (_) {} }
  //
  // `writeFileSync` truncates before it writes, so a crash mid-write leaves a partial
  // file. On the next boot `_loadTrades` parsed it, threw, and silently returned `[]` —
  // and the first save of the day then wrote `[]` over the ledger. Every prior trade
  // gone, no error anywhere. Measured in C3-01: 94% of concurrent reads of a naive
  // write were corrupt or empty.
  //
  // The dangerous step is the SAVE, not the load. So:
  //   • writes are atomic (temp → fsync → rename) and keep a `.bak` of the last good file
  //   • a corrupt ledger is recovered from `.bak`
  //   • if it cannot be recovered, the engine marks itself `_ledgerCorrupt` and REFUSES
  //     to save. The corrupt bytes stay on disk for forensics; nothing is overwritten.
  //   • `status().ledgerCorrupt` surfaces it. Nothing is swallowed.
  _loadIv() {
    try { this._ivHist = safeWrite.readJsonSync(this._ivFile, { fallback: {} }) || {}; }
    catch (e) {
      // IV history is regenerable from the market — losing it is not fatal.
      console.warn(`[strangle] IV history unreadable (${e.message}); starting empty.`);
      this._ivHist = {};
    }
  }

  _saveIv() {
    try { safeWrite.writeJsonSync(this._ivFile, this._ivHist); }
    catch (e) { this._lastSaveError = `iv: ${e.message}`; console.error(`[strangle] IV save failed: ${e.message}`); }
  }

  /** Never returns [] for a ledger that exists but cannot be read. It sets `_ledgerCorrupt`. */
  _loadTrades() {
    this._ledgerCorrupt = false;
    try {
      const rows = safeWrite.readJsonSync(this._tradesFile, {
        fallback: [],
        onRecover: (reason, bak) =>
          console.warn(`[strangle] trade ledger was corrupt (${reason}); recovered from ${bak}. A writer crashed, or a second process wrote it.`),
      });
      return Array.isArray(rows) ? rows : [];
    } catch (e) {
      // Unrecoverable: no backup, or the backup is corrupt too. Do NOT overwrite it.
      this._ledgerCorrupt = true;
      this._ledgerCorruptReason = e.message;
      console.error(`[strangle] TRADE LEDGER UNRECOVERABLE: ${e.message}`);
      console.error('[strangle] Saving is DISABLED for this ledger. The file is untouched. Investigate before restarting.');
      return [];
    }
  }

  _saveTrades() {
    if (this._ledgerCorrupt) return;   // refuse to write [] over a ledger we could not read
    try { safeWrite.writeJsonSync(this._tradesFile, this._allTrades.slice(-5000), { backup: true }); this._lastSaveError = null; }
    catch (e) { this._lastSaveError = `trades: ${e.message}`; console.error(`[strangle] trade ledger save failed: ${e.message}`); }
  }
  // Annualized ATM-straddle IV proxy: straddle / (0.8 * spot * sqrt(DTE/365)).
  _ivProxy(chain) {
    const atm = chain.atm; if (!atm) return null;
    const row = (chain.rows || []).find(r => r.strike === atm);
    const ce = Number(row?.ce?.ltp || 0), pe = Number(row?.pe?.ltp || 0);
    if (!(ce > 0) || !(pe > 0)) return null;
    let dte = 1;
    if (chain.expiry) dte = Math.max(1, Math.round((Date.parse(chain.expiry) - Date.now()) / 86400000));
    return (ce + pe) / (0.8 * atm * Math.sqrt(dte / 365));
  }
  _recordIv(inst, iv, spot) {
    const d = this._today();
    const arr = this._ivHist[inst] = this._ivHist[inst] || [];
    if (arr.length && arr[arr.length - 1].date === d) { arr[arr.length - 1].iv = iv; if (spot) arr[arr.length - 1].spot = spot; }
    else if (this._ivRecorded[inst] !== d) arr.push({ date: d, iv, spot: spot || null });
    this._ivRecorded[inst] = d;
    if (arr.length > 120) arr.shift();
    this._saveIv();
  }
  _ivPercentile(inst, iv) {
    const arr = (this._ivHist[inst] || []).slice(-this.ivWindow).map(x => x.iv).filter(v => v > 0);
    if (arr.length < 10) return null;   // too little history → don't gate yet
    return arr.filter(v => v <= iv).length / arr.length;
  }
  // Tier-3 #7 — trend strength: distance of spot from its SMA(N). Returns the
  // fraction (e.g. 0.02 = 2% above/below SMA) or null if too little history.
  _trendDist(inst, spot) {
    const sp = (this._ivHist[inst] || []).map(x => x.spot).filter(v => v > 0);
    if (sp.length < this.trendSmaN) return null;
    const win = sp.slice(-this.trendSmaN);
    const avg = win.reduce((a, b) => a + b, 0) / win.length;
    return avg > 0 ? Math.abs(spot - avg) / spot : null;
  }

  // ── MIGRATION C1 helpers ───────────────────────────────────────────────────
  /**
   * Round-trip transaction cost for the whole short structure.
   * Each leg pays its own round trip on (entry, exit) premium — the identical method
   * agents-engine._closeCondor uses (agents-engine.js:596-601), so the two engines'
   * ₹ figures remain directly comparable. Floor at 0.05 so a leg that decays to zero
   * still pays brokerage rather than vanishing from the cost model.
   */
  _structureCharges(pos, units) {
    const legs = [pos.ce, pos.pe];
    if (pos.structure === 'CONDOR' && pos.ceWing && pos.peWing) legs.push(pos.ceWing, pos.peWing);
    const total = legs.reduce((s, l) => {
      const entry = Math.max(0.05, Number(l && l.entry) || 0);
      const exit = Math.max(0.05, Number(l && l.ltp) || Number(l && l.entry) || 0);
      return s + roundTripCharges(entry, exit, units).total;
    }, 0);
    return +total.toFixed(2);
  }

  /** Append one immutable line to the C1 migration log. Never throws. */
  _logMigration(rec) {
    try {
      const fs = require('fs'), p = require('path');
      /* Overridable for the same reason as the ledgers above: git shows
         data/migrations/C1-strangle-pnl.jsonl modified by test runs. */
      const dir = dataPath('migrations', 'MIGRATIONS_DIR');
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(p.join(dir, 'C1-strangle-pnl.jsonl'), JSON.stringify(rec) + '\n');
    } catch (_) { /* logging must never break a trade close */ }
  }

  _today() { return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10); }
  _hms()   { return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(11, 19); }
  _resetIfNewDay() {
    const d = this._today();
    if (d !== this._date) { this._date = d; this._closed = []; }
  }

  // Feed the live chain. inst e.g. 'NIFTY'; chain = { atm, interval, expiry, rows:[{strike,ce,pe}] }
  update(inst, chain) {
    if (!this.enabled || !chain || !chain.rows || !chain.rows.length) return;
    this._resetIfNewDay();
    const atm = chain.atm, step = chain.interval || 50;
    const expiry = chain.expiry || null;
    const pos = this._open.get(inst);

    // Track the IV regime + daily spot every tick (one record/day → percentile + SMA history).
    const iv = this._ivProxy(chain);
    if (iv != null) {
      this._recordIv(inst, iv, atm);
      this._lastIv[inst] = { iv: +iv.toFixed(4), pct: this._ivPercentile(inst, iv) };
    }

    if (pos) { this._manage(inst, chain, pos); return; }

    // ── No open position: maybe enter, if this weekly cycle isn't already used ──
    if (expiry && this._cycleExp.get(inst) === expiry) return;   // already traded this expiry

    // Tier-3 trend kill-switch (optional, off by default): don't sell into a strong trend.
    if (this.trendSkipPct > 0) {
      const td = this._trendDist(inst, atm);
      if (td != null && td > this.trendSkipPct) return;   // trending hard — stand aside
    }
    const off = Math.round((atm * (this.otmPct / 100)) / step) * step;
    const ceRow = chain.rows.find(r => r.strike === atm + off);
    const peRow = chain.rows.find(r => r.strike === atm - off);
    const ceLtp = Number(ceRow?.ce?.ltp || 0), peLtp = Number(peRow?.pe?.ltp || 0);
    if (!(ceLtp > 0) || !(peLtp > 0)) return;

    // IV-regime gate: sell only when IV is rich vs its recent range (premium worth
    // selling). Skips low-IV cycles. Permissive until enough history accrues.
    const ivPct = (iv != null) ? this._ivPercentile(inst, iv) : null;
    if (this.ivPctMin > 0 && ivPct != null && ivPct < this.ivPctMin) return;  // not rich enough

    // Tail-safe: buy wings → defined-risk iron condor. Either forced (always hedge,
    // validated config) or auto in a very-high-IV regime once history accrues.
    const wantCondor = this.forceCondor || (this.tailSafePct <= 1 && ivPct != null && ivPct >= this.tailSafePct);
    let ceWing = null, peWing = null;
    if (wantCondor) {
      const lceRow = chain.rows.find(r => r.strike === atm + off + this.wingPts);
      const lpeRow = chain.rows.find(r => r.strike === atm - off - this.wingPts);
      const lceLtp = Number(lceRow?.ce?.ltp || 0), lpeLtp = Number(lpeRow?.pe?.ltp || 0);
      if (lceLtp > 0 && lpeLtp > 0) {                          // only if both wings priced
        ceWing = { strike: atm + off + this.wingPts, entry: lceLtp, ltp: lceLtp };
        peWing = { strike: atm - off - this.wingPts, entry: lpeLtp, ltp: lpeLtp };
      }
    }
    const structure = (ceWing && peWing) ? 'CONDOR' : 'STRANGLE';
    const wingCost = (ceWing && peWing) ? ceWing.entry + peWing.entry : 0;
    const netCredit = +((ceLtp + peLtp) - wingCost).toFixed(2);
    const maxLoss = structure === 'CONDOR' ? +(this.wingPts - netCredit).toFixed(2) : null;

    // Tier-2 sizing — margin-aware fractional-Kelly, IV-scaled. Paper still uses
    // qtyPerLeg unless useSizer; the recommendation is always surfaced.
    const sizing = this._sizer.recommend({
      inst,                                    // C1c-5: the sizer resolves the lot from the registry
      capital: this.capital, structure, maxLossPerUnit: maxLoss || undefined,
      winRate: this._stats.winRate, avgWin: this._stats.avgWin, avgLoss: this._stats.avgLoss,
      ivPct: ivPct ?? 0.5,
    });
    const qty = this.useSizer ? Math.max(this.qtyPerLeg, sizing.recommendedLots) : this.qtyPerLeg;

    const entry = {
      inst, expiry, entryAt: this._hms(), structure,
      ce: { strike: atm + off, entry: ceLtp, ltp: ceLtp },
      pe: { strike: atm - off, entry: peLtp, ltp: peLtp },
      ceWing, peWing,
      ivPctAtEntry: ivPct != null ? +(ivPct * 100).toFixed(0) : null,
      credit: netCredit, maxLoss, sizing, qty
    };
    /* T130 (A17): the shared paper risk gate — injected by server.js only (paper-gate.js, docs/244). Refused → no entry. */
    if (this.paperGate) {
      const g = this.paperGate.tryEnter({ engine: 'strangle-engine', symbol: inst, key: `${inst}|${expiry}` });
      if (!g.allow) { this._gateRefused = { inst, at: Date.now(), reasons: g.reasons }; return; }
      entry.gateId = g.id;
    }
    this._open.set(inst, entry);
    if (expiry) this._cycleExp.set(inst, expiry);
    if (this.onTrade) try { this.onTrade('SELL_OPEN', { ...entry }); } catch (_) {}
  }

  _manage(inst, chain, pos) {
    const find = (strike, type) => { const r = chain.rows.find(x => x.strike === strike); return Number(r?.[type]?.ltp || 0); };
    const ceLtp = find(pos.ce.strike, 'ce') || pos.ce.ltp;
    const peLtp = find(pos.pe.strike, 'pe') || pos.pe.ltp;
    pos.ce.ltp = ceLtp; pos.pe.ltp = peLtp;

    // Condor: the long wings offset the short buy-back cost (and cap the loss).
    let wingValue = 0;
    if (pos.structure === 'CONDOR' && pos.ceWing && pos.peWing) {
      const wce = find(pos.ceWing.strike, 'ce') || pos.ceWing.ltp;
      const wpe = find(pos.peWing.strike, 'pe') || pos.peWing.ltp;
      pos.ceWing.ltp = wce; pos.peWing.ltp = wpe;
      wingValue = wce + wpe;                          // value to sell the wings back
    }

    const netCloseCost = (ceLtp + peLtp) - wingValue;   // net cost to close the whole structure
    const captured = (pos.credit - netCloseCost) / pos.credit;   // fraction of net credit kept
    const tpHit = captured >= this.tpPct / 100;
    const stopHit = ceLtp >= pos.ce.entry * this.stopMult || peLtp >= pos.pe.entry * this.stopMult;

    // Tier-3 #6 — defensive ADJUST early-warning: a leg reached adjustMult× (but
    // not yet the 2x stop). Fire once so the untested side can be rolled/hedged.
    const ceTested = ceLtp >= pos.ce.entry * this.adjustMult, peTested = peLtp >= pos.pe.entry * this.adjustMult;
    if (!pos._adjusted && !stopHit && (ceTested || peTested)) {
      pos._adjusted = true;
      const tested = ceTested ? 'CE' : 'PE', untested = ceTested ? 'pe' : 'ce';
      if (this.onTrade) try { this.onTrade('ADJUST', { inst, tested, testedStrike: pos[ceTested ? 'ce' : 'pe'].strike,
        untestedStrike: pos[untested].strike, mult: +((ceTested ? ceLtp / pos.ce.entry : peLtp / pos.pe.entry)).toFixed(2),
        suggestion: `${tested} side tested — roll the untested ${untested.toUpperCase()} closer to re-center delta & add credit, or close early.` }); } catch (_) {}
    }

    if (stopHit || tpHit) {
      let pnlPerUnit = pos.credit - netCloseCost;
      // A condor can never lose more than its defined max loss — enforce the cap.
      if (pos.structure === 'CONDOR' && pos.maxLoss != null) pnlPerUnit = Math.max(pnlPerUnit, -pos.maxLoss);

      // ── MIGRATION C1: P&L v2 ────────────────────────────────────────────────
      const qty = Number(pos.qty) || 1;                       // lots
      // exactly what v1 produced — preserved on every record, never recomputed later
      const pnlAbsLegacy = +(pnlPerUnit * qty).toFixed(2);
      const lot = instrumentRegistry.lotSize(inst);

      let pnlAbs, gross, charges, units, calcVersion, calcMethod;
      if (lot) {
        units = qty * lot;
        gross = +(pnlPerUnit * units).toFixed(2);
        charges = this._structureCharges(pos, units);
        pnlAbs = +(gross - charges).toFixed(2);
        calcVersion = 2; calcMethod = PNL_CALC_V2;
      } else {
        // Unknown instrument → we do NOT guess a lot size. Keep legacy math and say so.
        units = qty; gross = pnlAbsLegacy; charges = 0;
        pnlAbs = pnlAbsLegacy;
        calcVersion = 1; calcMethod = PNL_CALC_V1_FALLBACK;
      }

      const closed = {
        inst, expiry: pos.expiry, entryAt: pos.entryAt, exitAt: this._hms(), structure: pos.structure,
        ce: { ...pos.ce }, pe: { ...pos.pe }, ceWing: pos.ceWing, peWing: pos.peWing,
        credit: pos.credit, exitPrem: +netCloseCost.toFixed(2),
        pnlPerUnit: +pnlPerUnit.toFixed(2), pnlAbs,
        pnlPct: +(captured * 100).toFixed(1),
        reason: stopHit ? 'STOP' : 'TAKE_PROFIT',
        // v2 additive fields (absent on historical v1 records — readers must tolerate)
        qty, lot: lot ?? null, units, gross, charges,
        pnlAbsLegacy, calcVersion, calcMethod,
      };

      this._logMigration({
        ts: new Date().toISOString(), migration: 'C1-strangle-pnl',
        inst, structure: pos.structure, expiry: pos.expiry, reasonForExit: closed.reason,
        legacyPnl: pnlAbsLegacy, newPnl: pnlAbs,
        gross, charges, qty, lot: lot ?? null, units,
        calculationMethod: calcMethod, calcVersion,
        reasonForChange: 'v1 omitted the contract lot multiplier and all transaction costs; v2 applies broker-verified lotSize and per-leg roundTripCharges (see strangle-engine.js header).',
      });

      this._closed.push(closed);
      this._allTrades.push({ ...closed, date: this._date, closedAt: Date.now() });
      this._saveTrades();
      // Log to forward-test shard if enabled
      const tradeWithDate = { ...closed, date: this._date, closedAt: Date.now() };
      try { this._ftLogger.logTrade(tradeWithDate); } catch (_) {}
      if (this.paperGate) this.paperGate.exit({ engine: 'strangle-engine', id: pos.gateId || null, pnl: pnlAbs, reason: closed.reason });
      this._open.delete(inst);
      if (this.onTrade) try { this.onTrade('SELL_CLOSE', { ...closed }); } catch (_) {}
    }
  }

  /**
   * Decorate an open position with everything a viewer needs, so that no viewer has to
   * derive it. This is the Dashboard Rule's engine-side obligation: if the engine does not
   * publish the number, someone downstream will compute it — and they will get it wrong.
   *
   * FAIL CLOSED. An instrument with no broker-verified contract size yields `lot: null` and
   * `unrealizedPnl: null` — NEVER a default lot, never 0. A rupee figure derived from a
   * guessed contract size is a fabricated number wearing a currency symbol.
   */
  _decorateOpen(p) {
    const lot = instrumentRegistry.lotSize(p.inst);          // null for unknown/disabled
    const qty = p.qty || 0;                                  // lots the sizer actually chose
    const leg = (l, f) => (l && Number.isFinite(l[f]) ? l[f] : null);

    // Net credit received at entry, and what it costs to close right now. A short structure
    // profits when the cost to close is below the credit taken in.
    const parts = [
      [leg(p.ce, 'entry'), leg(p.ce, 'ltp'), +1],
      [leg(p.pe, 'entry'), leg(p.pe, 'ltp'), +1],
      [leg(p.ceWing, 'entry'), leg(p.ceWing, 'ltp'), -1],    // wings are BOUGHT: they cost
      [leg(p.peWing, 'entry'), leg(p.peWing, 'ltp'), -1],
    ].filter(([e]) => e !== null);                            // a structure without wings has none

    const priced = parts.every(([, now]) => now !== null);
    let entryNet = 0, nowNet = 0;
    for (const [e, now, sign] of parts) { entryNet += sign * e; nowNet += sign * (now || 0); }

    // `priced` guards the one thing that silently corrupts a P&L: a leg whose LTP has not
    // arrived yet reads as 0, which makes a short leg look maximally profitable.
    const perUnit = priced ? entryNet - nowNet : null;
    const unrealizedPnl = (perUnit !== null && lot && qty)
      ? +(perUnit * lot * qty).toFixed(2)
      : null;

    return {
      ...p,
      lot,
      qty,
      entryNet: +entryNet.toFixed(2),
      nowNet: priced ? +nowNet.toFixed(2) : null,
      unrealizedPnl,
      unrealizedPnlReason: unrealizedPnl !== null ? null
        : !priced ? 'a leg has no live LTP yet — a missing price is not a price of zero'
        : !lot ? `no broker-verified contract size for ${p.inst} (trading disabled or unknown)`
        : 'qty is zero',
    };
  }

  status() {
    const wins = this._closed.filter(t => t.pnlAbs > 0).length;
    const net  = this._closed.reduce((s, t) => s + t.pnlAbs, 0);
    const allW = this._allTrades.filter(t => t.pnlAbs > 0).length;
    const allNet = this._allTrades.reduce((s, t) => s + (Number(t.pnlAbs) || 0), 0);
    const allDates = [...new Set(this._allTrades.map(t => t.date).filter(Boolean))];
    // ── MIGRATION C1: label every reported figure as legacy or current ──
    // Records written before the migration carry no `calcVersion` → v1 by definition.
    const sumPnl = arr => +arr.reduce((s, t) => s + (Number(t.pnlAbs) || 0), 0).toFixed(2);
    const v2Trades = this._allTrades.filter(t => t.calcVersion === 2);
    const v1Trades = this._allTrades.filter(t => t.calcVersion !== 2);
    const calcBreakdown = {
      mixed: v1Trades.length > 0 && v2Trades.length > 0,
      legacy:  { trades: v1Trades.length, netPnl: sumPnl(v1Trades), method: PNL_CALC_V1 },
      current: { trades: v2Trades.length, netPnl: sumPnl(v2Trades), method: PNL_CALC_V2,
                 grossPnl: +v2Trades.reduce((s, t) => s + (Number(t.gross) || 0), 0).toFixed(2),
                 charges:  +v2Trades.reduce((s, t) => s + (Number(t.charges) || 0), 0).toFixed(2) },
      note: 'allTime.netPnl is the raw sum of pnlAbs across BOTH calculation versions and is therefore mixed while `mixed` is true. Legacy trades are pre-migration-C1 records (no lot multiplier, gross of costs) and are preserved unmodified. Compare like-for-like using calc.current only.',
    };
    // Current IV-regime snapshot (highest-history instrument shown if multiple).
    const ivState = {};
    for (const [inst, v] of Object.entries(this._lastIv)) {
      ivState[inst] = { iv: v.iv, pct: v.pct != null ? +(v.pct * 100).toFixed(0) : null,
        rich: v.pct != null ? v.pct >= this.ivPctMin : null, history: (this._ivHist[inst] || []).length };
    }
    // Tier-2 sizing snapshot — what real-capital lot count each structure warrants
    // right now (uses the live IV percentile of the most-tracked instrument).
    const anyIv = Object.values(this._lastIv)[0];
    // C1c-5: the snapshot must name the instrument it is sizing for. Use the most-tracked
    // one rather than defaulting to a guessed 'NIFTY'. With no tracked instrument yet the
    // condor sizer refuses, and says why, instead of inventing a lot size.
    const anyInst = Object.keys(this._lastIv)[0] || null;
    const sizing = {
      capital: this.capital, useSizer: this.useSizer, inst: anyInst,
      strangle: this._sizer.recommend({ inst: anyInst, capital: this.capital, structure: 'STRANGLE', ...this._stats, ivPct: anyIv?.pct ?? 0.5 }),
      condor:   this._sizer.recommend({ inst: anyInst, capital: this.capital, structure: 'CONDOR', maxLossPerUnit: this.wingPts * 0.85, ...this._stats, ivPct: anyIv?.pct ?? 0.5 }),
    };
    return {
      enabled: this.enabled,
      config: { otmPct: this.otmPct, stopMult: this.stopMult, tpPct: this.tpPct, qtyPerLeg: this.qtyPerLeg,
        ivPctMin: this.ivPctMin, ivWindow: this.ivWindow, tailSafePct: this.tailSafePct, wingPts: this.wingPts,
        capital: this.capital, useSizer: this.useSizer,
        trendSkipPct: this.trendSkipPct, adjustMult: this.adjustMult },
      ivRegime: ivState,
      sizing,
      // DASHBOARD RULE (2026-07-09): the dashboard is a visualization layer and never computes
      // market logic. It was recomputing open-condor P&L in the browser against its own
      // `LOT = { NIFTY: 75 }` table — the registry says 65 — overstating every open NIFTY
      // position by 15.38%, and dropping `qty` entirely. The root cause was HERE: the engine
      // published the legs but neither the contract size nor the mark-to-market, so the page
      // had nothing to render and reinvented the arithmetic. Publish it; the page renders it.
      openPositions: [...this._open.values()].map((p) => this._decorateOpen(p)),
      closedToday: this._closed.length,
      wins, winRate: this._closed.length ? +(100 * wins / this._closed.length).toFixed(0) : 0,
      netPnl: +net.toFixed(2),
      // ALL-TIME forward-test stats (persisted across restarts) — the real validation.
      allTime: {
        trades: this._allTrades.length, days: allDates.length, wins: allW,
        winRate: this._allTrades.length ? +(100 * allW / this._allTrades.length).toFixed(1) : 0,
        netPnl: +allNet.toFixed(2),
        avgPerTrade: this._allTrades.length ? +(allNet / this._allTrades.length).toFixed(2) : 0,
        since: allDates.sort()[0] || null,
        calc: calcBreakdown,
      },
      // C3-02: ledger health is part of the engine's public status. Nothing is swallowed.
      ledgerCorrupt: this._ledgerCorrupt === true,
      ledgerCorruptReason: this._ledgerCorrupt ? this._ledgerCorruptReason : null,
      lastSaveError: this._lastSaveError || null,
      pnlCalcVersion: 2,
      pnlCalcMethod: PNL_CALC_V2,
      recent: this._closed.slice(-12).reverse(),
      forwardTest: this._ftLogger.status(),
      note: 'PAPER-only premium seller. Regime ladder: skip <50% IV / strangle 50-80% / tail-safe condor ≥80%. Sizing is margin-aware fractional-Kelly. Forward-test before trusting. P&L v2 (migration C1) applies the broker-verified lot multiplier and per-leg transaction costs; pre-migration trades are preserved as legacy — see allTime.calc.'
    };
  }
}

module.exports = StrangleEngine;
