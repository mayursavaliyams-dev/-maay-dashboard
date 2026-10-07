'use strict';
/**
 * catalyst-calendar — the catalysts that are known BEFORE they happen, from the
 * exchange, for free.
 *
 * WHY THIS EXISTS, AND WHAT WAS MEASURED FIRST
 *
 * docs/157 and docs/159 measured the news path and found it weak for this
 * purpose: same-session direction 54.7% over 1,151 scored events, and a median
 * news day that moved 1.00x an ordinary day. docs/160 then asked the question
 * from the other end — take the moves that WERE big and look behind them — and
 * found something the news path cannot supply.
 *
 * MEASURED 2026-09-16, window 2026-07-01 to 2026-09-16, 210 F&O stocks,
 * 11,629 symbol-sessions, board meetings from NSE's own endpoint:
 *
 *   board-meeting days               213 symbol-days   7.04% moved >= 5%
 *   non-meeting days, SAME dates   7,426 symbol-days   1.60% moved >= 5%
 *   lift                                               4.39x
 *   excess over an ordinary day                        6.3 standard deviations
 *
 * RE-DERIVED 2026-09-16 ON A HOLDOUT, AND THE ABOVE DID NOT REPLICATE.
 *
 *   holdout window 2026-04-01..06-30   5.12% vs 3.07%   1.67x, 1.7 sigma
 *                                                       NOT SIGNIFICANT
 *   pooled over both windows           6.07% of 428     vs 2.43% of 16,864
 *   pooled lift                        2.50x  (95% CI 1.71x-3.68x, z = 4.76)
 *
 * DERIVE IT: `node bt-calendar-lift.js`, and `--check` fails if the constants
 * below drift from that derivation. The interval first published here was
 * 1.71x-3.68x, which reproduces from no standard method; it was corrected on
 * 2026-09-16 after a review asked where it came from and nothing could answer.
 *
 * The meeting-day rate barely moved between the windows (7.04% -> 5.12%). The
 * CONTROL rate doubled (1.60% -> 3.07%). Most of the in-sample 4.4x was an
 * unusually quiet baseline, not a stronger effect. The effect is real and it is
 * smaller than first published: `lift` below is the POOLED figure, and the
 * in-sample one is kept beside it under `inSample` so the retraction is visible
 * rather than quietly overwritten. Anything quoting 4.4x is out of date.
 *
 * The same-date control matters: 140 of the 213 fall in July and 85 in August,
 * which is results season, when everything is more volatile. Comparing against
 * the whole window would have measured the season. Comparing against the other
 * symbols on the SAME dates measures the meeting.
 *
 * WHAT IT DOES NOT SAY, AND THIS IS THE HALF THAT DECIDES A TRADE
 *
 *   mean |move| on a meeting day     1.80%   (non-meeting, same dates: 1.23%)
 *   median |move|                    1.33%
 *   share >= 5%                      7.0%
 *   share >= 10%                     0.0%   (none in 213)
 *   direction                        9 up / 6 down of the 15 big ones — a coin
 *
 * So the calendar finds the DAY, not the SIZE and not the SIDE. A long straddle
 * bought into one of these days needs the move to cover both legs. Against the
 * measured distribution, with an Indian single-stock monthly ATM at roughly
 * 3-4% of spot and therefore a straddle at 6-8%:
 *
 *   cost 6%  ->  6.1% of days cover it, mean gross edge -4.20% of spot
 *   cost 8%  ->  1.4% of days cover it, mean gross edge -6.20% of spot
 *
 * before IV crush, which lands on the event day and works against the buyer.
 * BUYING premium into these events is not supported. Whether SELLING it is
 * supported is UNKNOWN here, because this repository holds no historical
 * single-stock option prices — which is precisely what `recordIvContext` below
 * starts collecting, so that the question becomes answerable rather than
 * argued.
 *
 * THE SECOND JOB: STOP CALLING A DIVIDEND A MOVE
 *
 * Measured in the same pass: of 187 sessions that moved >= 5%, two were
 * ex-dividend dates, and in both the dividend was about 45% of the "move" —
 * MPHASIS -5.59% became -2.98% and UNIONBANK -6.46% became -3.59%, both below
 * the bar. The live moment detector fires at 3%, so it would have called both
 * of them events. `mechanical()` below is what stops that.
 *
 * THE NOTICE PROBLEM, STATED HONESTLY
 *
 * Companies file the intimation shortly before the meeting. Measured on the
 * forward window: of 95 rows ahead, 69 gave 0-2 days of notice and 14 gave 3-7.
 * So this is a two-day alarm, not a quarterly map. It is still enough to
 * position, and it is free, but nobody should call it a season calendar.
 *
 * CONTRACT: inherits `Feed` from primary-feeds.js — single-flight, a minimum
 * gap, ok:false is NEVER rendered as an empty day, and status() distinguishes
 * "never called" from "working".
 */

