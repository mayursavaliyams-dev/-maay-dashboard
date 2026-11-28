'use strict';
/* OPTION FLOW — BIG PLAYER BUILD-UP from the two newest held NSE F&O bhavcopy files (end of day, INFO_ONLY, 0 network, 0 Dhan).
 * Per stock: the futures contract with the largest OI -> price change % (close vs the SAME contract's close in the previous
 * file; the file's own PrvsClsgPric column equals the close on some days, so it is not used) + OI change % (ChngInOpnIntrst)
 * -> LONG_BUILDUP / SHORT_BUILDUP / SHORT_COVERING / LONG_UNWINDING (O.buildup). Side is always WAIT. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const O = require('./optflow');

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

function head(csv) {
  const lines = csv.split(/\r?\n/).filter(Boolean);
  const h = lines.shift().replace(/^﻿/, '').split(',').map((s) => s.trim());
  return { lines, ix: (n) => h.indexOf(n) };
}

/** "SYM|EXPIRY" -> close for every stock future of one csv */
function closes(csv) {
  const { lines, ix } = head(csv);
  const t = ix('FinInstrmTp'), s = ix('TckrSymb'), e = ix('XpryDt'), c = ix('ClsPric');
  const m = new Map();
  if ([t, s, e, c].some((v) => v < 0)) return m;
  for (const l of lines) { const x = l.split(','); if (x[t] === 'STF') m.set(x[s] + '|' + x[e], Number(x[c])); }
  return m;
}

/** csv text (+ previous file's closes map) -> {day, rows}; stock futures only, rows sorted by |OI change %| */
function parse(csv, prevCloses) {
  const { lines, ix } = head(csv);
  const I = { tp: ix('FinInstrmTp'), sym: ix('TckrSymb'), exp: ix('XpryDt'), cls: ix('ClsPric'), oi: ix('OpnIntrst'), chg: ix('ChngInOpnIntrst'), day: ix('TradDt') };
  if (Object.values(I).some((v) => v < 0)) return { day: null, rows: [] };
  const best = new Map();
  let day = null;
  for (const l of lines) {
    const c = l.split(',');
    if (c[I.tp] !== 'STF') continue;
    day = c[I.day];
    const oi = Number(c[I.oi]);
    const cur = best.get(c[I.sym]);
    if (!Number.isFinite(oi) || (cur && cur.oi >= oi)) continue;
    best.set(c[I.sym], { symbol: c[I.sym], expiry: c[I.exp], close: Number(c[I.cls]), prevClose: prevCloses ? prevCloses.get(c[I.sym] + '|' + c[I.exp]) : undefined, oi, oiChg: Number(c[I.chg]) });
  }
  const rows = [];
  for (const r of best.values()) {
    const prevOi = r.oi - r.oiChg;
    r.priceChgPct = r.prevClose > 0 ? +((r.close - r.prevClose) / r.prevClose * 100).toFixed(2) : null;
    r.oiChgPct = prevOi > 0 ? +(r.oiChg / prevOi * 100).toFixed(2) : null;
    r.state = (r.priceChgPct == null || r.oiChgPct == null) ? null : O.buildup(r.priceChgPct, r.oiChgPct);
    r.side = 'WAIT';
    if (r.state) rows.push(r);
  }
  rows.sort((a, b) => Math.abs(b.oiChgPct) - Math.abs(a.oiChgPct));
  return { day, rows };
}

/** zip files under <root>/bt-data/fo-bhav-raw/YYYY/MM, newest first */
function files(root, n) {
  const base = path.join(root, 'bt-data', 'fo-bhav-raw');
  const pick = (d) => { try { return fs.readdirSync(d).sort(); } catch (_) { return []; } };
  const out = [];
  for (const y of pick(base).reverse()) for (const m of pick(path.join(base, y)).reverse()) {
    for (const f of pick(path.join(base, y, m)).filter((x) => /\.zip$/i.test(x)).reverse()) {
      out.push(path.join(base, y, m, f));
      if (out.length >= n) return out;
    }
  }
  return out;
}

function load(root) {
  const [f1, f0] = files(root, 2);
  if (!f1) return { day: null, rows: [], file: null };
  try {
    const prev = f0 ? closes(unzipFirst(fs.readFileSync(f0))) : null;
    return { ...parse(unzipFirst(fs.readFileSync(f1)), prev), file: path.basename(f1), prevFile: f0 ? path.basename(f0) : null };
  } catch (e) { return { day: null, rows: [], file: path.basename(f1), error: e.message }; }
}

module.exports = { parse, closes, load, files };
