'use strict';
/* tools/dhan-news.js — Dhan News Headlines collector (owner 27-11-2026: "Dhan na news upar").
 * INFO_ONLY. No orders. Needs the Dhan "Pro Traders" data plan; on the lower plan Dhan answers
 * DH-902 and the collector records PLAN_REQUIRED and backs off (30 min) instead of retrying.
 *
 * Per poll (every 60 s, Mon-Fri 08:45-16:00 IST in --loop):
 *   1) POST /v2/data/newsheadline {categories:["ALL"], limit:50}
 *   2) POST /v2/data/newsheadline {stockList:[218 F&O equity security ids], limit:50}
 * New headlines (dedup by headline + news time) are appended to data/dhan-news/YYYY-MM-DD.jsonl
 * with firstSeenAt (our clock), so speed vs RSS / NSE filings can be measured later.
 * Response field names are not documented in what we could read, so normalize() is tolerant and
 * keeps the raw item. Token is read the same way the bot reads it and is never printed.
 *
 *   node tools/dhan-news.js once      one poll, print a summary
 *   node tools/dhan-news.js loop      market-hours loop (lock: data/dhan-news/loop.lock)
 *   node tools/dhan-news.js status    print data/dhan-news/status.json
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const DIR = () => process.env.DHAN_NEWS_DIR || path.join(ROOT, 'data', 'dhan-news');
const BASE = 'https://api.dhan.co/v2';
const IST = 330 * 60e3;
const POLL_MS = 60e3;
const PLAN_BACKOFF_MS = 30 * 60e3;

function istDay(t) { return new Date(t + IST).toISOString().slice(0, 10); }
function istMin(t) { const d = new Date(t + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); }
function inWindow(t) { const wd = new Date(t + IST).getUTCDay(); const m = istMin(t); return wd >= 1 && wd <= 5 && m >= 8 * 60 + 45 && m <= 16 * 60; }

/** 218 F&O stocks from data/dhan/instrument-map.json → equity security ids */
function buildUniverse(mapJson) {
  const bySec = {}; const byIsin = {}; const bySym = {};
  for (const [sym, v] of Object.entries((mapJson && mapJson.map) || {})) {
    const e = v && v.equity; if (!e || !e.securityId) continue;
    bySec[String(e.securityId)] = sym; bySym[sym] = String(e.securityId); if (e.isin) byIsin[e.isin] = sym;
  }
  return { bySec, byIsin, bySym, secIds: Object.keys(bySec) };
}

const pick = (o, keys) => { for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return null; };

function normalize(item0, uni) {
  /* measured 27-11-2026: {newsObject:{title,text,overallSentiment}, category, subCategory, publishDate (DATE ONLY, no time),
     stockName, isinCode, smSymbol, nseScripCode (= NSE security id, 0 if BSE-only), bseScripCode} */
  const no = (item0 && item0.newsObject) || {};
  const item = { ...no, ...item0,
    securityId: item0 && item0.nseScripCode ? item0.nseScripCode : (item0 && item0.securityId),
    isin: item0 && (item0.isinCode || item0.isin), symbol: item0 && (item0.smSymbol || item0.symbol),
    sentiment: no.overallSentiment || (item0 && item0.sentiment) };
  const headline = pick(item, ['headline', 'newsHeadline', 'title', 'heading', 'news', 'summary']);
  const newsTime = pick(item, ['publishDate', 'publishedAt', 'publishTime', 'newsTime', 'dateTime', 'datetime', 'time', 'date', 'createdAt']);
  const sentiment = pick(item, ['sentiment', 'newsSentiment', 'sentimentTag']);
  const category = pick(item, ['category', 'newsCategory', 'categories']);
  let securityId = pick(item, ['securityId', 'security_id', 'secId', 'nseSecurityId']);
  const isin = pick(item, ['isin', 'ISIN']);
  let symbol = pick(item, ['symbol', 'tradingSymbol', 'nseSymbol', 'symbolName']);
  if (securityId !== null) securityId = String(securityId);
  const mapped = (securityId && uni.bySec[securityId]) || (isin && uni.byIsin[isin]) || (symbol && uni.bySym[String(symbol).toUpperCase()] ? String(symbol).toUpperCase() : null);
  if (!symbol && mapped) symbol = mapped;
  const key = crypto.createHash('sha1').update(String(headline || JSON.stringify(item)) + '|' + String(newsTime || '')).digest('hex').slice(0, 16);
  return { key, headline, text: no.text || null, newsTime, sentiment, category, subCategory: (item0 && item0.subCategory) || null,
    symbol, securityId, isin, fno: mapped || null, raw: item0 };
}

function extractItems(j) {
  const d = j && j.data;
  if (Array.isArray(d)) return d;
  if (d && Array.isArray(d.latestNews)) return d.latestNews;
  if (j && Array.isArray(j.latestNews)) return j.latestNews;
  if (d && typeof d === 'object') { for (const v of Object.values(d)) if (Array.isArray(v)) return v; }
  return [];
}

