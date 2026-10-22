'use strict';
/**
 * ami-export.js — free (delayed) data for AmiBroker from what the bot ALREADY receives (owner 2026-10-15,
 * PROMPT-AMIBROKER-FREE-DATA.md, docs/AMIBROKER-FREE-DATA.md). Read-only: no order code, no broker call,
 * nothing new subscribed (the 5,000-per-connection rule), no second token or connection.
 *
 * PART A — intraday 1-minute, every 60 s in market hours (closed bars only):
 *   stocks + indices   the scanner's OFFICIAL Dhan REST minutes (ema-scanner/ws-bars routes, src 'rest'); they trail
 *                      the clock by the scanner sweep (measured 10-15: p50 ≈ 4 min, p90 ≈ 7 min). Equity ends 15:14
 *                      (vendor), indices at the last REST minute read (normally ≈ 15:15; 15:15-15:29 are only quote
 *                      samples, never exported).
 *   options            the WebSocket-trade 1-min bars ws-bars already writes (data/ema-scanner/ws-bars/<day>-1m.jsonl.gz:
 *                      the stock ATM ±3 ladders + index ATM ±10), OI per minute where collect-depth-oi-iv records it
 *                      (<day>-oi-iv-1m.jsonl.gz, A8 liquid-25 + index ladders). WS bars are NOT the official bars
 *                      (docs/258 §6: close differs on ≈ 10 % of option minutes) — said in every report.
 *   stock futures      the near-month FUTSTK the bot already streams (watchlist-fo subscribes them): 1-min bars built
 *                      here from the feed's 'tick' events through the scanner's CandleBuilder.wsTick (the same rules as
 *                      the option bars), OI = the last OI the feed held in that minute. Index futures are subscribed by
 *                      nobody → EOD only.
 *   → <outDir>/delta/<YYYYMMDD>/d-<seq>.csv (only the new rows of one pass, atomic, never rewritten),
 *     <outDir>/delta/latest.txt "YYYYMMDD,<seq>", and the whole day <outDir>/intraday-YYYYMMDD.csv (rebuilt atomically
 *     from the day's deltas every few passes and at the close).
 *
 * PART B — end of day from the public NSE / BSE bhavcopy (UDiFF FO + CM, BSE FO for SENSEX / BANKEX), after 18:30,
 *   retried until published (the FO file lands ≈ 18:50–19:40 IST): every stock, every future (NAME1!/2!/3!) and every
 *   traded option strike of every expiry → <outDir>/eod-YYYYMMDD.csv, listed in <outDir>/eod-index.txt.
 *   Index daily bars (not in the bhavcopy) are added from NSE ind_close_all (posted late evening) or, the next
 *   morning, from the scanner's warm daily cache (0 calls).
 *
 * Tickers (owner's AmiBroker format, built ONLY from today's contract list — the Dhan master / the day's bhavcopy):
 *   stock RELIANCE · index NIFTY · option SYMBOL+YYMMDD+C|P+strike (ASHOKLEY260929C112.5, M&M261027P3200)
 *   · future SYMBOL1! (near) / 2! / 3!, ranked among the futures expiring AFTER the day: on its expiry day a contract
 *   is no longer NAME1! — NAME1! is already the next month (owner rule 2026-10-15).
 *   NIFTYFPI (not an NSE F&O index) and any name in config excludeUnderlyings are never written.
 *
 * Missing value → empty field, never 0 (inside AmiBroker an empty Volume / OpenInt is stored as 0 — said in the doc).
 * Volume and OpenInt are in UNITS (shares) everywhere: NSE bhavcopy volume is in contracts → × NewBrdLotQty; the unit
 * of each bhavcopy file is CHECKED from TtlTrfVal before use (unknown → empty).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const SW = require('./safe-write');
const { dataDir } = require('./data-paths');

const ROOT = __dirname;
const CONFIG_FILE = process.env.AMI_EXPORT_CONFIG || path.join(ROOT, 'config', 'ami-export.json');
const IST_MS = 330 * 60e3;
const MIN = 60e3;
const OPEN_MIN = 555;          // 09:15
const CLOSE_MIN = 930;         // 15:30 (the last minute bar starts 15:29)
const EQUITY_END_MIN = 915;    // Dhan equity REST ends at 15:14 (dhan-history.js header)
const SESSION_MINUTES = CLOSE_MIN - OPEN_MIN;   // 375

const HEADER_INTRADAY = 'Ticker,Date,Time,Open,High,Low,Close,Volume,OpenInt';
const HEADER_EOD = 'Ticker,Date,Open,High,Low,Close,Volume,OpenInt';
const INDEX_NAMES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTYNXT50', 'SENSEX', 'BANKEX'];
const BSE_INDEX = new Set(['SENSEX', 'BANKEX', 'SENSEX50']);

const DEFAULTS = {
  enabled: true,
  outDir: null,                         // null → <home>/Documents/ami_export/feed
  intervalSec: 60,                      // part A pass in market hours
  offHoursIntervalSec: 600,             // after the close, same trading day (late REST minutes, e.g. after a restart)
  dayFileEveryPasses: 10,               // rebuild intraday-YYYYMMDD.csv every N passes with new rows (and at the close)
  optionLagSec: 150,                    // an option minute waits this long after its end so its OI line is in too
  underlyings: true, options: true, futures: true,
  excludeUnderlyings: ['NIFTYFPI'],
  deltaKeepDays: 7,                     // own delta folders older than this are removed
  eod: {
    enabled: true, from: '18:30', until: '23:50', retryMin: 15,
    morningFrom: '08:00', morningUntil: '09:10',
    cmSeries: ['EQ', 'BE', 'BZ', 'SM', 'ST'],
    bse: true, keepRawDays: 10, pauseMs: 1100, timeoutMs: 60000,
  },
};

/* ── config ─────────────────────────────────────────────────────────────────────────────────── */
function loadConfig(file = CONFIG_FILE) {
  let user = {};
  if (fs.existsSync(file)) user = SW.readJsonSync(file);
  const c = { ...DEFAULTS, ...user, eod: { ...DEFAULTS.eod, ...(user.eod || {}) } };
  c.outDir = process.env.AMI_EXPORT_DIR || c.outDir || path.join(os.homedir(), 'Documents', 'ami_export', 'feed');
  return c;
}

/* ── IST helpers ────────────────────────────────────────────────────────────────────────────── */
const istIso = (ms) => new Date(ms + IST_MS).toISOString();
const istDay = (ms) => istIso(ms).slice(0, 10);
const istMinOfDay = (ms) => { const s = istIso(ms); return Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16)); };
const istMs = (day, minOfDay) => Date.parse(day + 'T00:00:00Z') - IST_MS + minOfDay * MIN;
const compact = (day) => String(day).replace(/-/g, '');
const hhmmToMin = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

/* ── tickers ────────────────────────────────────────────────────────────────────────────────── */
const TICKER_RE = /^[A-Z0-9][A-Z0-9&\-.!]{0,47}$/;
function strikeStr(k) {
  const n = Number(k);
  if (!Number.isFinite(n) || n <= 0) return null;
  return String(Number(n.toFixed(4)));                 // 112.50 → "112.5", 24850.00 → "24850"
}
function yymmdd(iso) { return /^\d{4}-\d{2}-\d{2}$/.test(String(iso)) ? iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10) : null; }
function normSym(s) { return String(s || '').trim().toUpperCase(); }
function excluded(sym, cfg = DEFAULTS) { return (cfg.excludeUnderlyings || []).map(normSym).includes(normSym(sym)); }
function optType(t) {
  const u = String(t || '').toUpperCase();
  return u === 'CE' || u === 'C' || u === 'CALL' ? 'C' : u === 'PE' || u === 'P' || u === 'PUT' ? 'P' : null;
}
/** SYMBOL + YYMMDD + C|P + strike, or null when any part is missing or the name is not a valid ticker */
function optTicker(sym, expiry, type, strike, cfg = DEFAULTS) {
  const u = normSym(sym), e = yymmdd(expiry), t = optType(type), k = strikeStr(strike);
  if (!u || !e || !t || !k || excluded(u, cfg)) return null;
  const tk = `${u}${e}${t}${k}`;
  return TICKER_RE.test(tk) ? tk : null;
}
/**
 * Rank of a futures contract for the continuous names: among the listed expiries of that underlying that are AFTER
 * `day` (strictly), ascending → 1 = NAME1!. On its own expiry day a contract has no rank (null): the roll to the next
 * month happens ON the expiry day (owner rule 2026-10-15).
 */
