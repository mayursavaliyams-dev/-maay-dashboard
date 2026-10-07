'use strict';
/**
 * fo-watch — the four things docs/164 said the F&O monitor still lacked, in one
 * module the hourly scan calls once:
 *
 *   4. BOARD-MEETING ALERT   one inbox row per F&O meeting, the day before,
 *                            carrying the MEASURED lift (2.50x, not the 4.4x an
 *                            earlier draft quoted) and saying "day only".
 *                            Every alert is also a pre-registered forecast in
 *                            fo-calibration, so the calendar's claim is scored
 *                            forward, out of sample, by the same ledger that
 *                            scores the agents.
 *   5. PRE-EVENT IV CAPTURE  ATM IV, spot, straddle-% and days-to-expiry are
 *                            written BEFORE the event and again AFTER it, one
 *                            line each in data/iv-context.jsonl, so "sell
 *                            premium into results" can stop being an opinion
 *                            once 30 pairs exist.
 *   6. COLLECTION-STOP ALARM a missing weekday archive, or no archive write for
 *                            two hours inside the session, reaches the inbox.
 *                            MEASURED 2026-09-16: five weekdays had no file and
 *                            18 big moves were scored as "no news" on them.
 *   7. READABLE REGISTRY     every source in one table: last attempt, last
 *                            success, error, freshness.
 *
 * And the three success counters the plan named, each of which distinguishes
 * "the measurement exists" from "the target is reached".
 *
 * RULES
 *   - A forecast is registered only BEFORE the meeting day's open. One that is
 *     registered later is not a forecast, and record() refuses it anyway.
 *   - THE ANCHOR IS FETCHED WHEN THE CACHE CANNOT SUPPLY IT. Measured live on
 *     2026-09-16: the cached quote map is empty every evening, because the
 *     sweep that fills it only runs in market hours - and the evening is the
 *     only time a meeting-day forecast can legitimately be registered. The
 *     tick therefore asks an injected fetcher for the few symbols it lacks.
 *     A fetch that fails is still a skip with its reason; no price is invented.
 *   - Each (symbol, date) is alerted once and forecast once; the state file
 *     remembers which. An hourly scan that repeats itself is noise.
 *   - A meeting that disappears from the calendar after it was alerted is
 *     reported as changed, but ONLY when the calendar's last refresh succeeded:
 *     a failed refresh must not read as "every meeting was cancelled".
 *   - No number in this file is a claim about the future. MEASURED is the past.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { dataPath } = require('./data-paths');
const { readJsonSync, writeJsonSync } = require('./safe-write');
const foCalibration = require('./fo-calibration');

const IST_MS = 330 * 60e3;
const istDate = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const istMinutes = (ms) => { const d = new Date(ms + IST_MS); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const isWeekend = (t) => { const dow = new Date(t).getUTCDay(); return dow === 0 || dow === 6; };
const nextWeekday = (d) => { let t = Date.parse(d) + 86400e3; while (isWeekend(t)) t += 86400e3; return new Date(t).toISOString().slice(0, 10); };
const prevWeekday = (d) => { let t = Date.parse(d) - 86400e3; while (isWeekend(t)) t -= 86400e3; return new Date(t).toISOString().slice(0, 10); };
const num = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const r2 = (v) => (v === null ? null : Math.round(v * 100) / 100);
const v = (o) => (o && typeof o === 'object' && 'v' in o ? num(o.v) : num(o));

/* The calendar's measured effect, as corrected in docs/164. Quoted in every
   alert so the reader sees the same number the ledger will be scored against. */
const MEASURED = Object.freeze({
  meetingDayRatePct: 6.07, controlRatePct: 2.43, lift: 2.50, ci95: [1.71, 3.68], z: 4.76,
  meetingSymbolDays: 428, controlSymbolDays: 16864,
  windows: '2026-04-01..06-30 (holdout) + 2026-07-01..09-16 (in-sample), pooled',
  inSample: '7.04% vs 1.60% = 4.39x, 6.3 sigma', outOfSample: '5.12% vs 3.07% = 1.67x, 1.7 sigma, not significant',
  thresholdPct: 5,
  note: 'DAY ONLY: the calendar says nothing about the size or the side of a move',
  source: 'docs/164 corrected table, re-derived 2026-09-16 from the same bhavcopy files',
});
const THRESHOLD_PCT = MEASURED.thresholdPct;
const SESSION = { open: 9 * 60 + 15, close: 15 * 60 + 30, firstCheck: 9 * 60 + 45 };
const meetingOpenMs = (date) => Date.parse(`${date}T03:45:00Z`);      // 09:15 IST
const meetingResolveIso = (date) => `${date}T10:15:00Z`;               // 15:45 IST, after the close

/* THE FIGURES AN ALERT BODY QUOTES, AS ONE SHORT STRING.
   An alert is sent once per meeting. That is right for noise and wrong for
   truth: when a published measurement is corrected, the row already in the
   inbox goes on quoting the retracted one forever. Measured live on
   2026-09-16, the board-meeting row still carried a confidence interval that
   had been withdrawn hours earlier. Storing this fingerprint lets the tick
   notice and re-send, and the inbox updates that row in place. */
function measuredFingerprint(m = MEASURED) {
  const shape = [m.meetingSymbolDays, m.controlSymbolDays, m.meetingDayRatePct, m.controlRatePct,
                 m.lift, m.ci95 && m.ci95[0], m.ci95 && m.ci95[1], m.z, m.thresholdPct,
                 m.note, m.inSample, m.outOfSample];
  return crypto.createHash('sha1').update(JSON.stringify(shape)).digest('hex').slice(0, 12);
}

const EMPTY_STATE = () => ({ alerted: {}, forecasted: {}, changed: {}, ivBefore: {}, ivAfter: {}, ivRejected: {}, collectorAlerted: {} });

/* ── EXACT-CONTRACT IV QUOTES (docs/172) ─────────────────────────────────────
 *
 * WHAT WAS WRONG (read in the code, 2026-09-17):
 *   - an IV line carried one `at` for everything: when the event was, when it was
 *     published, when we first saw it, when the chain was read and when the vendor
 *     priced it are five different instants;
 *   - it carried the ATM IV and LTPs, but not the strike, the per-leg bid/ask or the
 *     instrument id — so "the same contract before and after" could not be checked;
 *   - the AFTER line read the NEW ATM's IV: when the stock moved, before and after were
 *     different contracts, and a different expiry was never checked either;
 *   - no quote was ever rejected — stale, one-legged and crossed quotes all counted;
 *   - the pair counter was the intersection of two state keys, with no validity at all.
 *
 * TIMES, KEPT APART. eventDate (the meeting day; eventTime is null — the source gives
 * a date only). publicationAt (null — catalyst-calendar._row carries no publication
 * time). firstSeenAt (when this watch first alerted or forecast the meeting, or null).
 * captureAt (when the sweep read the chain). vendorQuoteAt (null — the broker's option
 * chain sends no per-quote timestamp; it is never set to captureAt). writtenAt (when
 * the line reached disk). Unknown is null WITH its reason, never an invented time.
 *
 * STRICT PAIRS. The strict protocol needs the vendor's own quote time (age ≤ 120 s,
 * CE/PE skew ≤ 60 s). The broker does not send it, so strictness is NOT EVALUABLE and
 * reported as null with that reason — not as 0, and not by substituting captureAt.
 */
