/**
 * NEWS INTELLIGENCE ENGINE — Antigravity Pro
 *
 * Collect → dedup → summarize → sentiment → confidence → affected stocks/sectors → score.
 *
 * Works out of the box with free RSS feeds and a finance sentiment lexicon (no API
 * key). If CLAUDE_AI_ENABLED + ANTHROPIC_API_KEY are set, headlines are batch-scored
 * by Claude for sharper sentiment. Everything degrades gracefully.
 *
 * Outputs: per-article newsImpactScore (0-100) + signed sentiment, and aggregate
 * marketSentiment + sectorSentiment.
 */
'use strict';
const fetch = require('node-fetch');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const STORE_DIR = process.env.NEWS_STORE_DIR || path.join(__dirname, 'data', 'news');
/* Cross-outlet / cross-day duplicates (docs/157 F5, docs/158 FRESHNESS ENGINE
   "reject duplicate articles"). The same story from two outlets, or the same
   story re-run the next day, was two catalysts. The key is the first eight
   words of the normalised title; a match inside DUP_WINDOW_MS marks the later
   item `duplicateOf` the earlier. Marked, COUNTED, never dropped — the item is
   still stored and served; only the event scan refuses it. */
const DUP_WINDOW_MS = 48 * 3600e3;
const dupKeyOf = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 8).join(' ');
/* Per-source silence (docs/157 F9): a feed that stops yielding new items must
   not read as a quiet day. A source is SILENT when the time since its last new
   item exceeds twice its own median gap, and at least SILENT_MIN_MS. The median
   needs SILENT_MIN_GAPS observations; before that the status is UNKNOWN. */
const SILENT_MIN_MS = 30 * 60e3;
const SILENT_MIN_GAPS = 10;
/* THE HOUR MATTERS. Measured 2026-09-17: the inbox carried two SILENT alerts,
   Mint at 01:47 IST and ET Markets at 02:47 IST, both with every fetch OK. Both
   were the Indian night. By morning those two were the day's most active
   sources. The all-day median gap cannot tell a broken feed from a desk that
   does not publish at 2am.
   A flat night-time mute would be wrong too: over the 64-day archive, ET Economy
   published 410 items in the 00:00 IST hour while Business Standard published 1
   between 00:00 and 07:00.
   So silence is judged against the source's OWN history for THAT hour: SILENT
   additionally requires that the source would have been expected to publish at
   least SILENT_MIN_EXPECTED items in the silent span. Seeing none when 3 are
   expected happens by chance about e^-3 = 5% of the time. Below that, the status
   is QUIET_HOURS — stated, never alerted. With fewer than PROFILE_MIN_DAYS of
   archive there is no profile and the rule is exactly the old one. */
const SILENT_MIN_EXPECTED = 3;
const PROFILE_MIN_DAYS = 7;
const PROFILE_DAYS = 60;
const AI_ENABLED = process.env.CLAUDE_AI_ENABLED === 'true' && !!process.env.ANTHROPIC_API_KEY;
const REFRESH_MS = Math.max(60, Number(process.env.NEWS_REFRESH_SEC || 300)) * 1000;
const MAX_KEEP = 400;
/* A FEED CAN SERVE OLD ARTICLES AS IF THEY WERE NEW.
   Measured 2026-09-18 over the 65-day archive: 930 items — every one of them from
   Moneycontrol's business.xml — carried a publish date of 2024-04-23, a single frozen
   day, and were ingested as today's news. Nothing caught it: the ids were new, so the
   silence check saw a healthy feed, and the items went into the panel with a two-year-old
   date. An item published this much earlier than the moment we fetched it is marked
   backdated and counted per source; it is kept (throwing it away would hide the fault)
   but a reader can leave it out, and status() reports the count. */
const BACKDATED_DAYS = Math.max(1, Number(process.env.NEWS_BACKDATED_DAYS || 7));

