'use strict';
/**
 * primary-feeds — the four remaining primary sources docs/139 verified, in one
 * place: SEBI (orders, circulars), RBI (press releases, notifications), NSE
 * bulk/block deals, and openFDA drug enforcement for India.
 *
 * Each fetcher keeps the same contract as nse-announcements.js:
 *   ok:false   we could not look (reason, detail)
 *   ok:true    we looked; rows may be empty, and empty is an answer
 * A timestamp that cannot be parsed is kept as null, never guessed.
 *
 * `toEvents` turns rows into the lane event shape (fo-monitor.scan) with tier
 * A1. It attaches a symbol ONLY when the row states one (NSE deals) or when a
 * company name in the instrument master is found whole in the text. Nothing is
 * inferred from a partial name; unattributed rows are COUNTED and returned so the
 * gap is visible. RBI rows are macro by nature and never become symbol events —
 * lane 6's own `missing` note says the design has not said what should replace
 * the symbol gate for it.
 */

const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
    + '(KHTML, like Gecko) Chrome/124 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
};
const TIMEOUT_MS = Number(process.env.PRIMARY_FEED_TIMEOUT_MS || 25000);
const MIN_GAP_MS = Number(process.env.PRIMARY_FEED_MIN_GAP_MS || 120000);

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/* ── RSS ────────────────────────────────────────────────────────────────────── */
const unxml = (s) => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ').trim();