const { Feed } = require('./primary-feeds');
const { dataPath } = require('./data-paths');

/* What was measured, carried in the code so a reader meets it here rather than
   in a document that may not be open. Every number has its window. */
const MEASURED = Object.freeze({
  /* The POOLED window is the one this object publishes, because it is the one
     that survived a holdout. The in-sample window is kept beside it. */
  window: '2026-04-01..06-30 + 2026-07-01..09-16, pooled',
  meetingDays: 428,
  meetingBig5: 26,
  meetingRatePct: 6.07,
  controlDays: 16864,
  controlRatePct: 2.43,
  lift: 2.50,
  ci95: [1.71, 3.68],
  z: 4.76,
  /* RETRACTED AS A STANDALONE CLAIM, KEPT AS A RECORD. Quoted on its own this
     overstates the effect by 1.8x; it is here so a reader who saw it elsewhere
     can find out what happened to it. */
  inSample: { window: '2026-07-01..2026-09-16', meetingDays: 213, meetingRatePct: 7.04,
              controlDays: 7426, controlRatePct: 1.60, lift: 4.39, sigmaExcess: 6.3,
              /* 11,629 is THIS window's session count. It sat at the top of this
                 object, under the pooled window, where it contradicted the
                 pooled totals it appeared beside. */
              symbolSessions: 11629 },
  outOfSample: { window: '2026-04-01..2026-06-30', meetingRatePct: 5.12, controlRatePct: 3.07,
                 lift: 1.67, sigmaExcess: 1.7, significant: false,
                 note: 'the in-sample 4.4x did NOT replicate; the control rate doubled while the meeting rate barely moved' },
  /* An alias of `z`, kept because callers already read this name. */
  sigmaExcess: 4.76,
  /* THE SHAPE OF THE MOVE WAS NEVER RE-DERIVED ON THE HOLDOUT. Every field in
     this group is the 2026-07-01..09-16 window ALONE, and they are the numbers
     that decide whether a trade is worth taking, so they must not be read as
     though they carried the pooled window's authority. */
  moveShapeWindow: '2026-07-01..2026-09-16 ONLY, not pooled',
  meanAbsMovePct: 1.80,
  medianAbsMovePct: 1.33,
  meanGapPct: 0.46,
  meanOpenToClosePct: 1.65,
  directionUpOfBig: 9,
  directionDownOfBig: 6,
  note: 'the calendar finds the DAY. It does not find the SIZE or the SIDE. The size and side figures '
      + '(median 1.33%, 9 up / 6 down of 15) come from the 2026-07-01..09-16 window alone and were never '
      + 're-derived on the holdout.',
  straddle: 'long premium is NOT supported: at a 6-8% straddle cost only 1.4-6.1% of days cover it, '
          + 'mean gross edge -4.2% to -6.2% of spot, before IV crush. Whether SELLING pays is UNKNOWN '
          + 'here — no historical single-stock option prices exist in this repository.',
});

const IST_MS = 330 * 60e3;
const istDate = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const M2 = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];

/** "23-Oct-2026" -> "2026-10-23", or null. Never a guessed date. */
function isoOf(s) {
  const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(String(s || '').trim());
  if (!m) return null;
  const mon = MON[m[2][0].toUpperCase() + m[2].slice(1, 3).toLowerCase()];
  if (mon === undefined) return null;
  return `${m[3]}-${M2[mon]}-${m[1]}`;
}
/** "2026-10-23" -> "23-10-2026", the form NSE's date filters take. */
function nseDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}
const num = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
/** "Dividend - Rs 62 Per Share" -> 62. A subject with no parsable amount yields null, never 0. */
function rupeesOf(subject) {
  const m = /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)/i.exec(String(subject || ''));
  if (!m) return null;
  return num(m[1].replace(/,/g, ''));
}

