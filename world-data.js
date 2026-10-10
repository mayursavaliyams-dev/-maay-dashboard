'use strict';
/**
 * world-data — the world outside India, from official free sources, no key.
 *
 * WHAT IT READS (probed live 2026-09-17, from this machine)
 *
 *   FRED (Federal Reserve Bank of St. Louis), fredgraph.csv, no API key:
 *     12 of 12 series answered HTTP 200 — Brent, WTI, Henry Hub gas, the broad
 *     dollar index, USD/INR, US 10y and 2y yields, the Fed funds rate, VIX,
 *     S&P 500, Nasdaq Composite, Dow Jones.
 *   RSS: Federal Reserve press releases (20 items), ECB press (15), Bank of
 *     England news (50), US EIA press (11) and Today in Energy (16).
 *   The Fed's own FOMC meeting calendar page.
 *
 *   REFUSED, and therefore not used: OPEC press (HTTP 403), IMF news (403). Bank
 *   of Japan answered 200 with no items after 16 seconds. PIB's RSS answered in
 *   Hindi with no publication time, and a row with no time cannot be placed in a
 *   window, so it is not read here.
 *
 * WHAT IT IS NOT
 *
 *   NOT LIVE. FRED publishes DAILY CLOSES, typically one business day behind, and
 *   some series (USD/INR, the dollar index) a week behind. Every value carries its
 *   own observation date and its lag in days, and nothing here calls it a price.
 *   A world tile saying "Brent 130.80" without "close of 2026-09-15" would be the
 *   invented-freshness defect this repository keeps finding.
 *
 *   NOT A SIGNAL. These rows feed lane 7's transmission-channel reading (fo-rules)
 *   with the measured size of the driver. No series is turned into a direction.
 *
 * Each fetcher inherits primary-feeds' `Feed` contract: single-flight, a minimum
 * gap, `ok:false` never rendered as an empty day, and "never called" kept apart
 * from "working".
 */

const path = require('path');
const { Feed, parseRss, parseRssDate } = require('./primary-feeds');
const rules = require('./fo-rules');

const DAY = 86400000;

const FRED_SERIES = Object.freeze([
  { id: 'DCOILBRENTEU', name: 'Brent crude', unit: '$/bbl', channel: 'CRUDE' },
  { id: 'DCOILWTICO', name: 'WTI crude', unit: '$/bbl', channel: 'CRUDE' },
  { id: 'DHHNGSP', name: 'Henry Hub natural gas', unit: '$/MMBtu', channel: 'GAS' },
  { id: 'DTWEXBGS', name: 'US dollar index (broad)', unit: 'index', channel: 'USD_INR' },
  { id: 'DEXINUS', name: 'USD/INR', unit: '₹ per $', channel: 'USD_INR' },
  { id: 'DGS10', name: 'US 10-year Treasury yield', unit: '%', channel: 'US_RATES' },
  { id: 'DGS2', name: 'US 2-year Treasury yield', unit: '%', channel: 'US_RATES' },
  { id: 'DFF', name: 'Fed funds effective rate', unit: '%', channel: 'US_RATES' },
  { id: 'VIXCLS', name: 'CBOE VIX', unit: 'index', channel: 'RISK' },
  { id: 'SP500', name: 'S&P 500', unit: 'index', channel: 'RISK' },
  { id: 'NASDAQCOM', name: 'Nasdaq Composite', unit: 'index', channel: 'RISK' },
  { id: 'DJIA', name: 'Dow Jones Industrial Average', unit: 'index', channel: 'RISK' },
]);

