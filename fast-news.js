'use strict';
/**
 * fast-news — the owner's OWN fast sources (owner, 02-10: "90% of the news sources are not with
 * you; a lot of news reaches us first, and some never reaches you at all").
 *
 * The owner gets news first from WhatsApp groups / the broker app and TV (CNBC Awaaz, Zee Business).
 * The bot cannot log into WhatsApp, a broker app or TV, and it never will (no credentials are handled
 * here). One way in, READ ONLY:
 *
 *   PASTE: anything from WhatsApp, the broker app or TV is pasted on the News Speed page
 *   (from the PC or a phone on the same Wi-Fi) with the time the owner got it.
 *
 * TELEGRAM REMOVED: the public-channel reader (Telegram web previews every 60 s, added 02-10) was removed by
 * the owner (Telegram out of the whole program 2026-09-14, re-confirmed A16 2026-10-12). This module
 * makes no network request at all; setChannels() refuses with TELEGRAM_REMOVED (HTTP 410 on the route).
 * Rows already on disk stay readable (history is never deleted).
 *
 * news-speed.js then answers the owner's question with data: for each item, did the NSE filing
 * and the newspapers reach the bot BEFORE or AFTER the owner's source, by how many minutes, and
 * which items never reached the bot at all.
 */
const fs = require('fs');
const path = require('path');

const IST = 5.5 * 3600e3;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const FROM_LIST = ['WhatsApp', 'Broker app', 'CNBC Awaaz', 'Zee Business', 'ET Now', 'CNBC-TV18', 'X (Twitter)', 'Friend / call', 'Other'];
const TELEGRAM_REMOVED = Object.freeze({ state: 'REMOVED', code: 'TELEGRAM_REMOVED', reason: 'owner removed Telegram 2026-09-14 (re-confirmed A16 2026-10-12)' });
/* F&O symbols that are also everyday upper-case words in market chat — never matched as a bare symbol */
const SYMBOL_STOP = new Set(['IDEA', 'ALL', 'NEW', 'BUY', 'SELL', 'CALL', 'PUT', 'TARGET', 'NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NSE', 'BSE', 'IPO', 'GST', 'RBI', 'SEBI']);

/** "HH:MM" (IST, today) or an ISO time → ms; null if unreadable, in the future, or older than 2 days */
function heardTime(v, nowMs) {
  if (v == null || v === '') return null;
  let t = null; const s = String(v).trim();
  const hh = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (hh) { t = Date.parse(`${ymd(nowMs)}T${hh[1].padStart(2, '0')}:${hh[2]}:00+05:30`); if (t > nowMs + 60e3) t -= 86400e3; }   // "23:50" typed after midnight = yesterday
  else { const x = Date.parse(s); t = Number.isFinite(x) ? x : null; }
  if (!Number.isFinite(t) || t > nowMs + 60e3 || t < nowMs - 2 * 86400e3) return null;
  return t;
}

