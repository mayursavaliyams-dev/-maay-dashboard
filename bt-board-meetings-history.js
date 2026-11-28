'use strict';
/**
 * bt-board-meetings-history — twelve years of NSE board meetings, for the S4
 * companion study of docs/191 ("a results board meeting on t+1, announced by
 * the close of t"). This file collects and validates DATA. It computes no lift
 * and reads no price, so it cannot leak a test-period result.
 *
 * SOURCE
 *   https://www.nseindia.com/api/corporate-board-meetings?index=equities
 *     &from_date=DD-MM-YYYY&to_date=DD-MM-YYYY
 *   The same endpoint, headers and cookie warm-up catalyst-calendar.js uses
 *   (page GET for the session cookie, then the API with Referer + Cookie; a
 *   failure re-warms the cookie). The window filters on the MEETING date
 *   (bm_date), so month windows are disjoint. Probed 2026-10-08: a full month
 *   is NOT truncated (Aug-2023 = 3,072 rows = 2,883 + 189 for its two halves),
 *   and history is served back to 2002 (receipt time from ~2008, NSE
 *   dissemination time from at least 2014-08).
 *
 * SYMBOLS ARE USUALLY TODAY'S, NOT THE DAY'S
 *   NSE files most historical meetings under the company's CURRENT symbol
 *   (CADILAHC's 2015 meetings come back as ZYDUSLIFE, SSLT's as VEDL). Not
 *   always: 12 ISINs carry meetings under two feed symbols (AVANTI/AVANTIFEED,
 *   TTKHEALTH/TTKHLTCARE, DVL/DTIL ...), i.e. the old symbol's history was not
 *   re-filed. None of them is in bt-data/bhav-stocks. The ISIN (sm_isin) is
 *   kept on every row so a join can be cross-checked by ISIN. A bhavcopy
 *   symbol-of-the-day must be mapped forward before joining. The map is built
 *   from NSE's own archive file content/equities/symbolchange.csv (cached as
 *   bt-data/nse-symbolchange.csv) plus one share-class alias (TATAMTRDVR's
 *   board is Tata Motors' board; its own rows start only 2017-02), and written,
 *   for every F&O symbol seen in bt-data/bhav-stocks, to
 *   bt-data/board-meetings-symbol-map.json. `toNseSym(sym, date)` below is the
 *   same mapping, exported for the S4 join.
 *
 * COVERAGE HOLES (the feed does not carry every company)
 *   MCX and ABBOTINDIA have no rows at all; NESTLEIND has none before
 *   2023-10-19. A stock-month with no meeting is therefore NOT the same as a
 *   stock-month the feed covers and that had no meeting. For every F&O
 *   stock-month (bhav-stocks, first trading day of the month) the stock is
 *   "covered" when the feed holds a results meeting of it within +-100 days;
 *   the uncovered ones are written to bt-data/board-meetings-coverage.json and
 *   S4 must drop them from BOTH groups (never count them as "no meeting").
 *
 * POLITENESS (the live bot shares this IP with NSE)
 *   >= 3 s between ANY two requests (default 3.5 s, measured from the end of
 *   the previous one), exponential back-off on failure (6, 12, 24, 48 s) with a
 *   cookie re-warm, and a full stop after 5 consecutive failures — what was
 *   fetched is kept and built. No broker API is touched.
 *
 * RESUMABLE
 *   Each month's raw JSON is cached verbatim under
 *   bt-data/board-meetings-raw/YYYY-MM.json. A month is reused only when it
 *   was fetched after it ended and returned at least one row; the running
 *   month (and an empty answer) is fetched again on the next run.
 *
 * OUTPUT
 *   bt-data/board-meetings.json   one row per (sym, meetingDate), sorted:
 *       {sym, isin, meetingDate, announcedAt, receivedAt, purpose, isResults,
 *        resultsAnnouncedAt?, changeNotice, changeNoticeAt?, cancelledAt?,
 *        movedTo?, movedFrom?, derived?}       (? = written only when set; absent = null)
 *   bt-data/board-meetings-symbol-map.json   bhavcopy symbol -> NSE symbol.
 *   bt-data/board-meetings-coverage.json     F&O stock-months the feed does not cover.
 *   bt-data/board-meetings-history-result.json   the validation below.
 *
 *   announcedAt   NSE's DISSEMINATION time (sysTime), ISO with +05:30 — when the
 *                 public could know — of the EARLIEST intimation for the row.
 *                 Falls back to the receipt time when absent.
 *   receivedAt    the exchange RECEIPT time (bm_timestamp) of that same filing.
 *   isResults     any intimation for this meeting names financial results.
 *   resultsAnnouncedAt  earliest announcedAt among intimations CLASSED RESULTS.
 *                 S4's "announced by the close of t" must use this field, not
 *                 announcedAt (a meeting first called for something else can
 *                 add results later).
 *   changeNotice  a reschedule / postpone / adjourn / defer / prepone / cancel
 *                 notice touches this (sym, date): one pattern (CHANGE_RE) is
 *                 run on purpose AND description, or the row is one end of a
 *                 linked move (below).
 *   changeNoticeAt  earliest dissemination time of such a notice.
 *   cancelledAt   the meeting on this date was moved away or called off, public
 *                 from this time. S4 counts a meeting on t+1 only when
 *                 resultsAnnouncedAt <= close(t) < cancelledAt (or no cancelledAt).
 *   movedTo / movedFrom  the other end of a linked move.
 *   derived       true: no intimation was filed under this date; the row exists
 *                 only because a change notice filed under another date names
 *                 it as the new date.
 *
 *   Linking a change notice. Its text names the original and the new date
 *   ("a Board meeting to be held on <orig> has been re-scheduled ... will be
 *   held on <new>"; "scheduled to be held <orig> ... has now informed ... will
 *   now be held on <new>"; "convened on <orig> has been preponed to <new>").
 *   NSE files the notice under EITHER date — measured on the raw rows: mostly
 *   the NEW date in 2014-2017 and 2025-2026, mostly the ORIGINAL date in
 *   2018-2024 — so the parser reads the dates from the text, the original is
 *   the date named before the change verb, the new is the first date after
 *   it, and the notice must be filed under one of the two. Then (sym, orig)
 *   gets cancelledAt = the notice's dissemination time and (sym, new) gets the
 *   notice as one of its intimations (created, derived, when absent). A notice
 *   that names its own date with no new date ("stands cancelled", "has been
 *   postponed") cancels its own row. Dates after "ended", "dated", "till",
 *   "from" (unless "postponed from") and more than 200 days from the row's date
 *   are ignored. Notices the parser cannot place stay flagged but unlinked;
 *   the counts per kind and year are printed.
 *
 *   Several intimations for the same (sym, meetingDate) are merged: the
 *   EARLIEST announcedAt wins (that is when it was first known), purposes are
 *   joined, the booleans are OR-ed.
 *
 * EVENT DAY (stated here because this file cannot decide it)
 *   meetingDate is the day of the board meeting, not the session whose price
 *   reacts: a weekend/holiday meeting, or results released after 15:30, move
 *   the reaction to a later session, and the feed carries no outcome filing
 *   time. S4 primary: t+1 = meetingDate (a trading day). S4 pre-declared
 *   sensitivity: t+1 = the first trading session strictly after meetingDate
 *   (weekend and holiday meetings land on the next session). Both are counted
 *   in validation.s4Feasibility.
 *
 * RUN
 *   node bt-board-meetings-history.js --probe        how far back NSE serves
 *   node bt-board-meetings-history.js                fetch 2014-09..2026-10, build, validate
 *   node bt-board-meetings-history.js --build        build + validate from the cache only
 *   options: --from=YYYY-MM --to=YYYY-MM --gap-ms=3500 --refetch
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BT = path.join(__dirname, 'bt-data');
const RAW_DIR = path.join(BT, 'board-meetings-raw');
const OUT = path.join(BT, 'board-meetings.json');
const RESULT = path.join(BT, 'board-meetings-history-result.json');
const PROBE_OUT = path.join(BT, 'board-meetings-probe.json');
const SYMMAP_OUT = path.join(BT, 'board-meetings-symbol-map.json');
const COVERAGE_OUT = path.join(BT, 'board-meetings-coverage.json');
const SYMCHG_CSV = path.join(BT, 'nse-symbolchange.csv');
const STK_DIR = path.join(BT, 'bhav-stocks');

const PAGE = 'https://www.nseindia.com/companies-listing/corporate-filings-board-meetings';
const API = 'https://www.nseindia.com/api/corporate-board-meetings?index=equities';
const SYMCHG_URL = 'https://nsearchives.nseindia.com/content/equities/symbolchange.csv';
const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
    + '(KHTML, like Gecko) Chrome/124 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
};
const TIMEOUT_MS = 45000;
const MAX_CONSECUTIVE_FAILURES = 5;
const TEST_FROM = '2021-01-01';                      // docs/191 §5: train 2014-09..2020-12, test 2021-01..
const COVERAGE_WINDOW_DAYS = 100;                    // a results meeting within +-100 days = the feed covers the stock that month
const LINK_MAX_DAYS = 200;                           // a date in a change notice further than this from the row's date is ignored

/** Share classes whose board is another symbol's board (same company). Applied before the symbol-change map. */
const SHARE_CLASS_PARENT = { TATAMTRDVR: 'TATAMOTORS' };

/* ── args ─────────────────────────────────────────────────────────────────── */
const ARGS = process.argv.slice(2);
const flag = (n) => ARGS.includes('--' + n);
const opt = (n, d) => { const a = ARGS.find((x) => x.startsWith('--' + n + '=')); return a ? a.split('=')[1] : d; };
const FROM_M = opt('from', '2014-09');
const TO_M = opt('to', '2026-10');
const GAP_MS = Math.max(3000, Number(opt('gap-ms', 3500)) || 3500);   // never below 3 s
const TODAY = new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);   // IST date

