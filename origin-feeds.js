'use strict';
/**
 * origin-feeds — the places where news is FIRST published, before any newspaper (owner, 02-10:
 * "find the website where the news starts, then where it travels, and how early we can get it").
 *
 * The bot already reads the Indian origin for company news (NSE Reg-30 filings, logged every
 * 60 s by nse-sources.js) and the regulators (SEBI, RBI). What it did not read is the origin of
 * GLOBAL company news that moves Indian F&O stocks: on 01-10 Accenture's results came out at
 * 16:15 IST through its press wire and its SEC filing; Indian IT shares had already closed, and
 * the newspapers carried it long after. This module reads those origins:
 *
 *   SEC EDGAR 8-K   US companies' official event filings (results, deals)      every 60 s
 *   SEC EDGAR 6-K   foreign issuers incl. Indian ADRs (Infosys, Wipro, HDFC Bank…)  every 60 s
 *   PR Newswire     press-wire releases (companies publish here first)          every 60 s
 *   GlobeNewswire   press-wire releases of public companies                       every 60 s
 *   PIB             Government of India press releases (policy, tax, PLI)       every 120 s
 *
 * Every item keeps BOTH times: the source's own publish time (`publishedAt`) and the moment
 * this bot first saw it (`seenAt`). Their gap is our delay, and it is measured, not assumed.
 * A publish time that cannot be read stays null — never guessed.
 *
 * Only items whose title names a watched company (config/origin-feeds.json) are kept: the
 * wires carry thousands of releases a day that have nothing to do with Indian F&O.
 *
 * READ ONLY. No order code, no login, no paid platform. A refused source (403, timeout) is
 * shown as refused with its reason; nothing is retried faster than its own gap.
 */
const fs = require('fs');
const path = require('path');

const IST = 5.5 * 3600e3;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
/* SEC asks every reader to name itself (a browser-looking agent is refused with 403); a real contact
   can be set in .env as ORIGIN_FEEDS_UA="ExpiryFriday5x you@example.com" */
const UA = process.env.ORIGIN_FEEDS_UA || 'ExpiryFriday5x research bot admin@expiryfriday.local';

