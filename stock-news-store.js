'use strict';
/**
 * stock-news-store — every news item that names an F&O stock, written down with
 * everything we knew about it at the time we saw it.
 *
 * WHY THIS EXISTS
 *
 *   Three things were being computed and thrown away:
 *
 *   1. NSE FILINGS WERE NEVER SAVED AT ALL. The filings RSS is a DAY feed held
 *      in one object in memory. A restart emptied it, and the feed itself rolls
 *      forward, so yesterday's filing was gone with no way to get it back.
 *      Measured 2026-09-17: 145 attributed F&O filings in memory, 0 on disk.
 *   2. THE STOCK LINK. data/news/*.jsonl holds the media items, but which F&O
 *      stock an item was filed under, whether its link really belonged to the
 *      named source, and how late we saw it were all recomputed on each page
 *      load and never kept.
 *   3. THE ENFORCEMENT READING. Whether an item was a regulator's order or only
 *      an allegation (enforcement-news.js) was shown and forgotten, so no
 *      question about the past could be answered.
 *
 * WHAT IS WRITTEN
 *
 *   One row per news item, on the IST day we FIRST SAW it, append-only, at
 *   data/stock-news/<IST date>.jsonl. A row is written when the item names at
 *   least one F&O stock, OR when it is a government / regulator action (those
 *   matter market-wide even when the company is not in the F&O list).
 *
 *   The row keeps the source's own times (publishedAt), our own (capturedAt,
 *   writtenAt), the source check, the stock names claimed, and the enforcement
 *   reading as it stood when written. Nothing is recomputed on read: a row is
 *   what was believed at that moment, which is the point of a ledger.
 *
 * WHAT IS NOT DONE HERE
 *
 *   No fetching, no de-duplication across days beyond the id, no editing of an
 *   existing row, and no deletion. A later correction is a NEW row with a newer
 *   writtenAt, never an overwrite — the same rule the moments ledger follows.
 */
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./data-paths');

const IST_MS = 330 * 60e3;
const istDate = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const SCHEMA = 1;

class StockNewsStore {
  /** @param {object} [opts] { dir, now, keepDays } */
  constructor(opts = {}) {
    this.dir = opts.dir || dataDir('stock-news', 'STOCK_NEWS_DIR');
    this._now = opts.now || (() => Date.now());
    this._day = null;
    this._seen = new Set();          // ids already on today's file
    this.stats = { written: 0, skippedSeen: 0, skippedNoStock: 0, writeErrors: 0, lastWriteError: null,
                   loaded: 0, badLines: 0, lastWriteAt: null, filings: 0, media: 0, enforcement: 0 };
  }

  file(day = istDate(this._now())) { return path.join(this.dir, `${day}.jsonl`); }

  /** Rebuild the "already written" set for a day from disk. */
  _rollDay(day) {
    if (this._day === day) return;
    this._day = day; this._seen = new Set(); this.stats.loaded = 0;
    const f = this.file(day);
    if (!fs.existsSync(f)) return;
    let text;
    try { text = fs.readFileSync(f, 'utf8'); }
    catch (e) { this.stats.lastWriteError = `load: ${e.message}`; return; }
    for (const line of text.split(/\r?\n/)) {
      if (!line) continue;
      let o; try { o = JSON.parse(line); } catch (parseErr) { this.stats.badLines++; continue; }
      if (o && o.id) { this._seen.add(o.id); this.stats.loaded++; }
    }
  }

  /** The row as it will live on disk — flat, and nothing recomputed later. */
  _row(it, now) {
    const v = it.verification || {};
    const e = it.enforcement || null;
    return {
      v: SCHEMA, id: it.id, day: istDate(now), writtenAt: new Date(now).toISOString(),
      kind: it.kind, tier: it.tier, title: it.title, url: it.url || null,
      source: it.source || null, sourceName: it.sourceName || null, category: it.category || null,
      impactScore: Number.isFinite(Number(it.impactScore)) ? Number(it.impactScore) : null,
      publishedAt: it.publishedAt || null, capturedAt: it.capturedAt || null, lagMin: it.lagMin ?? null,
      symbols: Array.isArray(it.symbols) ? it.symbols : [], sectors: Array.isArray(it.sectors) ? it.sectors : [],
      duplicateOf: it.duplicateOf || null,
      verification: { level: v.level || null, linkHost: v.link ? v.link.host : null,
                      linkMatches: v.link ? v.link.matches : null, linkWhy: v.link ? v.link.why || null : null,
                      feedLastOkAt: v.feed ? v.feed.lastOkAt || null : null },
      enforcement: e ? { status: e.status, stage: e.stage, kind: e.kind,
                         authorities: (e.authorities || []).map((a) => a.id),
                         penalty: e.penalty || null, penaltyCrore: e.penaltyCrore ?? null,
                         affectsCode: e.affectsCode || null, matched: e.matched || null } : null,
    };
  }

