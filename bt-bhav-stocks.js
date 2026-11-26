#!/usr/bin/env node
/**
 * bt-bhav-stocks.js — twelve years of STOCK options from NSE's F&O bhavcopy.
 *
 *   node bt-bhav-stocks.js [from=2014-09-01] [to=yesterday]
 *
 * Owner, 2026-10-07: after the Greek buy search came back empty on 14 days of stock
 * options (docs/187) and on twelve years of INDEX options (docs/188), "kro start" —
 * build the twelve-year stock-option set too. The same public files as bt-bhav-history.js;
 * that one keeps index rows, this one keeps stock rows. No key, no login.
 *
 * WHAT IS KEPT, PER STOCK PER DAY
 *   - the TWO nearest expiries
 *   - strikes within ±10% of the underlying (enough for an ATM buy and its exits)
 *   - CE and PE, traded or not — VOLUME IS KEPT so a reader can drop untraded rows; a
 *     zero-volume close is a settlement print and can be years stale (docs/188 §1)
 *
 * THE UNDERLYING
 *   UDiFF files (2024-07 onwards) carry it on every option row. LEGACY files do not, for
 *   stocks or indices. bt-bhav-history.js filled index underlyings from NSE's index-close
 *   file; there is no such file for 200 stocks, so the legacy era uses the NEAR-MONTH STOCK
 *   FUTURE's close from the same bhavcopy. A future is the spot plus carry — about 0.5% a
 *   month at 6-7% rates, less near expiry — so legacy moneyness is shifted by that much.
 *   Every row says which: `underSrc` = `udiff` or `future`. Nothing is guessed: a stock with
 *   no future row that day has no underlying and its options are skipped, and counted.
 *
 * OUTPUT
 *   bt-data/bhav-stocks/stk-YYYYMMDD.csv.gz — gzipped, with a header. ~200 stocks × ~2
 *   expiries × ~20 strikes × 2 sides a day; about 1-2 GB for twelve years before gzip.
 *   Cached days are skipped, so the run can be stopped and resumed.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUTDIR = path.join(__dirname, 'bt-data', 'bhav-stocks');
const MANIFEST = path.join(__dirname, 'bt-data', 'bhav-stocks-manifest.json');
const BAND = Number(process.env.STK_BAND || 0.10);
const PAUSE_MS = Number(process.env.BHAV_PAUSE_MS || 150);
/* 26-11 owner "all add karo": read NSE's own zips from a local store first (bt-data/fo-bhav-raw/YYYY/MM/<NSE file name>,
   copied from the NSE-FNO-Data-bank repo, 2020-04-13 onwards) → 0 NSE calls for those days. BHAV_LOCAL_ONLY=1 never
   touches the network: a day with no local zip is reported 'nolocal' (not guessed as a holiday). */