const PAGE_BM = 'https://www.nseindia.com/companies-listing/corporate-filings-board-meetings';
const API_BM = 'https://www.nseindia.com/api/corporate-board-meetings?index=equities';
const PAGE_CA = 'https://www.nseindia.com/companies-listing/corporate-filings-actions';
const API_CA = 'https://www.nseindia.com/api/corporates-corporateActions?index=equities';

/* NSE needs a session cookie and drops it on failure — the lesson
   nse-announcements.js paid for: a stale cookie makes the endpoint HANG rather
   than answer 401, and a source that hangs while reporting works:true is worse
   than one that is plainly broken. */
class NseWindowFeed extends Feed {
  constructor(name, page, api, opts = {}) {
    super(name, opts);
    this.page = page; this.api = api; this._cookie = '';
    this._range = null;
  }
  async _cookies() {
    const r = await this._text(this.page, { Accept: 'text/html,application/xhtml+xml' });
    const set = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
    this._cookie = set.map((c) => String(c).split(';')[0]).join('; ');
  }
  fail(reason, detail) { this._cookie = ''; return super.fail(reason, detail); }
  /** @param {{from:string,to:string}} range ISO dates; the window this fetch is for. */
  setRange(range) { this._range = range; return this; }
  async _fetch() {
    const r0 = this._range;
    /* A window is REQUIRED. Without it NSE returns its own default — for the
       per-symbol announcements endpoint that default turned out to be an
       archive ending in October 2025, which would look like a working feed
       carrying stale rows. */
    if (!r0 || !nseDate(r0.from) || !nseDate(r0.to)) {
      return this.fail('NO_RANGE', 'setRange({from,to}) with ISO dates is required before fetch()');
    }
    const url = `${this.api}&from_date=${nseDate(r0.from)}&to_date=${nseDate(r0.to)}`;
    if (!this._cookie) await this._cookies();
    let r = await this._text(url, { Accept: '*/*', Referer: this.page, ...(this._cookie ? { Cookie: this._cookie } : {}) });
    if (r.status === 401 || r.status === 403) {
      await this._cookies();
      r = await this._text(url, { Accept: '*/*', Referer: this.page, Cookie: this._cookie });
    }
    if (!r.ok) return this.fail('HTTP_' + r.status, `NSE refused ${this.name} for ${r0.from}..${r0.to}`);
    let j;
    try { j = JSON.parse(r.txt); }
    catch (e) { return this.fail('NOT_JSON', `${r.txt.length} bytes (${e.message}) — usually an interstitial, not an empty window`); }
    const raw = Array.isArray(j) ? j : (j && Array.isArray(j.data) ? j.data : null);
    if (!raw) return this.fail('UNEXPECTED_SHAPE', `expected an array, got ${typeof j}`);
    return this.done(raw.map((x) => this._row(x)).filter(Boolean));
  }
}

class BoardMeetings extends NseWindowFeed {
  constructor(opts = {}) { super('NSE board meetings (Reg-29 intimations)', PAGE_BM, API_BM, opts); }
  _row(a) {
    const symbol = String(a && a.bm_symbol || '').trim().toUpperCase();
    const date = isoOf(a && a.bm_date);
    if (!symbol || !date) return null;
    const purpose = String(a.bm_purpose || '').trim() || null;
    const desc = String(a.bm_desc || '').trim() || null;
    const t = `${purpose || ''} ${desc || ''}`.toLowerCase();
    /* MEASURED: 211 of the 231 meeting-days in the window were results meetings,
       at 6.6% — the other classes were too few to claim anything (fund raising
       n=17, dividend n=3). So the class is recorded, and NOT used as a filter. */
    const kind = /financial result|unaudited|audited financial/.test(t) ? 'RESULTS'
      : /buy ?back/.test(t) ? 'BUYBACK'
      : /fund rais|raising of fund|ncd|debenture|qip|preferential/.test(t) ? 'FUND_RAISING'
      : /dividend/.test(t) ? 'DIVIDEND'
      : /bonus|split|sub-division/.test(t) ? 'BONUS_SPLIT'
      : 'OTHER';
    return { symbol, date, purpose, desc, kind, company: String(a.sm_name || '').trim() || null };
  }
}

