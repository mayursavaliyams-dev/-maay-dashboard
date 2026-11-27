'use strict';
/* news-paste.js — owner pastes a news item; the bot finds the F&O stock, checks it against the
 * sources it already holds, and shows it in the news panels (owner 27-11-2026).
 *
 *   POST /api/news-paste   {text, url?}     loopback only (the bot PC). Pasted text is DATA, never instructions.
 *   GET  /api/news-paste?limit=50           recent pasted items with their verification
 *
 * VERIFY (no new network call except the bot's own loopback RSS archive):
 *   1. NSE corporate filings held in data/nse-filings (last 5 days), same stock      → VERIFIED (exchange filing)
 *   2. Dhan News held in data/dhan-news (last 5 days), same stock or same headline   → VERIFIED (Dhan News)
 *   3. RSS archive /api/rss/items?symbol= (last 3 days)                              → MEDIA_ONLY (other media report it)
 *   none                                                                            → UNVERIFIED (shown, clearly marked)
 * Match = word overlap ≥ 30 % of the shorter text and ≥ 3 shared words, or a shared number (₹ amount,
 * MW, %) on the same stock. A match is corroboration, not proof; an allegation stays an allegation.
 * Stored in data/dhan-news/pasted.jsonl, so tools/dhan-news.js export puts it on /dhan-news.html and the 📰 chip.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');

const ROOT = __dirname;
const IST = 330 * 60e3;
/* every swallowed failure is counted and kept (GET /api/news-paste shows NOTES) — no silent catch */
const NOTES = { counts: {}, last: null };
function note(tag, e) { NOTES.counts[tag] = (NOTES.counts[tag] || 0) + 1; NOTES.last = tag + ': ' + String((e && e.message) || e).slice(0, 160); }
const STOP = new Set('the and for with from that this has have was were will its into over under after before about than more less said says its ltd limited india company share shares stock stocks group inc corp plc per cent percent crore lakh rs inr nse bse news today on of in to a an by at as is be or are not'.split(' '));
const istDay = (t) => new Date(t + IST).toISOString().slice(0, 10);
const words = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9.₹%\s-]/g, ' ').split(/\s+/).map((w) => w.replace(/^[.-]+|[.-]+$/g, '')).filter((w) => w.length >= 3 && !STOP.has(w));
const nums = (s) => new Set((String(s || '').match(/\d[\d,]*(\.\d+)?/g) || []).map((n) => n.replace(/,/g, '')).filter((n) => n.length >= 2 && !/^20\d\d$/.test(n)));

function similar(a, b) {
  const A = new Set(words(a)), B = new Set(words(b)); if (!A.size || !B.size) return { score: 0, shared: 0, num: false };
  let shared = 0; for (const w of A) if (B.has(w)) shared++;
  const NA = nums(a), NB = nums(b); let num = false; for (const n of NA) if (NB.has(n)) num = true;
  return { score: shared / Math.min(A.size, B.size), shared, num, minLen: Math.min(A.size, B.size) };
}
/* a bare company-name title ("ICICI Bank Limited") shares every word with any text about that company — a match
   needs at least 3 shared words from a 4+-word text, or the same number (₹ amount, MW, %) on the same stock */
const isMatch = (s, sameStock) => (s.minLen >= 4 && s.shared >= 3 && s.score >= (sameStock ? 0.25 : 0.3)) || (sameStock && s.num);