const QUOTE_SCHEMA = 2;
const QUOTE_RULES = Object.freeze({
  maxCaptureAgeMin: 20,        // a sweep round is ~14 minutes
  maxSpreadPctOfMid: 10,
  afterWindowDays: 4,          // calendar days after the event to find a valid AFTER quote
  grade: 'thresholds are the proposal-v1 protocol (FO-MONITOR-DAILY-RETURN §10): judgement, not measurement',
});
const VENDOR_TIME_WHY = 'the broker option chain supplies no per-quote timestamp; captureAt is when our sweep read it, not when the vendor priced it';
const STRICT_WHY = 'strict pairs need vendor quote times (age ≤ 120 s, CE/PE skew ≤ 60 s); the broker sends none, so strictness cannot be evaluated';

/** epoch-ms number or ISO string → epoch ms; anything else → null (never "now"). */
function timeMs(x) {
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  if (typeof x === 'string' && x.trim()) { const t = Date.parse(x); return Number.isFinite(t) ? t : null; }
  if (x instanceof Date) { const t = x.getTime(); return Number.isFinite(t) ? t : null; }
  return null;
}
const isoOrNull = (ms) => (ms === null ? null : new Date(ms).toISOString());
const sessionCloseMs = (day) => Date.parse(`${day}T10:00:00Z`);   // 15:30 IST

function legOf(row, side) {
  const o = row && row[side];
  if (!o) return null;
  return { side: side.toUpperCase(), instrumentKey: o.key || null, bid: num(o.bid), ask: num(o.ask),
           bidQty: num(o.bidQty), askQty: num(o.askQty), ltp: num(o.ltp), iv: num(o.iv), ivUnit: 'percent', oi: num(o.oi) };
}

function legReasons(leg, side) {
  const S = side.toUpperCase();
  if (!leg) return [`MISSING_LEG_${S}`];
  const r = [];
  if (!(leg.iv > 0)) r.push(`NO_IV_${S}`);
  if (!(leg.bid > 0)) r.push(`NO_BID_${S}`);
  if (!(leg.ask > 0)) r.push(`NO_ASK_${S}`);
  else if (leg.bid > 0 && leg.ask < leg.bid) r.push(`CROSSED_${S}`);
  if (leg.bid > 0 && leg.ask >= leg.bid) {
    const mid = (leg.bid + leg.ask) / 2;
    if (((leg.ask - leg.bid) / mid) * 100 > QUOTE_RULES.maxSpreadPctOfMid) r.push(`WIDE_SPREAD_${S}`);
  }
  return r;
}

/**
 * One exact-contract quote from a sweep record, or the reasons it cannot be one.
 * Pure. `strike` fixes the contract (AFTER uses the BEFORE strike); otherwise the ATM.
 * @returns {{ quote: object|null, reasons: string[], phaseReason: string|null }}
 */
function buildIvQuote({ symbol, date, phase, rec, strike = null, now, firstSeenAt = null, kind = null, scheduled = null }) {
  if (!rec || rec.ok === false || !rec.ind) return { quote: null, reasons: ['NO_RECORD — no option record held for this symbol (the chain sweep runs only in market hours, so a quote exists only after an in-hours read)'], phaseReason: null };
  const captureMs = timeMs(rec.at);
  if (captureMs === null) return { quote: null, reasons: [`CAPTURE_TIME_UNREADABLE (${JSON.stringify(rec.at)})`], phaseReason: null };
  const recordDay = istDate(captureMs);
  if (phase === 'BEFORE' && recordDay > date) return { quote: null, reasons: [], phaseReason: `record is from ${recordDay}, after the event` };
  if (phase === 'AFTER' && recordDay <= date) return { quote: null, reasons: [], phaseReason: `record is from ${recordDay}, not after ${date}` };
  const ind = rec.ind;
  const reasons = [];
  /* NO QUOTE IS MADE AFTER THE FACT (operator decision, 2026-09-17 evening).
     Found live at 18:06 IST: the server restarted at 17:36 and holds only records
     RESTORED from the day's archive; its first scan would run at 08:36 IST on the
     meeting day, before the open, and would have written a "before" quote from
     yesterday's archived record. A quote must be observed live by this process, and
     a BEFORE quote must be written on the same IST day it was captured. */
  if (rec.restored) reasons.push('RESTORED_RECORD_NOT_OBSERVED_LIVE — reloaded from the archive after a restart; a quote is never made from history');
  if (phase === 'BEFORE' && istDate(now) !== recordDay) reasons.push(`LATE_BEFORE_WRITE — captured ${recordDay}, scan on ${istDate(now)}; a missed before-quote is not written afterwards`);
  const expiry = ind.expiry && ind.expiry.v ? String(ind.expiry.v) : null;
  if (!expiry) reasons.push('NO_EXPIRY');
  const k = strike !== null && strike !== undefined ? num(strike) : v(ind.atmStrike);
  if (k === null) reasons.push('NO_STRIKE');
  const row = k === null ? null : (rec.strikes || []).find((s) => s && num(s.k) === k) || null;
  if (k !== null && !row) reasons.push('STRIKE_NOT_LISTED');
  const spot = v(ind.spot);
  if (spot === null) reasons.push('NO_SPOT');
  const ce = legOf(row, 'ce'), pe = legOf(row, 'pe');
  if (row) reasons.push(...legReasons(ce, 'ce'), ...legReasons(pe, 'pe'));
  const ref = Math.min(now, sessionCloseMs(recordDay));
  const ageMin = (ref - captureMs) / 60000;
  if (captureMs - now > 60000) reasons.push('CAPTURE_TIME_IN_FUTURE');
  else if (ageMin > QUOTE_RULES.maxCaptureAgeMin) reasons.push(`STALE_QUOTE (${Math.round(ageMin)} min old at ${now > sessionCloseMs(recordDay) ? 'that session\'s close' : 'this scan'})`);
  const ivMean = ce && pe && ce.iv > 0 && pe.iv > 0 ? r2((ce.iv + pe.iv) / 2) : null;
  const dte = expiry && Number.isFinite(Date.parse(expiry)) ? Math.round((Date.parse(expiry) - Date.parse(recordDay)) / 86400e3) : null;
  const quote = {
    schemaVersion: QUOTE_SCHEMA, phase, eventKey: `${symbol}|${date}`, symbol, kind, scheduled,
    eventDate: date, eventTime: null, eventTimeWhy: 'the board-meeting source gives a date only',
    publicationAt: null, publicationWhy: 'catalyst-calendar rows carry no publication time',
    firstSeenAt: firstSeenAt || null, firstSeenWhy: firstSeenAt ? 'first alert or forecast of this meeting by fo-watch' : 'this watch holds no first-seen time for the meeting',
    captureAt: isoOrNull(captureMs), vendorQuoteAt: null, vendorQuoteWhy: VENDOR_TIME_WHY,
    recordDay, restoredRecord: !!rec.restored,
    contract: { symbol, expiry, strike: k }, expiry, strike: k, daysToExpiry: dte,
    spot, spotAt: isoOrNull(captureMs), ce, pe,
    ivMean, straddlePct: spot > 0 && ce && pe && ce.ltp !== null && pe.ltp !== null ? r2(((ce.ltp + pe.ltp) / spot) * 100) : null,
    source: 'Upstox option chain, read by the stock-options sweep',
    quality: { ok: reasons.length === 0, reasons, rules: QUOTE_RULES },
    /* back-compatible fields read by older consumers */
    at: isoOrNull(captureMs), atmIv: ivMean, atmIvCe: ce ? ce.iv : null, atmIvPe: pe ? pe.iv : null,
    atmCeLtp: ce ? ce.ltp : null, atmPeLtp: pe ? pe.ltp : null,
  };
  return { quote, reasons, phaseReason: null };
}

