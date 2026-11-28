#!/usr/bin/env node
/**
 * bt-bhav-equity.js — twelve years of the STOCK side of every F&O stock, from NSE's own files.
 *
 *   node bt-bhav-equity.js [from=2014-09-01] [to=yesterday]
 *
 * Owner, 2026-10-08: "movement aave te pehla detection thay — stock ane stock-option ma evu
 * research banavo". bt-bhav-stocks.js already holds twelve years of stock OPTIONS; a move
 * study also needs what the options file does not carry: the stock's own high/low, volume,
 * number of trades, delivery %, and the stock FUTURE's open interest. Three public files a
 * day, no key, no login:
 *
 *   CM bhavcopy   OHLC, PREVIOUS CLOSE, traded qty, turnover, trades
 *                 (UDiFF from 2024-07-08, legacy cmDDMONYYYYbhav before)
 *   MTO           security-wise delivery position: deliverable qty and delivery %
 *   FO bhavcopy   stock futures (FUTSTK / STF): OI and change in OI summed over ALL expiries,
 *                 so a roll from one month to the next is not counted as a build-up
 *
 * PREVIOUS CLOSE IS RAW (corrected 2026-10-08)
 *   The prevClose column is stored as NSE publishes it, and NSE publishes the RAW previous
 *   close in BOTH eras, NOT one adjusted for splits/bonuses (measured: INFY 2015-06-15 legacy
 *   1:1 bonus, close 990.45 vs prevClose 1975.05; RELIANCE 2024-10-28 UDiFF 1:1 bonus likewise).
 *   So close / prevClose − 1 is a fake −50% on such ex-dates; a study must detect the
 *   corporate-action factor itself (bt-premove.js detectCA does). This file only stores data.
 *
 * UNIVERSE
 *   Only the stocks that have a stock future THAT DAY — the F&O list as it actually was,
 *   so stocks that left F&O (or the market) are kept for the years they were in it.
 *
 * OUTPUT
 *   bt-data/bhav-equity/eq-YYYYMMDD.csv.gz — one row per F&O stock per day. Cached days are
 *   skipped, so the run can be stopped and resumed. A day with no CM file is a holiday.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUTDIR = path.join(__dirname, 'bt-data', 'bhav-equity');
const MANIFEST = path.join(__dirname, 'bt-data', 'bhav-equity-manifest.json');
const PAUSE_MS = Number(process.env.BHAV_PAUSE_MS || 150);
const H = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
  'Accept': 'text/csv,application/zip,*/*', 'Accept-Language': 'en-US,en;q=0.9', 'Referer': 'https://www.nseindia.com/',
};
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const HEADER = 'date,sym,open,high,low,close,prevClose,vol,turnover,trades,delivQty,delivPct,futOi,futChgOi,futVol,futNearClose,futNearExp';
const pad = (n) => String(n).padStart(2, '0');
const num = (v) => { const x = Number(String(v ?? '').trim()); return Number.isFinite(x) ? x : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* the same single-entry zip reader as bt-bhav-stocks.js */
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
const isZip = (b) => b && b[0] === 0x50 && b[1] === 0x4b;
const isoOfLegacy = (s) => { const x = new Date(String(s).trim() + ' UTC'); return isNaN(x) ? null : x.toISOString().slice(0, 10); };

/* stock futures: OI summed over every expiry, plus the nearest contract's close */
function futuresOf(foText, iso, udiff) {
  const by = new Map();
  for (const line of foText.split(/\r?\n/)) {
    const c = line.split(',');
    let sym, exp, close, oi, chg, vol;
    if (udiff) {
      if (c[4] !== 'STF') continue;
      sym = c[7]; exp = c[9]; close = num(c[17]); oi = num(c[22]); chg = num(c[23]); vol = num(c[24]);
    } else {
      if (c[0] !== 'FUTSTK') continue;
      sym = c[1]; exp = isoOfLegacy(c[2]); close = num(c[8]); oi = num(c[12]); chg = num(c[13]); vol = num(c[10]);
    }
    if (!sym || !exp || exp < iso) continue;
    const f = by.get(sym) || { oi: 0, chg: 0, vol: 0, nearExp: null, nearClose: null };
    f.oi += oi || 0; f.chg += chg || 0; f.vol += vol || 0;
    if (close > 0 && (!f.nearExp || exp < f.nearExp)) { f.nearExp = exp; f.nearClose = close; }
    by.set(sym, f);
  }
  return by;
}

/* MTO: security-wise delivery, EQ series only */
function deliveryOf(text) {
  const by = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    const c = line.split(',');
    if (c[0] !== '20' || (c[3] || '').trim() !== 'EQ') continue;
    by.set(c[2].trim(), { q: num(c[5]), pct: num(c[6]) });
  }
  return by;
}