function futRank(expiries, expiry, day) {
  const live = [...new Set((expiries || []).filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e) && e > day))].sort();
  const i = live.indexOf(expiry);
  return i < 0 ? null : i + 1;
}
function futTicker(sym, rank, cfg = DEFAULTS) {
  const u = normSym(sym);
  if (!u || excluded(u, cfg) || !(rank >= 1 && rank <= 3)) return null;
  const tk = `${u}${rank}!`;
  return TICKER_RE.test(tk) ? tk : null;
}
function spotTicker(sym, cfg = DEFAULTS) {
  const u = normSym(sym);
  return u && !excluded(u, cfg) && TICKER_RE.test(u) ? u : null;
}

/* ── CSV ────────────────────────────────────────────────────────────────────────────────────── */
/** a number for the CSV: up to 4 decimals, trailing zeros dropped; missing → '' (never 0) */
function num(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  return Number.isFinite(n) ? String(Number(n.toFixed(4))) : '';
}
const pricesOk = (o, h, l, c) => [o, h, l, c].every((x) => x !== null && x !== undefined && x !== '' && Number.isFinite(Number(x)) && Number(x) > 0);
/** one intraday row; t = the minute START (epoch ms) written as IST date + time (AmiBroker start-of-interval stamping) */
function intradayLine(ticker, t, o, h, l, c, v, oi) {
  if (!ticker || !Number.isFinite(t) || !pricesOk(o, h, l, c)) return null;
  const s = istIso(t);
  return `${ticker},${s.slice(0, 10)},${s.slice(11, 19)},${num(o)},${num(h)},${num(l)},${num(c)},${num(v)},${num(oi)}`;
}
function eodLine(ticker, day, o, h, l, c, v, oi) {
  if (!ticker || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !pricesOk(o, h, l, c)) return null;
  return `${ticker},${day},${num(o)},${num(h)},${num(l)},${num(c)},${num(v)},${num(oi)}`;
}
/** split one CSV line; handles "quoted, fields" (bhavcopy names) */
function splitCsv(line) {
  if (line.indexOf('"') < 0) return line.split(',');
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
    else if (ch === ',' && !q) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}
/** header-indexed rows of a CSV text: [{ Col: value }] (BOM and CRLF tolerated) */
function parseCsv(text) {
  const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const h = splitCsv(lines[0]).map((x) => x.trim());
  return lines.slice(1).map((l) => { const c = splitCsv(l); const o = {}; h.forEach((k, i) => { o[k] = c[i] === undefined ? '' : c[i].trim(); }); return o; });
}
const f = (x) => { if (x === null || x === undefined || String(x).trim() === '') return null; const n = Number(x); return Number.isFinite(n) ? n : null; };

/* ── PART B: end of day from the bhavcopy ───────────────────────────────────────────────────── */
/**
 * The unit of TtlTradgVol in one bhavcopy, CHECKED from the traded value: for traded rows, TtlTrfVal ÷ (vol × price)
 * ≈ 1 → 'units'; TtlTrfVal ÷ (vol × lot × price) ≈ 1 → 'contracts'. price = strike + premium for options, the
 * close for futures and shares. The median over up to 400 traded rows decides; otherwise 'unknown'.
 */
function volumeUnit(rows) {
  const r1 = [], r2 = [];
  for (const r of rows) {
    const v = f(r.TtlTradgVol), tv = f(r.TtlTrfVal), lot = f(r.NewBrdLotQty), c = f(r.ClsPric), k = f(r.StrkPric);
    if (!(v > 0) || !(tv > 0) || !(c > 0)) continue;
    const tp = String(r.FinInstrmTp || '').toUpperCase();
    const px = (tp === 'IDO' || tp === 'STO') ? (k > 0 ? k + c : null) : c;
    if (!(px > 0)) continue;
    r1.push(tv / (v * px));
    if (lot > 0) r2.push(tv / (v * lot * px));
    if (r1.length >= 400) break;
  }
  const med = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const m1 = med(r1), m2 = med(r2);
  if (m2 !== null && Math.abs(m2 - 1) < 0.1) return { unit: 'contracts', median: +m2.toFixed(4), n: r2.length };
  if (m1 !== null && Math.abs(m1 - 1) < 0.1) return { unit: 'units', median: +m1.toFixed(4), n: r1.length };
  return { unit: 'unknown', median: m1 === null ? null : +m1.toFixed(4), n: r1.length };
}

/**
 * EOD rows of one day from UDiFF FO / CM (NSE) and BSE FO texts (any may be null).
 * → { rows: [{ ticker, kind, underlying, expiry, type, strike, o, h, l, c, v, oi, src }], counts, skipped, units }
 *   kind: STOCK | OPTION | FUTURE | INDEX. Untraded contracts (volume 0 or a missing price) are skipped, never
 *   written with an invented price.
 */
function eodFromBhav({ day, fo = null, cm = null, bse = null, indexRows = [] }, cfg = DEFAULTS) {
  const out = []; const skipped = { untraded: 0, excluded: 0, badTicker: 0, otherSeries: 0, bseStock: 0, beyond3rdFuture: 0, rolledOnExpiryDay: 0, otherDay: 0 };
  const units = {};
  const seen = new Set();
  const push = (r) => { if (seen.has(r.ticker)) return false; seen.add(r.ticker); out.push(r); return true; };
  const derivatives = (rows, src) => {
    const vu = volumeUnit(rows); units[src] = vu;
    const futExp = new Map();                                  // underlying → futures expiries listed in THIS file
    for (const r of rows) {
      const tp = String(r.FinInstrmTp || '').toUpperCase();
      if (tp === 'IDF' || tp === 'STF') { const u = normSym(r.TckrSymb); if (!futExp.has(u)) futExp.set(u, []); futExp.get(u).push(r.XpryDt); }
    }
    for (const r of rows) {
      const tp = String(r.FinInstrmTp || '').toUpperCase();
      if (!['IDO', 'STO', 'IDF', 'STF'].includes(tp)) continue;
      if (r.TradDt && r.TradDt !== day) { skipped.otherDay++; continue; }
      const u = normSym(r.TckrSymb);
      if (src === 'bse' && (tp === 'STO' || tp === 'STF' || !BSE_INDEX.has(u))) { skipped.bseStock++; continue; }   // BSE stock F&O would collide with NSE names
      if (excluded(u, cfg)) { skipped.excluded++; continue; }
      const o = f(r.OpnPric), h = f(r.HghPric), l = f(r.LwPric), c = f(r.ClsPric), vol = f(r.TtlTradgVol), lot = f(r.NewBrdLotQty);
      if (!(vol > 0) || !pricesOk(o, h, l, c)) { skipped.untraded++; continue; }
      const v = vu.unit === 'units' ? vol : vu.unit === 'contracts' && lot > 0 ? vol * lot : null;
      const oi = f(r.OpnIntrst);
      let ticker, kind, rank = null;
      if (tp === 'IDO' || tp === 'STO') { ticker = optTicker(u, r.XpryDt, r.OptnTp, r.StrkPric, cfg); kind = 'OPTION'; }
      else {
        rank = futRank(futExp.get(u), r.XpryDt, day); kind = 'FUTURE';
        if (rank === null) { skipped.rolledOnExpiryDay++; continue; }      // expires today: NAME1! is already the next month
        ticker = futTicker(u, rank, cfg);
        if (!ticker) { skipped.beyond3rdFuture++; continue; }
      }
      if (!ticker) { skipped.badTicker++; continue; }
      push({ ticker, kind, underlying: u, expiry: r.XpryDt, type: kind === 'OPTION' ? optType(r.OptnTp) : null, strike: kind === 'OPTION' ? f(r.StrkPric) : null, rank, o, h, l, c, v, oi, src });
    }
  };
  if (fo) derivatives(fo, 'nse-fo');
  if (bse) derivatives(bse, 'bse-fo');
  if (cm) {
    const series = (cfg.eod && cfg.eod.cmSeries) || DEFAULTS.eod.cmSeries;
    const sorted = cm.slice().sort((a, b) => (a.SctySrs === 'EQ' ? 0 : 1) - (b.SctySrs === 'EQ' ? 0 : 1));   // EQ wins a name clash
    units['nse-cm'] = { unit: 'units', median: null, n: null, note: 'CM TtlTradgVol is shares' };
    for (const r of sorted) {
      if (String(r.FinInstrmTp || 'STK').toUpperCase() !== 'STK' || !series.includes(String(r.SctySrs || '').toUpperCase())) { skipped.otherSeries++; continue; }
      if (r.TradDt && r.TradDt !== day) { skipped.otherDay++; continue; }
      const t = spotTicker(r.TckrSymb, cfg);
      const o = f(r.OpnPric), h = f(r.HghPric), l = f(r.LwPric), c = f(r.ClsPric), v = f(r.TtlTradgVol);
      if (!t) { skipped.badTicker++; continue; }
      if (!(v > 0) || !pricesOk(o, h, l, c)) { skipped.untraded++; continue; }
      push({ ticker: t, kind: 'STOCK', underlying: t, expiry: null, type: null, strike: null, rank: null, o, h, l, c, v, oi: null, src: 'nse-cm' });
    }
  }
  for (const r of indexRows || []) {
    const t = spotTicker(r.ticker, cfg);
    if (t && pricesOk(r.o, r.h, r.l, r.c)) push({ ticker: t, kind: 'INDEX', underlying: t, expiry: null, type: null, strike: null, rank: null, o: r.o, h: r.h, l: r.l, c: r.c, v: null, oi: null, src: r.src || 'index' });
  }
  const counts = {};
  for (const r of out) counts[r.kind] = (counts[r.kind] || 0) + 1;
  return { rows: out, counts, skipped, units };
}
function eodCsv(day, rows) {
  const lines = [HEADER_EOD];
  for (const r of rows) { const l = eodLine(r.ticker, day, r.o, r.h, r.l, r.c, r.v, r.oi); if (l) lines.push(l); }
  return lines.join('\r\n') + '\r\n';
}

