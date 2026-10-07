'use strict';
/**
 * nse-filings-rss — every corporate filing the exchange published today, in one
 * call, timestamped to the second.
 *
 * WHY THIS REPLACES THE PLAN IT WAS WRITTEN AGAINST
 *
 * docs/164 item 2 proposed polling NSE's per-symbol announcements endpoint for
 * all 210 F&O names. MEASURED 2026-09-16, that plan is the expensive way to get
 * less:
 *
 *   /api/corporate-announcements (market-wide)   20 rows per fetch
 *   210 per-symbol calls with a date range       210 calls, cookie, rate risk
 *   RSS Online_announcements.xml                 976 rows for the day, ONE call
 *
 * The RSS feed also carries what the API's 20-row window mostly does not: a
 * `pubDate` to the second, and the exchange's own category after the literal
 * `|SUBJECT:` marker in the description — the same category string
 * `filing-events.js` already maps to an event class.
 *
 * THE ATTRIBUTION PROBLEM, AND WHY THIS FILE CARRIES ITS OWN MATCHER
 *
 * The feed's `<title>` is the COMPANY NAME, not the ticker: "Larsen & Toubro
 * Limited", "BHEL", "INDIAN OIL CORP LTD". `primary-feeds.nameMatcher` was
 * measured on this: it recovers only **170 of 210** F&O symbols from those
 * companies' own official names (81.0%), and attributed 54 of today's 976 rows.
 * The matcher here normalises corporate suffixes and also indexes the ticker
 * itself, because many NSE names ARE the ticker (BHEL, BSE, DLF). Measured on
 * the same inputs: **209 of 210 (99.5%)**, and 74 of today's 976 rows across 37
 * F&O symbols.
 *
 * The one residual miss is IOC ("INDIAN OIL CORP LTD"), because stripping the
 * generic words INDIAN and CORP leaves "OIL", which is another listed company.
 * It is listed in EXTRA_ALIASES rather than being smuggled in by loosening the
 * rule, which is what would break ABB against "Abbott".
 *
 * WHAT THIS FILE DOES NOT DO
 *
 * It does not score, rank, or decide anything is a catalyst. It fetches,
 * attributes and states the exchange's own category. `filing-events.js` owns
 * classification; a fetcher that also judges is a fetcher whose failures look
 * like opinions.
 *
 * CONTRACT: inherits `Feed` from primary-feeds.js — single-flight, a minimum
 * gap, and `ok:false` is NEVER rendered as an empty day.
 */

const { Feed } = require('./primary-feeds');

const FEEDS = Object.freeze({
  announcements: 'https://nsearchives.nseindia.com/content/RSS/Online_announcements.xml',
  insider: 'https://nsearchives.nseindia.com/content/RSS/InsiderTrading.xml',
  results: 'https://nsearchives.nseindia.com/content/RSS/Financial_Results.xml',
  corpAction: 'https://nsearchives.nseindia.com/content/RSS/Corporate_action.xml',
});

/* Words that carry no identity. INDIA and INDIAN are here because almost every
   Indian issuer uses one of them; removing them is what lets "ABB INDIA
   LIMITED" reach ABB. It is also what costs us IOC, handled below. */
const STOP = new Set(['LIMITED', 'LTD', 'LTD.', 'THE', 'AND', 'CO', 'CO.', 'CORPORATION', 'CORP',
  'COMPANY', 'PVT', 'PRIVATE', 'INDIA', 'INDIAN', 'ENTERPRISES', 'INDUSTRIES']);

/* Names the rules above cannot reach without being loosened to the point of
   claiming another company. Each one is a measured miss, not a guess. */
const EXTRA_ALIASES = Object.freeze({
  IOC: ['INDIAN OIL CORP', 'INDIAN OIL CORPORATION'],
});

