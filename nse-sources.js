/**
 * nse-sources.js — four outside sources found by the 21-09-2026 source hunt,
 * wired in read-only. Each one reports its own health; nothing here pretends a
 * blocked source returned "nothing".
 *
 *   ban        NSE dated F&O ban file   nsearchives …/archives/fo/sec_ban/fo_secban_DDMMYYYY.csv
 *              (the undated fo_secban.csv was 403 from the cloud; the dated path worked)
 *   filings    NSE corporate-announcements API — every filing with its exact time,
 *              so "did the news come before or after the option moved" is answerable
 *   deals      NSE large-deal snapshot — bulk and block deals
 *   research   Business Standard research reports — broker, rating, target (date only,
 *              no time). Scraped from the page's embedded data; if the page changes shape
 *              the status says parse_failed rather than returning an empty list.
 *
 * NSE wants a cookie from its own site first (same handshake free-chain.js uses).
 * Rate: every source is cached; nothing here polls faster than once a minute.
 */
'use strict';

const fetch = require('node-fetch');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const NSE_H = { 'User-Agent': UA, 'Accept': 'application/json, text/plain, */*', 'Accept-Language': 'en-US,en;q=0.9', 'Referer': 'https://www.nseindia.com/' };

let _jar = '', _jarAt = 0;
async function nseCookies(force) {
  if (!force && _jar && Date.now() - _jarAt < 5 * 60000) return _jar;
  const r = await fetch('https://www.nseindia.com/', { headers: { ...NSE_H, Accept: 'text/html' }, timeout: 12000 });
  const sc = (r.headers.raw && r.headers.raw()['set-cookie']) || [];
  _jar = sc.map((c) => c.split(';')[0]).join('; ');
  _jarAt = Date.now();
  return _jar;
}
async function nseJson(url) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const jar = await nseCookies(attempt > 0);
    const r = await fetch(url, { headers: { ...NSE_H, Cookie: jar, 'X-Requested-With': 'XMLHttpRequest' }, timeout: 15000 });
    if (r.status === 401 || r.status === 403) { if (attempt === 0) continue; throw Object.assign(new Error(`NSE ${r.status}`), { blocked: true }); }
    if (!r.ok) throw new Error(`NSE ${r.status}`);
    const txt = await r.text();
    try { return JSON.parse(txt); }
    catch (_) { throw Object.assign(new Error('NSE returned non-JSON (' + txt.slice(0, 60).replace(/\s+/g, ' ') + ')'), { blocked: /not accessible|access denied/i.test(txt) }); }
  }
}

/* ── health, per source ── */
const H = {};
function mark(name, ok, info) {
  const h = H[name] = H[name] || { name, okCount: 0, failCount: 0, lastOkAt: null, lastFailAt: null, lastError: null, status: 'untested' };
  if (ok) { h.okCount++; h.lastOkAt = new Date().toISOString(); h.status = 'ok'; h.lastError = null; Object.assign(h, info || {}); }
  else { h.failCount++; h.lastFailAt = new Date().toISOString(); h.lastError = info && info.message || String(info); h.status = info && info.blocked ? 'blocked' : (info && info.parse ? 'parse_failed' : 'error'); }
}

function cached(ttlMs, fn) {
  const c = new Map();
  return async (key = '_') => {
    const hit = c.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.v;
    const v = await fn(key);
    c.set(key, { at: Date.now(), v });
    return v;
  };
}

