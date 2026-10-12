'use strict';
/**
 * ema-scanner/paper-book — Step 6: the paper forward-test that MEASURES the engine.
 *
 * D6: the signal engine only returns an EngineVerdict and a card. This book is the
 * separate consumer. It is the only sanctioned "execution" in the platform — on paper
 * — and it publishes nothing as a recommendation. Its record is how the engine's
 * `reliability` can one day stop being null.
 *
 * FILLS, HONESTLY
 *   entry  at the option's ASK at the moment of the pick (what a buyer pays)
 *   exit   at the BID (what a seller gets). With no bid, SL/target cannot trigger —
 *          nobody can sell into an empty book — and a forced exit (square-off,
 *          reverse cross) uses LTP marked `estimated: true`. With neither, the trade
 *          is UNRESOLVED, never closed at 0 or at entry.
 *   net    gross − charges.js estimate; charges rates are UNKNOWN (E1), so both
 *          gross and net are kept.
 *
 * PERSISTENCE: `file` is the CALLER's choice and defaults to null = memory only, the
 * pattern of the other per-session books (see test/run.js). The mount passes
 * dataPath('ema-scanner/paper-book.json', 'EMA_SCANNER_BOOK_FILE').
 */

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const KEEP_DAYS = 90;

class PaperBook {
  constructor({ cfg, file = null, now = () => Date.now(), charges = null, safeWrite = null, istDay, paperGate = null }) {
    this.cfg = cfg;
    this.paperGate = paperGate;   // T130 (A17): shared paper risk gate (paper-gate.js, docs/244); null → old behaviour
    this.file = file;
    this.now = now;
    this.charges = charges;
    this.sw = safeWrite;
    this.istDay = istDay;
    this.days = {};        // day → { open: [], closed: [], rejected: [] }
    this._seq = 0;
    if (file) this._load();
  }

  _load() {
    const sw = this.sw || require('../safe-write');
    const j = sw.readJsonSync(this.file, { fallback: null });
    if (j && j.days && typeof j.days === 'object') this.days = j.days;
    this._seq = Number(j && j.seq) || 0;
    /* An open position from an earlier day cannot still be open: the book squares off
       at 15:15. If the process died before that, the exit price is not known. */
    const today = this.istDay(this.now());
    for (const [d, b] of Object.entries(this.days)) {
      if (d === today) continue;
      for (const p of b.open.splice(0)) b.closed.push({ ...p, status: 'UNRESOLVED', exitReason: 'process stopped before square-off', exit: null, gross: null, net: null });
    }
  }

  _save() {
    if (!this.file) return;
    const keys = Object.keys(this.days).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete this.days[k];
    const sw = this.sw || require('../safe-write');
    require('fs').mkdirSync(require('path').dirname(this.file), { recursive: true });
    sw.writeJsonSync(this.file, { seq: this._seq, days: this.days }, { pretty: 1 });
  }

  day(d) {
    if (!this.days[d]) this.days[d] = { open: [], closed: [], rejected: [] };
    return this.days[d];
  }

  /** Try to open a paper position from an ELIGIBLE card and an OK pick. */
  open(card, pick, atMs = this.now()) {
    const d = this.day(this.istDay(atMs));
    const P = this.cfg.paper;
    const reject = (reason) => { d.rejected.push({ symbol: card.symbol, tf: card.tf, leg: card.leg, barT: card.barT, reason, at: atMs }); this._save(); return { ok: false, reason }; };
    if (card.state !== 'ELIGIBLE') return reject(`card is ${card.state}`);
    if (!pick || pick.status !== 'OK') return reject(`option ${pick ? pick.status : 'missing'}: ${(pick && pick.why || []).join('; ')}`);
    const minNow = (this._min(atMs));
    if (minNow > this.cfg._derived.lastSignalMin) return reject('after the last-signal time');
    if (d.open.length >= P.maxOpen) return reject(`${P.maxOpen} positions already open`);
    if (P.onePerSymbol && d.open.some((p) => p.symbol === card.symbol)) return reject(`${card.symbol} already has an open position`);
    /* T130 (A17): the shared account limits, after this book's own rules */
    let gateId = null;
    if (this.paperGate) {
      const g = this.paperGate.tryEnter({ engine: 'ema-scanner-paper', symbol: card.symbol, key: `${card.symbol}|${card.tf}|${card.leg}|${card.barT}`, at: atMs });
      if (!g.allow) return reject(`risk gate: ${g.reasons.join('; ')}`);
      gateId = g.id;
    }
    const s = pick.sizing;
    const pos = {
      id: `ema-${++this._seq}`, symbol: card.symbol, kind: card.kind, tf: card.tf, cross: card.cross, leg: card.leg,
      barT: card.barT, score: card.score, coveragePct: card.coveragePct,
      expiry: pick.expiry, strike: pick.strike, securityId: pick.securityId, segment: pick.segment,
      lot: pick.lot, lots: s.lots, qty: s.qty,
      entry: pick.ask, entryAt: atMs, entrySpreadPct: pick.liquidity.spreadPct,
      sl: s.slPremium, tgt: s.tgtPremium,
      lastBid: pick.bid, lastLtp: pick.ltp, markAt: atMs,
      status: 'OPEN',
    };
    if (gateId) pos.gateId = gateId;
    d.open.push(pos);
    this._save();
    return { ok: true, position: pos };
  }

