#!/usr/bin/env node
/* bt-bhav-history.js — fetch NSE F&O bhavcopy back to 2014, in ONE shape.
 *
 * NSE serves two different files over the period:
 *
 *   UDiFF   2024-07 onwards   /content/fo/BhavCopy_NSE_FO_0_0_0_YYYYMMDD_F_0000.csv.zip
 *   legacy  back to 2011      /content/historical/DERIVATIVES/YYYY/MMM/foDDMMMYYYYbhav.csv.zip
 *
 * Measured 2026-09-02: UDiFF 200 at 2024-01-08 and 404 at 2022-06-30; legacy 200
 * at 2011, 2013, 2014, 2015, 2019 and 2022. Both are public, no key, no cookie —
 * a browser User-Agent and Referer are enough.
 *
 * TWO COLUMNS THE LEGACY FILE DOES NOT HAVE, AND WHAT IS DONE ABOUT THEM
 *
 *   underlying price — filled from the index close file for the same date
 *     (ind_close_all_DDMMYYYY.csv, available back to at least 2014). Cross-checked
 *     on 2026-06-17: the index file says NIFTY closed 24085.7 and the UDiFF
 *     bhavcopy's own UndrlygPric says 24085.70. Two independent files agree, so
 *     the substitution is not a guess.
 *
 *   lot size — NOT filled, and deliberately left empty. NIFTY's lot has changed
 *     several times across this period. Inventing a number per era would put a
 *     silent assumption into every row of a twelve-year file. The consumer is
 *     expected to work in premium points per UNIT, which is lot-independent;
 *     lots are a position-sizing decision layered on top, not part of the edge.
 *
 * Everything is written into the UDiFF column positions so a reader never has to
 * know which era a row came from. Rows carry an era tag in the last column for
 * anyone who does.
 *
 * USAGE
 *   node bt-bhav-history.js                      2014-09-01 → today
 *   node bt-bhav-history.js 2019-01-01 2020-12-31
 *
 * Resumable: a date whose output already exists is skipped, so it can be stopped
 * and restarted without re-downloading.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUTDIR = path.join(__dirname, 'bt-data', process.env.BHAV_OUTDIR || 'bhav');
const IDXDIR = path.join(__dirname, 'bt-data', 'index');
const MANIFEST = path.join(__dirname, 'bt-data', process.env.BHAV_MANIFEST || 'bhav-manifest.json');

/* ── WHICH UNDERLYINGS ────────────────────────────────────────────────────────
 * The default is NIFTY alone, which is what every existing file in bt-data/bhav
 * holds, so nothing already downloaded changes meaning. BHAV_SYMBOLS widens it.
 *
 * The legacy files (before 2024-07) carry no underlying price, so each symbol
 * needs its own line in NSE's index close file. Those names are NOT guessable —
 * they were read out of the archive itself (bt-data/index): NSE renamed the whole
 * family from "CNX ..." to "Nifty ..." in late 2015, and there are near-misses
 * that must not match, such as "Nifty Financial Services 25/50" beside
 * "Nifty Financial Services". Each pattern below is anchored to the whole field. */
const INDEX_NAME = {
  NIFTY:      /^(nifty 50|cnx nifty),/i,
  BANKNIFTY:  /^(nifty bank|cnx bank),/i,
  FINNIFTY:   /^(nifty financial services),/i,
  MIDCPNIFTY: /^(nifty midcap select),/i,
};
const SYMBOLS = String(process.env.BHAV_SYMBOLS || 'NIFTY')
  .split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
for (const sym of SYMBOLS) {
  if (!INDEX_NAME[sym]) throw new Error('bhav: no index-close name known for ' + sym + ' — add it to INDEX_NAME rather than let the legacy era fill in a silent zero');
}
const SYMSET = new Set(SYMBOLS);
const FILE_PREFIX = process.env.BHAV_PREFIX || (SYMBOLS.length === 1 ? SYMBOLS[0].toLowerCase() : 'idx');

const H = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
  'Accept': 'text/csv,application/zip,*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Referer': 'https://www.nseindia.com/',
};
const MONTHS = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
const PAUSE_MS = Number(process.env.BHAV_PAUSE_MS || 250);   // polite to a public archive

/* ── zip: single-entry, read through the central directory ───────────────────
 * The local header's compressed size is 0 when a data descriptor is used, so the
 * sizes are taken from the central directory, which always has them. */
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