/* ── 1. F&O ban list, dated ── */
const istDate = (ms) => new Date(ms + 5.5 * 3600e3);
const ddmmyyyy = (d) => `${String(d.getUTCDate()).padStart(2, '0')}${String(d.getUTCMonth() + 1).padStart(2, '0')}${d.getUTCFullYear()}`;
const ymd = (d) => d.toISOString().slice(0, 10);
async function fetchBanFile(d) {
  const url = `https://nsearchives.nseindia.com/archives/fo/sec_ban/fo_secban_${ddmmyyyy(d)}.csv`;
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/csv,*/*', Referer: 'https://www.nseindia.com/' }, timeout: 15000 });
  if (r.status === 404) return { url, missing: true };
  if (r.status === 403) throw Object.assign(new Error('NSE archives 403'), { blocked: true });
  if (!r.ok) throw new Error(`ban file ${r.status}`);
  const txt = await r.text();
  if (/<html/i.test(txt)) {
    if (/access denied/i.test(txt)) throw Object.assign(new Error('NSE archives: Access Denied'), { blocked: true });
    return { url, missing: true };
  }
  const head = (txt.match(/Trade Date\s+([0-9A-Za-z-]+)/i) || [])[1] || null;
  const syms = [];
  for (const line of txt.split(/\r?\n/)) {
    const m = line.match(/^\s*\d+\s*,\s*([A-Z0-9&\-]+)\s*$/);
    if (m) syms.push(m[1]);
  }
  return { url, tradeDate: head, symbols: syms };
}
const banFor = cached(10 * 60000, async (key) => fetchBanFile(new Date(key + 'T00:00:00Z')));
async function banList() {
  try {
    const now = istDate(Date.now());
    // today's file appears the evening before; walk back to the latest that exists
    let cur = null, curDay = null;
    for (let i = 0; i < 6 && !cur; i++) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i + 1));
      if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
      const f = await banFor(ymd(d));
      if (!f.missing) { cur = f; curDay = d; }
    }
    if (!cur) throw new Error('no ban file found in the last 6 days');
    let prev = null;
    for (let i = 1; i < 7 && !prev; i++) {
      const d = new Date(curDay.getTime() - i * 86400000);
      if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
      const f = await banFor(ymd(d));
      if (!f.missing) prev = f;
    }
    const P = new Set(prev ? prev.symbols : []), C = new Set(cur.symbols);
    const out = {
      ok: true, tradeDate: cur.tradeDate || ymd(curDay), symbols: cur.symbols,
      entered: prev ? cur.symbols.filter((s) => !P.has(s)) : null,
      exited: prev ? prev.symbols.filter((s) => !C.has(s)) : null,
      previousTradeDate: prev ? prev.tradeDate : null, url: cur.url,
    };
    mark('ban', true, { count: cur.symbols.length, tradeDate: out.tradeDate });
    return out;
  } catch (e) { mark('ban', false, e); return { ok: false, error: e.message, blocked: !!e.blocked }; }
}

/* ── 2. corporate announcements with exact time ── */
const annRaw = cached(55 * 1000, async () => nseJson('https://www.nseindia.com/api/corporate-announcements?index=equities'));
async function announcements(symbol) {
  try {
    const j = await annRaw();
    const arr = Array.isArray(j) ? j : (j && Array.isArray(j.data) ? j.data : []);
    if (!Array.isArray(arr)) throw Object.assign(new Error('unexpected shape'), { parse: true });
    const rows = arr.map((a) => ({
      symbol: a.symbol || null, company: a.sm_name || null, subject: a.desc || null,
      detail: a.attchmntText ? String(a.attchmntText).slice(0, 400) : null,
      time: a.an_dt || a.sort_date || a.dt || null,
      sortTime: a.sort_date || null,
      file: a.attchmntFile || null,
    }));
    mark('filings', true, { count: rows.length, newest: rows[0] ? rows[0].time : null });
    const want = symbol ? String(symbol).toUpperCase() : null;
    return { ok: true, count: rows.length, rows: want ? rows.filter((r) => r.symbol === want) : rows };
  } catch (e) { mark('filings', false, e); return { ok: false, error: e.message, blocked: !!e.blocked, rows: [] }; }
}

/* ── 3. bulk and block deals ── */
const dealsRaw = cached(15 * 60000, async () => nseJson('https://www.nseindia.com/api/snapshot-capital-market-largedeal'));
async function deals(symbol) {
  try {
    const j = await dealsRaw();
    const norm = (x, kind) => ({ kind, date: x.date || null, symbol: x.symbol || null, name: x.name || null,
      client: x.clientName || null, side: x.buySell || null, qty: x.qty != null ? Number(x.qty) : null,
      price: x.watp != null ? Number(x.watp) : null, remarks: x.remarks || null });
    const rows = [...(j.BULK_DEALS_DATA || []).map((x) => norm(x, 'BULK')), ...(j.BLOCK_DEALS_DATA || []).map((x) => norm(x, 'BLOCK'))];
    if (!j || (!j.BULK_DEALS_DATA && !j.BLOCK_DEALS_DATA)) throw Object.assign(new Error('unexpected shape'), { parse: true });
    mark('deals', true, { count: rows.length, asOn: j.as_on_date || null });
    const want = symbol ? String(symbol).toUpperCase() : null;
    return { ok: true, asOn: j.as_on_date || null, rows: want ? rows.filter((r) => r.symbol === want) : rows };
  } catch (e) { mark('deals', false, e); return { ok: false, error: e.message, blocked: !!e.blocked, rows: [] }; }
}

/* ── 4. brokerage research reports (Business Standard) ── */
const researchRaw = cached(30 * 60000, async () => {
  const r = await fetch('https://www.business-standard.com/markets/research-report', { headers: { 'User-Agent': UA, Accept: 'text/html' }, timeout: 15000 });
  if (r.status === 403) throw Object.assign(new Error('Business Standard 403'), { blocked: true });
  if (!r.ok) throw new Error(`Business Standard ${r.status}`);
  return r.text();
});
function walk(o, fn, depth = 0) {
  if (!o || depth > 12) return;
  if (Array.isArray(o)) { for (const x of o) walk(x, fn, depth + 1); return; }
  if (typeof o === 'object') { fn(o); for (const k of Object.keys(o)) walk(o[k], fn, depth + 1); }
}
async function research(symbol) {
  try {
    const html = await researchRaw();
    const rows = [];
    /* The page renders a plain table: Company | Action | Target Price | Broker | Date | Reports(pdf). */
    const strip = (x) => String(x || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    const trs = html.match(/<tr>[\s\S]*?<\/tr>/g) || [];
    for (const tr of trs) {
      const tds = tr.match(/<td[^>]*>[\s\S]*?<\/td>/g);
      if (!tds || tds.length < 5) continue;
      const pdf = (tds[5] && (tds[5].match(/href="([^"]+\.pdf)"/) || [])[1]) || null;
      const tgt = Number(strip(tds[2]).replace(/,/g, ''));
      rows.push({ stock: strip(tds[0]), rating: strip(tds[1]), target: Number.isFinite(tgt) ? tgt : strip(tds[2]),
        broker: strip(tds[3]), date: strip(tds[4]), pdf });
    }
    const m = rows.length ? null : html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (m) {
      let data = null; try { data = JSON.parse(m[1]); } catch (_) {}
      walk(data, (o) => {
        const keys = Object.keys(o).map((k) => k.toLowerCase());
        const has = (re) => keys.some((k) => re.test(k));
        if (has(/recommend|rating|call/) && has(/target/) && has(/broker|source|analyst|author/)) {
          const get = (re) => { const k = Object.keys(o).find((x) => re.test(x.toLowerCase())); return k ? o[k] : null; };
          rows.push({ stock: get(/company|stock|name|heading|title/), rating: get(/recommend|rating|call/), target: get(/target/),
            broker: get(/broker|source|analyst|author/), date: get(/date|published|time/) });
        }
      });
    }
    if (!rows.length) throw Object.assign(new Error('page fetched but no report rows could be read from it'), { parse: true });
    mark('research', true, { count: rows.length });
    const want = symbol ? String(symbol).toUpperCase() : null;
    return { ok: true, rows: want ? rows.filter((r) => String(r.stock || '').toUpperCase().includes(want)) : rows,
      note: 'date only; Business Standard does not give a time' };
  } catch (e) { mark('research', false, e); return { ok: false, error: e.message, blocked: !!e.blocked, parseFailed: !!e.parse, rows: [] }; }
}


/* ── filings log: NSE returns only the latest ~20, so keep every one we see ──
   Polled once a minute from 08:00 to 23:00 IST. New rows (by file + time +
   symbol) are appended to data/nse-filings/<day>.jsonl. If a poll shares no
   row with the previous poll, some filings may have slipped between the two;
   that is counted as a possible gap, never hidden. */
const fs = require('fs');
const path = require('path');
let LOG_DIR = null;
const _seen = new Set();
let _seenDay = null, _lastBatch = new Set();
const logStats = { polls: 0, written: 0, possibleGaps: 0, lastPollAt: null, lastError: null, day: null };
const keyOf = (r) => `${r.symbol}|${r.time}|${r.file || r.subject}`;
function dayOfRow(r) {
  const m = String(r.sortTime || '').match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : ymd(istDate(Date.now()));
}
function loadSeen(day) {
  _seen.clear(); _seenDay = day;
  try {
    const f = path.join(LOG_DIR, day + '.jsonl');
    if (fs.existsSync(f)) for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line) continue; try { _seen.add(keyOf(JSON.parse(line))); } catch (_) {}
    }
  } catch (_) {}
}
async function pollFilings() {
  const now = istDate(Date.now()), mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (mins < 480 || mins > 1380) return;
  const today = ymd(now);
  if (_seenDay !== today) loadSeen(today);
  const r = await announcements();
  logStats.polls++; logStats.lastPollAt = new Date().toISOString(); logStats.day = today;
  if (!r.ok) { logStats.lastError = r.error; return; }
  logStats.lastError = null;
  const keys = new Set(r.rows.map(keyOf));
  if (_lastBatch.size && r.rows.length && ![...keys].some((k) => _lastBatch.has(k))) logStats.possibleGaps++;
  _lastBatch = keys;
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    for (const row of r.rows.slice().reverse()) {
      const k = keyOf(row); if (_seen.has(k)) continue;
      _seen.add(k);
      fs.appendFileSync(path.join(LOG_DIR, dayOfRow(row) + '.jsonl'), JSON.stringify(Object.assign({ seenAt: new Date().toISOString() }, row)) + '\n');
      logStats.written++;
    }
  } catch (e) { logStats.lastError = e.message; }
}
function filingsOfDay(day, symbol) {
  const out = [];
  try {
    const f = path.join(LOG_DIR, day + '.jsonl');
    if (!fs.existsSync(f)) return out;
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line) continue; let x; try { x = JSON.parse(line); } catch (_) { continue; }
      if (!symbol || x.symbol === String(symbol).toUpperCase()) out.push(x);
    }
  } catch (_) {}
  return out.sort((a, b) => String(a.sortTime).localeCompare(String(b.sortTime)));
}
function startLogger(dir) {
  LOG_DIR = dir;
  refreshLots(); setInterval(refreshLots, 6 * 3600e3);
  setTimeout(() => pollFilings().catch(() => {}), 20000);
  setInterval(() => pollFilings().catch((e) => { logStats.lastError = e.message; }), 60000);
}

