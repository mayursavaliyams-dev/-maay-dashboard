'use strict';
/**
 * news-speed — WHERE a piece of news starts, WHERE it travels, and HOW LATE we see it
 * (owner, 02-10: "find the website where the news starts, which sources it goes to, and how
 * early we can approach it") + the 06:00 daily news report (owner, same day: "save the news
 * details report every day and give it at 6 in the morning").
 *
 * THE CHAIN (researched 02-10, measured on the bot's own files of 29-09 … 01-10):
 *
 *   ORIGIN        the company / regulator itself
 *     NSE Reg-30 filing    company news must reach the exchange within 30 min of a board meeting,
 *                          12 h for internal events, 24 h for external ones (SEBI LODR Reg 30)
 *     SEC EDGAR 8-K / 6-K  US companies / foreign issuers incl. Indian ADRs
 *     SEBI, RBI, PIB       regulator and government releases
 *   PRESS WIRE    PR Newswire, GlobeNewswire, Business Wire: the company's own release, same minute
 *   MEDIA         ET, Moneycontrol, Business Standard, Mint: they rewrite the filing — measured
 *                 20 min to several hours AFTER the filing
 *   PAID / SOCIAL Bloomberg, Reuters (LSEG), Dow Jones, CNBC-TV18 "sources", X: can be earlier than
 *                 the filing for scoops, but need a paid feed or login — NOT read
 *   YOUR SOURCE   (added 02-10, fast-news.js) the owner's public Telegram channels, read every 60 s,
 *                 and items he pastes from WhatsApp / the broker app / TV; leads() measures who was first
 *
 * Every measurement below is our own: publish time written by the source vs the time this bot
 * first saw the item. Rows whose publish time is missing or impossible (later than our seen time,
 * or more than a day before it) are counted as "bad time", never averaged in.
 */
const fs = require('fs');
const path = require('path');

const IST = 5.5 * 3600e3;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const hm = (ms) => (ms ? new Date(ms + IST).toISOString().slice(11, 16) : null);
const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const pct = (a, q) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * q))]; };
const r1 = (v) => (isNum(v) ? Math.round(v * 10) / 10 : null);
const toMin = (sec) => (isNum(sec) ? r1(sec / 60) : null);
/* the News Panel's noise rules (US law-firm ads; "top 3 stocks to buy" list stories) — one copy, kept in news-panel.js */
const { LAW_FIRM, LIST_STORY } = (() => { try { const P = require('./news-panel'); if (P.LAW_FIRM && P.LIST_STORY) return P; } catch (_) {} return { LAW_FIRM: /shareholder alert|investors? (who|that) (lost|suffered)|class action|lead plaintiff/i, LIST_STORY: /stocks? to (buy|sell|watch)|top \d+ stocks|\d+ stocks (to|that|which|for)|buzzing stocks|stocks in (news|focus)|top (gainers|losers)|stock picks|share price live|live updates|top 10@10/i }; })();
const DETAIL_CHARS = 3000;
const MANY = 3;                     // a headline naming this many F&O stocks or more is a list ("copper boom stocks: …"), not news about one company          // full text kept in the report per item (the whole text stays in the News Panel's details file)
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/* the chain as a table (static knowledge + whether the bot reads it) */
const CHAIN = [
  { stage: 'ORIGIN', name: 'NSE corporate announcements (Reg-30)', site: 'nseindia.com/companies-listing/corporate-filings-announcements', what: 'Every listed company\'s price-sensitive news: results, orders, deals, management, ratings', rule: 'SEBI LODR Reg 30: board outcome ≤ 30 min, internal event ≤ 12 h, external ≤ 24 h', inBot: 'YES — logged every 60 s', key: 'nse-filings' },
  { stage: 'ORIGIN', name: 'BSE corporate announcements', site: 'bseindia.com/corporates/ann.html', what: 'Same filings (dual-listed companies file on both)', rule: 'same as NSE', inBot: 'PARTLY — per candidate stock only', key: null },
  { stage: 'ORIGIN', name: 'SEBI / RBI', site: 'sebi.gov.in · rbi.org.in', what: 'Orders, circulars, policy, penalties', rule: '—', inBot: 'YES — hourly', key: null },
  { stage: 'ORIGIN', name: 'PIB (Govt of India)', site: 'pib.gov.in', what: 'Cabinet decisions, PLI, tax, defence / railway orders', rule: '—', inBot: 'ADDED 02-10 — every 120 s', key: 'pib' },
  { stage: 'ORIGIN', name: 'SEC EDGAR 8-K / 6-K', site: 'sec.gov/edgar', what: 'US results (Accenture, Cognizant, IBM…) and Indian ADR filings (Infosys, Wipro, HDFC Bank, ICICI Bank, Dr Reddy\'s)', rule: '8-K within 4 business days; results usually same minute as the press release', inBot: 'ADDED 02-10 — every 60 s', key: 'sec-8k' },
  { stage: 'PRESS WIRE', name: 'PR Newswire / GlobeNewswire', site: 'prnewswire.com · globenewswire.com', what: 'The company\'s own press release, published by the company', rule: 'released at the time the company chooses', inBot: 'ADDED 02-10 — every 60 s', key: 'prnewswire' },
  { stage: 'PRESS WIRE', name: 'Business Wire', site: 'businesswire.com', what: 'Press releases (Accenture publishes here)', rule: '—', inBot: 'NO — no open all-news feed found; SEC 8-K carries the same results', key: null },
  { stage: 'MEDIA', name: 'Moneycontrol, ET Markets, Business Standard, Mint', site: 'their RSS feeds', what: 'Rewritten filings, analysis, "stocks to watch"', rule: 'after the filing (measured below)', inBot: 'YES — every 5 min', key: 'media' },
  { stage: 'PAID / SOCIAL', name: 'Bloomberg, Reuters (LSEG), Dow Jones Newswires', site: 'terminals', what: 'Scoops, exclusives, global wires', rule: 'often minutes before the filing for scoops', inBot: 'NO — paid terminal only', key: null },
  { stage: 'PAID / SOCIAL', name: 'CNBC-TV18 / ET Now "sources", X (Twitter)', site: 'TV, x.com', what: 'Breaking lines and "sources say" before the filing', rule: 'not verifiable until the company files', inBot: 'NO — X API is paid; TV has no feed (paste it in section 0)', key: null },
  { stage: 'YOUR SOURCE', name: 'Your Telegram channels', site: 't.me/s/<channel>', what: 'Public channels you follow — read without login', rule: 'unverified until the company files', inBot: 'ADDED 02-10 — every 60 s (list them in section 0)', key: 'telegram' },
  { stage: 'YOUR SOURCE', name: 'WhatsApp groups / broker app / TV', site: 'paste box', what: 'Anything you get first', rule: 'unverified until the company files', inBot: 'ADDED 02-10 — paste in section 0 (PC or phone on the same Wi-Fi)', key: 'tip' },
];

