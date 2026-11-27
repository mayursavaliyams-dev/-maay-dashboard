'use strict';
/**
 * global-market — which way the Indian market (NIFTY, BANKNIFTY) is likely to lean, from
 * the world's live prices AND the news, with every reason shown.
 *
 * Owner, 2026-09-30: "global market scanner banavo, news mathi logic banine batavu joie
 * market ni direction kya jase". Choices (asked): a tab on the ORB page; prices + news
 * (prices weigh more); 24×7 every 5 minutes; output = 1–10 score, UP / DOWN / SIDEWAYS and
 * CALL / PUT / WAIT for NIFTY and BANKNIFTY, with a table of every reason.
 *
 * HOW THE DIRECTION IS MADE (deterministic — no AI, no guess; every number is on the page)
 *   PRICES (70 %): each world market's % move since its previous close is divided by its
 *     usual daily move ("typical"), turned the way it hits India (crude, dollar, rupee
 *     weakness, US yields and VIX UP are bad for India), capped at ±2 and averaged by
 *     weight. A market whose last price is older than 30 minutes (closed) counts half, and
 *     one older than 30 hours (weekend / holiday) does not count.
 *   NEWS (30 %): headlines of the last 12 hours from market RSS feeds are matched against
 *     a fixed list of rules ("rate cut" +, "tariff" −, "crude surges" −, "ceasefire" + …);
 *     a negation ("no rate cut", "rules out") flips the rule. Newer headlines weigh more.
 *     Every matched headline is listed with the rule that matched it.
 *   Result: total in −2 … +2. Direction UP above +0.35, DOWN below −0.35, else SIDEWAYS.
 *     Score 1–10 = strength. CALL only for UP with score ≥ 6, PUT only for DOWN with
 *     score ≥ 6; prices and news pointing opposite ways → WAIT (conflict).
 *
 * HONESTY
 *   - Prices come from Yahoo Finance's public chart endpoint (no key). Each row carries
 *     its own time and age; a missing market is "—" and simply left out of the average.
 *   - GIFT Nifty has no free public feed that was found; it is NOT shown rather than
 *     approximated.
 *   - This is a lean, not a forecast: the page says so, and every verdict is logged with
 *     NIFTY's price at the time, so it can be graded later.
 *   - Scanner only: no order code.
 */
const fs = require('fs');
const path = require('path');
const MC_ = (() => { try { return require('./market-calendar'); } catch (_) { return null; } })(); const isHol_ = (day) => !!(MC_ && MC_.isHoliday(day));   /* NSE holidays (config/market-holidays.json), 02-10-2026 */

const IST = 5.5 * 3600e3;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const hmOf = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const clip = (v, a, b) => Math.max(a, Math.min(b, v));

/* sign: +1 = this market UP is good for India; −1 = UP is bad. typ: usual daily move
   (% or, for kind 'bp', basis points). w / wb: weight for NIFTY / BANKNIFTY. */