/* ── deviations from docs/191, printed and saved ─────────────────────────── */
const DEVIATIONS = [
  'S4 data only: this script builds bt-data/board-meetings.json and validates it; it computes no lift (the S4 test itself is a separate step).',
  'announcedAt = NSE dissemination time (sysTime), the moment the public could know. Fields beyond the requested schema {sym, meetingDate, announcedAt, purpose, isResults}: isin, receivedAt (exchange receipt), resultsAnnouncedAt, changeNotice, changeNoticeAt, cancelledAt, movedTo, movedFrom, derived.',
  'isResults is a regex classifier on purpose + description (financial result(s) / result(s) / (un)audited ... financial|accounts|results / quarterly|half-yearly|annual accounts); docs/191 says "results board meeting" without defining one. Purpose classes are printed for audit.',
  'S4 must use resultsAnnouncedAt (earliest intimation CLASSED RESULTS) for "announced by the close of t", not announcedAt (earliest intimation of any kind for that date).',
  'Several intimations for one (sym, meetingDate) are merged into one row: earliest announcedAt, purposes joined, booleans OR-ed, earliest change-notice and cancellation times kept.',
  'Meeting changes: one pattern (CHANGE_RE) on purpose AND description flags changeNotice; a regex parser reads the original and new dates from the notice text and links them (cancelledAt on the original, the notice merged into / creating the new date). NSE files the notice under the NEW date in most 2014-2017 and 2025-2026 rows and under the ORIGINAL date in most 2018-2024 rows; the link handles both. Notices it cannot place stay flagged, unlinked (counts printed). S4 counts a meeting on t+1 only when resultsAnnouncedAt <= close(t) < cancelledAt.',
  'sym is NSE\'s CURRENT symbol for the company (NSE re-files most history under it; 12 ISINs are the exception, none in F&O). A date-aware map from the bhavcopy symbol-of-the-day is built from NSE\'s symbolchange.csv archive file (one extra archive request) plus the share-class alias TATAMTRDVR -> TATAMOTORS (same board; the DVR\'s own rows start 2017-02); the S4 join must use it. isin is kept for a cross-check.',
  'Feed coverage: MCX and ABBOTINDIA have no rows, NESTLEIND none before 2023-10-19. F&O stock-months with no results meeting within +-100 days are written to bt-data/board-meetings-coverage.json; S4 must drop them from both groups instead of reading them as "no meeting".',
  'Event day = meetingDate (the meeting, not the price reaction; the feed has no results-release time, and the corporate-announcements archive was not fetched). S4 primary t+1 = meetingDate; pre-declared sensitivity t+1 = first trading session strictly after meetingDate (weekend/holiday meetings move to the next session).',
  'The file covers every NSE-listed company, not only F&O stocks; F&O membership for validation and coverage comes from bt-data/bhav-stocks on the first trading day of each month (monthly sample, not daily).',
  'purpose is trimmed to 200 characters to keep the file small; optional fields are written only when set.',
];

/* ── small helpers ────────────────────────────────────────────────────────── */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const pad2 = (n) => String(n).padStart(2, '0');
/** "23-Oct-2026" / "23-OCT-2026" -> "2026-10-23"; anything else -> null (never a guessed date). */
function isoOf(s) {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(String(s || '').trim());
  if (!m) return null;
  const mon = MON[m[2].toLowerCase()];
  return mon === undefined ? null : `${m[3]}-${pad2(mon + 1)}-${pad2(m[1])}`;
}
/** "27-Sep-2023 20:46:50" -> "2023-09-27T20:46:50+05:30"; else null. */
function isoTs(s) {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(s || '').trim());
  if (!m) return null;
  const mon = MON[m[2].toLowerCase()];
  if (mon === undefined || +m[4] > 23 || +m[5] > 59) return null;
  return `${m[3]}-${pad2(mon + 1)}-${pad2(m[1])}T${pad2(m[4])}:${m[5]}:${m[6] || '00'}+05:30`;
}
const nseDate = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
function monthsBetween(a, b) {
  const out = [];
  let [y, m] = a.split('-').map(Number);
  const [y2, m2] = b.split('-').map(Number);
  while (y < y2 || (y === y2 && m <= m2)) { out.push(`${y}-${pad2(m)}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}
function monthWindow(ym) {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${pad2(last)}` };
}
const dayDiff = (a, b) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400e3);
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const writeAtomic = (f, s) => { fs.writeFileSync(f + '.tmp', s); fs.renameSync(f + '.tmp', f); };
const tsLess = (a, b) => !!a && (!b || Date.parse(a) < Date.parse(b));   // a earlier than b (b null = +inf)
const eraOf = (d) => (d < TEST_FROM ? 'train' : 'test');