const SOURCES = [
  { key: 'sec-8k', name: 'SEC EDGAR 8-K', stage: 'ORIGIN', kind: 'atom', gapSec: 60, url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&owner=include&count=40&output=atom', carries: 'US company official events: results, deals, guidance' },
  { key: 'sec-6k', name: 'SEC EDGAR 6-K', stage: 'ORIGIN', kind: 'atom', gapSec: 60, url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=6-K&owner=include&count=40&output=atom', carries: 'Foreign issuers incl. Indian ADRs (Infosys, Wipro, HDFC Bank, ICICI Bank, Dr Reddy\'s)' },
  { key: 'prnewswire', name: 'PR Newswire', stage: 'PRESS WIRE', kind: 'rss', gapSec: 60, url: 'https://www.prnewswire.com/rss/news-releases-list.rss', alt: ['https://www.prnewswire.com/rss/all-news-releases-list.rss', 'https://www.prnewswire.com/apac/rss/news-releases-list.rss'] /* from India the first address answers 404 (02-10) */, carries: 'Company press releases, published by the company itself' },
  { key: 'globenewswire', name: 'GlobeNewswire', stage: 'PRESS WIRE', kind: 'rss', gapSec: 60, url: 'https://www.globenewswire.com/RssFeed/orgclass/1/feedTitle/GlobeNewswire%20-%20News%20about%20Public%20Companies', carries: 'Public-company press releases' },
  { key: 'pib', name: 'PIB (Govt of India)', stage: 'ORIGIN', kind: 'rss', gapSec: 120, ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', url: 'https://www.pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3', carries: 'Government press releases: policy, tax, PLI, defence orders' },
];

const DEFAULT_WATCH = {
  about: 'Global companies whose news moves Indian F&O stocks. name: words that must appear in the title (case-insensitive, | = or). moves: the Indian F&O symbols it moves. PIB items are kept when they name a sector word.',
  companies: [
    { name: 'Accenture', moves: ['INFY', 'TCS', 'WIPRO', 'HCLTECH', 'TECHM', 'LTIM', 'COFORGE', 'MPHASIS', 'PERSISTENT'] },
    { name: 'Cognizant', moves: ['INFY', 'TCS', 'WIPRO', 'HCLTECH', 'TECHM'] },
    { name: 'EPAM', moves: ['PERSISTENT', 'COFORGE', 'LTIM'] },
    { name: 'International Business Machines|IBM', moves: ['INFY', 'TCS', 'HCLTECH'] },
    { name: 'Capgemini|Genpact|ExlService|WNS|DXC Technology', moves: ['INFY', 'TCS', 'WIPRO', 'HCLTECH', 'TECHM'] },
    { name: 'Infosys', moves: ['INFY'] }, { name: 'Wipro', moves: ['WIPRO'] },
    { name: 'HDFC Bank', moves: ['HDFCBANK'] }, { name: 'ICICI Bank', moves: ['ICICIBANK'] },
    { name: 'Dr. Reddy|Dr Reddy', moves: ['DRREDDY'] }, { name: 'MakeMyTrip', moves: [] },
    { name: 'Micron|Nvidia|Applied Materials', moves: ['DIXON', 'KAYNES', 'CGPOWER'] },
    { name: 'Oracle', moves: ['OFSS'] },
  ],
  pibWords: ['PLI', 'GST', 'tariff', 'export', 'defence', 'railway', 'crude', 'cabinet approves', 'RBI', 'SEBI', 'tax', 'telecom', 'pharma', 'steel', 'coal', 'power'],
};

const unxml = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const tagOf = (block, t) => { const r = new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)<\\/${t}>`, 'i').exec(block); return r ? unxml(r[1]) : null; };
const dateOf = (s) => { if (!s) return null; const t = Date.parse(s); return Number.isFinite(t) ? t : null; };

/** RSS <item> or Atom <entry> → { title, link, publishedAt(ms|null), id } */
function parseFeed(xml, kind) {
  const out = []; const re = kind === 'atom' ? /<entry\b[\s\S]*?<\/entry>/gi : /<item\b[\s\S]*?<\/item>/gi; let m;
  while ((m = re.exec(String(xml || ''))) !== null) {
    const b = m[0];
    let link = tagOf(b, 'link');
    if (kind === 'atom' || !link) { const h = /<link\b[^>]*href="([^"]+)"/i.exec(b); if (h) link = h[1]; }
    const pub = kind === 'atom' ? (tagOf(b, 'updated') || tagOf(b, 'published')) : (tagOf(b, 'pubDate') || tagOf(b, 'dc:date'));
    const title = tagOf(b, 'title');
    const id = tagOf(b, kind === 'atom' ? 'id' : 'guid') || link || title;
    if (title) out.push({ title, link: link || null, publishedAt: dateOf(pub), id });
  }
  return out;
}

/** which watched companies a title names (whole-word, case-insensitive) */
function matchWatch(title, watch) {
  const t = ' ' + String(title || '').toLowerCase() + ' ', hit = [];
  for (const c of watch.companies || []) {
    const names = String(c.name).split('|').map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (names.some((n) => new RegExp(`(^|[^a-z0-9])${n.replace(/[.*+?^${}()[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(t))) hit.push({ name: names[0], moves: c.moves || [] });
  }
  return hit;
}
function pibRelevant(title, watch) { const t = String(title || '').toLowerCase(); return (watch.pibWords || []).some((w) => t.includes(String(w).toLowerCase())); }

function create(deps = {}) {
  const dir = deps.dir || process.env.ORIGIN_NEWS_DIR || path.join(__dirname, 'data', 'origin-news');
  const now = deps.now || Date.now;
  const fetchFn = deps.fetch || ((u, o) => fetch(u, o));
  const cfgFile = deps.cfgFile || path.join(__dirname, 'config', 'origin-feeds.json');
  const S = { status: Object.fromEntries(SOURCES.map((s) => [s.key, { ok: null, at: null, items: null, kept: null, error: null, nextAt: 0, primed: false }])), seen: new Map(), day: null, rows: [] };

  function watch() { try { return { ...DEFAULT_WATCH, ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')) }; } catch (_) { return DEFAULT_WATCH; } }
  const fileOf = (day) => path.join(dir, `${day}.jsonl`);
  function loadDay(day) {
    S.day = day; S.rows = [];
    try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (!l) continue; try { const r = JSON.parse(l); S.rows.push(r); S.seen.set(r.uid, r.seenAt); } catch (_) {} } } catch (_) {}
  }
  function keep(row) {
    fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(fileOf(ymd(row.seenAt)), JSON.stringify(row) + '\n');
    if (ymd(row.seenAt) === S.day) S.rows.push(row);
  }

  async function pollOne(src) {
    const st = S.status[src.key], t0 = now();
    if (st.nextAt > t0) return; st.nextAt = t0 + src.gapSec * 1000;
    const ac = new AbortController(); const to = setTimeout(() => ac.abort(), 20000);
    try {
      let r = null, tried = [];
      for (const u of [src.url, ...(src.alt || [])]) {             // a source may answer on another address (region redirects)
        r = await fetchFn(u, { headers: { 'User-Agent': src.ua || UA, Accept: 'application/atom+xml, application/rss+xml, text/xml, */*' }, signal: ac.signal });
        tried.push(r.status); if (r.ok) { st.usedUrl = u; break; }
      }
      if (!r.ok) throw new Error(`HTTP ${tried.join('/')}${tried.includes(403) ? ' (refused by the site)' : ''}`);
      const items = parseFeed(await r.text(), src.kind), W = watch(); let kept = 0;
      const priming = !st.primed;          // first good read after a start: items were published before we looked
      for (const it of items) {
        const uid = `${src.key}|${it.id}`; if (S.seen.has(uid)) continue;
        const seenAt = now(); S.seen.set(uid, seenAt);
        if (S.seen.size > 20000) S.seen.delete(S.seen.keys().next().value);
        const hits = src.key === 'pib' ? (pibRelevant(it.title, W) ? [{ name: 'policy', moves: [] }] : []) : matchWatch(it.title, W);
        if (!hits.length) continue;
        kept++;
        keep({ uid, source: src.key, sourceName: src.name, stage: src.stage, title: it.title.slice(0, 300), link: it.link, publishedAt: it.publishedAt, seenAt,
          lagSec: it.publishedAt ? Math.round((seenAt - it.publishedAt) / 1000) : null, firstRead: priming, companies: hits.map((h) => h.name), moves: [...new Set(hits.flatMap((h) => h.moves))] });
      }
      Object.assign(st, { ok: true, at: now(), items: items.length, kept, error: null, primed: true });
    } catch (e) { Object.assign(st, { ok: false, at: now(), error: String(e.name === 'AbortError' ? 'timeout 20 s' : e.message).slice(0, 160) }); }
    finally { clearTimeout(to); }
  }
  /* the first read after a start only learns what is already there: those rows carry firstRead
     and are left out of the delay statistics (their gap measures our downtime, not the source) */
  let busy = false;
  async function tick() {
    if (busy) return; busy = true;
    try {
      const day = ymd(now()); if (S.day !== day) loadDay(day);
      await Promise.all(SOURCES.map((s) => pollOne(s)));
    } finally { busy = false; }
  }
  function rowsOf(day) {
    if (day === S.day) return S.rows.slice();
    const out = []; try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (l) try { out.push(JSON.parse(l)); } catch (_) {} } } catch (_) {}
    return out;
  }
  function status() { return SOURCES.map((s) => ({ key: s.key, name: s.name, stage: s.stage, url: s.url, gapSec: s.gapSec, carries: s.carries, ...S.status[s.key], nextAt: undefined })); }
  return { tick, rowsOf, status, S, SOURCES, _pollOne: pollOne };
}

module.exports = { create, parseFeed, matchWatch, pibRelevant, SOURCES, DEFAULT_WATCH };