function credentials() {
  const auth = require(path.join(ROOT, 'dhan-auth.js'));
  const s = auth.readStored(); if (!s || !s.token) return null;
  let cid = null; try { cid = String(JSON.parse(Buffer.from(s.token.split('.')[1], 'base64url').toString()).dhanClientId); } catch (_) {}
  return cid ? { token: s.token, clientId: cid } : null;
}

async function fetchNews({ fetchImpl = fetch, creds, body }) {
  const res = await fetchImpl(BASE + '/data/newsheadline', { method: 'POST',
    headers: { 'access-token': creds.token, 'client-id': creds.clientId, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ dhanClientId: creds.clientId, ...body }) });
  const text = await res.text(); let j = null; try { j = JSON.parse(text); } catch (_) {}
  if (!res.ok) {
    const code = (j && (j.errorCode || j.error_code)) || null;
    return { ok: false, status: res.status, code: code === 'DH-902' ? 'PLAN_REQUIRED' : (code || 'HTTP_' + res.status), message: (j && (j.errorMessage || j.error_message)) || text.slice(0, 200) };
  }
  return { ok: true, status: res.status, items: extractItems(j) };
}

function loadSeen(file) {
  const seen = new Set(); if (!fs.existsSync(file)) return seen;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) { if (!line.trim()) continue; try { seen.add(JSON.parse(line).key); } catch (_) {} }
  return seen;
}

/** one poll: both requests, append new rows, write status. Returns a summary. */
async function pollOnce({ now = Date.now(), fetchImpl = fetch, creds = credentials(), uni, dir = DIR() } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const statusFile = path.join(dir, 'status.json');
  const sum = { at: new Date(now).toISOString(), ok: false, calls: 0, received: 0, added: 0, addedFno: 0, code: null, message: null };
  if (!creds) { sum.code = 'NO_TOKEN'; fs.writeFileSync(statusFile, JSON.stringify(sum, null, 1)); return sum; }
  if (!uni) uni = buildUniverse(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'dhan', 'instrument-map.json'), 'utf8')));
  const file = path.join(dir, istDay(now) + '.jsonl');
  const seen = loadSeen(file); const out = [];
  for (const body of [{ categories: ['ALL'], limit: 50 }, { categories: ['ALL'], stockList: uni.secIds, limit: 50 }]) {
    const r = await fetchNews({ fetchImpl, creds, body }); sum.calls++;
    if (!r.ok) { sum.code = r.code; sum.message = r.message; break; }
    sum.ok = true; sum.received += r.items.length;
    for (const it of r.items) {
      const n = normalize(it, uni); if (seen.has(n.key)) continue; seen.add(n.key);
      out.push({ ...n, firstSeenAt: new Date(now).toISOString(), via: body.stockList ? 'stockList' : 'all' });
    }
  }
  if (out.length) fs.appendFileSync(file, out.map((x) => JSON.stringify(x)).join('\n') + '\n');
  sum.added = out.length; sum.addedFno = out.filter((x) => x.fno).length;
  if (!sum.ok && !sum.code) sum.code = 'UNKNOWN';
  if (sum.ok && sum.code) sum.ok = false;
  fs.writeFileSync(statusFile, JSON.stringify(sum, null, 1));
  return sum;
}

async function loop() {
  const dir = DIR(); fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, 'loop.lock');
  try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); }
  catch (_) { const pid = Number(fs.readFileSync(lock, 'utf8')); let alive = false; try { process.kill(pid, 0); alive = true; } catch (_) {}
    if (alive) { console.log('already running pid', pid); return; }
    fs.renameSync(lock, lock + '.stale-' + Date.now()); fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); }
  const log = (m) => fs.appendFileSync(path.join(ROOT, 'data', 'logs', 'dhan-news-' + istDay(Date.now()).slice(0, 7).replace('-', '') + '.log'), new Date().toISOString() + ' ' + m + '\n');
  for (;;) {
    const t = Date.now(); let wait = POLL_MS;
    if (inWindow(t)) {
      try { const s = await pollOnce({ now: t }); log(JSON.stringify(s)); if (s.code === 'PLAN_REQUIRED' || s.code === 'NO_TOKEN') wait = PLAN_BACKOFF_MS; }
      catch (e) { log('error ' + e.message); }
    } else if (istMin(t) > 16 * 60) break;
    await new Promise((r) => setTimeout(r, wait));
  }
  try { fs.unlinkSync(lock); } catch (_) {}
}

module.exports = { buildUniverse, normalize, extractItems, fetchNews, pollOnce, inWindow, istDay };

if (require.main === module) {
  const cmd = process.argv[2] || 'once';
  if (cmd === 'once') pollOnce().then((s) => console.log(JSON.stringify(s))).catch((e) => { console.error(e.message); process.exit(1); });
  else if (cmd === 'loop') loop();
  else if (cmd === 'status') { const f = path.join(DIR(), 'status.json'); console.log(fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : 'no status yet'); }
  else { console.log('usage: node tools/dhan-news.js once|loop|status'); process.exit(2); }
}