/** 218 F&O names → aliases (symbol + company words) from the Dhan instrument map and master */
function loadAliases(root = ROOT) {
  const im = require('./safe-write').readJsonSync(path.join(root, 'data', 'dhan', 'instrument-map.json'), { fallback: null });
  const map = (im && typeof im === 'object' && im.map && typeof im.map === 'object') ? im.map : {};
  const bySec = {}; for (const [sym, v] of Object.entries(map)) if (v && v.equity && v.equity.securityId) bySec[String(v.equity.securityId)] = sym;
  const names = {};
  try {
    const lines = fs.readFileSync(path.join(root, 'data', 'dhan', 'api-scrip-master-detailed.csv'), 'utf8').split('\n');
    const h = lines[0].split(','); const ix = (k) => h.indexOf(k);
    const iE = ix('EXCH_ID'), iS = ix('SEGMENT'), iId = ix('SECURITY_ID'), iN = ix('SYMBOL_NAME'), iD = ix('DISPLAY_NAME');
    for (let i = 1; i < lines.length; i++) {
      const c = lines[i].split(','); if (c[iE] !== 'NSE' || c[iS] !== 'E') continue;
      const sym = bySec[c[iId]]; if (sym) names[sym] = [c[iN], c[iD]].filter(Boolean);
    }
  } catch (e) { note('scrip-master (symbols only)', e); }
  const out = [];
  for (const sym of Object.keys(map)) {
    const nm = (names[sym] || []).map((n) => n.toLowerCase().replace(/\b(limited|ltd|india|industries|corporation|company|co|the|of|and|&)\b/g, ' ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()).filter((n) => n.length >= 4);
    out.push({ sym, names: [...new Set(nm)] });
  }
  return out;
}

/** which F&O stocks the text is about (symbol as a word, or the company name) */
function findStocks(text, aliases) {
  const up = ' ' + String(text || '').toUpperCase().replace(/[^A-Z0-9&-]/g, ' ') + ' ';
  const low = ' ' + String(text || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ') + ' ';
  const hit = [];
  for (const a of aliases) {
    if (a.sym.length >= 3 && up.includes(' ' + a.sym + ' ')) { hit.push(a.sym); continue; }
    for (const n of a.names) { const first2 = n.split(' ').slice(0, 2).join(' '); if (first2.length >= 5 && low.includes(' ' + first2 + ' ')) { hit.push(a.sym); break; } }
  }
  return [...new Set(hit)];
}

function readJsonl(file) { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) { return []; } }
function lastDays(n, now) { const d = []; for (let i = 0; i < n; i++) d.push(istDay(now - i * 864e5)); return d; }

/** check one pasted item against held sources. rss = async (sym) => rows (injected) */
async function verify({ text, stocks, now = Date.now(), root = ROOT, rss = null }) {
  const matches = [];
  for (const day of lastDays(5, now)) for (const r of readJsonl(path.join(root, 'data', 'nse-filings', day + '.jsonl'))) {
    if (!stocks.includes(r.symbol)) continue;
    const s = similar(text, (r.subject || '') + ' ' + (r.detail || ''));
    if (isMatch(s, true)) matches.push({ src: 'NSE filing', title: (r.subject || '') + ' — ' + String(r.detail || '').slice(0, 160), at: r.sortTime || r.seenAt, url: r.file || null, score: +s.score.toFixed(2) });
  }
  const dn = path.join(root, 'data', 'dhan-news'); let files = []; try { files = fs.readdirSync(dn).filter((f) => f.endsWith('.jsonl') && f !== 'pasted.jsonl'); } catch (e) { note('dhan-news dir', e); }
  const seen = new Set(); let sentiment = null;
  for (const f of files) for (const r of readJsonl(path.join(dn, f))) {
    if (seen.has(r.key)) continue; seen.add(r.key);
    if (String(r.newsTime || '').slice(0, 10) < istDay(now - 5 * 864e5)) continue;
    const same = r.fno && stocks.includes(r.fno); const s = similar(text, (r.headline || '') + ' ' + (r.text || ''));
    if (isMatch(s, same) && (same || !stocks.length)) { matches.push({ src: 'Dhan News', title: r.headline, at: r.newsTime, sentiment: r.sentiment || null, score: +s.score.toFixed(2) }); if (!sentiment && r.sentiment) sentiment = r.sentiment; }
  }
  if (rss) for (const sym of stocks.slice(0, 3)) {
    let rows = []; try { rows = await rss(sym); } catch (e) { note('rss ' + sym, e); }
    for (const r of rows) { const s = similar(text, r.title); if (isMatch(s, true)) matches.push({ src: 'Media (RSS)', title: r.title, at: r.t ? new Date(r.t).toISOString() : null, url: r.url || null, score: +s.score.toFixed(2) }); }
  }
  matches.sort((a, b) => b.score - a.score);
  const uniq = new Set(); for (let i = matches.length - 1; i >= 0; i--) { const k = matches[i].src + '|' + matches[i].title; if (uniq.has(k)) matches.splice(i, 1); else uniq.add(k); }
  const status = matches.some((m) => m.src === 'NSE filing' || m.src === 'Dhan News') ? 'VERIFIED' : matches.length ? 'MEDIA_ONLY' : 'UNVERIFIED';
  return { status, sentiment, matches: matches.slice(0, 8) };
}

async function paste({ text, url, now = Date.now(), root = ROOT, aliases, rss }) {
  text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 4000);
  if (text.length < 15) throw new Error('news text too short (min 15 characters)');
  const stocks = findStocks(text, aliases || loadAliases(root));
  const v = await verify({ text, stocks, now, root, rss });
  const headline = text.split(/(?<=[.!?])\s/)[0].slice(0, 220);
  const row = { key: 'p' + crypto.createHash('sha1').update(text).digest('hex').slice(0, 15), headline, text: text.length > headline.length ? text : null,
    newsTime: istDay(now), sentiment: v.sentiment, category: 'OWNER_PASTE', subCategory: null, symbol: stocks[0] || null, fno: stocks[0] || null, stocks,
    url: url ? String(url).slice(0, 500) : null, firstSeenAt: new Date(now).toISOString(), via: 'owner-paste', verify: { status: v.status, matches: v.matches } };
  const dir = path.join(root, 'data', 'dhan-news'); fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, 'pasted.jsonl'), JSON.stringify(row) + '\n');
  return row;
}

function mount(app, deps = {}) {
  const express = require('express');
  const port = deps.port || process.env.PORT || 3000;
  const isLoopback = (req) => /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(String((req.socket && req.socket.remoteAddress) || ''));
  let aliases = null;
  const rss = (sym) => new Promise((res) => {
    http.get(`http://127.0.0.1:${port}/api/rss/items?symbol=${encodeURIComponent(sym)}&since=${Date.now() - 3 * 864e5}`, { timeout: 8000 }, (r) => {
      let s = ''; r.on('data', (d) => (s += d)); r.on('end', () => { try { res(JSON.parse(s).rows || []); } catch (_) { res([]); } });
    }).on('error', () => res([])).on('timeout', function () { this.destroy(); res([]); });
  });
  app.post('/api/news-paste', express.json({ limit: '32kb' }), async (req, res) => {
    if (!isLoopback(req)) return res.status(403).json({ ok: false, error: 'loopback only (bot PC)' });
    try {
      if (!aliases) aliases = loadAliases();
      const row = await paste({ text: req.body && req.body.text, url: req.body && req.body.url, aliases, rss });
      try { require('./tools/dhan-news.js').exportSnapshot(); } catch (e) { note('export', e); }
      res.json({ ok: true, item: row });
    } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
  });
  app.get('/api/news-paste', (req, res) => {
    const n = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
    res.json({ ok: true, items: readJsonl(path.join(ROOT, 'data', 'dhan-news', 'pasted.jsonl')).slice(-n).reverse(), notes: NOTES });
  });
}

module.exports = { similar, isMatch, findStocks, loadAliases, verify, paste, mount };