  /**
   * Write every item that is new to today's file.
   * @param {object[]} items  stock-news items (media and filings, already tagged)
   * @returns {{written:number, skipped:number, day:string, error:string|null}}
   */
  record(items, now = this._now(), opts = {}) {
    /* A BACKFILL writes to the day the item was CAPTURED, not to today, and every row
       it writes says so. Without that flag a row read back tomorrow would claim we saw
       a July item in September. */
    const day = opts.day || istDate(now);
    this._rollDay(day);
    const lines = []; let skipped = 0;
    for (const it of items || []) {
      if (!it || !it.id || !it.title) continue;
      const keep = (it.symbols || []).length > 0 || !!it.enforcement;
      if (!keep) { this.stats.skippedNoStock++; continue; }
      if (this._seen.has(it.id)) { this.stats.skippedSeen++; skipped++; continue; }
      const row = this._row(it, now);
      if (opts.backfill) { row.day = day; row.backfilledAt = new Date(now).toISOString(); row.backfilledFrom = opts.from || "data/news archive"; row.firstSeenIsArchive = true;
        if (it.stocksAsCaptured) { row.symbolsAsCaptured = it.stocksAsCaptured; row.attributionNote = "the stock link was re-read with the matcher of the backfill date; the claim made when the item arrived is kept in symbolsAsCaptured"; } }
      lines.push(JSON.stringify(row));
      this._seen.add(it.id);
      this.stats.written++;
      if (row.kind === 'FILING') this.stats.filings++; else this.stats.media++;
      if (row.enforcement) this.stats.enforcement++;
    }
    if (!lines.length) return { written: 0, skipped, day, error: null };
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.appendFileSync(this.file(day), lines.join('\n') + '\n');
      this.stats.lastWriteAt = new Date(now).toISOString();
      this.stats.lastWriteError = null;
      return { written: lines.length, skipped, day, error: null };
    } catch (e) {
      /* The rows were counted as written before the write failed; undo that, and
         forget the ids so the next tick tries again rather than losing them. */
      this.stats.written -= lines.length; this.stats.writeErrors++;
      this.stats.lastWriteError = e.message;
      for (const l of lines) {
        try { this._seen.delete(JSON.parse(l).id); }
        catch (e) { this.stats.writeErrors++; this.stats.lastWriteError = e.message; }  // T46: undo failure named and counted
      }
      return { written: 0, skipped, day, error: e.message };
    }
  }

  /** Every row of one IST day. */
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

  /**
   * One stock's saved news, newest first.
   * @returns {{symbol, days, daysRead, rows, badLines, missingDays}}
   */
  history(symbol, { days = 30, now = this._now() } = {}) {
    const sym = String(symbol || '').toUpperCase();
    const want = [];
    for (let i = 0; i < days; i++) want.push(istDate(now - i * 86400000));
    const rows = []; let bad = 0; const missing = [];
    for (const d of want) {
      const r = this.read(d);
      if (!r.exists) { missing.push(d); continue; }
      bad += r.badLines;
      for (const x of r.rows) if ((x.symbols || []).includes(sym)) rows.push(x);
    }
    rows.sort((a, b) => Date.parse(b.publishedAt || b.writtenAt || 0) - Date.parse(a.publishedAt || a.writtenAt || 0));
    return { symbol: sym, days, daysRead: want.length - missing.length, rows, badLines: bad,
             missingDays: missing,
             note: missing.length ? `${missing.length} of the last ${days} days have no file — nothing was saved then (the store started on ${this.days()[0] || 'never'}), which is not "no news"` : null };
  }

  status() {
    const day = istDate(this._now());
    const all = this.days();
    let bytes = 0;
    let statMiss = null;
    for (const d of all) {
      try { bytes += fs.statSync(this.file(d)).size; }
      catch (e) { statMiss = d + ': ' + (e.code || e.message); }  // T46: a file removed under us — named, not silent
    }
    if (statMiss) this.stats.statMiss = statMiss;
    return { dir: this.dir, schema: SCHEMA, today: day, todayRows: this.read(day).rows.length,
             days: all.length, firstDay: all[0] || null, lastDay: all[all.length - 1] || null, bytes,
             ...this.stats,
             rule: 'one row per item, on the day we first saw it; written when it names an F&O stock or is a government action. '
                 + 'Append-only: a correction is a new row, never an overwrite.' };
  }
}

module.exports = { StockNewsStore, istDate, SCHEMA };