const decode = (s) => String(s || '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'").trim();

/** Upper-case, punctuation to spaces, generic words dropped. */
function normName(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ')
    .split(/\s+/).filter((w) => w && !STOP.has(w)).join(' ');
}

const MON = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
/**
 * "16-Sep-2026 17:24:44" — the only format this feed uses, and it is IST with no
 * zone marker. Treating it as UTC would move every filing 5h30m into the past
 * and make this evening's news look like this afternoon's. Anything else is
 * null, never a guessed time.
 */
function parseAt(s) {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const mon = MON[m[2].toUpperCase()];
  if (mon === undefined) return null;
  const t = Date.UTC(+m[3], mon, +m[1], +m[4], +m[5], +m[6]) - (5.5 * 3600 * 1000);
  return Number.isFinite(t) ? t : null;
}

/**
 * Build a company-name → symbol matcher over an F&O universe.
 * @param {Iterable} rows  universe rows shaped { s: symbol, n: official name }
 */
/* Aliases are normalised LIGHTLY — only the corporate suffix goes. The first
   version pushed them through normName, which strips INDIAN and CORP, so
   "INDIAN OIL CORP" collapsed to "OIL" and collided with Oil India Limited,
   whose own name collapses to the same key. Caught by the test, not by the
   measurement that preceded it, which had been taken before the alias existed. */
const normLight = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ')
  .split(/\s+/).filter((w) => w && !['LIMITED', 'LTD', 'LTD.', 'PVT', 'PRIVATE'].includes(w)).join(' ');

function buildMatcher(rows) {
  const byName = new Map();   // normalised name → symbol
  const byAlias = new Map();  // lightly-normalised alias → symbol, consulted FIRST
  const bySym = new Set();    // the tickers themselves
  for (const r of rows) {
    const sym = String(r.s || '').toUpperCase();
    if (!sym) continue;
    bySym.add(sym);
    const n = normName(r.n);
    if (n) byName.set(n, sym);
    /* "ABB INDIA LIMITED" with INDIA already dropped is "ABB"; a name that also
       reads as a plain ticker is indexed both ways. */
    const tight = n.replace(/ /g, '');
    if (tight && !byName.has(tight)) byName.set(tight, sym);
    for (const extra of EXTRA_ALIASES[sym] || []) {
      const e = normLight(extra);
      if (e) byAlias.set(e, sym);
    }
  }
  return function match(title) {
    const light = normLight(title);
    if (light && byAlias.has(light)) return [byAlias.get(light)];
    const t = normName(title);
    if (!t) return [];
    if (byName.has(t)) return [byName.get(t)];
    const tight = t.replace(/ /g, '');
    if (bySym.has(tight)) return [tight];
    if (byName.has(tight)) return [byName.get(tight)];
    /* NO CONTAINMENT. A company name that merely CONTAINS an F&O name is a
       different company. There used to be whole-phrase containment here for
       names of six characters or more. Measured on the live feed, 2026-09-17
       20:55 IST (879 companies): it made 24 attributions and all 24 were wrong —
       Leela Palaces / Lemon Tree / Juniper / Chalet / Apeejay Surrendra Park
       Hotels → INDHOTEL (whose name normalises to the single word "HOTELS"),
       Reliance Home Finance and Reliance MF schemes → RELIANCE, Bajaj Auto
       Credit → BAJAJ-AUTO, Mahindra & Mahindra Financial Services → M&M, and
       Angel One / Bajaj Finserv mutual-fund ETFs → ANGELONE / BAJAJFINSV.
       It also made 0 right ones. A name the exact rules miss goes into
       EXTRA_ALIASES, one measured miss at a time. */
    return [];
  };
}

/** One <item> → a normalised row. Returns null when it cannot be read. */
function parseItem(block, match) {
  const pick = (tag) => decode((block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i')) || [])[1]);
  const title = pick('title');
  if (!title) return null;
  const description = pick('description');
  const raw = pick('pubDate');
  /* The exchange states the category after this literal marker. If it is absent
     the category is null — never guessed from the prose, because a wrong class
     on a filing carries the exchange's authority into a claim it did not make. */
  const idx = description.indexOf('|SUBJECT:');
  const category = idx >= 0 ? description.slice(idx + 9).trim() : null;
  const text = idx >= 0 ? description.slice(0, idx).trim() : description;
  const symbols = match ? match(title) : [];
  return {
    company: title,
    symbols,
    symbol: symbols.length === 1 ? symbols[0] : null,
    category,
    text: text || null,
    attachment: pick('link') || null,
    at: parseAt(raw),
    atRaw: raw || null,
  };
}

class NseFilingsRss extends Feed {
  /**
   * @param {object} opts
   *   universe {Iterable} rows { s, n } for the F&O names; without it nothing is attributed
   *   which    {string}   one of the FEEDS keys, default 'announcements'
   */
  constructor(opts = {}) {
    const which = opts.which || 'announcements';
    super(`NSE RSS ${which} (exchange filings)`, opts);
    this.which = which;
    this.url = opts.url || FEEDS[which];
    this.match = opts.universe ? buildMatcher(opts.universe) : null;
    this._lastCounts = null;
  }

  async _fetch() {
    if (!this.url) return this.fail('NO_URL', `unknown feed "${this.which}"`);
    const r = await this._text(this.url, { Accept: 'application/rss+xml, application/xml, text/xml, */*' });
    if (!r.ok) return this.fail(`HTTP_${r.status}`, `the archive refused ${this.which}`);
    if (!/<item[\s>]/i.test(r.txt)) {
      /* A real feed with an empty <channel> IS an empty day (measured 04-10-2026, a Sunday: NSE's insider-trading
         RSS was a valid 808-byte <rss><channel> with no items) — kept as 0 rows, not a failure. */
      if (/<rss[\s>]/i.test(r.txt) && /<channel[\s>]/i.test(r.txt) && /<\/channel>/i.test(r.txt)) {
        this._lastCounts = { items: 0, parsed: 0, attributed: 0, noTime: 0, symbols: 0, emptyChannel: true };
        return this.done([]);
      }
      /* A 200 carrying a holding page is not an empty day. */
      return this.fail('NOT_RSS', `${r.txt.length} bytes with no <item> element`);
    }
    const blocks = r.txt.split(/<item[\s>]/i).slice(1).map((b) => b.split(/<\/item>/i)[0]);
    const rows = [];
    let noTime = 0, attributed = 0;
    for (const b of blocks) {
      const row = parseItem(b, this.match);
      if (!row) continue;
      if (row.at === null) noTime++;
      if (row.symbols.length) attributed++;
      rows.push(row);
    }
    this._lastCounts = { items: blocks.length, parsed: rows.length, attributed, noTime,
                         symbols: new Set(rows.flatMap((x) => x.symbols)).size };
    return this.done(rows);
  }

  /** Rows for F&O names only, newest first, optionally since a timestamp. */
  foRows(sinceMs = null) {
    const last = this._last && this._last.ok ? this._last.rows : [];
    return last.filter((r) => r.symbols.length && (sinceMs === null || (r.at !== null && r.at >= sinceMs)))
      .sort((a, b) => (b.at || 0) - (a.at || 0));
  }

  status() {
    return {
      ...super.status(),
      feed: this.which, url: this.url,
      lastCounts: this._lastCounts,
      attribution: this.match
        ? 'company name → F&O symbol, whole-phrase only; measured 209 of 210 on the universe\'s own names'
        : 'NO UNIVERSE SUPPLIED — nothing is attributed, and that is not "no F&O filings"',
    };
  }
}

module.exports = { NseFilingsRss, FEEDS, buildMatcher, normName, parseAt, parseItem, EXTRA_ALIASES };
