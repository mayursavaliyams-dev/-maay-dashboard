#!/usr/bin/env node
'use strict';
/**
 * tools/ami-backfill.js — PART C of the AmiBroker free-data feed (docs/AMIBROKER-FREE-DATA.md): a ONE-TIME history
 * back-fill from files ALREADY ON DISK. 0 Dhan calls, 0 network, read-only on every source.
 *
 *   node tools/ami-backfill.js                      last 12 months up to yesterday, every part
 *   node tools/ami-backfill.js --from 2025-10-15 --to 2026-10-14 --parts stocks,indices,idxopt,stkopt,eod
 *   node tools/ami-backfill.js --dry-run            count rows per part, write nothing
 *
 * Output (one file per session, atomic: written as .tmp, renamed when complete):
 *   <outDir>/history/intraday/intraday-YYYYMMDD.csv   → the FreeData database (1-minute)   botfeed.format
 *   <outDir>/history/eod/eod-YYYYMMDD.csv             → the FreeDataEOD database (daily)   boteod.format
 *   <outDir>/history/index.txt                        "intraday,YYYYMMDD,rev" / "eod,YYYYMMDD,rev" (the AFL reads it)
 *
 * Sources (measured 2026-10-15, docs/AMIBROKER-FREE-DATA.md §history):
 *   stocks   bt-data/stock-1min + phase4/cache/spot1m + od-forward-1min via highlow-data spot1m() (Dhan 1-min, Dhan's
 *            back-adjusted basis — the same basis the live REST minutes have; 8 stocks differ from raw bhav before an
 *            ex-date, which is why EOD lives in its own database)
 *   indices  bt-data/<idx>-1min.json (+ the scanner warm cache for the last days); volume empty (index volume is not trades)
 *   idxopt   data-s3/ro1 (S3's Dhan rollingoption, nearest expiry ATM ±3, real strike per bar) re-keyed to
 *            SYMBOL+YYMMDD+C|P+strike; expiry = the nearest listed expiry ≥ the day (bt-phase4-data expiryOn: that day's
 *            bhav for NSE indices, the weekday rule moved off holidays for SENSEX). A candle where the ATM roll moved a
 *            new strike into the series ("switch") is used only when no clean candle of that strike exists, with o/h/l
 *            rebuilt from closes (docs/218 §3 rule).
 *   stkopt   the scanner warm cache opt_<securityId>.1m.json (official Dhan 1-min, ≈ 3 weeks of bot-watched stock options),
 *            only contracts the current Dhan master still lists. There is NO 12-month stock-option 1-min on disk.
 *   eod      bt-data/bhav-equity (F&O stocks, raw), bhav-stocks (stock options: 2 nearest expiries, ±10 %), bhav-multi
 *            (NSE index options, every strike), index daily from data-s3/daily + the warm daily cache; a full raw FO
 *            bhavcopy (S3 lake or ami-export's own store) replaces the subsets when it is on disk. Futures OHLC is not
 *            on disk for the window → not written (never invented).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const A = require('../ami-export');
const SW = require('../safe-write');

const ROOT = path.join(__dirname, '..');
const BT = process.env.AMI_BACKFILL_BT || path.join(ROOT, 'bt-data');
const DS3 = process.env.AMI_BACKFILL_DS3 || path.join(ROOT, 'data-s3');
const WARM = process.env.AMI_BACKFILL_WARM || path.join(ROOT, 'data', 'ema-scanner', 'warm');
const PARTS = ['stocks', 'indices', 'idxopt', 'stkopt', 'eod'];
const IDX = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'];

function args(argv) { const a = {}; for (let i = 2; i < argv.length; i++) { const k = argv[i]; if (k.startsWith('--')) a[k.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true; } return a; }
const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const readGz = (f) => SW.readJsonSync(f, { fallback: null });   // safe-write: gunzips + parses with the .bak fallback
const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x);

/** per-day output files written by appends to .tmp, finalised (header + rename) at the end */
class DayFiles {
  constructor(dir, prefix, header, dry) { this.dir = dir; this.prefix = prefix; this.header = header; this.dry = dry; this.rows = new Map(); this.buf = new Map(); }
  _tmp(day) { return path.join(this.dir, `${this.prefix}-${A.compact(day)}.csv.tmp`); }
  add(day, line) {
    if (!line) return;
    this.rows.set(day, (this.rows.get(day) || 0) + 1);
    if (this.dry) return;
    let b = this.buf.get(day); if (!b) { b = []; this.buf.set(day, b); }
    b.push(line);
    if (b.length >= 20000) this.flush(day);
  }
  flush(day) {
    const b = this.buf.get(day); if (!b || !b.length) return;
    fs.mkdirSync(this.dir, { recursive: true });
    const f = this._tmp(day);
    if (!fs.existsSync(f)) fs.appendFileSync(f, this.header + '\r\n');
    fs.appendFileSync(f, b.join('\r\n') + '\r\n');
    this.buf.set(day, []);
  }
  /** header-only temp files are dropped; complete ones renamed onto the final name */
  finish() {
    const out = [];
    for (const day of [...this.rows.keys()].sort()) {
      if (this.dry) { out.push({ day, rows: this.rows.get(day) }); continue; }
      this.flush(day);
      const f = this._tmp(day);
      if (!fs.existsSync(f)) continue;
      fs.renameSync(f, f.slice(0, -4));
      out.push({ day, rows: this.rows.get(day), file: f.slice(0, -4) });
    }
    return out;
  }
  /** a previous interrupted run leaves .tmp files: they are restarted, never appended to */
  clean() { if (!fs.existsSync(this.dir)) return; for (const n of fs.readdirSync(this.dir)) if (n.startsWith(this.prefix + '-') && n.endsWith('.csv.tmp')) fs.unlinkSync(path.join(this.dir, n)); }
}

