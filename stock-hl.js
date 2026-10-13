'use strict';
/**
 * stock-hl — the STOCK version of the Buy Low → Sell High page (docs/217-STOCK-HIGH-LOW.md).
 *
 * For every stock Blast Watch records (213 names) and every contract on its ladder (ATM ±3, CE + PE):
 *   day LOW and when, day HIGH and when, high ÷ low, "low before high?" (did the high come AFTER the low —
 *   a pair someone could in principle have taken), minutes low → high, the best buy-low-then-sell-high
 *   IN TIME ORDER, the LTP and how old it is, how far the LTP sits above the low, plus the stock's own day
 *   low / high and their times, and one summary row per stock (its best capture of the day).
 *
 * SOURCE  data/blast-watch/min/<day>.jsonl.gz (blast-watch.js record()). gzip members appended one per
 *   minute; each line is either a header {keys, o, at} (keys = 'S:<SYM>' stock spot or
 *   '<SYM>|CE|<strike>|<expiry>') or a row {m, t, p, v, oi} aligned to the LATEST header (m = IST minute,
 *   t = epoch ms, p = last traded price, v = cumulative DAY volume, oi). A restart writes a fresh header
 *   (2026-10-09 has six, two of them stock-only) — rows are always read against the header above them,
 *   and a contract's state carries across headers, so a restart does not reset its low.
 *
 * THE PRINT RULE  a price counts only when the contract's day volume ROSE since that contract's previous
 *   snapshot (the first snapshot of the day counts when its day volume is above zero — a trade today).
 *   A carried LTP with no new volume is not a trade and can set neither a low nor a high. A snapshot with
 *   no volume field is not counted either (strict; the count of such snapshots is reported).
 *   Same rule as tools/opening-drive-forward.js isPrint(), without its price-change fallback.
 *
 * WHAT IT CANNOT SEE  these are one snapshot a minute, not ticks and not 1-minute bars: a low or a high
 *   made and reversed between two snapshots is missed, so the true range is wider than shown. The LTP is
 *   the last trade, not a bid/ask — on expiry day and the day before, stock-option spreads are 8-22%
 *   (docs/196), so a price on screen is not a price anyone could fill at.
 *
 * READ ONLY. No broker call, no order code, writes nothing. Today's file is read incrementally by byte
 * offset (only the new gzip members), a past day is read once and kept.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const IST = 5.5 * 3600e3;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const hm = (m) => (isNum(m) ? `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` : null);
const hmOf = (t) => { if (!isNum(t)) return null; const d = new Date(t + IST); return hm(d.getUTCHours() * 60 + d.getUTCMinutes()); };
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r1 = (v) => (isNum(v) ? Math.round(v * 10) / 10 : null);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const NOTES = [
  'Minute SNAPSHOTS, not ticks and not 1-minute bars: a low or high made and reversed between two snapshots is missed, so the real range is wider than shown.',
  'A price counts only when the contract\'s day volume rose since its previous snapshot. A carried price with no new volume cannot set a low or a high.',
  'LTP = the last snapshot at which the volume rose (the last trade seen), not a bid or ask. Age = minutes from that trade to the latest snapshot in the file.',
  'High ÷ low ignores order. "Low before high" and "Best capture" respect it: the low must come first, so only those are a pair someone could in principle have taken. Nobody times both ends — this is hindsight, a ceiling, not a P&L.',
  'Expiry day and the day before are flagged: stock-option spreads there are 8-22% (docs/196), so the multiples on those days are not fillable.',
  'ATM = the recorded strike nearest the stock\'s last traded price; the ladder is fixed when Blast Watch starts, so a stock that moved far can have ATM at the edge of its 7 strikes.',
];

/* ── NSE holidays (config/market-holidays.json — the one list the bot uses) ── */
function loadHolidays(file) {
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return new Set((j.holidays || []).map((h) => h.date)); }
  catch (_) { return new Set(); }
}
/** the trading session before `day` (weekends and listed holidays skipped) */
function prevSession(day, holidays) {
  let t = Date.parse(day + 'T00:00:00Z');
  for (let i = 0; i < 15; i++) {
    t -= 86400e3; const d = new Date(t), w = d.getUTCDay(), s = d.toISOString().slice(0, 10);
    if (w !== 0 && w !== 6 && !holidays.has(s)) return s;
  }
  return null;
}
function expiryFlag(day, expiry, holidays) {
  if (!expiry || !DAY_RE.test(expiry)) return null;
  if (day === expiry) return 'EXPIRY';
  if (day === prevSession(expiry, holidays)) return 'EXPIRY-1';
  return null;
}

