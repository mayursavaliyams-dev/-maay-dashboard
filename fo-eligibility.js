'use strict';
/**
 * fo-eligibility — which stocks are in F&O today, with what lot, and which are
 * in the ban list: from the exchange's own files, dated, and diffed against
 * yesterday so a change is a recorded event rather than a silent drift.
 *
 * WHY THIS EXISTS (docs/164 item 1, user item 2)
 *
 * MEASURED 2026-09-16: the repository's lot-size and ban data lived in
 * `market-data/india_stock_master.json` with trade_date 2026-08-11 — 36 days
 * stale — and `data/stock-universe.json` was a snapshot built 2026-09-01 and
 * applied backwards over a window that started 07-01. An audit found nine big-
 * move rows belonging to names that were not in F&O for part of that window.
 * Eligibility, lot and ban are not facts about a company; they are facts about
 * a DATE, and this module stores them that way.
 *
 * SOURCES [VERIFIED 2026-09-16, both answered first try, no cookie]
 *   https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv
 *     UNDERLYING, SYMBOL, then one lot column per expiry month (SEP-26, OCT-26 …)
 *     211 single stocks + 5 indices that day.
 *   https://nsearchives.nseindia.com/content/fo/fo_secban.csv
 *     "Securities in Ban For Trade Date 16-SEP-2026:" then N,SYMBOL rows.
 *
 * WHAT IS RECORDED, PER DAY, IN data/fo-eligibility/<date>.json
 *   { day, fetchedAt, source, symbols: { SYM: { lot, lotMonth, ban } }, indices,
 *     banDate, diff: { added, removed, lotChanged, banEntered, banExited } }
 *
 * THE RULES
 *   - ok:false is never an empty list. A fetch that fails leaves the previous
 *     day's snapshot in force and SAYS SO on every answer (`stale: true`).
 *   - The ban file names its own trade date. If that date is not today, the
 *     answer is marked stale — a Monday morning read of Friday's file must not
 *     read as "no bans today".
 *   - Ban and eligibility are different facts. A banned name is still in F&O;
 *     new positions are simply barred. Both are returned, never merged.
 *   - The snapshot is written once per day and never rewritten; a second fetch
 *     the same day compares against it and records the diff.
 *   - No count is hard-coded. The day's count is whatever the file says; the
 *     test strips comments and asserts no such literal exists in the code.
 */

const fs = require('fs');
const path = require('path');
const { Feed } = require('./primary-feeds');
const { dataDir } = require('./data-paths');
const { readJsonSync, writeJsonSync } = require('./safe-write');

const URL_LOTS = 'https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv';
const URL_BAN = 'https://nsearchives.nseindia.com/content/fo/fo_secban.csv';
const IST_MS = 330 * 60e3;
const istDate = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const MON = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
const M2 = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];
const num = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };

/** "16-SEP-2026" (the ban file's own header) → "2026-09-16", or null. */
function isoOf(s) {
  const m = /(\d{1,2})-([A-Za-z]{3})-(\d{4})/.exec(String(s || ''));
  if (!m) return null;
  const mon = MON[m[2].toUpperCase()];
  return mon === undefined ? null : `${m[3]}-${M2[mon]}-${m[1].padStart(2, '0')}`;
}