/* research rows matched to an NSE symbol by company-name words. Strict on
   purpose: the first word must match and, when Business Standard gives a second
   word, its first letters must match the company's second word — so "ICICI Bank"
   never lands on ICICIGI and "Bajaj Finance" never on BAJAJHLDNG. Only reports
   from the last `days` days are returned. */
const MON = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, SEPT: 8, OCT: 9, NOV: 10, DEC: 11 };
function bsDate(d) { const m = String(d || '').match(/(\d{1,2})-([A-Za-z]+)-(\d{4})/); if (!m) return null; const mo = MON[m[2].toUpperCase()]; return mo == null ? null : Date.UTC(+m[3], mo, +m[1]); }
function researchFor(rows, symbol, companyName, days = 10) {
  const W = (x) => String(x || '').toUpperCase().replace(/\./g, '').split(/[^A-Z0-9]+/).filter(Boolean);
  const cw = W(companyName).filter((w) => !['LTD', 'LIMITED', 'THE', 'AND'].includes(w));
  const sym = String(symbol || '').toUpperCase();
  const cutoff = Date.now() - days * 86400000;
  return rows.filter((r) => {
    const t = bsDate(r.date); if (t != null && t < cutoff) return false;
    const bw = W(r.stock); if (!bw.length) return false;
    if (bw.join('') === sym) return true;
    if (!cw.length || bw[0] !== cw[0]) return false;
    if (bw.length > 1) { if (!cw[1]) return false; const a = bw[1].slice(0, 3), b = cw[1].slice(0, 3); if (a !== b) return false; }
    return true;
  });
}