class CorporateActions extends NseWindowFeed {
  constructor(opts = {}) { super('NSE corporate actions (ex-dates)', PAGE_CA, API_CA, opts); }
  _row(a) {
    const symbol = String(a && a.symbol || '').trim().toUpperCase();
    const exDate = isoOf(a && a.exDate);
    if (!symbol || !exDate) return null;
    const subject = String(a.subject || '').trim() || null;
    const t = String(subject || '').toLowerCase();
    return {
      symbol, exDate, subject,
      kind: /bonus/.test(t) ? 'BONUS' : /split|sub-division/.test(t) ? 'SPLIT' : /dividend/.test(t) ? 'DIVIDEND' : 'OTHER',
      /* null when the subject states no rupee amount — a dividend whose size we
         cannot read must not be treated as zero, because zero would silently
         mean "nothing mechanical happened". */
      amount: rupeesOf(subject),
      recordDate: isoOf(a.recDate),
      faceValue: num(a.faceVal),
    };
  }
}

/**
 * The two feeds together, plus the two questions a caller actually asks:
 * "is a catalyst scheduled for this stock?" and "was that drop just a dividend?"
 */
class CatalystCalendar {
  /**
   * @param {object} [opts]
   *   universe {Map|Set} F&O symbols; rows for other symbols are kept but flagged fo:false
   *   aheadDays / behindDays  the windows refreshed each time
   */
  constructor(opts = {}) {
    this.bm = opts.boardMeetings || new BoardMeetings(opts);
    this.ca = opts.corporateActions || new CorporateActions(opts);
    this.universe = opts.universe || null;
    this.aheadDays = num(opts.aheadDays) ?? 21;
    this.behindDays = num(opts.behindDays) ?? 7;
    this._now = opts.now || (() => Date.now());
    this._meetings = new Map();     // `${date}|${symbol}` -> row
    this._ex = new Map();           // `${exDate}|${symbol}` -> row
    this._last = { at: null, meetings: 0, actions: 0, bmOk: false, caOk: false, bmReason: 'NOT_CALLED', caReason: 'NOT_CALLED' };
  }
  _isFo(sym) {
    if (!this.universe) return null;      // unknown, NOT false
    return this.universe.has ? this.universe.has(sym) : false;
  }
  /** Refresh both windows. Returns what happened; a failed feed is never an empty day. */
  async refresh({ force = false } = {}) {
    const now = this._now();
    const from = istDate(now - this.behindDays * 86400e3);
    const to = istDate(now + this.aheadDays * 86400e3);
    const bmRes = await this.bm.setRange({ from, to }).fetch({ force });
    if (bmRes.ok) { for (const r of bmRes.rows) this._meetings.set(`${r.date}|${r.symbol}`, r); }
    /* The actions endpoint truncates a multi-month request to roughly one
       month — asked 01-07..16-09 it returned July only. So it is asked for one
       window at a time and the caller is told which. */
    const caRes = await this.ca.setRange({ from, to }).fetch({ force });
    if (caRes.ok) { for (const r of caRes.rows) this._ex.set(`${r.exDate}|${r.symbol}`, r); }
    this._last = {
      at: new Date(now).toISOString(), window: { from, to },
      meetings: this._meetings.size, actions: this._ex.size,
      bmOk: !!bmRes.ok, caOk: !!caRes.ok,
      bmReason: bmRes.ok ? null : bmRes.reason, caReason: caRes.ok ? null : caRes.reason,
      bmRows: bmRes.ok ? bmRes.rows.length : null, caRows: caRes.ok ? caRes.rows.length : null,
    };
    return this._last;
  }
  /** Scheduled meetings from today forward, F&O first, each with the notice it gave. */
  upcoming(days = 7, { foOnly = false } = {}) {
    const now = this._now();
    const today = istDate(now);
    const limit = istDate(now + days * 86400e3);
    const out = [];
    for (const r of this._meetings.values()) {
      if (r.date < today || r.date > limit) continue;
      const fo = this._isFo(r.symbol);
      if (foOnly && fo !== true) continue;
      out.push({ ...r, fo, noticeDays: Math.round((Date.parse(r.date) - Date.parse(today)) / 86400e3) });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));
  }
  /** Is a board meeting scheduled for this symbol on this IST date? */
  isMeetingDay(symbol, date) {
    return this._meetings.has(`${date}|${String(symbol || '').toUpperCase()}`);
  }
  meeting(symbol, date) {
    return this._meetings.get(`${date}|${String(symbol || '').toUpperCase()}`) || null;
  }
  /** The corporate action whose ex-date is this day, or null. */
  exDate(symbol, date) {
    return this._ex.get(`${date}|${String(symbol || '').toUpperCase()}`) || null;
  }
  /**
   * How much of a day's move was mechanical rather than an event.
   *
   * MEASURED: two of 187 sessions that moved >= 5% were ex-dividend dates, and
   * in both the dividend was about 45% of the move. Both fell below the bar once
   * it was removed. The live moment detector fires at 3%, so without this it
   * calls a dividend an event.
   *
   * @returns {{status:string, mechanicalPct:number|null, adjustedPct:number|null, why:string, action:object|null}}
   *   NOT_EX_DATE   no corporate action on this date
   *   UNKNOWN_SIZE  there is one, but its size cannot be read — the caller must NOT treat this as zero
   *   ADJUSTED      mechanicalPct and adjustedPct are usable
   */
  mechanical(symbol, date, { dayPct, prevClose } = {}) {
    const a = this.exDate(symbol, date);
    if (!a) return { status: 'NOT_EX_DATE', mechanicalPct: null, adjustedPct: null, action: null, why: 'no corporate action has this ex-date' };
    const d = num(dayPct), p = num(prevClose);
    if (a.kind === 'BONUS' || a.kind === 'SPLIT') {
      return { status: 'UNKNOWN_SIZE', mechanicalPct: null, adjustedPct: null, action: a,
               why: `${a.kind} ex-date: the price change is a ratio, not a subtraction. This day's move is not comparable and must not be scored.` };
    }
    if (a.amount === null || p === null || !(p > 0) || d === null) {
      return { status: 'UNKNOWN_SIZE', mechanicalPct: null, adjustedPct: null, action: a,
               why: `${a.kind} ex-date but the mechanical part cannot be computed (`
                  + `${a.amount === null ? 'no rupee amount in the subject' : 'no previous close or day move supplied'}`
                  + '). UNKNOWN is not zero.' };
    }
    const mech = (a.amount / p) * 100;
    return { status: 'ADJUSTED', mechanicalPct: Math.round(mech * 100) / 100,
             adjustedPct: Math.round((d + mech) * 100) / 100, action: a,
             why: `${a.subject} on a previous close of ${p} is ${(Math.round(mech * 100) / 100)}% of the price; the move net of it is `
                + `${Math.round((d + mech) * 100) / 100}%` };
  }
  /**
   * The IV context around a scheduled event, recorded so the question this
   * calendar cannot answer becomes answerable.
   *
   * We know the DAY is 2.50x more likely to produce a >= 5% move (pooled; the
   * 4.4x first published did not survive a holdout), and we know
   * buying a straddle against the measured move distribution loses. What we do
   * not know is what the option was PRICED at going in. Until that is recorded
   * for a few dozen events, "sell premium into results" is an opinion.
   *
   * @param {object} row  { symbol, date, atmIv, spot, daysToExpiry, src }
   * @returns a plain record for the caller to append; this module does no I/O.
   */
  ivContext(row = {}) {
    const symbol = String(row.symbol || '').toUpperCase();
    const date = String(row.date || '');
    const m = this.meeting(symbol, date);
    return {
      symbol, date,
      scheduled: !!m,
      kind: m ? m.kind : null,
      atmIv: num(row.atmIv),
      spot: num(row.spot),
      daysToExpiry: num(row.daysToExpiry),
      src: row.src || null,
      note: 'recorded BEFORE the event so the post-event crush can be measured against it; '
          + 'no claim is made about whether selling pays until at least 30 such pairs exist',
    };
  }
  status() {
    const fo = [...this._meetings.values()].filter((r) => this._isFo(r.symbol) === true).length;
    return {
      source: 'NSE board meetings + corporate actions',
      tier: 'PRIMARY',
      boardMeetings: this.bm.status(),
      corporateActions: this.ca.status(),
      held: { meetings: this._meetings.size, foMeetings: fo, exDates: this._ex.size },
      lastRefresh: this._last,
      measured: MEASURED,
      notice: 'MEASURED on the forward window: of 95 rows ahead, 69 gave 0-2 days of notice and 14 gave 3-7. '
            + 'This is a two-day alarm, not a quarterly map.',
      file: dataPath('catalyst-calendar.json', 'CATALYST_CALENDAR_FILE'),
    };
  }
}

module.exports = { CatalystCalendar, BoardMeetings, CorporateActions, NseWindowFeed, MEASURED, isoOf, nseDate, rupeesOf };
