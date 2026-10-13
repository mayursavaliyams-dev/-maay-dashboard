'use strict';
/**
 * news-panel — ONE live news page that reads its own sources, round the clock (owner, 03-10-2026:
 * "make a separate news panel first; a lot of news does not update in it").
 *
 * WHAT WAS FOUND (measured 03-10-2026, a Saturday):
 *   1. NSE filings: the 60-second logger reads NSE's API, which returns only its latest 20 rows. NSE's
 *      own RSS carried 188 filings with distinct times today; the logger had 104 → 84 missed (45%),
 *      e.g. "Bagging/Receiving of orders", "Board Meeting Intimation", "Disruption of Operations".
 *      The full RSS was only read by the hourly F&O scan, which runs 08:00–17:00 only.
 *   2. SEBI, RBI, NSE bulk/block deals, NSE's announcements API: read by that same hourly scan only,
 *      so between 17:00 and 08:00 and right after a restart they are not read at all ("never called").
 *   3. Media: 5 RSS feeds every 5 minutes, and one of them (Moneycontrol business.xml) is dead —
 *      its newest item is from April 2024. The other 4 are live.
 *
 * WHAT THIS DOES (read only — no order code; nothing in server.js is changed):
 *   Every source below is read on its own clock, 24 × 7, weekends included:
 *     NSE RSS announcements 60 s · NSE results 2 min · insider / corporate actions 5 min
 *     SEBI 5 min · RBI 10 min · NSE bulk/block deals 10 min · 12 live media RSS feeds 2 min
 *     + the owner's pasted items (fast-news; its Telegram reader was removed by the owner) and the global origins (origin-feeds).
 *   A new item is written once to data/news-panel/DAY.jsonl with the time WE first saw it.
 *   Each item and each F&O stock carries a 1–10 score, + / − and CALL / PUT / WAIT (owner's rule).
 *   THE SCORE IS A RULE (SCORE_RULE), not a backtest. Each source shows when it was last read, when
 *   it last brought something new, and its error — so "not updating" is visible, not guessed.
 */
const fs = require('fs');
const path = require('path');

const IST = 5.5 * 3600e3;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/* measured live on 03-10-2026 (items in the last 24 h): ET markets 35, ET economy 19, ET stocks 16,
   ET industry 35, Mint markets 20, Mint companies 18, CNBC-TV18 market 22 / business 17,
   BusinessLine markets 12 / companies 11, BS markets 3 / companies 5. Moneycontrol business.xml: dead. */