function parseKey(k) {
  if (k.startsWith('S:')) return { sym: k.slice(2), stock: true };
  const [sym, type, ks, expiry] = k.split('|');
  const strike = Number(ks);
  if (!sym || (type !== 'CE' && type !== 'PE') || !isNum(strike)) return null;
  return { sym, type, strike, expiry: expiry || null, stock: false };
}

/* ── one contract's (or stock's) running state; every update is O(1) ── */
function newAcc(key) {
  return { key, snaps: 0, prints: 0, noVol: 0, prevV: null, lastT: null,
    low: null, lowT: null, lowM: null, high: null, highT: null, highM: null,
    lastP: null, lastPT: null, lastPM: null, vol: null, oi: null,
    runMin: null, runMinT: null, runMinM: null, best: null };
}
/** feed one snapshot; returns 'print' | 'stale' | 'novol' | 'skip' */
function feed(a, m, t, p, v, oi) {
  if (a.lastT !== null && isNum(t) && t <= a.lastT) return 'skip';      // duplicate / out of order
  if (isNum(t)) a.lastT = t;
  a.snaps++;
  if (isNum(oi)) a.oi = oi;
  const hasP = isNum(p) && p > 0;
  if (!isNum(v)) { a.noVol++; return 'novol'; }
  const prev = a.prevV;
  a.prevV = v; a.vol = v;
  const print = hasP && (prev === null ? v > 0 : v > prev);
  if (!print) return 'stale';
  a.prints++;
  a.lastP = p; a.lastPT = t; a.lastPM = m;
  if (a.low === null || p < a.low) { a.low = p; a.lowT = t; a.lowM = m; }
  if (a.high === null || p > a.high) { a.high = p; a.highT = t; a.highM = m; }
  /* best buy-low-then-sell-high in time order: sell at this print against the lowest print before it */
  if (a.runMin !== null && p > a.runMin) {
    const x = p / a.runMin;
    if (!a.best || x > a.best.x) a.best = { x, buy: a.runMin, buyT: a.runMinT, buyM: a.runMinM, sell: p, sellT: t, sellM: m };
  }
  if (a.runMin === null || p < a.runMin) { a.runMin = p; a.runMinT = t; a.runMinM = m; }
  return 'print';
}

/* ── one recorded day, read incrementally ── */
class DayBook {
  constructor(day, file) {
    this.day = day; this.file = file; this.off = 0; this.keys = null; this.acc = new Map(); this.open = new Map();
    this.headers = 0; this.rows = 0; this.bad = 0; this.firstT = null; this.lastT = null; this.lastM = null;
    this.prints = 0; this.stale = 0; this.noVol = 0; this.lastError = null; this.readAt = null; this.size = 0;
  }
  refresh(now = Date.now()) {
    let st; try { st = fs.statSync(this.file); } catch (e) { this.lastError = 'no recording for this day'; return this; }
    this.size = st.size;
    if (st.size > this.off) {
      let buf;
      try { const fd = fs.openSync(this.file, 'r'); buf = Buffer.alloc(st.size - this.off); fs.readSync(fd, buf, 0, buf.length, this.off); fs.closeSync(fd); }
      catch (e) { this.lastError = e.message; return this; }
      let text;
      /* a gzip member still being appended does not decompress yet; the offset is not advanced, so the
         same bytes are read again next time, once the member is whole */
      try { text = zlib.gunzipSync(buf).toString('utf8'); } catch (e) { this.lastError = 'partial gzip member (retried next read): ' + e.message; return this; }
      this.off = st.size; this.lastError = null;
      this.ingest(text);
    }
    this.readAt = now;
    return this;
  }
  ingest(text) {
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let x; try { x = JSON.parse(line); } catch (_) { this.bad++; continue; }
      if (Array.isArray(x.keys)) {
        this.headers++; this.keys = x.keys;
        x.keys.forEach((k, i) => { const o = Array.isArray(x.o) ? x.o[i] : null; if (isNum(o) && o > 0 && !this.open.has(k)) this.open.set(k, o); });
        continue;
      }
      if (!this.keys || !Array.isArray(x.p) || !isNum(x.m)) { this.bad++; continue; }
      this.rows++;
      if (isNum(x.t)) { if (this.firstT === null) this.firstT = x.t; if (this.lastT === null || x.t > this.lastT) { this.lastT = x.t; this.lastM = x.m; } }
      const V = Array.isArray(x.v) ? x.v : null, OI = Array.isArray(x.oi) ? x.oi : null;
      for (let j = 0; j < this.keys.length; j++) {
        const k = this.keys[j]; let a = this.acc.get(k);
        if (!a) { a = newAcc(k); this.acc.set(k, a); }
        const r = feed(a, x.m, x.t, x.p[j], V ? V[j] : null, OI ? OI[j] : null);
        if (r === 'print') this.prints++; else if (r === 'stale') this.stale++; else if (r === 'novol') this.noVol++;
      }
    }
  }
}