/* ── F&O lot sizes, NSE's own file (fo_mktlots.csv), current month column ── */
const _lots = new Map(); let _lotsAt = 0;
async function refreshLots() {
  try {
    const r = await fetch('https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv', { headers: { 'User-Agent': UA, Referer: 'https://www.nseindia.com/' }, timeout: 15000 });
    if (!r.ok) throw Object.assign(new Error('fo_mktlots ' + r.status), { blocked: r.status === 403 });
    const txt = await r.text();
    let n = 0;
    for (const line of txt.split(/\r?\n/).slice(1)) {
      const c = line.split(',').map((x) => x.trim());
      const v = parseInt(c[2], 10);
      if (c[1] && Number.isFinite(v)) { _lots.set(c[1].toUpperCase(), v); n++; }
    }
    _lotsAt = Date.now();
    mark('lots', true, { count: n });
  } catch (e) { mark('lots', false, e); }
}
function foSymbols() { return [..._lots.keys()].filter((s) => !/^(NIFTY|BANKNIFTY|FINNIFTY|MIDCPNIFTY|NIFTYNXT50|NIFTYFPI|SENSEX|BANKEX)$/.test(s) && s !== 'SYMBOL'); }
function lotOf(sym) { return _lots.get(String(sym || '').toUpperCase()) || null; }