const inWindow = (day, from, to) => day >= from && day <= to;

/* ── 1-min parts ─────────────────────────────────────────────────────────────────────────────── */
function partStocks(out, from, to, cfg, symbols) {
  const H = require('../highlow-data').create({});
  let n = 0;
  for (const sym of symbols) {
    const tk = A.spotTicker(sym, cfg); if (!tk) continue;
    const s = H.spot1m(sym);
    for (const [day, bars] of s.byDay) {
      if (!inWindow(day, from, to)) continue;
      for (const b of bars) {
        const m = A.istMinOfDay(b.ts); if (m < A.OPEN_MIN || m >= A.EQUITY_END_MIN + 15) continue;   // 09:15 – 15:29
        out.add(day, A.intradayLine(tk, b.ts, b.open, b.high, b.low, b.close, b.volume, null)); n++;
      }
    }
  }
  return n;
}
function partIndices(out, from, to, cfg) {
  let n = 0;
  for (const sym of IDX) {
    const seen = new Set();
    const add = (t, o, h, l, c) => {
      const day = A.istDay(t); if (!inWindow(day, from, to) || seen.has(t)) return;
      const m = A.istMinOfDay(t); if (m < A.OPEN_MIN || m >= A.CLOSE_MIN) return;
      seen.add(t); out.add(day, A.intradayLine(sym, t, r2(o), r2(h), r2(l), r2(c), null, null)); n++;
    };
    const f = path.join(BT, `${sym.toLowerCase()}-1min.json`);
    if (fs.existsSync(f)) for (const r of SW.readJsonSync(f)) if (Array.isArray(r)) add(Date.parse(r[0]), r[1], r[2], r[3], r[4]);
    const w = path.join(WARM, `${sym}.1m.json`);
    if (fs.existsSync(w)) { const j = SW.readJsonSync(w, { fallback: null }); for (const r of (j && j.rows) || []) add(r[0], r[1], r[2], r[3], r[4]); }
  }
  return n;
}
/** data-s3/ro1 → { ticker, t, o, h, l, c, v, oi } with the switch-candle rule */
function partIndexOptions(out, from, to, cfg, stats) {
  const P = require('../bt-phase4-data');
  let n = 0;
  for (const sym of IDX) {
    const dir = path.join(DS3, 'ro1', sym);
    if (!fs.existsSync(dir)) continue;
    const legs = new Map();                        // `${type}|${strike}|${t}` → bar
    for (const f of fs.readdirSync(dir).filter((x) => /^(CE|PE)_-?\d_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.json\.gz$/.test(x))) {
      const m = /_(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})\.json\.gz$/.exec(f);
      if (m[2] < from || m[1] > to) continue;
      const z = readGz(path.join(dir, f));
      let prevK = null, prevD = null;
      for (let i = 0; i < z.t.length; i++) {
        const t = z.t[i] * 1000, k = z.strike[i], day = A.istDay(t), mm = A.istMinOfDay(t);
        if (!inWindow(day, from, to) || mm < A.OPEN_MIN || mm >= A.CLOSE_MIN || !(z.c[i] > 0) || !(k > 0)) { prevK = k; prevD = day; continue; }
        const sw = prevD === day && prevK !== null && prevK !== k;
        prevK = k; prevD = day;
        const key = `${z.type}|${k}|${t}`;
        const bar = { type: z.type, k, t, day, o: z.o[i], h: z.h[i], l: z.l[i], c: z.c[i], v: z.v ? z.v[i] : null, oi: z.oi ? z.oi[i] : null, sw };
        const prev = legs.get(key);
        if (!prev) legs.set(key, bar);
        else if (prev.sw && !sw) legs.set(key, bar);
        else if (!prev.sw && !sw && prev.c !== bar.c) stats.conflicts++;
      }
    }
    /* switch candles kept (no clean twin): o / h / l rebuilt from the previous close of the same strike */
    const byLeg = new Map();
    for (const b of legs.values()) { const lk = `${b.type}|${b.k}|${b.day}`; if (!byLeg.has(lk)) byLeg.set(lk, []); byLeg.get(lk).push(b); }
    const expCache = new Map();
    for (const list of byLeg.values()) {
      list.sort((x, y) => x.t - y.t);
      const day = list[0].day;
      if (!expCache.has(day)) expCache.set(day, P.expiryOn(sym, day));
      const ex = expCache.get(day);
      if (!ex || !ex.expiry) { stats.noExpiry += list.length; continue; }
      const tk = A.optTicker(sym, ex.expiry, list[0].type, list[0].k, cfg);
      if (!tk) { stats.badTicker += list.length; continue; }
      for (let i = 0; i < list.length; i++) {
        let b = list[i];
        if (b.sw) { const p = i > 0 && list[i - 1].t === b.t - 60e3 ? list[i - 1].c : b.c; b = { ...b, o: p, h: Math.max(p, b.c), l: Math.min(p, b.c) }; stats.switchRepaired++; }
        out.add(day, A.intradayLine(tk, b.t, b.o, b.h, b.l, b.c, b.v, b.oi)); n++;
      }
    }
  }
  return n;
}
function partStockOptions(out, from, to, cfg, stats) {
  const CN = require('../contract-name');
  let n = 0;
  if (!fs.existsSync(WARM)) return 0;
  for (const f of fs.readdirSync(WARM).filter((x) => /^opt_\d+\.1m\.json$/.test(x))) {
    const sid = f.slice(4, -8);
    const r = CN.resolveContract({ securityId: sid });
    if (!r || !r.underlying || !r.expiryDate || A.INDEX_NAMES.includes(r.underlying)) { stats.unresolved++; continue; }   // index options come from ro1
    const tk = A.optTicker(r.underlying, r.expiryDate, r.optionType, r.strike, cfg);
    if (!tk) { stats.badTicker++; continue; }
    const j = SW.readJsonSync(path.join(WARM, f), { fallback: null });
    for (const row of (j && j.rows) || []) {
      const day = A.istDay(row[0]); if (!inWindow(day, from, to)) continue;
      const m = A.istMinOfDay(row[0]); if (m < A.OPEN_MIN || m >= A.CLOSE_MIN) continue;
      out.add(day, A.intradayLine(tk, row[0], row[1], row[2], row[3], row[4], row[5], null)); n++;
    }
  }
  return n;
}