class FoWatch {
  constructor(opts = {}) {
    this.file = opts.file || dataPath('fo-watch.json', 'FO_WATCH_FILE');
    this.ivFile = opts.ivFile || dataPath('iv-context.jsonl', 'IV_CONTEXT_FILE');
    this.newsDir = opts.newsDir || process.env.NEWS_STORE_DIR || path.join(__dirname, 'data', 'news');
    this.ledgerFile = opts.ledgerFile || null;
    this.now = opts.now || (() => Date.now());
    this.stalledAfterMs = num(opts.stalledAfterMs) ?? 2 * 3600e3;
    /* A CORRUPT STATE FILE MUST NOT STOP THE SERVER BOOTING.
       readJsonSync's `fallback` covers a MISSING file only; a corrupt one
       throws, and server.js constructs this class at module scope with no
       try/catch, so an unparseable data/fo-watch.json took down every route,
       the inbox and the scan with it. Every other failure in this module is
       caught and reported; this read was the one that was not.
       Degrading to an empty state re-alerts and re-registers what the lost file
       already held, which is noise - so the loss is recorded and surfaced,
       never silently absorbed. */
    this.stateError = null;
    let st = null;
    try { st = readJsonSync(this.file, { fallback: null }); }
    catch (e) {
      this.stateError = e.message;
      st = null;
    }
    this.state = st && st.alerted ? { ...EMPTY_STATE(), ...st } : EMPTY_STATE();
    this.last = null;
    this._saveError = null;
  }

  _ledgerOpts(extra = {}) { return this.ledgerFile ? { file: this.ledgerFile, ...extra } : { ...extra }; }
  /* `backup: true` writes a .bak beside the file. Without it safe-write's own
     recovery path can never fire, because there is nothing to recover FROM -
     which is how a corrupt state file became unrecoverable as well as fatal. */
  _save() { try { writeJsonSync(this.file, this.state, { pretty: true, backup: true }); this._saveError = null; return true; } catch (e) { this._saveError = e.message; return false; } }
  /* A failed write is RETURNED, never thrown past the caller, and the caller does not
     advance state on it — so the same quote or pair is written on the next scan instead
     of being counted without being on disk. */
  _appendIv(row) {
    try {
      fs.mkdirSync(path.dirname(this.ivFile), { recursive: true });
      fs.appendFileSync(this.ivFile, JSON.stringify({ ...row, writtenAt: new Date(this.now()).toISOString() }) + '\n');
      return { ok: true };
    } catch (e) {
      this.ivWriteErrors = (this.ivWriteErrors || 0) + 1;
      this.ivLastWriteError = e.message;
      return { ok: false, error: e.message };
    }
  }

  /**
   * Read the IV file back and count what is ON DISK: unique valid schema-2 pairs by
   * event key. A pair written twice (state save failed after the append) counts once.
   * Unreadable lines and legacy pair rows are counted, not dropped.
   */
  pairsOnDisk() {
    /* researchUnique: quality- and contract-valid pairs WITHOUT vendor quote times —
       research notes, never counted toward the 30 (operator decision 2026-09-17).
       strictUnique: pairs whose line says strict === true; null while no line could
       be judged strict at all, because "none judged" is not "zero strict". */
    const out = { file: this.ivFile, strictUnique: null, researchUnique: 0, rejectedUnique: 0, legacyPairRows: 0, duplicatePairRows: 0, unreadableLines: 0, error: null };
    let txt;
    try { txt = fs.existsSync(this.ivFile) ? fs.readFileSync(this.ivFile, 'utf8') : ''; }
    catch (e) { return { ...out, researchUnique: null, rejectedUnique: null, error: e.message }; }
    let strictJudged = false, strict = 0;
    const seen = new Map();
    for (const line of txt.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let r; try { r = JSON.parse(line); } catch (_) { out.unreadableLines++; continue; }
      if (!r || r.phase !== 'PAIR') continue;
      if (r.schemaVersion !== QUOTE_SCHEMA) { out.legacyPairRows++; continue; }
      const k = r.pairId || `${r.symbol}|${r.eventDate}`;
      if (seen.has(k)) { out.duplicatePairRows++; continue; }
      seen.set(k, r.valid === true);
      if (r.strict === true || r.strict === false) { strictJudged = true; if (r.strict === true && r.valid === true) strict++; }
    }
    for (const ok of seen.values()) { if (ok) out.researchUnique++; else out.rejectedUnique++; }
    out.strictUnique = strictJudged ? strict : null;
    return out;
  }