async function stock(symbol) {
  const s = String(symbol || '').toUpperCase();
  const [b, a, d, r] = await Promise.all([banList(), announcements(s), deals(s), research(s)]);
  return { symbol: s, inBan: b.ok ? b.symbols.includes(s) : null, banEntered: b.ok && b.entered ? b.entered.includes(s) : null,
    banExited: b.ok && b.exited ? b.exited.includes(s) : null, filings: a.rows, deals: d.rows, research: r.rows,
    sources: { ban: b.ok ? 'ok' : (b.blocked ? 'blocked' : 'error'), filings: a.ok ? 'ok' : (a.blocked ? 'blocked' : 'error'),
      deals: d.ok ? 'ok' : (d.blocked ? 'blocked' : 'error'), research: r.ok ? 'ok' : (r.parseFailed ? 'parse_failed' : r.blocked ? 'blocked' : 'error') } };
}

function status() {
  return ['ban', 'filings', 'deals', 'research', 'lots'].map((n) => H[n] || { name: n, status: 'untested' });
}

function mount(app) {
  app.get('/api/sources/status', async (req, res) => {
    if (req.query.test === '1') await Promise.all([banList(), announcements(), deals(), research()]);
    res.json({ ok: true, sources: status(), filingsLog: logStats });
  });
  app.get('/api/sources/ban', async (_req, res) => res.json(await banList()));
  app.get('/api/sources/oi-underlyings', async (req, res) => { const r = await oiUnderlyings(); const s = String(req.query.s || '').toUpperCase(); res.json({ ok: r.ok, error: r.error, at: r.at, count: r.map.size, sample: r.sample, row: s ? (r.map.get(s) || null) : undefined }); });
  app.get('/api/sources/filings', async (req, res) => {
    const r = await announcements(req.query.symbol);
    res.json(Object.assign({}, r, { rows: (r.rows || []).slice(0, Number(req.query.limit) || 200) }));
  });
  app.get('/api/sources/deals', async (req, res) => res.json(await deals(req.query.symbol)));
  app.get('/api/sources/research', async (req, res) => res.json(await research(req.query.symbol)));
  app.get('/api/sources/filings/day', (req, res) => {
    const day = String(req.query.day || ymd(istDate(Date.now())));
    const rows = filingsOfDay(day, req.query.symbol);
    res.json({ ok: true, day, count: rows.length, log: logStats, rows: rows.slice(-(Number(req.query.limit) || 500)) });
  });
  app.get('/api/sources/stock/:sym', async (req, res) => res.json(await stock(req.params.sym)));
  console.log('[sources] mounted: ban, filings, deals, research');
}

/* ── OI across ALL derivatives of an underlying (futures + options, every expiry),
   the number brokers show in their OI column. NSE "OI spurts – underlyings". ── */
const _oiU = cached(3 * 60 * 1000, async () => nseJson('https://www.nseindia.com/api/live-analysis-oi-spurts-underlyings'));
async function oiUnderlyings() {
  try {
    const j = await _oiU();
    const arr = Array.isArray(j) ? j : (j && Array.isArray(j.data) ? j.data : null);
    if (!arr) throw Object.assign(new Error('unexpected shape: ' + Object.keys(j || {}).join(',')), { parse: true });
    const map = new Map();
    for (const x of arr) if (x && x.symbol) map.set(String(x.symbol).toUpperCase(), x);
    mark('oiUnderlyings', true, { count: map.size });
    return { ok: true, at: j.timestamp || null, map, sample: arr[0] || null };
  } catch (e) { mark('oiUnderlyings', false, e); return { ok: false, error: e.message, map: new Map() }; }
}

module.exports = { nseJson, mount, oiUnderlyings, banList, announcements, deals, research, stock, status, startLogger, filingsOfDay, researchFor, logStats, lotOf, refreshLots, foSymbols };
