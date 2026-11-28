'use strict';
/**
 * nse-announcements — Reg-30 corporate filings, straight from the exchange.
 *
 * WHY THIS EXISTS
 *
 * Every one of the ten F&O lanes reads only Tier-B media. Measured 2026-09-11:
 * 21,820 news items over 60 days from exactly five sources — Economic Times,
 * Business Standard, Livemint, ET Economy, Moneycontrol. Not one primary source.
 *
 * Lane 1 says so in its own words, in fo-lanes.js:
 *
 *   "NSE/BSE corporate announcements (Reg-30 filings). Without them this is
 *    discovery, not confirmation, and a large order reported nowhere in the
 *    media is invisible."
 *
 * This module is that source. [VERIFIED 2026-09-11] the endpoint answered
 * HTTP 200 with 20 filings across 11 symbols, including
 * `3IINFOLTD — Bagging/Receiving of orders/contracts` — precisely the order win
 * the lane said would otherwise be invisible.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *
 * It does not classify, score or rank. It fetches, normalises and says how fresh
 * the answer is. The lanes already own classification, and a fetcher that also
 * judges is a fetcher whose failures look like opinions.
 *
 * THE ONE RULE
 *
 * An empty result and a failed fetch are DIFFERENT ANSWERS and are never merged.
 * `ok:false` means we could not look. `ok:true, rows:[]` means we looked and the
 * exchange had nothing. A monitor that renders those the same way is the defect
 * this whole feature was built to avoid.
 */

const PAGE = 'https://www.nseindia.com/companies-listing/corporate-filings-announcements';
const API = 'https://www.nseindia.com/api/corporate-announcements?index=equities';

const H = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
    + '(KHTML, like Gecko) Chrome/124 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
};

const TIMEOUT_MS = Number(process.env.NSE_ANN_TIMEOUT_MS || 25000);
/* The exchange is a public service and this runs on a timer. One call a minute
   is already generous for a feed that updates in minutes. */
const MIN_GAP_MS = Number(process.env.NSE_ANN_MIN_GAP_MS || 60000);
/* T168 (2026-10-13): after a FAILED fetch, no new fetch for this long. Measured that day: 13 of 27 fetches
   failed, and a failure never moved _lastAt, so every later call started another hanging fetch. */
const FAIL_GAP_MS = Number(process.env.NSE_ANN_FAIL_GAP_MS || 60000);

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/* "11-Sep-2026 01:30:12" — the only format this endpoint uses. Anything else
   returns null rather than a guess: a wrong timestamp on a catalyst is worse
   than no timestamp, because freshness is what makes a filing actionable. */
const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
function parseAt(s) {
  const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const mon = MON[m[2][0].toUpperCase() + m[2].slice(1, 3).toLowerCase()];
  if (mon === undefined) return null;
  /* The exchange publishes in IST and stamps no zone. Treating it as UTC would
     shift every filing by 5h30m and make this morning's news look like last
     night's. */
  const utc = Date.UTC(+m[3], mon, +m[1], +m[4], +m[5], +m[6]) - (5.5 * 3600 * 1000);
  return Number.isFinite(utc) ? utc : null;
}

class NseAnnouncements {
  constructor(opts = {}) {
    this.page = opts.page || PAGE;
    this.api = opts.api || API;
    this.fetchImpl = opts.fetch || globalThis.fetch;
    this.minGapMs = num(opts.minGapMs) ?? MIN_GAP_MS;
    this.failGapMs = num(opts.failGapMs) ?? FAIL_GAP_MS;
    this._cookie = '';
    this._last = null;          // last successful result
    this._lastAt = 0;
    this._lastFailAt = 0;       // T168: last FAILED fetch (the back-off runs from here)
    this._lastError = null;
    this._stats = { calls: 0, ok: 0, failed: 0, coalesced: 0, rows: 0, backedOff: 0, background: 0 };
    this._inflight = null;
  }

  /** What the panel is told. Never claims freshness it does not have. */
  status() {
    return {
      source: 'NSE corporate announcements (Reg-30 filings)',
      tier: 'PRIMARY',
      works: this._stats.ok > 0,
      lastOkAt: this._lastAt || null,
      ageMs: this._lastAt ? Date.now() - this._lastAt : null,
      rowsLastTime: this._last ? this._last.rows.length : null,
      lastError: this._lastError,
      inFlight: !!this._inflight,
      backoffUntil: this._backoffUntil(),
      stats: { ...this._stats },
      note: this._stats.ok === 0 && this._stats.calls === 0
        ? 'never called in this process — present is not working'
        : null,
    };
  }

  /** The last SUCCESSFUL read, as it was, or null. T40: a page route that cannot wait for
      the exchange shows this with its age instead of nothing. Never a fabricated row. */
  lastGood() {
    return this._last ? { rows: this._last.rows, at: this._last.at } : null;
  }