function parseRss(xml) {
  const items = [];
  const re = /<item\b[\s\S]*?<\/item>/gi;
  let m;
  while ((m = re.exec(String(xml || ''))) !== null) {
    const block = m[0];
    const tag = (t) => { const r = new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)<\\/${t}>`, 'i').exec(block); return r ? unxml(r[1]) : null; };
    items.push({ title: tag('title'), description: tag('description'), link: tag('link'), pubDate: tag('pubDate') });
  }
  return items;
}

/* RSS dates arrive in several shapes ("Thu, 10 Sep 2026 19:40:00", "10 Sep, 2026
   +0530"). Date.parse handles the first; the second is normalised. Anything
   else is null — a wrong time on a regulator's order is worse than none. */
function parseRssDate(s) {
  if (!s) return null;
  let t = Date.parse(s);
  if (Number.isFinite(t)) return t;
  const m = /^(\d{1,2}) (\w{3}),? (\d{4})/.exec(String(s).trim());
  if (m) { t = Date.parse(`${m[1]} ${m[2]} ${m[3]} 00:00:00 +0530`); if (Number.isFinite(t)) return t; }
  return null;
}

/* ── base fetcher ──────────────────────────────────────────────────────────── */
class Feed {
  constructor(name, opts = {}) {
    this.name = name;
    this.fetchImpl = opts.fetch || globalThis.fetch;
    this.minGapMs = num(opts.minGapMs) ?? MIN_GAP_MS;
    this._last = null; this._lastAt = 0; this._lastError = null; this._inflight = null; this._lastAttemptAt = 0;
    this._stats = { calls: 0, ok: 0, failed: 0, coalesced: 0, rows: 0 };
  }
  status() {
    return { source: this.name, tier: 'PRIMARY', works: this._stats.ok > 0,
             lastAttemptAt: this._lastAttemptAt || null, lastOkAt: this._lastAt || null, ageMs: this._lastAt ? Date.now() - this._lastAt : null,
             rowsLastTime: this._last ? this._last.rows.length : null, lastError: this._lastError,
             stats: { ...this._stats },
             note: this._stats.calls === 0 ? 'never called in this process — present is not working' : null };
  }
  fail(reason, detail) {
    this._stats.failed++; this._lastError = `${reason}: ${detail}`;
    return { ok: false, rows: [], at: null, reason, detail, cached: false };
  }
  done(rows) {
    this._stats.ok++; this._stats.rows += rows.length; this._lastError = null; this._lastAt = Date.now();
    this._last = { ok: true, rows, at: this._lastAt, reason: null, detail: null, cached: false };
    return this._last;
  }
  async fetch({ force = false } = {}) {
    if (this._inflight) { this._stats.coalesced++; return this._inflight; }
    const since = Date.now() - this._lastAt;
    if (!force && this._last && since < this.minGapMs) { this._stats.coalesced++; return { ...this._last, cached: true, ageMs: since }; }
    this._inflight = (async () => { this._stats.calls++; this._lastAttemptAt = Date.now(); try { return await this._fetch(); } catch (e) { return this.fail('UNREACHABLE', e.message); } })()
      .finally(() => { this._inflight = null; });
    return this._inflight;
  }
  async _text(url, headers = {}) {
    const r = await this.fetchImpl(url, { headers: { ...UA, ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const txt = await r.text();
    return { status: r.status, ok: r.ok, txt, headers: r.headers };
  }
}

/* ── SEBI ─────────────────────────────────────────────────────────────────── */
class SebiFeed extends Feed {
  constructor(opts = {}) { super('SEBI RSS (orders, circulars, press releases)', opts); this.url = opts.url || 'https://www.sebi.gov.in/sebirss.xml'; }
  async _fetch() {
    const r = await this._text(this.url, { Accept: 'application/rss+xml, text/xml, */*' });
    if (!r.ok) return this.fail('HTTP_' + r.status, 'SEBI refused the feed');
    const items = parseRss(r.txt);
    if (!items.length && !/<rss|<feed/i.test(r.txt)) return this.fail('NOT_RSS', `${r.txt.length} bytes with no <item> and no <rss> — usually an interstitial`);
    return this.done(items.map((it) => ({
      id: it.link || `${it.title}|${it.pubDate}`, title: it.title, text: it.description, url: it.link,
      at: parseRssDate(it.pubDate), atRaw: it.pubDate,
      section: (/sebi\.gov\.in\/([a-z-]+)\/([a-z-]+)/i.exec(it.link || '') || [])[2] || null,
    })));
  }
}

/* ── RBI ──────────────────────────────────────────────────────────────────── */
class RbiFeed extends Feed {
  constructor(opts = {}) {
    super('RBI RSS (press releases + notifications)', opts);
    this.urls = opts.urls || ['https://www.rbi.org.in/pressreleases_rss.xml', 'https://www.rbi.org.in/notifications_rss.xml'];
  }
  async _fetch() {
    const rows = []; const errs = [];
    for (const url of this.urls) {
      try {
        const r = await this._text(url, { Accept: 'application/rss+xml, text/xml, */*' });
        if (!r.ok) { errs.push(`HTTP_${r.status} ${url}`); continue; }
        for (const it of parseRss(r.txt)) rows.push({ id: it.link || `${it.title}|${it.pubDate}`, title: it.title, text: it.description, url: it.link, at: parseRssDate(it.pubDate), atRaw: it.pubDate, kind: /notification/i.test(url) ? 'notification' : 'press-release' });
      } catch (e) { errs.push(`${e.message} ${url}`); }
    }
    if (!rows.length && errs.length) return this.fail('UNREACHABLE', errs.join('; '));
    const out = this.done(rows);
    if (errs.length) out.detail = `partial: ${errs.join('; ')}`;
    return out;
  }
}

/* ── NSE bulk / block / short deals ──────────────────────────────────────── */
class NseDeals extends Feed {
  constructor(opts = {}) {
    super('NSE bulk/block/short deals', opts);
    /* 28-11: NSE now answers www.nseindia.com with a 301 to www.nseindia.in; the cookie must come from the same host */
    this.page = 'https://www.nseindia.in/report-detail/display-bulk-and-block-deals';
    this.api = 'https://www.nseindia.in/api/snapshot-capital-market-largedeal';
    this._cookie = '';
  }
  async _cookies() {
    const r = await this._text(this.page, { Accept: 'text/html,application/xhtml+xml' });
    const set = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
    this._cookie = set.map((c) => String(c).split(';')[0]).join('; ');
  }
  fail(reason, detail) { this._cookie = ''; return super.fail(reason, detail); }   // same lesson as nse-announcements
  async _fetch() {
    if (!this._cookie) await this._cookies();
    let r = await this._text(this.api, { Accept: '*/*', Referer: this.page, ...(this._cookie ? { Cookie: this._cookie } : {}) });
    if (r.status === 401 || r.status === 403) { await this._cookies(); r = await this._text(this.api, { Accept: '*/*', Referer: this.page, Cookie: this._cookie }); }
    if (!r.ok) return this.fail('HTTP_' + r.status, 'NSE refused the deals snapshot');
    let j; try { j = JSON.parse(r.txt); } catch (e) { return this.fail('NOT_JSON', `${r.txt.length} bytes (${e.message}) — usually an interstitial`); }
    const rows = [];
    const take = (arr, kind) => { for (const d of arr || []) {
      const sym = String(d.symbol || '').trim().toUpperCase(); if (!sym) continue;
      rows.push({ id: `${kind}|${sym}|${d.date}|${d.clientName || ''}|${d.qty}|${d.buySell || ''}`, kind, symbol: sym, name: d.name || null,
                  side: d.buySell || null, client: d.clientName || null, qty: num(d.qty), price: num(d.watp),
                  at: parseRssDate(d.date), atRaw: d.date || null, remarks: d.remarks || null }); } };
    take(j.BULK_DEALS_DATA, 'bulk'); take(j.BLOCK_DEALS_DATA, 'block'); take(j.SHORT_DEALS_DATA, 'short');
    return this.done(rows);
  }
}

/* ── openFDA drug enforcement, India ─────────────────────────────────────── */
class FdaRecalls extends Feed {
  constructor(opts = {}) {
    super('openFDA drug enforcement (India recalls)', opts);
    this.url = opts.url || 'https://api.fda.gov/drug/enforcement.json?search=country:"India"&sort=report_date:desc&limit=50';
  }
  async _fetch() {
    const r = await this._text(this.url, { Accept: 'application/json' });
    if (r.status === 404) return this.done([]);            // openFDA answers 404 for "no results"
    if (!r.ok) return this.fail('HTTP_' + r.status, 'openFDA refused the query');
    let j; try { j = JSON.parse(r.txt); } catch (e) { return this.fail('NOT_JSON', e.message); }
    const ymd = (s) => { const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(s || '')); return m ? Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`) : null; };
    return this.done((j.results || []).map((x) => ({
      id: x.recall_number || `${x.recalling_firm}|${x.report_date}|${x.product_description}`,
      firm: x.recalling_firm || null, classification: x.classification || null, status: x.status || null,
      product: x.product_description || null, reason: x.reason_for_recall || null,
      at: ymd(x.report_date) ?? ymd(x.recall_initiation_date), atRaw: x.report_date || null,
    })));
  }
}