// ── configurable sources (override with NEWS_SOURCES=[{id,name,url,weight}]) ──
const DEFAULT_SOURCES = [
  { id: 'et-markets',   name: 'ET Markets',     url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms', weight: 1.0 },
  { id: 'moneycontrol', name: 'Moneycontrol',   url: 'https://www.moneycontrol.com/rss/business.xml',                        weight: 1.0 },
  { id: 'bs-markets',   name: 'Business Std',    url: 'https://www.business-standard.com/rss/markets-106.rss',                weight: 0.9 },
  { id: 'livemint',     name: 'Mint Markets',    url: 'https://www.livemint.com/rss/markets',                                 weight: 0.9 },
  { id: 'et-economy',   name: 'ET Economy',      url: 'https://economictimes.indiatimes.com/news/economy/rssfeeds/1373380680.cms', weight: 0.8 },
];
function sources() { try { const c = JSON.parse(process.env.NEWS_SOURCES || '[]'); if (Array.isArray(c) && c.length) return c; } catch (_) {} return DEFAULT_SOURCES; }

// ── tiny RSS/Atom parser (no extra deps) ──
function decodeEntities(s) {
  return String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp|#160);/gi, m => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ', '&#160;': ' ' }[m.toLowerCase()] || ' '));
}
function strip(s) { return decodeEntities(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
function parseFeed(xml, src) {
  const out = [];
  const blocks = xml.split(/<(?:item|entry)[\s>]/i).slice(1);
  for (const b of blocks) {
    const tag = name => { const m = b.match(new RegExp('<' + name + '[^>]*>([\\s\\S]*?)<\\/' + name + '>', 'i')); return m ? strip(m[1]) : ''; };
    const linkAttr = () => { const m = b.match(/<link[^>]*href="([^"]+)"/i); return m ? m[1] : ''; };
    const title = tag('title');
    if (!title) continue;
    const link = tag('link') || linkAttr() || tag('guid');
    const desc = tag('description') || tag('summary') || tag('content:encoded') || tag('content');
    const pub = tag('pubDate') || tag('published') || tag('updated') || tag('dc:date');
    out.push({ title, link, desc, pubDate: pub, source: src.id, sourceName: src.name, weight: src.weight || 1 });
  }
  return out;
}

// ── finance sentiment lexicon ──
const BULL = ['surge','surges','soar','soars','rally','rallies','gain','gains','jump','jumps','rise','rises','rose','rebound','recover','recovers','record high','all-time high','beat','beats','profit','profits','growth','upgrade','upgrades','outperform','bullish','strong','robust','boom','breakout','expand','expands','positive','optimis','inflow','inflows','dividend','bonus','buyback','order win','wins order','bags order','approval','approved','launch','launches','tie-up','partnership','acquire','acquires','stake buy','multibagger','target raised','hikes target','margin expansion','upbeat','rerating','re-rating'];
const BEAR = ['fall','falls','fell','drop','drops','plunge','plunges','slump','slumps','crash','crashes','tumble','decline','declines','loss','losses','miss','misses','cut','cuts','downgrade','downgrades','underperform','bearish','weak','weakness','slowdown','recession','default','defaults','fraud','probe','raid','ban','bans','penalty','fine','fined','lawsuit','resign','resigns','layoff','layoffs','warn','warning','warns','negative','outflow','outflows','selloff','sell-off','pressure','concern','concerns','risk','risks','tariff','hike','hikes','inflation','crisis','halt','halts','recall','derail','default risk','stake sale','block deal sell','downbeat','de-rating'];
const NEG = ['no ', 'not ', 'without', 'fails to', 'denies'];

/* 03-10-2026: words are matched WHOLE. Measured on the News Panel's first read: the old substring test
   found BEAR "ban" inside every "Bank" headline ("HDFC Bank appoints Anup Bagchi as MD and CEO" scored
   −33, so HDFC Bank's CEO news read bearish), "cut" inside "executes", "fall" inside
   "shortfall", "gain" inside "again". A lexicon entry that is a stem on purpose ("optimis") still matches
   as a word start. */
const STEMS = new Set(['optimis']);
const _wre = new Map();
const wordRe = (w) => { let r = _wre.get(w); if (!r) { const e = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); r = new RegExp('(^|[^a-z0-9])' + e + (STEMS.has(w) ? '' : '(?![a-z0-9])')); _wre.set(w, r); } return r; };
const hasWord = (t, w) => wordRe(w).test(t);
function sentiment(text) {
  const t = ' ' + String(text).toLowerCase() + ' ';
  let bull = 0, bear = 0;
  for (const w of BULL) if (hasWord(t, w)) bull += w.length > 6 ? 1.4 : 1;
  for (const w of BEAR) if (hasWord(t, w)) bear += w.length > 6 ? 1.4 : 1;
  // light negation flip near a bull word
  for (const n of NEG) { let i = t.indexOf(n); while (i !== -1) { const win = t.slice(i, i + 40); if (BULL.some(w => hasWord(win, w))) { bull -= 1; bear += 1; } i = t.indexOf(n, i + 1); } }
  bull = Math.max(0, bull); bear = Math.max(0, bear);
  const total = bull + bear;
  const net = bull - bear;
  const score = total ? Math.round(Math.max(-100, Math.min(100, (net / total) * 100 * Math.min(1, total / 3)))) : 0;
  const label = score >= 12 ? 'BULLISH' : score <= -12 ? 'BEARISH' : 'NEUTRAL';
  // confidence: signal strength × directional agreement
  const agree = total ? Math.abs(net) / total : 0;
  const confidence = Math.round(Math.max(35, Math.min(95, 35 + Math.min(1, total / 4) * 40 + agree * 20)));
  return { score, label, confidence, bull: +bull.toFixed(1), bear: +bear.toFixed(1) };
}

function summarize(article) {
  const text = (article.desc && article.desc.length > 40) ? article.desc : article.title;
  const sentences = String(text).replace(/([.!?])\s+/g, '$1').split('');
  let s = sentences.slice(0, 2).join(' ').trim();
  if (s.length > 240) s = s.slice(0, 237) + '…';
  return s || article.title;
}

// ── stock & sector dictionary (NIFTY-heavy; extend via NEWS_STOCKS) ──
const STOCKS = [
  ['RELIANCE','Energy',['reliance','ril','jio','reliance industries']], ['TCS','IT',['tcs','tata consultancy']],
  ['INFY','IT',['infosys','infy']], ['HDFCBANK','Banking',['hdfc bank','hdfcbank']], ['ICICIBANK','Banking',['icici bank','icicibank']],
  ['SBIN','PSU Bank',['sbi','state bank']], ['AXISBANK','Banking',['axis bank']], ['KOTAKBANK','Banking',['kotak']],
  ['BHARTIARTL','Telecom',['bharti airtel','airtel']], ['ITC','FMCG',['itc']], ['HINDUNILVR','FMCG',['hindustan unilever','hul']],
  ['LT','Infra',['larsen','l&t','larsen & toubro']], ['BAJFINANCE','NBFC',['bajaj finance']], ['MARUTI','Auto',['maruti','maruti suzuki']],
  ['TMPV','Auto',['tata motors','tata motors passenger','jlr']], ['M&M','Auto',['mahindra & mahindra','m&m','mahindra']], ['SUNPHARMA','Pharma',['sun pharma']],
  ['DRREDDY','Pharma',["dr reddy","dr. reddy","dr reddy's"]], ['CIPLA','Pharma',['cipla']], ['TATASTEEL','Metals',['tata steel']],
  ['JSWSTEEL','Metals',['jsw steel']], ['HINDALCO','Metals',['hindalco']], ['COALINDIA','PSU',['coal india']], ['NTPC','Power',['ntpc']],
  ['POWERGRID','Power',['power grid','powergrid']], ['ONGC','Energy',['ongc']], ['ADANIENT','Adani',['adani enterprises','adani ent']],
  ['ADANIPORTS','Adani',['adani ports']], ['ASIANPAINT','Paints',['asian paints']], ['ULTRACEMCO','Cement',['ultratech']],
  ['TITAN','Consumer',['titan']], ['WIPRO','IT',['wipro']], ['HCLTECH','IT',['hcl tech','hcltech','hcl technologies']],
  ['TECHM','IT',['tech mahindra','techm']], ['NESTLEIND','FMCG',['nestle']], ['BAJAJFINSV','NBFC',['bajaj finserv']],
  ['INDUSINDBK','Banking',['indusind']], ['GRASIM','Cement',['grasim']], ['DIVISLAB','Pharma',['divi','divis lab']],
  ['EICHERMOT','Auto',['eicher','royal enfield']], ['BPCL','Energy',['bpcl','bharat petroleum']], ['IOC','Energy',['indian oil','ioc']],
  ['VEDL','Metals',['vedanta']], ['DLF','Realty',['dlf']], ['PNB','PSU Bank',['punjab national','pnb']], ['BANKBARODA','PSU Bank',['bank of baroda']],
  ['ETERNAL','Consumer',['zomato','eternal']], ['PAYTM','Fintech',['paytm','one97']], ['IRCTC','PSU',['irctc']],
  /* BSE Limited is F&O-eligible but the bare word "bse" appears in "BSE Sensex"
     and "BSE-listed" on nearly every market story, so only its full forms are
     matched. LTM Limited stays unmatched for the same reason: "LTM" is also
     "last twelve months". Both are named here so the gap is on the record. */
  ['BSE','Exchange',['bse limited','bse ltd']],
];
/* EVERY F&O STOCK CAN BE NAMED. (2026-09-15)
 *
 * The hand-written table above covered 46 of the 210 F&O symbols; the other 164
 * could never have a headline attributed to them, whatever the news said. The
 * gap is filled from the instrument masters, with the same whole-name rule the
 * primary feeds use (primary-feeds.js nameMatcher):
 *
 *   - the company's normalised name (suffixes like Limited/Ltd/India dropped),
 *     when it has at least two words;
 *   - a one-word name only when it is a distinctive brand of five or more letters
 *     and not a generic word ("bank", "container", "eternal" are excluded);
 *   - never an alias that is a substring of ANOTHER listed company's name, so
 *     "union bank" cannot claim a headline about City Union Bank.
 *
 * Generated rows carry 'generated' as a fourth field so a reader can tell them
 * from the curated ones. Measured before this change: 46/210 covered. */
const ACRONYM_OK = new Set(['ABB', 'GAIL', 'NMDC', 'NHPC', 'NBCC', 'SRF', 'UPL', 'BHEL', 'BEL', 'BDL', 'HAL', 'SAIL', 'IRFC', 'PFC', 'IOC', 'ONGC', 'NTPC', 'HPCL', 'BPCL', 'MCX', 'CDSL', 'PNB', 'IDFC', 'CESC', 'MRF', 'CGPOWER']);
const GENERIC_ONE_WORD = new Set(['bank', 'container', 'eternal', 'bse', 'nse', 'power', 'energy', 'finance', 'capital', 'india', 'global', 'international', 'industries', 'motors', 'steel', 'cement', 'pharma', 'tech', 'infra', 'life', 'union', 'indian', 'national', 'general', 'united', 'central', 'state']);
const NAME_STOP = new Set(['limited', 'ltd', 'ltd.', 'pvt', 'pvt.', 'private', 'the', '&', 'and', 'of', 'co', 'co.', 'corp', 'corporation', 'company', 'india']);
const normName = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w && !NAME_STOP.has(w)).join(' ');
(function augmentFromMasters() {
  let master = [], universe = [];
  try { master = require('./safe-write').readJsonSync(path.join(__dirname, 'market-data', 'india_stock_master.json'), {}); } catch (_) { master = []; }
  try { universe = (require('./safe-write').readJsonSync(path.join(__dirname, 'data', 'stock-universe.json'), {}).stocks || []); } catch (_) { universe = []; }
  const have = new Set(STOCKS.map((r) => r[0]));
  const byS = new Map((Array.isArray(master) ? master : []).map((r) => [String(r.nse_symbol || '').toUpperCase(), r]));
  const allNames = (Array.isArray(master) ? master : []).map((r) => normName(r.company_name)).filter(Boolean);
  /* Curated, where the master's legal name is not what headlines say. */
  const curated = [
    ['LICI', 'Insurance', ['lic', 'life insurance corporation'], ['sbi life', 'hdfc life', 'icici prudential life', 'max life']],
    ['BANKINDIA', 'PSU Bank', ['bank of india'], ['state bank of india', 'reserve bank of india', 'union bank of india', 'central bank of india', 'idbi bank of india']],
    ['CONCOR', 'Logistics', ['concor', 'container corporation'], []],
    ['OIL', 'Energy', ['oil india'], ['indian oil']],
    ['RECLTD', 'PSU', ['rec ltd', 'rec limited', 'rural electrification'], []],
  ];
  for (const row of curated) if (!have.has(row[0])) { STOCKS.push([row[0], row[1], row[2], 'curated-2026-09-15', row[3]]); have.add(row[0]); }
  for (const r of universe) {
    if (!r || r.f !== 1) continue;
    const sym = String(r.s).toUpperCase(); if (have.has(sym)) continue;
    const m = byS.get(sym); const name = normName((m && m.company_name) || r.n);
    const words = name.split(' ').filter(Boolean);
    let alias = null;
    if (words.length >= 2) alias = name;
    else if (words.length === 1 && words[0].length >= 5 && !GENERIC_ONE_WORD.has(words[0])) alias = words[0];
    /* Short acronyms that Indian financial headlines print as-is. Curated, not
       derived: "oil", "rec" and "bse" are English words or ambiguous and stay out. */
    else if (ACRONYM_OK.has(sym)) alias = sym.toLowerCase();
    if (!alias) continue;
    /* Word-bounded: "abb" is not inside "abbott", "upl" is not inside "centuple".
       A longer listed name that CONTAINS the alias as whole words ("nmdc steel",
       "city union bank") does not exclude it; it is recorded as a conflict phrase
       and detectStocks() suppresses the alias whenever that longer phrase is in
       the text — longest match wins. */
    const bounded = (n) => (' ' + n + ' ').includes(' ' + alias + ' ');
    const conflicts = allNames.filter((n) => n !== name && bounded(n));
    STOCKS.push([sym, (m && m.sector) || 'F&O', [alias], 'generated', conflicts]);
    have.add(sym);
  }
})();

/* A hand-written alias that is also a whole word inside ANOTHER listed
   company's name. MEASURED 2026-09-16: M&M claimed 77 Tech Mahindra items,
   RELIANCE claimed 47 Jio Financial items, LICI claimed 15 LIC Housing items.
   Word boundaries alone cannot fix these — "mahindra" really is a whole word in
   "Tech Mahindra" — so the longer company name suppresses the shorter alias,
   the same rule the generated rows already use. */
const CROSS_COMPANY = {
  'M&M': ['tech mahindra', 'mahindra logistics', 'mahindra holidays', 'mahindra lifespace',
    'mahindra & mahindra financial services', 'mahindra finance', 'm&m finance', 'mahindra financial',
    /* "Kotak Mahindra Bank Q2 results" used to claim M&M as well, because Mahindra is a
       whole word inside the bank name. Anand Mahindra the person is not the company either. */
    'kotak mahindra', 'kotak mahindra bank', 'mahindra ugine'],
  RELIANCE: ['jio financial', 'jio financial services', 'reliance power', 'reliance infrastructure', 'reliance capital', 'anil ambani'],
  LICI: ['lic housing finance', 'lic housing'],
  BAJFINANCE: ['bajaj finserv', 'bajaj auto', 'bajaj holdings', 'bajaj allianz', 'bajaj housing finance'],
  TMPV: ['tata motors finance'],
  /* MEASURED 2026-09-18 over 23,760 archived items: these brand-sharing arms produced
     236 claims on the parent. Most are separately listed companies of their own —
     SBILIFE, SBICARD, LTTS, LTF, PNBHOUSING, M&MFIN — and the rest are unlisted
     subsidiaries. A story about the broking arm recommending shares is not news about
     the bank. The counts that led to each line are in docs/178. */
  SBIN: ['sbi funds management', 'sbi funds', 'sbi mutual fund', 'sbi life', 'sbi cards', 'sbi card',
    'sbi securities', 'sbi general insurance', 'sbi amc', 'sbi capital markets', 'sbicaps'],
  BHARTIARTL: ['airtel payments bank', 'bharti hexacom', 'airtel africa', 'bharti infratel'],
  LT: ['l&t technology services', 'l&t finance', 'l&t foods', 'lt foods', 'l&t metro', 'l&t infotech', 'lti mindtree', 'l&t mutual fund'],
  KOTAKBANK: ['kotak securities', 'kotak institutional equities', 'kotak equities', 'kotak mahindra amc',
    'kotak mutual fund', 'kotak alternate', 'kotak life', 'kotak mahindra life'],
  PNB: ['pnb housing finance', 'pnb housing', 'pnb metlife', 'pnb gilts'],
  ICICIBANK: ['icici securities', 'icici prudential', 'icici lombard', 'icici direct', 'icici amc'],
  HDFCBANK: ['hdfc amc', 'hdfc life', 'hdfc securities', 'hdfc asset management', 'hdfc ergo', 'hdfc mutual fund', 'hdfc capital'],
  AXISBANK: ['axis securities', 'axis mutual fund', 'axis amc', 'axis max life', 'axis capital', 'axis finance', 'axis direct'],
};

const SECTOR_KW = {
  'Banking': ['bank','banking','credit growth','npa','deposit'],
  'IT': ['it sector','software','tech stocks','deal wins','attrition'],
  'Auto': ['auto sales','vehicle sales','passenger vehicle','two-wheeler','ev '],
  'Pharma': ['pharma','drug','usfda','api '],
  'FMCG': ['fmcg','consumer goods','rural demand'],
  'Energy': ['crude','oil price','opec','refining','gas price'],
  'Metals': ['steel price','metal','aluminium','iron ore','copper'],
  'Realty': ['real estate','realty','housing','property'],
  'PSU Bank': ['psu bank','public sector bank'],
  'Power': ['power demand','electricity','renewable'],
  'Telecom': ['telecom','tariff hike','spectrum','5g'],
  'NBFC': ['nbfc','microfinance'],
};
/* Normalise to space-separated words so a boundary cannot be hidden by
   punctuation: "Q1 results: Infosys, TCS" becomes " q1 results infosys tcs ". */
const wordsOf = (s) => ' ' + String(s || '').toLowerCase().replace(/[^a-z0-9&]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';

function detectStocks(text) {
  /* EVERY row matches on WHOLE WORDS now, hand-written rows included.
     MEASURED 2026-09-16: the 49 original rows carried no `kind`, so the ternary
     sent them down a loose branch that matched any word merely starting or
     ending with the alias. "Centre divides ministry" returned DIVISLAB ('divi'
     inside "divides"); "closed in april" returned RELIANCE ('ril' at the end of
     "april"). 845 false (symbol,item) claims across 23,073 items, 176 of them
     claiming a DIFFERENT listed company. There is no case where a loose match
     is wanted, so the branch is gone rather than made conditional. */
  const t = wordsOf(text);
  const raw = ' ' + String(text).toLowerCase() + ' ';
  const stocks = new Set(), sectors = new Set();
  /* THE SIBLING'S NAME IS CUT OUT, NOT THE WHOLE HEADLINE.
     The old rule dropped the symbol whenever a sibling phrase appeared anywhere in the
     text, so "SBI Q1 profit rises; SBI Life also gains" lost SBI altogether. Cutting the
     sibling phrase out and then looking for the alias in what remains answers the real
     question: is the brand used for the parent ANYWHERE outside its sibling's name?
     Measured 2026-09-18 on 23,760 items: 236 claims came from a sibling's name. */
  const maskedFor = (sym) => {
    const phrases = CROSS_COMPANY[sym] || [];
    if (!phrases.length) return t;
    let m = t;
    for (const p of phrases) {
      const w = wordsOf(p);
      while (m.includes(w)) m = m.replace(w, ' ');
    }
    return m;
  };
  for (const [sym, sec, aliases, kind, conflicts] of STOCKS) {
    const mine = maskedFor(sym);
    for (const a of aliases) {
      if (!mine.includes(wordsOf(a))) continue;
      /* Longest match wins: a generated alias yields to a longer listed name that
         is actually in the text ("nmdc" inside "nmdc steel", "union bank" inside
         "city union bank"). */
      if (Array.isArray(conflicts) && conflicts.some((c) => t.includes(wordsOf(c)))) continue;
      stocks.add(sym); sectors.add(sec); break;
    }
  }
  /* Sector keywords keep the raw text: several are phrases with punctuation. */
  for (const [sec, kws] of Object.entries(SECTOR_KW)) for (const k of kws) if (raw.includes(k)) { sectors.add(sec); break; }
  return { stocks: [...stocks], sectors: [...sectors] };
}

function impactScore(a) {
  const sev = Math.abs(a.sentiment.score) / 100;        // how strong the sentiment
  const conf = a.sentiment.confidence / 100;
  const src = a.weight || 1;
  const reach = Math.min(1, (a.stocks.length * 0.25) + (a.sectors.length * 0.15) + 0.3);
  const recency = recencyFactor(a.ts);
  return Math.round(Math.max(0, Math.min(100, sev * 55 + conf * 15 + reach * 20 + recency * 10)) * src);
}
function recencyFactor(ts) { const h = (Date.now() - ts) / 3600000; return h <= 1 ? 1 : h <= 4 ? 0.8 : h <= 12 ? 0.5 : h <= 24 ? 0.3 : 0.1; }

/**
 * Items per source per IST hour over the archive's last `days` day-files, with
 * the number of days on which each source published at all. Arrival time is the
 * capture time where recorded, else the publication time.
 */
function hourlyProfile(dir, { now = Date.now(), days = PROFILE_DAYS } = {}) {
  const today = new Date(now + 330 * 60000).toISOString().slice(0, 10);
  const files = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => /^news-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f) && f.slice(5, 15) < today).sort().slice(-days)
    : [];
  const sourcesOut = {};
  for (const f of files) {
    const seenToday = new Set();
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/)) {
      if (!line) continue;
      let o; try { o = JSON.parse(line); } catch (_) { continue; }
      const at = Date.parse(o.capturedAt || o.publishedAt) || o.ts;
      if (!o.source || !Number.isFinite(at)) continue;
      const s = sourcesOut[o.source] || (sourcesOut[o.source] = { byHour: new Array(24).fill(0), days: 0, items: 0 });
      s.byHour[new Date(at + 330 * 60000).getUTCHours()]++; s.items++;
      if (!seenToday.has(o.source)) { seenToday.add(o.source); s.days++; }
    }
  }
  return { sources: sourcesOut, files: files.length, from: files[0] ? files[0].slice(5, 15) : null, to: files.length ? files[files.length - 1].slice(5, 15) : null };
}