async function get(url, asBuffer) {
  const r = await fetch(url, { headers: H, signal: AbortSignal.timeout(30000) });
  if (!r.ok) return null;
  return asBuffer ? Buffer.from(await r.arrayBuffer()) : r.text();
}

const pad = (n) => String(n).padStart(2, '0');
const stampOf = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;

/* ── the index close, used to fill the underlying the legacy file omits ─────── */
async function indexClose(d, symbol = 'NIFTY') {
  const key = stampOf(d);
  const cached = path.join(IDXDIR, `${key}.csv`);
  let txt = null;
  if (fs.existsSync(cached)) txt = fs.readFileSync(cached, 'utf8');
  else {
    const url = `https://nsearchives.nseindia.com/content/indices/ind_close_all_${pad(d.getUTCDate())}${pad(d.getUTCMonth() + 1)}${d.getUTCFullYear()}.csv`;
    txt = await get(url, false);
    if (txt) { fs.mkdirSync(IDXDIR, { recursive: true }); fs.writeFileSync(cached, txt); }
  }
  if (!txt) return null;
  /* NSE renamed the index from "CNX Nifty" to "Nifty 50" in late 2015. Matching
   * only the new name silently lost every day before the rename — measured at
   * 293 days, and they were the OLDEST days, so the loss would have tilted a
   * twelve-year study toward recent years while looking like ordinary gaps.
   * The anchors matter: "CNX Nifty Junior" and "CNX Nifty Dividend" are
   * different indices and must not match. */
  const re = INDEX_NAME[symbol];
  if (!re) return null;
  const line = txt.split(/\r?\n/).find((l) => re.test(l));
  if (!line) return null;
  const c = line.split(',');
  const close = Number(c[5]);                     // Closing Index Value
  return Number.isFinite(close) && close > 0 ? close : null;
}

/* ── shape one legacy row into the UDiFF column positions ───────────────────── */
const UDIFF_WIDTH = 34;
function legacyToUdiff(cols, isoDate, underlying) {
  // legacy: INSTRUMENT,SYMBOL,EXPIRY_DT,STRIKE_PR,OPTION_TYP,OPEN,HIGH,LOW,CLOSE,
  //         SETTLE_PR,CONTRACTS,VAL_INLAKH,OPEN_INT,CHG_IN_OI,TIMESTAMP
  const expiry = new Date(cols[2] + ' UTC');
  if (isNaN(expiry)) return null;
  const iso = `${expiry.getUTCFullYear()}-${pad(expiry.getUTCMonth() + 1)}-${pad(expiry.getUTCDate())}`;
  const o = new Array(UDIFF_WIDTH).fill('');
  o[0] = isoDate; o[1] = isoDate; o[2] = 'FO'; o[3] = 'NSE'; o[4] = 'IDO';
  o[7] = cols[1];                    // TckrSymb
  o[9] = iso; o[10] = iso;           // XpryDt
  o[11] = cols[3];                   // StrkPric
  o[12] = cols[4];                   // OptnTp
  o[14] = cols[5]; o[15] = cols[6]; o[16] = cols[7]; o[17] = cols[8];  // O H L C
  o[18] = cols[8];                   // LastPric — legacy has no separate last
  o[20] = underlying == null ? '' : String(underlying);
  o[21] = cols[9];                   // SttlmPric
  o[22] = cols[12];                  // OpnIntrst
  o[23] = cols[13];                  // ChngInOpnIntrst
  o[24] = cols[10];                  // TtlTradgVol  (legacy CONTRACTS)
  o[28] = '';                        // lot size: absent, and not invented
  o[33] = 'legacy';                  // era tag, so a reader can tell
  return o.join(',');
}

