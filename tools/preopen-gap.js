'use strict';
/* tools/preopen-gap.js — 09:15 પહેલાંની gap યાદી, 218 F&O stocks (owner 27-11-2026).
 *
 * NOTE: Dhan's "CAS Live Feed" turned out to be the CLOSING auction session (SDK cas_feed.py), not the pre-open,
 * and it needs its own WebSocket (the bot already uses all 5). The pre-open is read instead with the ordinary
 * Market Quote REST call (1 request for all 218 stocks, base Data plan):
 *   09:05 and 09:07:30  order collection: last price + total pending BUY vs SELL quantity (imbalance)
 *   09:13               after the 09:08 call-auction match: the discovered OPEN price → gap vs previous close
 *   09:16               first minute of trading (confirms or fades the gap)
 * Previous close = NSE bhavcopy close in data/events/events.db (official), fallback Dhan ohlc.close.
 * Output public/preopen-gap.json (gitignored) for /preopen-gap.html. INFO_ONLY, no order.
 *
 *   node tools/preopen-gap.js snap <label>      one snapshot now
 *   node tools/preopen-gap.js morning           09:05 / 09:07:30 / 09:13 / 09:16 then exit (task 09:00)
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'public', 'preopen-gap.json');
const IST = 330 * 60e3;
const istDay = (t) => new Date(t + IST).toISOString().slice(0, 10);
const SW = () => require(path.join(ROOT, 'safe-write.js'));

function universe() {
  const m = SW().readJsonSync(path.join(ROOT, 'data', 'dhan', 'instrument-map.json'), { fallback: null });
  const by = {}; for (const [sym, v] of Object.entries((m && m.map) || {})) if (v && v.equity && v.equity.securityId) by[String(v.equity.securityId)] = sym;
  return by;
}
function prevCloses(day) {
  const o = process.emitWarning; process.emitWarning = () => {};
  let db; try { db = new (require('node:sqlite').DatabaseSync)(path.join(ROOT, 'data', 'events', 'events.db'), { readOnly: true }); } finally { process.emitWarning = o; }
  const last = db.prepare('SELECT MAX(trade_date) d FROM price_daily WHERE trade_date < ?').get(day).d;
  const rows = db.prepare('SELECT s.nse_symbol sym, p.close c FROM price_daily p JOIN symbol s ON s.symbol_id = p.symbol_id WHERE p.trade_date = ?').all(last);
  db.close();
  const m = {}; for (const r of rows) m[r.sym] = r.c; return { date: last, close: m };
}

/** pure: one quote answer → rows */
function rowsFrom(data, by, prev) {
  const out = [];
  for (const [id, q] of Object.entries((data && data.NSE_EQ) || {})) {
    const sym = by[id]; if (!sym || !q) continue;
    const pc = prev[sym] || (q.ohlc && q.ohlc.close) || null;
    const open = q.ohlc && q.ohlc.open > 0 ? q.ohlc.open : null, ltp = q.last_price > 0 ? q.last_price : null;
    const px = open || ltp;
    const b = Number(q.buy_quantity) || 0, s = Number(q.sell_quantity) || 0;
    out.push({ sym, prevClose: pc, ltp, open, gapPct: px && pc ? Math.round((px / pc - 1) * 10000) / 100 : null,
      buyQty: b, sellQty: s, imb: b + s > 0 ? Math.round(((b - s) / (b + s)) * 1000) / 10 : null, lastTrade: q.last_trade_time || null });
  }
  return out;
}

async function snap(label, { now = Date.now(), fetchImpl = fetch } = {}) {
  const s = require(path.join(ROOT, 'dhan-auth.js')).readStored(); if (!s || !s.token) throw new Error('NO_TOKEN');
  const cid = String(JSON.parse(Buffer.from(s.token.split('.')[1], 'base64url').toString()).dhanClientId);
  const by = universe(); const day = istDay(now); const pc = prevCloses(day);
  const r = await fetchImpl('https://api.dhan.co/v2/marketfeed/quote', { method: 'POST',
    headers: { 'access-token': s.token, 'client-id': cid, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ NSE_EQ: Object.keys(by).map(Number) }) });
  const j = await r.json(); if (!r.ok) throw new Error((j && (j.errorCode || j.errorMessage)) || 'HTTP ' + r.status);
  const rows = rowsFrom(j.data, by, pc.close);
  const cur = SW().readJsonSync(OUT, { fallback: null });
  const book = cur && cur.day === day ? cur : { day, prevCloseDate: pc.date, snaps: {} };
  book.snaps[label] = { at: new Date(now).toISOString(), rows };
  book.generatedAt = new Date(now).toISOString(); book.infoOnly = true;
  book.source = 'Dhan Market Quote (REST) · previous close = NSE bhavcopy ' + pc.date;
  SW().writeJsonSync(OUT, book);
  return { label, rows: rows.length, withGap: rows.filter((x) => x.gapPct !== null).length };
}

async function morning() {
  const plan = [['09:05', 9 * 3600 + 5 * 60], ['09:07', 9 * 3600 + 7 * 60 + 30], ['09:13', 9 * 3600 + 13 * 60], ['09:16', 9 * 3600 + 16 * 60]];
  for (const [label, sec] of plan) {
    const t = Date.now(), d = new Date(t + IST), cur = d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds();
    if (cur > sec + 120) continue;
    if (cur < sec) await new Promise((r) => setTimeout(r, (sec - cur) * 1000));
    try { console.log(JSON.stringify(await snap(label))); } catch (e) { console.log(label, 'error', e.message); }
  }
}

module.exports = { rowsFrom, snap };
if (require.main === module) {
  const [cmd, label] = process.argv.slice(2);
  if (cmd === 'snap') snap(label || 'manual').then((x) => console.log(JSON.stringify(x))).catch((e) => { console.error(e.message); process.exit(1); });
  else if (cmd === 'morning') morning();
  else { console.log('usage: node tools/preopen-gap.js snap <label> | morning'); process.exit(2); }
}