async function fetchDay(d) {
  const Y = d.getUTCFullYear(), M = d.getUTCMonth(), D = d.getUTCDate();
  const stamp = `${Y}${pad(M + 1)}${pad(D)}`;
  const iso = `${Y}-${pad(M + 1)}-${pad(D)}`;
  const file = path.join(OUTDIR, `eq-${stamp}.csv.gz`);
  if (fs.existsSync(file)) return { status: 'cached' };

  /* 1. CM: UDiFF first, then legacy. No CM file = no trading day. */
  let cm = new Map(), era = null;
  const cu = await get(`https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_${stamp}_F_0000.csv.zip`);
  if (isZip(cu)) {
    era = 'udiff';
    for (const line of unzipFirst(cu).split(/\r?\n/)) {
      const c = line.split(',');
      if (c[8] !== 'EQ') continue;
      cm.set(c[7], { o: num(c[14]), h: num(c[15]), l: num(c[16]), c: num(c[17]), p: num(c[19]), v: num(c[24]), t: num(c[25]), n: num(c[26]) });
    }
  } else {
    const cl = await get(`https://nsearchives.nseindia.com/content/historical/EQUITIES/${Y}/${MONTHS[M]}/cm${pad(D)}${MONTHS[M]}${Y}bhav.csv.zip`);
    if (!isZip(cl)) return { status: 'holiday' };
    era = 'legacy';
    for (const line of unzipFirst(cl).split(/\r?\n/)) {
      const c = line.split(',');
      if (c[1] !== 'EQ') continue;
      cm.set(c[0], { o: num(c[2]), h: num(c[3]), l: num(c[4]), c: num(c[5]), p: num(c[7]), v: num(c[8]), t: num(c[9]), n: num(c[11]) });
    }
  }
  if (!cm.size) return { status: 'holiday' };
  await sleep(PAUSE_MS);

  /* 2. FO: the stock futures, which also define the day's F&O universe */
  let futs = null;
  const fu = await get(`https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_${stamp}_F_0000.csv.zip`);
  if (isZip(fu)) futs = futuresOf(unzipFirst(fu), iso, true);
  else {
    const fl = await get(`https://nsearchives.nseindia.com/content/historical/DERIVATIVES/${Y}/${MONTHS[M]}/fo${pad(D)}${MONTHS[M]}${Y}bhav.csv.zip`);
    if (isZip(fl)) futs = futuresOf(unzipFirst(fl), iso, false);
  }
  if (!futs || !futs.size) return { status: 'no-fo' };      // counted, not guessed
  await sleep(PAUSE_MS);

  /* 3. MTO: delivery. Missing = null delivery, the day is still kept. */
  const mto = await get(`https://nsearchives.nseindia.com/archives/equities/mto/MTO_${pad(D)}${pad(M + 1)}${Y}.DAT`);
  const deliv = deliveryOf(mto ? mto.toString('utf8') : '');

  const lines = []; let noCm = 0;
  for (const [sym, f] of futs) {
    const e = cm.get(sym);
    if (!e || !(e.c > 0)) { noCm++; continue; }
    const dv = deliv.get(sym) || {};
    lines.push([iso, sym, e.o, e.h, e.l, e.c, e.p, e.v, e.t, e.n, dv.q ?? '', dv.pct ?? '', f.oi, f.chg, f.vol, f.nearClose ?? '', f.nearExp ?? ''].join(','));
  }
  fs.writeFileSync(file, zlib.gzipSync(HEADER + '\n' + lines.join('\n')));
  return { status: era, rows: lines.length, noCm, deliv: deliv.size > 0 };
}

(async () => {
  fs.mkdirSync(OUTDIR, { recursive: true });
  const from = new Date((process.argv[2] || '2014-09-01') + 'T00:00:00Z');
  const yday = new Date(Date.now() + 5.5 * 3600e3 - 86400e3).toISOString().slice(0, 10);
  const to = new Date((process.argv[3] || yday) + 'T00:00:00Z');
  const tally = { udiff: 0, legacy: 0, cached: 0, holiday: 0, 'no-fo': 0, err: 0, rows: 0, noCm: 0, noDelivery: 0 };
  const errors = [];
  let total = 0, done = 0;
  for (const d = new Date(from); d <= to; d.setUTCDate(d.getUTCDate() + 1)) { const w = d.getUTCDay(); if (w !== 0 && w !== 6) total++; }
  console.log(`bhav-equity — ${from.toISOString().slice(0, 10)} → ${to.toISOString().slice(0, 10)}, ${total} weekdays`);
  for (const d = new Date(from); d <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const w = d.getUTCDay(); if (w === 0 || w === 6) continue;
    let r;
    try { r = await fetchDay(new Date(d)); } catch (e) { r = { status: 'err', why: e.message }; errors.push(`${d.toISOString().slice(0, 10)} ${e.message}`); }
    tally[r.status] = (tally[r.status] || 0) + 1;
    tally.rows += r.rows || 0; tally.noCm += r.noCm || 0;
    if ((r.status === 'udiff' || r.status === 'legacy') && !r.deliv) tally.noDelivery++;
    done++;
    if (done % 100 === 0 || done === total) console.log(`  ${String(done).padStart(4)}/${total}  udiff ${tally.udiff}  legacy ${tally.legacy}  cached ${tally.cached}  holiday ${tally.holiday}  no-fo ${tally['no-fo']}  err ${tally.err}  rows ${tally.rows}  no-delivery-days ${tally.noDelivery}`);
    if (r.status !== 'cached') await sleep(PAUSE_MS);
  }
  fs.writeFileSync(MANIFEST, JSON.stringify({ builtAt: new Date().toISOString(), range: [from.toISOString().slice(0, 10), to.toISOString().slice(0, 10)], tally, errors: errors.slice(0, 50),
    note: 'F&O stocks only (those with a stock future that day). prevClose is NSE\'s RAW previous close in both eras (NOT adjusted for splits/bonuses: close/prevClose-1 is fake on ex-dates; detect the factor, see bt-premove.js). futOi/futChgOi summed over all expiries.' }, null, 2));
  console.log('done');
})();