  /** The exact-contract quote for a meeting, with this watch's first-seen time attached. */
  quoteFor(m, phase, { latest, strike = null, calendar = null } = {}) {
    const key = `${m.symbol}|${m.date}`;
    const a = this.state.alerted[key], f = this.state.forecasted[key];
    const firstSeen = [a && (a.firstAt || a.at), f && f.at].map(timeMs).filter((x) => x !== null).sort((x, y) => x - y)[0];
    const meet = calendar && typeof calendar.meeting === 'function' ? calendar.meeting(m.symbol, m.date) : null;
    const rec = latest && typeof latest.get === 'function' ? latest.get(m.symbol) : null;
    return buildIvQuote({ symbol: m.symbol, date: m.date, phase, rec, strike, now: this.now(),
                          firstSeenAt: firstSeen === undefined ? null : new Date(firstSeen).toISOString(),
                          kind: meet ? meet.kind : null, scheduled: meet ? true : null });
  }

  /**
   * The meetings to act on now: today's and the next weekday's (so a Friday
   * scan covers Monday), F&O by the exchange's eligibility snapshot when one
   * exists, else by the calendar's own flag.
   */
  meetings({ calendar, eligibility }) {
    const now = this.now();
    const today = istDate(now);
    const horizon = nextWeekday(today);
    const days = Math.round((Date.parse(horizon) - Date.parse(today)) / 86400e3);
    const byExchange = !!(eligibility && eligibility.snapshot);
    return calendar.upcoming(days, { foOnly: !byExchange })
      .filter((r) => r.date <= horizon && (!byExchange || eligibility.isEligible(r.symbol) === true))
      .map((r) => ({ symbol: r.symbol, date: r.date, kind: r.kind || null, noticeDays: r.noticeDays,
                     banned: byExchange ? eligibility.banned(r.symbol) : null,
                     /* WHY the ban answer is missing, when it is. null banned +
                        no reason would be indistinguishable from "not banned". */
                     bannedWhy: byExchange
                       ? (typeof eligibility.bannedWhy === 'function' ? eligibility.bannedWhy() : null)
                       : 'no exchange eligibility snapshot; this row came from the calendar flag alone',
                     lot: byExchange ? eligibility.lot(r.symbol) : null,
                     universe: byExchange ? `exchange file of ${eligibility.status().day}` : 'calendar flag' }));
  }

  /**
   * The inbox row for one meeting. Numbers are MEASURED; the claim is "day only".
   *
   * @param {object} m   the meeting
   * @param {object} fc  what actually happened to the forecast for this meeting:
   *                     { registered: true, id } or { registered: false, why }.
   *                     REQUIRED, because this body used to assert that a
   *                     forecast had been registered whether or not one had.
   */
  alertRow(m, fc = null) {
    /* THREE BAN STATES, ALWAYS STATED. `null` means the question could not be
       answered - a ban file for another day, or a stale snapshot - and it used
       to render exactly like "not banned", which is the answer that would let
       someone open a position. */
    const banMark = m.banned === true ? ' - IN BAN' : m.banned === false ? '' : ' - BAN STATUS UNKNOWN';
    const banLine = m.banned === true
      ? 'The stock is in the F&O ban list: no new positions. '
      : m.banned === false
        ? 'Not in the F&O ban list. '
        : `Ban status UNKNOWN (${m.bannedWhy || 'no reason recorded'}) - this is NOT "not banned". `;
    /* WHAT ACTUALLY HAPPENED TO THE FORECAST. */
    const fcLine = !fc
      ? 'No forecast was attempted for this meeting, so nothing will score it. '
      : fc.registered
        ? `A forecast at the measured base rate IS registered in the calibration ledger (${fc.id}) and will be scored after the close. `
        : `NO forecast is registered for this meeting: ${fc.why} Until one is, nothing will score this alert. `;
    return {
      id: `bm:${m.symbol}:${m.date}`, kind: 'catalyst',
      title: `${m.symbol} board meeting ${m.date}${m.kind ? ' (' + m.kind + ')' : ''}${banMark}`,
      body: `MEASURED over ${MEASURED.meetingSymbolDays} F&O meeting days: ${MEASURED.meetingDayRatePct}% moved >= ${THRESHOLD_PCT}% vs `
          + `${MEASURED.controlRatePct}% for other F&O stocks on the same dates = ${MEASURED.lift}x (95% CI ${MEASURED.ci95[0]}x-${MEASURED.ci95[1]}x). `
          + `${MEASURED.note}. Out of sample it was ${MEASURED.outOfSample}. `
          + `Notice given: ${m.noticeDays} day(s). Lot: ${m.lot === null ? 'unknown' : m.lot}. `
          + banLine + fcLine,
    };
  }

  /** One symbol's anchor price out of a Map or a plain object, or null. */
  static priceIn(quotes, symbol) {
    if (!quotes) return null;
    const q = typeof quotes.get === 'function' ? quotes.get(symbol) : quotes[symbol];
    return q ? num(q.price) : null;
  }

  /**
   * Anchor prices for the meetings about to be forecast. The cached map is
   * consulted first; whatever it lacks is FETCHED, because that map is empty by
   * construction outside market hours and the evening is when this must work.
   * Returns { prices, from, fetched, missing, error } - `from` names the source
   * per symbol, so a forecast's anchor is always traceable.
   */
  async anchors(symbols, { quotes, fetchQuotes }) {
    const prices = {}, from = {};
    const need = [];
    for (const s of symbols) {
      const p = FoWatch.priceIn(quotes, s);
      if (p !== null) { prices[s] = p; from[s] = 'cached sweep quote'; }
      else need.push(s);
    }
    const out = { prices, from, fetched: [], missing: need.slice(), error: null };
    if (!need.length || typeof fetchQuotes !== 'function') return out;
    try {
      const r = await fetchQuotes(need);
      const got = r && r.quotes ? r.quotes : r;
      for (const s of need) {
        const p = FoWatch.priceIn(got, s);
        if (p !== null) { prices[s] = p; from[s] = 'fetched for this forecast'; out.fetched.push(s); }
      }
      out.missing = need.filter((s) => prices[s] === undefined);
      out.error = (r && r.error) || null;
    } catch (e) {
      /* A failed fetch is a skip with a reason, never an invented price. */
      out.error = e.message;
    }
    return out;
  }