/* ── rows ── */
function contractRow(a, q, ctx) {
  const { day, asOfT, nearPct, holidays } = ctx;
  const traded = a.prints > 0;
  const x = traded && a.low > 0 ? a.high / a.low : null;
  const lowFirst = (traded && a.highT !== a.lowT) ? a.highT > a.lowT : null;
  const fromLowPct = traded ? ((a.lastP - a.low) / a.low) * 100 : null;
  const b = a.best;
  return {
    sym: q.sym, type: q.type, strike: q.strike, expiry: q.expiry, key: a.key,
    low: traded ? a.low : null, lowAt: traded ? a.lowT : null, lowHm: traded ? hm(a.lowM) : null,
    high: traded ? a.high : null, highAt: traded ? a.highT : null, highHm: traded ? hm(a.highM) : null,
    x: r2(x),
    /* null when the low and the high are the same print (a contract that traded at one price only) */
    lowFirst,
    lowToHighMin: lowFirst === true ? Math.round((a.highT - a.lowT) / 60000) : null,
    cap: b ? { x: r2(b.x), buy: b.buy, buyAt: b.buyT, buyHm: hm(b.buyM), sell: b.sell, sellAt: b.sellT, sellHm: hm(b.sellM),
      min: Math.round((b.sellT - b.buyT) / 60000) } : null,
    ltp: traded ? a.lastP : null, ltpAt: traded ? a.lastPT : null, ltpHm: traded ? hm(a.lastPM) : null,
    ageMin: traded && isNum(asOfT) ? Math.max(0, Math.round((asOfT - a.lastPT) / 60000)) : null,
    fromLowPct: r1(fromLowPct),
    nearLow: fromLowPct === null ? null : fromLowPct <= nearPct,
    prints: a.prints, snaps: a.snaps, vol: a.vol, oi: a.oi,
    expFlag: expiryFlag(day, q.expiry, holidays),
  };
}
function stockSpot(book, sym, asOfT) {
  const a = book.acc.get('S:' + sym);
  if (!a || !a.prints) return { ltp: null, ltpHm: null, ageMin: null, low: null, lowHm: null, lowAt: null, high: null, highHm: null, highAt: null, open: book.open.get('S:' + sym) || null, chgPct: null };
  const open = book.open.get('S:' + sym) || null;
  /* T18: the open is a traded price (the official open in 63 of 63 measured cases) that one snapshot a minute can
     miss → the stock's low/high include it, named lowFrom/highFrom 'open' at the 09:15 session open */
  const openAt = Date.parse(`${book.day}T09:15:00+05:30`);
  const lowOpen = isNum(open) && isNum(a.low) && open < a.low, highOpen = isNum(open) && isNum(a.high) && open > a.high;
  return { ltp: a.lastP, ltpHm: hm(a.lastPM), ageMin: isNum(asOfT) ? Math.max(0, Math.round((asOfT - a.lastPT) / 60000)) : null,
    low: lowOpen ? open : a.low, lowHm: lowOpen ? '09:15' : hm(a.lowM), lowAt: lowOpen ? openAt : a.lowT, lowFrom: lowOpen ? 'open' : 'snapshots',
    high: highOpen ? open : a.high, highHm: highOpen ? '09:15' : hm(a.highM), highAt: highOpen ? openAt : a.highT, highFrom: highOpen ? 'open' : 'snapshots',
    open, chgPct: open ? r2(((a.lastP - open) / open) * 100) : null };
}

