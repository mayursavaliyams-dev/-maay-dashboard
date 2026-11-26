'use strict';
/**
 * rss-feeds/analyze.js — news analysis for the v2 RSS engine (owner 26-11: "news analysis perfect").
 * Pure / in-memory, bounded. Feed content is UNTRUSTED text: it is only compared and stored, never executed or obeyed.
 *
 *   canonicalKey(item)   one key per ARTICLE across all feeds: Google News article id → canonical link (no utm/fbclid,
 *                        https, lower-case host, no trailing slash, no #) → guid → sha1(normalised title)
 *   normTitle(title)     lower-case, " - Publisher" suffix dropped, punctuation off, stop-words off
 *   StoryClusters        same story from different publishers: token Jaccard ≥ 0.6 (or ≥ 0.5 with ≥ 5 shared tokens)
 *                        within 36 h → one clusterId; reports how many sources carried it and which was first
 *   Seen                 global de-dupe of article keys, 14-day TTL, hard cap (oldest dropped) so memory stays bounded
 *   IssuerMatcher        F&O issuer match: exact identifiers first (ISIN, NSE symbol as an upper-case word, legal name),
 *                        then the bot's alias matcher (news-engine buildMatcher + config/symbol-aliases.json).
 *                        specificity: EXACT (title names the issuer) · DESC (description only) · HINT (only the feed's query
 *                        names it — e.g. a Google News search "360 ONE WAM" whose result never says so) · NONE.
 *                        HINT and NONE are never written to the ONE-SIDE news archive (no false news tags).
 *   reliabilityOf(feed)  A official / exchange / issuer · B named major publisher · C aggregator / secondary / low-specificity
 */
const crypto = require('crypto');

const sha1 = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');
const STOP = new Set('a an the of and or to in on at for by with from as is are was were be been it its this that these those after before over under into amid vs via up down new says said report reports news today live updates update share shares stock stocks price prices india indian ltd limited co company q1 q2 q3 q4 fy rs crore cr per cent percent'.split(' '));

function canonicalLink(u) {
  let x; try { x = new URL(String(u).trim()); } catch (_) { return null; }
  if (x.protocol !== 'http:' && x.protocol !== 'https:') return null;
  const h = x.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '').replace(/^amp\./, '');
  for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ocid|cmpid|ref|src|source|from|mc_cid|mc_eid|_ga)/i.test(k)) x.searchParams.delete(k);
  let p = x.pathname.replace(/\/amp\/?$/i, '/').replace(/\/+$/, '');
  const q = x.searchParams.toString();
  return `https://${h}${p}${q ? '?' + q : ''}`;
}
function googleArticleId(u) { const m = String(u || '').match(/news\.google\.com\/(?:rss\/)?articles\/([A-Za-z0-9_-]{20,})/); return m ? m[1] : null; }