  /** The pre-registered forecast for one meeting, or why none is made now. */
  forecastEntry(m, { quotes, anchors = null }) {
    const now = this.now();
    if (now >= meetingOpenMs(m.date)) return { skip: 'meeting-day session has opened; a forecast registered now would not be a forecast' };
    const anchor = anchors && anchors.prices[m.symbol] !== undefined
      ? anchors.prices[m.symbol]
      : FoWatch.priceIn(quotes, m.symbol);
    if (anchor === null || anchor === undefined) {
      const why = anchors && anchors.error ? `no quote to anchor the move against (${anchors.error}); will retry next scan`
                                           : 'no quote to anchor the move against, from the cache or a fetch; will retry next scan';
      return { skip: why };
    }
    const anchorFrom = (anchors && anchors.from[m.symbol]) || 'cached sweep quote';
    return {
      entry: {
        id: `bm:${m.symbol}:${m.date}`, agent: 'catalyst-calendar', agentId: 'catalyst-calendar', symbol: m.symbol,
        likelihood: Math.round(MEASURED.meetingDayRatePct),
        scenario: `closes at least ${THRESHOLD_PCT}% away from ${anchor} in either direction on board-meeting day ${m.date} `
                + `(measured base rate ${MEASURED.meetingDayRatePct}% vs ${MEASURED.controlRatePct}% control)`,
        direction: 'EITHER', window: 'SCHEDULED_DAY', thresholdPct: THRESHOLD_PCT, anchorPrice: anchor,
        anchorSource: anchorFrom,
        resolveAfter: meetingResolveIso(m.date),
        invalidation: 'the meeting is postponed, cancelled or revised before the day',
      },
    };
  }

  /**
   * One IV line for a meeting, or null with the reason. Kept for older callers; it is
   * the exact-contract quote (docs/172) — quality-checked, with its times kept apart.
   */
  ivRow(m, phase, { calendar, latest, strike = null }) {
    const q = this.quoteFor(m, phase, { latest, strike, calendar });
    if (q.phaseReason) return { row: null, why: q.phaseReason, reasons: [] };
    if (!q.quote || q.reasons.length) {
      return { row: null, why: q.reasons.some((r) => r.startsWith('NO_RECORD'))
        ? 'no option record held for this symbol (the chain sweep runs only in market hours, so the before-picture is captured on the last in-hours scan before the event)'
        : q.reasons.join(', '), reasons: q.reasons };
    }
    return { row: q.quote, why: null, reasons: [] };
  }

  /** The collector alarm. Returns the rows it sent, and what it saw. */
  async collector({ alerter }) {
    const now = this.now();
    const today = istDate(now);
    const mins = istMinutes(now);
    const out = { checked: today, sent: [], missingDay: null, todayRows: null, newestCapturedAt: null, stalledMin: null };
    const fileOf = (d) => path.join(this.newsDir, `news-${d}.jsonl`);
    const exists = (d) => fs.existsSync(fileOf(d)) || fs.existsSync(fileOf(d) + '.gz');

    /* (a) The previous weekday has no archive at all: the collector did not run. */
    const prev = prevWeekday(today);
    if (!exists(prev)) {
      out.missingDay = prev;
      const key = `missing:${prev}`;
      if (!this.state.collectorAlerted[key]) {
        const row = { id: `collector:${key}`, kind: 'ops', title: `news collector wrote nothing on ${prev}`,
                      body: 'No archive file exists for that weekday. A missing day is NOT a quiet day: anything measured over it '
                          + 'measures the collector, not the market. Exchange holidays are not known here; if it was one, mark this read.' };
        const r = await alerter.send(row);
        if (r && r.delivered) { this.state.collectorAlerted[key] = { at: new Date(now).toISOString() }; out.sent.push(row.id); }
      }
    }
    /* (b) Inside the session, today's newest line is older than the limit. */
    if (!isWeekend(Date.parse(today)) && mins >= SESSION.firstCheck && mins <= SESSION.close) {
      let newest = null, rows = 0;
      if (fs.existsSync(fileOf(today))) {
        for (const line of fs.readFileSync(fileOf(today), 'utf8').split('\n')) {
          if (!line.trim()) continue;
          rows++;
          try { const o = JSON.parse(line); const t = Date.parse(o.capturedAt || o.publishedAt || ''); if (Number.isFinite(t) && (newest === null || t > newest)) newest = t; } catch { /* a bad line is retention's business */ }
        }
      }
      out.todayRows = rows;
      out.newestCapturedAt = newest === null ? null : new Date(newest).toISOString();
      const age = newest === null ? now - meetingOpenMs(today) : now - newest;
      out.stalledMin = Math.round(age / 60000);
      if (age > this.stalledAfterMs) {
        const key = `stalled:${today}`;
        const row = { id: `collector:${key}`, kind: 'ops',
                      title: `news collection has not written for ${out.stalledMin} min during the session`,
                      body: `${rows} line(s) in today's archive; newest ${out.newestCapturedAt || 'none'}. `
                          + 'While this stands, every lane that reads "quiet" is reading the collector. Check the server process.' };
        const r = await alerter.send(row);
        if (r && r.delivered) { this.state.collectorAlerted[key] = { at: new Date(now).toISOString(), stalledMin: out.stalledMin }; out.sent.push(row.id); }
      }
    }
    return out;
  }

  /** Every source in one table. `feeds` is { name: Feed.status() }. */
  registry({ feeds = {}, calendar = null, eligibility = null, ledgerReport = null, freshAfterMs = 3 * 3600e3 } = {}) {
    const now = this.now();
    const rows = [];
    for (const [name, st] of Object.entries(feeds)) {
      if (!st) { rows.push({ source: name, freshness: 'NO_STATUS', note: 'the object gave no status' }); continue; }
      const calls = st.stats ? st.stats.calls : null;
      const ageMs = st.lastOkAt ? now - st.lastOkAt : null;
      /* DOES THIS SOURCE REPORT TIMES AT ALL? Some status objects carry no
         lastOkAt and no lastAttemptAt field whatsoever. Judging them by an
         absent field reported a working feed as FAILING, with works:true and
         lastError:null on the same row - "we cannot see this" rendered as a
         verdict about the source. Measured live 2026-09-16 on two of them. */
      const hasClock = ('lastOkAt' in st) || ('lastAttemptAt' in st);
      const freshness = !calls ? 'NEVER_CALLED'
        : !hasClock ? 'NO_TIMESTAMPS'
        : st.lastOkAt && ageMs <= freshAfterMs ? 'FRESH'
        : st.lastOkAt ? 'STALE' : 'FAILING';
      rows.push({ source: name, label: st.source || null, works: st.works, freshness,
                  freshnessNote: !calls ? null
                    : !hasClock ? 'this source reports no timestamps, so its FRESHNESS cannot be judged here — this says nothing about whether it is working'
                    : null,
                  lastAttemptAt: st.lastAttemptAt ? new Date(st.lastAttemptAt).toISOString() : null,
                  lastOkAt: st.lastOkAt ? new Date(st.lastOkAt).toISOString() : null,
                  ageMin: ageMs === null ? null : Math.round(ageMs / 60000),
                  rowsLastTime: st.rowsLastTime === undefined ? null : st.rowsLastTime,
                  lastError: st.lastError || null, calls, note: st.note || null });
    }
    if (eligibility) {
      const s = eligibility.status();
      rows.push({ source: 'foEligibility', label: 'NSE lots + ban files', works: s.works, freshness: s.stale ? 'STALE' : s.day ? 'FRESH' : 'NEVER_CALLED',
                  day: s.day, count: s.count, banDate: s.banDate, banDateMatchesDay: s.banDateMatchesDay, lastError: s.lastError || null, note: s.staleWhy || null });
    }
    if (calendar) {
      const s = calendar.status();
      const lr = s.lastRefresh || null;
      rows.push({ source: 'catalystCalendar', label: s.source, works: !!(lr && lr.bmOk), freshness: lr ? (lr.bmOk ? 'FRESH' : 'FAILING') : 'NEVER_CALLED',
                  held: s.held, lastRefresh: lr, lastError: s.boardMeetings ? s.boardMeetings.lastError : null });
    }
    if (ledgerReport) {
      rows.push({ source: 'foCalibration', label: 'forecast ledger', works: ledgerReport.status !== 'UNREADABLE', freshness: ledgerReport.status,
                  total: ledgerReport.total, scored: ledgerReport.scored, pending: ledgerReport.PENDING, integrity: ledgerReport.integrity || null });
    }
    return rows;
  }