/** NSE ind_close_all_DDMMYYYY.csv → index daily rows for the four NSE indices (+ NIFTYNXT50) */
const IND_CLOSE_NAMES = { 'Nifty 50': 'NIFTY', 'Nifty Bank': 'BANKNIFTY', 'Nifty Financial Services': 'FINNIFTY', 'Nifty Midcap Select': 'MIDCPNIFTY', 'Nifty Next 50': 'NIFTYNXT50' };
function indexRowsFromIndClose(text, day) {
  const out = []; const seen = new Set();
  for (const r of parseCsv(text)) {
    const t = IND_CLOSE_NAMES[String(r['Index Name'] || '').trim()];
    if (!t || seen.has(t)) continue;
    const d = String(r['Index Date'] || '').trim();
    const iso = /^\d{2}-\d{2}-\d{4}$/.test(d) ? `${d.slice(6, 10)}-${d.slice(3, 5)}-${d.slice(0, 2)}` : null;
    if (iso !== day) continue;
    const o = f(r['Open Index Value']), h = f(r['High Index Value']), l = f(r['Low Index Value']), c = f(r['Closing Index Value']);
    if (!pricesOk(o, h, l, c)) continue;
    seen.add(t); out.push({ ticker: t, o, h, l, c, src: 'nse-ind_close_all' });
  }
  return out;
}
/** the scanner's warm daily cache (Dhan daily bars, read at the morning warm-up, 0 calls) → rows of `day` */
function indexRowsFromWarm(day, warmDir = dataDir('ema-scanner/warm', 'AMI_EXPORT_WARM_DIR'), names = INDEX_NAMES) {
  const out = [];
  for (const n of names) {
    const file = path.join(warmDir, `${n}.daily.json`);
    if (!fs.existsSync(file)) continue;
    const j = SW.readJsonSync(file, { fallback: null });
    const r = j && Array.isArray(j.rows) ? j.rows.find((x) => x && x.day === day) : null;
    if (r && pricesOk(r.open, r.high, r.low, r.close)) out.push({ ticker: n, o: r.open, h: r.high, l: r.low, c: r.close, src: 'dhan-daily (scanner warm cache)' });
  }
  return out;
}

/* ── public downloads (free files, no login) ────────────────────────────────────────────────── */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const SOURCES = {
  fo: { url: (d) => `https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_${compact(d)}_F_0000.csv.zip`, file: (d) => `BhavCopy_NSE_FO_0_0_0_${compact(d)}_F_0000.csv.zip`, zip: true, referer: 'https://www.nseindia.com/' },
  cm: { url: (d) => `https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_${compact(d)}_F_0000.csv.zip`, file: (d) => `BhavCopy_NSE_CM_0_0_0_${compact(d)}_F_0000.csv.zip`, zip: true, referer: 'https://www.nseindia.com/' },
  bse: { url: (d) => `https://www.bseindia.com/download/BhavCopy/Derivative/BhavCopy_BSE_FO_0_0_0_${compact(d)}_F_0000.CSV`, file: (d) => `BhavCopy_BSE_FO_0_0_0_${compact(d)}_F_0000.CSV`, zip: false, referer: 'https://www.bseindia.com/' },
  idx: { url: (d) => `https://nsearchives.nseindia.com/content/indices/ind_close_all_${d.slice(8, 10)}${d.slice(5, 7)}${d.slice(0, 4)}.csv`, file: (d) => `ind_close_all_${d.slice(8, 10)}${d.slice(5, 7)}${d.slice(0, 4)}.csv`, zip: false, referer: 'https://www.nseindia.com/' },
};
function unzipFirst(buf) { return require('./expiry-roll').unzipFirst(buf); }
/** S3's raw lake (read only): the same published FO zip, when S3 already holds it — no second download */
function lakeFile(kind, day) {
  if (kind !== 'fo' && kind !== 'cm') return null;
  const p = path.join(process.env.AMI_EXPORT_LAKE_DIR || path.join(ROOT, 'data-s3', 'lake', 'raw'), kind, day.slice(0, 4), SOURCES[kind].file(day));
  return fs.existsSync(p) ? p : null;
}