function stripPublisher(title) { return String(title || '').replace(/\s+[-–|]\s+[^-–|]{2,60}$/, '').trim(); }
function normTitle(title) {
  return stripPublisher(title).toLowerCase().normalize('NFKC').replace(/[’'`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
function tokens(title) { return [...new Set(normTitle(title).split(' ').filter((w) => w.length > 1 && !STOP.has(w)))]; }

function canonicalKey(it) {
  const g = googleArticleId(it.link); if (g) return 'gn:' + g;
  const c = it.link ? canonicalLink(it.link) : null; if (c) return 'u:' + c;
  if (it.guid) return 'g:' + String(it.guid).slice(0, 300);
  return 't:' + sha1(normTitle(it.title));
}

/** global de-dupe of article keys, TTL + hard cap; insertion-ordered Map = oldest first */
class Seen {
  constructor({ ttlMs = 14 * 864e5, cap = 600000 } = {}) { this.ttl = ttlMs; this.cap = cap; this.m = new Map(); }
  has(k) { return this.m.has(k); }
  add(k, t) { if (this.m.has(k)) return false; this.m.set(k, t); if (this.m.size > this.cap) { const it = this.m.keys(); for (let i = 0; i < this.m.size - this.cap; i++) this.m.delete(it.next().value); } return true; }
  prune(now) { for (const [k, t] of this.m) { if (now - t > this.ttl) this.m.delete(k); else break; } }
  get size() { return this.m.size; }
  toJSON() { return Object.fromEntries(this.m); }
  static from(obj, o) { const s = new Seen(o); for (const [k, t] of Object.entries(obj || {}).sort((a, b) => a[1] - b[1])) s.m.set(k, t); return s; }
}

/** cross-source story clustering over a sliding window */
class StoryClusters {
  constructor({ windowMs = 36 * 3600e3, cap = 200000 } = {}) { this.windowMs = windowMs; this.cap = cap; this.byId = new Map(); this.index = new Map(); this.seq = 0; }
  _sim(a, b) { let inter = 0; for (const x of a) if (b.has(x)) inter++; const uni = a.size + b.size - inter; return { j: uni ? inter / uni : 0, inter }; }
  /** returns {clusterId, isNew, sources, firstAt, firstSource}. syms = issuers the item names: two items about DIFFERENT
   *  issuers never merge, even with the same template headline ("X shares rise 3% after results beat estimates") */
  add({ title, source, t, syms = [] }) {
    const tk = tokens(title); const set = new Set(tk); const symKey = [...new Set(syms)].sort().join(',');
    if (set.size < 3) { const id = 'c' + (++this.seq); this.byId.set(id, { id, set, symKey, sources: new Set([source]), firstAt: t, firstSource: source, lastAt: t, n: 1 }); return { clusterId: id, isNew: true, sources: 1, firstAt: t, firstSource: source }; }
    const cand = new Map();
    for (const w of set) for (const id of this.index.get(w) || []) cand.set(id, (cand.get(id) || 0) + 1);
    let best = null, bestJ = 0;
    for (const [id, shared] of cand) {
      if (shared < 2) continue;
      const c = this.byId.get(id); if (!c || Math.abs(t - c.lastAt) > this.windowMs || c.symKey !== symKey) continue;
      const { j, inter } = this._sim(set, c.set);
      if ((j >= 0.6 || (j >= 0.5 && inter >= 5)) && j > bestJ) { best = c; bestJ = j; }
    }
    if (best) { best.sources.add(source); best.n++; best.lastAt = Math.max(best.lastAt, t); if (t < best.firstAt) { best.firstAt = t; best.firstSource = source; } return { clusterId: best.id, isNew: false, sources: best.sources.size, firstAt: best.firstAt, firstSource: best.firstSource }; }
    const id = 'c' + (++this.seq);
    this.byId.set(id, { id, set, symKey, sources: new Set([source]), firstAt: t, firstSource: source, lastAt: t, n: 1 });
    for (const w of set) { let a = this.index.get(w); if (!a) this.index.set(w, (a = [])); a.push(id); }
    if (this.byId.size > this.cap) this.prune(t, true);
    return { clusterId: id, isNew: true, sources: 1, firstAt: t, firstSource: source };
  }
  prune(now, force = false) {
    for (const [id, c] of this.byId) if (now - c.lastAt > this.windowMs || (force && this.byId.size > this.cap * 0.9)) this.byId.delete(id);
    for (const [w, ids] of this.index) { const k = ids.filter((id) => this.byId.has(id)); if (k.length) this.index.set(w, k); else this.index.delete(w); }
  }
  get size() { return this.byId.size; }
}

/* upper-case words that are also exchange / market / commodity words: "BSE Sensex", "MCX gold", "crude OIL", "IDEA" in
   a headline is rarely the issuer — these symbols are matched only through the alias matcher's own rules */
const AMBIGUOUS_SYMBOLS = new Set(['BSE', 'MCX', 'OIL', 'IDEA', 'IEX']);
/* phrases that CONTAIN an issuer's name but are not that issuer (measured on held news 24–26 Nov: 7 of 60 sampled
   matches were these): "Reserve Bank of India" ≠ Bank of India, "South Indian Bank" ≠ Indian Bank, "on BSE / NSE / MCX"
   and "BSE Sensex" are the exchange / an index, not BSE Ltd or MCX Ltd */
const NEUTRAL = [
  [/\breserve bank of india\b/gi, 'RBI'], [/\bstate bank of india\b/gi, 'SBI'], [/\bsouth indian bank\b/gi, 'SIB'], [/\bSBI\s+(Mutual Fund|MF)\b/g, 'SBIMF'],
  [/\b(on|at|via|from)\s+(the\s+)?(BSE|NSE|MCX)(\s*(,|and|&|\/)\s*(BSE|NSE|MCX))*\b/g, '$1 exchange'],
  [/\b(BSE|NSE)\s*(,|and|&|\/)\s*(BSE|NSE)\b/g, 'exchanges'],
  [/\b(BSE|NSE)\s+(Sensex|Midcap|Smallcap|Small[- ]?cap|Mid[- ]?cap|500|100|200|Bankex|Realty|IT|Auto|Metal|Power|Oil|PSU)\b/gi, 'index'],
  [/\b(prices?|futures|contracts?)\s+(on|at)\s+(the\s+)?MCX\b/gi, '$1 exchange'], [/\bMCX[- ](gold|silver|crude|natural gas|copper|zinc)\b/gi, '$1'],
  [/\bMCX\s+(yellow metal|bullion|prices?|rates?)\b/gi, 'commodity $1'],
  [/\bcentral bank of india\b/gi, 'CentBank'], [/\bunion bank of india\b/gi, 'Union Bank'], [/\bSBI Life\b/g, 'SBILIFE'], [/\bSBI Card(s)?\b/g, 'SBICARD'], [/\bGST\s+ITC\b|\bITC\s+(claims?|reversal|refunds?|credit|mismatch)\b/g, 'input tax credit'],
  [/\b[A-Z][A-Za-z&.]*(\s+[A-Z][A-Za-z&.]*){0,2}\s+(Mutual Fund|MF|ETF)\b/g, 'a fund'],   // not AMC: HDFC AMC / Nippon AMC are F&O issuers
];
function neutralise(s) { let x = String(s || ''); for (const [re, to] of NEUTRAL) x = x.replace(re, to); return x; }
/** issuers: [{symbol, issuer, isin}] from 05_NSE_FO_issuers_218.csv; aliasMatcher = news-engine buildMatcher(...) */
class IssuerMatcher {
  constructor({ issuers = [], aliasMatcher = null } = {}) {
    this.alias = aliasMatcher;
    this.isin = new Map(); this.sym = new Map(); this.names = []; this.legal = new Set();
    for (const x of issuers) {
      const s = String(x.symbol || '').toUpperCase(); if (!s) continue;
      if (x.isin) this.isin.set(String(x.isin).toUpperCase(), s);
      if (s.length >= 3 && /^[A-Z0-9&-]+$/.test(s)) this.sym.set(s, s);
      const legal = String(x.issuer || '').replace(/\b(limited|ltd\.?)\s*$/i, '').trim();
      this.legal.add(legal.toLowerCase().replace(/[^a-z0-9& ]+/g, ' ').replace(/\s+/g, ' ').trim());
      if (legal.split(/\s+/).length >= 2) this.names.push({ s, re: new RegExp('(^|[^A-Za-z0-9&])' + legal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9])', 'i') });
    }
  }
  _exact(text) {
    const out = new Set(); const t = String(text || '');
    for (const m of t.matchAll(/\bIN[EF][A-Z0-9]{9}\b/g)) { const s = this.isin.get(m[0]); if (s) out.add(s); }
    for (const m of t.matchAll(/\b[A-Z][A-Z0-9&-]{2,14}\b/g)) { const s = this.sym.get(m[0]); if (s && !AMBIGUOUS_SYMBOLS.has(s)) out.add(s); }
    for (const n of this.names) if (n.re.test(t)) out.add(n.s);
    return out;
  }
  /** item {title, description}; hintSym = symbol the feed's query targets (Google News per-stock queries) */
  match(item, { hintSym = null, lowSpecificity = false } = {}) {
    const rawTitle = String(item.title || '');
    const title = neutralise(stripPublisher(rawTitle)), desc = neutralise(String(item.description || ''));
    item = { ...item, title, description: desc };
    if (/declaration of nav|\bNAV\b.{0,40}\bdeclar/i.test(rawTitle)) return { syms: [], specificity: 'NONE', why: 'fund NAV notice, not issuer news' };
    /* 26-11 precision sample: "SBI MF - SBI Fixed Maturity Plan (FMP) Series …" was tagged SBIN — a fund-scheme notice names the AMC brand, not the listed issuer */
    if (/\bMF\s+-\s|fixed maturity plan|\bFMP\b|\binterval fund\b/i.test(rawTitle)) return { syms: [], specificity: 'NONE', why: 'mutual-fund scheme notice, not issuer news' };
    const bare = rawTitle.replace(/\b(limited|ltd\.?)\s*$/i, '').toLowerCase().replace(/[^a-z0-9& ]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (this.legal.has(bare) && desc.trim().length < 80) return { syms: [], specificity: 'NONE', why: 'title is only the company name' };
    if (this.alias && this.alias.isJobAd && this.alias.isJobAd(item)) return { syms: [], specificity: 'NONE', why: 'job advert' };
    if (this.alias && this.alias.isNameOnly && this.alias.isNameOnly(item)) return { syms: [], specificity: 'NONE', why: 'title is only the company name' };
    const inTitle = this._exact(title); const inDesc = this._exact(desc);
    let aliasSyms = [];
    if (this.alias) aliasSyms = this.alias.match({ title: item.title, description: desc }, hintSym);
    const titleSyms = new Set([...inTitle]);
    if (this.alias) for (const s of this.alias.match({ title: item.title, description: '' }, null)) titleSyms.add(s);
    const all = new Set([...titleSyms, ...inDesc, ...aliasSyms]);
    if (hintSym && !all.has(hintSym)) return { syms: [], specificity: 'HINT', hintSym, why: 'only the feed query names the issuer' };
    if (!all.size) return { syms: [], specificity: 'NONE', why: 'no F&O issuer named' };
    const exactTitle = [...all].some((s) => titleSyms.has(s));
    /* 26-11 precision sample: an EXACT row kept description-only issuers too ("…ex-Zomato food delivery CEO" → ETERNAL+SWIGGY).
       When the title names an issuer, only the title's issuers are tagged; description-only issuers stay out. */
    const syms = (exactTitle ? [...all].filter((s) => titleSyms.has(s)) : [...all]).slice(0, 5);
    if (lowSpecificity && !exactTitle) return { syms: [], specificity: 'HINT', why: 'low-specificity source: issuer only in the description' };
    return { syms, specificity: exactTitle ? 'EXACT' : 'DESC', why: null };
  }
}

/** audit priority / kind / category → reliability A / B / C */
function reliabilityOf(feed) {
  const p = String(feed.priority || '').toLowerCase(), k = String(feed.kind || '').toLowerCase(), c = String(feed.category || ''), h = String(feed.host || '');
  if (/aggregated|google news/.test(k) || /news\.google\.com/.test(h)) return 'C';
  if (/core|minimum|official exchange|fallback/.test(p) || /એક્સચેન્જ|ફાઇલિંગ|નિયમન|કંપની/.test(c) || /(nseindia|bseindia|sebi\.gov|rbi\.org)/.test(h)) return 'A';
  if (/low relevance|discovery|unranked|context|nice/.test(p) || /અન્ય અને પરોક્ષ/.test(c)) return 'C';
  return 'B';
}
function isLowSpecificity(feed) { return reliabilityOf(feed) === 'C' || /low-specificity|indirect/i.test(String(feed.impact || '')); }

module.exports = { canonicalKey, canonicalLink, googleArticleId, normTitle, stripPublisher, tokens, Seen, StoryClusters, IssuerMatcher, reliabilityOf, isLowSpecificity };