/** The lots CSV → { symbols: {SYM:{lot,lotMonth}}, indices: [...], columns: [...] } */
function parseLots(txt) {
  const lines = String(txt || '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return null;
  const hdr = lines[0].split(',').map((s) => s.trim());
  const iSym = hdr.indexOf('SYMBOL'), iUnd = hdr.indexOf('UNDERLYING');
  if (iSym < 0) return null;
  /* The first expiry column with a number is the current-month lot. */
  const monthCols = hdr.map((h, i) => ({ h, i })).filter((c) => /^[A-Z]{3}-\d{2}$/.test(c.h));
  const symbols = {}, indices = [];
  for (const l of lines.slice(1)) {
    const c = l.split(',').map((s) => s.trim());
    const sym = (c[iSym] || '').toUpperCase();
    if (!sym) continue;
    let lot = null, lotMonth = null;
    for (const mc of monthCols) { const v = num(c[mc.i]); if (v && v > 0) { lot = v; lotMonth = mc.h; break; } }
    if (lot === null) continue;
    const und = (c[iUnd] || '').toUpperCase();
    /* An index underlying reads like "NIFTY 50" / "NIFTY BANK"; a stock reads as a company name. */
    if (/^NIFTY|^BANKNIFTY|^FINNIFTY|^MIDCPNIFTY|^SENSEX|^BANKEX/.test(sym) || /^NIFTY /.test(und)) { indices.push(sym); continue; }
    symbols[sym] = { lot, lotMonth };
  }
  return { symbols, indices, columns: monthCols.map((c) => c.h) };
}

/** The ban CSV → { banDate, banned: [...] } */
function parseBan(txt) {
  const lines = String(txt || '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return null;
  const banDate = isoOf(lines[0]);
  const banned = [];
  for (const l of lines.slice(1)) {
    const c = l.split(',').map((s) => s.trim());
    const sym = (c[1] || c[0] || '').toUpperCase();
    if (/^[A-Z0-9&\-]+$/.test(sym)) banned.push(sym);
  }
  return { banDate, banned };
}

/** What changed between two snapshots. Every list is explicit, none is inferred. */
function diffSnapshots(prev, cur) {
  const p = (prev && prev.symbols) || {}, c = (cur && cur.symbols) || {};
  const pb = new Set((prev && prev.banned) || []), cb = new Set((cur && cur.banned) || []);
  const added = Object.keys(c).filter((s) => !(s in p)).sort();
  const removed = Object.keys(p).filter((s) => !(s in c)).sort();
  const lotChanged = Object.keys(c).filter((s) => s in p && p[s].lot !== c[s].lot).map((s) => ({ symbol: s, from: p[s].lot, to: c[s].lot })).sort((a, b) => a.symbol.localeCompare(b.symbol));
  const banEntered = [...cb].filter((s) => !pb.has(s)).sort();
  const banExited = [...pb].filter((s) => !cb.has(s)).sort();
  return { added, removed, lotChanged, banEntered, banExited, against: prev ? prev.day : null };
}

class FoEligibility extends Feed {
  constructor(opts = {}) {
    super('NSE F&O eligibility (lots + ban), exchange files', opts);
    this.dir = opts.dir || dataDir('fo-eligibility', 'FO_ELIGIBILITY_DIR');
    this.urlLots = opts.urlLots || URL_LOTS;
    this.urlBan = opts.urlBan || URL_BAN;
    this.now = opts.now || (() => Date.now());
    /* `stale` and `staleWhy` are GETTERS, answered against the clock at the
       moment they are asked. They were fields here, which is how a process that
       ran past midnight IST went on calling yesterday's snapshot fresh. */
    this.snapshot = null;        // today's, or the newest on disk
    this._loadNewest();
  }

  file(day) { return path.join(this.dir, `${day}.json`); }

  _days() {
    if (!fs.existsSync(this.dir)) return [];
    return fs.readdirSync(this.dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort();
  }

  _loadNewest() {
    const days = this._days();
    if (!days.length) return;
    const day = days[days.length - 1];
    const snap = readJsonSync(this.file(day), { fallback: null });
    if (snap && snap.symbols) this.snapshot = snap;
  }

  async _fetch() {
    const now = this.now();
    const day = istDate(now);
    const a = await this._text(this.urlLots, { Accept: 'text/csv, */*' });
    if (!a.ok) return this.fail(`HTTP_${a.status}`, 'the lots file was refused');
    const lots = parseLots(a.txt);
    if (!lots || !Object.keys(lots.symbols).length) return this.fail('UNPARSEABLE_LOTS', `${a.txt.length} bytes, no lot rows read`);
    const b = await this._text(this.urlBan, { Accept: 'text/csv, */*' });
    if (!b.ok) return this.fail(`HTTP_${b.status}`, 'the ban file was refused');
    const ban = parseBan(b.txt);
    if (!ban) return this.fail('UNPARSEABLE_BAN', `${b.txt.length} bytes`);

    const prevDays = this._days().filter((d) => d < day);
    const prev = prevDays.length ? readJsonSync(this.file(prevDays[prevDays.length - 1]), { fallback: null }) : null;
    const cur = {
      day, fetchedAt: new Date(now).toISOString(),
      source: { lots: this.urlLots, ban: this.urlBan },
      symbols: lots.symbols, indices: lots.indices, lotColumns: lots.columns,
      banDate: ban.banDate, banned: ban.banned,
      /* The ban file states its own trade date. A mismatch is recorded, not
         silently accepted: on a holiday or early morning it can lag. */
      banDateMatchesDay: ban.banDate === day,
      diff: null,
    };
    cur.diff = diffSnapshots(prev, cur);

    const existing = readJsonSync(this.file(day), { fallback: null });
    if (!existing) {
      /* Written ONCE per day. A later fetch the same day compares and reports,
         it does not rewrite history. */
      try { fs.mkdirSync(this.dir, { recursive: true }); writeJsonSync(this.file(day), cur, { pretty: true }); }
      catch (e) { return this.fail('WRITE_FAILED', e.message); }
      this.snapshot = cur;
    } else {
      this.snapshot = existing;
      this.snapshot.laterFetch = { at: cur.fetchedAt, diffFromSnapshot: diffSnapshots(existing, cur) };
    }
    const rows = Object.entries(this.snapshot.symbols).map(([symbol, v]) => ({ symbol, lot: v.lot, lotMonth: v.lotMonth, ban: this.snapshot.banned.includes(symbol) }));
    return this.done(rows);
  }

  /* STALENESS IS A QUESTION ABOUT NOW, SO IT IS ANSWERED AGAINST THE CLOCK.
     It used to be a field, set at construction and on a successful fetch. A
     process that runs past midnight IST therefore went on calling yesterday's
     snapshot FRESH - including when today's fetch had already failed, which is
     precisely when the caller most needs to be told. */
  get stale() {
    if (!this.snapshot) return true;
    return this.snapshot.day !== istDate(this.now());
  }
  get staleWhy() {
    if (!this.snapshot) return 'never fetched in this process, and no snapshot is on disk';
    if (!this.stale) return null;
    return `the newest snapshot is for ${this.snapshot.day}, and today is ${istDate(this.now())}`;
  }

  /** The F&O symbol set as of the snapshot — a Set, for the callers that gate on it. */
  symbols() { return new Set(Object.keys((this.snapshot && this.snapshot.symbols) || {})); }
  /** Rows shaped like stock-universe.json's, so existing callers can take them unchanged. */
  universeRows(names = new Map()) {
    return [...this.symbols()].map((s) => ({ s, f: 1, n: names.get(s) || null, lot: this.snapshot.symbols[s].lot }));
  }
  isEligible(sym) { const s = String(sym || '').toUpperCase(); return this.snapshot ? (s in this.snapshot.symbols) : null; }
  lot(sym) { const s = String(sym || '').toUpperCase(); return this.snapshot && this.snapshot.symbols[s] ? this.snapshot.symbols[s].lot : null; }
  /**
   * Is this symbol barred from new positions TODAY?
   *
   * NULL when the ban file we hold is not for today. The list is a fact about
   * one trade date: reading Friday's file on Monday and answering `false` would
   * be the "no bans today" failure this module's header promises to prevent,
   * and `false` here means "cleared to open a position".
   */
  banned(sym) {
    if (!this.snapshot) return null;
    if (this.snapshot.banDateMatchesDay !== true) return null;
    if (this.stale) return null;
    return this.snapshot.banned.includes(String(sym || '').toUpperCase());
  }
  /** Why banned() could not answer, or null when it could. */
  bannedWhy() {
    if (!this.snapshot) return 'no snapshot has been loaded or fetched';
    if (this.snapshot.banDateMatchesDay !== true) return `the ban file we hold states trade date ${this.snapshot.banDate}, which is not the snapshot day ${this.snapshot.day}`;
    if (this.stale) return this.staleWhy;
    return null;
  }

  status() {
    const snap = this.snapshot;
    return {
      ...super.status(),
      day: snap ? snap.day : null,
      stale: this.stale, staleWhy: this.staleWhy,
      count: snap ? Object.keys(snap.symbols).length : null,
      indices: snap ? snap.indices.length : null,
      banDate: snap ? snap.banDate : null,
      banDateMatchesDay: snap ? snap.banDateMatchesDay : null,
      banned: snap ? snap.banned : null,
      bannedAnswerable: this.bannedWhy() === null,
      bannedWhy: this.bannedWhy(),
      diff: snap ? snap.diff : null,
      laterFetch: snap ? snap.laterFetch || null : null,
      daysOnDisk: this._days().length,
      rule: 'eligibility, lot and ban are facts about a DATE; the snapshot is written once per day and diffed against the previous one',
    };
  }
}

module.exports = { FoEligibility, parseLots, parseBan, diffSnapshots, isoOf, URL_LOTS, URL_BAN };
