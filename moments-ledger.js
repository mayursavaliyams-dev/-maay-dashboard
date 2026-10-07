'use strict';
/**
 * moments-ledger — every stock "moment" written down at the time it was seen,
 * with the price it was seen at, so that tomorrow can say whether it meant
 * anything.
 *
 * WHY (docs/155 §5, docs/157 item 5): the moment detector's thresholds are
 * judgements with no measured false-positive rate, and "UNEXPLAINED" is a claim
 * about the catalyst feeds, not about the stock. Neither can be checked without
 * a record of what was said and when. This is that record.
 *
 * WHAT IS WRITTEN: one row per symbol per VERDICT TRANSITION per day — the
 * first time a symbol is assessed, and every time its verdict changes. A WATCH
 * that stays WATCH for four hours is one row, not 240. NONE→NONE is never
 * written; a transition INTO NONE is (it closes the episode).
 *
 * WHAT IS NOT DONE HERE: no fetching, no resolution. `bt-moments-resolve.js`
 * reads the rows back and prices them against the session close and the next
 * session's close; the result goes back onto the row as `resolution`.
 *
 * File: data/stock-moments/<IST date>.jsonl, append-only. State survives a
 * restart by re-reading today's file.
 */
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./data-paths');

const IST_MS = 330 * 60e3;
const istDate = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const WRITTEN = new Set(['MOMENT', 'WATCH', 'WATCH_UNCONFIRMED', 'UNEVALUABLE', 'NONE']);

class MomentsLedger {
  /** @param {object} [opts] { dir, now } */
  constructor(opts = {}) {
    this.dir = opts.dir || dataDir('stock-moments', 'STOCK_MOMENTS_DIR');
    this._now = opts.now || (() => Date.now());
    this._last = new Map();      // symbol → last verdict written today
    this._day = null;
    this.stats = { written: 0, skippedUnchanged: 0, writeErrors: 0, lastWriteError: null, loaded: 0 };
  }
  file(day = istDate(this._now())) { return path.join(this.dir, `${day}.jsonl`); }

  /** Rebuild today's last-verdict map from disk (called lazily on the first record of a day). */
  _rollDay(day) {
    if (this._day === day) return;
    this._day = day; this._last = new Map(); this.stats.loaded = 0;
    const f = this.file(day);
    if (!fs.existsSync(f)) return;
    let text;
    try { text = fs.readFileSync(f, 'utf8'); }
    catch (e) { this.stats.lastWriteError = `load: ${e.message}`; return; }
    for (const line of text.split(/\r?\n/)) {
      if (!line) continue;
      let o; try { o = JSON.parse(line); } catch (parseErr) { this.stats.lastWriteError = `load: bad line (${parseErr.message})`; continue; }
      if (o && o.symbol && o.verdict) { this._last.set(o.symbol, o.verdict); this.stats.loaded++; }
    }
  }

  /**
   * @param {object[]} rows   stock-moments assess() outputs
   * @param {Map}      quotes symbol → fo-stockdata quote (price, changePct, volumeRatio, at)
   * @returns {{written:number, unchanged:number}}
   */
  record(rows, quotes, now = this._now()) {
    const day = istDate(now);
    this._rollDay(day);
    let written = 0, unchanged = 0;
    const out = [];
    for (const r of rows || []) {
      if (!r || !r.symbol || !WRITTEN.has(r.verdict)) continue;
      const prev = this._last.get(r.symbol) || null;
      if (prev === r.verdict) { unchanged++; continue; }
      /* A symbol first seen as NONE is not an episode. */
      if (prev === null && r.verdict === 'NONE') { this._last.set(r.symbol, 'NONE'); continue; }
      const q = quotes && quotes.get ? quotes.get(r.symbol) : null;
      const cat = (r.lines || []).filter((l) => l.kind === 'catalyst' && l.status === 'FOUND').map((l) => ({ what: l.what, measured: l.measured, rule: l.rule, src: l.src, at: l.at }));
      out.push({
        at: new Date(now).toISOString(), day, symbol: r.symbol,
        verdict: r.verdict, prevVerdict: prev, why: r.why, explained: !!r.explained, catalystTier: r.catalystTier || null,
        price: q && Number.isFinite(Number(q.price)) ? Number(q.price) : null,
        changePct: q && Number.isFinite(Number(q.changePct)) ? Number(q.changePct) : null,
        volumeRatio: q && Number.isFinite(Number(q.volumeRatio)) ? Number(q.volumeRatio) : null,
        quoteAt: q && q.at ? q.at : null,
        lines: (r.lines || []).map((l) => ({ kind: l.kind, status: l.status, measured: l.measured })),
        catalysts: cat.slice(0, 5),
        thresholds: r.thresholds || null,
        resolution: null,
      });
      this._last.set(r.symbol, r.verdict);
    }
    if (out.length) {
      try {
        fs.mkdirSync(this.dir, { recursive: true });
        fs.appendFileSync(this.file(day), out.map((o) => JSON.stringify(o)).join('\n') + '\n');
        written = out.length; this.stats.written += written;
      } catch (e) {
        this.stats.writeErrors++; this.stats.lastWriteError = e.message;
        /* Not remembered as written: the next sweep will try the transition again. */
        for (const o of out) this._last.set(o.symbol, o.prevVerdict);
      }
    }
    this.stats.skippedUnchanged += unchanged;
    return { written, unchanged };
  }

  /** Rows on disk for a day (default today). Bad lines are counted, not thrown. */
  read(day = istDate(this._now())) {
    const f = this.file(day);
    if (!fs.existsSync(f)) return { day, rows: [], badLines: 0, exists: false };
    const rows = []; let bad = 0;
    for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      if (!line) continue;
      try { rows.push(JSON.parse(line)); } catch (parseErr) { bad++; }
    }
    return { day, rows, badLines: bad, exists: true };
  }

  days() {
    if (!fs.existsSync(this.dir)) return [];
    return fs.readdirSync(this.dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map((f) => f.slice(0, 10)).sort();
  }

  status() {
    const day = istDate(this._now());
    const today = this.read(day);
    const counts = {};
    for (const r of today.rows) counts[r.verdict] = (counts[r.verdict] || 0) + 1;
    return { dir: this.dir, day, rowsToday: today.rows.length, countsToday: counts, badLinesToday: today.badLines,
             days: this.days().length, ...this.stats,
             rule: 'one row per symbol per verdict transition per day; price at detection; resolution filled by bt-moments-resolve.js' };
  }
}

module.exports = { MomentsLedger, istDate, WRITTEN };
