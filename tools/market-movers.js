'use strict';
/* tools/market-movers.js — Dhan Market Movers (Pro plan) every minute, with "first seen" times (owner 27-11-2026).
 *
 * Per poll (4 calls): stock options TOP_VOLUME and OI_GAINERS (current monthly expiry, F&O stocks),
 * F&O stocks PRICE_GAINERS and PRICE_LOSERS. Each list keeps up to 100 rows.
 * For every row the collector remembers when it FIRST appeared in that list today and at what price,
 * so the page shows who just entered (🟢 new) and how far it has run since.
 *   data/market-movers/YYYY-MM-DD.jsonl   one compact snapshot per poll
 *   data/market-movers/first-YYYY-MM-DD.json  first-seen book
 *   public/market-movers.json             latest lists + first-seen (gitignored) for /market-movers.html
 * INFO_ONLY. Token read like the bot reads it, never printed. DH-902 → PLAN_REQUIRED, 30-min backoff.
 *
 *   node tools/market-movers.js once | loop
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIR = () => process.env.MOVERS_DIR || path.join(ROOT, 'data', 'market-movers');
const OUT = path.join(ROOT, 'public', 'market-movers.json');
const IST = 330 * 60e3;
const istDay = (t) => new Date(t + IST).toISOString().slice(0, 10);
const istHm = (t) => new Date(t + IST).toISOString().slice(11, 16);

const LISTS = [
  { id: 'optVolume', title: 'Stock options — top volume', body: (exp) => ({ exchangeSegment: 'NSE_FNO', instrument: ['OPTSTK'], category: 'TOP_VOLUME', expiry: exp, universe: 'FNO_STOCKS', limit: 100 }) },
  { id: 'optOiGain', title: 'Stock options — OI gainers', body: (exp) => ({ exchangeSegment: 'NSE_FNO', instrument: ['OPTSTK'], category: 'OI_GAINERS', expiry: exp, universe: 'FNO_STOCKS', limit: 100 }) },
  { id: 'eqGainers', title: 'F&O stocks — price gainers', body: () => ({ exchangeSegment: 'NSE_EQ', instrument: ['EQUITY'], category: 'PRICE_GAINERS', universe: 'FNO_STOCKS', limit: 100 }) },
  { id: 'eqLosers', title: 'F&O stocks — price losers', body: () => ({ exchangeSegment: 'NSE_EQ', instrument: ['EQUITY'], category: 'PRICE_LOSERS', universe: 'FNO_STOCKS', limit: 100 }) },
];

function credentials() {
  const s = require(path.join(ROOT, 'dhan-auth.js')).readStored(); if (!s || !s.token) return null;
  try { return { token: s.token, clientId: String(JSON.parse(Buffer.from(s.token.split('.')[1], 'base64url').toString()).dhanClientId) }; } catch (e) { return null; }
}
function currentExpiry(now) {
  const m = require(path.join(ROOT, 'safe-write.js')).readJsonSync(path.join(ROOT, 'data', 'dhan', 'instrument-map.json'), { fallback: null });
  const ex = new Set(); for (const v of Object.values((m && m.map) || {})) for (const e of ((v && v.options && v.options.expiries) || [])) ex.add(e);
  return [...ex].sort().find((e) => e >= istDay(now)) || null;
}

/** compact row; type-agnostic */
function slim(r, i) {
  return { rank: i + 1, id: String(r.securityId), name: r.displayName || r.tradingSymbol, sym: r.tradingSymbol ? String(r.tradingSymbol).split('-')[0] : null,
    ltp: r.ltp, chg: r.changePercent != null ? Math.round(r.changePercent * 100) / 100 : null, vol: r.volume ?? null, oi: r.openInterest ?? null,
    oiChg: r.openInterestChangePercent != null ? Math.round(r.openInterestChangePercent * 100) / 100 : null, und: r.underlyingLtp ?? null, strike: r.strikePrice ?? null, expiry: r.expiry ?? null };
}

/** first-seen book update (pure): book[list][id] = {hm, t, ltp, chg, rank} */
function mark(book, list, rows, now) {
  const b = book[list] || (book[list] = {}); const fresh = [];
  for (const r of rows) if (!b[r.id]) { b[r.id] = { hm: istHm(now), t: now, ltp: r.ltp, chg: r.chg, rank: r.rank }; fresh.push(r.id); }
  return fresh;
}

async function pollOnce({ now = Date.now(), fetchImpl = fetch, creds = credentials(), dir = DIR(), expiry } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const day = istDay(now); const bookFile = path.join(dir, 'first-' + day + '.json');
  const SW = require(path.join(ROOT, 'safe-write.js'));
  const book = SW.readJsonSync(bookFile, { fallback: {} }) || {};
  const res = { at: new Date(now).toISOString(), ok: true, code: null, lists: {} };
  if (!creds) { res.ok = false; res.code = 'NO_TOKEN'; return res; }
  const exp = expiry || currentExpiry(now);
  const snap = { t: now, lists: {} };
  for (const L of LISTS) {
    const r = await fetchImpl('https://api.dhan.co/v2/data/marketmovers', { method: 'POST',
      headers: { 'access-token': creds.token, 'client-id': creds.clientId, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ dhanClientId: creds.clientId, ...L.body(exp) }) });
    const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (e) { j = null; }
    if (!r.ok) { res.ok = false; res.code = j && j.errorCode === 'DH-902' ? 'PLAN_REQUIRED' : (j && j.errorCode) || 'HTTP_' + r.status; res.message = j && j.errorMessage; break; }
    const rows = ((j && j.data) || []).map(slim);
    snap.lists[L.id] = rows; res.lists[L.id] = { n: rows.length, fresh: mark(book, L.id, rows, now).length };
    await new Promise((x) => setTimeout(x, 250));
  }
  if (Object.keys(snap.lists).length) {
    fs.appendFileSync(path.join(dir, day + '.jsonl'), JSON.stringify(snap) + '\n');
    SW.writeJsonSync(bookFile, book);
    const out = { generatedAt: res.at, day, expiry: exp, infoOnly: true, source: 'Dhan Market Movers API (Pro plan)', status: res,
      lists: LISTS.map((L) => ({ id: L.id, title: L.title, rows: (snap.lists[L.id] || []).map((x) => ({ ...x, first: (book[L.id] || {})[x.id] || null })) })) };
    SW.writeJsonSync(OUT, out);
  }
  return res;
}

module.exports = { slim, mark, pollOnce, LISTS };

if (require.main === module) {
  const cmd = process.argv[2] || 'once';
  if (cmd === 'loop') {
    (async () => {
      let wait = 60e3;
      for (;;) {
        const t = Date.now(); const d = new Date(t + IST), m = d.getUTCHours() * 60 + d.getUTCMinutes(), wd = d.getUTCDay();
        if (wd >= 1 && wd <= 5 && m >= 555 && m <= 930) {
          try { const s = await pollOnce(); console.log(JSON.stringify(s)); wait = s.code === 'PLAN_REQUIRED' || s.code === 'NO_TOKEN' ? 30 * 60e3 : 60e3; }
          catch (e) { console.log('error', e.message); wait = 60e3; }
        } else if (m > 930) break;
        await new Promise((r) => setTimeout(r, wait));
      }
    })();
  } else pollOnce().then((s) => console.log(JSON.stringify(s))).catch((e) => { console.error(e.message); process.exit(1); });
}