/**
 * build(book, opts) → { ok, day, stocks, contracts, counts, … }
 * opts: sym (substring), side 'CE'|'PE', atm 0..3 (|offset| ≤ atm; null = every recorded strike),
 *       minX (high ÷ low ≥), near (LTP within near% of the day low; null = off), minLow (₹, low ≥),
 *       nearPct (what "near" means for the per-row flag, default 5)
 */
function build(book, opts = {}) {
  const holidays = opts.holidays || new Set();
  const nearPct = isNum(opts.nearPct) ? opts.nearPct : (isNum(opts.near) ? opts.near : 5);
  const asOfT = book.lastT;
  const ctx = { day: book.day, asOfT, nearPct, holidays };
  const per = new Map();                                                  // sym → [{a, q}]
  for (const [k, a] of book.acc) {
    const q = parseKey(k); if (!q || q.stock) continue;
    let l = per.get(q.sym); if (!l) { l = []; per.set(q.sym, l); } l.push({ a, q });
  }
  const symQ = String(opts.sym || '').trim().toUpperCase();
  const side = opts.side === 'CE' || opts.side === 'PE' ? opts.side : null;
  const atm = isNum(opts.atm) ? opts.atm : null;
  const minX = isNum(opts.minX) && opts.minX > 0 ? opts.minX : null;
  const near = isNum(opts.near) && opts.near >= 0 ? opts.near : null;
  const minLow = isNum(opts.minLow) && opts.minLow > 0 ? opts.minLow : null;

  const all = { stocks: 0, contracts: 0, traded: 0, neverTraded: 0, x2: 0, x2LowFirst: 0, x2HighFirst: 0, x5: 0, cap2: 0, nearLow: 0, expiryFlagged: 0 };
  const contracts = [], stocks = [];
  for (const sym of [...per.keys()].sort()) {
    const spot = stockSpot(book, sym, asOfT);
    const legs = per.get(sym);
    const strikes = [...new Set(legs.map((l) => l.q.strike))].sort((x, y) => x - y);
    let atmIdx = null;
    if (isNum(spot.ltp)) { let bd = Infinity; strikes.forEach((s, i) => { const d = Math.abs(s - spot.ltp); if (d < bd) { bd = d; atmIdx = i; } }); }
    all.stocks++;
    const rows = [];
    for (const { a, q } of legs) {
      const r = contractRow(a, q, ctx);
      r.off = atmIdx === null ? null : strikes.indexOf(q.strike) - atmIdx;
      all.contracts++;
      if (r.low === null) all.neverTraded++; else all.traded++;
      if (r.x !== null && r.x >= 2) { all.x2++; if (r.lowFirst === true) all.x2LowFirst++; else if (r.lowFirst === false) all.x2HighFirst++; }
      if (r.x !== null && r.x >= 5) all.x5++;
      if (r.cap && r.cap.x >= 2) all.cap2++;
      if (r.nearLow) all.nearLow++;
      if (r.expFlag) all.expiryFlagged++;
      rows.push(r);
    }
    if (symQ && !sym.includes(symQ)) continue;
    const kept = rows.filter((r) => (!side || r.type === side)
      && (atm === null || (r.off !== null && Math.abs(r.off) <= atm))
      && (minX === null || (r.x !== null && r.x >= minX))
      && (near === null || (r.fromLowPct !== null && r.fromLowPct <= near))
      && (minLow === null || (r.low !== null && r.low >= minLow)));
    contracts.push(...kept);
    const filtering = !!(side || atm !== null || minX !== null || near !== null || minLow !== null);
    if (filtering && !kept.length) continue;
    let best = null, maxX = null;
    for (const r of kept) {
      if (r.cap && (!best || r.cap.x > best.cap.x)) best = r;
      if (r.x !== null && (maxX === null || r.x > maxX.x)) maxX = r;
    }
    const expiry = legs[0] ? legs.map((l) => l.q.expiry).sort()[0] : null;
    stocks.push({
      sym, spot, expiry, expFlag: expiryFlag(book.day, expiry, holidays), atmStrike: atmIdx === null ? null : strikes[atmIdx],
      contracts: kept.length, traded: kept.filter((r) => r.low !== null).length,
      x2: kept.filter((r) => r.x !== null && r.x >= 2).length,
      x2LowFirst: kept.filter((r) => r.x !== null && r.x >= 2 && r.lowFirst === true).length,
      best: best ? { type: best.type, strike: best.strike, expiry: best.expiry, off: best.off, cap: best.cap, prints: best.prints } : null,
      capX: best ? best.cap.x : null,
      maxX: maxX ? { type: maxX.type, strike: maxX.strike, x: maxX.x, lowFirst: maxX.lowFirst } : null,
      maxXv: maxX ? maxX.x : null,
      nearLow: kept.filter((r) => r.nearLow).length,
    });
  }
  const shown = {
    stocks: stocks.length, contracts: contracts.length,
    x2: contracts.filter((r) => r.x !== null && r.x >= 2).length,
    x2LowFirst: contracts.filter((r) => r.x !== null && r.x >= 2 && r.lowFirst === true).length,
    cap2: contracts.filter((r) => r.cap && r.cap.x >= 2).length,
    nearLow: contracts.filter((r) => r.nearLow).length,
  };
  return {
    ok: true, day: book.day,
    recordedFrom: book.firstT, recordedTo: book.lastT, recordedToHm: hmOf(book.lastT),
    nearPct,
    filters: { sym: symQ || null, side, atm, minX, near, minLow },
    counts: { all, shown },
    reader: { headers: book.headers, rows: book.rows, bad: book.bad, prints: book.prints, staleSnapshots: book.stale, noVolumeSnapshots: book.noVol, bytes: book.off, lastError: book.lastError },
    stocks, contracts,
    notes: NOTES,
    source: 'data/blast-watch/min/' + book.day + '.jsonl.gz (Blast Watch, one snapshot a minute)',
    label: 'HINDSIGHT · minute snapshots · paper/research only',
    bars: 'sampled',                                              // T78: one last-price snapshot a minute, not trades
  };
}