  async _cookies() {
    const r = await this.fetchImpl(this.page, {
      headers: { ...H, Accept: 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const set = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
    this._cookie = set.map((c) => String(c).split(';')[0]).join('; ');
    return this._cookie;
  }

  /**
   * Fetch the current filings.
   * @returns {{ok:boolean, rows:Array, at:number|null, reason:string|null, detail:string|null, cached:boolean}}
   */
  async fetch({ force = false, wait = true } = {}) {
    /* Single-flight. Two lanes asking at once must not become two calls on a
       public exchange endpoint. */
    if (this._inflight) {
      this._stats.coalesced++;
      /* T168: a PAGE (wait:false) must not wait on the exchange while a last good read exists —
         it is told IN_FLIGHT at once and shows that read with its age. With nothing better to
         show it still waits (the route's own deadline then says SLOW_SOURCE). */
      if (!wait && this._last) {
        return { ok: false, rows: [], at: null, reason: 'IN_FLIGHT', inFlight: true, cached: false,
          detail: 'an exchange fetch is in flight. This is NOT an empty day.' };
      }
      return this._inflight;
    }

    const now = Date.now();
    const since = now - this._lastAt;
    if (!force && this._last && since < this.minGapMs) {
      this._stats.coalesced++;
      return { ...this._last, cached: true, ageMs: since };
    }

    /* T168: back off after a failure — `force` (someone explicitly asked) bypasses it. */
    const until = force ? null : this._backoffUntil(now);
    if (until) {
      this._stats.backedOff++;
      return { ok: false, rows: [], at: null, reason: 'BACKOFF', backoff: true, retryInMs: until - now, cached: false,
        detail: `the last exchange fetch failed ${Math.round((now - this._lastFailAt) / 1000)}s ago (${this._lastError}); `
          + `no new fetch for ${Math.ceil((until - now) / 1000)}s. This is NOT an empty day.` };
    }

    this._inflight = this._fetchNow().finally(() => { this._inflight = null; });
    /* T168 §4 (2026-10-15): the page call that STARTS a refresh does not wait on it either when a last
       good read exists — the refresh runs on, the next call gets it. `force` (asked explicitly) still waits. */
    if (!wait && !force && this._last) {
      this._stats.background++;
      return { ok: false, rows: [], at: null, reason: 'REFRESHING', inFlight: true, cached: false,
        detail: 'a refresh of the exchange read has just started. This is NOT an empty day.' };
    }
    return this._inflight;
  }

  /** T168: epoch ms until which no new fetch starts (the last fetch failed, after the last success), or null */
  _backoffUntil(now = Date.now()) {
    return this._lastFailAt > this._lastAt && now - this._lastFailAt < this.failGapMs ? this._lastFailAt + this.failGapMs : null;
  }

  async _fetchNow() {
    this._stats.calls++;
    const fail = (reason, detail) => {
      this._stats.failed++;
      this._lastFailAt = Date.now();
      this._lastError = `${reason}: ${detail}`;
      /* DROP THE SESSION COOKIE ON EVERY FAILURE, not only on 401/403.
       *
       * Measured 2026-09-14: after the bot restarted, this instance failed 3 of
       * 5 calls with "operation aborted due to timeout", while the SAME endpoint
       * probed from a fresh process answered in 528 ms with 20 rows. NSE does
       * not always refuse a stale session with 401 — it can simply hang. The
       * refresh used to fire only on 401/403, so a hang kept the stale cookie and
       * every later call reused it and hung again: a source that had worked once
       * went permanently silent while reporting `works: true`.
       *
       * Clearing it costs one extra page request on the next call. Keeping it
       * cost the feed. */
      this._cookie = '';
      /* NOT an empty list. A caller that reads `rows` without reading `ok` would
         otherwise conclude the exchange published nothing today. */
      return { ok: false, rows: [], at: null, reason, detail, cached: false };
    };

    try {
      if (!this._cookie) await this._cookies();
      let r = await this.fetchImpl(this.api, {
        headers: { ...H, Referer: this.page, ...(this._cookie ? { Cookie: this._cookie } : {}) },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });

      /* The session cookie expires. One retry with a fresh one, then give up —
         a retry loop against an exchange is how an IP gets blocked. */
      if (r.status === 401 || r.status === 403) {
        await this._cookies();
        r = await this.fetchImpl(this.api, {
          headers: { ...H, Referer: this.page, Cookie: this._cookie },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      }

      if (!r.ok) return fail('HTTP_' + r.status, `the exchange refused the request (${r.status})`);

      const txt = await r.text();
      let raw;
      try { raw = JSON.parse(txt); }
      catch (e) {
        /* The message is kept: a 200 carrying an interstitial and a 200
           carrying malformed JSON fail the same way but for different reasons. */
        return fail('NOT_JSON',
          `${txt.length} bytes that are not JSON (${e.message}) — usually an interstitial, not an empty day`);
      }
      if (!Array.isArray(raw)) {
        return fail('UNEXPECTED_SHAPE', `expected an array, got ${typeof raw}`);
      }

      const rows = raw.map((a) => this._normalise(a)).filter(Boolean);
      this._stats.ok++;
      this._stats.rows += rows.length;
      this._lastError = null;
      this._lastAt = Date.now();
      this._last = { ok: true, rows, at: this._lastAt, reason: null, detail: null, cached: false };
      return this._last;
    } catch (e) {
      return fail('UNREACHABLE', e.message);
    }
  }

  _normalise(a) {
    if (!a || typeof a !== 'object') return null;
    const symbol = String(a.symbol || '').trim().toUpperCase();
    if (!symbol) return null;
    const at = parseAt(a.an_dt);
    return {
      symbol,
      company: String(a.sm_name || '').trim() || null,
      isin: String(a.sm_isin || '').trim() || null,
      industry: String(a.smIndustry || '').trim() || null,
      /* `desc` is the exchange's own category — "Bagging/Receiving of
         orders/contracts", "ESOP/ESOS/ESPS", "Shareholders meeting". It is the
         single most useful field here and it is the exchange's word, not ours. */
      category: String(a.desc || '').trim() || null,
      text: String(a.attchmntText || '').trim() || null,
      attachment: String(a.attchmntFile || '').trim() || null,
      at,                       // epoch ms, or null — never a guessed time
      atRaw: String(a.an_dt || '').trim() || null,
      seq: a.seq_id ?? null,
    };
  }
}

module.exports = { NseAnnouncements, parseAt, API, PAGE };