  /** The three success counters. A count is not a proof; the status says which it is. */
  targets({ ledgerReport = null, moves = null } = {}) {
    const rep = ledgerReport || foCalibration.report(this._ledgerOpts());
    const cal = (rep.byAgent && rep.byAgent['catalyst-calendar']) || { total: 0, HIT: 0, MISS: 0, UNRESOLVABLE: 0, PENDING: 0 };
    /* Only VALID unique pairs count (docs/172). A pair recorded before validity existed
       (state row without `valid`) is counted apart as unvalidated, never as valid. */
    const recorded = Object.keys(this.state.ivAfter).filter((k) => this.state.ivBefore[k]);
    /* OPERATOR DECISION 2026-09-17: the strict rule is not loosened. Pairs without vendor
       quote times are research notes; the 30-pair target counts STRICT pairs only, and
       while strictness cannot be judged the target count is null — not the research count. */
    const researchPairs = recorded.filter((k) => this.state.ivAfter[k].valid === true).length;
    const strictPairs = null;
    const rejectedPairs = recorded.filter((k) => this.state.ivAfter[k].valid === false).length;
    const unvalidatedPairs = recorded.filter((k) => this.state.ivAfter[k].valid === undefined).length;
    const sameDayPairs = recorded.filter((k) => this.state.ivBefore[k].sameDay).length;
    const disk = this.pairsOnDisk();
    const mv = moves && typeof moves === 'object' ? moves : null;
    const rate = mv && mv.total ? Math.round((mv.warned / mv.total) * 1000) / 10 : null;
    return {
      preWarnRate: { targetPct: 30, warned: mv ? mv.warned : null, allMoves: mv ? mv.total : null, ratePct: rate,
                     status: !mv ? 'DENOMINATOR_NOT_SUPPLIED' : mv.total < 30 ? 'COLLECTING' : rate !== null && rate > 30 ? 'REACHED' : 'MEASURED_BELOW_TARGET',
                     calendarForecasts: cal,
                     note: 'warned = big moves whose symbol had an inbox alert or a registered forecast before the session; allMoves = >= 5% close-to-close moves among F&O stocks' },
      forecastsScored: { target: 30, scored: rep.scored ?? null, pending: rep.PENDING ?? null, unresolvable: rep.UNRESOLVABLE ?? null,
                         status: rep.status === 'UNREADABLE' ? 'UNREADABLE' : (rep.scored || 0) >= 30 ? 'REACHED' : 'COLLECTING',
                         metrics: rep.metrics || null },
      ivPairs: { target: 30, pairs: strictPairs, strictPairs, strictWhy: STRICT_WHY,
                 researchPairs, researchNote: 'same contract and quality-valid, but without vendor quote times: kept as research notes, NOT counted toward the 30',
                 rejectedPairs, unvalidatedPairs,
                 onDisk: disk,
                 diskAgrees: disk.researchUnique === null ? null : disk.researchUnique === researchPairs,
                 pendingRejections: Object.keys(this.state.ivRejected || {}).length,
                 writeErrors: this.ivWriteErrors || 0,
                 before: Object.keys(this.state.ivBefore).length, after: Object.keys(this.state.ivAfter).length,
                 sameDayBefore: sameDayPairs,
                 sameDayNote: 'pairs whose before-picture was taken ON the meeting day, when the outcome may already be public — measure them apart',
                 status: strictPairs === null ? 'NOT_EVALUABLE' : strictPairs >= 30 ? 'REACHED' : 'COLLECTING',
                 statusWhy: strictPairs === null ? 'no timestamped quote source yet: strict pairs cannot be counted, and research pairs do not stand in for them' : null,
                 file: this.ivFile },
      rule: 'REACHED means the count exists, not that a claim is proven. 30 is a milestone, not final proof.',
    };
  }