class NewsEngine {
  /** @param {object} [opts] { fetch, now } — injectable for tests; production uses node-fetch and Date.now. */
  constructor(opts = {}) {
    this.items = []; this.seen = new Set(); this.lastRefresh = null; this.lastError = null;
    this._fetch = opts.fetch || fetch;
    this._now = opts.now || (() => Date.now());
    this._dup = new Map();       // dupKey → { id, at }
    this._src = new Map();       // source id → health
    this.duplicates = 0;         // duplicates marked in this process
    this._loadToday();
  }
  _srcHealth(id, name) {
    if (!this._src.has(id)) this._src.set(id, { id, name, fetches: 0, ok: 0, failed: 0, lastFetchAt: null, lastOkAt: null, lastError: null, lastNewItemAt: null, newItems: 0, gaps: [], backdated: 0, lastBackdatedAt: null });
    return this._src.get(id);
  }
  _rememberDup(title, id, at) {
    const k = dupKeyOf(title);
    if (!k) return null;
    const prior = this._dup.get(k);
    if (prior && prior.id !== id && at - prior.at <= DUP_WINDOW_MS) return prior.id;
    this._dup.set(k, { id, at });
    return null;
  }
  _pruneDup(now) { for (const [k, v] of this._dup) if (now - v.at > DUP_WINDOW_MS) this._dup.delete(k); }