/* ── the NSE client: one request at a time, >= GAP_MS apart ───────────────── */
class Nse {
  constructor(gapMs) { this.gapMs = gapMs; this.cookie = ''; this.lastEnd = 0; this.requests = 0; }
  async _get(url, headers) {
    const wait = this.lastEnd + this.gapMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.requests++;
    try {
      const r = await fetch(url, { headers: { ...UA, ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const txt = await r.text();
      return { status: r.status, ok: r.ok, txt, headers: r.headers };
    } finally { this.lastEnd = Date.now(); }
  }
  async warm() {
    const r = await this._get(PAGE, { Accept: 'text/html,application/xhtml+xml' });
    const set = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
    this.cookie = set.map((c) => String(c).split(';')[0]).join('; ');
    return r.status;
  }
  /** @returns {{ok:boolean, status:number|null, rows?:object[], reason?:string, url:string}} */
  async window(from, to) {
    const url = `${API}&from_date=${nseDate(from)}&to_date=${nseDate(to)}`;
    try {
      if (!this.cookie) await this.warm();
      const r = await this._get(url, { Accept: '*/*', Referer: PAGE, ...(this.cookie ? { Cookie: this.cookie } : {}) });
      if (!r.ok) return { ok: false, status: r.status, reason: 'HTTP_' + r.status, url };
      let j;
      try { j = JSON.parse(r.txt); } catch (e) { return { ok: false, status: r.status, reason: `NOT_JSON (${r.txt.length} bytes)`, url }; }
      const rows = Array.isArray(j) ? j : (j && Array.isArray(j.data) ? j.data : null);
      if (!rows) return { ok: false, status: r.status, reason: 'UNEXPECTED_SHAPE', url };
      return { ok: true, status: r.status, rows, url };
    } catch (e) {
      return { ok: false, status: null, reason: 'UNREACHABLE: ' + (e && e.message), url };
    }
  }
  /** One archive file (nsearchives), same gap. */
  async archive(url) {
    try {
      const r = await this._get(url, { Accept: 'text/csv,*/*', Referer: 'https://www.nseindia.com/' });
      return r.ok ? { ok: true, txt: r.txt } : { ok: false, reason: 'HTTP_' + r.status };
    } catch (e) { return { ok: false, reason: 'UNREACHABLE: ' + (e && e.message) }; }
  }
}

/* ── cache ────────────────────────────────────────────────────────────────── */
const cacheFile = (ym) => path.join(RAW_DIR, `${ym}.json`);
function readCache(ym) {
  try { return JSON.parse(fs.readFileSync(cacheFile(ym), 'utf8')); } catch (_) { return null; }
}
/** Final = fetched after the month ended, and NSE returned rows. */
function isFinal(c) {
  return !!(c && Array.isArray(c.rows) && c.rows.length > 0 && c.fetchedAt && c.fetchedAt.slice(0, 10) > c.to);
}

/* ── fetch loop with back-off ─────────────────────────────────────────────── */
async function fetchMonths(months, nse, { refetch = false } = {}) {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  const log = { requested: months.length, reused: 0, fetched: 0, failures: [], stoppedAt: null };
  let consecutive = 0;
  for (const ym of months) {
    const prev = readCache(ym);
    if (!refetch && isFinal(prev)) { log.reused++; continue; }
    const { from, to } = monthWindow(ym);
    for (;;) {
      const res = await nse.window(from, to);
      if (res.ok) {
        consecutive = 0;
        writeAtomic(cacheFile(ym), JSON.stringify({ month: ym, from, to, fetchedAt: new Date().toISOString(), status: res.status, url: res.url, rows: res.rows }));
        log.fetched++;
        process.stdout.write(`  ${ym}  ${String(res.rows.length).padStart(5)} rows   (requests so far ${nse.requests})\n`);
        break;
      }
      consecutive++;
      log.failures.push({ month: ym, reason: res.reason, at: new Date().toISOString() });
      process.stdout.write(`  ${ym}  FAILED ${res.reason}  (consecutive ${consecutive})\n`);
      if (consecutive >= MAX_CONSECUTIVE_FAILURES) { log.stoppedAt = ym; return log; }
      nse.cookie = '';                                      // re-warm on every failure
      await sleep(3000 * 2 ** consecutive);                 // 6, 12, 24, 48 s
    }
  }
  return log;
}

/* ── probe: how far back is history served? ───────────────────────────────── */
async function probe(nse) {
  const windows = ['2014-09', '2017-08', '2020-08', '2023-08', '2014-08', '2012-01', '2010-01', '2008-01', '2005-01', '2002-01'];
  const out = [];
  let consecutive = 0;
  for (const ym of windows) {
    const { from, to } = monthWindow(ym);
    const c = readCache(ym);
    let res;
    if (isFinal(c)) res = { ok: true, status: c.status, rows: c.rows, cached: true };
    else res = await nse.window(from, to);
    if (!res.ok) {
      consecutive++;
      out.push({ month: ym, ok: false, reason: res.reason });
      console.log(`  probe ${ym}: FAILED ${res.reason}`);
      if (consecutive >= MAX_CONSECUTIVE_FAILURES) break;
      nse.cookie = ''; await sleep(3000 * 2 ** consecutive); continue;
    }
    consecutive = 0;
    if (ym >= FROM_M && ym <= TO_M && !res.cached && res.rows.length) {
      fs.mkdirSync(RAW_DIR, { recursive: true });
      writeAtomic(cacheFile(ym), JSON.stringify({ month: ym, from, to, fetchedAt: new Date().toISOString(), status: res.status, url: res.url, rows: res.rows }));
    }
    const dates = res.rows.map((x) => isoOf(x.bm_date)).filter(Boolean).sort();
    const rec = { month: ym, ok: true, rows: res.rows.length, first: dates[0] || null, last: dates[dates.length - 1] || null,
                  withSysTime: res.rows.filter((x) => isoTs(x.sysTime)).length, withReceipt: res.rows.filter((x) => isoTs(x.bm_timestamp)).length };
    out.push(rec);
    console.log(`  probe ${ym}: ${rec.rows} rows, meeting dates ${rec.first}..${rec.last}, sysTime ${rec.withSysTime}, receipt ${rec.withReceipt}${res.cached ? ' (cache)' : ''}`);
  }
  const served = out.filter((r) => r.ok && r.rows > 0).map((r) => r.month).sort();
  const empty = out.filter((r) => r.ok && r.rows === 0).map((r) => r.month).sort();
  const res = { probedAt: new Date().toISOString(), windows: out, earliestServedMonthProbed: served[0] || null, emptyMonths: empty };
  writeAtomic(PROBE_OUT, JSON.stringify(res, null, 1));
  console.log(`  earliest probed month with rows: ${res.earliestServedMonthProbed}; empty: ${empty.join(', ') || 'none'}`);
  return res;
}

/* ── symbol changes: bhavcopy symbol-of-the-day -> NSE's current symbol ───── */
/** Parse NSE symbolchange.csv: "company,OLD,NEW,DD-MON-YYYY" (company may contain commas; no header). */
function parseSymbolChanges(txt) {
  const out = [];
  for (const line of String(txt || '').split(/\r?\n/)) {
    const f = line.split(',');
    if (f.length < 4) continue;
    const date = isoOf(f[f.length - 1]);
    const oldS = f[f.length - 3].trim().toUpperCase(), newS = f[f.length - 2].trim().toUpperCase();
    if (!date || !oldS || !newS || oldS === newS) continue;
    out.push({ old: oldS, new: newS, date, company: f.slice(0, f.length - 3).join(',').trim() });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.old.localeCompare(b.old));
}
function loadSymbolChanges() {
  try { return parseSymbolChanges(fs.readFileSync(SYMCHG_CSV, 'utf8')); } catch (_) { return null; }
}
async function ensureSymbolChanges(nse, refetch) {
  if (!refetch && fs.existsSync(SYMCHG_CSV)) return { fetched: false };
  const r = await nse.archive(SYMCHG_URL);
  if (!r.ok) return { fetched: false, error: r.reason };
  const parsed = parseSymbolChanges(r.txt);
  if (parsed.length < 100) return { fetched: false, error: `only ${parsed.length} parsable rows — not saved` };
  writeAtomic(SYMCHG_CSV, r.txt);
  return { fetched: true, rows: parsed.length };
}
/**
 * The NSE symbol (today's) of the company whose bhavcopy symbol was `sym` on
 * `date`. A share class listed in SHARE_CLASS_PARENT is first replaced by its
 * parent (same board). A change dated D means the NEW symbol trades from D, so
 * a symbol seen on `date` changed only if D > date. Later changes are chained
 * (D' >= D).
 */
function makeMapper(changes) {
  const byOld = new Map();
  for (const c of changes || []) (byOld.get(c.old) || byOld.set(c.old, []).get(c.old)).push(c);
  return function toNseSym(sym, date) {
    let cur = String(sym || '').toUpperCase(), d = date, strict = true;
    if (SHARE_CLASS_PARENT[cur]) cur = SHARE_CLASS_PARENT[cur];
    for (let i = 0; i < 10; i++) {
      const next = (byOld.get(cur) || []).find((c) => (strict ? c.date > d : c.date >= d));
      if (!next) break;
      cur = next.new; d = next.date; strict = false;
    }
    return cur;
  };
}

/* ── classification ───────────────────────────────────────────────────────── */
const RESULTS_RE = /financial\s+results?|\bresults?\b|(?:un)?-?audited\s+(?:standalone\s+|consolidated\s+)*(?:financial|accounts|results)|(?:quarterly|half[- ]yearly|annual)\s+(?:financial\s+)?accounts/i;
/** One pattern for "this meeting's date changed", run on purpose AND description. */
const CHANGE_RE = /re-?schedul|postpone|adjourn|\bdefer|\bprepone|\bcancell?ed\b|cancell?ation\s+of\s+(?:the\s+)?(?:board\s+)?meeting|change\s+in\s+(?:the\s+)?date\s+of\s+(?:the\s+)?board/i;
/** Boilerplate that contains a change word but announces no change; removed before CHANGE_RE runs. */
const CHANGE_NOT_RE = /no\s+change\s+in\s+the\s+date|any\s+adjournments?\s+or\s+reschedul\w*\s+thereof|adjourned\s+(?:annual\s+general\s+meeting|agm|egm|extra-?ordinary\s+general\s+meeting)|deferred\s+tax/gi;
const EXPLICIT_CANCEL_RE = /\bcancell?ed\b|cancell?ation\s+of\s+(?:the\s+)?(?:board\s+)?meeting|sine\s+die|indefinitely|(?:until|till)\s+further\s+notice/i;
function isChangeText(t) { return CHANGE_RE.test(String(t || '').replace(CHANGE_NOT_RE, ' ')); }
function purposeClass(t) {
  const s = String(t || '').toLowerCase();
  if (RESULTS_RE.test(s)) return 'RESULTS';
  if (/buy ?back/.test(s)) return 'BUYBACK';
  if (/bonus|split|sub-division/.test(s)) return 'BONUS_SPLIT';
  if (/dividend/.test(s)) return 'DIVIDEND';
  if (/fund rais|raising of fund|ncd|debenture|qip|preferential|rights issue/.test(s)) return 'FUND_RAISING';
  if (/merger|amalgamation|scheme of arrangement|demerger/.test(s)) return 'MERGER';
  return 'OTHER';
}

/* ── change-notice parser: which date moved to which ──────────────────────── */
const MONTH_ALT = 'january|february|march|april|may|june|july|august|september|october|november|december|sept|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec';
const WEEKDAY_OPT = '(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day[\\s,]*)?';
const DATE_SRC = `\\b(?:(${MONTH_ALT})\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*,?\\s*(\\d{4})|(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:day\\s+of\\s+)?(${MONTH_ALT})\\.?\\s*,?\\s*(\\d{4})|(\\d{1,2})[-/.](\\d{1,2}|${MONTH_ALT})[-/.](\\d{4}))(?!\\d)`;
/** Where the text turns from "what was planned" to "what changed" (the first match wins). */
const SPLIT_RE = /\b(?:has|have|had)\s+now\s+inform(?:ed|s)?\b|\bnow,?\s+(?:the\s+company\s+)?(?:has\s+|have\s+)?inform(?:s|ed)?\b|\b(?:has|have|had)\s+(?:now\s+)?(?:been\s+)?(?:re-?scheduled|postponed|preponed|adjourned|deferred|cancell?ed|shifted|advanced)|\b(?:is|are|was|were|be|being|got|stands?)\s+(?:now\s+)?(?:being\s+)?(?:re-?scheduled|postponed|preponed|adjourned|deferred|cancell?ed|shifted|advanced)|\bdecide[ds]?\s+to\s+(?:defer|postpone|adjourn|re-?schedule)|\b(?:postponed|preponed|re-?scheduled|adjourned|deferred|shifted|advanced)(?:\s*(?:&|and)\s*re-?scheduled)?\s+(?:to|till|until)\b|\bfurther,?\s+the\s+company/i;
/** Fallback split when SPLIT_RE finds nothing: "<orig> will be held on <new>" — used only when a date comes before it. */
const SPLIT2_RE = /\bwill\s+(?:now\s+)?(?:be\s+)?(?:held|convened|scheduled?)\b/i;
/** A date right after "postponed from" / "instead of" is the ORIGINAL date. */
const FROM_ROLE_RE = new RegExp(`(?:(?:postponed|preponed|re-?scheduled|shifted|moved|changed|advanced|deferred)\\s+from|instead\\s+of|in\\s+place\\s+of)[\\s:,]*${WEEKDAY_OPT}$`, 'i');
/** Dates that are not meeting dates: period ends, letter dates ("dated X and Y" too), trading-window or record dates. */
const PRE_SKIP_RE = new RegExp(`(?:(?:ended|ending|dated|dt\\.?|w\\.?\\s?e\\.?\\s?f\\.?|effect\\s+from|from|till|until|upto|up\\s+to|record\\s+date|cut[- ]?off\\s+date|as\\s+(?:on|at)|book\\s+closure)[\\s.:,(-]*(?:on|of)?[\\s.:,(-]*|dated\\s+[^.]{0,30}\\d{4}\\s*(?:and|&|,)\\s*)${WEEKDAY_OPT}$`, 'i');
const CHANGE_VERB_TILL_RE = new RegExp(`(?:postponed|preponed|re-?scheduled|shifted|moved|changed|advanced|deferred|adjourned)\\s+(?:till|until)[\\s:,]*${WEEKDAY_OPT}$`, 'i');
/** Only the hour changed ("at 6 p.m. instead of 12 p.m.", "timing ... preponed from 4.00 p.m."). */
const TIME_CHANGE_RE = /\btim(?:e|ing)s?\b[^.]{0,80}?(?:changed|revised|preponed|postponed|re-?scheduled)|(?:changed|revised|preponed|postponed|re-?scheduled)[^.]{0,60}?\b(?:from|to|at)\s+\d{1,2}(?:[.:]\d{2})?\s*(?:a\.?\s?m|p\.?\s?m|hrs|hours)\b|(?:instead|in\s+place)\s+of\s+\d{1,4}(?:[.:]\d{2})?\s*(?:a\.?\s?m|p\.?\s?m|hrs|hours)\b/i;

function dateOfMatch(m) {
  let y, mo, d;
  if (m[1]) { mo = MON[m[1].slice(0, 3).toLowerCase()]; d = +m[2]; y = +m[3]; }
  else if (m[4]) { d = +m[4]; mo = MON[m[5].slice(0, 3).toLowerCase()]; y = +m[6]; }
  else { d = +m[7]; mo = /^\d+$/.test(m[8]) ? +m[8] - 1 : MON[m[8].slice(0, 3).toLowerCase()]; y = +m[9]; }
  if (mo === undefined || !(mo >= 0 && mo <= 11) || !(d >= 1 && d <= 31) || !(y >= 2000 && y <= 2100)) return null;
  const t = new Date(Date.UTC(y, mo, d));
  return t.getUTCMonth() === mo ? `${y}-${pad2(mo + 1)}-${pad2(d)}` : null;   // rejects 31-Jun
}

/**
 * Read the original and the new meeting date from a change notice.
 * @param {string} desc  bm_desc
 * @param {string} bm    the row's meeting date (ISO), used for the +-LINK_MAX_DAYS sanity window
 * @returns {{split:boolean, orig:string|null, to:string|null, prefix:string|null, restated:boolean, dates:number}}
 */
function parseChangeDates(desc, bm) {
  let body = String(desc || '').replace(/[^\x20-\x7E]+/g, ' ').replace(/\s+/g, ' ').trim();
  let prefix = null;
  const pm = /^[A-Za-z0-9&._-]+\s*:\s*(\d{1,2}-[A-Za-z]{3}-\d{4})\s*:/.exec(body);   // NSE template "SYM : <new date> :"
  if (pm) { prefix = isoOf(pm[1]); body = body.slice(pm[0].length); }
  const re = new RegExp(DATE_SRC, 'gi');
  const found = [];                                             // meeting-date mentions: {d, at, from}
  let m;
  while ((m = re.exec(body))) {
    const d = dateOfMatch(m);
    if (!d || Math.abs(dayDiff(d, bm)) > LINK_MAX_DAYS) continue;
    const pre = body.slice(Math.max(0, m.index - 60), m.index);
    if (FROM_ROLE_RE.test(pre)) { found.push({ d, at: m.index, from: true }); continue; }
    if (PRE_SKIP_RE.test(pre) && !CHANGE_VERB_TILL_RE.test(pre)) continue;
    found.push({ d, at: m.index, from: false });
  }
  let sm = SPLIT_RE.exec(body);
  if (!sm) { const s2 = SPLIT2_RE.exec(body); if (s2 && found.some((f) => !f.from && f.at < s2.index)) sm = s2; }
  const split = sm ? sm.index : -1;
  const before = found.filter((f) => !f.from && (split < 0 || f.at < split)).map((f) => f.d);
  const after = found.filter((f) => !f.from && split >= 0 && f.at >= split).map((f) => f.d);
  const fromRole = found.filter((f) => f.from).map((f) => f.d);
  const orig = before[0] || fromRole[0] || null;
  const to0 = after.find((d) => d !== orig) || null;
  const restated = !!orig && after.length > 0 && !to0;          // only the same date named again: a time/venue change
  let to = to0;
  if (!to && !restated && orig && prefix && prefix !== orig) to = prefix;
  return { split: split >= 0, orig, to, prefix, restated, timeOnly: TIME_CHANGE_RE.test(body), dates: new Set(found.map((f) => f.d)).size };
}

/**
 * What a change notice filed under `bm` does.
 * kinds: move {from,to} | cancel {from} | sameDate | ambiguous | noSplit | noOrig | noDates
 */
function linkOfNotice(desc, bm) {
  const p = parseChangeDates(desc, bm);
  if (!p.split) return { kind: 'noSplit', p };
  const { orig, to } = p;
  if (orig && to) return (bm === orig || bm === to) ? { kind: 'move', from: orig, to, filedUnder: bm === orig ? 'orig' : 'new', p } : { kind: 'ambiguous', p };
  if (orig) {
    if (bm !== orig) return { kind: 'move', from: orig, to: bm, filedUnder: 'new', p };
    if (p.restated || (p.timeOnly && !EXPLICIT_CANCEL_RE.test(String(desc || '')))) return { kind: 'sameDate', p };
    return { kind: 'cancel', from: orig, p };
  }
  if (to) return bm !== to ? { kind: 'move', from: bm, to, filedUnder: 'orig', p } : { kind: 'noOrig', p };
  if (p.prefix && p.prefix !== bm) return { kind: 'move', from: bm, to: p.prefix, filedUnder: 'orig', p };
  if (EXPLICIT_CANCEL_RE.test(String(desc || ''))) return { kind: 'cancel', from: bm, p };
  return { kind: 'noDates', p };
}

/* ── build ────────────────────────────────────────────────────────────────── */
function newRow(sym, meetingDate) {
  return { sym, isin: null, meetingDate, announcedAt: null, receivedAt: null, purposes: [], isResults: false, resultsAnnouncedAt: null,
           changeNotice: false, changeNoticeAt: null, cancelledAt: null, movedTo: null, movedFrom: null, movedInAt: null,
           derived: false, cls: new Set(), n: 0, isins: new Set() };
}
/** Merge one intimation into a row. */
function addIntimation(r, it) {
  r.n++;
  if (it.ann && tsLess(it.ann, r.announcedAt)) { r.announcedAt = it.ann; r.receivedAt = it.recT; }
  if (it.purpose && !r.purposes.includes(it.purpose)) r.purposes.push(it.purpose);
  if (it.cls === 'RESULTS') { r.isResults = true; if (it.ann && tsLess(it.ann, r.resultsAnnouncedAt)) r.resultsAnnouncedAt = it.ann; }
  if (it.isin) { r.isins.add(it.isin); if (!r.isin) r.isin = it.isin; }
  r.cls.add(it.cls);
  if (it.chg) { r.changeNotice = true; if (it.ann && tsLess(it.ann, r.changeNoticeAt)) r.changeNoticeAt = it.ann; }
}

function build(months) {
  const raw = [];
  const missing = [];
  const monthRows = {};
  const outsideWindow = [];
  const fieldValues = { meetingType: {}, intimationType: {} };
  let withOrig = 0, withProposed = 0;
  for (const ym of months) {
    const c = readCache(ym);
    if (!c || !Array.isArray(c.rows)) { missing.push(ym); continue; }
    monthRows[ym] = c.rows.length;
    for (const x of c.rows) {
      const d = isoOf(x.bm_date);
      if (d && (d < c.from || d > c.to)) outsideWindow.push({ month: ym, sym: x.bm_symbol, date: d });
      for (const k of Object.keys(fieldValues)) { const v = x[k] == null ? 'null' : String(x[k]); fieldValues[k][v] = (fieldValues[k][v] || 0) + 1; }
      if (x.oriiginalMeetingDate) withOrig++;
      if (x.proposedMeetingDate) withProposed++;
      raw.push(x);
    }
  }
  const bad = { noSym: 0, noDate: 0, noTs: 0 };
  const exact = new Set();
  let exactDup = 0, changeRaw = 0;
  const bySymDate = new Map();
  const notices = [];
  let srcSys = 0, srcReceipt = 0, srcNone = 0;
  for (const x of raw) {
    const sym = String(x.bm_symbol || '').trim().toUpperCase();
    const meetingDate = isoOf(x.bm_date);
    if (!sym) { bad.noSym++; continue; }
    if (!meetingDate) { bad.noDate++; continue; }
    const key = [sym, meetingDate, x.bm_purpose, x.bm_desc, x.bm_timestamp].join('|');
    if (exact.has(key)) { exactDup++; continue; }
    exact.add(key);
    const sysT = isoTs(x.sysTime), recT = isoTs(x.bm_timestamp);
    const ann = sysT || recT || null;
    if (sysT) srcSys++; else if (recT) srcReceipt++; else { srcNone++; bad.noTs++; }
    const purpose = String(x.bm_purpose || '').replace(/\s+/g, ' ').trim();
    const desc = String(x.bm_desc || '').replace(/\s+/g, ' ').trim();
    const cls = purposeClass(`${purpose} ${desc}`);
    const chg = isChangeText(`${purpose} || ${desc}`);
    const isin = String(x.sm_isin || '').trim().toUpperCase() || null;
    const it = { ann, recT, purpose, cls, chg, isin };
    if (chg) { changeRaw++; notices.push({ sym, bm: meetingDate, it, link: linkOfNotice(desc, meetingDate) }); }
    const k = `${sym}|${meetingDate}`;
    let r = bySymDate.get(k);
    if (!r) { r = newRow(sym, meetingDate); bySymDate.set(k, r); }
    addIntimation(r, it);
  }

  /* apply the links: first every new date (so a chain A->B->C finds B), then every cancellation */
  const linkStats = { byKind: {}, byYear: {}, createdRows: 0, origAbsent: 0, threeOrMoreDates: 0 };
  for (const n of notices) {
    const y = n.bm.slice(0, 4);
    const ys = linkStats.byYear[y] || (linkStats.byYear[y] = { notices: 0, move: 0, moveFiledUnderOrig: 0, moveFiledUnderNew: 0, cancel: 0, unlinked: 0 });
    ys.notices++;
    linkStats.byKind[n.link.kind] = (linkStats.byKind[n.link.kind] || 0) + 1;
    if (n.link.p && n.link.p.dates >= 3) linkStats.threeOrMoreDates++;
    if (n.link.kind === 'move') { ys.move++; if (n.link.filedUnder === 'orig') ys.moveFiledUnderOrig++; else ys.moveFiledUnderNew++; }
    else if (n.link.kind === 'cancel') ys.cancel++;
    else ys.unlinked++;
    if (n.link.kind !== 'move') continue;
    const k = `${n.sym}|${n.link.to}`;
    let r = bySymDate.get(k);
    if (!r) { r = newRow(n.sym, n.link.to); r.derived = true; bySymDate.set(k, r); linkStats.createdRows++; }
    if (n.link.to !== n.bm) addIntimation(r, n.it);              // filed under the original date: it is also an intimation of the new one
    r.changeNotice = true;
    if (n.it.ann && tsLess(n.it.ann, r.changeNoticeAt)) r.changeNoticeAt = n.it.ann;
    if (n.it.ann && tsLess(n.it.ann, r.movedInAt)) { r.movedInAt = n.it.ann; r.movedFrom = n.link.from; }
    else if (!r.movedFrom) r.movedFrom = n.link.from;
  }
  for (const n of notices) {
    if (n.link.kind !== 'move' && n.link.kind !== 'cancel') continue;
    const r = bySymDate.get(`${n.sym}|${n.link.from}`);
    if (!r) { linkStats.origAbsent++; continue; }
    r.changeNotice = true;
    if (n.it.ann && tsLess(n.it.ann, r.changeNoticeAt)) r.changeNoticeAt = n.it.ann;
    if (n.it.ann && tsLess(n.it.ann, r.cancelledAt)) { r.cancelledAt = n.it.ann; r.movedTo = n.link.kind === 'move' ? n.link.to : null; }
    else if (!n.it.ann && !r.cancelledAt) linkStats.cancelWithoutTime = (linkStats.cancelWithoutTime || 0) + 1;
  }

  const lo = monthWindow(months[0]).from, hi = monthWindow(months[months.length - 1]).to;
  const meetings = [...bySymDate.values()]
    .filter((r) => r.meetingDate >= lo && r.meetingDate <= hi)
    .sort((a, b) => a.meetingDate.localeCompare(b.meetingDate) || a.sym.localeCompare(b.sym));
  const rows = meetings.map((r) => {
    const o = { sym: r.sym, isin: r.isin, meetingDate: r.meetingDate, announcedAt: r.announcedAt, receivedAt: r.receivedAt,
                purpose: r.purposes.join(' | ').slice(0, 200), isResults: r.isResults };
    if (r.resultsAnnouncedAt) o.resultsAnnouncedAt = r.resultsAnnouncedAt;
    o.changeNotice = r.changeNotice;
    if (r.changeNoticeAt) o.changeNoticeAt = r.changeNoticeAt;
    if (r.cancelledAt) o.cancelledAt = r.cancelledAt;
    if (r.movedTo) o.movedTo = r.movedTo;
    if (r.movedFrom) o.movedFrom = r.movedFrom;
    if (r.derived) o.derived = true;
    return o;
  });
  const multi = meetings.filter((r) => r.n > 1);
  /* a date that was moved away and later moved back: cancelledAt alone would hide the reinstatement */
  const reinstated = meetings.filter((r) => r.cancelledAt && r.movedInAt && Date.parse(r.movedInAt) > Date.parse(r.cancelledAt));
  return {
    rows, meetings, missing, notices,
    stats: {
      rawRows: raw.length, exactDuplicates: exactDup, dropped: bad, rawRowsWithChangeNotice: changeRaw,
      outsideWindow: outsideWindow.length, outsideWindowExamples: outsideWindow.slice(0, 5),
      sameMeetingMultiIntimation: multi.length,
      multiIntimationExamples: multi.slice(0, 5).map((r) => ({ sym: r.sym, meetingDate: r.meetingDate, n: r.n, purposes: r.purposes.map((p) => p.slice(0, 80)) })),
      announcedSource: { sysTime: srcSys, receiptOnly: srcReceipt, none: srcNone },
      rawFieldValues: fieldValues, withOriginalMeetingDate: withOrig, withProposedMeetingDate: withProposed,
      links: linkStats,
      reinstatedAfterCancel: { n: reinstated.length, examples: reinstated.slice(0, 5).map((r) => ({ sym: r.sym, meetingDate: r.meetingDate, cancelledAt: r.cancelledAt, movedBackAt: r.movedInAt })) },
      rowsWithTwoIsins: meetings.filter((r) => r.isins.size > 1).length,
      monthRows,
    },
  };
}

/* ── F&O universe and trading days from bt-data/bhav-stocks ───────────────── */
function foUniverse() {
  let files = [];
  try { files = fs.readdirSync(STK_DIR).filter((f) => /^stk-\d{8}\.csv\.gz$/.test(f)).sort(); } catch (_) { /* absent */ }
  const tradingDays = files.map((f) => `${f.slice(4, 8)}-${f.slice(8, 10)}-${f.slice(10, 12)}`);
  const firstOfMonth = new Map();
  for (const d of tradingDays) if (!firstOfMonth.has(d.slice(0, 7))) firstOfMonth.set(d.slice(0, 7), d);
  const byMonth = new Map();
  for (const [ym, d] of firstOfMonth) {
    const txt = zlib.gunzipSync(fs.readFileSync(path.join(STK_DIR, `stk-${d.replace(/-/g, '')}.csv.gz`))).toString('utf8');
    const set = new Set();
    const lines = txt.split('\n');
    for (let i = 1; i < lines.length; i++) { const c = lines[i].indexOf(','); if (c < 0) continue; const e = lines[i].indexOf(',', c + 1); if (e > c) set.add(lines[i].slice(c + 1, e)); }
    byMonth.set(ym, { day: d, syms: set });
  }
  return { tradingDays, byMonth };
}

/** Per F&O bhav symbol: [{until: change date (exclusive) | null, nseSym}] wherever it differs from itself. */
function symbolMap(fo, changes, toNseSym) {
  const seen = new Set();
  for (const { syms } of fo.byMonth.values()) for (const s of syms) seen.add(s);
  const out = {};
  for (const s of [...seen].sort()) {
    const base = SHARE_CLASS_PARENT[s] || s;
    const dates = [...new Set(changes.filter((c) => c.old === base).map((c) => c.date))].sort();
    const segs = [];
    for (const d of dates) segs.push({ until: d, nseSym: toNseSym(s, dayBefore(d)) });
    segs.push({ until: null, nseSym: toNseSym(s, '9999-12-31') });
    if (segs.some((g) => g.nseSym !== s)) out[s] = segs;
  }
  return out;
}
const dayBefore = (iso) => addDays(iso, -1);

/** F&O stock-months whose company the feed does not cover (no results meeting within +-COVERAGE_WINDOW_DAYS). */
function coverageOf(rows, fo, toNseSym) {
  const resDates = new Map();
  for (const r of rows) if (r.isResults) (resDates.get(r.sym) || resDates.set(r.sym, []).get(r.sym)).push(r.meetingDate);
  for (const a of resDates.values()) a.sort();
  const hasNear = (a, d) => {
    if (!a) return false;
    const lo = addDays(d, -COVERAGE_WINDOW_DAYS), hi = addDays(d, COVERAGE_WINDOW_DAYS);
    let l = 0, h = a.length;
    while (l < h) { const m = (l + h) >> 1; if (a[m] < lo) l = m + 1; else h = m; }
    return l < a.length && a[l] <= hi;
  };
  const unc = {};
  let stockMonths = 0, uncovered = 0;
  const byEra = { train: { stockMonths: 0, uncovered: 0 }, test: { stockMonths: 0, uncovered: 0 } };
  for (const [ym, { day, syms }] of [...fo.byMonth].sort((a, b) => a[0].localeCompare(b[0]))) {
    for (const s of syms) {
      const ns = toNseSym ? toNseSym(s, day) : s;
      stockMonths++; byEra[eraOf(day)].stockMonths++;
      if (hasNear(resDates.get(ns), day)) continue;
      uncovered++; byEra[eraOf(day)].uncovered++;
      const u = unc[s] || (unc[s] = { nseSym: ns, months: [] });
      u.months.push(ym);
    }
  }
  const spans = Object.entries(unc).map(([s, u]) => ({ bhavSym: s, nseSym: u.nseSym, months: u.months.length, from: u.months[0], to: u.months[u.months.length - 1] }))
    .sort((a, b) => b.months - a.months || a.bhavSym.localeCompare(b.bhavSym));
  return { stockMonths, uncovered, byEra, uncoveredByBhavSym: unc, spans };
}

/* ── validation ───────────────────────────────────────────────────────────── */
function validate(built, fo, toNseSym, cov) {
  const { rows } = built;
  const V = {};
  /* F&O sets per month, raw (bhav symbol) and mapped to NSE's current symbol */
  const foRaw = new Map(), foMapped = new Map();
  for (const [ym, { day, syms }] of fo.byMonth) {
    foRaw.set(ym, syms);
    foMapped.set(ym, new Set([...syms].map((s) => (toNseSym ? toNseSym(s, day) : s))));
  }
  const isFo = (r) => { const s = foMapped.get(r.meetingDate.slice(0, 7)); return s ? s.has(r.sym) : null; };

  /* rows per year */
  const perYear = {};
  for (const r of rows) {
    const y = r.meetingDate.slice(0, 4);
    const p = perYear[y] || (perYear[y] = { meetings: 0, results: 0, symbols: new Set(), withAnnounced: 0, foMeetings: 0, foResults: 0, changeNotice: 0, cancelled: 0, derived: 0 });
    p.meetings++; if (r.isResults) p.results++; p.symbols.add(r.sym); if (r.announcedAt) p.withAnnounced++; if (r.changeNotice) p.changeNotice++;
    if (r.cancelledAt) p.cancelled++; if (r.derived) p.derived++;
    if (isFo(r)) { p.foMeetings++; if (r.isResults) p.foResults++; }
  }
  V.perYear = Object.fromEntries(Object.entries(perYear).map(([y, p]) => [y, { meetings: p.meetings, results: p.results, symbols: p.symbols.size,
    announcedKnownPct: pct(p.withAnnounced, p.meetings), foMeetings: p.foMeetings, foResults: p.foResults, changeNotice: p.changeNotice, cancelled: p.cancelled, derived: p.derived }]));
  V.distinctSymbols = new Set(rows.map((r) => r.sym)).size;
  V.rows = rows.length;
  V.resultsRows = rows.filter((r) => r.isResults).length;
  V.changeNoticeRows = rows.filter((r) => r.changeNotice).length;
  V.cancelledRows = rows.filter((r) => r.cancelledAt).length;
  V.derivedRows = rows.filter((r) => r.derived).length;
  V.announcedKnownPct = pct(rows.filter((r) => r.announcedAt).length, rows.length);

  /* change notices: flagged, linked and cancelled, by year and by era — a break between eras would show here */
  V.changeNoticeLinksByYear = built.stats.links.byYear;
  V.changeNoticeLinkKinds = built.stats.links.byKind;
  const foRes = rows.filter((r) => r.isResults && isFo(r));
  const eraTab = {};
  for (const r of foRes) {
    const e = eraTab[eraOf(r.meetingDate)] || (eraTab[eraOf(r.meetingDate)] = { meetings: 0, changeNotice: 0, cancelled: 0, cancelledWithMove: 0, movedFrom: 0, derived: 0, changePublicAfterOriginalDay: 0 });
    e.meetings++; if (r.changeNotice) e.changeNotice++; if (r.cancelledAt) e.cancelled++; if (r.movedTo) e.cancelledWithMove++;
    if (r.movedFrom) e.movedFrom++; if (r.derived) e.derived++;
    if (r.cancelledAt && Date.parse(r.cancelledAt) > Date.parse(`${r.meetingDate}T15:30:00+05:30`)) e.changePublicAfterOriginalDay++;
  }
  for (const e of Object.values(eraTab)) { e.changeNoticePct = pct(e.changeNotice, e.meetings); e.cancelledPct = pct(e.cancelled, e.meetings); }
  V.foResultsChangeByEra = eraTab;
  const reinstFo = built.meetings.filter((r) => r.isResults && r.cancelledAt && r.movedInAt && Date.parse(r.movedInAt) > Date.parse(r.cancelledAt) && isFo(r)).length;
  V.foResultsReinstatedAfterCancel = reinstFo;

  /* purpose classes, so the classifier can be audited */
  const cls = {};
  for (const m of built.meetings) for (const c of m.cls) cls[c] = (cls[c] || 0) + 1;
  V.purposeClasses = cls;
  const topP = {};
  for (const r of rows) {
    const p = r.purpose.replace(/\d{1,2}-[A-Za-z]{3}-\d{4}/g, 'DATE').replace(/^.*? has informed the Exchange about Board Meeting to be held on DATE (to )?/i, '…').slice(0, 70) + (r.isResults ? '  [R]' : '');
    topP[p] = (topP[p] || 0) + 1;
  }
  V.topPurposes = Object.entries(topP).sort((a, b) => b[1] - a[1]).slice(0, 25);

  /* results meetings per F&O stock per year (stocks in F&O in every sampled month of the year) */
  const resBySymYear = new Map();
  for (const r of rows) if (r.isResults) { const k = `${r.sym}|${r.meetingDate.slice(0, 4)}`; resBySymYear.set(k, (resBySymYear.get(k) || 0) + 1); }
  const allSymsEver = new Set(rows.map((r) => r.sym));
  const perStockYear = (sets) => {
    const byY = {};
    for (const [ym, set] of sets) (byY[ym.slice(0, 4)] || (byY[ym.slice(0, 4)] = [])).push(set);
    const stats = {}, zeros = [], under4 = [];
    for (const [y, ss] of Object.entries(byY).sort()) {
      if (!perYear[y]) continue;
      const full = [...ss[0]].filter((s) => ss.every((t) => t.has(s)));
      const hist = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, '6+': 0 };
      let sum = 0;
      for (const s of full) {
        const n = resBySymYear.get(`${s}|${y}`) || 0; sum += n;
        hist[n >= 6 ? '6+' : n]++;
        if (n === 0) zeros.push({ sym: s, year: y, symInNseFile: allSymsEver.has(s) });
        else if (n < 4 && ss.length === 12) under4.push({ sym: s, year: y, dates: rows.filter((r) => r.sym === s && r.isResults && r.meetingDate.startsWith(y)).map((r) => r.meetingDate.slice(5)) });
      }
      /* a full calendar year should hold four results meetings; fewer = a quarter NSE's feed does not carry */
      const ge4 = full.length - hist[0] - hist[1] - hist[2] - hist[3];
      stats[y] = { monthsSampled: ss.length, fullYearFoStocks: full.length, meanResultsMeetings: full.length ? Math.round((sum / full.length) * 100) / 100 : null,
                   atLeast4Pct: ss.length === 12 ? pct(ge4, full.length) : null, histogram: hist };
    }
    return { stats, zeros, under4 };
  };
  const unm = perStockYear(foRaw), mp = perStockYear(foMapped);
  V.foResultsPerStockYear = mp.stats;
  V.foZeroStockYears = { unmapped: unm.zeros.length, mapped: mp.zeros.length, note: 'full-year F&O members only; the stock-month coverage below covers every F&O stock-month' };
  V.foZeroMappedSymbols = [...new Set(mp.zeros.map((z) => z.sym))].sort().map((s) => ({ sym: s, years: mp.zeros.filter((z) => z.sym === s).map((z) => z.year).join(','), inNseFile: allSymsEver.has(s) }));
  V.foFullYearsWith1to3Results = mp.under4;
  {
    let n = 0, ge4 = 0;
    for (const st of Object.values(mp.stats)) if (st.monthsSampled === 12) { n += st.fullYearFoStocks; ge4 += Math.round(st.atLeast4Pct * st.fullYearFoStocks / 100); }
    V.foFullYearCoverage = { stockYears: n, atLeast4ResultsPct: pct(ge4, n), zeroStockYears: mp.zeros.filter((z) => (mp.stats[z.year] || {}).monthsSampled === 12).length, with1to3: mp.under4.length };
  }
  /* every F&O stock-month (not only full-year members): does the feed cover the company? */
  V.foStockMonthCoverage = { rule: `a results meeting of the (mapped) symbol within +-${COVERAGE_WINDOW_DAYS} days of the month's first trading day`,
    stockMonths: cov.stockMonths, uncovered: cov.uncovered, uncoveredPct: pct(cov.uncovered, cov.stockMonths), byEra: cov.byEra,
    spans: cov.spans.map((s) => ({ ...s, inNseFile: allSymsEver.has(s.nseSym) })) };

  /* ISINs filed under two symbols */
  const isinSyms = new Map();
  for (const r of rows) if (r.isin) (isinSyms.get(r.isin) || isinSyms.set(r.isin, new Set()).get(r.isin)).add(r.sym);
  const foEver = new Set(); for (const s of foMapped.values()) for (const x of s) foEver.add(x);
  V.isinWithTwoSymbols = [...isinSyms].filter(([, s]) => s.size > 1).map(([i, s]) => ({ isin: i, syms: [...s].sort().join('/'), anyFo: [...s].some((x) => foEver.has(x)) }));
  V.rowsWithoutIsin = rows.filter((r) => !r.isin).length;

  /* rename / delisting check: are historical meetings under the OLD or the NEW symbol? */
  const probeNames = [['CADILAHC', 'ZYDUSLIFE'], ['MCDOWELL-N', 'UNITDSPR'], ['SRTRANSFIN', 'SHRIRAMFIN'], ['SSLT', 'VEDL'], ['LTI', 'LTM'],
    ['TATAMTRDVR', 'TMPV'], ['MINDTREE', null], ['HDFC', null], ['DHFL', null], ['JETAIRWAYS', null], ['BHARATFIN', null]];
  V.renameCheck = probeNames.map(([a, b]) => {
    const ya = [...new Set(rows.filter((r) => r.sym === a).map((r) => r.meetingDate.slice(0, 4)))].sort();
    const yb = b ? [...new Set(rows.filter((r) => r.sym === b).map((r) => r.meetingDate.slice(0, 4)))].sort() : [];
    return { old: a, oldYears: ya.join(',') || '-', new: b, newYears: yb.join(',') || '-' };
  });

  /* spot check: big names. TCS/INFY/RELIANCE/HDFCBANK report Jan/Apr/Jul/Oct; SBIN Feb/May/Aug/Nov */
  V.spotCheck = {};
  for (const s of ['RELIANCE', 'INFY', 'HDFCBANK', 'TCS', 'SBIN', 'ITC', 'ZYDUSLIFE', 'ULTRACEMCO', 'GNFC']) {
    const rs = rows.filter((r) => r.sym === s && r.isResults);
    const byY = {};
    for (const r of rs) (byY[r.meetingDate.slice(0, 4)] || (byY[r.meetingDate.slice(0, 4)] = [])).push(r.meetingDate.slice(5) + (r.cancelledAt ? 'x' : r.changeNotice ? '*' : ''));
    const inQ = rs.filter((r) => ['01', '04', '07', '10'].includes(r.meetingDate.slice(5, 7))).length;
    const inS = rs.filter((r) => ['02', '05', '08', '11'].includes(r.meetingDate.slice(5, 7))).length;
    V.spotCheck[s] = { resultsMeetings: rs.length, inJanAprJulOctPct: pct(inQ, rs.length), inFebMayAugNovPct: pct(inS, rs.length), byYear: byY };
  }

  /* same symbol, two results meetings within 14 days: a reschedule or an adjourned meeting */
  const bySym = new Map();
  for (const r of rows) if (r.isResults) (bySym.get(r.sym) || bySym.set(r.sym, []).get(r.sym)).push(r);
  const pairs = { all: 0, oneOfPairFlaggedChangeNotice: 0, oneEndCancelled: 0, byEraFo: {} };
  const unresolvedFo = [];
  for (const rs of bySym.values()) for (let i = 1; i < rs.length; i++) {
    const a = rs[i - 1], b = rs[i];
    if (dayDiff(b.meetingDate, a.meetingDate) > 14) continue;
    pairs.all++;
    if (a.changeNotice || b.changeNotice) pairs.oneOfPairFlaggedChangeNotice++;
    const cancelled = !!(a.cancelledAt || b.cancelledAt);
    if (cancelled) pairs.oneEndCancelled++;
    if (isFo(b)) {
      const e = pairs.byEraFo[eraOf(b.meetingDate)] || (pairs.byEraFo[eraOf(b.meetingDate)] = { pairs: 0, flagged: 0, oneEndCancelled: 0, neitherCancelled: 0 });
      e.pairs++; if (a.changeNotice || b.changeNotice) e.flagged++;
      if (cancelled) e.oneEndCancelled++; else { e.neitherCancelled++; unresolvedFo.push(`${b.sym} ${a.meetingDate}/${b.meetingDate.slice(5)}`); }
    }
  }
  V.resultsPairsWithin14Days = pairs;
  V.foPairsWithin14DaysUnresolved = unresolvedFo;

  /* notice: meetingDate - announcedAt (IST calendar days) */
  const bins = [['<0 (after the meeting)', (d) => d < 0], ['0 (same day)', (d) => d === 0], ['1', (d) => d === 1], ['2', (d) => d === 2],
    ['3-4', (d) => d >= 3 && d <= 4], ['5-7', (d) => d >= 5 && d <= 7], ['8-14', (d) => d >= 8 && d <= 14], ['15-30', (d) => d >= 15 && d <= 30], ['31+', (d) => d > 30]];
  const noticeOf = (r) => dayDiff(r.meetingDate, r.announcedAt.slice(0, 10));
  const dist = (sel) => {
    const xs = sel.filter((r) => r.announcedAt).map(noticeOf).sort((a, b) => a - b);
    const o = { n: xs.length, median: xs.length ? xs[Math.floor(xs.length / 2)] : null, p10: xs.length ? xs[Math.floor(xs.length * 0.1)] : null };
    for (const [name, f] of bins) o[name] = pct(xs.filter(f).length, xs.length);
    return o;
  };
  V.foResultsMeetings = foRes.length;
  V.foResultsChangeNotice = foRes.filter((r) => r.changeNotice).length;
  V.noticeDays = { all: dist(rows), results: dist(rows.filter((r) => r.isResults)), foResults: dist(foRes) };
  V.noticeDaysFoResultsByYear = {};
  for (const y of Object.keys(perYear).sort()) V.noticeDaysFoResultsByYear[y] = dist(foRes.filter((r) => r.meetingDate.startsWith(y)));

  /* dissemination vs receipt lag */
  const lags = rows.filter((r) => r.announcedAt && r.receivedAt).map((r) => (Date.parse(r.announcedAt) - Date.parse(r.receivedAt)) / 60e3).sort((a, b) => a - b);
  V.disseminationMinusReceiptMinutes = lags.length ? { n: lags.length, p50: Math.round(lags[Math.floor(lags.length * 0.5)]), p90: Math.round(lags[Math.floor(lags.length * 0.9)]),
    p99: Math.round(lags[Math.floor(lags.length * 0.99)]), overOneDayPct: pct(lags.filter((m) => m > 1440).length, lags.length), negative: lags.filter((m) => m < 0).length } : null;

  /* trading calendar helpers */
  const td = fo.tradingDays;
  const tdSet = new Set(td);
  const prevTd = (d) => { let lo = 0, hi = td.length - 1, ans = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (td[m] < d) { ans = td[m]; lo = m + 1; } else hi = m - 1; } return ans; };
  const nextTd = (d) => { let lo = 0, hi = td.length - 1, ans = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (td[m] > d) { ans = td[m]; hi = m - 1; } else lo = m + 1; } return ans; };
  const closeOf = (d) => Date.parse(`${d}T15:30:00+05:30`);