async function fetchDay(d) {
  const stamp = stampOf(d);
  const out = path.join(OUTDIR, `${FILE_PREFIX}-${stamp}.csv`);
  if (fs.existsSync(out)) return { status: 'cached' };

  // 1. UDiFF
  const udiff = await get(`https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_${stamp}_F_0000.csv.zip`, true);
  if (udiff && udiff[0] === 0x50) {
    /* The symbol is column 7 and the option type column 12. The old line test
       (/,NIFTY,/) happened to be right for one symbol and would be wrong for a set:
       ",NIFTY," appears inside no other index name, but "NIFTYNXT50" and the stock
       rows would slip past a looser one. Columns do not have that problem. */
    const rows = unzipFirst(udiff).split(/\r?\n/)
      .filter((l) => {
        if (!/^[^,]*,[^,]*,FO,NSE,IDO,/.test(l)) return false;
        const c = l.split(',');
        return SYMSET.has(c[7]) && (c[12] === 'CE' || c[12] === 'PE');
      });
    if (rows.length) { fs.writeFileSync(out, rows.join('\n')); return { status: 'udiff', rows: rows.length }; }
  }

  // 2. legacy
  const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const url = `https://nsearchives.nseindia.com/content/historical/DERIVATIVES/${d.getUTCFullYear()}/${MONTHS[d.getUTCMonth()]}/fo${pad(d.getUTCDate())}${MONTHS[d.getUTCMonth()]}${d.getUTCFullYear()}bhav.csv.zip`;
  const leg = await get(url, true);
  if (!leg || leg[0] !== 0x50) return { status: 'holiday' };

  /* One index close per symbol. Reading NIFTY's close into a BANKNIFTY row would
     put a wrong underlying under every moneyness calculation in the study. */
  const under = {};
  for (const sym of SYMBOLS) under[sym] = await indexClose(d, sym);
  const rows = [];
  let missingUnderlying = 0;
  for (const line of unzipFirst(leg).split(/\r?\n/)) {
    const c = line.split(',');
    if (c[0] !== 'OPTIDX' || !SYMSET.has(c[1])) continue;
    if (c[4] !== 'CE' && c[4] !== 'PE') continue;
    if (under[c[1]] == null) { missingUnderlying++; continue; }
    const r = legacyToUdiff(c, iso, under[c[1]]);
    if (r) rows.push(r);
  }
  if (!rows.length) return { status: 'holiday' };
  fs.writeFileSync(out, rows.join('\n'));
  return { status: 'legacy', rows: rows.length, underlying: under[SYMBOLS[0]], missingUnderlying };
}

(async () => {
  fs.mkdirSync(OUTDIR, { recursive: true });
  const from = new Date((process.argv[2] || '2014-09-01') + 'T00:00:00Z');
  const to = new Date((process.argv[3] || new Date().toISOString().slice(0, 10)) + 'T00:00:00Z');

  const tally = { udiff: 0, legacy: 0, cached: 0, holiday: 0, err: 0, noUnderlying: 0 };
  let done = 0, total = 0;
  for (const d = new Date(from); d <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const w = d.getUTCDay(); if (w === 0 || w === 6) continue; total++;
  }
  console.log(`\nbhav-history — ${from.toISOString().slice(0, 10)} → ${to.toISOString().slice(0, 10)}, ${total} weekdays`);

  for (const d = new Date(from); d <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const w = d.getUTCDay(); if (w === 0 || w === 6) continue;
    let r;
    try { r = await fetchDay(new Date(d)); }
    catch (e) { r = { status: 'err', why: e.message }; }
    tally[r.status] = (tally[r.status] || 0) + 1;
    if (r.status === 'legacy' && r.underlying == null) tally.noUnderlying++;
    done++;
    if (done % 100 === 0 || done === total) {
      process.stdout.write(`  ${String(done).padStart(4)}/${total}  ` +
        `udiff ${tally.udiff}  legacy ${tally.legacy}  cached ${tally.cached}  ` +
        `holiday ${tally.holiday}  err ${tally.err}\n`);
    }
    if (r.status !== 'cached') await new Promise((s) => setTimeout(s, PAUSE_MS));
  }

  fs.writeFileSync(MANIFEST, JSON.stringify({
    builtAt: new Date().toISOString(),
    range: [from.toISOString().slice(0, 10), to.toISOString().slice(0, 10)],
    symbols: SYMBOLS,
    filePrefix: FILE_PREFIX,
    tally,
    note: 'legacy rows carry underlying from ind_close_all and NO lot size. Work in premium points per unit.',
  }, null, 2));

  console.log(`\n  files now on disk: ${fs.readdirSync(OUTDIR).filter((f) => f.endsWith('.csv')).length}`);
  if (tally.noUnderlying) console.log(`  WARNING: ${tally.noUnderlying} legacy day(s) had no index close — their underlying column is empty, not zero`);
  console.log(`  manifest: ${MANIFEST}\n`);
})();