const MARKETS = Object.freeze([
  { sym: 'ES=F', name: 'S&P 500 futures', group: 'US futures', sign: 1, typ: 1.0, w: 3, wb: 3 },
  { sym: 'NQ=F', name: 'Nasdaq 100 futures', group: 'US futures', sign: 1, typ: 1.3, w: 1.5, wb: 1 },
  { sym: 'YM=F', name: 'Dow futures', group: 'US futures', sign: 1, typ: 1.0, w: 0.5, wb: 0.5 },
  { sym: '^N225', name: 'Nikkei 225', group: 'Asia', sign: 1, typ: 1.2, w: 1.5, wb: 1.5 },
  { sym: '^HSI', name: 'Hang Seng', group: 'Asia', sign: 1, typ: 1.5, w: 1.5, wb: 1.5 },
  { sym: '^KS11', name: 'KOSPI', group: 'Asia', sign: 1, typ: 1.2, w: 1, wb: 1 },
  { sym: '000001.SS', name: 'Shanghai Composite', group: 'Asia', sign: 1, typ: 1.0, w: 0.5, wb: 0.5 },
  { sym: '^GDAXI', name: 'DAX', group: 'Europe', sign: 1, typ: 1.0, w: 1, wb: 1 },
  { sym: '^FTSE', name: 'FTSE 100', group: 'Europe', sign: 1, typ: 0.8, w: 0.5, wb: 0.5 },
  { sym: '^STOXX50E', name: 'Euro Stoxx 50', group: 'Europe', sign: 1, typ: 1.0, w: 0.5, wb: 0.5 },
  { sym: 'BZ=F', name: 'Brent crude', group: 'Commodities', sign: -1, typ: 2.0, w: 1.5, wb: 1.2 },
  { sym: 'GC=F', name: 'Gold', group: 'Commodities', sign: -1, typ: 1.2, w: 0.3, wb: 0.3 },
  { sym: 'DX-Y.NYB', name: 'US dollar index', group: 'Currency & rates', sign: -1, typ: 0.5, w: 1, wb: 1 },
  { sym: 'INR=X', name: 'USD/INR', group: 'Currency & rates', sign: -1, typ: 0.3, w: 1, wb: 1.5 },
  { sym: '^TNX', name: 'US 10Y yield', group: 'Currency & rates', sign: -1, typ: 7, kind: 'bp', w: 1, wb: 1.5 },
  { sym: '^VIX', name: 'CBOE VIX (fear)', group: 'Risk', sign: -1, typ: 8, w: 1.5, wb: 1.5 },
  /* shown, not counted: India itself and the US cash closes */
  { sym: '^NSEI', name: 'NIFTY 50', group: 'India', sign: 0, typ: 1, w: 0, wb: 0 },
  { sym: '^NSEBANK', name: 'BANK NIFTY', group: 'India', sign: 0, typ: 1, w: 0, wb: 0 },
  { sym: '^INDIAVIX', name: 'India VIX', group: 'India', sign: 0, typ: 1, w: 0, wb: 0 },
  { sym: '^GSPC', name: 'S&P 500 (last close)', group: 'US cash', sign: 0, typ: 1, w: 0, wb: 0 },
  { sym: '^IXIC', name: 'Nasdaq (last close)', group: 'US cash', sign: 0, typ: 1, w: 0, wb: 0 },
  /* 27-11 owner: every market on the World Clock dial shows its own move — shown only, NOT counted
     (w 0), so the NIFTY lean is unchanged. typ = usual daily move, used only for the ⚠️ "big move" flag. */
  { sym: '^BSESN', name: 'SENSEX', group: 'India', sign: 0, typ: 1, w: 0, wb: 0 },
  { sym: '^FCHI', name: 'CAC 40 (Paris)', group: 'World (shown)', sign: 0, typ: 1.0, w: 0, wb: 0 },
  { sym: '^TWII', name: 'Taiwan TAIEX', group: 'World (shown)', sign: 0, typ: 1.3, w: 0, wb: 0 },
  { sym: '^STI', name: 'Singapore STI', group: 'World (shown)', sign: 0, typ: 0.8, w: 0, wb: 0 },
  { sym: '^JKSE', name: 'Jakarta Composite', group: 'World (shown)', sign: 0, typ: 1.0, w: 0, wb: 0 },
  { sym: '^KLSE', name: 'Kuala Lumpur KLCI', group: 'World (shown)', sign: 0, typ: 0.7, w: 0, wb: 0 },
  { sym: '^AXJO', name: 'ASX 200 (Sydney)', group: 'World (shown)', sign: 0, typ: 0.9, w: 0, wb: 0 },
  { sym: '^TASI.SR', name: 'Saudi TASI', group: 'World (shown)', sign: 0, typ: 0.9, w: 0, wb: 0 },
  { sym: 'DFMGI.AE', name: 'Dubai DFM', group: 'World (shown)', sign: 0, typ: 1.0, w: 0, wb: 0 },
  { sym: '^BVSP', name: 'Brazil Bovespa', group: 'World (shown)', sign: 0, typ: 1.2, w: 0, wb: 0 },
  { sym: '^MXX', name: 'Mexico IPC', group: 'World (shown)', sign: 0, typ: 1.0, w: 0, wb: 0 },
  { sym: '^MERV', name: 'Argentina Merval', group: 'World (shown)', sign: 0, typ: 2.5, w: 0, wb: 0 },
]);