/* ── attribution: only a WHOLE company name, never a fragment ────────────── */
const STOP = new Set(['LIMITED', 'LTD', 'LTD.', 'PVT', 'PVT.', 'PRIVATE', 'INDIA', 'CO', 'CO.', 'CORP', 'CORPORATION', 'THE', '&', 'AND', 'OF']);
function normName(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w)).join(' ');
}
/** Build a matcher over the instrument master. A name must have ≥2 meaningful words to be matchable at all. */
function nameMatcher(universe) {
  const names = [];
  for (const row of universe instanceof Map ? universe.values() : Object.values(universe || {})) {
    if (!row || row.f !== 1) continue;
    const n = normName(row.n); if (n.split(' ').length < 2) continue;
    names.push({ symbol: String(row.s).toUpperCase(), n });
  }
  return (text) => {
    const t = ' ' + normName(text) + ' ';
    const hits = names.filter((x) => t.includes(' ' + x.n + ' ')).map((x) => x.symbol);
    return [...new Set(hits)];
  };
}

const TIER_NOTE = {
  sebi: 'SEBI document (order, circular or press release), not a media report.',
  fda: 'US FDA enforcement record, not a media report. The recalling firm is named by the regulator.',
  nse: 'NSE bulk/block/short deal disclosure — the exchange states symbol, side, quantity and price.',
  rbi: 'RBI document (press release or notification), not a media report.',
};

/**
 * Feed rows → lane events.
 *
 * Returns { events, macro, macroSkipped, unattributed: {sebi, sebiRecovery, fda}, rbi: n, noTime }.
 *
 * `events` are SYMBOL events (lanes 1-5, 8). `macro` are SECTOR events for lane 6:
 * RBI releases and SEBI press releases that fo-rules reads as DECIDED or PROPOSED.
 *
 * Until 2026-09-17 RBI rows were fetched every scan (20 of them) and only COUNTED —
 * lane 6, the lane they exist for, never saw one, and still said "missing: RBI press
 * releases". They are not symbol events and still are not; lane 6 is a sector lane
 * with no symbol gate, so they go there. The day they were wired, 10 of RBI's 10
 * press releases were money-market operations and T-bill results — plumbing, not
 * policy — so those are counted in `macroSkipped`, not sent.
 *
 * Every event now carries `laneHint`: the source states its domain, so it is not
 * re-guessed by keyword. Before, an NSE bulk deal typed CAPITAL also reached lane 1
 * as if a third party's trade were the company's own corporate action.
 */