  _file(d = this._date()) { return path.join(STORE_DIR, `news-${d}.jsonl`); }
  /* The INJECTED clock, not Date.now(). Found 2026-09-17: the archive file was
     named from the wall clock while everything else used `this._now()`, so
     test/news-dedup-silence failed on any real day other than its fixed clock's —
     proven by running the unmodified engine from the git index, which failed at
     the same line — and the silence assertions after it never ran. In production
     `_now` IS Date.now, so nothing changes there. */
  _date() { return new Date(this._now() + 330 * 60000).toISOString().slice(0, 10); }
  _loadToday() {
    /* Yesterday's titles are loaded into the duplicate window too, so a story
       re-run the next morning is still recognised after a restart. */
    const now = this._now();
    const yday = new Date(now + 330 * 60000 - 86400e3).toISOString().slice(0, 10);
    for (const d of [yday, this._date()]) {
      try { const f = this._file(d); if (!fs.existsSync(f)) continue;
        for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean)) {
          let o; try { o = JSON.parse(line); } catch (parseErr) { this.lastError = `load ${d}: bad line (${parseErr.message})`; continue; }
          if (!o || !o.id) continue;
          const at = Date.parse(o.capturedAt || o.publishedAt) || o.ts || now;
          if (!o.duplicateOf) this._rememberDup(o.title, o.id, at);
          if (d !== this._date()) continue;
          this.items.push(o); this.seen.add(o.id);
        }
      } catch (e) { this.lastError = `load ${d}: ${e.message}`; }
    }
    this.items = this.items.slice(-MAX_KEEP);
  }
  _persist(a) { try { fs.mkdirSync(STORE_DIR, { recursive: true }); fs.appendFileSync(this._file(), JSON.stringify(a) + '\n'); } catch (_) {} }

  _key(raw) { return crypto.createHash('sha1').update((raw.link || '') + '|' + raw.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60)).digest('hex').slice(0, 16); }

  async refresh() {
    const all = [];
    const fetchedAt = this._now();
    await Promise.all(sources().map(async src => {
      const h = this._srcHealth(src.id, src.name);
      h.fetches++; h.lastFetchAt = fetchedAt;
      try {
        const r = await this._fetch(src.url, { timeout: 8000, headers: { 'User-Agent': 'Mozilla/5.0 AntigravityNews/1.0' } });
        if (!r.ok) { h.failed++; h.lastError = `HTTP ${r.status}`; return; }
        const xml = await r.text();
        all.push(...parseFeed(xml, src));
        h.ok++; h.lastOkAt = fetchedAt; h.lastError = null;
      } catch (e) { h.failed++; h.lastError = e.message; this.lastError = `${src.id}: ${e.message}`; }
    }));
    let added = 0, dups = 0;
    const newBySource = {};
    for (const raw of all) {
      const id = this._key(raw);
      if (this.seen.has(id)) continue;
      this.seen.add(id);
      const text = (raw.title + '. ' + (raw.desc || '')).slice(0, 600);
      const sent = sentiment(text);
      const { stocks, sectors } = detectStocks(text);
      const ts = Date.parse(raw.pubDate) || fetchedAt;
      const backdatedDays = Math.round((fetchedAt - ts) / 86400000);
      const backdated = backdatedDays >= BACKDATED_DAYS;
      const duplicateOf = this._rememberDup(raw.title, id, fetchedAt);
      const a = {
        id, title: raw.title, summary: summarize(raw), url: raw.link, source: raw.source, sourceName: raw.sourceName,
        weight: raw.weight, publishedAt: new Date(ts).toISOString(), ts,
        /* When WE first saw it. `ts` is the outlet's claim; the gap between the
           two is the publish→ingest lag, unmeasurable before this field existed. */
        capturedAt: new Date(fetchedAt).toISOString(),
        duplicateOf,
        /* the outlet's own date is older than the day we fetched it — see BACKDATED_DAYS */
        backdated: backdated || undefined, backdatedDays: backdated ? backdatedDays : undefined,
        sentiment: sent, stocks, sectors, impactScore: 0,
      };
      a.impactScore = impactScore(a);
      this.items.push(a); this._persist(a); added++;
      if (duplicateOf) dups++;
      if (backdated) { const h = this._srcHealth(raw.source, raw.sourceName); h.backdated = (h.backdated || 0) + 1; h.lastBackdatedAt = fetchedAt; }
      newBySource[raw.source] = (newBySource[raw.source] || 0) + 1;
    }
    this.duplicates += dups;
    for (const [id, n] of Object.entries(newBySource)) {
      const h = this._srcHealth(id);
      if (h.lastNewItemAt) { h.gaps.push(fetchedAt - h.lastNewItemAt); if (h.gaps.length > 200) h.gaps.shift(); }
      h.lastNewItemAt = fetchedAt; h.newItems += n;
    }
    this._pruneDup(fetchedAt);
    this.items.sort((x, y) => y.ts - x.ts);
    if (this.items.length > MAX_KEEP) this.items = this.items.slice(0, MAX_KEEP);
    this.lastRefresh = new Date(fetchedAt).toISOString();
    return { fetched: all.length, added, duplicates: dups, total: this.items.length };
  }

  /** The per-source, per-IST-hour publication profile, rebuilt once per IST day. */
  hourlyProfile(now = this._now()) {
    const day = new Date(now + 330 * 60000).toISOString().slice(0, 10);
    if (this._profile === undefined || (this._profile && this._profile.builtFor !== day)) {
      try { this._profile = { ...hourlyProfile(STORE_DIR, { now, days: PROFILE_DAYS }), builtFor: day }; }
      catch (e) { this._profile = { builtFor: day, error: e.message, sources: {} }; }
    }
    return this._profile;
  }

  /** Items this source would be expected to publish between two instants, from its own hourly history; null when unknown. */
  expectedItems(sourceId, fromMs, toMs, now = this._now()) {
    const p = this.hourlyProfile(now);
    const s = p && p.sources ? p.sources[sourceId] : null;
    if (!s || s.days < PROFILE_MIN_DAYS || !(toMs > fromMs)) return null;
    let e = 0;
    const HOUR = 3600e3;
    const IST = 330 * 60000;
    /* Buckets are IST hours. India is UTC+5:30 — a HALF-hour offset — so buckets
       aligned to UTC hours start at :30 IST and every span is read against the
       wrong hour for half its length. Caught by test/news-silence-hours: a desk
       dead for 40 minutes at 10:00 IST was credited with 2 expected items instead
       of 8 and read QUIET_HOURS — the fix for a false alarm hiding a real one. */
    for (let t = Math.floor((fromMs + IST) / HOUR) * HOUR - IST; t < toMs; t += HOUR) {
      const overlap = Math.min(toMs, t + HOUR) - Math.max(fromMs, t);
      if (overlap <= 0) continue;
      const h = new Date(t + 330 * 60000).getUTCHours();
      e += (s.byHour[h] / s.days) * (overlap / HOUR);
    }
    return +e.toFixed(2);
  }

  /** Per-source silence, from this process's own observed gaps. Never guesses a median from fewer than SILENT_MIN_GAPS gaps. */
  silence(now = this._now()) {
    const rows = [];
    for (const src of sources()) {
      const h = this._srcHealth(src.id, src.name);
      const gaps = h.gaps.slice().sort((a, b) => a - b);
      const median = gaps.length >= SILENT_MIN_GAPS ? gaps[Math.floor(gaps.length / 2)] : null;
      const silentMs = h.lastNewItemAt ? now - h.lastNewItemAt : null;
      let status, why, expected = null;
      if (median === null) { status = 'UNKNOWN'; why = `${gaps.length} of ${SILENT_MIN_GAPS} gaps observed — no median yet`; }
      else if (silentMs > Math.max(2 * median, SILENT_MIN_MS)) {
        expected = this.expectedItems(src.id, h.lastNewItemAt, now, now);
        const quiet = `no new item for ${Math.round(silentMs / 60e3)} min; this source's median gap is ${Math.round(median / 60e3)} min`;
        if (expected !== null && expected < SILENT_MIN_EXPECTED) {
          status = 'QUIET_HOURS';
          why = `${quiet}, but at these hours its own history expects only ${expected} item(s) in that span — `
              + `seeing none happens by chance ${Math.round(Math.exp(-expected) * 100)}% of the time. Quiet, not broken.`;
        } else {
          status = 'SILENT';
          why = expected === null ? quiet
            : `${quiet}; its own history expects ${expected} items in that span at these hours, so seeing none is a ${Math.round(Math.exp(-expected) * 100)}% chance`;
        }
      }
      else { status = 'OK'; why = null; }
      rows.push({ id: src.id, name: src.name, status, why, silentMs, medianGapMs: median, gapsObserved: gaps.length, expectedInSpan: expected,
                  fetches: h.fetches, ok: h.ok, failed: h.failed, lastOkAt: h.lastOkAt ? new Date(h.lastOkAt).toISOString() : null,
                  lastError: h.lastError, lastNewItemAt: h.lastNewItemAt ? new Date(h.lastNewItemAt).toISOString() : null, newItems: h.newItems,
                  backdated: h.backdated || 0, lastBackdatedAt: h.lastBackdatedAt ? new Date(h.lastBackdatedAt).toISOString() : null,
                  backdatedNote: h.backdated ? `${h.backdated} item(s) arrived dated ${BACKDATED_DAYS}+ days before we fetched them — the feed is serving old articles as new` : null });
    }
    const p = this._profile;
    return { at: new Date(now).toISOString(), silent: rows.filter((r) => r.status === 'SILENT').map((r) => r.id), sources: rows,
             profile: p ? { builtFor: p.builtFor, from: p.from || null, to: p.to || null, files: p.files || 0, error: p.error || null } : null,
             rule: `SILENT when the time since the last new item exceeds 2× the source's own median gap and ${SILENT_MIN_MS / 60e3} min, `
                 + `AND the source's own history for those IST hours expects at least ${SILENT_MIN_EXPECTED} items in the span `
                 + `(below that: QUIET_HOURS, not alerted; with under ${PROFILE_MIN_DAYS} days of archive the hour test is skipped). `
                 + `UNKNOWN until ${SILENT_MIN_GAPS} gaps are observed` };
  }

  recent(limit = 50, opts = {}) {
    let list = this.items;
    if (opts.sector) list = list.filter(a => a.sectors.includes(opts.sector));
    if (opts.stock) list = list.filter(a => a.stocks.includes(String(opts.stock).toUpperCase()));
    if (opts.sentiment) list = list.filter(a => a.sentiment.label === String(opts.sentiment).toUpperCase());
    return list.slice(0, Math.max(1, Math.min(200, limit)));
  }

  // weighted aggregate over the last `windowH` hours
  marketSentiment(windowH = 12) {
    const cut = Date.now() - windowH * 3600000;
    const recent = this.items.filter(a => a.ts >= cut);
    if (!recent.length) return { label: 'NEUTRAL', score: 0, confidence: 0, articles: 0, bullish: 0, bearish: 0, neutral: 0 };
    let wsum = 0, num = 0; const cnt = { BULLISH: 0, BEARISH: 0, NEUTRAL: 0 };
    for (const a of recent) { const w = (a.weight || 1) * (a.impactScore / 100 + 0.2) * recencyFactor(a.ts); num += a.sentiment.score * w; wsum += w; cnt[a.sentiment.label]++; }
    const score = wsum ? Math.round(num / wsum) : 0;
    const label = score >= 10 ? 'BULLISH' : score <= -10 ? 'BEARISH' : 'NEUTRAL';
    const dir = cnt.BULLISH + cnt.BEARISH;
    const confidence = Math.round(Math.max(35, Math.min(95, 40 + Math.min(1, recent.length / 15) * 30 + (dir ? Math.abs(cnt.BULLISH - cnt.BEARISH) / dir : 0) * 20)));
    return { label, score, confidence, articles: recent.length, bullish: cnt.BULLISH, bearish: cnt.BEARISH, neutral: cnt.NEUTRAL, windowH };
  }

  sectorSentiment(windowH = 24) {
    const cut = Date.now() - windowH * 3600000;
    const map = {};
    for (const a of this.items) { if (a.ts < cut) continue; for (const s of a.sectors) { (map[s] || (map[s] = { sector: s, num: 0, w: 0, articles: 0 })); const w = (a.impactScore / 100 + 0.2); map[s].num += a.sentiment.score * w; map[s].w += w; map[s].articles++; } }
    return Object.values(map).map(m => { const score = m.w ? Math.round(m.num / m.w) : 0; return { sector: m.sector, score, label: score >= 10 ? 'BULLISH' : score <= -10 ? 'BEARISH' : 'NEUTRAL', articles: m.articles }; })
      .sort((a, b) => Math.abs(b.score) - Math.abs(a.score));
  }

  status() {
    const sil = this.silence();
    return { aiEnabled: AI_ENABLED, sources: sources().length, items: this.items.length, lastRefresh: this.lastRefresh, lastError: this.lastError, refreshSec: REFRESH_MS / 1000,
             duplicates: { markedThisProcess: this.duplicates, inMemory: this.items.filter((a) => a.duplicateOf).length, windowH: DUP_WINDOW_MS / 3600e3, rule: 'same first-8-words title within the window → duplicateOf; kept and counted, never dropped' },
             silence: { silent: sil.silent, unknown: sil.sources.filter((r) => r.status === 'UNKNOWN').map((r) => r.id), rule: sil.rule } };
  }
}

module.exports = { NewsEngine, sentiment, detectStocks, parseFeed, STOCKS, dupKeyOf, DUP_WINDOW_MS, SILENT_MIN_GAPS, SILENT_MIN_MS,
                   SILENT_MIN_EXPECTED, PROFILE_MIN_DAYS, hourlyProfile };