  /* resultsAnnouncedAt vs announcedAt: a meeting first called for something else can add results later */
  {
    const later = rows.filter((r) => r.isResults && r.resultsAnnouncedAt && r.announcedAt && Date.parse(r.resultsAnnouncedAt) > Date.parse(r.announcedAt));
    const cross = later.filter((r) => { if (!(td.length && r.meetingDate > td[0] && r.meetingDate <= td[td.length - 1])) return false;
      const c = closeOf(prevTd(r.meetingDate)); return Date.parse(r.announcedAt) <= c && Date.parse(r.resultsAnnouncedAt) > c; });
    V.resultsAnnouncedLaterThanFirstIntimation = { rows: later.length, crossingPriorSessionClose: cross.length, foCrossing: cross.filter((r) => isFo(r)).length,
      examples: cross.slice(0, 6).map((r) => `${r.sym} ${r.meetingDate} first ${r.announcedAt.slice(0, 16)} results ${r.resultsAnnouncedAt.slice(0, 16)}`) };
  }

  /* S4's own question, both pre-declared event-day definitions:
     primary      t+1 = meetingDate (must be a trading day), t = previous session
     sensitivity  t+1 = first session strictly after meetingDate, t = last session on or before meetingDate
     an event counts when resultsAnnouncedAt <= close(t) < cancelledAt (or no cancelledAt), and the stock-month is covered */
  const inCal = foRes.filter((r) => td.length && r.meetingDate > td[0] && r.meetingDate < td[td.length - 1]);
  const uncoveredKey = new Set();
  for (const [s, u] of Object.entries(cov.uncoveredByBhavSym)) for (const ym of u.months) uncoveredKey.add(`${u.nseSym}|${ym}`);
  const feas = (mode) => {
    const out = {};
    for (const r of inCal) {
      const e = out[eraOf(r.meetingDate)] || (out[eraOf(r.meetingDate)] = { meetings: 0, noSession: 0, notKnownByClose: 0, cancelledByClose: 0, uncoveredMonth: 0, events: 0 });
      e.meetings++;
      let t;
      if (mode === 'primary') { if (!tdSet.has(r.meetingDate)) { e.noSession++; continue; } t = prevTd(r.meetingDate); }
      else { const t1 = nextTd(r.meetingDate); if (!t1) { e.noSession++; continue; } t = prevTd(t1); }
      const c = closeOf(t);
      const ra = r.resultsAnnouncedAt || r.announcedAt;
      if (!ra || Date.parse(ra) > c) { e.notKnownByClose++; continue; }
      if (r.cancelledAt && Date.parse(r.cancelledAt) <= c) { e.cancelledByClose++; continue; }
      if (uncoveredKey.has(`${r.sym}|${r.meetingDate.slice(0, 7)}`)) e.uncoveredMonth++;
      e.events++;
    }
    return out;
  };
  V.s4Feasibility = {
    foResultsMeetingsInCalendar: inCal.length,
    onNonTradingDayPct: pct(inCal.filter((r) => !tdSet.has(r.meetingDate)).length, inCal.length),
    primary: feas('primary'), sensitivity: feas('sensitivity'),
    note: 'counts only (no price is read). primary t+1 = meetingDate; sensitivity t+1 = first session after meetingDate. events = resultsAnnouncedAt <= close(t) < cancelledAt. uncoveredMonth counts events whose month the coverage rule calls uncovered (expected ~0: an event proves coverage).',
  };
  return V;
}