/** private-network request (the PC itself or a phone on the same Wi-Fi) */
function isLocalNet(req) {
  const a = String((req && req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
  return a === '::1' || /^127\./.test(a) || /^10\./.test(a) || /^192\.168\./.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a) || /^fe80:/i.test(a) || /^f[cd][0-9a-f]{2}:/i.test(a);
}

function create(deps = {}) {
  const dir = deps.dir || process.env.FAST_NEWS_DIR || path.join(__dirname, 'data', 'fast-news');
  const now = deps.now || Date.now;
  const foSymbols = deps.foSymbols || (() => []);
  const detect = deps.detect || ((t) => { try { return [...(require('./news-engine').detectStocks(t).stocks || [])]; } catch (_) { return []; } });
  const S = { day: null, rows: [], seen: new Set(), lastError: null };

  /* Telegram removed (owner 2026-09-14, A16 2026-10-12): no channel list, no reader. deps.fetch / deps.cfgFile
     are ignored on purpose — nothing in this module can reach the network or switch a reader back on. */
  function channels() { return []; }
  function setChannels() {
    throw Object.assign(new Error(`${TELEGRAM_REMOVED.code}: ${TELEGRAM_REMOVED.reason}`), { code: TELEGRAM_REMOVED.code, status: 410 });
  }

  /* stocks a text names: the news engine's company names + bare F&O symbols written in capitals ("HAL", "BEL") */
  function stocksIn(text) {
    const set = new Set(detect(text));
    const fo = new Set(foSymbols());
    if (fo.size) for (const w of String(text).match(/\b[A-Z][A-Z0-9&-]{2,14}\b/g) || []) if (fo.has(w) && !SYMBOL_STOP.has(w)) set.add(w);
    return fo.size ? [...set].filter((s) => fo.has(s)) : [...set];
  }

  const fileOf = (day) => path.join(dir, `${day}.jsonl`);
  function loadDay(day) {
    S.day = day; S.rows = [];
    try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (!l) continue; try { const r = JSON.parse(l); S.rows.push(r); S.seen.add(r.uid); } catch (_) {} } } catch (_) {}
    try { for (const l of fs.readFileSync(fileOf(ymd(Date.parse(day + 'T12:00:00+05:30') - 86400e3)), 'utf8').split('\n')) { if (!l) continue; try { S.seen.add(JSON.parse(l).uid); } catch (_) {} } } catch (_) {}
  }
  function keep(row) {
    const d = ymd(row.seenAt); if (S.day !== ymd(now())) loadDay(ymd(now()));
    fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(fileOf(d), JSON.stringify(row) + '\n');
    S.seen.add(row.uid); if (d === S.day) S.rows.push(row);
    if (S.seen.size > 50000) S.seen = new Set([...S.seen].slice(-20000));
  }

  /* the day roll only: there is no source to read (the Telegram reader was removed) */
  async function tick() {
    try { const day = ymd(now()); if (S.day !== day) loadDay(day); } catch (e) { S.lastError = e.message; }
  }

  /** a pasted item from WhatsApp / broker app / TV */
  function addTip(body = {}) {
    const text = String(body.text || '').replace(/\r/g, '').trim();
    if (text.length < 8) throw new Error('paste the news text (at least 8 characters)');
    if (text.length > 4000) throw new Error('too long — paste one news item at a time (max 4000 characters)');
    const t = now();
    if (S.day !== ymd(t)) loadDay(ymd(t));
    if (S.rows.filter((r) => r.kind === 'tip').length >= 500) throw new Error('500 pasted items today already');
    const from = FROM_LIST.includes(body.from) ? body.from : 'Other';
    const heard = heardTime(body.heardAt, t);
    if (body.heardAt && heard == null) throw new Error('time not understood — use HH:MM (IST), not in the future, within 2 days');
    const extra = String(body.symbols || '').toUpperCase().match(/[A-Z][A-Z0-9&-]{1,14}/g) || [];
    const fo = new Set(foSymbols());
    const stocks = [...new Set(stocksIn(text).concat(extra.filter((s) => !fo.size || fo.has(s))))];
    const row = { uid: `tip|${t}|${Math.random().toString(36).slice(2, 8)}`, kind: 'tip', source: from, text: text.slice(0, 1500), link: null,
      postedAt: heard != null ? heard : t, seenAt: t, lagSec: null, firstRead: false, stocks, heardTyped: heard != null };
    keep(row);
    return row;
  }

  /* rows written by the removed channel reader (kind 'telegram', before 2026-10-12) stay on disk but are never served */
  const served = (r) => r && r.kind !== 'telegram';
  function rowsOf(day) {
    if (S.day == null) loadDay(ymd(now()));
    if (day === S.day) return S.rows.filter(served);
    const out = []; try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (l) try { out.push(JSON.parse(l)); } catch (_) {} } } catch (_) {}
    return out.filter(served);
  }
  /** the channel list (always empty: the reader was removed) — kept as an array so old page code still renders */
  function status() { return []; }
  return { tick, addTip, rowsOf, status, channels, setChannels, stocksIn, S, FROM_LIST, telegram: () => ({ ...TELEGRAM_REMOVED }) };
}

module.exports = { create, heardTime, isLocalNet, FROM_LIST, SYMBOL_STOP, TELEGRAM_REMOVED };
