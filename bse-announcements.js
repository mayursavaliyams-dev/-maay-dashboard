'use strict';
/**
 * bse-announcements — BSE corporate announcements, one scrip at a time.
 *
 * docs/139 measured the shape of this source: the market-wide call returns
 * HTTP 200 and two bytes — `{}` — on every date window. With a scrip code it
 * returns rows at once, no cookie needed, but only with `Origin` and `Referer`
 * set (dropping them gave 404). So BSE cannot be polled market-wide; it is
 * polled for the symbols a caller names, and the caller decides how many.
 *
 * Scrip codes come from market-data/india_stock_master.json (`nse_symbol` →
 * `bse_code`): 208 of the 210 F&O symbols have one. A symbol without a code is
 * reported as NO_SCRIP_CODE, which is not "no announcements".
 *
 * Rows are returned as the exchange states them. Nothing here classifies a BSE
 * category into a lane event — none of BSE's category names has been observed
 * often enough to map, and a guessed class on an exchange filing is worse than
 * none (filing-events.js). They are surfaced and counted.
 */

const fs = require('fs');
const path = require('path');

const API = 'https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/w';
const H = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Origin': 'https://www.bseindia.com',
  'Referer': 'https://www.bseindia.com/',
};
const TIMEOUT_MS = Number(process.env.BSE_ANN_TIMEOUT_MS || 20000);
const MIN_GAP_MS = Number(process.env.BSE_ANN_MIN_GAP_MS || 300000);   // per scrip

const ymd = (d) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');

/* "2026-09-10T19:39:13.183" — IST with no zone. */
function parseAt(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(String(s || ''));
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - 5.5 * 3600e3;
  return Number.isFinite(t) ? t : null;
}

function loadScripCodes(file) {
  const f = file || path.join(__dirname, 'market-data', 'india_stock_master.json');
  const map = new Map();
  let error = null;
  try {
    /* safe-write's validated reader: a corrupt master throws and lands in `error`. */
    const rows = require('./safe-write').readJsonSync(f, {});
    for (const r of Array.isArray(rows) ? rows : []) {
      const sym = String(r.nse_symbol || '').trim().toUpperCase();
      const code = String(r.bse_code || '').trim();
      if (sym && /^\d+$/.test(code)) map.set(sym, code);
    }
  } catch (e) { error = e.message; }
  return { map, error };
}

class BseAnnouncements {
  constructor(opts = {}) {
    this.fetchImpl = opts.fetch || globalThis.fetch;
    this.minGapMs = Number.isFinite(Number(opts.minGapMs)) ? Number(opts.minGapMs) : MIN_GAP_MS;
    const codes = opts.scripCodes instanceof Map ? { map: opts.scripCodes, error: null } : loadScripCodes(opts.masterFile);
    this.codes = codes.map; this.codesError = codes.error;
    this._cache = new Map();      // symbol -> { at, result }
    this._stats = { calls: 0, ok: 0, failed: 0, cached: 0, noCode: 0, rows: 0 };
    this._lastError = null;
  }

  status() {
    return { source: 'BSE corporate announcements (per scrip)', tier: 'PRIMARY',
             works: this._stats.ok > 0, scripCodes: this.codes.size, scripCodesError: this.codesError,
             lastError: this._lastError, stats: { ...this._stats }, cached: this._cache.size,
             note: 'market-wide polling is not possible (returns {}); only named symbols are fetched' };
  }

  async get(symbol, { force = false, days = 7 } = {}) {
    const sym = String(symbol || '').trim().toUpperCase();
    const fail = (reason, detail) => { this._stats.failed++; this._lastError = `${reason}: ${detail}`;
      return { ok: false, symbol: sym, rows: [], reason, detail, cached: false }; };
    if (!sym) return fail('NO_SYMBOL', 'empty symbol');
    const code = this.codes.get(sym);
    if (!code) {
      this._stats.noCode++;
      return { ok: false, symbol: sym, rows: [], cached: false, reason: this.codesError ? 'NO_MASTER' : 'NO_SCRIP_CODE',
               detail: this.codesError ? `stock master unreadable: ${this.codesError}` : 'no BSE code for this symbol in the stock master — this is not "no announcements"' };
    }
    const hit = this._cache.get(sym);
    if (!force && hit && Date.now() - hit.at < this.minGapMs) { this._stats.cached++; return { ...hit.result, cached: true }; }

    this._stats.calls++;
    const to = new Date(), from = new Date(to.getTime() - days * 86400e3);
    const url = `${API}?pageno=1&strCat=-1&strPrevDate=${ymd(from)}&strScrip=${code}&strSearch=P&strToDate=${ymd(to)}&strType=C&subcategory=-1`;
    try {
      const r = await this.fetchImpl(url, { headers: H, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const txt = await r.text();
      if (!r.ok) return fail('HTTP_' + r.status, 'BSE refused the request');
      let j; try { j = JSON.parse(txt); } catch (e) { return fail('NOT_JSON', `${txt.length} bytes (${e.message})`); }
      const rows = (Array.isArray(j.Table) ? j.Table : []).map((x) => ({
        id: `bse:${x.NEWSID || `${x.SCRIP_CD}|${x.NEWS_DT}|${x.NEWSSUB}`}`,
        symbol: sym, scripCode: String(x.SCRIP_CD || code), company: x.SLONGNAME || null,
        category: x.CATEGORYNAME || null, subCategory: x.SUBCATNAME || null,
        title: x.NEWSSUB || x.HEADLINE || null, text: x.HEADLINE || null,
        attachment: x.ATTACHMENTNAME ? `https://www.bseindia.com/xml-data/corpfiling/AttachLive/${x.ATTACHMENTNAME}` : null,
        at: parseAt(x.NEWS_DT || x.DissemDT), atRaw: x.NEWS_DT || null,
      }));
      this._stats.ok++; this._stats.rows += rows.length; this._lastError = null;
      const result = { ok: true, symbol: sym, scripCode: code, rows, reason: null, detail: null, cached: false, at: Date.now() };
      this._cache.set(sym, { at: Date.now(), result });
      return result;
    } catch (e) { return fail('UNREACHABLE', e.message); }
  }
}

module.exports = { BseAnnouncements, loadScripCodes, parseAt, API };