/* ── printing ─────────────────────────────────────────────────────────────── */
function printSummary(V, built, fetchLog, symInfo) {
  const L = (s) => console.log(s);
  L('\n== bt-board-meetings-history ==');
  if (fetchLog) L(`fetch: requested ${fetchLog.requested} months, reused ${fetchLog.reused}, fetched ${fetchLog.fetched}, failures (retried) ${fetchLog.failures.length}${fetchLog.stoppedAt ? `, STOPPED at ${fetchLog.stoppedAt}` : ''}`);
  L(`months missing from cache: ${built.missing.length ? built.missing.join(', ') : 'none'}`);
  L(`symbol changes: ${symInfo}`);
  const s = built.stats;
  L(`raw rows ${s.rawRows}; exact duplicates ${s.exactDuplicates}; dropped ${JSON.stringify(s.dropped)}; outside their window ${s.outsideWindow}`);
  L(`meetings (sym x date) ${V.rows}; results ${V.resultsRows}; changeNotice ${V.changeNoticeRows}; cancelled ${V.cancelledRows}; derived ${V.derivedRows}; distinct symbols ${V.distinctSymbols}; announcedAt known ${V.announcedKnownPct}%`);
  L(`same meeting filed more than once: ${s.sameMeetingMultiIntimation}; announcedAt source ${JSON.stringify(s.announcedSource)}`);
  L(`raw meetingType ${JSON.stringify(s.rawFieldValues.meetingType)}; intimationType ${JSON.stringify(s.rawFieldValues.intimationType)}; originalMeetingDate set ${s.withOriginalMeetingDate}; proposedMeetingDate set ${s.withProposedMeetingDate}`);
  L('raw rows per month (Jan..Dec):');
  const byY = {};
  for (const [ym, n] of Object.entries(s.monthRows)) (byY[ym.slice(0, 4)] || (byY[ym.slice(0, 4)] = Array(12).fill('-')))[+ym.slice(5) - 1] = n;
  for (const [y, a] of Object.entries(byY)) L(`  ${y}  ${a.map((n) => String(n).padStart(5)).join('')}`);
  L('\nyear  meetings  results  symbols  annKnown%  chgNote  cancel  derived  foMeet  foResults  | F&O full-year stocks (mapped): n  mean  hist 0/1/2/3/4/5/6+');
  for (const [y, p] of Object.entries(V.perYear)) {
    const f = V.foResultsPerStockYear[y];
    const h = f ? Object.values(f.histogram).join('/') : '';
    L(`${y}  ${String(p.meetings).padStart(8)}  ${String(p.results).padStart(7)}  ${String(p.symbols).padStart(7)}  ${String(p.announcedKnownPct).padStart(9)}  ${String(p.changeNotice).padStart(7)}  ${String(p.cancelled).padStart(6)}  ${String(p.derived).padStart(7)}  ${String(p.foMeetings).padStart(6)}  ${String(p.foResults).padStart(9)}  | ${f ? `${String(f.fullYearFoStocks).padStart(3)} (${String(f.monthsSampled).padStart(2)}m)  ${String(f.meanResultsMeetings).padStart(5)}  ${h}` : '-'}`);
  }
  L('\nchange notices (raw, after exact de-dup) by meeting year: notices / move (filed under orig | new) / cancel / unlinked');
  for (const [y, c] of Object.entries(V.changeNoticeLinksByYear).sort()) L(`  ${y}  ${String(c.notices).padStart(5)}  move ${String(c.move).padStart(4)} (${String(c.moveFiledUnderOrig).padStart(3)} | ${String(c.moveFiledUnderNew).padStart(3)})  cancel ${String(c.cancel).padStart(3)}  unlinked ${String(c.unlinked).padStart(3)}`);
  L(`  kinds ${JSON.stringify(V.changeNoticeLinkKinds)}; rows created from a notice ${s.links.createdRows}; original date absent ${s.links.origAbsent}; notices naming 3+ dates ${s.links.threeOrMoreDates}`);
  L(`  moved away then moved back (cancelledAt hides the reinstatement): ${s.reinstatedAfterCancel.n} rows, F&O results ${V.foResultsReinstatedAfterCancel}`);
  L(`F&O results meetings by era: ${JSON.stringify(V.foResultsChangeByEra)}`);
  L(`F&O stock-years with ZERO results meetings (full-year members): ${V.foZeroStockYears.unmapped} with bhav symbols as-is -> ${V.foZeroStockYears.mapped} after the symbol-change map`);
  L(`  still zero: ${V.foZeroMappedSymbols.map((z) => `${z.sym}[${z.years}]${z.inNseFile ? '' : '(absent from the NSE feed)'}`).join(' ')}`);
  const c = V.foStockMonthCoverage;
  L(`F&O stock-month coverage (${c.rule}): ${c.uncovered} of ${c.stockMonths} uncovered (${c.uncoveredPct}%); by era ${JSON.stringify(c.byEra)}`);
  L(`  spans: ${c.spans.map((x) => `${x.bhavSym}${x.nseSym !== x.bhavSym ? '->' + x.nseSym : ''}[${x.from}..${x.to}, ${x.months}m]${x.inNseFile ? '' : '(absent)'}`).join(' ')}`);
  L(`full calendar years: ${JSON.stringify(V.foFullYearCoverage)}; per year >=4: ${Object.entries(V.foResultsPerStockYear).filter(([, st]) => st.atLeast4Pct != null).map(([y, st]) => `${y} ${st.atLeast4Pct}%`).join(', ')}`);
  L(`  1-3 results meetings: ${V.foFullYearsWith1to3Results.map((u) => `${u.sym}/${u.year}[${u.dates.join(',')}]`).join(' ')}`);
  L(`ISINs under two symbols: ${V.isinWithTwoSymbols.length} (${V.isinWithTwoSymbols.filter((x) => x.anyFo).length} touch F&O): ${V.isinWithTwoSymbols.map((x) => x.syms).join(' ')}; rows without isin ${V.rowsWithoutIsin}`);
  L('\nrename / delisting check (old symbol years | new symbol years):');
  for (const r of V.renameCheck) L(`  ${r.old.padEnd(11)} ${r.oldYears.padEnd(45)} ${r.new ? `${r.new.padEnd(10)} ${r.newYears}` : ''}`);
  L('\nspot check (results meetings; month-day per year; * = changeNotice, x = cancelled/moved away):');
  for (const [sym, sc] of Object.entries(V.spotCheck)) {
    L(`  ${sym.padEnd(10)} n=${sc.resultsMeetings}  Jan/Apr/Jul/Oct ${sc.inJanAprJulOctPct}%  Feb/May/Aug/Nov ${sc.inFebMayAugNovPct}%`);
    L('     ' + Object.entries(sc.byYear).map(([y, ds]) => `${y}:${ds.join(',')}`).join('  '));
  }
  L(`\nresults meetings of one symbol <= 14 days apart: ${JSON.stringify(V.resultsPairsWithin14Days)}`);
  L(`  F&O pairs with neither end cancelled: ${V.foPairsWithin14DaysUnresolved.length ? V.foPairsWithin14DaysUnresolved.join('; ') : 'none'}`);
  L('purpose classes: ' + JSON.stringify(V.purposeClasses));
  L('top purposes ([R] = classed as results):');
  for (const [p, n] of V.topPurposes.slice(0, 15)) L(`  ${String(n).padStart(6)}  ${p}`);
  L('\nnotice (meetingDate - announcedAt date, calendar days), % of rows:');
  for (const [k, d] of Object.entries(V.noticeDays)) L(`  ${k.padEnd(9)} ${JSON.stringify(d)}`);
  L('  F&O results by year: ' + Object.entries(V.noticeDaysFoResultsByYear).map(([y, d]) => `${y} med ${d.median} p10 ${d.p10} (<=2d ${Math.round(((d['<0 (after the meeting)'] || 0) + (d['0 (same day)'] || 0) + (d['1'] || 0) + (d['2'] || 0)) * 10) / 10}%)`).join('; '));
  L(`dissemination - receipt (minutes): ${JSON.stringify(V.disseminationMinusReceiptMinutes)}`);
  L(`results first named after the first intimation: ${JSON.stringify(V.resultsAnnouncedLaterThanFirstIntimation)}`);
  L(`F&O results meetings ${V.foResultsMeetings}, of which changeNotice ${V.foResultsChangeNotice}`);
  L(`S4 feasibility (counts only): in calendar ${V.s4Feasibility.foResultsMeetingsInCalendar}, on a non-trading day ${V.s4Feasibility.onNonTradingDayPct}%`);
  L(`  primary     ${JSON.stringify(V.s4Feasibility.primary)}`);
  L(`  sensitivity ${JSON.stringify(V.s4Feasibility.sensitivity)}`);
  L('\ndeviations from docs/191:');
  for (const d of DEVIATIONS) L('  - ' + d);
}