class BhavStore {
  constructor({ dir = dataDir('ami-export/bhav', 'AMI_EXPORT_BHAV_DIR'), fetchFn = null, cfg = DEFAULTS, log = null } = {}) {
    this.dir = dir; this.cfg = cfg; this.log = log || ((m) => console.log(`[ami-export] ${m}`));
    this.fetchFn = fetchFn || ((url, o) => fetch(url, o));
    this.lastNetAt = 0; this.stats = { requests: 0, hits: 0, notYet: 0, errors: 0 };
  }
  pathOf(kind, day) { return path.join(this.dir, SOURCES[kind].file(day)); }
  /** → { text, from: 'disk'|'lake'|'net' } or { text: null, status, why } — a 404 is NOT_YET_PUBLISHED, never an empty file */
  async get(kind, day, { network = true } = {}) {
    const S = SOURCES[kind];
    const own = this.pathOf(kind, day);
    const decode = (buf) => (S.zip ? unzipFirst(buf) : buf).toString('utf8');
    if (fs.existsSync(own)) { this.stats.hits++; return { text: decode(fs.readFileSync(own)), from: 'disk', file: own }; }
    const lk = lakeFile(kind, day);
    if (lk) { this.stats.hits++; return { text: decode(fs.readFileSync(lk)), from: 'lake', file: lk }; }
    if (!network) return { text: null, status: null, why: 'not on disk and network not allowed' };
    const gap = (this.cfg.eod && this.cfg.eod.pauseMs) || 1100;
    const wait = this.lastNetAt + gap - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.lastNetAt = Date.now(); this.stats.requests++;
    let res;
    try {
      res = await this.fetchFn(S.url(day), { headers: { 'User-Agent': UA, Referer: S.referer, Accept: '*/*' }, signal: AbortSignal.timeout((this.cfg.eod && this.cfg.eod.timeoutMs) || 60000) });
    } catch (e) { this.stats.errors++; return { text: null, status: 0, why: `network: ${String(e.message || e).slice(0, 120)}` }; }
    if (res.status === 404) { this.stats.notYet++; return { text: null, status: 404, why: 'NOT_YET_PUBLISHED (HTTP 404)' }; }
    if (!res.ok) { this.stats.errors++; return { text: null, status: res.status, why: `HTTP ${res.status}` }; }
    const buf = Buffer.from(await res.arrayBuffer());
    let text;
    try { text = decode(buf); } catch (e) { this.stats.errors++; return { text: null, status: res.status, why: `undecodable (${String(e.message || e).slice(0, 80)})` }; }
    if (!text || text.split(/\r?\n/).filter((l) => l.trim()).length < 2) { this.stats.errors++; return { text: null, status: res.status, why: 'empty file' }; }
    fs.mkdirSync(this.dir, { recursive: true });
    SW.writeFileAtomicSync(own, buf);
    return { text, from: 'net', file: own };
  }
  /** own raw files older than keepRawDays are removed (own cache only) */
  prune(today, keepDays = (this.cfg.eod && this.cfg.eod.keepRawDays) || 10) {
    if (!fs.existsSync(this.dir)) return 0;
    const cut = compact(new Date(Date.parse(today + 'T00:00:00Z') - keepDays * 86400e3).toISOString().slice(0, 10));
    let n = 0;
    for (const name of fs.readdirSync(this.dir)) {
      const m = /_(\d{8})_F_0000|ind_close_all_(\d{2})(\d{2})(\d{4})/.exec(name);
      const d = m ? (m[1] || `${m[4]}${m[3]}${m[2]}`) : null;
      if (d && d < cut) { fs.unlinkSync(path.join(this.dir, name)); n++; }
    }
    return n;
  }
}

/* ── atomic file helpers (the AmiBroker folder) ─────────────────────────────────────────────── */
function writeAtomic(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); SW.writeFileAtomicSync(file, text, { fsync: false }); }

/**
 * eod-index.txt: one line "YYYYMMDD,<rev>" per EOD file (newest last, at most 60) — the AFL imports a day again only
 * when its rev changes (e.g. the next morning's index rows).
 */
function bumpEodIndex(outDir, day, rev) {
  const file = path.join(outDir, 'eod-index.txt');
  const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => /^\d{8},\d+$/.test(l)) : [];
  const keep = have.filter((l) => !l.startsWith(compact(day) + ',')).concat(`${compact(day)},${rev}`).sort().slice(-60);
  writeAtomic(file, keep.join('\r\n') + '\r\n');
}

/**
 * Run the EOD export of one day: bhavcopy FO + CM (+ BSE FO) + index rows → <outDir>/eod-YYYYMMDD.csv.
 * Returns { ok, status: DONE | PARTIAL | NOT_YET_PUBLISHED | ERROR, ... }. DONE needs FO and CM; BSE and index rows
 * are best-effort and recorded (a missing part is named, never silently empty).
 */
async function runEod(day, { cfg = loadConfig(), store = null, network = true, indexRows = null, now = Date.now() } = {}) {
  const S = store || new BhavStore({ cfg });
  const got = {};
  for (const k of ['fo', 'cm'].concat(cfg.eod.bse ? ['bse'] : [])) got[k] = await S.get(k, day, { network });
  let idx = indexRows;
  if (!idx) {
    const ic = await S.get('idx', day, { network });
    idx = ic.text ? indexRowsFromIndClose(ic.text, day) : [];
    got.idx = { from: ic.from || null, why: ic.why || null, rows: idx.length };
    const warm = indexRowsFromWarm(day).filter((r) => !idx.some((x) => x.ticker === r.ticker));
    idx = idx.concat(warm);
    got.warm = { rows: warm.length };
  }
  if (!got.fo.text || !got.cm.text) {
    const why = ['fo', 'cm'].filter((k) => !got[k].text).map((k) => `${k}: ${got[k].why}`).join('; ');
    const notYet = ['fo', 'cm'].every((k) => got[k].text || got[k].status === 404);
    return { ok: false, day, status: notYet ? 'NOT_YET_PUBLISHED' : 'ERROR', why, at: new Date(now).toISOString() };
  }
  const E = eodFromBhav({ day, fo: parseCsv(got.fo.text), cm: parseCsv(got.cm.text), bse: got.bse && got.bse.text ? parseCsv(got.bse.text) : null, indexRows: idx }, cfg);
  const file = path.join(cfg.outDir, `eod-${compact(day)}.csv`);
  writeAtomic(file, eodCsv(day, E.rows));
  const indices = E.rows.filter((r) => r.kind === 'INDEX').map((r) => r.ticker);
  const rev = Math.floor(now / 1000);
  bumpEodIndex(cfg.outDir, day, rev);
  return {
    ok: true, day, status: cfg.eod.bse && !(got.bse && got.bse.text) ? 'PARTIAL' : 'DONE', file, rev, rows: E.rows.length, counts: E.counts, skipped: E.skipped, units: E.units,
    sources: Object.fromEntries(Object.entries(got).map(([k, g]) => [k, g && g.text !== undefined ? { from: g.from || null, why: g.why || null } : g])),
    indices, indicesMissing: INDEX_NAMES.filter((n) => !indices.includes(n)), at: new Date(now).toISOString(),
  };
}

/* ── PART A: intraday sources ───────────────────────────────────────────────────────────────── */
/** read the NEW complete gzip members of an appended .jsonl.gz since `offset` → { lines, offset } (a member still being
    written is left for the next pass; a damaged member is skipped and counted) */
function readNewGzMembers(file, offset) {
  if (!fs.existsSync(file)) return { lines: [], offset: 0, missing: true };
  const size = fs.statSync(file).size;
  if (size < offset) offset = 0;                                     // a new file under the same name
  if (size === offset) return { lines: [], offset };
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(size - offset);
  try { fs.readSync(fd, buf, 0, buf.length, offset); } finally { fs.closeSync(fd); }
  try { return { lines: zlib.gunzipSync(buf).toString('utf8').split('\n').filter(Boolean), offset: size }; }
  catch (e) {
    /* the last member is still being written (or the file ends torn): the longest prefix that decodes ends at a member
       boundary and holds every complete member. Candidate ends = the gzip header bytes (1f 8b 08) after the first one;
       a candidate inside compressed data simply fails to decode and the next shorter one is tried. */
    const ends = [];
    for (let i = 1; i < buf.length - 2; i++) if (buf[i] === 0x1f && buf[i + 1] === 0x8b && buf[i + 2] === 0x08) ends.push(i);
    for (let j = ends.length - 1; j >= 0; j--) {
      let text = null;
      try { text = zlib.gunzipSync(buf.subarray(0, ends[j])).toString('utf8'); } catch (e2) { text = null; }   // not a member boundary: try a shorter prefix
      if (text !== null) return { lines: text.split('\n').filter(Boolean), offset: offset + ends[j], partial: true };
    }
    return { lines: [], offset, partial: true, error: String(e.message || e).slice(0, 120) };
  }
}

function skipToNextMember(file, offset) {
  const size = fs.statSync(file).size; const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(Math.max(0, size - offset));
  try { fs.readSync(fd, buf, 0, buf.length, offset); } finally { fs.closeSync(fd); }
  for (let i = 1; i < buf.length - 2; i++) if (buf[i] === 0x1f && buf[i + 1] === 0x8b && buf[i + 2] === 0x08) return offset + i;
  return offset;
}

/**
 * Options: the ws-bars FINAL 1-min file + the OI minute file of the day, read incrementally. A minute is released
 * once now ≥ its end + optionLagSec (both files are written ≈ 2 s after the minute; the lag also waits for catch-up
 * lines). Index keys carry no expiry (NIFTY|CE|22100): it comes from ws-bars' live meta, else alerts-prob's index
 * expiry, and the contract must be listed in the Dhan master for that expiry — otherwise it is not written.
 */