const MEDIA = [
  { key: 'et-markets', name: 'ET Markets', url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms' },
  { key: 'et-stocks', name: 'ET Stocks news', url: 'https://economictimes.indiatimes.com/markets/stocks/news/rssfeeds/2146842.cms' },
  { key: 'et-industry', name: 'ET Industry', url: 'https://economictimes.indiatimes.com/industry/rssfeeds/13352306.cms' },
  { key: 'et-economy', name: 'ET Economy', url: 'https://economictimes.indiatimes.com/news/economy/rssfeeds/1373380680.cms' },
  { key: 'mint-markets', name: 'Mint Markets', url: 'https://www.livemint.com/rss/markets' },
  { key: 'mint-companies', name: 'Mint Companies', url: 'https://www.livemint.com/rss/companies' },
  { key: 'cnbc-market', name: 'CNBC-TV18 Market', url: 'https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml' },
  { key: 'cnbc-business', name: 'CNBC-TV18 Business', url: 'https://www.cnbctv18.com/commonfeeds/v1/cne/rss/business.xml' },
  { key: 'bl-markets', name: 'BusinessLine Markets', url: 'https://www.thehindubusinessline.com/markets/feeder/default.rss' },
  { key: 'bl-companies', name: 'BusinessLine Companies', url: 'https://www.thehindubusinessline.com/companies/feeder/default.rss' },
  { key: 'bs-markets', name: 'Business Std Markets', url: 'https://www.business-standard.com/rss/markets-106.rss' },
  { key: 'bs-companies', name: 'Business Std Companies', url: 'https://www.business-standard.com/rss/companies-101.rss' },
];
/* measured on the first live read (03-10-2026): US law-firm solicitations ("Shareholder Alert … investors
   who lost money") arrive through the press wires and read as bearish HDFC Bank news; and "top 3 stocks to
   buy" list stories name many stocks at once. Neither is news about the company: law-firm ads score 1,
   list stories score 2, and both say so on the row. */
const LAW_FIRM = /shareholder alert|investor alert|investors? (who|that) (lost|suffered)|lost money|class action|securities (fraud|litigation|class)|reminds investors|lead plaintiff|rosen law|pomerantz|levi & korsinsky|bragar|glancy|bernstein liebhard|faruqi|claimsfiler/i;
const LIST_STORY = /stocks? to (buy|sell|watch)|top \d+ stocks|\d+ stocks (to|that|which|for)|buzzing stocks|stocks in (news|focus)|top (gainers|losers)|stock picks|share price live|live updates|top 10@10/i;
const dupKey = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean).slice(0, 10).join(' ');
const BASE = { FILING: 3, RESULT: 6, INSIDER: 4, 'CORP ACTION': 4, REGULATOR: 3, DEAL: 5, MEDIA: 2, 'YOUR SOURCE': 4, GLOBAL: 6 };
const SCORE_RULE = 'item: US law-firm ads 1 · list stories ("top 3 stocks to buy") 2 · NSE filing of a mapped catalyst class 6 (not a catalyst 1, other 3) · results 6 · global origin naming the stock 6 · bulk/block deal 5 · insider / corporate action / your source 4 · media naming the stock in the headline 4 (else 2) · regulator naming the stock 5 (else 3); +1 strong tone. '
  + 'The same headline from a second feed is kept once (the copy is hidden). Stock (last 24 h): strongest item +1 two or more kinds of source +1 strong tone of all its headlines; + / − from the tone; CALL / PUT only at 6 or more, otherwise WAIT. A rule, not a backtest — research only.';