/* ── the shared reader: today incremental, past days read once (two kept) ── */
class StockHL {
  constructor(deps = {}) {
    this.minDir = deps.minDir || (() => { const { dataPath } = require('./data-paths.js'); return path.join(dataPath('blast-watch', 'BLAST_WATCH_DIR'), 'min'); })();
    this.holidayFile = deps.holidayFile || path.join(__dirname, 'config', 'market-holidays.json');
    this.now = deps.now || Date.now;
    this.books = new Map();
    this._hol = null; this._holAt = 0;
  }
  holidays() {
    if (!this._hol || this.now() - this._holAt > 3600e3) { this._hol = loadHolidays(this.holidayFile); this._holAt = this.now(); }
    return this._hol;
  }
  days() {
    let f = []; try { f = fs.readdirSync(this.minDir); } catch (_) { return []; }
    return f.map((n) => (/^(\d{4}-\d{2}-\d{2})\.jsonl\.gz$/.exec(n) || [])[1]).filter(Boolean).sort().reverse();
  }
  book(day) {
    let b = this.books.get(day);
    const today = ymd(this.now());
    if (!b) {
      b = new DayBook(day, path.join(this.minDir, `${day}.jsonl.gz`));
      this.books.set(day, b);
      /* keep today plus the two most recently opened past days */
      const past = [...this.books.keys()].filter((d) => d !== today && d !== day);
      while (past.length > 1) this.books.delete(past.shift());
      b.refresh(this.now());
    } else if (day === today || b.size === 0 || b.lastError) {
      b.refresh(this.now());                                   // only today's file grows
    }
    this.books.delete(day); this.books.set(day, b);            // recency order
    return b;
  }
  build(day, opts = {}) {
    const b = this.book(day);
    if (!b.rows && !b.headers) return { ok: false, day, error: b.lastError || 'nothing recorded for this day', notes: NOTES };
    const out = build(b, { ...opts, holidays: this.holidays() });
    out.today = day === ymd(this.now());
    out.recorderAgeMin = isNum(b.lastT) ? Math.max(0, Math.round((this.now() - b.lastT) / 60000)) : null;
    return out;
  }
}

module.exports = { StockHL, DayBook, build, feed, newAcc, parseKey, expiryFlag, prevSession, NOTES, ymd };