/* ── EOD ─────────────────────────────────────────────────────────────────────────────────────── */
function gunzipText(f) { return zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'); }
function indexDaily(from, to) {
  const by = new Map();      // day → [{ticker,o,h,l,c,src}]
  const put = (day, r) => { if (!by.has(day)) by.set(day, new Map()); if (!by.get(day).has(r.ticker)) by.get(day).set(r.ticker, r); };
  for (const sym of IDX) {
    const f = path.join(DS3, 'daily', `${sym}.json.gz`);
    if (fs.existsSync(f)) { const z = readGz(f); for (let i = 0; i < z.t.length; i++) { const day = A.istDay(z.t[i] * 1000); if (inWindow(day, from, to)) put(day, { ticker: sym, o: z.o[i], h: z.h[i], l: z.l[i], c: z.c[i], src: 'data-s3/daily (Dhan)' }); } }
    const w = path.join(WARM, `${sym}.daily.json`);
    if (fs.existsSync(w)) { const j = SW.readJsonSync(w, { fallback: null }); for (const r of (j && j.rows) || []) if (inWindow(r.day, from, to)) put(r.day, { ticker: sym, o: r.open, h: r.high, l: r.low, c: r.close, src: 'warm daily (Dhan)' }); }
  }
  return by;
}
function eodDay(day, cfg, idxRows, stats) {
  const rows = []; const seen = new Set();
  const push = (tk, o, h, l, c, v, oi) => { if (!tk || seen.has(tk)) return; const L = A.eodLine(tk, day, o, h, l, c, v, oi); if (L) { seen.add(tk); rows.push(L); } };
  /* a full raw FO bhavcopy on disk wins (S3 lake / ami-export's own store) */
  const store = new A.BhavStore({ cfg });
  let fullFo = null;
  for (const p of [store.pathOf('fo', day), path.join(DS3, 'lake', 'raw', 'fo', day.slice(0, 4), A.SOURCES.fo.file(day))]) if (fs.existsSync(p)) { fullFo = A.parseCsv(require('../expiry-roll').unzipFirst(fs.readFileSync(p)).toString('utf8')); break; }
  if (fullFo) {
    stats.fullFoDays++;
    const E = A.eodFromBhav({ day, fo: fullFo }, cfg);
    for (const r of E.rows) push(r.ticker, r.o, r.h, r.l, r.c, r.v, r.oi);
  } else {
    const stk = path.join(BT, 'bhav-stocks', `stk-${A.compact(day)}.csv.gz`);
    if (fs.existsSync(stk)) for (const r of A.parseCsv(gunzipText(stk))) {
      const v = Number(r.vol), lot = Number(r.lot);
      if (!(v > 0)) { stats.untraded++; continue; }
      push(A.optTicker(r.sym, r.expiry, r.type, r.strike, cfg), r.open, r.high, r.low, r.close, lot > 0 ? v * lot : null, r.oi);
    }
    const idx = path.join(BT, 'bhav-multi', `idx-${A.compact(day)}.csv`);
    if (fs.existsSync(idx)) for (const line of fs.readFileSync(idx, 'utf8').split(/\r?\n/)) {
      const c = line.split(','); if (c.length < 29 || c[0] !== day) continue;
      const v = Number(c[24]), lot = Number(c[28]);
      if (!(v > 0)) { stats.untraded++; continue; }
      if (c[4] === 'IDO') push(A.optTicker(c[7], c[9], c[12], c[11], cfg), c[14], c[15], c[16], c[17], lot > 0 ? v * lot : null, c[22]);
      else stats.untraded++;   // an index futures row (IDF): the subset has no OI, unverified units → not written
    }
  }
  const eq = path.join(BT, 'bhav-equity', `eq-${A.compact(day)}.csv.gz`);
  if (fs.existsSync(eq)) for (const r of A.parseCsv(gunzipText(eq))) push(A.spotTicker(r.sym, cfg), r.open, r.high, r.low, r.close, r.vol, null);
  for (const r of (idxRows && idxRows.values()) || []) push(r.ticker, r2(r.o), r2(r.h), r2(r.l), r2(r.c), null, null);
  return rows;
}

function writeIndex(outDir, entries) {
  const f = path.join(outDir, 'history', 'index.txt');
  const have = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => /^(intraday|eod),\d{8},\d+$/.test(l)) : [];
  const keyOf = (l) => l.split(',').slice(0, 2).join(',');
  const map = new Map(have.map((l) => [keyOf(l), l]));
  for (const e of entries) map.set(`${e.kind},${A.compact(e.day)}`, `${e.kind},${A.compact(e.day)},${e.rev}`);
  SW.writeFileAtomicSync(f, [...map.values()].sort().join('\r\n') + '\r\n');
}