class OptionSource {
  constructor({ dir = dataDir('ema-scanner/ws-bars', 'AMI_EXPORT_WSBARS_DIR'), cfg = DEFAULTS, metaFn = null, expiryFn = null, listedFn = null } = {}) {
    this.dir = dir; this.cfg = cfg;
    this.metaFn = metaFn || defaultMeta; this.expiryFn = expiryFn || defaultIndexExpiry; this.listedFn = listedFn || defaultListed;
    this.reset(null);
  }
  reset(day) {
    this.day = day; this.offBars = 0; this.offOi = 0; this.stuck = 0;
    this.pending = new Map();            // `${key}@${t}` → { key, t, bar }
    this.oi = new Map();                 // `${key}@${t}` → oiClose
    this.expCache = new Map();
    this.stats = { lines: 0, oiLines: 0, released: 0, notListed: 0, noExpiry: 0, badTicker: 0, damaged: 0 };
  }
  state() { return { offBars: this.offBars, offOi: this.offOi, pending: this.pending.size, stuck: this.stuck }; }
  _ingest() {
    const b = readNewGzMembers(path.join(this.dir, `${this.day}-1m.jsonl.gz`), this.offBars);
    /* a damaged member in the middle would hold the offset forever: after 5 passes with no progress, jump to the next
       member header and count it */
    if (b.partial && b.offset === this.offBars && !b.lines.length) { if (++this.stuck >= 5) { this.offBars = skipToNextMember(path.join(this.dir, `${this.day}-1m.jsonl.gz`), this.offBars); this.stats.damaged++; this.stuck = 0; } }
    else { this.offBars = b.offset; this.stuck = 0; }
    for (const line of b.lines) {
      let j; try { j = JSON.parse(line); } catch (e) { this.stats.damaged++; continue; }
      if (!j || j.tf !== 1 || !Number.isFinite(j.t) || !j.bars) continue;
      this.stats.lines++;
      for (const [k, a] of Object.entries(j.bars)) this.pending.set(`${k}@${j.t}`, { key: k, t: j.t, bar: a });
    }
    const o = readNewGzMembers(path.join(this.dir, `${this.day}-oi-iv-1m.jsonl.gz`), this.offOi);
    this.offOi = o.offset;
    for (const line of o.lines) {
      let j; try { j = JSON.parse(line); } catch (e) { this.stats.damaged++; continue; }
      if (!j || !Number.isFinite(j.t) || !j.oi) continue;
      this.stats.oiLines++;
      for (const [k, a] of Object.entries(j.oi)) if (Array.isArray(a) && Number.isFinite(a[1])) this.oi.set(`${k}@${j.t}`, a[1]);
    }
  }
  /** key → { sym, type, strike, expiry } (expiry resolved for index keys) or null */
  parse(key) {
    const p = String(key).split('|');
    if (p.length < 3) return null;
    const sym = normSym(p[0]), type = p[1], strike = Number(p[2]);
    let expiry = p[3] || null;
    if (!expiry) {
      const meta = this.metaFn(key);
      expiry = (meta && meta.expiry) || null;
      if (!expiry) {
        if (!this.expCache.has(sym)) this.expCache.set(sym, this.expiryFn(sym, this.day));
        expiry = this.expCache.get(sym);
      }
    }
    return expiry ? { sym, type, strike, expiry } : { sym, type, strike, expiry: null };
  }
  /** released bars → [{ ticker, t, o, h, l, c, v, oi }] */
  take(day, now) {
    if (day !== this.day) this.reset(day);
    this._ingest();
    const out = []; const lag = (this.cfg.optionLagSec === undefined || this.cfg.optionLagSec === null ? 150 : this.cfg.optionLagSec) * 1000;
    for (const [id, p] of this.pending) {
      if (now < p.t + MIN + lag) continue;
      this.pending.delete(id);
      const x = this.parse(p.key);
      if (!x || !x.expiry) { this.stats.noExpiry++; continue; }
      if (!this.listedFn(x.sym, x.expiry, x.type, x.strike)) { this.stats.notListed++; continue; }
      const ticker = optTicker(x.sym, x.expiry, x.type, x.strike, this.cfg);
      if (!ticker) { this.stats.badTicker++; continue; }
      const a = p.bar;
      const oi = this.oi.has(id) ? this.oi.get(id) : null;
      out.push({ ticker, t: p.t, o: a[0], h: a[1], l: a[2], c: a[3], v: a[4] === undefined ? null : a[4], oi });
      this.stats.released++;
    }
    /* OI minutes older than any pending bar can go */
    if (this.oi.size > 200000) { const cut = now - 3 * 3600e3; for (const k of this.oi.keys()) if (Number(k.split('@')[1]) < cut) this.oi.delete(k); }
    return out;
  }
}
function defaultMeta(key) {
  try { const W = require('./ema-scanner/ws-bars').peek(); const o = W && W.opts && W.opts.get(key); return o ? o.meta : null; }
  catch (e) { warnOnce('ws-bars meta', e); return null; }
}
function defaultIndexExpiry(sym, day) {
  let e = null;
  try { e = require('./alerts-prob').indexExpiry(sym, day, require('./market-calendar')); }
  catch (err) { warnOnce('index expiry', err); }
  const listed = defaultExpiries(sym).filter((x) => x >= day);
  if (e && listed.includes(e)) return e;
  return listed.length ? listed[0] : null;
}
function defaultExpiries(sym) { try { return require('./contract-name').expiriesOf(sym); } catch (e) { warnOnce('expiries', e); return []; } }
const _listed = new Map();
function defaultListed(sym, expiry, type, strike) {
  const k = `${sym}|${expiry}`;
  if (!_listed.has(k)) {
    let set = null;
    try { set = new Set(require('./contract-name').contractsOf(sym, expiry).map((c) => `${optType(c.optionType)}|${Number(c.strike)}`)); }
    catch (e) { warnOnce('contractsOf', e); }
    _listed.set(k, set);
    if (_listed.size > 2000) _listed.delete(_listed.keys().next().value);
  }
  const s = _listed.get(k);
  return s ? s.has(`${optType(type)}|${Number(strike)}`) : false;
}

/** Stocks + indices: the scanner's official REST minutes (ws-bars routes share the scanner's builders) */
class UnderlyingSource {
  constructor({ routesFn = null, cfg = DEFAULTS } = {}) { this.routesFn = routesFn || defaultRoutes; this.cfg = cfg; this.stats = { symbols: 0, rows: 0 }; }
  /** → [{ ticker, t, o, h, l, c, v, oi }] of `day`, session minutes only (equity < 15:15, index < 15:30) */
  take(day) {
    const out = []; let n = 0;
    for (const r of this.routesFn()) {
      if (!r || (r.kind !== 'STOCK' && r.kind !== 'INDEX') || !r.builder || typeof r.builder.bars1m !== 'function') continue;
      const ticker = spotTicker(r.key, this.cfg); if (!ticker) continue;
      n++;
      const endMin = r.kind === 'INDEX' ? CLOSE_MIN : EQUITY_END_MIN;
      for (const b of r.builder.bars1m()) {
        if (b.src !== 'rest' || istDay(b.t) !== day) continue;
        const m = istMinOfDay(b.t);
        if (m < OPEN_MIN || m >= endMin) continue;
        out.push({ ticker, t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: r.kind === 'INDEX' ? null : b.v, oi: null });
      }
    }
    this.stats.symbols = n; this.stats.rows = out.length;
    return out;
  }
}
function defaultRoutes() {
  try { const W = require('./ema-scanner/ws-bars').peek(); return W && W.routes ? [...W.routes.values()] : []; }
  catch (e) { warnOnce('ws-bars routes', e); return []; }
}

/**
 * Stock futures: listen to the feed's 'tick' events for the near-month FUTSTK ids the bot already streams
 * (watchlist-fo) and build 1-min bars with the scanner's CandleBuilder.wsTick — never subscribes anything.
 * The continuous name follows futRank: on the contract's expiry day it is not NAME1! (the roll), so its bars are
 * not written that day (the next month is not streamed intraday; it comes EOD).
 */