const FEEDS = Object.freeze([
  { key: 'yahoo', name: 'Yahoo Finance', url: 'https://finance.yahoo.com/news/rssindex', tier: 1 },
  { key: 'mw', name: 'MarketWatch', url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories', tier: 1 },
  { key: 'gnews', name: 'Google News (world markets)', url: 'https://news.google.com/rss/search?q=%22stock+market%22+OR+%22wall+street%22+OR+%22crude+oil%22+OR+%22federal+reserve%22+when:12h&hl=en-IN&gl=IN&ceid=IN:en', tier: 0.8 },
  { key: 'et', name: 'ET Markets', url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms', tier: 1 },
  { key: 'mint', name: 'Livemint Markets', url: 'https://www.livemint.com/rss/markets', tier: 1 },
  { key: 'bs', name: 'Business Standard Markets', url: 'https://www.business-standard.com/rss/markets-106.rss', tier: 1 },
  { key: 'mc', name: 'Moneycontrol Market Reports', url: 'https://www.moneycontrol.com/rss/marketreports.xml', tier: 1 },
]);

/* d: +1 good for Indian stocks, −1 bad. w: strength 1–3. bank: extra weight for BANKNIFTY. */
const RULES = Object.freeze([
  { tag: 'rate cut', re: /\b(rate cuts?|cuts? (interest )?rates?|cut(s|ting)? rates?|dovish|easing cycle)\b/i, d: 1, w: 2.5, bank: 1.5 },
  { tag: 'rate hike', re: /\b(rate hikes?|hikes? (interest )?rates?|raises? rates?|hawkish|tightening)\b/i, d: -1, w: 2.5, bank: 1.5 },
  { tag: 'inflation cools', re: /\b(inflation|cpi|pce)\b.{0,40}\b(cools?|eases?|slows?|softer|falls?|lower than expected)\b/i, d: 1, w: 2 },
  { tag: 'inflation hot', re: /\b(inflation|cpi|pce)\b.{0,40}\b(hot(ter)?|jumps?|accelerat\w*|rises?|higher than expected|sticky)\b/i, d: -1, w: 2 },
  { tag: 'stimulus', re: /\b(stimulus|rescue package|liquidity (boost|infusion)|bailout)\b/i, d: 1, w: 2 },
  { tag: 'ceasefire / peace', re: /\b(cease-?fire|truce|peace (deal|talks?)|de-?escalat\w*)\b/i, d: 1, w: 2 },
  { tag: 'war / attack', re: /\b(war (erupts|escalates|widens|fears?)|declares? war|missile (strikes?|attacks?|launch\w*)|air ?strikes?|invasion|attacks? on|military (escalation|strikes?)|geopolitical tensions?|hostilities)\b/i, d: -1, w: 2.5 },
  { tag: 'trade deal', re: /\b(trade (deal|pact|agreement)|tariffs? (cut|removed|paused|eased|relief))\b/i, d: 1, w: 2 },
  { tag: 'tariffs / sanctions', re: /\b(new tariffs?|tariff hike|imposes? tariffs?|trade war|sanctions?)\b/i, d: -1, w: 2 },
  { tag: 'record high / rally', re: /\b(record highs?|all-time high|rall(y|ies|ied)|surges?|soars?|jumps?|advances?|gains?)\b/i, need: /\b(stocks?|markets?|equit(y|ies)|nifty|sensex|wall street|dow|nasdaq|s&p|indices|index|asian|global|futures)\b/i, d: 1, w: 1 },
  { tag: 'selloff / crash', re: /\b(sell-?off|plunges?|tumbles?|crash(es)?|slumps?|rout|bloodbath|sinks?|slips?|falls?|declines?)\b/i, need: /\b(stocks?|markets?|equit(y|ies)|nifty|sensex|wall street|dow|nasdaq|s&p|indices|index|asian|global|futures)\b/i, d: -1, w: 1.2 },
  { tag: 'recession fear', re: /\b(recession|slowdown fears?|hard landing|layoffs? surge|contraction)\b/i, d: -1, w: 1.5 },
  { tag: 'strong economy', re: /\b(soft landing|beats? (estimates|expectations)|strong (jobs|growth|gdp)|gdp (beats|grows faster))\b/i, d: 1, w: 1.2 },
  { tag: 'crude falls', re: /\b(crude|oil|brent|wti)\b.{0,40}\b(falls?|drops?|slides?|slumps?|eases?|declines?|lower|tumbles?|plunges?|sinks?|lowest|retreats?|decline)\b/i, d: 1, w: 1.5 },
  { tag: 'crude rises', re: /\b(crude|oil|brent|wti)\b.{0,40}\b(rises?|jumps?|surges?|spikes?|climbs?|soars?|higher|highest|rall(y|ies))\b/i, d: -1, w: 1.5 },
  { tag: 'crude stock build', re: /\b(crude|oil)\b.{0,30}\b(inventor(y|ies)|stockpiles?|stocks)\b.{0,20}\b(rise|rises|build|builds|jump|jumps|swell)\b/i, d: 1, w: 1 },
  { tag: 'rupee strong', re: /\brupee\b.{0,40}\b(gains?|rises?|strengthens?|firm(s|er)?|appreciat\w*)\b/i, d: 1, w: 1.2, bank: 1.3 },
  { tag: 'rupee weak', re: /\brupee\b.{0,40}\b(falls?|weakens?|slips?|record low|depreciat\w*|hits? low)\b/i, d: -1, w: 1.2, bank: 1.3 },
  { tag: 'FII buying', re: /\b(fii|fpi|foreign (investors?|funds?|portfolio))s?\b.{0,40}\b(buy(ing|ers)?|inflows?|net buyers?|pump)\b/i, d: 1, w: 2 },
  { tag: 'FII selling', re: /\b(fii|fpi|foreign (investors?|funds?|portfolio))s?\b.{0,40}\b(sell(ing|ers)?|outflows?|net sellers?|pull out|dump)\b/i, d: -1, w: 2 },
  { tag: 'bank stress', re: /\b(bank (failure|run|crisis)|npa (rise|jump)|bad loans? (rise|jump)|default(s|ed)?)\b/i, d: -1, w: 2, bank: 2 },
  { tag: 'RBI supportive', re: /\b(rbi|reserve bank)\b.{0,50}\b(cut|liquidity|eases?|dovish|support)\b/i, d: 1, w: 2, bank: 1.8 },
  { tag: 'RBI tight', re: /\b(rbi|reserve bank)\b.{0,50}\b(hike|tighten\w*|hawkish|curbs?|penalt(y|ies))\b/i, d: -1, w: 2, bank: 1.8 },
  { tag: 'upgrade', re: /\b(upgrades? (india|indian|rating|outlook)|rating upgrade|overweight (on )?india)\b/i, d: 1, w: 1.5 },
  { tag: 'downgrade', re: /\b(downgrades? (india|indian|rating|outlook)|rating downgrade|underweight (on )?india)\b/i, d: -1, w: 1.5 },
]);
/* a negation only turns GOOD news into bad ("no rate cut", "rules out a truce"); for bad
   news it is too often wrong ("denies easing sanctions" keeps the sanctions) */
const NEGATION = /\b(no|not|without|rules? out|ruled out|delays?|delayed|postpones?|unlikely|fails? to)\b[^.]{0,25}$/i;
const INDIA = /\b(india|indian|nifty|sensex|dalal|rupee|rbi|fii|fpi|nse|bse)\b/i;

function parseRss(xml) {
  const out = [];
  const items = String(xml || '').split(/<item[\s>]/i).slice(1);
  const tag = (s, t) => { const m = s.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')); return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim() : ''; };
  for (const it of items) {
    const title = tag(it, 'title'); const t = Date.parse(tag(it, 'pubDate') || tag(it, 'dc:date') || '');
    if (title) out.push({ title, link: tag(it, 'link'), at: Number.isFinite(t) ? t : null });
  }
  return out;
}
/* every rule a headline matches (a negation just before the match flips it) */
function matchRules(title) {
  const hits = [];
  const inventory = /\binventor(y|ies)|stockpiles?\b/i.test(title);
  for (const r of RULES) {
    const m = title.match(r.re); if (!m) continue;
    if (r.need && !r.need.test(title)) continue;
    if (inventory && (r.tag === 'crude rises' || r.tag === 'crude falls')) continue;
    const before = title.slice(0, m.index);
    const neg = r.d > 0 && NEGATION.test(before);
    hits.push({ tag: r.tag, d: neg ? -r.d : r.d, w: r.w, bank: r.bank || 1, negated: neg });
  }
  /* "rally" beside "crude surges" is the crude story, not the market: when a specific rule
     matched, the generic rally/selloff words are dropped */
  const specific = hits.filter((h) => h.tag !== 'record high / rally' && h.tag !== 'selloff / crash');
  return specific.length ? specific : hits;
}
const normTitle = (t) => t.toLowerCase().replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ').slice(0, 80);

function priceScore(rows, which, t) {
  let num = 0, den = 0; const parts = [];
  for (const m of MARKETS) {
    const w = which === 'bank' ? m.wb : m.w; if (!w) continue;
    const q = rows[m.sym]; if (!q || !isNum(q.chg)) continue;
    const age = q.at ? t - q.at : Infinity;
    const f = age <= 30 * 60e3 ? 1 : age <= 30 * 3600e3 ? 0.5 : 0;
    if (!f) continue;
    const move = m.kind === 'bp' ? q.chgBp : q.chgPct; if (!isNum(move)) continue;
    const s = clip((m.sign * move) / m.typ, -2, 2);
    num += w * f * s; den += w * f;
    parts.push({ sym: m.sym, s: r2(s), w: w * f });
  }
  return { score: den ? num / den : null, weight: den, parts };
}
/* a weighted AVERAGE of the matched headlines (each capped ±3), ÷ 1.5 → ±2: forty
   headlines are not forty times one — a busy news day must not saturate the score */
function newsScore(items, which, t) {
  let sum = 0, n = 0, wsum = 0;
  for (const it of items) {
    if (!it.hits.length || !it.at) continue;
    const age = t - it.at; if (age < 0 || age > 12 * 3600e3) continue;
    const rec = age <= 2 * 3600e3 ? 1 : age <= 6 * 3600e3 ? 0.7 : 0.4;
    let s = 0; for (const h of it.hits) s += h.d * h.w * (which === 'bank' ? h.bank : 1);
    const wt = rec * it.tier * (INDIA.test(it.title) ? 1.3 : 1);
    sum += clip(s, -3, 3) * wt; wsum += wt; n++;
  }
  return { score: n ? r2(clip(sum / wsum / 1.5, -2, 2)) : null, headlines: n };
}
function verdict(p, nw) {
  const P = p.score, N = nw.score;
  if (P === null && N === null) return { total: null, direction: null, score: null, side: 'WAIT', why: 'no data' };
  const total = P === null ? N : N === null ? P : 0.7 * P + 0.3 * N;
  const direction = total > 0.35 ? 'UP' : total < -0.35 ? 'DOWN' : 'SIDEWAYS';
  const score = clip(Math.round((Math.abs(total) / 2) * 10), 1, 10);
  const conflict = P !== null && N !== null && Math.abs(P) > 0.3 && Math.abs(N) > 0.3 && Math.sign(P) !== Math.sign(N);
  let side = 'WAIT', why = direction === 'SIDEWAYS' ? 'no clear lean' : score < 6 ? 'lean too weak (score < 6)' : null;
  if (conflict) why = 'prices and news point opposite ways';
  else if (!why) side = direction === 'UP' ? 'CALL' : 'PUT';
  return { total: r2(total), direction, score, side, why, price: r2(P), news: r2(N), conflict };
}
function phase(t) {
  const d = new Date(t + IST), wd = d.getUTCDay(), m = minIST(t);
  if (wd === 0 || wd === 6) return 'WEEKEND — next session';
  { const day = d.toISOString().slice(0, 10); if (isHol_(day)) return `HOLIDAY (${MC_.holidayName(day)}) — next session`; }
  if (m < 9 * 60) return 'PRE-MARKET';
  if (m < 9 * 60 + 15) return 'PRE-OPEN';
  if (m < 15 * 60 + 30) return 'LIVE';
  return 'POST-MARKET — next session';
}

module.exports = function mountGlobalMarket(app, deps = {}) {
  const dir = deps.dir || process.env.GLOBAL_MARKET_DIR || path.join(__dirname, 'data', 'global-market');
  const fetchImpl = deps.fetch || ((...a) => globalThis.fetch(...a));
  const now = deps.now || (() => Date.now());
  const S = { quotes: {}, news: [], feedStatus: {}, lastPrices: null, lastNews: null, errors: [], verdict: null, history: [] };

  async function get(url, ms = 15000) {
    const r = await fetchImpl(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', Accept: '*/*' }, signal: AbortSignal.timeout(ms) });
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
    return r.text();
  }
  async function readPrices() {
    const t = now(); let ok = 0;
    for (const m of MARKETS) {
      try {
        const j = JSON.parse(await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(m.sym)}?range=1d&interval=5m`));
        const meta = j && j.chart && j.chart.result && j.chart.result[0] && j.chart.result[0].meta;
        const last = meta && isNum(meta.regularMarketPrice) ? meta.regularMarketPrice : null;
        const prev = meta ? (isNum(meta.chartPreviousClose) ? meta.chartPreviousClose : isNum(meta.previousClose) ? meta.previousClose : null) : null;
        if (last === null || !(prev > 0)) throw new Error('no price in the answer');
        S.quotes[m.sym] = { last: r2(last), prev: r2(prev), chg: r2(last - prev), chgPct: r2(((last - prev) / prev) * 100), chgBp: r2((last - prev) * 100),
                            at: isNum(meta.regularMarketTime) ? meta.regularMarketTime * 1000 : null, readAt: t };
        ok++;
      } catch (e) { S.errors.push(`${m.sym}: ${e.message}`); }
      if (!deps.noDelay) await new Promise((r) => setTimeout(r, 300));
    }
    S.lastPrices = { at: t, ok, of: MARKETS.length };
  }
  async function readNews() {
    const t = now(); const seen = new Set(); const all = [];
    for (const f of FEEDS) {
      try {
        const items = parseRss(await get(f.url));
        S.feedStatus[f.key] = { name: f.name, ok: true, items: items.length, at: t };
        for (const it of items) {
          const k = normTitle(it.title); if (seen.has(k)) continue; seen.add(k);
          all.push({ ...it, source: f.name, tier: f.tier, hits: matchRules(it.title) });
        }
      } catch (e) { S.feedStatus[f.key] = { name: f.name, ok: false, error: e.message, at: t }; }
    }
    all.sort((a, b) => (b.at || 0) - (a.at || 0));
    S.news = all.slice(0, 400);
    S.lastNews = { at: t, items: S.news.length, feedsOk: Object.values(S.feedStatus).filter((x) => x.ok).length, feeds: FEEDS.length };
  }
  function evaluate() {
    const t = now();
    const out = {};
    for (const which of ['nifty', 'bank']) {
      const p = priceScore(S.quotes, which, t), n = newsScore(S.news, which, t);
      out[which] = { ...verdict(p, n), priceWeight: r2(p.weight), headlines: n.headlines };
    }
    const nifty = S.quotes['^NSEI'];
    S.verdict = { at: t, phase: phase(t), nifty: out.nifty, bank: out.bank, niftyAt: nifty ? nifty.last : null };
    log(S.verdict);
    return S.verdict;
  }
  function log(v) {
    try {
      const last = S.history[S.history.length - 1];
      if (last && v.at - last.at < 14 * 60e3 && last.n === v.nifty.direction + v.nifty.score && last.b === v.bank.direction + v.bank.score) return;
      const row = { at: v.at, time: hmOf(v.at), phase: v.phase, nifty: v.nifty.direction, nScore: v.nifty.score, nSide: v.nifty.side, bank: v.bank.direction, bScore: v.bank.score, bSide: v.bank.side, niftyAt: v.niftyAt, n: v.nifty.direction + v.nifty.score, b: v.bank.direction + v.bank.score };
      S.history.push(row); if (S.history.length > 300) S.history.shift();
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, `global-market-${ymd(v.at)}.jsonl`), JSON.stringify(row) + '\n');
    } catch (_) {}
  }
  let busy = false, lastRun = 0;
  async function tick(force) {
    const t = now();
    if (busy || (!force && t - lastRun < 5 * 60e3 - 2000)) return S.verdict;
    busy = true; lastRun = t; S.errors = [];
    try { await readPrices(); await readNews(); return evaluate(); }
    finally { busy = false; }
  }
  if (!deps.noTimer) { setTimeout(() => tick(true).catch(() => {}), 20e3); setInterval(() => { tick().catch(() => {}); }, 30e3); }

  function view() {
    const t = now();
    const markets = MARKETS.map((m) => {
      const q = S.quotes[m.sym] || null;
      const age = q && q.at ? Math.round((t - q.at) / 60e3) : null;
      const move = q ? (m.kind === 'bp' ? q.chgBp : q.chgPct) : null;
      const eff = m.sign && isNum(move) ? r2(clip((m.sign * move) / m.typ, -2, 2)) : null;
      return { sym: m.sym, name: m.name, group: m.group, last: q ? q.last : null, chg: q ? q.chg : null, chgPct: q ? q.chgPct : null, chgBp: m.kind === 'bp' && q ? q.chgBp : null,
               asOf: q && q.at ? new Date(q.at).toISOString() : null, ageMin: age, counted: !!(m.w && q && age !== null && age <= 30), half: !!(m.w && age !== null && age > 30 && age <= 30 * 60),
               upIs: m.sign > 0 ? 'good for India' : m.sign < 0 ? 'bad for India' : 'shown only', effect: eff, weight: m.w, weightBank: m.wb, typ: m.typ, kind: m.kind || null };
    });
    const news = S.news.filter((x) => x.hits.length && x.at && t - x.at <= 12 * 3600e3).slice(0, 120)
      .map((x) => ({ at: x.at, time: hmOf(x.at), ageMin: Math.round((t - x.at) / 60e3), source: x.source, title: x.title, link: x.link,
                     rules: x.hits.map((h) => `${h.negated ? 'NOT ' : ''}${h.tag} ${h.d > 0 ? '+' : '−'}${h.w}`), dir: Math.sign(x.hits.reduce((s, h) => s + h.d * h.w, 0)) }));
    return { ok: true, at: new Date(t).toISOString(), verdict: S.verdict, markets, news, feeds: S.feedStatus, lastPrices: S.lastPrices, lastNews: S.lastNews, errors: S.errors.slice(0, 20),
             history: S.history.slice(-60),
             method: ['Prices 70 %: each market\'s move ÷ its usual daily move, turned the way it hits India, capped ±2, weighted; closed markets count half, >30 h old not at all.',
                      'News 30 %: weighted average of the headlines of the last 12 h matched to fixed rules (shown per headline); "no / rules out" turns good news bad; newer and India-specific headlines weigh more.',
                      'UP above +0.35, DOWN below −0.35; score 1–10 = strength; CALL/PUT only at score ≥ 6 and when prices and news agree.',
                      'A lean, not a forecast. GIFT Nifty is not shown: no free public feed was found. Scanner only — not advice.'] };
  }
  if (app && typeof app.get === 'function') {
    app.get('/api/orb-scanner/global', (_req, res) => res.json(view()));
    app.post('/api/orb-scanner/global/refresh', async (req, res) => {
      if (deps.isLoopback && !deps.isLoopback(req)) return res.status(403).json({ ok: false, error: 'loopback only' });
      try { await tick(true); res.json(view()); } catch (e) { res.json({ ok: false, error: e.message }); }
    });
  }
  return { S, tick, evaluate, view, readPrices, readNews };
};
module.exports.MARKETS = MARKETS;
module.exports.RULES = RULES;
module.exports._internals = { parseRss, matchRules, priceScore, newsScore, verdict, phase };