const MACRO_RSS = Object.freeze([
  { key: 'fed', source: 'FED', name: 'Federal Reserve press releases', group: 'centralBanks',
    url: 'https://www.federalreserve.gov/feeds/press_all.xml' },
  { key: 'ecb', source: 'ECB', name: 'European Central Bank press', group: 'centralBanks',
    url: 'https://www.ecb.europa.eu/rss/press.html' },
  { key: 'boe', source: 'BOE', name: 'Bank of England news', group: 'centralBanks',
    url: 'https://www.bankofengland.co.uk/rss/news' },
  { key: 'eia-press', source: 'EIA', name: 'US EIA press releases', group: 'energy',
    url: 'https://www.eia.gov/rss/press_rss.xml' },
  { key: 'eia-tie', source: 'EIA', name: 'US EIA Today in Energy', group: 'energy',
    url: 'https://www.eia.gov/rss/todayinenergy.xml' },
]);

const FOMC_URL = 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm';

const istDay = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);

/* ── FRED ────────────────────────────────────────────────────────────────── */

/**
 * fredgraph.csv → observations. FRED writes a missing day as "." (holidays) and
 * that is kept OUT, not coerced to 0 — a zero Brent is a crash, a "." is a closed
 * market.
 */
function parseFredCsv(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^(\d{4}-\d{2}-\d{2}),(.*)$/.exec(line.trim());
    if (!m) continue;
    const raw = m[2].trim();
    if (raw === '' || raw === '.') continue;
    const v = Number(raw);
    if (Number.isFinite(v)) out.push({ date: m[1], value: v });
  }
  return out;
}

/** The latest observation, the one before it, and the change — each null when absent. */
function latestOf(series, obs, now = Date.now()) {
  const last = obs.length ? obs[obs.length - 1] : null;
  const prev = obs.length > 1 ? obs[obs.length - 2] : null;
  const change = last && prev ? +(last.value - prev.value).toFixed(4) : null;
  const changePct = last && prev && prev.value !== 0 ? +(((last.value - prev.value) / Math.abs(prev.value)) * 100).toFixed(2) : null;
  const lagDays = last ? Math.round((Date.parse(`${istDay(now)}T00:00:00Z`) - Date.parse(`${last.date}T00:00:00Z`)) / DAY) : null;
  return { ...series, date: last ? last.date : null, value: last ? last.value : null,
           prevDate: prev ? prev.date : null, prev: prev ? prev.value : null, change, changePct, lagDays,
           url: `https://fred.stlouisfed.org/series/${series.id}` };
}