function create(deps = {}) {
  const now = deps.now || Date.now;
  const dir = deps.dir || process.env.NEWS_PANEL_DIR || path.join(__dirname, 'data', 'news-panel');
  const fetchFn = deps.fetch || ((u, o) => fetch(u, o));
  const NE = (() => { try { return require('./news-engine'); } catch (_) { return null; } })();
  const sentiment = deps.sentiment || ((t) => (NE ? NE.sentiment(t) : { score: 0, label: 'NEUTRAL' }));
  const detect = deps.detect || ((t) => { try { return [...(NE.detectStocks(t).stocks || [])]; } catch (_) { return []; } });
  const parseFeed = deps.parseFeed || ((x, s) => NE.parseFeed(x, s));
  const classify = deps.classify || ((c) => { try { return require('./filing-events').classify(c); } catch (_) { return { verdict: 'UNMAPPED' }; } });
  const foSymbols = deps.foSymbols || (() => { try { return require('./nse-sources').foSymbols(); } catch (_) { return []; } });
  const universe = deps.universe || (() => { try { return (JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'stock-universe.json'), 'utf8')).stocks || []).filter((r) => r && r.f === 1); } catch (_) { return []; } });
  const fast = deps.fast || null, origin = deps.origin || null;
  const MAXMEM = deps.maxItems || 6000;

  /* ── the sources: each { key, name, kind, every (ms), read() → rows of { id, at, title, text, link, company, symbols, category } } ── */
  const SRC = [];
  const add = (s) => { SRC.push({ ...s, st: { lastAt: 0, lastOkAt: 0, lastNewAt: 0, lastError: null, reads: 0, ok: 0, failed: 0, newToday: 0, newTotal: 0, rowsLast: null, newestAt: null, day: null } }); };
  if (deps.sources) deps.sources.forEach(add);
  else {
    let RSS = null; try { RSS = require('./nse-filings-rss'); } catch (_) {}
    let PF = null; try { PF = require('./primary-feeds'); } catch (_) {}
    if (RSS) {
      const U = universe();
      const rss = (which, key, name, kind, every) => {
        const f = new RSS.NseFilingsRss({ which, universe: U, minGapMs: Math.min(every, 55e3) });
        add({ key, name, kind, every, read: async () => {
          const r = await f.fetch(); if (!r.ok) throw new Error(`${r.reason}: ${r.detail || ''}`.slice(0, 160));
          return r.rows.map((x) => ({ id: `${key}|${x.attachment || ''}|${x.atRaw}|${x.company}`, at: x.at, title: x.category ? `${x.company} — ${x.category}` : x.company, text: x.text, link: x.attachment, company: x.company, symbols: x.symbols || [], category: x.category }));
        } });
      };
      rss('announcements', 'nse-ann', 'NSE announcements (RSS)', 'FILING', 60e3);
      rss('results', 'nse-results', 'NSE financial results (RSS)', 'RESULT', 120e3);
      rss('insider', 'nse-insider', 'NSE insider trading (RSS)', 'INSIDER', 300e3);
      rss('corpAction', 'nse-ca', 'NSE corporate actions (RSS)', 'CORP ACTION', 300e3);
    }
    if (PF) {
      const sebi = new PF.SebiFeed({ minGapMs: 240e3 }), rbi = new PF.RbiFeed({ minGapMs: 540e3 }), deals = new PF.NseDeals({ minGapMs: 540e3 });
      const fromFeed = (f, key) => async () => { const r = await f.fetch(); if (!r.ok) throw new Error(`${r.reason}: ${r.detail || ''}`.slice(0, 160)); return r.rows; };
      add({ key: 'sebi', name: 'SEBI (orders, circulars, press)', kind: 'REGULATOR', every: 300e3, read: async () => (await fromFeed(sebi)()).map((x) => ({ id: 'sebi|' + x.id, at: x.at, title: x.title, text: x.text, link: x.url })) });
      add({ key: 'rbi', name: 'RBI (press, notifications)', kind: 'REGULATOR', every: 600e3, read: async () => (await fromFeed(rbi)()).map((x) => ({ id: 'rbi|' + x.id, at: x.at, title: x.title, text: x.text, link: x.url })) });
      add({ key: 'nse-deals', name: 'NSE bulk / block deals', kind: 'DEAL', every: 600e3, read: async () => (await fromFeed(deals)()).map((x) => ({ id: 'deal|' + x.id, at: x.at, title: `${x.kind.toUpperCase()} deal: ${x.client || '?'} ${x.side || ''} ${x.qty != null ? x.qty.toLocaleString('en-IN') : '?'} ${x.symbol} @ ${x.price ?? '?'}`, text: x.remarks || null, link: null, company: x.name, symbols: [x.symbol], side: x.side })) });
    }
    for (const m of MEDIA) add({ key: m.key, name: m.name, kind: 'MEDIA', every: 120e3, url: m.url, read: async () => {
      const r = await fetchFn(m.url, { headers: { 'User-Agent': 'Mozilla/5.0 AntigravityNews/1.0', Accept: 'application/rss+xml, text/xml, */*' }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const xml = await r.text(); const rows = parseFeed(xml, { id: m.key, name: m.name, weight: 1 });
      if (!rows.length && !/<rss|<feed/i.test(xml)) throw new Error(`not a feed (${xml.length} bytes)`);
      return rows.map((x) => { const at = Date.parse(x.pubDate); return { id: `${m.key}|${x.link || x.title}`, at: isNum(at) ? at : null, title: x.title, text: x.desc, link: x.link }; });
    } });
  }
  /* the owner's sources and the global origins are read from their own modules (they poll themselves) */
  if (fast) add({ key: 'your-source', name: 'Your pasted items', kind: 'YOUR SOURCE', every: 30e3, local: true, read: async () => [plusDays(ymd(now()), -1), ymd(now())].flatMap((d) => fast.rowsOf(d)).filter((r) => !r.firstRead).map((r) => ({ id: 'fast|' + (r.id || `${r.source}|${r.postedAt || r.seenAt}|${String(r.text).slice(0, 40)}`), at: isNum(r.postedAt) ? r.postedAt : r.seenAt, title: String(r.text || '').replace(/\s+/g, ' ').slice(0, 240), text: null, link: r.link, symbols: (r.stocks || []).slice(0, 6), via: r.source })) });
  if (origin) add({ key: 'global', name: 'Global origins (SEC, PIB, wires)', kind: 'GLOBAL', every: 60e3, local: true, read: async () => [plusDays(ymd(now()), -1), ymd(now())].flatMap((d) => origin.rowsOf(d)).map((o) => ({ id: 'origin|' + (o.id || o.link || o.title), at: isNum(o.publishedAt) ? o.publishedAt : o.seenAt, title: o.title, text: null, link: o.link, symbols: o.moves || [], via: o.sourceName })) });

  /* ── memory + disk ── */
  const items = []; const seen = new Set(); let loadedDays = new Set(); const dupIdx = new Map();
  const fileOf = (d) => path.join(dir, `${d}.jsonl`);
  function loadDay(d) {
    if (loadedDays.has(d)) return; loadedDays.add(d);
    try { for (const l of fs.readFileSync(fileOf(d), 'utf8').split('\n')) { if (!l) continue; try { const x = JSON.parse(l); if (!seen.has(x.id)) { seen.add(x.id); items.push(x); } } catch (_) {} } } catch (_) {}
  }
  const today0 = ymd(now()); [plusDays(today0, -2), plusDays(today0, -1), today0].forEach(loadDay);
  items.sort((a, b) => a.seen - b.seen);
  for (const x of items) {
    /* rows saved before the 03-10 noise rules: label them the same way on load */
    if (!Array.isArray(x.flags)) {
      x.flags = [];
      if (LAW_FIRM.test(`${x.title} ${x.text || ''}`)) { x.flags.push('law-firm ad'); x.base = 1; x.score = 1; x.side = 'WAIT'; }
      else if (x.kind === 'MEDIA' && LIST_STORY.test(x.title)) { x.flags.push('list story'); x.base = Math.min(x.base ?? 2, 2); x.score = Math.min(x.score, 3); if (x.score < 6) x.side = 'WAIT'; }
    }
    const k = dupKey(x.title); if (k.split(' ').length < 4 || x.duplicateOf) continue;
    const f = dupIdx.get(k); if (f && f.id !== x.id && x.seen - f.seen < 48 * 3600e3) x.duplicateOf = f.id; else if (!f) dupIdx.set(k, { id: x.id, seen: x.seen });
  }
  let FO = null, foAt = 0;
  const foSet = () => { if (!FO || now() - foAt > 3600e3) { const s = foSymbols(); if (s && s.length) { FO = new Set(s); foAt = now(); } else if (!FO) FO = new Set(); } return FO; };

  function scoreItem(kind, row, syms, inTitle) {
    const tone = sentiment(`${row.title || ''}. ${row.text || ''}`);
    let base = BASE[kind] ?? 2, cls = null; const flags = [];
    if (kind === 'FILING') { cls = classify(row.category); base = cls.verdict === 'MAPPED' ? 6 : cls.verdict === 'NOT_A_CATALYST' ? 1 : 3; }
    if (kind === 'MEDIA') base = inTitle.length ? 4 : 2;
    if (kind === 'REGULATOR') base = syms.length ? 5 : 3;
    if (kind === 'DEAL') { const sd = String(row.side || '').toUpperCase(); tone.label = sd.startsWith('B') ? 'BULLISH' : sd.startsWith('S') ? 'BEARISH' : tone.label; }
    if (LAW_FIRM.test(`${row.title} ${row.text || ''}`)) { base = 1; flags.push('law-firm ad'); }
    else if (kind === 'MEDIA' && (LIST_STORY.test(row.title) || inTitle.length >= 3)) { base = Math.min(base, 2); flags.push('list story'); }
    let score = base; if (Math.abs(tone.score) >= 40 && base > 1) score += 1;
    score = Math.max(1, Math.min(10, score));
    const sign = tone.label === 'BULLISH' ? '+' : tone.label === 'BEARISH' ? '−' : '±';
    const side = score >= 6 && sign === '+' ? 'CALL' : score >= 6 && sign === '−' ? 'PUT' : 'WAIT';
    return { score, base, sign, side, tone: tone.score, cls: cls ? (cls.type || cls.verdict) : null, flags };
  }

  function ingest(s, rows, t) {
    const fo = foSet(); let fresh = 0;
    const day = ymd(t); if (s.st.day !== day) { s.st.day = day; s.st.newToday = 0; }
    for (const row of rows) {
      if (!row || !row.title || seen.has(row.id)) continue;
      /* an item older than 3 days is history the feed still carries, not news */
      if (isNum(row.at) && t - row.at > 3 * 86400e3) { seen.add(row.id); continue; }
      seen.add(row.id);
      const inTitle = s.kind === 'MEDIA' ? detect(row.title) : [];
      const named = row.symbols && row.symbols.length ? row.symbols : s.kind === 'MEDIA' ? inTitle : detect(`${row.title} ${row.text || ''}`);
      const syms = [...new Set(named.map((x) => String(x).toUpperCase()))].slice(0, 8);
      /* the same story from a second feed (ET Markets, ET Stocks and ET Industry often carry one article) */
      const dk = dupKey(row.title); const first = dk.split(' ').length >= 4 ? dupIdx.get(dk) : null;
      const x = { id: row.id, src: s.key, srcName: row.via || s.name, kind: s.kind, at: isNum(row.at) && row.at <= t + 120e3 ? row.at : null, seen: t,
        title: String(row.title).slice(0, 500), text: row.text ? String(row.text).slice(0, 4000) : null, link: row.link || null, company: row.company || null,
        symbols: syms, fo: syms.some((y) => fo.has(y)), category: row.category || null, ...scoreItem(s.kind, row, syms, inTitle) };
      if (first && t - first.seen < 48 * 3600e3) x.duplicateOf = first.id; else if (dk.split(' ').length >= 4) dupIdx.set(dk, { id: x.id, seen: t });
      items.push(x); fresh++;
      try { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(fileOf(ymd(t)), JSON.stringify(x) + '\n'); } catch (e) { s.st.lastError = `write: ${e.message}`; }
    }
    if (items.length > MAXMEM) items.splice(0, items.length - MAXMEM);
    if (fresh) { s.st.lastNewAt = t; s.st.newToday += fresh; s.st.newTotal += fresh; }
    const ats = rows.map((r) => r && r.at).filter(isNum); s.st.newestAt = ats.length ? Math.max(...ats) : s.st.newestAt;
    s.st.rowsLast = rows.length;
    return fresh;
  }

  let busy = false;
  async function tick() {
    if (busy) return 0; busy = true; let n = 0;
    try {
      const t = now(); const today = ymd(t); loadDay(today);
      const due = SRC.filter((s) => t - s.st.lastAt >= s.every);
      await Promise.all(due.map(async (s) => {
        s.st.lastAt = t; s.st.reads++;
        try { const rows = await s.read(); s.st.ok++; s.st.lastOkAt = now(); s.st.lastError = null; n += ingest(s, rows || [], now()); }
        catch (e) { s.st.failed++; s.st.lastError = String(e.message || e).slice(0, 200); }
      }));
    } finally { busy = false; }
    return n;
  }

  /* the page's Refresh button: every source is read now instead of waiting for its clock. At most once
     every 20 s; NSE / SEBI / RBI keep their own minimum gap (their last read is reused inside it). */
  let lastRefreshAt = 0;
  async function refreshNow() {
    const t = now();
    if (t - lastRefreshAt < 20e3) return { ok: false, error: 'refreshed less than 20 s ago — wait a moment', waitSec: Math.ceil((20e3 - (t - lastRefreshAt)) / 1000) };
    lastRefreshAt = t;
    for (let i = 0; i < 60 && busy; i++) await new Promise((r) => setTimeout(r, 500));
    for (const s of SRC) s.st.lastAt = 0;
    const added = await tick();
    return { ok: true, added, at: now() };
  }

  /* ── FULL DETAILS (owner, 03-10: "news always full details ma j collection karvi") ──
     The filing's PDF / the article page / the regulator's page is read and its full text kept in
     data/news-panel/details/DAY.jsonl (news-details.js). Which items: everything that names an F&O stock
     or comes from SEBI / RBI, newest first, one page every few seconds, at most DETAIL_CAP a day. */
  const ND = deps.details === false ? null : (deps.detailsReader || (() => { try { return require('./news-details'); } catch (_) { return null; } })());
  const detailDir = path.join(dir, 'details');
  const DETAIL_CAP = deps.detailCap || 1500;
  /* v2 (03-10-2026): NSE XBRL forms and SEBI pages that frame a PDF are now read (they had failed with "no article text") */
  const READER_V = 2;
  const det = new Map();                          // id → { status, chars, how, note, error, at, tries, text }
  const detFile = (d) => path.join(detailDir, `${d}.jsonl`);
  for (const d of [plusDays(today0, -2), plusDays(today0, -1), today0]) {
    try { for (const l of fs.readFileSync(detFile(d), 'utf8').split('\n')) { if (!l) continue; try { const x = JSON.parse(l); det.set(x.id, x); } catch (_) {} } } catch (_) {}
  }
  const DS = { read: 0, ok: 0, failed: 0, scanned: 0, partial: 0, day: null, today: 0, lastAt: null, lastError: null };
  const wantsDetail = (x) => !!x.link && !x.duplicateOf && (x.fo || x.kind === 'REGULATOR') && !(x.flags || []).includes('law-firm ad');
  let detBusy = false;
  async function detailTick() {
    if (!ND || detBusy) return null;
    const t = now(), day = ymd(t); if (DS.day !== day) { DS.day = day; DS.today = 0; }
    if (DS.today >= DETAIL_CAP) return null;
    let next = null;
    for (let i = items.length - 1; i >= 0; i--) {                              // newest first
      const x = items[i]; if (t - x.seen > 48 * 3600e3) break;
      if (!wantsDetail(x)) continue;
      const d = det.get(x.id);
      /* a failed item gets two tries; when the reader learns a new page type (READER_V) the old failures get one more */
      if (d && (d.status !== 'failed' || ((d.tries || 1) >= 2 && (d.v || 1) >= READER_V))) continue;
      next = x; break;
    }
    if (!next) return null;
    detBusy = true;
    try {
      let r; try { r = await ND.readDetails(next, { fetch: fetchFn }); } catch (e) { r = { status: 'failed', error: String(e.message || e).slice(0, 200) }; }
      const prev = det.get(next.id); if (prev && (prev.v || 1) < READER_V && prev.status === 'failed') prev.tries = 1;
      const row = { id: next.id, v: READER_V, at: now(), status: r.status, how: r.how || null, chars: r.text ? r.text.length : 0, pages: r.pages || null, note: r.note || null, error: r.error || null, tries: (prev && prev.tries || 0) + 1, text: r.text || '' };
      det.set(next.id, row); DS.read++; DS.today++; DS.lastAt = row.at; DS[r.status] = (DS[r.status] || 0) + 1; if (r.error) DS.lastError = `${next.srcName}: ${r.error}`;
      try { fs.mkdirSync(detailDir, { recursive: true }); fs.appendFileSync(detFile(ymd(row.at)), JSON.stringify(row) + '\n'); } catch (e) { DS.lastError = `write: ${e.message}`; }
      return row;
    } finally { detBusy = false; }
  }
  const detailOf = (id) => { const d = det.get(id); return d ? { ok: true, id, status: d.status, how: d.how, chars: d.chars, pages: d.pages, note: d.note, error: d.error, text: d.text } : { ok: false, id, status: 'waiting' }; };
  const detailMeta = (x) => { const d = det.get(x.id); return d ? { status: d.status, chars: d.chars, how: d.how } : wantsDetail(x) ? { status: 'waiting' } : null; };
  function detailStatus() {
    const t = now(); let waiting = 0;
    for (let i = items.length - 1; i >= 0; i--) { const x = items[i]; if (t - x.seen > 48 * 3600e3) break; if (wantsDetail(x) && !det.has(x.id)) waiting++; }
    return { ...DS, waiting, capPerDay: DETAIL_CAP, kept: det.size };
  }

  /* a source's state for the page: OK, LATE (not read for 3 cadences), STALE (its own newest item is over 3 days old),
     DEGRADED (T167: the last read failed but a good read came within 3 cadences — its rows are still shown),
     FAIL (the last read failed and no good read within 3 cadences, or it never answered),
     DEAD_UPSTREAM (T166: newest item over 7 days old while another source of the same publisher — key prefix
     before '-' — is fresh: our reader works, the publisher stopped filling that file). `reason` says why. */
  const STALE_MS = 3 * 86400e3, DEAD_MS = 7 * 86400e3;
  function sources() {
    const t = now();
    const base = SRC.map((s) => {
      const st = s.st, recentOk = st.lastOkAt && t - st.lastOkAt <= 3 * s.every + 30e3;
      const state = st.lastError ? (recentOk ? 'DEGRADED' : 'FAIL') : !st.lastOkAt ? 'WAITING' : !recentOk ? 'LATE' : isNum(st.newestAt) && t - st.newestAt > STALE_MS && !s.local ? 'STALE' : 'OK';
      const reason = state === 'DEGRADED' ? `${st.failed} of ${st.reads} reads failed; showing the last good read` : null;
      return { key: s.key, name: s.name, kind: s.kind, everySec: Math.round(s.every / 1000), state, reason, lastReadAt: st.lastAt || null, lastOkAt: st.lastOkAt || null, lastNewAt: st.lastNewAt || null,
        newestAt: st.newestAt, newToday: st.newToday, rowsLast: st.rowsLast, reads: st.reads, failed: st.failed, error: st.lastError };
    });
    const pub = (k) => String(k).split('-')[0];
    for (const r of base) {
      if (r.state !== 'STALE' || t - r.newestAt <= DEAD_MS) continue;
      const peer = base.find((p) => p !== r && pub(p.key) === pub(r.key) && p.state === 'OK');
      if (!peer) continue;
      r.state = 'DEAD_UPSTREAM';
      r.reason = `newest item ${Math.floor((t - r.newestAt) / 86400e3)} days old while ${peer.key} is fresh — the publisher stopped updating this file`;
    }
    return base;
  }

  /* every F&O stock with news in the window: strongest item, kinds, tone of all its headlines */
  function stocks(sinceMs) {
    const fo = foSet(), by = new Map();
    for (const x of items) {
      const t = x.at || x.seen; if (t < sinceMs || x.duplicateOf) continue;
      for (const s of x.symbols || []) { if (fo.size && !fo.has(s)) continue; if (!by.has(s)) by.set(s, []); by.get(s).push(x); }
    }
    const out = [];
    for (const [symbol, list] of by) {
      const top = Math.max(...list.map((x) => x.base ?? x.score ?? 1));
      const kinds = new Set(list.map((x) => x.kind));
      const real = list.filter((x) => !(x.flags || []).length);      // law-firm ads and list stories do not set the tone
      const tone = sentiment((real.length ? real : list).map((x) => `${x.title}. ${x.text || ''}`).join(' . '));
      const deal = list.filter((x) => x.kind === 'DEAL');
      let score = top; const why = [`strongest ${top}`];
      if (kinds.size >= 2) { score += 1; why.push(`${kinds.size} kinds`); }
      if (Math.abs(tone.score) >= 40) { score += 1; why.push(`tone ${tone.score}`); }
      score = Math.max(1, Math.min(10, score));
      let sign = tone.label === 'BULLISH' ? '+' : tone.label === 'BEARISH' ? '−' : '±';
      if (sign === '±' && deal.length) sign = deal[deal.length - 1].sign;
      const side = score >= 6 && sign === '+' ? 'CALL' : score >= 6 && sign === '−' ? 'PUT' : 'WAIT';
      list.sort((a, b) => (b.at || b.seen) - (a.at || a.seen));
      out.push({ symbol, score, sign, side, why: why.join(', '), items: list.length, kinds: [...kinds], latest: { at: list[0].at || list[0].seen, title: list[0].title, src: list[0].srcName, link: list[0].link }, top: list.slice(0, 5).map((x) => ({ at: x.at || x.seen, kind: x.kind, src: x.srcName, title: x.title, link: x.link, score: x.score, sign: x.sign })) });
    }
    return out.sort((a, b) => b.score - a.score || b.latest.at - a.latest.at);
  }

  function view(q = {}) {
    const t = now();
    const since = isNum(Number(q.since)) && Number(q.since) > 0 ? Number(q.since) : t - 24 * 3600e3;
    const fo = q.fo === undefined ? true : !/^(0|false|no)$/i.test(String(q.fo));
    const min = Number(q.min) || 1, kind = q.kind ? String(q.kind).toUpperCase() : null, text = String(q.q || '').trim().toUpperCase();
    let list = items.filter((x) => (x.at || x.seen) >= since || x.seen >= since);
    if (!/^(1|true|yes)$/i.test(String(q.dups || ''))) list = list.filter((x) => !x.duplicateOf);
    if (fo) list = list.filter((x) => x.fo || x.kind === 'REGULATOR' || (x.kind === 'GLOBAL' && x.symbols.length));
    if (kind) list = list.filter((x) => x.kind === kind);
    if (min > 1) list = list.filter((x) => x.score >= min);
    if (text) list = list.filter((x) => `${x.title} ${x.symbols.join(' ')} ${x.company || ''}`.toUpperCase().includes(text));
    list = list.slice().sort((a, b) => (b.at || b.seen) - (a.at || a.seen)).slice(0, Math.min(1500, Number(q.limit) || 600));
    const all24 = items.filter((x) => x.seen >= t - 24 * 3600e3);
    return { ok: true, now: t, sources: sources(), rule: SCORE_RULE,
      counts: { shown: list.length, last24h: all24.filter((x) => !x.duplicateOf).length, fo24h: all24.filter((x) => x.fo && !x.duplicateOf).length, lastHour: items.filter((x) => x.seen >= t - 3600e3 && !x.duplicateOf).length, duplicates24h: all24.filter((x) => x.duplicateOf).length },
      items: list.map((x) => ({ ...x, detail: detailMeta(x) })), stocks: stocks(t - 24 * 3600e3), details: detailStatus() };
  }
  return { tick, refreshNow, detailTick, detailOf, detailStatus, view, sources, stocks, items, SRC, SCORE_RULE };
}

function mount(app, deps = {}) {
  const P = create(deps);
  if (app) {
    app.get('/api/news-panel', (req, res) => { try { res.json(P.view(req.query || {})); } catch (e) { res.json({ ok: false, error: e.message }); } });
    app.get('/api/news-panel/sources', (_req, res) => res.json({ ok: true, sources: P.sources() }));
    app.get('/api/news-panel/details', (req, res) => res.json(P.detailOf(String(req.query.id || ''))));
    /* read only — it only makes the bot read the news sources now; this PC or a phone on the same Wi-Fi */
    app.post('/api/news-panel/refresh', async (req, res) => {
      const local = deps.isLocalNet || deps.isLoopback || (() => true);
      if (!local(req)) return res.status(403).json({ ok: false, error: 'only from this PC or a phone on the same Wi-Fi' });
      try { res.json(await P.refreshNow()); } catch (e) { res.json({ ok: false, error: e.message }); }
    });
  }
  if (!deps.noTimer) { setTimeout(() => P.tick(), 8000).unref?.(); setInterval(() => P.tick(), 15e3).unref?.(); setInterval(() => { P.detailTick().catch(() => {}); }, 4000).unref?.(); }
  return P;
}

module.exports = mount;
module.exports.create = create;
module.exports.MEDIA = MEDIA;
module.exports.SCORE_RULE = SCORE_RULE;
module.exports.LAW_FIRM = LAW_FIRM;
module.exports.LIST_STORY = LIST_STORY;