  /**
   * One pass. Called from the hourly scan after the calendar and eligibility
   * have refreshed. Every step is independent: a failure in one is recorded
   * and the others still run.
   */
  async tick({ calendar, eligibility = null, latest = null, quotes = null, fetchQuotes = null, alerter }) {
    const now = this.now();
    const today = istDate(now);
    const fp = measuredFingerprint();
    const out = { at: new Date(now).toISOString(), meetings: [], alerted: [], alertResent: [], alertUnknownVintage: [],
                  forecasted: [], forecastSkipped: [], changed: [],
                  iv: { before: [], after: [], skipped: [] }, anchors: null, measuredFingerprint: fp,
                  collector: null, errors: [] };
    /* A state file that could not be read is reported on EVERY tick, not once
       at boot where nobody sees it: while it stands, "already alerted" is
       unknown and this module may repeat itself. */
    if (this.stateError) out.errors.push(`state file unreadable, running from an EMPTY state (${this.stateError}) - alerts and forecasts already sent may repeat`);
    let meetings = [];
    try { meetings = this.meetings({ calendar, eligibility }); out.meetings = meetings; }
    catch (e) { out.errors.push(`meetings: ${e.message}`); }

    /* Anchors for the meetings not yet forecast, resolved ONCE. Only these few
       symbols are ever fetched, and only when the cache cannot supply them. */
    let anchors = null;
    const needAnchor = meetings.filter((m) => !this.state.forecasted[`${m.symbol}|${m.date}`]
                                           && now < meetingOpenMs(m.date)).map((m) => m.symbol);
    if (needAnchor.length) {
      try { anchors = await this.anchors(needAnchor, { quotes, fetchQuotes }); out.anchors = anchors; }
      catch (e) { out.errors.push(`anchors: ${e.message}`); }
    }

    for (const m of meetings) {
      const key = `${m.symbol}|${m.date}`;
      try {
        /* THE FORECAST IS ATTEMPTED BEFORE THE ALERT IS WRITTEN, so the alert
           can state what actually happened instead of asserting a registration
           that may never have been made. */
        let fc = this.state.forecasted[key]
          ? { registered: true, id: this.state.forecasted[key].id, already: true }
          : null;
        if (!fc) {
          const f = this.forecastEntry(m, { quotes, anchors });
          if (f.entry) {
            const rec = foCalibration.record(f.entry, this._ledgerOpts({ now: () => now }));
            if (rec.recorded) {
              this.state.forecasted[key] = { at: out.at, id: rec.row.id, anchorPrice: rec.row.anchorPrice };
              out.forecasted.push(rec.row.id);
              fc = { registered: true, id: rec.row.id };
            } else { out.forecastSkipped.push({ key, why: rec.reason }); fc = { registered: false, why: rec.reason }; }
          } else { out.forecastSkipped.push({ key, why: f.skip }); fc = { registered: false, why: f.skip }; }
        }
        /* Send when it has never been sent, OR when the measurement it quotes
           has been corrected since. Not on any other change: this is about the
           numbers being wrong, not about the row being old. */
        const prevAlert = this.state.alerted[key];
        const stale = prevAlert && prevAlert.fp !== undefined && prevAlert.fp !== fp;
        if (!prevAlert || stale) {
          const row = this.alertRow(m, fc);
          const r = await alerter.send(row);
          if (r && r.delivered) {
            this.state.alerted[key] = { at: out.at, firstAt: (prevAlert && (prevAlert.firstAt || prevAlert.at)) || out.at,
                                        date: m.date, forecastRegistered: !!fc.registered, fp };
            out.alerted.push(row.id);
            if (stale) out.alertResent.push({ id: row.id, why: `the measurement it quotes changed (${prevAlert.fp} -> ${fp})` });
          } else out.errors.push(`alert ${key}: ${(r && r.reason) || 'not delivered'}`);
        } else if (prevAlert && prevAlert.fp === undefined) {
          /* Written before fingerprints existed, so WHAT IT QUOTED IS UNKNOWN.
             Refresh it once.

             An earlier version of this branch merely stamped the row with the
             current figures, reasoning that we cannot know what it said and a
             re-send might be noise. That reasoning is wrong here, and the live
             system proved it: on 2026-09-16 the one board-meeting row in the
             operator's inbox was exactly this case, still quoting a confidence
             interval that had been withdrawn hours earlier. The inbox dedupes
             on the same id and UPDATES the row in place, so a refresh adds no
             row and costs nothing, while stamping guarantees the retracted
             number stays in front of the person reading it. When the choice is
             between a silent possibly-wrong number and one redundant write,
             take the write. */
          const row = this.alertRow(m, fc);
          const r = await alerter.send(row);
          if (r && r.delivered) {
            this.state.alerted[key] = { ...prevAlert, at: out.at, firstAt: prevAlert.firstAt || prevAlert.at,
                                        date: m.date, forecastRegistered: !!fc.registered, fp, fpBackfilled: true };
            out.alerted.push(row.id);
            out.alertUnknownVintage.push({ key, why: 'sent before fingerprints existed, so what it quoted is unknown; refreshed once, in place' });
          } else out.errors.push(`alert refresh ${key}: ${(r && r.reason) || 'not delivered'}`);
        }
        /* THE BEFORE-PICTURE IS THE LAST ONE BEFORE THE EVENT DAY, not the first.
           Until 2026-09-17 the first in-hours reading was kept and never replaced,
           while the comment on ivRow promised "the last in-hours scan before the
           event": for a meeting tomorrow that was a 10:00 reading, five hours of
           theta and news further from the event than the 15:00 one. Now each scan
           on a day BEFORE the meeting day replaces it with the newer reading (every
           reading is still appended; the replaced one is named in `supersedes`).

           A reading taken ON the meeting day is flagged `sameDayAsEvent`: the
           outcome may already be public by then, so it is contaminated as a
           before-picture. It is kept only when nothing earlier exists, it never
           replaces an earlier-day reading, and the PAIR carries the flag so the
           two kinds can be measured apart. */
        /* Only a QUALITY-VALID exact-contract quote is written as a before-picture
           (docs/172). A rejected one is kept in state.ivRejected with its reasons and
           never replaces a valid earlier one. A legacy (schema 1) before-picture has no
           strike or expiry, so a valid schema-2 quote replaces it on a pre-event day. */
        {
          const prevB = this.state.ivBefore[key];
          const q = this.quoteFor(m, 'BEFORE', { latest, calendar });
          if (q.phaseReason) {
            if (!prevB) out.iv.skipped.push({ key, phase: 'BEFORE', why: q.phaseReason });
          } else if (q.reasons.length) {
            this.state.ivRejected[key] = { phase: 'BEFORE', at: out.at, reasons: q.reasons };
            (out.iv.rejected || (out.iv.rejected = [])).push({ key, phase: 'BEFORE', reasons: q.reasons });
            if (!prevB) out.iv.skipped.push({ key, phase: 'BEFORE', why: q.reasons.join(', ') });
          } else {
            const quote = q.quote;
            const sameDay = quote.recordDay === m.date;
            const prevMs = prevB ? timeMs(prevB.captureAt || prevB.at) : null;
            const newer = !prevB || prevMs === null || timeMs(quote.captureAt) > prevMs;
            const prevLegacy = prevB && prevB.schemaVersion !== QUOTE_SCHEMA;
            const replaces = prevB && newer && !sameDay && (!prevB.sameDay || prevLegacy);
            if (!prevB || replaces) {
              const row = { ...quote, sameDayAsEvent: sameDay, capture: prevB ? (prevB.captures || 1) + 1 : 1,
                            supersedes: prevB ? (prevB.captureAt || prevB.at || null) : null };
              const w = this._appendIv(row);
              if (!w.ok) out.errors.push(`iv before ${key}: not written (${w.error}) — state not advanced, retried next scan`);
              else {
                this.state.ivBefore[key] = { ...row, sameDay, captures: row.capture };
                delete this.state.ivRejected[key];
                (prevB ? (out.iv.beforeRefreshed || (out.iv.beforeRefreshed = [])) : out.iv.before).push(key);
              }
            }
          }
        }
      } catch (e) { out.errors.push(`${key}: ${e.message}`); }
    }

    /* THE PAIR: the SAME contract after the event (docs/172).
       The AFTER quote is read on the BEFORE strike and must carry the BEFORE expiry;
       a moved ATM is never substituted. The pair — both quotes inside it — is ONE
       line, so it is on disk whole or not at all, and state advances only after the
       write succeeded. A pair is `valid` only when both quotes passed quality, the
       contract is identical, and the before-picture was not taken on the event day. */
    for (const key of Object.keys(this.state.ivBefore)) {
      if (this.state.ivAfter[key]) continue;
      const [symbol, date] = key.split('|');
      if (date >= today) continue;
      try {
        const b = this.state.ivBefore[key];
        const daysAfter = Math.round((Date.parse(today) - Date.parse(date)) / 86400e3);
        const pairBase = { schemaVersion: QUOTE_SCHEMA, phase: 'PAIR', pairId: key, symbol, eventDate: date,
                           strict: null, strictWhy: STRICT_WHY, before: b };
        const finalize = (after, valid, reasons) => {
          const ivB = b.ivMean ?? b.atmIv ?? null, ivA = after ? after.ivMean : null;
          const pair = { ...pairBase, valid, reasons, after: after || null,
                         /* valid here = same contract + quality; without vendor quote times it is a
                            RESEARCH note and never counts toward the 30 strict pairs */
                         pairClass: valid ? 'RESEARCH' : 'REJECTED', countsTowardTarget: false,
                         contract: b.contract || { symbol, expiry: b.expiry ?? null, strike: b.strike ?? null },
                         ivBefore: ivB, ivAfter: ivA,
                         ivChangePts: ivB !== null && ivA !== null ? r2(ivA - ivB) : null,
                         ivChangePct: ivB && ivA !== null ? r2(((ivA - ivB) / ivB) * 100) : null,
                         beforeAt: b.captureAt || b.at || null, afterAt: after ? after.captureAt : null,
                         beforeSameDay: !!b.sameDay, beforeCaptures: b.captures || 1 };
          const w = this._appendIv(pair);
          if (!w.ok) { out.errors.push(`iv pair ${key}: not written (${w.error}) — state not advanced, retried next scan`); return; }
          this.state.ivAfter[key] = { at: new Date(this.now()).toISOString(), valid, reasons, ivAfter: ivA, afterAt: pair.afterAt };
          delete this.state.ivRejected[key];
          (valid ? out.iv.after : (out.iv.pairRejected || (out.iv.pairRejected = []))).push(valid ? key : { key, reasons });
        };
        if (b.schemaVersion !== QUOTE_SCHEMA || b.strike === null || b.strike === undefined || !b.expiry) {
          finalize(null, false, ['BEFORE_CONTRACT_UNKNOWN — a legacy before-picture recorded no strike or expiry; no historical quote is reconstructed']);
          continue;
        }
        const q = this.quoteFor({ symbol, date }, 'AFTER', { latest, strike: b.strike, calendar });
        if (q.phaseReason) { out.iv.skipped.push({ key, phase: 'AFTER', why: q.phaseReason }); continue; }
        const reasons = [...q.reasons];
        if (q.quote && q.quote.expiry && q.quote.expiry !== b.expiry) reasons.push(`EXPIRY_MISMATCH (before ${b.expiry}, after ${q.quote.expiry})`);
        if (reasons.length) {
          if (daysAfter > QUOTE_RULES.afterWindowDays) {
            finalize(q.quote, false, [`NO_VALID_AFTER_QUOTE within ${QUOTE_RULES.afterWindowDays} days`, ...reasons]);
          } else {
            this.state.ivRejected[key] = { phase: 'AFTER', at: out.at, reasons };
            (out.iv.rejected || (out.iv.rejected = [])).push({ key, phase: 'AFTER', reasons });
            out.iv.skipped.push({ key, phase: 'AFTER', why: reasons.join(', ') });
          }
          continue;
        }
        finalize(q.quote, !b.sameDay, b.sameDay ? ['BEFORE_ON_EVENT_DAY — the outcome may already have been public'] : []);
      } catch (e) { out.errors.push(`iv after ${key}: ${e.message}`); }
    }

    /* A meeting that was alerted and is no longer listed: postponed, cancelled
       or revised. Only judged when the last calendar refresh succeeded. */
    try {
      const st = calendar.status();
      const trusted = !!(st && st.lastRefresh && st.lastRefresh.bmOk);
      if (trusted) {
        for (const [key, a] of Object.entries(this.state.alerted)) {
          if (a.date < today || this.state.changed[key]) continue;
          const [symbol, date] = key.split('|');
          if (calendar.meeting(symbol, date)) continue;
          const row = { id: `bm-changed:${symbol}:${date}`, kind: 'catalyst', title: `${symbol} board meeting on ${date} is no longer listed`,
                        body: 'The meeting this inbox warned about has left the exchange calendar: postponed, cancelled or the date was revised. '
                            + 'The registered forecast stands and will be scored as recorded; treat its result with that in mind.' };
          const r = await alerter.send(row);
          if (r && r.delivered) { this.state.changed[key] = { at: out.at }; out.changed.push(row.id); }
        }
      }
    } catch (e) { out.errors.push(`changed: ${e.message}`); }

    try { out.collector = await this.collector({ alerter }); } catch (e) { out.errors.push(`collector: ${e.message}`); }

    if (!this._save()) out.errors.push(`state not saved: ${this._saveError}`);
    this.last = out;
    return out;
  }

  status() {
    return { file: this.file, ivFile: this.ivFile, newsDir: this.newsDir, saveError: this._saveError,
             stateError: this.stateError,
             stateNote: this.stateError ? 'the state file could not be read; this process started from an EMPTY state and may repeat alerts it already sent' : null,
             counts: { alerted: Object.keys(this.state.alerted).length, forecasted: Object.keys(this.state.forecasted).length,
                       changed: Object.keys(this.state.changed).length, ivBefore: Object.keys(this.state.ivBefore).length,
                       ivAfter: Object.keys(this.state.ivAfter).length, collectorAlerts: Object.keys(this.state.collectorAlerted).length },
             last: this.last, measured: MEASURED };
  }
}

module.exports = { FoWatch, MEASURED, THRESHOLD_PCT, measuredFingerprint, istDate, nextWeekday, prevWeekday, meetingOpenMs, meetingResolveIso,
                   buildIvQuote, timeMs, QUOTE_RULES, QUOTE_SCHEMA };