  _min(ms) { const x = new Date(ms + this.cfg._derived.tzOffsetMs); return x.getUTCHours() * 60 + x.getUTCMinutes(); }

  /** Open positions of today that need a quote: [{segment, securityId}]. */
  wanted(atMs = this.now()) {
    return this.day(this.istDay(atMs)).open.map((p) => ({ segment: p.segment, securityId: p.securityId }));
  }

  /**
   * Mark with fresh quotes: Map securityId → { bid, ltp }. Applies SL, target and
   * square-off. Returns the positions closed by this mark.
   */
  mark(quotes, atMs = this.now()) {
    const d = this.day(this.istDay(atMs));
    const closed = [];
    const squareOff = this._min(atMs) >= this.cfg._derived.squareOffMin;
    for (const p of d.open.slice()) {
      const q = quotes.get(String(p.securityId));
      if (q) { p.lastBid = isNum(q.bid) && q.bid > 0 ? q.bid : null; p.lastLtp = isNum(q.ltp) && q.ltp > 0 ? q.ltp : p.lastLtp; p.markAt = atMs; }
      const bid = q ? p.lastBid : null;
      if (bid !== null && bid <= p.sl) closed.push(this._close(d, p, 'SL', atMs));
      else if (bid !== null && bid >= p.tgt) closed.push(this._close(d, p, 'TARGET', atMs));
      else if (squareOff) closed.push(this._close(d, p, 'SQUARE_OFF', atMs));
    }
    if (closed.length) this._save();
    return closed;
  }

  /** The underlying crossed back on the same timeframe: close the opposite-leg position. */
  onCross(card, atMs = this.now()) {
    if (!this.cfg.paper.exitOnOppositeCross) return [];
    const d = this.day(this.istDay(atMs));
    const out = [];
    for (const p of d.open.slice()) {
      if (p.symbol === card.symbol && p.tf === card.tf && p.cross !== card.cross && card.barT > p.barT) out.push(this._close(d, p, 'REVERSE_CROSS', atMs));
    }
    if (out.length) this._save();
    return out;
  }

  _close(d, p, reason, atMs) {
    let exit = p.lastBid, estimated = false;
    if (exit === null && (reason === 'SQUARE_OFF' || reason === 'REVERSE_CROSS') && isNum(p.lastLtp)) { exit = p.lastLtp; estimated = true; }
    const rec = { ...p, exitReason: reason, exitAt: atMs, exit, exitEstimated: estimated };
    if (exit === null) Object.assign(rec, { status: 'UNRESOLVED', gross: null, charges: null, net: null, r: null });
    else {
      const gross = r2((exit - p.entry) * p.qty);
      const ch = this.charges ? this.charges(p.entry, exit, p.qty).total : null;
      const risk = (p.entry - p.sl) * p.qty;
      Object.assign(rec, { status: 'CLOSED', gross, charges: ch, net: ch === null ? null : r2(gross - ch), r: risk > 0 ? r2(gross / risk) : null });
    }
    if (this.paperGate) this.paperGate.exit({ engine: 'ema-scanner-paper', id: p.gateId || null, pnl: rec.net, reason, at: atMs });
    d.open.splice(d.open.indexOf(p), 1);
    d.closed.push(rec);
    return rec;
  }

  /** Shape positions-book.js fromLongOption() reads (for a future adapter). */
  status(atMs = this.now()) {
    const d = this.day(this.istDay(atMs));
    return {
      openPositions: d.open.map((p) => ({ inst: p.symbol, type: p.leg, strike: p.strike, entryPrice: p.entry, ltp: p.lastLtp, lots: p.lots, lot: p.lot, entryAt: new Date(p.entryAt).toISOString(), pnl: null })),
      closedToday: d.closed.length, rejectedToday: d.rejected.length,
    };
  }
}

module.exports = { PaperBook };