class FutureTap {
  constructor({ cfg = DEFAULTS, listFn = null, expiriesFn = null, candles = null, scannerCfg = null, now = () => Date.now() } = {}) {
    this.cfg = cfg; this.now = now;
    this.listFn = listFn || defaultFutureList; this.expiriesFn = expiriesFn || defaultExpiries;
    this.C = candles || require('./ema-scanner/candles');
    this.scfg = scannerCfg || require('./ema-scanner/config').load();
    this.byKey = new Map(); this.day = null; this.feed = null; this.onTick = null;
    this.stats = { listed: 0, ticks: 0, applied: 0, late: 0, released: 0, rolled: 0 };
  }
  setDay(day) {
    if (this.day === day) return;
    this.day = day; this.byKey = new Map();
    for (const x of this.listFn(day)) {
      if (!x || !x.securityId || !x.expiry) continue;
      const b = new this.C.CandleBuilder(this.scfg, `${x.symbol} FUT`);
      this.byKey.set(`NSE_FNO:${x.securityId}`, { sym: normSym(x.symbol), expiry: x.expiry, builder: b, oi: new Map() });
    }
    this.stats.listed = this.byKey.size;
  }
  attach(feed) {
    if (!feed || typeof feed.on !== 'function' || this.feed) return false;
    this.feed = feed;
    this.onTick = (k, q) => {
      const x = this.byKey.get(k); if (!x || !q) return;
      this.stats.ticks++;
      const recv = Number.isFinite(q.at) ? q.at : this.now();
      const exch = this.C.lttMs(q.ltt, recv); if (exch === null) return;
      const r = x.builder.wsTick({ exch, recv, ltp: q.last_price, cum: q.volume });
      if (r === 'applied') { this.stats.applied++; if (Number.isFinite(q.oi) && q.oi > 0) x.oi.set(Math.floor(exch / MIN) * MIN, q.oi); }
      else if (r === 'late') this.stats.late++;
    };
    feed.on('tick', this.onTick);
    return true;
  }
  detach() { if (this.feed && this.onTick) this.feed.removeListener('tick', this.onTick); this.feed = null; }
  /** closed minutes answered since the last call → [{ ticker, t, ... }] */
  take(day, now) {
    this.setDay(day);
    const out = [];
    for (const x of this.byKey.values()) {
      const rank = futRank(this.expiriesFn(x.sym), x.expiry, day);
      const ticker = futTicker(x.sym, rank, this.cfg);
      const answers = x.builder.wsAdvance(1, now);
      if (!ticker) { if (answers.length) this.stats.rolled += answers.length; continue; }
      for (const a of answers) {
        if (a.state !== 'FINAL') continue;
        const b = a.bar;
        out.push({ ticker, t: a.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v === undefined ? null : b.v, oi: x.oi.has(a.t) ? x.oi.get(a.t) : null });
        this.stats.released++;
      }
      for (const t of x.oi.keys()) if (t < now - 2 * 3600e3) x.oi.delete(t);
    }
    return out;
  }
}
function defaultFutureList(day) {
  try {
    const CN = require('./contract-name');
    /* the near-month futures the bot already streams (watchlist-fo subscribes these ids on the shared feed);
       futuresOf lists ≤ 3 per underlying — only the 1st is streamed intraday, the rest come EOD */
    return CN.foStocks().map((s) => { const fu = CN.futureOf(s.symbol, day); return fu ? { symbol: s.symbol, securityId: fu.securityId, expiry: fu.expiry } : null; }).filter(Boolean);
  } catch (e) { warnOnce('future list', e); return []; }
}

/* ── the exporter (one pass = collect, de-duplicate, write) ─────────────────────────────────── */
/** per ticker, one bit per session minute already written (375 a day) — no (ticker, minute) is ever written twice */
class Written {
  constructor() { this.m = new Map(); }
  has(tk, t) { const a = this.m.get(tk); const i = slotOf(t); return !!(a && i !== null && a[i]); }
  add(tk, t) { const i = slotOf(t); if (i === null) return false; let a = this.m.get(tk); if (!a) { a = new Uint8Array(SESSION_MINUTES); this.m.set(tk, a); } if (a[i]) return false; a[i] = 1; return true; }
  toJSON() { const o = {}; for (const [k, a] of this.m) o[k] = Buffer.from(a).toString('base64'); return o; }
  static from(o) { const w = new Written(); for (const [k, s] of Object.entries(o || {})) { const a = new Uint8Array(Buffer.from(s, 'base64')); if (a.length === SESSION_MINUTES) w.m.set(k, a); } return w; }
  size() { return this.m.size; }
}
function slotOf(t) { const m = istMinOfDay(t); return m >= OPEN_MIN && m < CLOSE_MIN ? m - OPEN_MIN : null; }

class AmiExporter {
  constructor({ cfg = loadConfig(), stateDir = dataDir('ami-export', 'AMI_EXPORT_STATE_DIR'), sources = {}, now = () => Date.now(), log = null } = {}) {
    this.cfg = cfg; this.stateDir = stateDir; this.now = now;
    this.log = log || ((m) => console.log(`[ami-export] ${m}`));
    this.src = {
      underlyings: sources.underlyings === undefined ? (cfg.underlyings ? new UnderlyingSource({ cfg }) : null) : sources.underlyings,
      options: sources.options === undefined ? (cfg.options ? new OptionSource({ cfg }) : null) : sources.options,
      futures: sources.futures === undefined ? null : sources.futures,     // the FutureTap needs the live feed: set by the mount
    };
    this.day = null; this.seq = 0; this.written = new Written(); this.passes = 0; this.sinceDayFile = 0;
    this.last = null; this.errors = 0; this.lastError = null;
  }
  _stateFile(day) { return path.join(this.stateDir, `state-${day}.json`); }
  _deltaDir(day) { return path.join(this.cfg.outDir, 'delta', compact(day)); }
  _load(day) {
    this.day = day; this.seq = 0; this.written = new Written(); this.sinceDayFile = 0;
    const f = this._stateFile(day);
    if (fs.existsSync(f)) {
      const s = SW.readJsonSync(f, { fallback: null });
      if (s && s.day === day) { this.seq = s.seq || 0; this.written = Written.from(s.written); }
    }
    if (this.src.options && typeof this.src.options.reset === 'function') this.src.options.reset(day);
  }
  _save() {
    fs.mkdirSync(this.stateDir, { recursive: true });
    SW.writeJsonSync(this._stateFile(this.day), { day: this.day, seq: this.seq, savedAt: new Date(this.now()).toISOString(), options: this.src.options && typeof this.src.options.state === 'function' ? this.src.options.state() : null, written: this.written.toJSON() });
  }
  /** one pass: → { day, rows, seq, file } */
  pass(now = this.now()) {
    const day = istDay(now);
    if (day !== this.day) { this._load(day); this._prune(day); }
    const got = [];
    const take = (name, fn) => { if (!this.src[name]) return; try { got.push(...fn().map((r) => ({ ...r, part: name }))); } catch (e) { this._err(name, e); } };
    take('underlyings', () => this.src.underlyings.take(day, now));
    take('options', () => this.src.options.take(day, now));
    take('futures', () => this.src.futures.take(day, now));
    got.sort((a, b) => a.t - b.t || (a.ticker < b.ticker ? -1 : 1));
    const lines = []; const byPart = {};
    for (const r of got) {
      if (istDay(r.t) !== day || this.written.has(r.ticker, r.t)) continue;
      const l = intradayLine(r.ticker, r.t, r.o, r.h, r.l, r.c, r.v, r.oi);
      if (!l) continue;
      this.written.add(r.ticker, r.t);
      lines.push(l); byPart[r.part] = (byPart[r.part] || 0) + 1;
    }
    this.passes++;
    let file = null;
    if (lines.length) {
      this.seq++;
      file = path.join(this._deltaDir(day), `d-${String(this.seq).padStart(6, '0')}.csv`);
      writeAtomic(file, [HEADER_INTRADAY, ...lines].join('\r\n') + '\r\n');
      writeAtomic(path.join(this.cfg.outDir, 'delta', 'latest.txt'), `${compact(day)},${this.seq}\r\n`);
      this._save();
      this.sinceDayFile++;
      /* the whole-day file: rebuilt on every Nth pass with new rows — and always on the pass that writes a minute
         whose day is ending (the close), so a short session or a restart still gets its file */
      const m = istMinOfDay(now);
      if (this.sinceDayFile >= (this.cfg.dayFileEveryPasses || 10) || (m >= CLOSE_MIN - 5 && m < CLOSE_MIN + 60)) this.writeDayFile(day);
    }
    this.last = { at: new Date(now).toISOString(), day, rows: lines.length, byPart, seq: this.seq, file };
    return this.last;
  }
  /** intraday-YYYYMMDD.csv = the day's deltas in order (rebuilt atomically; the deltas stay the import unit) */
  writeDayFile(day = this.day) {
    const dir = this._deltaDir(day);
    if (!fs.existsSync(dir)) return null;
    const parts = [HEADER_INTRADAY];
    for (const name of fs.readdirSync(dir).filter((x) => /^d-\d{6}\.csv$/.test(x)).sort()) {
      const t = fs.readFileSync(path.join(dir, name), 'utf8').split(/\r?\n/).slice(1).filter(Boolean);
      if (t.length) parts.push(t.join('\r\n'));
    }
    const file = path.join(this.cfg.outDir, `intraday-${compact(day)}.csv`);
    writeAtomic(file, parts.join('\r\n') + '\r\n');
    this.sinceDayFile = 0;
    return file;
  }
  /** own delta folders and state files older than deltaKeepDays go (own files only) */
  _prune(day) {
    const cut = compact(new Date(Date.parse(day + 'T00:00:00Z') - (this.cfg.deltaKeepDays || 7) * 86400e3).toISOString().slice(0, 10));
    const ddir = path.join(this.cfg.outDir, 'delta');
    if (fs.existsSync(ddir)) for (const name of fs.readdirSync(ddir)) {
      if (/^\d{8}$/.test(name) && name < cut) fs.rmSync(path.join(ddir, name), { recursive: true, force: true });
    }
    if (fs.existsSync(this.stateDir)) for (const name of fs.readdirSync(this.stateDir)) {
      const m = /^state-(\d{4}-\d{2}-\d{2})\.json$/.exec(name);
      if (m && compact(m[1]) < cut) fs.unlinkSync(path.join(this.stateDir, name));
    }
  }
  _err(where, e) { this.errors++; this.lastError = { where, msg: String((e && e.message) || e).slice(0, 200), at: new Date(this.now()).toISOString() }; this.log(`${where}: ${this.lastError.msg}`); }
  status() {
    return {
      day: this.day, seq: this.seq, passes: this.passes, tickersWritten: this.written.size(), last: this.last, errors: this.errors, lastError: this.lastError,
      sources: Object.fromEntries(Object.entries(this.src).map(([k, s]) => [k, s ? { ...(s.stats || {}) } : null])),
    };
  }
}