/* ── main ─────────────────────────────────────────────────────────────────── */
async function main() {
  const nse = new Nse(GAP_MS);
  if (flag('probe')) { console.log(`probe (gap ${GAP_MS} ms):`); await probe(nse); console.log(`requests made: ${nse.requests}`); return; }
  const months = monthsBetween(FROM_M, TO_M);
  let fetchLog = null, symFetch = { fetched: false };
  if (!flag('build')) {
    console.log(`fetching ${months.length} months ${FROM_M}..${TO_M}, gap ${GAP_MS} ms (cache: ${RAW_DIR})`);
    fetchLog = await fetchMonths(months, nse, { refetch: flag('refetch') });
    symFetch = await ensureSymbolChanges(nse, flag('refetch'));
    console.log(`requests made: ${nse.requests}`);
  }
  const built = build(months);
  if (!built.rows.length) { console.log('nothing cached yet — nothing to build'); return; }
  const changes = loadSymbolChanges();
  const toNseSym = makeMapper(changes || []);                  // the share-class alias applies even without the change file
  const symInfo = changes ? `${changes.length} NSE symbol changes loaded${symFetch.fetched ? ' (downloaded now)' : ' (cache)'}`
    : `NOT AVAILABLE${symFetch.error ? ' — ' + symFetch.error : ''}; F&O checks use bhav symbols as-is (plus the share-class alias)`;
  const fo = foUniverse();
  const cov = coverageOf(built.rows, fo, toNseSym);
  const V = validate(built, fo, toNseSym, cov);
  writeAtomic(OUT, '[\n' + built.rows.map((r) => JSON.stringify(r)).join(',\n') + '\n]\n');
  const fomap = symbolMap(fo, changes || [], toNseSym);
  writeAtomic(SYMMAP_OUT, JSON.stringify({
    source: SYMCHG_URL, generatedAt: new Date().toISOString(), shareClassParent: SHARE_CLASS_PARENT,
    how: 'board-meetings.json uses NSE\'s CURRENT symbol. For a bhavcopy symbol S on date d: take the first segment of map[S] whose until is null or > d; its nseSym is the board-meetings symbol. A symbol absent from map is unchanged. `toNseSym(sym, date)` in bt-board-meetings-history.js does the same for any symbol (share classes in shareClassParent use the parent company\'s board).',
    foSymbolsRemapped: Object.keys(fomap).length, map: fomap,
  }, null, 1));
  writeAtomic(COVERAGE_OUT, JSON.stringify({
    generatedAt: new Date().toISOString(), rule: V.foStockMonthCoverage.rule,
    how: 'For a bhavcopy symbol S on a day in month YYYY-MM: if YYYY-MM is listed under uncovered[S].months, the NSE feed does not cover that company then; drop (S, day) from BOTH the event and the control group. Months are sampled on the first trading day of each month (bt-data/bhav-stocks).',
    stockMonths: cov.stockMonths, uncoveredStockMonths: cov.uncovered, byEra: cov.byEra, spans: cov.spans, uncovered: cov.uncoveredByBhavSym,
  }, null, 1));
  let probeRes = null;
  try { probeRes = JSON.parse(fs.readFileSync(PROBE_OUT, 'utf8')); } catch (_) { /* not probed */ }
  const statsOut = { ...built.stats };
  const result = {
    generatedAt: new Date().toISOString(), todayIst: TODAY, range: { from: FROM_M, to: TO_M },
    source: API + '&from_date=DD-MM-YYYY&to_date=DD-MM-YYYY',
    outputs: [OUT, SYMMAP_OUT, COVERAGE_OUT].map((f) => path.relative(__dirname, f).replace(/\\/g, '/')),
    probe: probeRes, fetch: fetchLog, symbolChanges: symInfo, missingMonths: built.missing, buildStats: statsOut, validation: V, deviations: DEVIATIONS,
    partialMonths: months.filter((ym) => !isFinal(readCache(ym))),
  };
  writeAtomic(RESULT, JSON.stringify(result, null, 1));
  printSummary(V, built, fetchLog, symInfo);
  console.log(`\nwrote ${path.relative(__dirname, OUT)} (${built.rows.length} rows), ${path.relative(__dirname, SYMMAP_OUT)}, ${path.relative(__dirname, COVERAGE_OUT)}, ${path.relative(__dirname, RESULT)}`);
  if (result.partialMonths.length) console.log(`not final yet (re-fetched next run): ${result.partialMonths.join(', ')}`);
}

module.exports = { isoOf, isoTs, parseSymbolChanges, loadSymbolChanges, makeMapper, purposeClass, isChangeText, parseChangeDates, linkOfNotice,
  RESULTS_RE, CHANGE_RE, SHARE_CLASS_PARENT };
if (require.main === module) main().catch((e) => { console.error('FATAL', e && e.stack || e); process.exitCode = 1; });