class FredFeed extends Feed {
  constructor(opts = {}) {
    super('FRED daily series (St. Louis Fed)', { minGapMs: 60 * 60000, ...opts });
    this.series = opts.series || FRED_SERIES;
    this.lookbackDays = opts.lookbackDays || 40;
    this.concurrency = opts.concurrency || 4;
  }
  async _fetch() {
    const cosd = istDay(Date.now() - this.lookbackDays * DAY);
    const rows = []; const errs = [];
    const queue = this.series.slice();
    const work = async () => {
      while (queue.length) {
        const s = queue.shift();
        try {
          const r = await this._text(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${s.id}&cosd=${cosd}`, { Accept: 'text/csv,*/*' });
          if (!r.ok) { errs.push(`${s.id} HTTP_${r.status}`); continue; }
          const obs = parseFredCsv(r.txt);
          if (!obs.length) { errs.push(`${s.id} no observations in ${r.txt.length} bytes`); continue; }
          rows.push(latestOf(s, obs));
        } catch (e) { errs.push(`${s.id} ${e.message}`); }
      }
    };
    await Promise.all(Array.from({ length: this.concurrency }, work));
    if (!rows.length) return this.fail('UNREACHABLE', errs.join('; ') || 'no series answered');
    rows.sort((a, b) => this.series.findIndex((x) => x.id === a.id) - this.series.findIndex((x) => x.id === b.id));
    const out = this.done(rows);
    out.failedSeries = errs;
    if (errs.length) this._lastError = `partial: ${errs.join('; ')}`;
    return out;
  }
}

/* ── central banks and energy, RSS ───────────────────────────────────────── */

class MacroRssFeed extends Feed {
  constructor(opts = {}) {
    super('Central bank and energy RSS (Fed, ECB, BoE, EIA)', { minGapMs: 15 * 60000, ...opts });
    this.sources = opts.sources || MACRO_RSS;
    this.bySource = {};
  }
  async _fetch() {
    const rows = []; const errs = [];
    await Promise.all(this.sources.map(async (s) => {
      try {
        const r = await this._text(s.url, { Accept: 'application/rss+xml, application/xml, text/xml, */*' });
        if (!r.ok) { errs.push(`${s.key} HTTP_${r.status}`); this.bySource[s.key] = { ok: false, reason: `HTTP_${r.status}` }; return; }
        const items = parseRss(r.txt);
        if (!items.length && !/<rss|<feed|<rdf/i.test(r.txt)) {
          errs.push(`${s.key} NOT_RSS`); this.bySource[s.key] = { ok: false, reason: 'NOT_RSS' }; return;
        }
        let noTime = 0;
        for (const it of items) {
          const at = parseRssDate(it.pubDate);
          if (at === null) { noTime++; continue; }   // a row that cannot be placed in time is counted, not guessed
          rows.push({ id: `${s.key}:${it.link || it.title}`, key: s.key, source: s.source, group: s.group,
                      title: it.title, url: it.link, at, atRaw: it.pubDate });
        }
        this.bySource[s.key] = { ok: true, items: items.length, noTime, at: Date.now() };
      } catch (e) { errs.push(`${s.key} ${e.message}`); this.bySource[s.key] = { ok: false, reason: e.message }; }
    }));
    if (!rows.length && errs.length) return this.fail('UNREACHABLE', errs.join('; '));
    rows.sort((a, b) => b.at - a.at);
    const out = this.done(rows);
    if (errs.length) this._lastError = `partial: ${errs.join('; ')}`;
    return out;
  }
  /** Is one GROUP (centralBanks / energy) reading, as of its last attempt? */
  groupOk(group) {
    const keys = this.sources.filter((s) => s.group === group).map((s) => s.key);
    const st = keys.map((k) => this.bySource[k]).filter(Boolean);
    return { ok: st.some((x) => x.ok), sources: keys.length, answered: st.filter((x) => x.ok).length,
             reason: st.length ? (st.some((x) => x.ok) ? null : st.map((x) => x.reason).join('; ')) : 'never fetched' };
  }
}

/* ── the FOMC calendar ───────────────────────────────────────────────────── */

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september',
  'october', 'november', 'december'];
const monthIx = (s) => MONTHS.findIndex((m) => m.startsWith(String(s || '').toLowerCase().slice(0, 3)));

/** 14:00 in New York on a date → epoch ms, with New York's own DST rule (Intl, not a guessed offset). */
function newYorkToUtc(y, m, d, hh = 14, mm = 0) {
  const guess = Date.UTC(y, m, d, hh, mm);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(guess));
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const asNy = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'));
  return guess + (guess - asNy);
}

/**
 * The Fed's page: "<h4>2026 FOMC Meetings</h4>" panels, each meeting a
 * fomc-meeting__month ("September", or "Apr/May") and fomc-meeting__date
 * ("15-16*", "30-1"). An asterisk marks a Summary of Economic Projections.
 * The DECISION is the last day; the statement is released at 2:00 pm Eastern.
 */
function parseFomcCalendar(html) {
  const out = [];
  const text = String(html || '');
  const heads = [...text.matchAll(/(\d{4}) FOMC Meetings/g)];
  for (let i = 0; i < heads.length; i++) {
    const year = Number(heads[i][1]);
    const block = text.slice(heads[i].index, i + 1 < heads.length ? heads[i + 1].index : text.length);
    const re = /fomc-meeting__month[^>]*>\s*<strong>([^<]+)<\/strong>[\s\S]*?fomc-meeting__date[^>]*>([^<]+)</g;
    let m;
    while ((m = re.exec(block)) !== null) {
      const monthRaw = m[1].trim(); const dateRaw = m[2].trim();
      const sep = /\*/.test(dateRaw);
      const days = dateRaw.replace(/[^\d-]/g, '').split('-').map(Number).filter(Number.isFinite);
      if (!days.length) continue;
      const months = monthRaw.split('/');
      const lastMonth = monthIx(months[months.length - 1]);
      if (lastMonth < 0) continue;
      const lastDay = days[days.length - 1];
      const statementUtc = newYorkToUtc(year, lastMonth, lastDay, 14, 0);
      out.push({ year, label: `${monthRaw} ${dateRaw.replace('*', '')}`, sep,
                 decisionDate: `${year}-${String(lastMonth + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
                 statementUtc: new Date(statementUtc).toISOString(),
                 statementIst: new Date(statementUtc + 330 * 60000).toISOString().replace('T', ' ').slice(0, 16) + ' IST' });
    }
  }
  /* The page does not list years in order (2026 before 2027 before 2021...), so
     "the last meeting" read in page order was December 2021. Time order, always. */
  return out.sort((a, b) => Date.parse(a.statementUtc) - Date.parse(b.statementUtc));
}

class FomcCalendarFeed extends Feed {
  constructor(opts = {}) { super('Federal Reserve FOMC meeting calendar', { minGapMs: 12 * 3600000, ...opts }); this.url = opts.url || FOMC_URL; }
  async _fetch() {
    const r = await this._text(this.url, { Accept: 'text/html,*/*' });
    if (!r.ok) return this.fail('HTTP_' + r.status, 'the Fed refused the calendar page');
    const rows = parseFomcCalendar(r.txt);
    if (!rows.length) return this.fail('LAYOUT_CHANGED', `${r.txt.length} bytes, no meeting parsed — the page layout changed; nothing is guessed`);
    return this.done(rows);
  }
}

/* ── the whole ───────────────────────────────────────────────────────────── */

class WorldData {
  constructor(opts = {}) {
    const f = opts.fetch ? { fetch: opts.fetch } : {};
    this.fred = opts.fred || new FredFeed(f);
    this.rss = opts.rss || new MacroRssFeed(f);
    this.fomc = opts.fomc || new FomcCalendarFeed(f);
    this.dir = opts.dir || process.env.WORLD_DATA_DIR || path.join(__dirname, 'data', 'world');
    this.persist = opts.persist !== false;
    this.maxAgeH = opts.maxAgeH || 72;
    this._snap = null;
    this._lastRefresh = null;
  }

  /** Fetch whatever is due (each feed enforces its own gap). Never throws. */
  async refresh({ force = false } = {}) {
    const [fred, rss, fomc] = await Promise.all([
      this.fred.fetch({ force }).catch((e) => ({ ok: false, reason: 'THREW', detail: e.message, rows: [] })),
      this.rss.fetch({ force }).catch((e) => ({ ok: false, reason: 'THREW', detail: e.message, rows: [] })),
      this.fomc.fetch({ force }).catch((e) => ({ ok: false, reason: 'THREW', detail: e.message, rows: [] })),
    ]);
    this._lastRefresh = { at: new Date().toISOString(),
      fred: { ok: fred.ok, reason: fred.reason || null, cached: !!fred.cached, rows: fred.rows.length },
      rss: { ok: rss.ok, reason: rss.reason || null, cached: !!rss.cached, rows: rss.rows.length },
      fomc: { ok: fomc.ok, reason: fomc.reason || null, cached: !!fomc.cached, rows: fomc.rows.length } };
    this._snap = this._build(Date.now());
    if (this.persist && (!fred.cached || !rss.cached)) this._save();
    return this._snap;
  }

  _rows(feed) { return feed._last && feed._last.ok ? feed._last.rows : []; }

  _build(now) {
    const series = this._rows(this.fred);
    const ctx = { world: { series } };
    const cut = now - this.maxAgeH * 3600000;
    const items = this._rows(this.rss).filter((r) => r.at >= cut).map((r) => {
      const ev = { title: `${r.source} — ${r.title}` };
      const reading = rules.read('global-macro', ev, ctx);
      return { ...r, reading };
    });
    const meetings = this._rows(this.fomc);
    const upcoming = meetings.filter((x) => Date.parse(x.statementUtc) >= now - 6 * 3600000);
    const last = meetings.filter((x) => Date.parse(x.statementUtc) < now).slice(-1)[0] || null;
    return {
      at: new Date(now).toISOString(),
      grade: 'MEASURED — official sources; FRED values are DAILY CLOSES with their own dates, not live prices',
      series,
      items,
      fomc: { next: upcoming[0] || null, last, upcoming: upcoming.slice(0, 4) },
      status: this.status(now),
    };
  }

  snapshot() { return this._snap || this._build(Date.now()); }

  /** Lane-7 events: macro items whose title names a transmission channel. The rest are counted. */
  events(now = Date.now()) {
    const snap = this._snap || this._build(now);
    const events = []; const skipped = {};
    for (const it of snap.items) {
      const r = it.reading;
      if (!r || r.answer === 'NO_CHANNEL') { skipped.NO_CHANNEL = (skipped.NO_CHANNEL || 0) + 1; continue; }
      events.push({
        id: `world:${it.id}`, title: `${it.source} — ${it.title}`, url: it.url, source: it.source,
        sourceName: it.source, ts: it.at, eventType: 'MACRO', eventWeight: 0, stocks: [], sectors: [],
        tier: 'A1', tierNote: `${it.source} document, not a media report`, laneHint: 'global-macro',
      });
    }
    return { events, skipped };
  }

  /**
   * Per lane-source health, in fo-lanes' vocabulary. OK means the LAST attempt
   * succeeded and it is not older than three of that feed's own gaps.
   */
  health(now = Date.now()) {
    const fresh = (feed) => {
      const s = feed.status();
      if (!s.lastAttemptAt) return { ok: false, reason: 'never fetched in this process', lastOkAt: null };
      const lastOk = s.lastOkAt || 0;
      if (lastOk < s.lastAttemptAt - 1000) return { ok: false, reason: s.lastError || 'last attempt failed', lastOkAt: lastOk || null };
      if (now - lastOk > 3 * feed.minGapMs) return { ok: false, reason: `stale — last success ${Math.round((now - lastOk) / 60000)} min ago`, lastOkAt: lastOk };
      return { ok: true, reason: null, lastOkAt: lastOk };
    };
    const rss = fresh(this.rss);
    const group = (g) => { const x = this.rss.groupOk(g); return rss.ok ? { ...rss, ok: x.ok, reason: x.reason } : rss; };
    return { fred: fresh(this.fred), centralBanks: group('centralBanks'), energy: group('energy'), fomc: fresh(this.fomc) };
  }

  status(now = Date.now()) {
    return { lastRefresh: this._lastRefresh, fred: this.fred.status(), rss: { ...this.rss.status(), bySource: this.rss.bySource },
             fomc: this.fomc.status(), health: this.health(now) };
  }

  _save() {
    try {
      const snap = this._snap; if (!snap) return;
      const file = path.join(this.dir, `world-${istDay(Date.now())}.json`);
      require('fs').mkdirSync(this.dir, { recursive: true });
      require('./safe-write').writeJsonSync(file, { ...snap, status: undefined });
    } catch (e) { this._saveError = e.message; }
  }
}

module.exports = { WorldData, FredFeed, MacroRssFeed, FomcCalendarFeed, FRED_SERIES, MACRO_RSS,
                   parseFredCsv, latestOf, parseFomcCalendar, newYorkToUtc };