/* ── the symbol map (today's contract list) and AmiBroker watchlists ────────────────────────── */
/**
 * Every ticker of today's F&O contract list from the Dhan master: stocks, indices, futures 1!/2!/3! (roll rule),
 * every option of every listed expiry. → { rows: [{ ticker, kind, underlying, expiry, type, strike, securityId, exchange }] }
 */
function symbolMap(day, { CN = require('./contract-name'), cfg = DEFAULTS } = {}) {
  const rows = []; const seen = new Set();
  const add = (r) => { if (r.ticker && !seen.has(r.ticker)) { seen.add(r.ticker); rows.push(r); } };
  const stocks = CN.foStocks();
  const unders = stocks.map((s) => ({ sym: s.symbol, kind: 'STOCK', sid: s.eqSecurityId })).concat(INDEX_NAMES.map((n) => ({ sym: n, kind: 'INDEX', sid: null })));
  for (const u of unders) {
    if (excluded(u.sym, cfg)) continue;
    const exps = CN.expiriesOf(u.sym).filter((e) => e >= day);
    if (u.kind === 'INDEX' && !exps.length) continue;           // an index with no F&O listed today
    add({ ticker: spotTicker(u.sym, cfg), kind: u.kind, underlying: u.sym, expiry: '', type: '', strike: '', securityId: u.sid || '', exchange: BSE_INDEX.has(u.sym) ? 'BSE' : 'NSE' });
    const futs = (u.sym === 'SENSEX' || u.sym === 'BANKEX') ? [] : CN.futuresOf(u.sym, day);   // ≤ 3 as the master lists; BSE index futures are EOD-only
    for (const fu of futs) {
      const rank = futRank(futs.map((x) => x.expiry), fu.expiry, day);
      const tk = futTicker(u.sym, rank, cfg);
      if (tk) add({ ticker: tk, kind: 'FUTURE', underlying: u.sym, expiry: fu.expiry, type: 'FUT', strike: '', securityId: fu.securityId, exchange: 'NSE' });
    }
    for (const e of exps) for (const c of CN.contractsOf(u.sym, e)) {
      const tk = optTicker(u.sym, e, c.optionType, c.strike, cfg);
      if (tk) add({ ticker: tk, kind: 'OPTION', underlying: u.sym, expiry: e, type: optType(c.optionType), strike: strikeStr(c.strike), securityId: c.securityId, exchange: c.exchange });
    }
  }
  return { day, rows };
}
function writeSymbolMap(day, outDir, opts = {}) {
  const M = symbolMap(day, opts);
  const dir = path.join(outDir, 'map');
  const csv = ['ticker,kind,underlying,expiry,type,strike,securityId,exchange'].concat(M.rows.map((r) => [r.ticker, r.kind, r.underlying, r.expiry, r.type, r.strike, r.securityId, r.exchange].join(','))).join('\r\n') + '\r\n';
  writeAtomic(path.join(dir, `symbols-${compact(day)}.csv`), csv);
  const tls = (pred) => M.rows.filter(pred).map((r) => r.ticker).join('\r\n') + '\r\n';
  writeAtomic(path.join(dir, 'wl-fo-stocks.tls'), tls((r) => r.kind === 'STOCK'));
  writeAtomic(path.join(dir, 'wl-indices.tls'), tls((r) => r.kind === 'INDEX'));
  writeAtomic(path.join(dir, 'wl-futures-near.tls'), tls((r) => r.kind === 'FUTURE' && /1!$/.test(r.ticker)));
  const counts = {}; for (const r of M.rows) counts[r.kind] = (counts[r.kind] || 0) + 1;
  return { day, rows: M.rows.length, counts, file: path.join(dir, `symbols-${compact(day)}.csv`) };
}

/* ── the AmiBroker kit: format files + the import AFL ───────────────────────────────────────── */
const FORMAT_INTRADAY = [
  '# botfeed.format - AmiBroker ASCII import for the bot free 1-minute feed (ami-export.js, docs/AMIBROKER-FREE-DATA.md)',
  '# Ticker,Date (YYYY-MM-DD),Time (IST, minute START),Open,High,Low,Close,Volume (units),OpenInt (units)',
  '$FORMAT Ticker,Date_YMD,Time,Open,High,Low,Close,Volume,OpenInt',
  '$SKIPLINES 1', '$SEPARATOR ,', '$CONT 1', '$GROUP 255', '$AUTOADD 1', '$DEBUG 1', '$BREAKONERR 0',
].join('\r\n') + '\r\n';
const FORMAT_EOD = [
  '# boteod.format - AmiBroker ASCII import for the bot free END-OF-DAY file (NSE / BSE bhavcopy, ami-export.js)',
  '# Ticker,Date (YYYY-MM-DD),Open,High,Low,Close,Volume (units),OpenInt (units) - import into the EOD database only',
  '$FORMAT Ticker,Date_YMD,Open,High,Low,Close,Volume,OpenInt',
  '$SKIPLINES 1', '$SEPARATOR ,', '$CONT 1', '$GROUP 255', '$AUTOADD 1', '$DEBUG 1', '$BREAKONERR 0',
].join('\r\n') + '\r\n';