function main() {
  const a = args(process.argv);
  const cfg = A.loadConfig();
  const today = A.istDay(Date.now());
  const to = a.to || plusDays(today, -1);
  const from = a.from || plusDays(to, -365);
  const parts = a.parts ? String(a.parts).split(',') : PARTS;
  const dry = !!a['dry-run'];
  const bad = parts.filter((p) => !PARTS.includes(p));
  if (bad.length || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) { console.error(`usage: --from YYYY-MM-DD --to YYYY-MM-DD --parts ${PARTS.join(',')} [--dry-run]`); process.exit(2); }
  const histDir = path.join(cfg.outDir, 'history');
  const t0 = Date.now();
  const stats = { conflicts: 0, switchRepaired: 0, noExpiry: 0, badTicker: 0, unresolved: 0, untraded: 0, fullFoDays: 0 };
  const res = { from, to, parts, dry, outDir: histDir, rows: {}, files: { intraday: 0, eod: 0 }, stats };
  const intra = new DayFiles(path.join(histDir, 'intraday'), 'intraday', A.HEADER_INTRADAY, dry);
  if (!dry) intra.clean();
  const symbols = require('../contract-name').foStocks().map((s) => s.symbol);
  if (parts.includes('stocks')) res.rows.stocks = partStocks(intra, from, to, cfg, symbols);
  if (parts.includes('indices')) res.rows.indices = partIndices(intra, from, to, cfg);
  if (parts.includes('idxopt')) res.rows.idxopt = partIndexOptions(intra, from, to, cfg, stats);
  if (parts.includes('stkopt')) res.rows.stkopt = partStockOptions(intra, from, to, cfg, stats);
  const rev = Math.floor(Date.now() / 1000);
  const idxEntries = [];
  const fin = intra.finish();
  res.files.intraday = fin.length;
  for (const x of fin) idxEntries.push({ kind: 'intraday', day: x.day, rev });
  if (parts.includes('eod')) {
    const eodDir = path.join(histDir, 'eod');
    const idxRows = indexDaily(from, to);
    let n = 0;
    for (let d = from; d <= to; d = plusDays(d, 1)) {
      const rows = eodDay(d, cfg, idxRows.get(d), stats);
      if (!rows.length) continue;
      n += rows.length;
      if (!dry) { SW.writeFileAtomicSync(path.join(eodDir, `eod-${A.compact(d)}.csv`), [A.HEADER_EOD, ...rows].join('\r\n') + '\r\n', { fsync: false }); idxEntries.push({ kind: 'eod', day: d, rev }); }
      res.files.eod++;
    }
    res.rows.eod = n;
  }
  if (!dry && idxEntries.length) writeIndex(cfg.outDir, idxEntries);
  res.seconds = Math.round((Date.now() - t0) / 1000);
  console.log(JSON.stringify(res, null, 2));
}

if (require.main === module) { try { main(); } catch (e) { console.error(e.stack || e.message); process.exit(1); } }
module.exports = { DayFiles, partStocks, partIndices, partIndexOptions, partStockOptions, eodDay, indexDaily };
