'use strict';
/**
 * dhan-contracts — the broker's contract master, read as contract rows.
 *
 * WHY
 *
 *   The Instrument Registry is the single source of truth for lot, tick, strike step
 *   and expiry type, and `preflight-registry.js` exists to catch the day the broker
 *   disagrees with it. That check was still asking UPSTOX after the feed moved to Dhan
 *   (docs/181 §9), which means it was verifying the registry against a broker the bot
 *   no longer trades through — a green light for the wrong exchange.
 *
 *   Dhan publishes its whole contract master as a public CSV, no token needed. Every
 *   field the drift check compares is in it:
 *
 *     LOT_SIZE  TICK_SIZE  SM_EXPIRY_DATE  STRIKE_PRICE  EXPIRY_FLAG  UNDERLYING_SYMBOL
 *
 *   MEASURED 2026-09-25 against the registry: NIFTY lot 65 tick 5, SENSEX lot 20
 *   tick 5 — the registry's exact values, from a second independent broker.
 *
 *   EXPIRY_FLAG carries W, M, Q and H — weekly, monthly, quarterly, half-yearly.
 *   Only W answers the question the registry asks ("does this underlying have weekly
 *   expiries?"); the long-dated flags are not weekly and are not monthly either, so
 *   they are counted as neither rather than folded into one of them.
 *
 * WHAT IT REFUSES TO DO
 *
 *   It will not fetch. A master older than the caller allows is REPORTED as stale and
 *   the caller decides; silently trading on a week-old contract master is exactly the
 *   failure this file exists to prevent. `refresh()` downloads on request.
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

const DIR = () => path.join(__dirname, 'data', 'dhan');
const CSV = () => path.join(DIR(), 'api-scrip-master-detailed.csv');
const URL = 'https://images.dhan.co/api-data/api-scrip-master-detailed.csv';

/* Column positions, from the header of the file itself. They are checked against the
   header on every read, because a silently reordered column is a silently wrong lot. */
const WANT = {
  EXCH_ID: 0, SEGMENT: 1, SECURITY_ID: 2, INSTRUMENT: 4, UNDERLYING_SYMBOL: 6,
  LOT_SIZE: 11, SM_EXPIRY_DATE: 12, STRIKE_PRICE: 13, OPTION_TYPE: 14, TICK_SIZE: 15, EXPIRY_FLAG: 16,
};

let _cache = null;   // { mtimeMs, bySymbol: Map<symbol, rows[]> }

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };

/** Parse the master once and index it by underlying symbol. */
function _load() {
  const file = CSV();
  const st = fs.statSync(file);
  if (_cache && _cache.mtimeMs === st.mtimeMs) return _cache;

  const text = fs.readFileSync(file, 'utf8');
  const nl = text.indexOf('\n');
  const header = text.slice(0, nl).replace(/\r$/, '').split(',');
  for (const [name, idx] of Object.entries(WANT)) {
    if (header[idx] !== name) {
      throw new Error(`dhan-contracts: the master's columns moved — expected ${name} at ${idx}, found ${header[idx]}. Refusing to read lot sizes out of the wrong column.`);
    }
  }

  const bySymbol = new Map();
  let pos = nl + 1;
  while (pos < text.length) {
    let end = text.indexOf('\n', pos);
    if (end < 0) end = text.length;
    const line = text.slice(pos, end);
    pos = end + 1;
    if (!line) continue;
    const c = line.split(',');
    const kind = c[WANT.INSTRUMENT];
    if (kind !== 'OPTIDX' && kind !== 'OPTSTK') continue;
    const sym = c[WANT.UNDERLYING_SYMBOL];
    if (!sym) continue;
    const flag = c[WANT.EXPIRY_FLAG];
    const row = {
      lot_size: num(c[WANT.LOT_SIZE]),
      tick_size: num(c[WANT.TICK_SIZE]),
      expiry: (c[WANT.SM_EXPIRY_DATE] || '').slice(0, 10) || null,
      strike_price: num(c[WANT.STRIKE_PRICE]),
      option_type: c[WANT.OPTION_TYPE] || null,
      weekly: flag === 'W',
      expiryFlag: flag || null,
      securityId: c[WANT.SECURITY_ID] || null,
      exchange: c[WANT.EXCH_ID] || null,
      instrument: kind,
    };
    let arr = bySymbol.get(sym);
    if (!arr) { arr = []; bySymbol.set(sym, arr); }
    arr.push(row);
  }

  _cache = { mtimeMs: st.mtimeMs, builtAt: new Date(st.mtimeMs).toISOString(), bySymbol };
  return _cache;
}

/**
 * Live option contracts for one underlying, in the shape registry-drift.js reads.
 *
 * Expired rows are dropped. A master that still lists last month's contracts would
 * make "nearest expiry" a date in the past, and the strike interval would then be
 * measured on a dead chain.
 */
function contracts(symbol, { today = null } = {}) {
  const sym = String(symbol || '').trim().toUpperCase();
  const day = today || new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const rows = _load().bySymbol.get(sym) || [];
  return rows.filter((r) => r.expiry && r.expiry >= day);
}

/** How old the master on disk is, in hours, and whether it was built today (IST). */
function age() {
  try {
    const st = fs.statSync(CSV());
    const builtDay = new Date(st.mtimeMs + 5.5 * 3600e3).toISOString().slice(0, 10);
    const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
    return { exists: true, builtAt: new Date(st.mtimeMs).toISOString(), hours: +((Date.now() - st.mtimeMs) / 3600e3).toFixed(1), fromToday: builtDay === today, bytes: st.size };
  } catch (_) {
    return { exists: false, builtAt: null, hours: null, fromToday: false, bytes: 0 };
  }
}

/** Download a fresh master. Public file, no token. Returns the new age(). */
function refresh() {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(DIR(), { recursive: true });
    const tmp = CSV() + '.tmp';
    const out = fs.createWriteStream(tmp);
    https.get(URL, { timeout: 120000 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`Dhan master HTTP ${res.statusCode}`)); }
      res.pipe(out);
      out.on('finish', () => {
        out.close(() => {
          try { fs.renameSync(tmp, CSV()); _cache = null; resolve(age()); }
          catch (e) { reject(e); }
        });
      });
    }).on('error', (e) => { try { fs.unlinkSync(tmp); } catch (_) {} reject(e); });
  });
}

/** Every underlying the master carries options for. */
function symbols() { return [..._load().bySymbol.keys()].sort(); }

module.exports = { contracts, symbols, age, refresh, CSV, URL };