function aflText(feedDir, cfg = DEFAULTS) {
  const P = feedDir.replace(/\\/g, '/').replace(/\//g, '\\\\') + '\\\\';
  return `// BOT_FEED_IMPORT.afl - free (delayed) data from the ANTIGRAVITY bot into AmiBroker
// Written by ami-export.js (docs/AMIBROKER-FREE-DATA.md). Read-only: it only IMPORTS csv files.
//
// Apply this formula on ONE chart (any symbol) in:
//   FreeData     (base interval 1 minute)  -> imports the 1-minute delta files every 60 s
//   FreeDataEOD  (base interval daily)     -> imports eod-YYYYMMDD.csv files listed in eod-index.txt
// In ANY other database (MyNewData = ECG) it does NOTHING, so ECG data is never touched.
// Keep the chart on a visible sheet (a chart on a hidden sheet is not refreshed).
// Same bars imported twice are overwritten by AmiBroker (no duplicates); the static
// variables make sure one delta file is imported only once.

_SECTION_BEGIN("BOT FEED IMPORT");
FEED = "${P}";
MAXFILES = 30;          // files per refresh at most (catch-up after AmiBroker was closed)
db = GetDatabaseName();
isIntra = db == "FreeData";
isEod = db == "FreeDataEOD";
RequestTimedRefresh( 60, False );
msg = "BOT FEED: database " + db + " - not FreeData / FreeDataEOD, nothing imported";

function ReadFirstLine( file )
{
    line = "";
    fh = fopen( file, "r", True );
    if( fh )
    {
        if( ! feof( fh ) ) line = fgets( fh );
        fclose( fh );
    }
    return StrTrim( StrReplace( StrReplace( line, "\\n", "" ), "\\r", "" ), " " );
}

if( ( isIntra OR isEod ) AND Status( "action" ) == actionIndicator )
{
    if( StaticVarCompareExchange( "botfeed_lock", 1, 0 ) == 0 )
    {
        AB = CreateObject( "Broker.Application" );
        imported = 0;
        if( isIntra )
        {
            latest = ReadFirstLine( FEED + "delta\\\\latest.txt" );          // "YYYYMMDD,seq"
            day = StrExtract( latest, 0 );
            seq = StrToNum( StrExtract( latest, 1 ) );
            if( StrLen( day ) == 8 )
            {
                if( StaticVarGetText( "botfeed_day" ) != day )
                {
                    StaticVarSetText( "botfeed_day", day, True );
                    StaticVarSet( "botfeed_seq", 0, True );
                }
                last = Nz( StaticVarGet( "botfeed_seq" ) );
                for( s = last + 1; s <= seq AND imported < MAXFILES; s++ )
                {
                    f = FEED + "delta\\\\" + day + "\\\\d-" + StrFormat( "%06.0f", s ) + ".csv";
                    fh = fopen( f, "r", True );
                    if( fh )
                    {
                        fclose( fh );
                        AB.Import( 0, f, "botfeed.format" );
                        imported++;
                    }
                    StaticVarSet( "botfeed_seq", s, True );
                }
                msg = "BOT FEED (1-min): day " + day + "  imported up to file " + NumToStr( Nz( StaticVarGet( "botfeed_seq" ) ), 1.0, False ) + " of " + NumToStr( seq, 1.0, False ) + "  (this refresh: " + NumToStr( imported, 1.0, False ) + ")";
            }
            else msg = "BOT FEED (1-min): no delta\\\\latest.txt yet - is the bot running in market hours?";
        }
        if( isEod )
        {
            fh = fopen( FEED + "eod-index.txt", "r", True );
            if( fh )
            {
                while( ! feof( fh ) AND imported < MAXFILES )
                {
                    line = StrTrim( StrReplace( StrReplace( fgets( fh ), "\\n", "" ), "\\r", "" ), " " );
                    day = StrExtract( line, 0 );
                    rev = StrExtract( line, 1 );
                    if( StrLen( day ) == 8 AND StaticVarGetText( "boteod_" + day ) != rev )
                    {
                        AB.Import( 0, FEED + "eod-" + day + ".csv", "boteod.format" );
                        StaticVarSetText( "boteod_" + day, rev, True );
                        imported++;
                    }
                }
                fclose( fh );
            }
            msg = "BOT FEED (EOD): files imported this refresh: " + NumToStr( imported, 1.0, False );
        }
        StaticVarSet( "botfeed_lock", 0 );
    }
    else msg = "BOT FEED: another pane is importing - skipped";
}

Plot( C, "", colorDefault, styleNoDraw );
Title = msg + "   (" + Now( 2 ) + ")";
Filter = 0;
Buy = Sell = Short = Cover = 0;
_SECTION_END();
`;
}
/** write botfeed.format, boteod.format (feed folder) and BOT_FEED_IMPORT.afl (its parent, Documents\ami_export) */
function writeKit(cfg = loadConfig()) {
  const feed = cfg.outDir;
  writeAtomic(path.join(feed, 'botfeed.format'), FORMAT_INTRADAY);
  writeAtomic(path.join(feed, 'boteod.format'), FORMAT_EOD);
  const afl = path.join(path.dirname(feed), 'BOT_FEED_IMPORT.afl');
  writeAtomic(afl, aflText(feed, cfg).replace(/\r?\n/g, '\r\n'));
  return { feed, files: [path.join(feed, 'botfeed.format'), path.join(feed, 'boteod.format'), afl] };
}

/* ── small logger that never floods ─────────────────────────────────────────────────────────── */
const _warned = new Map();
function warnOnce(where, e) {
  const k = where + ':' + String((e && e.message) || e).slice(0, 80);
  if (_warned.has(k)) return; _warned.set(k, Date.now());
  console.warn(`[ami-export] ${where}: ${String((e && e.message) || e).slice(0, 160)}`);
}

module.exports = {
  // names
  strikeStr, optTicker, futRank, futTicker, spotTicker, optType, excluded, yymmdd, TICKER_RE, INDEX_NAMES,
  // csv
  num, intradayLine, eodLine, parseCsv, splitCsv, HEADER_INTRADAY, HEADER_EOD,
  // eod
  volumeUnit, eodFromBhav, eodCsv, indexRowsFromIndClose, indexRowsFromWarm, BhavStore, runEod, bumpEodIndex, SOURCES,
  // intraday
  readNewGzMembers, OptionSource, UnderlyingSource, FutureTap, AmiExporter, Written, slotOf,
  // map + kit
  symbolMap, writeSymbolMap, writeKit, aflText, FORMAT_INTRADAY, FORMAT_EOD,
  // misc
  loadConfig, DEFAULTS, istDay, istMs, istMinOfDay, compact, hhmmToMin, OPEN_MIN, CLOSE_MIN, EQUITY_END_MIN,
};

/* ── CLI ────────────────────────────────────────────────────────────────────────────────────── */
if (require.main === module) {
  const a = process.argv.slice(2);
  const opt = (k) => { const i = a.indexOf(`--${k}`); return i >= 0 ? a[i + 1] : null; };
  const cmd = a[0] || 'help';
  const cfg = loadConfig();
  const day = opt('day') || istDay(Date.now());
  (async () => {
    if (cmd === 'kit') { console.log(JSON.stringify(writeKit(cfg), null, 2)); return; }
    if (cmd === 'map') { console.log(JSON.stringify(writeSymbolMap(day, cfg.outDir, { cfg }), null, 2)); return; }
    if (cmd === 'eod') { const r = await runEod(day, { cfg, network: !a.includes('--offline') }); console.log(JSON.stringify(r, null, 2)); process.exit(r.ok ? 0 : r.status === 'NOT_YET_PUBLISHED' ? 3 : 1); }
    console.log('usage: node ami-export.js kit | map [--day YYYY-MM-DD] | eod [--day YYYY-MM-DD] [--offline]   (history: node tools/ami-backfill.js)');
  })().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
}