function toEvents({ sebi = [], rbi = [], deals = [], fda = [] }, universe, opts = {}) {
  const rules = require('./fo-rules');
  const now = opts.now || Date.now();
  const cut = now - (opts.maxAgeH || 72) * 3600000;
  const match = nameMatcher(universe || new Map());
  const base = (id, title, url, ts, type, w, stocks, src, note, extra = {}) => ({
    id, title, url, source: src, ts, eventType: type, eventWeight: w, stocks, sectors: [],
    sentiment: { score: 0, label: 'NEUTRAL', confidence: 35 }, impactScore: 0, sourceWeight: 1, tier: 'A1', tierNote: note,
    ...extra,
  });
  const events = []; const macro = []; const macroSkipped = {};
  const un = { sebi: 0, sebiRecovery: 0, fda: 0 }; let noTime = 0;
  const skip = (k) => { macroSkipped[k] = (macroSkipped[k] || 0) + 1; };

  for (const r of sebi) {
    if (r.at === null) { noTime++; continue; } if (r.at < cut) continue;
    /* Recovery proceedings name defaulters, not listed companies. Measured
       2026-09-14: 27 of 30 items in one window. Counted apart so `sebi` says
       how many ORDERS went unattributed, not how many notices existed. */
    if (r.section === 'recovery-proceedings') { un.sebiRecovery++; continue; }
    /* Press releases and circulars are policy, not a company event. */
    if (r.section && r.section !== 'orders') {
      const rr = rules.read('india-macro', { title: r.title });
      if (rr.answer === 'DECIDED' || rr.answer === 'PROPOSED') {
        macro.push(base(`sebi:${r.id}`, `SEBI — ${r.title}`, r.url, r.at, 'POLICY', 0, [], 'SEBI', TIER_NOTE.sebi,
          { laneHint: 'india-macro' }));
      } else skip(`SEBI ${rr.answer}`);
      continue;
    }
    const syms = match(`${r.title} ${r.text || ''}`);
    if (!syms.length) { un.sebi++; continue; }
    events.push(base(`sebi:${r.id}`, `SEBI — ${r.title}`, r.url, r.at, 'REGULATORY', 0.85, syms, 'SEBI', TIER_NOTE.sebi,
      { laneHint: 'governance' }));
  }
  for (const r of rbi) {
    if (r.at === null) { noTime++; continue; } if (r.at < cut) continue;
    const rr = rules.read('india-macro', { title: r.title, rbi: { kind: r.kind || null } });
    if (rr.answer === 'DECIDED' || rr.answer === 'PROPOSED') {
      macro.push(base(`rbi:${r.id}`, `RBI — ${r.title}`, r.url, r.at, 'POLICY', 0, [], 'RBI', TIER_NOTE.rbi,
        { laneHint: 'india-macro', rbi: { kind: r.kind || null } }));
    } else skip(`RBI ${rr.answer}`);
  }
  for (const r of fda) {
    if (r.at === null) { noTime++; continue; } if (r.at < cut) continue;
    const syms = match(r.firm);
    if (!syms.length) { un.fda++; continue; }
    events.push(base(`fda:${r.id}`, `USFDA recall (${r.classification || 'class ?'}) — ${r.firm}: ${String(r.reason || r.product || '').slice(0, 120)}`,
      null, r.at, 'REGULATORY', 0.85, syms, 'openFDA', TIER_NOTE.fda,
      { laneHint: 'pharma', fda: { classification: r.classification || null, firm: r.firm || null } }));
  }
  for (const r of deals) {
    if (r.at === null) { noTime++; continue; } if (r.at < cut) continue;
    if (r.kind === 'short') continue;   // quantity only; no side, no client, no price
    events.push(base(`nsedeal:${r.id}`, `${r.kind.toUpperCase()} DEAL — ${r.symbol} ${r.side || ''} ${r.qty ?? '?'} @ ${r.price ?? '?'} (${r.client || 'client not stated'})`,
      null, r.at, 'CAPITAL', 0.75, [r.symbol], 'NSE deals', TIER_NOTE.nse,
      { laneHint: 'flows', deal: { kind: r.kind, qty: r.qty, price: r.price, side: r.side || null, client: r.client || null } }));
  }
  return { events, macro, macroSkipped, unattributed: un, rbi: rbi.length, noTime };
}

/* `Feed` is exported so a new source can inherit the contract rather than
   restate it: single-flight, a minimum gap, ok:false never rendered as an empty
   day, and a status() that says "never called" apart from "working". A source
   that reimplements those gets them subtly wrong. */
module.exports = { Feed, SebiFeed, RbiFeed, NseDeals, FdaRecalls, toEvents, parseRss, parseRssDate, nameMatcher, normName };