function readJsonl(f) { const out = []; try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (l) { try { out.push(JSON.parse(l)); } catch (_) {} } } } catch (_) {} return out; }
const istParse = (s) => { const t = Date.parse(String(s || '').replace(' ', 'T') + '+05:30'); return Number.isFinite(t) ? t : null; };

/** a short company key from a filing's company name: the first two real words */
function companyKey(name) {
  const w = String(name || '').toLowerCase().replace(/\b(limited|ltd|india|industries|the|and|company|corporation|of|co)\b/g, ' ').match(/[a-z0-9]+/g) || [];
  const k = w.filter((x) => x.length > 2).slice(0, 2).join(' ');
  return k.length >= 5 ? k : null;
}
function lagStats(list) {
  const good = list.filter((x) => isNum(x) && x >= 0 && x <= 86400), bad = list.length - good.length;
  return { n: list.length, bad, p10: r1(pct(good, 0.1)), p50: r1(pct(good, 0.5)), p90: r1(pct(good, 0.9)) };
}

function create(deps = {}) {
  const dataDir = deps.dataDir || path.join(__dirname, 'data');
  const filingsDir = deps.filingsDir || path.join(dataDir, 'nse-filings');
  const newsDir = deps.newsDir || path.join(dataDir, 'news');
  const reportDir = deps.reportDir || path.join(dataDir, 'news-report');
  /* the News Panel's own files (added 03-10-2026): every filing from NSE's full RSS (the 60 s logger
     misses about 45 %), 12 live newspaper feeds, SEBI / RBI, bulk / block deals, and the full text it
     read behind each item (data/news-panel/details/DAY.jsonl) */
  const panelDir = deps.panelDir || path.join(dataDir, 'news-panel');
  const origin = deps.origin || null;                 // origin-feeds instance
  const fast = deps.fast || null;                     // fast-news instance: the owner's Telegram channels + pasted items
  const foSymbols = deps.foSymbols || (() => []);
  const sentiment = deps.sentiment || ((t) => require('./news-engine').sentiment(t));
  const classify = deps.classify || ((c) => require('./filing-events').classify(c));
  const now = deps.now || Date.now;
  const titleStocks = deps.titleStocks || ((t) => { try { const r = require('./news-engine').detectStocks(t); return [...(r.stocks || r || [])]; } catch (_) { return []; } });

  const filingsOf = (day) => readJsonl(path.join(filingsDir, `${day}.jsonl`)).map((r) => ({ ...r, at: istParse(r.sortTime), seen: Date.parse(r.seenAt) }));
  const mediaOf = (day) => readJsonl(path.join(newsDir, `news-${day}.jsonl`)).map((r) => ({ ...r, at: Date.parse(r.publishedAt), seen: Date.parse(r.capturedAt) }));
  const originOf = (day) => (origin ? origin.rowsOf(day) : []);
  const fastOf = (day) => (fast ? fast.rowsOf(day) : []);
  const panelOf = (day) => readJsonl(path.join(panelDir, `${day}.jsonl`));
  /* full text by item id; a later 'ok' read replaces an earlier failed one */
  function detailsOf(days) {
    const m = new Map();
    for (const d of days) for (const x of readJsonl(path.join(panelDir, 'details', `${d}.jsonl`))) { const p = m.get(x.id); if (!p || x.status === 'ok' || p.status !== 'ok') m.set(x.id, x); }
    return m;
  }

  /* ── 1. how late does each source reach us ── */
  function measure(day) {
    const F = filingsOf(day), M = mediaOf(day), O = originOf(day);
    const rows = [];
    rows.push({ stage: 'ORIGIN', source: 'NSE Reg-30 filings', unit: 'sec', ...lagStats(F.map((r) => (r.seen - r.at) / 1000)), note: 'exchange time → our 60 s logger' });
    const bySrc = new Map(); for (const r of M) { const k = r.sourceName || r.source; if (!bySrc.has(k)) bySrc.set(k, []); bySrc.get(k).push((r.seen - r.at) / 1000); }
    for (const [k, v] of bySrc) { const s = lagStats(v); rows.push({ stage: 'MEDIA', source: k, unit: 'min', ...s, p10: toMin(s.p10), p50: toMin(s.p50), p90: toMin(s.p90), note: 'site publish time → our 5-min read' + (s.bad > s.n / 2 ? ' · publish times not usable' : '') }); }
    const byO = new Map(); for (const r of O) { if (r.firstRead) continue; if (!byO.has(r.sourceName)) byO.set(r.sourceName, { stage: r.stage, v: [] }); byO.get(r.sourceName).v.push(r.lagSec); }
    for (const [k, x] of byO) rows.push({ stage: x.stage, source: k, unit: 'sec', ...lagStats(x.v), note: 'source publish time → our 60 s read' });
    return rows;
  }

  /* ── 2. the trail: filing → first newspaper story about the same company ── */
  function trails(day) {
    const fo = new Set(foSymbols()), F = filingsOf(day).concat(filingsOf(plusDays(day, -1))).filter((r) => ymd(r.at || 0) === day);
    const M = mediaOf(day).concat(mediaOf(plusDays(day, 1))).filter((m) => isNum(m.at));
    const out = [];
    for (const f of F) {
      if (fo.size && !fo.has(f.symbol)) continue;
      const k = companyKey(f.company); if (!k || !isNum(f.at)) continue;
      let best = null;
      for (const m of M) { if (m.at < f.at - 3 * 3600e3 || m.at > f.at + 12 * 3600e3) continue; if (!String(m.title || '').toLowerCase().includes(k)) continue; if (!best || m.at < best.at) best = m; }
      out.push({ symbol: f.symbol, subject: f.subject, filingAt: f.at, filingHm: hm(f.at), weSawAt: hm(f.seen), weSawSec: isNum(f.seen) ? Math.round((f.seen - f.at) / 1000) : null,
        media: best ? { source: best.sourceName, at: hm(best.at), title: String(best.title).slice(0, 140), url: best.url, gapMin: Math.round((best.at - f.at) / 60e3) } : null });
    }
    const gaps = out.filter((x) => x.media).map((x) => x.media.gapMin);
    return { day, filings: out.length, withMedia: gaps.length, mediaBefore: gaps.filter((g) => g < 0).length, gapMin: { p50: pct(gaps.filter((g) => g >= 0), 0.5), p90: pct(gaps.filter((g) => g >= 0), 0.9) }, rows: out.sort((a, b) => b.filingAt - a.filingAt).slice(0, 400) };
  }

  /* ── 2b. WHO WAS FIRST: the owner's own sources (Telegram, WhatsApp, broker app, TV) against the
     moment the BOT got the same stock's NSE filing and its first newspaper story. lead > 0 = the
     owner's source was earlier by that many minutes; no filing and no newspaper inside the window
     = the bot never got it. Matched by stock symbol within −2 h … +18 h, so the headline is shown
     next to it for the owner to judge that it is the same story. ── */
  function leads(day) {
    const rows = fastOf(day).filter((r) => !r.firstRead && (r.stocks || []).length);
    const F = [plusDays(day, -1), day, plusDays(day, 1)].flatMap(filingsOf).filter((f) => isNum(f.seen));
    const M = [plusDays(day, -1), day, plusDays(day, 1)].flatMap(mediaOf).filter((m) => isNum(m.seen) && !m.duplicateOf);
    const inTitle = new Map(); const named = (m) => { if (!inTitle.has(m)) inTitle.set(m, new Set(titleStocks(m.title))); return inTitle.get(m); };
    const out = [];
    for (const r of rows) {
      const t = isNum(r.postedAt) ? r.postedAt : r.seenAt, lo = t - 2 * 3600e3, hi = t + 18 * 3600e3;
      for (const sym of r.stocks.slice(0, 6)) {
        let f = null, m = null;
        for (const x of F) if (x.symbol === sym && x.seen >= lo && x.seen <= hi && (!f || x.seen < f.seen)) f = x;
        for (const x of M) if (x.seen >= lo && x.seen <= hi && (x.stocks || []).includes(sym) && named(x).has(sym) && (!m || x.seen < m.seen)) m = x;
        const lf = f ? Math.round((f.seen - t) / 60e3) : null, lm = m ? Math.round((m.seen - t) / 60e3) : null;
        const verdict = !f && !m ? 'BOT NEVER GOT IT' : [lf, lm].filter((v) => v != null).every((v) => v > 0) ? 'YOU FIRST' : 'BOT FIRST';
        out.push({ at: t, hm: hm(t), source: r.source, kind: r.kind, text: String(r.text).slice(0, 300), link: r.link, symbol: sym,
          filing: f ? { at: hm(f.seen), subject: f.subject, leadMin: lf } : null,
          media: m ? { at: hm(m.seen), source: m.sourceName || m.source, title: String(m.title).slice(0, 160), url: m.url, leadMin: lm } : null, verdict });
      }
    }
    out.sort((a, b) => b.at - a.at);
    const first = out.filter((x) => x.verdict === 'YOU FIRST'), never = out.filter((x) => x.verdict === 'BOT NEVER GOT IT');
    const earliestLead = (x) => Math.min(...[x.filing && x.filing.leadMin, x.media && x.media.leadMin].filter(isNum));
    const bySrc = {}; for (const x of out) { const b = bySrc[x.source] || (bySrc[x.source] = { source: x.source, n: 0, youFirst: 0, never: 0, botFirst: 0 }); b.n++; if (x.verdict === 'YOU FIRST') b.youFirst++; else if (x.verdict === 'BOT NEVER GOT IT') b.never++; else b.botFirst++; }
    return { day, items: rows.length, checks: out.length, youFirst: first.length, botFirst: out.length - first.length - never.length, never: never.length,
      youFirstMedianMin: pct(first.map(earliestLead), 0.5), bySource: Object.values(bySrc).sort((a, b) => b.n - a.n), rows: out.slice(0, 400),
      telegramPosts: fastOf(day).filter((r) => r.kind === 'telegram').length, pasted: fastOf(day).filter((r) => r.kind === 'tip').length };
  }

  /* ── one News Panel row → one report item (the ONE copy of the rule; the 05:40 report and the live news
     diagram, news-diagram.js, both call it — 10-10-2026). Returns { syms (≤ 6), it } or null when the row is
     not report material: a copy, a flagged / law-firm / list story, a filing that is not a catalyst, a running
     price page. The time is the publish time when it is believable (≤ seen + 60 s), else our seen time.
     Telegram / global rows are skipped (the report reads them from their own modules) unless opts.all, which
     the diagram uses because it reads ONLY the panel's file: global origin naming a stock 6, your source 4. ── */
  const P_BASE = { RESULT: 6, DEAL: 5, INSIDER: 4, 'CORP ACTION': 4 };
  function panelItem(x, DT, opts = {}) {
    if (!x || x.duplicateOf || (x.flags || []).length) return null;
    if ((x.kind === 'YOUR SOURCE' || x.kind === 'GLOBAL') && !opts.all) return null;
    /* rows written before the panel's 03-10 noise rules carry no flags: the same rules are applied here */
    if (LAW_FIRM.test(`${x.title} ${x.text || ''}`) || (x.kind === 'MEDIA' && LIST_STORY.test(x.title))) return null;
    const t = isNum(x.at) && isNum(x.seen) && x.at <= x.seen + 60e3 ? x.at : x.seen;
    if (!isNum(t)) return null;
    let base, title = x.title, stage = 'ORIGIN', kind = x.kind, syms = x.symbols || [];
    if (x.kind === 'FILING') {
      const c = classify(x.category); if (c.verdict === 'NOT_A_CATALYST' || c.verdict === 'UNREADABLE') return null;
      base = c.verdict === 'MAPPED' ? 6 : 4; kind = c.type || c.verdict;
      title = `${x.category || 'Filing'}: ${String(x.text || x.title).replace(/\s+/g, ' ').slice(0, 220)}`;
    } else if (x.kind === 'MEDIA') {
      const inTitle = new Set(titleStocks(x.title)); syms = syms.filter((y) => inTitle.has(y));
      if (inTitle.size >= MANY) return null;                                                             // a headline naming 3+ stocks is a list story
      if (/share price live updates|live updates:/i.test(String(x.title))) return null;
      base = 4; stage = 'MEDIA'; kind = null;
    } else if (x.kind === 'REGULATOR') base = x.base || 5;
    else if (x.kind === 'GLOBAL') { base = 6; kind = 'GLOBAL'; }
    else if (x.kind === 'YOUR SOURCE') { base = 4; stage = 'YOUR SOURCE'; title = String(x.title || '').replace(/\s+/g, ' ').slice(0, 220); }
    else base = P_BASE[x.kind] || x.base || 4;
    const dt = DT ? DT.get(x.id) : null;
    const detail = dt ? { status: dt.status, chars: dt.chars || 0, how: dt.how || null, note: dt.note || dt.error || null, text: String(dt.text || '').slice(0, DETAIL_CHARS) } : null;
    return { syms: syms.slice(0, 6), it: { stage, source: x.srcName, at: t, seen: x.seen, title, link: x.link || null, base, kind, sign: x.kind === 'DEAL' ? x.sign : undefined, detail, id: x.id, src: x.src } };
  }
  /** the report's "same story" keys for one item: its headline (80 chars, letters and digits) and its PDF / page */
  const itemKeys = (it) => [String(it.title).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 80), it.link ? 'L|' + it.link : null].filter(Boolean);

  /* ── 3. the morning report: every F&O stock with news since the previous 06:00 ── */
  function scoreOf(items) {
    const text = items.map((x) => x.title).join(' . '), s = sentiment(text);
    let sign = s.label === 'BULLISH' ? '+' : s.label === 'BEARISH' ? '−' : '±';
    const deal = items.filter((x) => x.sign === '+' || x.sign === '−');          // a bulk / block deal carries its own side (buy + / sell −)
    if (sign === '±' && deal.length) sign = deal[deal.length - 1].sign;
    const top = Math.max(...items.map((x) => x.base));
    let score = top; const why = [`strongest item ${top}`];
    const kinds = new Set(items.map((x) => x.stage)); if (kinds.size >= 2) { score += 1; why.push('2+ source types'); }
    if (Math.abs(s.score) >= 40) { score += 1; why.push(`tone ${s.score}`); }
    if (items.some((x) => isNum(x.impact) && x.impact >= 60)) { score += 1; why.push('high impact story'); }
    score = Math.max(1, Math.min(10, score));
    const side = score >= 6 && sign === '+' ? 'CALL' : score >= 6 && sign === '−' ? 'PUT' : 'WAIT';
    return { score, sign, side, tone: s.score, why: why.join(', ') };
  }
  function buildReport(day, opts = {}) {
    const to = opts.to || Date.parse(`${day}T05:40:00+05:30`);
    /* from where the previous saved report stopped (so Monday's report carries Saturday and Sunday),
       else the previous 06:00; never more than 4 days back */
    const prev = reportDays().filter((d) => d < day).map(reportOf).find((r) => r && r.window && r.window.to);
    const prevTo = prev ? Date.parse(prev.window.to) : null;
    const from = opts.from || (isNum(prevTo) && to - prevTo <= 4 * 86400e3 && prevTo < to ? prevTo : to - 24 * 3600e3 + 20 * 60e3);
    const fo = new Set(foSymbols()), by = new Map();
    const used = { panel: 0, logger: 0, media: 0, origin: 0, yours: 0, withText: 0 };
    const add = (sym, it, from) => {
      if (fo.size && !fo.has(sym)) return false; if (!by.has(sym)) by.set(sym, { list: [], keys: new Set() });
      /* the same story twice (two feeds, two files, the panel and the 60 s logger) counts once: same headline, or same PDF / page */
      const b = by.get(sym), keys = itemKeys(it);
      if (keys.some((k) => b.keys.has(k))) return false; keys.forEach((k) => b.keys.add(k)); b.list.push(it); if (from) used[from]++; if (it.detail && it.detail.text) used.withText++; return true;
    };
    const days = []; for (let d = ymd(from); d <= day; d = plusDays(d, 1)) days.push(d);
    /* 0. the News Panel first — it has the complete NSE list and the full text. Its Telegram / global rows
       are skipped here (read below from their own modules), and so are law-firm ads, list stories and copies. */
    const DT = detailsOf(days);
    for (const d of days) for (const x of panelOf(d)) {
      const p = panelItem(x, DT); if (!p || p.it.at < from || p.it.at > to) continue;
      for (const s of p.syms) add(s, p.it, 'panel');
    }
    for (const d of days) for (const f of filingsOf(d)) {
      if (!isNum(f.at) || f.at < from || f.at > to) continue;
      const c = classify(f.subject); if (c.verdict === 'NOT_A_CATALYST' || c.verdict === 'UNREADABLE') continue;
      add(f.symbol, { stage: 'ORIGIN', source: 'NSE filing', at: f.at, seen: f.seen, title: `${f.subject}: ${String(f.detail || '').replace(/\s+/g, ' ').slice(0, 220)}`, link: f.file || null, base: c.verdict === 'MAPPED' ? 6 : 4, kind: c.type || c.verdict }, 'logger');
    }
    for (const d of days) for (const m of mediaOf(d)) {
      /* 04-10-2026 audit: a story PUBLISHED long ago (the dead Moneycontrol feed still serves April-2024 items: "HUL Q4
         preview", "ICICI Pru … FY24") used to take our seen time and enter the report as fresh — an old publish time
         now means an old story, left out. Only a publish time that is missing or in the future falls back to seen time. */
      if (isNum(m.at) && m.at < from - 86400e3) continue;
      const t = isNum(m.at) && m.at <= m.seen + 60e3 ? m.at : m.seen;
      if (!isNum(t) || t < from || t > to || m.duplicateOf) continue;
      if (/share price live updates|live updates:/i.test(String(m.title))) continue;                  // running price pages, not news
      if (LAW_FIRM.test(String(m.title)) || LIST_STORY.test(String(m.title))) continue;                // law-firm ads and "top 3 stocks to buy" lists are not news about the company
      /* the stock must be named in the HEADLINE: the summary of a "5 stocks to watch" story names many */
      const inTitle = new Set(titleStocks(m.title));
      if (inTitle.size >= MANY) continue;                                                              // "At 52-week lows: RIL, ONGC, M&M, Airtel…" names many: a list, not news
      for (const s of (m.stocks || []).filter((x) => inTitle.has(x))) add(s, { stage: 'MEDIA', source: m.sourceName || m.source, at: t, seen: m.seen, title: m.title, link: m.url, base: 4, impact: m.impactScore }, 'media');
    }
    for (const d of days) for (const o of originOf(d)) {
      const t = isNum(o.publishedAt) ? o.publishedAt : o.seenAt; if (t < from || t > to) continue;
      if (LAW_FIRM.test(`${o.title || ''}`)) continue;                                                  // 04-10 audit: "HDFC Bank Shareholder Alert: ClaimsFiler…" came in through PR Newswire as a 7/10 PUT
      for (const s of o.moves || []) add(s, { stage: o.stage, source: o.sourceName, at: t, seen: o.seenAt, title: o.title, link: o.link, base: 6, kind: 'GLOBAL ' + (o.companies || []).join('/') }, 'origin');
    }
    /* the owner's own fast sources: unverified until the company files, so they weigh like a newspaper (4) */
    for (const d of days) for (const r of fastOf(d)) {
      const t = isNum(r.postedAt) ? r.postedAt : r.seenAt; if (t < from || t > to) continue;
      for (const s of (r.stocks || []).slice(0, 6)) add(s, { stage: 'YOUR SOURCE', source: r.source, at: t, seen: r.seenAt, title: String(r.text).replace(/\s+/g, ' ').slice(0, 220), link: r.link, base: 4, kind: r.kind }, 'yours');
    }
    const rows = [...by.entries()].map(([symbol, { list: items }]) => {
      items.sort((a, b) => a.at - b.at);
      const sc = scoreOf(items);
      return { symbol, ...sc, first: { at: hm(items[0].at), source: items[0].source, stage: items[0].stage }, count: items.length,
        items: items.slice(0, 8).map((x) => ({ at: hm(x.at), day: ymd(x.at), stage: x.stage, source: x.source, title: x.title, link: x.link, kind: x.kind || null, ...(x.detail ? { detail: x.detail } : {}) })) };
    }).sort((a, b) => b.score - a.score || b.count - a.count);
    const rep = { day, builtAt: new Date(now()).toISOString(), window: { from: new Date(from).toISOString(), to: new Date(to).toISOString() },
      rule: 'score: strongest item (exchange catalyst / results / global origin 6, bulk-block deal / regulator naming the stock 5, other filing / insider / corporate action / media 4) +1 two source types +1 strong tone +1 high-impact story; sign from the headlines\' tone (± = unclear); CALL/PUT only at 6+ — research only, not advice',
      inputs: { ...used, panelFiles: days.filter((d) => fs.existsSync(path.join(panelDir, `${d}.jsonl`))).length, days },
      counts: { stocks: rows.length, call: rows.filter((r) => r.side === 'CALL').length, put: rows.filter((r) => r.side === 'PUT').length, wait: rows.filter((r) => r.side === 'WAIT').length },
      speed: measure(plusDays(day, -1)), rows };
    if (opts.save !== false) {
      fs.mkdirSync(reportDir, { recursive: true });
      fs.writeFileSync(path.join(reportDir, `${day}.json`), JSON.stringify(rep, null, 1));
      fs.writeFileSync(path.join(reportDir, `${day}.html`), reportHtml(rep));
    }
    return rep;
  }
  function detailHtml(d) {
    if (!d) return '';
    if (d.status === 'ok' || d.status === 'partial') return `<details><summary>Full text (${d.chars} chars${d.status === 'partial' ? ', paywalled — part only' : ''})</summary><pre>${esc(d.text)}${d.chars > d.text.length ? '\n…' : ''}</pre></details>`;
    return `<div class="nt">full text: ${esc(d.status)}${d.note ? ' — ' + esc(d.note) : ''}</div>`;
  }
  function reportHtml(rep) {
    const tr = rep.rows.map((r) => `<tr><td><b>${esc(r.symbol)}</b></td><td class="n"><b>${r.score}</b>/10</td><td class="${r.sign === '+' ? 'up' : r.sign === '−' ? 'dn' : ''}"><b>${esc(r.sign)}</b></td><td class="${r.side === 'CALL' ? 'up' : r.side === 'PUT' ? 'dn' : 'w'}"><b>${r.side}</b></td><td>${esc(r.first.at)} · ${esc(r.first.source)}</td><td>${r.items.map((x) => `<div>${esc(x.day.slice(5))} ${esc(x.at)} <i>${esc(x.source)}</i> — ${x.link ? `<a href="${esc(x.link)}">${esc(x.title)}</a>` : esc(x.title)}${detailHtml(x.detail)}</div>`).join('')}</td></tr>`).join('');
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>News Report ${esc(rep.day)}</title>
<style>body{font:14px system-ui,sans-serif;margin:16px;background:#0b1220;color:#e5e7eb}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #1f2937;padding:6px;vertical-align:top;text-align:left}th{color:#93c5fd}.n{text-align:right}.up{color:#22c55e}.dn{color:#ef4444}.w{color:#eab308}a{color:#93c5fd}i{color:#9ca3af}details{margin:2px 0 6px 12px}summary{cursor:pointer;color:#93c5fd;font-size:12px}pre{white-space:pre-wrap;font:12px/1.45 system-ui,sans-serif;color:#cbd5e1;background:#111827;padding:8px;border-radius:6px;max-height:340px;overflow:auto}.nt{margin-left:12px;font-size:12px;color:#9ca3af}</style>
<h2>F&amp;O News Report — ${esc(rep.day)} (06:00)</h2><p>${rep.counts.stocks} stocks · CALL ${rep.counts.call} · PUT ${rep.counts.put} · WAIT ${rep.counts.wait}<br><small>${esc(rep.rule)}</small>${rep.inputs ? `<br><small>Sources used: News Panel ${rep.inputs.panel} · NSE 60 s logger ${rep.inputs.logger} (not already in the panel) · old media feeds ${rep.inputs.media} · global ${rep.inputs.origin} · your sources ${rep.inputs.yours} · with full text ${rep.inputs.withText}</small>` : ''}</p>
<table><tr><th>Stock</th><th>Score</th><th>+/−</th><th>Side</th><th>First seen</th><th>News (oldest first)</th></tr>${tr || '<tr><td colspan="6">No F&amp;O news in the window</td></tr>'}</table>`;
  }
  function reportOf(day) { try { return JSON.parse(fs.readFileSync(path.join(reportDir, `${day}.json`), 'utf8')); } catch (_) { return null; } }
  function reportDays() { try { return fs.readdirSync(reportDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort().reverse(); } catch (_) { return []; } }

  /* 05:40 IST every day: build and save the report (also on weekends/holidays — news does not stop) */
  function due() { const t = now(), d = ymd(t), m = new Date(t + IST); const min = m.getUTCHours() * 60 + m.getUTCMinutes(); return min >= 5 * 60 + 40 && !reportOf(d) ? d : null; }
  async function tick() { try { if (origin) await origin.tick(); } catch (_) {} try { if (fast) await fast.tick(); } catch (_) {} try { const d = due(); if (d) buildReport(d); } catch (e) { S.lastError = e.message; } }
  const S = { lastError: null };

  function view(day) {
    return { ok: true, day, chain: CHAIN, sources: origin ? origin.status() : [], speed: measure(day), trail: trails(day), originToday: originOf(day).slice(-100).reverse(),
      fast: fast ? { channels: fast.status(), from: fast.FROM_LIST, leads: leads(day), latest: fastOf(day).slice(-60).reverse() } : null,
      reportDays: reportDays(), lastError: S.lastError,
      note: 'Times are measured: the source\'s own publish time against the moment this bot first saw the item. Paid terminals and social media are not read.' };
  }
  return { tick, measure, trails, leads, buildReport, detailsOf, reportOf, reportDays, view, S, CHAIN, reportDir, panelItem, itemKeys, scoreOf, reportHtml };
}

function mount(app, deps = {}) {
  const NS = create(deps), isLoopback = deps.isLoopback || (() => false);
  if (app && typeof app.get === 'function') {
    const dayOf = (q) => (/^\d{4}-\d{2}-\d{2}$/.test(String(q || '')) ? q : ymd(Date.now()));
    app.get('/api/news-speed', (req, res) => { try { res.json(NS.view(dayOf(req.query.day))); } catch (e) { res.json({ ok: false, error: e.message }); } });
    app.get('/api/news-report/days', (_req, res) => res.json({ ok: true, days: NS.reportDays() }));
    app.get('/api/news-report', (req, res) => { const r = NS.reportOf(dayOf(req.query.day)); res.json(r ? { ok: true, report: r } : { ok: false, error: 'no report saved for this day yet (built at 05:40 IST)' }); });
    app.get('/api/news-report/html', (req, res) => {
      const f = path.join(NS.reportDir, `${dayOf(req.query.day)}.html`);
      if (!fs.existsSync(f)) return res.status(404).json({ ok: false, error: 'no report saved for this day' });
      res.setHeader('Content-Type', 'text/html; charset=utf-8'); fs.createReadStream(f).pipe(res);
    });
    /* the owner's fast sources: paste (PC or phone on the same Wi-Fi) and the Telegram channel list */
    const localNet = deps.isLocalNet || isLoopback;
    const bodyOf = (req) => new Promise((resolve) => {
      if (req.body && typeof req.body === 'object' && Object.keys(req.body).length) return resolve(req.body);
      let raw = ''; req.on('data', (c) => { raw += c; if (raw.length > 20000) req.destroy(); }); req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch (_) { resolve({}); } }); req.on('error', () => resolve({}));
    });
    app.post('/api/fast-news/tip', async (req, res) => {
      if (!deps.fast) return res.status(503).json({ ok: false, error: 'fast-news not loaded' });
      if (!localNet(req)) return res.status(403).json({ ok: false, error: 'only from this PC or a phone on the same Wi-Fi' });
      try { const row = deps.fast.addTip(await bodyOf(req)); res.json({ ok: true, row }); } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
    });
    app.post('/api/fast-news/channels', async (req, res) => {
      if (!deps.fast) return res.status(503).json({ ok: false, error: 'fast-news not loaded' });
      if (!localNet(req)) return res.status(403).json({ ok: false, error: 'only from this PC or a phone on the same Wi-Fi' });
      try { const b = await bodyOf(req); res.json({ ok: true, ...deps.fast.setChannels(b.channels) }); } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
    });
    app.post('/api/news-report/build', (req, res) => {
      if (!isLoopback(req)) return res.status(403).json({ ok: false, error: 'only from this PC' });
      try { const r = NS.buildReport(dayOf((req.body && req.body.day) || req.query.day)); res.json({ ok: true, day: r.day, counts: r.counts }); } catch (e) { res.json({ ok: false, error: e.message }); }
    });
  }
  if (!deps.noTimer) { setTimeout(() => NS.tick(), 5000); setInterval(() => NS.tick(), 60e3); }
  return NS;
}

module.exports = { mount, create, companyKey, lagStats, CHAIN };