const LOCAL_DIR = process.env.BHAV_LOCAL_DIR || path.join(__dirname, 'bt-data', 'fo-bhav-raw');
const LOCAL_ONLY = process.env.BHAV_LOCAL_ONLY === '1';
let netCalls = 0;
const H = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
  'Accept': 'text/csv,application/zip,*/*', 'Accept-Language': 'en-US,en;q=0.9', 'Referer': 'https://www.nseindia.com/',
};
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const HEADER = 'date,sym,expiry,strike,type,open,high,low,close,settle,oi,chgOi,vol,under,underSrc,lot';
const pad = (n) => String(n).padStart(2, '0');
const stampOf = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* the same single-entry zip reader as bt-bhav-history.js */
function unzipFirst(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('not a zip');
  const cdOff = buf.readUInt32LE(eocd + 16);
  const method = buf.readUInt16LE(cdOff + 10);
  const csize = buf.readUInt32LE(cdOff + 20);
  const lho = buf.readUInt32LE(cdOff + 42);
  const nlen = buf.readUInt16LE(lho + 26), elen = buf.readUInt16LE(lho + 28);
  const data = buf.slice(lho + 30 + nlen + elen, lho + 30 + nlen + elen + csize);
  return (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
}
function localOf(url, d) { return path.join(LOCAL_DIR, String(d.getUTCFullYear()), pad(d.getUTCMonth() + 1), url.slice(url.lastIndexOf('/') + 1)); }
async function getDay(url, d) {
  const lf = localOf(url, d);
  if (fs.existsSync(lf)) return { buf: fs.readFileSync(lf), local: true };
  if (LOCAL_ONLY) return { buf: null, local: true, missing: true };
  netCalls++;
  return { buf: await get(url), local: false };
}
async function get(url) {
  for (let a = 0; a < 3; a++) {
    try {
      const r = await fetch(url, { headers: H, signal: AbortSignal.timeout(30000) });
      if (r.status === 404) return null;
      if (!r.ok) { await sleep(2000 * (a + 1)); continue; }
      return Buffer.from(await r.arrayBuffer());
    } catch (_) { await sleep(2000 * (a + 1)); }
  }
  throw new Error('download failed 3 times');
}

/* keep the two nearest expiries and strikes within the band, per stock */
function keep(opts, underBy, iso) {
  const out = [];
  const bySym = new Map();
  for (const o of opts) { if (!bySym.has(o.sym)) bySym.set(o.sym, []); bySym.get(o.sym).push(o); }
  let noUnder = 0;
  for (const [sym, rows] of bySym) {
    const u = underBy.get(sym);
    if (!u || !(u.v > 0)) { noUnder++; continue; }
    const exps = [...new Set(rows.map((r) => r.expiry))].filter((e) => e >= iso).sort().slice(0, 2);
    for (const r of rows) {
      if (!exps.includes(r.expiry) || !(r.strike > 0) || Math.abs(r.strike / u.v - 1) > BAND) continue;
      out.push([iso, sym, r.expiry, r.strike, r.type, r.open, r.high, r.low, r.close, r.settle, r.oi, r.chgOi, r.vol, u.v, u.src, r.lot ?? ''].join(','));
    }
  }
  return { lines: out, stocks: bySym.size, noUnder };
}

async function fetchDay(d) {
  const stamp = stampOf(d);
  const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const file = path.join(OUTDIR, `stk-${stamp}.csv.gz`);
  if (fs.existsSync(file)) return { status: 'cached' };

  /* 1. UDiFF — the underlying is on every option row */
  const g1 = await getDay(`https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_${stamp}_F_0000.csv.zip`, d);
  const ud = g1.buf;
  if (ud && ud[0] === 0x50) {
    const opts = [], underBy = new Map();
    for (const line of unzipFirst(ud).split(/\r?\n/)) {
      const c = line.split(',');
      if (c[4] !== 'STO') continue;
      const type = c[12]; if (type !== 'CE' && type !== 'PE') continue;
      const sym = c[7], u = num(c[20]);
      if (u > 0 && !underBy.has(sym)) underBy.set(sym, { v: u, src: 'udiff' });
      opts.push({ sym, expiry: c[9], strike: num(c[11]), type, open: c[14], high: c[15], low: c[16], close: c[17], settle: c[21], oi: c[22], chgOi: c[23], vol: c[24], lot: c[28] });
    }
    if (opts.length) {
      const k = keep(opts, underBy, iso);
      fs.writeFileSync(file, zlib.gzipSync(HEADER + '\n' + k.lines.join('\n')));
      return { status: 'udiff', local: g1.local, rows: k.lines.length, stocks: k.stocks, noUnder: k.noUnder };
    }
  }

  /* 2. legacy — underlying from the near-month stock FUTURE in the same file */
  const g2 = await getDay(`https://nsearchives.nseindia.com/content/historical/DERIVATIVES/${d.getUTCFullYear()}/${MONTHS[d.getUTCMonth()]}/fo${pad(d.getUTCDate())}${MONTHS[d.getUTCMonth()]}${d.getUTCFullYear()}bhav.csv.zip`, d);
  const lg = g2.buf;
  if (!lg || lg[0] !== 0x50) return { status: g1.missing && g2.missing ? 'nolocal' : 'holiday', local: g1.local && g2.local };
  const isoOf = (s) => { const x = new Date(s + ' UTC'); return isNaN(x) ? null : `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`; };
  const opts = [], futs = new Map();
  for (const line of unzipFirst(lg).split(/\r?\n/)) {
    const c = line.split(',');
    if (c[0] === 'FUTSTK') {
      const e = isoOf(c[2]), cl = num(c[8]);
      if (!e || !(cl > 0) || e < iso) continue;
      const cur = futs.get(c[1]);
      if (!cur || e < cur.e) futs.set(c[1], { e, v: cl });          // the NEAREST future
      continue;
    }
    if (c[0] !== 'OPTSTK' || (c[4] !== 'CE' && c[4] !== 'PE')) continue;
    const e = isoOf(c[2]); if (!e) continue;
    opts.push({ sym: c[1], expiry: e, strike: num(c[3]), type: c[4], open: c[5], high: c[6], low: c[7], close: c[8], settle: c[9], oi: c[12], chgOi: c[13], vol: c[10], lot: null });
  }
  if (!opts.length) return { status: 'holiday' };
  const underBy = new Map([...futs].map(([s, f]) => [s, { v: f.v, src: 'future' }]));
  const k = keep(opts, underBy, iso);
  fs.writeFileSync(file, zlib.gzipSync(HEADER + '\n' + k.lines.join('\n')));
  return { status: 'legacy', local: g2.local, rows: k.lines.length, stocks: k.stocks, noUnder: k.noUnder };
}

(async () => {
  fs.mkdirSync(OUTDIR, { recursive: true });
  const from = new Date((process.argv[2] || '2014-09-01') + 'T00:00:00Z');
  const yday = new Date(Date.now() + 5.5 * 3600e3 - 86400e3).toISOString().slice(0, 10);
  const to = new Date((process.argv[3] || yday) + 'T00:00:00Z');
  const tally = { udiff: 0, legacy: 0, cached: 0, holiday: 0, nolocal: 0, err: 0, rows: 0, noUnder: 0, fromLocal: 0 };
  let total = 0, done = 0;
  for (const d = new Date(from); d <= to; d.setUTCDate(d.getUTCDate() + 1)) { const w = d.getUTCDay(); if (w !== 0 && w !== 6) total++; }
  console.log(`bhav-stocks — ${from.toISOString().slice(0, 10)} → ${to.toISOString().slice(0, 10)}, ${total} weekdays, band ±${BAND * 100}%`);
  for (const d = new Date(from); d <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const w = d.getUTCDay(); if (w === 0 || w === 6) continue;
    let r;
    try { r = await fetchDay(new Date(d)); } catch (e) { r = { status: 'err', why: e.message }; }
    tally[r.status] = (tally[r.status] || 0) + 1;
    tally.rows += r.rows || 0; if (r.local && r.status !== 'nolocal') tally.fromLocal++; tally.noUnder += r.noUnder || 0;
    done++;
    if (done % 100 === 0 || done === total) console.log(`  ${String(done).padStart(4)}/${total}  udiff ${tally.udiff}  legacy ${tally.legacy}  cached ${tally.cached}  holiday ${tally.holiday}  err ${tally.err}  nolocal ${tally.nolocal}  fromLocal ${tally.fromLocal}  netCalls ${netCalls}  rows ${tally.rows}  stocks-without-underlying ${tally.noUnder}`);
    if (r.status !== 'cached' && !r.local) await sleep(PAUSE_MS);
  }
  fs.writeFileSync(MANIFEST, JSON.stringify({ builtAt: new Date().toISOString(), range: [from.toISOString().slice(0, 10), to.toISOString().slice(0, 10)], band: BAND, tally, netCalls, localDir: LOCAL_DIR, localOnly: LOCAL_ONLY,
    note: 'Stock options only. Legacy-era underlying = near-month stock FUTURE close (underSrc=future); UDiFF era = UndrlygPric (underSrc=udiff). Volume kept: drop zero-volume rows before using a close.' }, null, 2));
  console.log('done');
})();
