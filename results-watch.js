#!/usr/bin/env node
'use strict';
/**
 * results-watch — the October results season, watched and VERIFIED (docs/224).
 *
 * PAPER / RESEARCH ONLY. No order code, no broker write, no token read. It reads the
 * exchange calendar, the exchange filings the bot already records, and (for a handful
 * of unresolved names, evenings only) BSE's per-scrip announcements.
 *
 * THREE JOBS (Windows Task Scheduler, tools/results-watch-install.ps1; all three are
 * registered DISABLED and a one-shot task enables them Mon 2026-10-12 07:55 IST)
 *
 *   RESULTS-WATCH   08:40  F&O stocks with a RESULTS board meeting in the next N sessions
 *                          (config sessionsAhead). Calendar = bt-data/board-meetings.json
 *                          (12 years, NSE, frozen at its last build) + a live refresh of the
 *                          same NSE endpoint through catalyst-calendar.js's BoardMeetings feed
 *                          (two requests, >= 3.5 s apart), cached in data/results-watch/.
 *                          Each row carries the docs/193 lifts: meeting day 2.91x, first
 *                          session after the meeting 11.49x for an idiosyncratic >= 5% move.
 *                          CONTEXT, NOT A SIGNAL: the straddle bought into it loses.
 *   EVENTS-PREOPEN  08:45  today's results meetings, today's REACTION sessions (meetings
 *                          held after the last close), other F&O board meetings, ex-dates
 *                          (catalyst-calendar CorporateActions), the F&O ban list
 *                          (nse-sources.banList) and the expiry digest (instrument registry
 *                          + the stock expiries in the latest bt-data/bhav-stocks file)
 *                          -> data/results-watch/<day>-preopen.json + a Gujarati text.
 *   EVENTS-EOD      15:50, 18:30, 21:30
 *                          every F&O results meeting of the last verifyLookbackDays days is
 *                          VERIFIED against the exchange filings: FILED / OUTCOME_FILED /
 *                          POSTPONED / NOT_YET / MISSING / UNVERIFIABLE (definitions below),
 *                          then a next-session reaction record is set up for each filing
 *                          (data/results-watch/reactions.json), filled from
 *                          bt-data/bhav-equity once that session's file exists.
 *
 * VERIFICATION STATES (verifyEntry)
 *   FILED          an NSE (data/nse-filings/<day>.jsonl, the bot's minute logger) or BSE
 *                  filing of RESULTS for the symbol on the meeting day or the day after:
 *                  "Outcome of Board Meeting" whose summary names financial results, or
 *                  "Integrated Filing- Financial", or a BSE "Result" category row.
 *   OUTCOME_FILED  an "Outcome of Board Meeting" filing exists but its one-line summary does
 *                  not name results — the meeting was held; open the PDF. Not FILED.
 *   POSTPONED      the calendar marks the date cancelled/moved, or a filing whose text is a
 *                  change notice (bt-board-meetings-history.js isChangeText + linkOfNotice)
 *                  names this meeting. movedTo is set when the new date could be read.
 *   NOT_YET        nothing yet and the results window is still open (meeting day + 1 day
 *                  + missingGraceHours).
 *   MISSING        the window has closed, the filings log for those days EXISTS, and no
 *                  results filing is in it (nor in BSE when BSE was asked).
 *   UNVERIFIABLE   the window has closed but the filings log for those days does not exist
 *                  (bot was off) and BSE was not asked or failed. Unknown is not "missing".
 *   The minute logger keeps only what NSE's latest-~20 list showed at each poll; a burst can
 *   slip between two polls (nse-sources logStats.possibleGaps). So MISSING means "not seen",
 *   and the evening BSE pass exists to catch exactly those.
 *
 * INVESTING.COM — SAVED PAGES ONLY, NEVER FETCHED
 *   parseInvestingEarnings(html) reads an investing.com earnings-calendar page that a person
 *   SAVED (File > Save As) into data/investing-saved/. No request to investing.com exists in
 *   this file. No saved page existed in the repository on 2026-10-10, so the parser was built
 *   against test/fixtures/investing-earnings-calendar.HANDMADE.html — a HAND-MADE fixture
 *   in the legacy table layout (#earningsCalendarData, td.theDay date rows, td.earnCalCompany),
 *   not a captured page. The first real saved page must be dry-run before anything trusts it;
 *   an unrecognised layout returns ok:false LAYOUT_NOT_RECOGNISED, never an empty list.
 *   Every extracted value is status UNVERIFIED. confirmEstimates() upgrades only the DATE, and
 *   only from an exchange record: DATE_SCHEDULED_BY_NSE (an NSE board-meeting intimation) or
 *   DATE_CONFIRMED (an NSE/BSE results filing). epsEst / revEst are consensus estimates and
 *   are never exchange figures, whatever the verification says.
 *
 * RUN
 *   node results-watch.js --job=watch|preopen|eod [--no-net] [--no-bse] [--day=YYYY-MM-DD]
 *                         [--out=DIR] [--force]          (--force runs on a non-trading day)
 *   node results-watch.js --extract-investing[=FILE|DIR] [--write]   dry run unless --write
 *   node results-watch.js --smoke      3 requests (NSE cookie + board-meetings API + one BSE
 *                                      scrip), >= 3.5 s apart, writes nothing
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { dataDir, dataPath } = require('./data-paths');
const BMH = require('./bt-board-meetings-history');

const ROOT = __dirname;
const CONFIG_FILE = path.join(ROOT, 'config', 'results-watch.json');
const CAL_FILE = path.join(ROOT, 'bt-data', 'board-meetings.json');
const STK_DIR = path.join(ROOT, 'bt-data', 'bhav-stocks');
const EQ_DIR = path.join(ROOT, 'bt-data', 'bhav-equity');
const outDir = () => dataDir('results-watch', 'RESULTS_WATCH_DIR');
const filingsDir = () => dataDir('nse-filings', 'NSE_FILINGS_DIR');
const investingSavedDir = () => dataDir('investing-saved', 'INVESTING_SAVED_DIR');

const IST_MS = 330 * 60e3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const istParts = (ms) => { const s = new Date(ms + IST_MS).toISOString(); return { day: s.slice(0, 10), hhmm: s.slice(11, 16), mins: +s.slice(11, 13) * 60 + +s.slice(14, 16) }; };
const hhmmToMins = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m ? +m[1] * 60 + +m[2] : null; };
const WD_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WD_GU = ['રવિ', 'સોમ', 'મંગળ', 'બુધ', 'ગુરુ', 'શુક્ર', 'શનિ'];
const weekday = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
const dmy = (d) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
/** "2026-10-09 19:08:20" (NSE log sortTime, IST) or ISO with zone or epoch ms -> epoch ms; else null. */
function toMs(x) {
  if (x === null || x === undefined || x === '') return null;
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  const s = String(x);
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (m) return Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4] || '00'}+05:30`);
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}
/* the repo's atomic writer (temp + fsync + rename; creates the directory) — test/perf-budget.test.js */
const writeAtomic = (file, text) => require('./safe-write').writeFileAtomicSync(file, text);
/** safe-write's validated reader: a MISSING file is `fallback`; a CORRUPT one (and corrupt .bak) throws —
    the reaction book must never be silently replaced by an empty one. */
const readJson = (file, fallback) => require('./safe-write').readJsonSync(file, { fallback });

/* ── config ─────────────────────────────────────────────────────────────── */
function loadConfig(file = CONFIG_FILE) {
  const c = readJson(file, null);
  if (!c || !c.measured) throw new Error(`config ${file} missing or has no "measured" block — refusing to run on guessed numbers`);
  return c;
}

/* ── trading calendar (config/market-holidays.json through market-calendar.js) ── */
/**
 * @param {Map<string,string>|Set<string>|null} holidays  injected for tests; null = the bot's list
 */
function makeCalendar(holidays = null) {
  let hol = holidays;
  if (!hol) {
    hol = new Map();
    const mc = require('./market-calendar');
    for (const h of mc.list().holidays) hol.set(h.date, h.name);
  }
  const has = (d) => (hol instanceof Map ? hol.has(d) : hol.has(d));
  const name = (d) => (hol instanceof Map ? hol.get(d) || null : (hol.has(d) ? 'holiday' : null));
  const isWeekend = (d) => { const w = weekday(d); return w === 0 || w === 6; };
  const isTradingDay = (d) => !isWeekend(d) && !has(d);
  const next = (d) => { let x = addDays(d, 1); for (let i = 0; i < 20 && !isTradingDay(x); i++) x = addDays(x, 1); return x; };
  const prev = (d) => { let x = addDays(d, -1); for (let i = 0; i < 20 && !isTradingDay(x); i++) x = addDays(x, -1); return x; };
  /** the trading session on or before d */
  const onOrBefore = (d) => (isTradingDay(d) ? d : prev(d));
  /** n sessions starting at d when d trades, else at the next session */
  const sessionsFrom = (d, n) => { const out = []; let x = isTradingDay(d) ? d : next(d); while (out.length < n) { out.push(x); x = next(x); } return out; };
  return { isTradingDay, isWeekend, next, prev, onOrBefore, sessionsFrom, holidayName: name };
}

/* ── F&O universe: the latest exchange bhavcopy of stock options ─────────── */
/**
 * @returns {{syms:Set<string>, source:string, asOf:string|null, stockExpiries:string[]}}
 */
function loadFoUniverse({ stkDir = STK_DIR, today = null, universeFile = null } = {}) {
  let files = [];
  try { files = fs.readdirSync(stkDir).filter((f) => /^stk-\d{8}\.csv\.gz$/.test(f)).sort(); } catch (e) { files = []; }
  if (today) files = files.filter((f) => `${f.slice(4, 8)}-${f.slice(8, 10)}-${f.slice(10, 12)}` <= today);
  const f = files[files.length - 1];
  if (f) {
    const txt = zlib.gunzipSync(fs.readFileSync(path.join(stkDir, f))).toString('utf8');
    const syms = new Set(); const exps = new Set();
    const lines = txt.split('\n');
    for (let i = 1; i < lines.length; i++) {
      const c = lines[i].split(',');
      if (c[1]) syms.add(c[1]);
      if (/^\d{4}-\d{2}-\d{2}$/.test(c[2] || '')) exps.add(c[2]);
    }
    return { syms, source: `bt-data/bhav-stocks/${f} (NSE F&O bhavcopy)`, asOf: `${f.slice(4, 8)}-${f.slice(8, 10)}-${f.slice(10, 12)}`, stockExpiries: [...exps].sort() };
  }
  const file = universeFile || dataPath('stock-universe.json', 'STOCK_UNIVERSE_FILE');
  const j = readJson(file, null);
  const syms = new Set(((j && j.stocks) || []).filter((s) => s && s.f === 1).map((s) => s.s));
  return { syms, source: `${path.basename(file)} f=1 (fallback; no bhav-stocks file)`, asOf: j && j.builtAt ? String(j.builtAt).slice(0, 10) : null, stockExpiries: [] };
}

/* ── calendar: twelve-year NSE file + live refresh ───────────────────────── */
function loadHistoryCalendar({ file = CAL_FILE, fromDay = null } = {}) {
  let rows = null;
  try { rows = readJson(file, null); } catch (e) { return { ok: false, rows: [], reason: `cannot read ${file}: ${e.message}` }; }
  if (!Array.isArray(rows)) return { ok: false, rows: [], reason: `cannot read ${file}` };
  return { ok: true, rows: fromDay ? rows.filter((r) => r && r.meetingDate >= fromDay) : rows, builtFrom: path.basename(file) };
}

/** A live NSE board-meetings row (catalyst-calendar BoardMeetings._row + announcedAt) -> history-row shape. */
function normaliseLiveRow(r) {
  const text = `${r.purpose || ''} ${r.desc || ''}`;
  return {
    sym: r.symbol, meetingDate: r.date, announcedAt: r.announcedAt || null,
    purpose: [r.purpose, r.desc].filter(Boolean).join(' | ').slice(0, 300),
    isResults: BMH.RESULTS_RE.test(text) || r.kind === 'RESULTS',
    changeNotice: BMH.isChangeText(text), live: true, desc: r.desc || null,
  };
}

/**
 * Merge the frozen history rows with the live rows. A live change notice is linked with the
 * history module's own parser, so a moved meeting is cancelled on its old date and created
 * on its new one, exactly as bt-board-meetings-history.js builds the file.
 */
function mergeCalendar(histRows, liveRows) {
  const by = new Map();
  const key = (s, d) => `${s}|${d}`;
  for (const r of histRows) by.set(key(r.sym, r.meetingDate), { ...r, sources: ['history'] });
  const ensure = (sym, d, derived) => {
    const k = key(sym, d);
    if (!by.has(k)) by.set(k, { sym, meetingDate: d, announcedAt: null, purpose: '', isResults: false, changeNotice: false, sources: [], ...(derived ? { derived: true } : {}) });
    return by.get(k);
  };
  for (const raw of liveRows) {
    const r = normaliseLiveRow(raw);
    if (!r.sym || !r.meetingDate) continue;
    const row = ensure(r.sym, r.meetingDate, false);
    if (!row.sources.includes('live')) row.sources.push('live');
    row.isResults = !!(row.isResults || r.isResults);
    if (!row.announcedAt || (r.announcedAt && Date.parse(r.announcedAt) < Date.parse(row.announcedAt))) row.announcedAt = r.announcedAt || row.announcedAt;
    if (r.isResults && !row.resultsAnnouncedAt) row.resultsAnnouncedAt = r.announcedAt || null;
    if (!row.purpose) row.purpose = r.purpose;
    if (!r.changeNotice) continue;
    row.changeNotice = true;
    const link = BMH.linkOfNotice(r.desc || r.purpose, r.meetingDate);
    if (link.kind === 'move') {
      const from = ensure(r.sym, link.from, false);
      from.cancelledAt = from.cancelledAt || r.announcedAt || 'live-refresh';
      from.movedTo = link.to;
      const to = ensure(r.sym, link.to, true);
      to.movedFrom = link.from;
      to.isResults = !!(to.isResults || from.isResults || r.isResults);
      if (!to.sources.includes('live')) to.sources.push('live');
    } else if (link.kind === 'cancel') {
      const from = ensure(r.sym, link.from, false);
      from.cancelledAt = from.cancelledAt || r.announcedAt || 'live-refresh';
    }
  }
  return [...by.values()];
}

/* ── RESULTS-WATCH ─────────────────────────────────────────────────────────── */
/**
 * @param {object} a
 *   rows   merged calendar rows; fo Set of F&O symbols; today 'YYYY-MM-DD'; cal makeCalendar();
 *   n      sessions ahead; measured config.measured
 */
function buildWatchList({ rows, fo, today, cal, n, measured }) {
  const sessions = cal.sessionsFrom(today, n);
  const last = sessions[sessions.length - 1];
  /* From the day after the previous session: a meeting held after the last close (or on
     the weekend) reacts TODAY, which is the 11.49x day, so it belongs on today's list. */
  const from = addDays(cal.prev(cal.isTradingDay(today) ? today : cal.next(today)), 1);
  const items = [];
  for (const r of rows) {
    if (!r || !r.isResults || !fo.has(r.sym)) continue;
    if (r.meetingDate < from || r.meetingDate > last) continue;
    const meetingIsSession = cal.isTradingDay(r.meetingDate);
    const reactionSession = cal.next(r.meetingDate);
    const announced = r.resultsAnnouncedAt || r.announcedAt || null;
    items.push({
      symbol: r.sym, meetingDate: r.meetingDate, weekday: WD_EN[weekday(r.meetingDate)],
      meetingIsSession, reactionSession,
      reactsToday: reactionSession === today || (r.meetingDate < today),
      state: r.cancelledAt ? (r.movedTo ? 'MOVED' : 'CANCELLED') : 'SCHEDULED',
      movedTo: r.movedTo || null, movedFrom: r.movedFrom || null,
      purpose: String(r.purpose || '').slice(0, 160),
      announcedAt: announced,
      noticeDays: announced ? Math.round((Date.parse(r.meetingDate + 'T00:00:00+05:30') - Date.parse(String(announced).slice(0, 10) + 'T00:00:00+05:30')) / 86400e3) : null,
      sources: r.sources || ['history'],
      lift: {
        meetingDay: meetingIsSession ? measured.meetingDayLift : null,
        nextSession: measured.nextSessionLift,
        why: meetingIsSession ? 'meeting on a session: 2.91x that day, 11.49x the first session after (results mostly come after hours)'
          : 'meeting on a non-trading day: the reaction is the next session (11.49x)',
      },
    });
  }
  items.sort((a, b) => a.meetingDate.localeCompare(b.meetingDate) || a.symbol.localeCompare(b.symbol));
  return {
    today, sessions, window: { from, to: last }, count: items.length,
    active: items.filter((x) => x.state === 'SCHEDULED').length, items,
    measured: { meetingDayLift: measured.meetingDayLift, nextSessionLift: measured.nextSessionLift,
                event: measured.event, source: measured.source, verdict: measured.verdict },
  };
}

/* ── polite fetch: one request at a time, >= gapMs apart, counted ──────────── */
function politeFetch(gapMs, base = globalThis.fetch) {
  let last = 0; let chain = Promise.resolve(); let n = 0;
  const f = (url, opts) => {
    const p = chain.then(async () => {
      const w = last + gapMs - Date.now();
      if (w > 0) await sleep(w);
      n++;
      try { return await base(url, opts); } finally { last = Date.now(); }
    });
    chain = p.then(() => null, () => null);
    return p;
  };
  f.count = () => n;
  return f;
}

/** catalyst-calendar's BoardMeetings with NSE's dissemination time kept. */
function makeBoardMeetingsFeed(fetchImpl) {
  const { BoardMeetings } = require('./catalyst-calendar');
  class BoardMeetingsT extends BoardMeetings {
    _row(a) {
      const r = super._row(a);
      if (r) r.announcedAt = BMH.isoTs(a && a.sysTime) || BMH.isoTs(a && a.bm_timestamp) || null;
      return r;
    }
  }
  return new BoardMeetingsT({ fetch: fetchImpl, minGapMs: 0 });
}

async function refreshLiveCalendar({ from, to, fetchImpl }) {
  const feed = makeBoardMeetingsFeed(fetchImpl);
  const res = await feed.setRange({ from, to }).fetch({ force: true });
  return { ok: !!res.ok, fetchedAt: new Date().toISOString(), window: { from, to }, reason: res.ok ? null : `${res.reason}: ${res.detail}`, rows: res.ok ? res.rows : [] };
}

/* ── filings: classification and verification ─────────────────────────────── */
const BOARD_RE = /board\s+meeting|meeting\s+of\s+the\s+board|board\s+of\s+directors/i;
const RESULTS_WORD_RE = /financial\s+results?|un-?audited|\baudited\b|quarterly\s+results?|results?\s+for\s+the\s+(?:quarter|period|half)/i;
/**
 * @param {object} f  NSE log row {subject, detail} or BSE row {category, subCategory, title, text}
 * @returns {'RESULTS'|'OUTCOME'|'CHANGE'|null}
 */
function classifyFiling(f) {
  const subject = String(f.subject || f.title || '').trim();
  const detail = String(f.detail || f.text || '').trim();
  const cat = String(f.category || '').trim();
  const sub = String(f.subCategory || '').trim();
  const text = `${subject} ${detail}`;
  if (BMH.isChangeText(text) && BOARD_RE.test(text) && !/^outcome of board meeting$/i.test(subject)) return 'CHANGE';
  if (/^integrated filing-?\s*financial/i.test(subject)) return 'RESULTS';
  if (/^result$/i.test(cat) || /financial results?/i.test(sub)) return 'RESULTS';
  /* NSE: subject "Outcome of Board Meeting", the one-line summary in detail. BSE (measured
     2026-10-10 on TCS): category "Board Meeting", subCategory "Outcome of Board Meeting",
     title "Board Meeting Outcome for Financial Results For The Quarter ...". */
  if (/^outcome of board meeting/i.test(subject) || /^outcome of board meeting|^board meeting outcome/i.test(sub)) {
    const said = /^outcome of board meeting$/i.test(subject) ? detail : `${subject} ${detail}`;
    return RESULTS_WORD_RE.test(said) ? 'RESULTS' : 'OUTCOME';
  }
  if (/^financial results?\b/i.test(subject)) return 'RESULTS';
  return null;
}

/** NSE filings log of one day (nse-sources.js format), or null when the file does not exist. */
function readFilingsDay(day, dir = filingsDir()) {
  const f = path.join(dir, day + '.jsonl');
  if (!fs.existsSync(f)) return null;
  const out = [];
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch (e) { /* a torn last line while the logger appends — skipped, counted below */ out.badLines = (out.badLines || 0) + 1; }
  }
  return out;
}

/**
 * @param {object} entry   watch item / calendar row {symbol, meetingDate, announcedAt?, cancelledAt?, movedTo?}
 * @param {object} ctx
 *   nseByDay  Map day -> rows[] | null (null = no log file that day)
 *   bse       {asked:boolean, ok:boolean, rows:[]} for this symbol, or null
 *   nowMs, graceHours
 */
function verifyEntry(entry, ctx) {
  const sym = entry.symbol || entry.sym;
  const md = entry.meetingDate;
  const ev = (src, f, cls) => ({
    source: src, class: cls,
    at: src === 'NSE' ? (f.sortTime || f.time || null) : (f.at ? new Date(f.at + IST_MS).toISOString().slice(0, 19).replace('T', ' ') : f.atRaw || null),
    subject: String(f.subject || f.title || '').slice(0, 120), detail: String(f.detail || f.text || '').slice(0, 200),
    file: f.file || f.attachment || null,
  });
  const resultDays = [md, addDays(md, 1)];
  const nse = [];
  let logDaysPresent = 0;
  for (const d of resultDays) {
    const rows = ctx.nseByDay.get(d);
    if (rows === undefined || rows === null) continue;
    logDaysPresent++;
    for (const f of rows) if (String(f.symbol || '').toUpperCase() === sym) nse.push(f);
  }
  const winStart = Date.parse(md + 'T00:00:00+05:30');
  const winEnd = Date.parse(addDays(md, 1) + 'T23:59:59+05:30');
  const bseRows = ctx.bse && ctx.bse.ok ? ctx.bse.rows.filter((f) => f.at && f.at >= winStart && f.at <= winEnd) : [];

  const evidence = [];
  for (const f of nse) { const c = classifyFiling(f); if (c === 'RESULTS' || c === 'OUTCOME') evidence.push(ev('NSE', f, c)); }
  for (const f of bseRows) { const c = classifyFiling(f); if (c === 'RESULTS' || c === 'OUTCOME') evidence.push(ev('BSE', f, c)); }
  evidence.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const firstResults = evidence.find((e) => e.class === 'RESULTS');
  const base = { symbol: sym, meetingDate: md, checkedAt: new Date(ctx.nowMs).toISOString(), bseAsked: !!(ctx.bse && ctx.bse.asked), bseOk: !!(ctx.bse && ctx.bse.ok) };
  if (firstResults) return { ...base, state: 'FILED', filedAt: firstResults.at, filedSource: firstResults.source, evidence };
  if (evidence.length) return { ...base, state: 'OUTCOME_FILED', filedAt: evidence[0].at, filedSource: evidence[0].source, evidence,
    note: 'an outcome was filed but its summary does not name results; open the PDF' };

  /* postponement: the calendar, or a change notice naming this meeting */
  if (entry.cancelledAt) {
    return { ...base, state: 'POSTPONED', movedTo: entry.movedTo || null, evidence: [{ source: 'calendar', at: entry.cancelledAt, subject: 'NSE board-meeting change notice', detail: entry.movedTo ? `moved to ${entry.movedTo}` : 'cancelled', file: null }] };
  }
  const changeDays = [];
  for (let d = addDays(md, -10); d <= md; d = addDays(d, 1)) changeDays.push(d);
  for (const d of changeDays) {
    const rows = ctx.nseByDay.get(d);
    if (!rows) continue;
    for (const f of rows) {
      if (String(f.symbol || '').toUpperCase() !== sym || classifyFiling(f) !== 'CHANGE') continue;
      const fMs = toMs(f.sortTime || f.time);
      if (entry.announcedAt && fMs !== null && fMs < Date.parse(entry.announcedAt)) continue;   // older than this meeting's intimation
      const text = `${f.subject || ''} ${f.detail || ''}`;
      const link = BMH.linkOfNotice(text, md);
      if (link.kind === 'move' && link.to === md && link.from !== md) continue;       // the notice that CREATED this date
      if ((link.kind === 'move' && link.from === md) || (link.kind === 'cancel' && link.from === md)) {
        return { ...base, state: 'POSTPONED', movedTo: link.kind === 'move' ? link.to : null, linked: true, evidence: [ev('NSE', f, 'CHANGE')] };
      }
      /* no change verb the parser can split on ("Cancellation of Board Meeting scheduled on
         <date>"): the one date it names decides; a different date is a different meeting */
      if (link.kind === 'noSplit' && link.p && link.p.orig) {
        if (link.p.orig !== md) continue;
        return { ...base, state: 'POSTPONED', movedTo: null, linked: true, evidence: [ev('NSE', f, 'CHANGE')] };
      }
      if (link.kind === 'noDates' || link.kind === 'noSplit') {
        return { ...base, state: 'POSTPONED', movedTo: null, linked: false, evidence: [ev('NSE', f, 'CHANGE')],
                 note: 'a change notice for this symbol was filed before the meeting, but its dates could not be read; open the filing' };
      }
    }
  }
  const closesAt = winEnd - 24 * 3600e3 + 1000 + (ctx.graceHours || 0) * 3600e3;   // end of meeting day + grace
  if (ctx.nowMs < closesAt) return { ...base, state: 'NOT_YET', windowClosesAt: new Date(closesAt).toISOString() };
  if (logDaysPresent === 0 && !(ctx.bse && ctx.bse.ok)) {
    return { ...base, state: 'UNVERIFIABLE', note: `no NSE filings log for ${resultDays.join(' / ')} (bot off?) and BSE ${ctx.bse && ctx.bse.asked ? 'failed' : 'not asked'} — unknown, not missing` };
  }
  return { ...base, state: 'MISSING', logDaysPresent, note: 'window closed and no results filing was seen; the minute logger can miss a burst — check BSE / the NSE site before concluding' };
}

/* ── reaction tracking ─────────────────────────────────────────────────────── */
/**
 * The session whose price reacts to a filing: the filing day when it landed before the close
 * on a trading day, else the next session (docs/193 §6 sensitivity: "the reaction mostly
 * comes the day after").
 */
function reactionSessionOf(filedAt, cal, closeHHMM = '15:30') {
  const ms = toMs(filedAt);
  if (ms === null) return null;
  const p = istParts(ms);
  if (cal.isTradingDay(p.day) && p.mins < hhmmToMins(closeHHMM)) return p.day;
  return cal.next(p.day);
}

function newReactionRecord(v, cal, cfg) {
  const reactionSession = reactionSessionOf(v.filedAt, cal, cfg.marketCloseHHMM);
  return {
    key: `${v.symbol}|${v.meetingDate}`, symbol: v.symbol, meetingDate: v.meetingDate,
    filedAt: v.filedAt, filedSource: v.filedSource, state: v.state,
    reactionSession, baseSession: reactionSession ? cal.prev(reactionSession) : null,
    status: 'PENDING', fill: null,
    measuredLift: cfg.measured.nextSessionLift,
    rule: 'E1: |r - mkt| >= 5%, close to close; r = close/prevClose - 1 of the reaction session; mkt = median r of all stocks in that bhav-equity file (docs/191)',
  };
}

/**
 * @param {object} rec      reaction record
 * @param {object[]} eqRows rows of bt-data/bhav-equity/eq-<reactionSession>.csv.gz {sym, close, prevClose}
 */
function fillReaction(rec, eqRows) {
  const rets = [];
  let mine = null;
  for (const r of eqRows) {
    const c = Number(r.close), p = Number(r.prevClose);
    if (!(c > 0) || !(p > 0)) continue;
    const x = c / p - 1;
    rets.push(x);
    if (r.sym === rec.symbol) mine = { close: c, prevClose: p, r: x };
  }
  if (!mine) return { ...rec, status: 'NO_PRICE', fill: { reason: `${rec.symbol} not in the ${rec.reactionSession} bhav-equity file` } };
  rets.sort((a, b) => a - b);
  const mid = rets.length >> 1;
  const mkt = rets.length % 2 ? rets[mid] : (rets[mid - 1] + rets[mid]) / 2;
  const idio = mine.r - mkt;
  const r4 = (v) => Math.round(v * 1e4) / 1e4;
  return { ...rec, status: 'FILLED', fill: { close: mine.close, prevClose: mine.prevClose, retPct: r4(mine.r * 100), mktPct: r4(mkt * 100), idioPct: r4(idio * 100), e1: Math.abs(idio) >= 0.05, up: idio > 0, nStocks: rets.length } };
}

function readEquityDay(day, dir = EQ_DIR) {
  const f = path.join(dir, `eq-${day.replace(/-/g, '')}.csv.gz`);
  if (!fs.existsSync(f)) return null;
  const lines = zlib.gunzipSync(fs.readFileSync(f)).toString('utf8').split('\n');
  const head = lines[0].split(',');
  const iS = head.indexOf('sym'), iC = head.indexOf('close'), iP = head.indexOf('prevClose');
  const out = [];
  for (let i = 1; i < lines.length; i++) { const c = lines[i].split(','); if (c[iS]) out.push({ sym: c[iS], close: c[iC], prevClose: c[iP] }); }
  return out;
}

/* ── investing.com saved-page extractor (NO network) ───────────────────────── */
const ENT = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#8377;': '₹' };
const stripTags = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&[#a-z0-9]+;/gi, (e) => (ENT[e] !== undefined ? ENT[e] : ' ')).replace(/\s+/g, ' ').trim();
/** "650.28B" -> 650.28e9, "33.44" -> 33.44, "--" / "" -> null. Never 0 for a blank. */
function parseInvNumber(s) {
  const t = String(s || '').replace(/^\s*\/\s*/, '').replace(/[₹,\s]/g, '');
  if (!t || /^-+$/.test(t)) return null;
  const m = /^(-?\d+(?:\.\d+)?)([KMBT])?$/i.exec(t);
  if (!m) return null;
  const mult = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[String(m[2] || '').toUpperCase()] || 1;
  return Math.round(Number(m[1]) * mult * 1e4) / 1e4;
}
const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
function parseInvDate(s) {
  const m = /([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/.exec(String(s || ''));
  if (!m || !MONTHS[m[1].toLowerCase()]) return null;
  return `${m[3]}-${String(MONTHS[m[1].toLowerCase()]).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}
/**
 * @param {string} html  a SAVED investing.com earnings-calendar page
 * @returns {{ok:boolean, rows:object[], reason?:string, layout?:string}}
 */
function parseInvestingEarnings(html, { sourceFile = null, savedAt = null, fo = null } = {}) {
  const src = String(html || '');
  if (!/earningsCalendarData|earnCalCompany/.test(src)) {
    return { ok: false, rows: [], reason: 'LAYOUT_NOT_RECOGNISED', detail: 'no #earningsCalendarData table / td.earnCalCompany cell — a different page or a newer layout; extend the parser against THIS saved page, do not read it as "no results"' };
  }
  const rows = [];
  let day = null;
  const trs = src.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  for (const tr of trs) {
    if (/class="[^"]*theDay/i.test(tr)) { day = parseInvDate(stripTags(tr)); continue; }
    if (!/earnCalCompany/.test(tr)) continue;
    const tds = tr.match(/<td[\s\S]*?<\/td>/gi) || [];
    const ci = tds.findIndex((t) => /earnCalCompany/.test(t));
    if (ci < 0) continue;
    const comp = tds[ci];
    const symbol = (/<a[^>]*>([^<]+)<\/a>/i.exec(comp) || [])[1] || null;
    const company = (/title="([^"]+)"/i.exec(comp) || [])[1] || stripTags((/earnCalCompanyName[^>]*>([\s\S]*?)<\/span>/i.exec(comp) || [])[1] || '') || null;
    const cell = (k) => (tds[ci + k] !== undefined ? stripTags(tds[ci + k]) : null);
    const timeCell = tds[ci + 6] || '';
    const tip = (/data-tooltip="([^"]+)"/i.exec(timeCell) || [])[1] || stripTags(timeCell);
    const time = /before/i.test(tip) ? 'BEFORE_OPEN' : /after/i.test(tip) ? 'AFTER_CLOSE' : (tip ? tip : null);
    const raw = { epsActual: cell(1), epsEst: cell(2), revActual: cell(3), revEst: cell(4), marketCap: cell(5), time: tip || null };
    const sym = symbol ? symbol.trim().toUpperCase() : null;
    rows.push({
      symbol: sym, company: company ? stripTags(company) : null, date: day,
      epsActual: parseInvNumber(raw.epsActual), epsEst: parseInvNumber(raw.epsEst),
      revActual: parseInvNumber(raw.revActual), revEst: parseInvNumber(raw.revEst),
      marketCap: parseInvNumber(raw.marketCap), time,
      fo: fo ? (sym ? fo.has(sym) : false) : null,
      raw, source: 'investing.com saved page (no live fetch)', sourceFile, savedAt,
      status: 'UNVERIFIED', verification: null,
    });
  }
  if (!rows.length) return { ok: false, rows: [], reason: 'NO_ROWS_IN_RECOGNISED_LAYOUT', detail: 'the table was found but no company row parsed — the cell layout changed' };
  return { ok: true, rows, layout: 'legacy #earningsCalendarData table' };
}

/**
 * Upgrade the DATE of an extracted row only from an exchange record. Estimates stay estimates.
 * @param {object[]} rows      parseInvestingEarnings rows
 * @param {object[]} verified  verifyEntry results (FILED / OUTCOME_FILED / POSTPONED ...)
 * @param {object[]} calendar  merged calendar rows (NSE board-meeting intimations)
 */
function confirmEstimates(rows, verified = [], calendar = []) {
  const vBy = new Map(); for (const v of verified) { if (!vBy.has(v.symbol)) vBy.set(v.symbol, []); vBy.get(v.symbol).push(v); }
  const cBy = new Map(); for (const c of calendar) { if (!c || !c.isResults) continue; if (!cBy.has(c.sym)) cBy.set(c.sym, []); cBy.get(c.sym).push(c); }
  const near = (a, b) => a && b && Math.abs(Date.parse(a) - Date.parse(b)) <= 86400e3;
  const ESTIMATE_NOTE = 'epsEst / revEst are investing.com consensus estimates; an exchange filing never confirms them';
  return rows.map((r) => {
    const vs = vBy.get(r.symbol) || [];
    const filed = vs.find((v) => (v.state === 'FILED' || v.state === 'OUTCOME_FILED') && near(v.meetingDate, r.date));
    if (filed) return { ...r, status: 'DATE_CONFIRMED', verification: { by: filed.evidence[0], state: filed.state, note: ESTIMATE_NOTE } };
    const moved = vs.find((v) => v.state === 'POSTPONED' && v.meetingDate === r.date);
    if (moved) return { ...r, status: 'DATE_CONFLICT', verification: { by: moved.evidence[0], state: 'POSTPONED', movedTo: moved.movedTo || null, note: 'the exchange says this meeting was postponed/cancelled' } };
    const sched = (cBy.get(r.symbol) || []).find((c) => !c.cancelledAt && c.meetingDate === r.date);
    if (sched) return { ...r, status: 'DATE_SCHEDULED_BY_NSE', verification: { by: { source: 'NSE board-meeting intimation', at: sched.resultsAnnouncedAt || sched.announcedAt || null, subject: String(sched.purpose || '').slice(0, 120) }, note: ESTIMATE_NOTE } };
    const other = (cBy.get(r.symbol) || []).find((c) => !c.cancelledAt && r.date && Math.abs(Date.parse(c.meetingDate) - Date.parse(r.date)) <= 30 * 86400e3);
    if (other) return { ...r, status: 'DATE_CONFLICT', verification: { by: { source: 'NSE board-meeting intimation', at: other.announcedAt || null, subject: String(other.purpose || '').slice(0, 120) }, nseDate: other.meetingDate, note: `NSE has the results meeting on ${other.meetingDate}, not ${r.date}` } };
    return { ...r, status: 'UNVERIFIED', verification: null };
  });
}

/* ── expiry digest ────────────────────────────────────────────────────────── */
function expiryDigest(today, { cal, registry = null, stockExpiries = [], stockAsOf = null }) {
  const reg = registry || require('./instrument-registry');
  const idx = [];
  for (const inst of reg.instruments()) {
    const e = reg.nextExpiry(inst, new Date(Date.parse(today + 'T03:00:00Z')));
    if (!e) continue;
    const adjusted = cal.onOrBefore(e);
    idx.push({ inst, type: reg.expiryType(inst), registryDate: e, session: adjusted, isToday: adjusted === today,
      note: adjusted !== e ? `${e} is not a trading day (${cal.holidayName(e) || 'weekend'}); NSE moves it to the previous session — confirm on the exchange circular` : null });
  }
  const stock = stockExpiries.filter((d) => d >= today);
  return { index: idx, stock: { next: stock[0] || null, following: stock[1] || null, isToday: stock[0] === today, source: stockAsOf ? `bhav-stocks file of ${stockAsOf} (exchange data)` : null } };
}

/* ── Gujarati texts ───────────────────────────────────────────────────────── */
const gl = (arr, max = 25) => (arr.length ? arr.slice(0, max).join(', ') + (arr.length > max ? ` … +${arr.length - max}` : '') : 'કોઈ નહીં');
function gujaratiPreopen(d) {
  const L = [];
  L.push(`પ્રી-ઓપન ઇવેન્ટ ડાયજેસ્ટ — ${WD_GU[weekday(d.day)]} ${dmy(d.day)} (ફક્ત માહિતી; ખરીદી/વેચાણનો સંકેત નથી)`);
  L.push(`1) આજે પરિણામ માટે બોર્ડ મીટિંગ (F&O): ${gl(d.resultsToday.map((x) => x.symbol))}. આવા દિવસે શેર બજાર કરતાં અલગ 5% કે વધુ ચાલે તેવી શક્યતા સામાન્ય દિવસ કરતાં આશરે ${d.measured.meetingDayLift} ગણી (12 વર્ષનો ડેટા).`);
  L.push(`2) આજે "પરિણામ પછીનો પહેલો દિવસ" (F&O): ${gl(d.reactionToday.map((x) => x.symbol))}. આવા દિવસે આ શક્યતા આશરે ${d.measured.nextSessionLift} ગણી.`);
  L.push(`3) બીજી બોર્ડ મીટિંગ (F&O, પરિણામ સિવાય): ${d.otherMeetings.ok ? gl(d.otherMeetings.rows.map((x) => `${x.symbol} (${x.kind})`)) : 'માહિતી મળી નથી — ' + d.otherMeetings.reason}`);
  L.push(`4) આજે એક્સ-ડેટ (F&O): ${d.exDates.ok ? gl(d.exDates.rows.map((x) => `${x.symbol} ${x.kind}${x.amount !== null ? ' ₹' + x.amount : ''}`)) : 'માહિતી મળી નથી — ' + d.exDates.reason}. ડિવિડન્ડ જેટલો ભાવ ઘટે તે "ચાલ" નથી.`);
  L.push(`5) F&O બૅન લિસ્ટ: ${d.ban.ok ? `${gl(d.ban.symbols)} (ટ્રેડ તારીખ ${d.ban.tradeDate})` : 'માહિતી મળી નથી — ' + d.ban.reason}`);
  const ex = d.expiry.index.filter((x) => x.isToday).map((x) => x.inst);
  L.push(`6) એક્સપાયરી: ${ex.length ? 'આજે ' + ex.join(', ') : 'આજે કોઈ ઇન્ડેક્સ એક્સપાયરી નથી'}; આગળ: ${d.expiry.index.map((x) => `${x.inst} ${dmy(x.session)}`).join(', ')}; સ્ટોક F&O: ${d.expiry.stock.next ? dmy(d.expiry.stock.next) : 'ખબર નથી'}${d.expiry.stock.isToday ? ' (આજે!)' : ''}.`);
  for (const x of d.expiry.index.filter((y) => y.note)) L.push(`   નોંધ: ${x.inst} ની નિયમિત તારીખ ${dmy(x.registryDate)} રજા છે, એટલે ${dmy(x.session)} ગણી છે — NSE સર્ક્યુલર જોઈ લો.`);
  L.push(`ધ્યાન: આ દિવસો "ક્યારે" બતાવે છે, "કેટલું" કે "કઈ બાજુ" નહીં. સાંજે ATM straddle ખરીદવાથી સરેરાશ ${d.measured.straddleEveningBeforeGrossPct}% નુકસાન મપાયું છે. એટલે આ જોખમની માહિતી છે — આ નામો પર ઓપ્શન વેચતાં પહેલાં વિચારો.`);
  return L.join('\n');
}
function gujaratiEod(d) {
  const by = (s) => d.verified.filter((v) => v.state === s);
  const L = [];
  L.push(`સાંજનો પરિણામ-ચેક — ${WD_GU[weekday(d.day)]} ${dmy(d.day)} ${d.hhmm} (NSE/BSE ફાઇલિંગ સામે ચકાસણી)`);
  L.push(`પરિણામ ફાઇલ થયા: ${gl(by('FILED').map((v) => `${v.symbol} (${v.filedSource} ${String(v.filedAt).slice(11, 16)})`))}`);
  L.push(`મીટિંગ થઈ, પણ સારાંશમાં "પરિણામ" શબ્દ નથી (PDF જુઓ): ${gl(by('OUTCOME_FILED').map((v) => v.symbol))}`);
  L.push(`મુલતવી / રદ: ${gl(by('POSTPONED').map((v) => v.symbol + (v.movedTo ? ` → ${dmy(v.movedTo)}` : '')))}`);
  L.push(`હજી આવ્યા નથી (સમય બાકી): ${gl(by('NOT_YET').map((v) => v.symbol))}`);
  L.push(`સમય વીતી ગયો, ફાઇલિંગ દેખાયું નથી: ${gl(by('MISSING').map((v) => v.symbol))}`);
  L.push(`ચકાસી ન શકાયું (તે દિવસનો ફાઇલિંગ લોગ નથી): ${gl(by('UNVERIFIABLE').map((v) => v.symbol))}`);
  const next = d.reactions.filter((r) => r.status === 'PENDING' && r.reactionSession > d.day).map((r) => `${r.symbol} (${dmy(r.reactionSession)})`);
  L.push(`પ્રતિક્રિયા દિવસ પર નજર (આશરે ${d.measured.nextSessionLift} ગણી શક્યતા): ${gl(next)}`);
  const filled = d.reactions.filter((r) => r.status === 'FILLED' && r.fillDay === d.day);
  if (filled.length) L.push(`આજે માપ્યું: ${filled.map((r) => `${r.symbol} ${r.fill.idioPct > 0 ? '+' : ''}${r.fill.idioPct}%${r.fill.e1 ? ' (5%+)' : ''}`).join(', ')}`);
  L.push('ફક્ત માહિતી — ટ્રેડ સિગ્નલ નથી.');
  return L.join('\n');
}

/* ── jobs ─────────────────────────────────────────────────────────────────── */
function nowContext(opts) {
  const nowMs = opts.nowMs || Date.now();
  const p = istParts(nowMs);
  return { nowMs, day: opts.day || p.day, hhmm: p.hhmm, mins: p.mins };
}
function skipIfHoliday(day, cal, force) {
  if (force || cal.isTradingDay(day)) return null;
  return { skipped: true, day, reason: cal.isWeekend(day) ? 'weekend' : `NSE holiday: ${cal.holidayName(day)}` };
}

async function jobWatch(opts = {}) {
  const cfg = opts.config || loadConfig();
  const cal = opts.cal || makeCalendar();
  const { day, nowMs } = nowContext(opts);
  const skip = skipIfHoliday(day, cal, opts.force);
  if (skip) return skip;
  const dir = opts.outDir || outDir();
  const fo = opts.fo || loadFoUniverse({ today: day });
  const hist = opts.histRows ? { ok: true, rows: opts.histRows } : loadHistoryCalendar({ fromDay: addDays(day, -30) });
  const liveFile = path.join(dir, 'calendar-live.json');
  let live = null;
  if (!opts.noNet) {
    const fetchImpl = opts.fetchImpl || politeFetch(cfg.nseGapMs);
    live = await refreshLiveCalendar({ from: addDays(day, -3), to: addDays(day, cfg.refreshAheadDays), fetchImpl });
    if (live.ok) writeAtomic(liveFile, JSON.stringify(live, null, 1));
  }
  let liveUsed = live && live.ok ? live : null;
  if (!liveUsed) {
    const cached = readJson(liveFile, null);
    if (cached && cached.ok && (nowMs - Date.parse(cached.fetchedAt)) <= cfg.liveCalendarMaxAgeDays * 86400e3) liveUsed = { ...cached, fromCache: true };
  }
  const rows = mergeCalendar(hist.rows, liveUsed ? liveUsed.rows : []);
  const watch = buildWatchList({ rows, fo: fo.syms, today: day, cal, n: cfg.sessionsAhead, measured: cfg.measured });
  const out = {
    kind: 'RESULTS-WATCH', generatedAt: new Date(nowMs).toISOString(), ...watch,
    calendar: { history: hist.ok ? `bt-data/board-meetings.json (${hist.rows.length} rows from ${addDays(day, -30)})` : hist.reason,
                live: liveUsed ? { ok: true, fetchedAt: liveUsed.fetchedAt, window: liveUsed.window, rows: liveUsed.rows.length, fromCache: !!liveUsed.fromCache }
                  : { ok: false, reason: live ? live.reason : (opts.noNet ? 'NO_NET (flag)' : 'no live refresh'),
                      warning: 'the history file is frozen at its last build; meetings intimated after it are NOT in this list' } },
    universe: { source: fo.source, asOf: fo.asOf, size: fo.syms.size },
    paperOnly: true,
  };
  writeAtomic(path.join(dir, `${day}-watch.json`), JSON.stringify(out, null, 1));
  return out;
}

async function jobPreopen(opts = {}) {
  const cfg = opts.config || loadConfig();
  const cal = opts.cal || makeCalendar();
  const { day, nowMs } = nowContext(opts);
  const skip = skipIfHoliday(day, cal, opts.force);
  if (skip) return skip;
  const dir = opts.outDir || outDir();
  const fo = opts.fo || loadFoUniverse({ today: day });
  let watch = readJson(path.join(dir, `${day}-watch.json`), null);
  if (!watch || !Array.isArray(watch.items)) watch = await jobWatch({ ...opts, noNet: true, config: cfg, cal, fo });
  const resultsToday = watch.items.filter((x) => x.meetingDate === day && x.state === 'SCHEDULED');
  const reactionToday = watch.items.filter((x) => x.reactionSession === day && x.meetingDate < day && x.state === 'SCHEDULED');

  let otherMeetings = { ok: false, reason: opts.noNet ? 'NO_NET (flag)' : 'not fetched', rows: [] };
  let exDates = { ok: false, reason: opts.noNet ? 'NO_NET (flag)' : 'not fetched', rows: [] };
  let ban = { ok: false, reason: opts.noNet ? 'NO_NET (flag)' : 'not fetched', symbols: [] };
  if (!opts.noNet) {
    const fetchImpl = opts.fetchImpl || politeFetch(cfg.nseGapMs);
    const liveCal = readJson(path.join(dir, 'calendar-live.json'), null);
    if (liveCal && liveCal.ok) {
      otherMeetings = { ok: true, source: `calendar-live.json fetched ${liveCal.fetchedAt}`,
        rows: liveCal.rows.filter((r) => r.date === day && fo.syms.has(r.symbol) && r.kind !== 'RESULTS').map((r) => ({ symbol: r.symbol, kind: r.kind, purpose: r.purpose })) };
    } else otherMeetings = { ok: false, reason: 'no live board-meetings refresh today (RESULTS-WATCH failed or did not run)', rows: [] };
    const { CorporateActions } = require('./catalyst-calendar');
    const ca = new CorporateActions({ fetch: fetchImpl, minGapMs: 0 });
    const caRes = await ca.setRange({ from: day, to: day }).fetch({ force: true });
    exDates = caRes.ok ? { ok: true, rows: caRes.rows.filter((r) => r.exDate === day && fo.syms.has(r.symbol)) }
      : { ok: false, reason: `${caRes.reason}: ${caRes.detail}`, rows: [] };
    await sleep(cfg.nseGapMs);
    const banFn = opts.banList || require('./nse-sources').banList;
    const b = await banFn();
    ban = b && b.ok ? { ok: true, symbols: b.symbols, tradeDate: b.tradeDate, entered: b.entered, exited: b.exited, url: b.url } : { ok: false, reason: (b && b.error) || 'banList failed', symbols: [] };
  }
  const expiry = expiryDigest(day, { cal, registry: opts.registry, stockExpiries: fo.stockExpiries, stockAsOf: fo.asOf });
  const d = { kind: 'EVENTS-PREOPEN', generatedAt: new Date(nowMs).toISOString(), day, resultsToday, reactionToday, otherMeetings, exDates, ban, expiry,
              upcoming: watch.items.filter((x) => x.meetingDate > day), measured: cfg.measured, watchCalendar: watch.calendar, paperOnly: true };
  d.textGu = gujaratiPreopen(d);
  writeAtomic(path.join(dir, `${day}-preopen.json`), JSON.stringify(d, null, 1));
  writeAtomic(path.join(dir, `${day}-preopen.gu.txt`), d.textGu + '\n');
  return d;
}

async function jobEod(opts = {}) {
  const cfg = opts.config || loadConfig();
  const cal = opts.cal || makeCalendar();
  const { day, nowMs, hhmm, mins } = nowContext(opts);
  const skip = skipIfHoliday(day, cal, opts.force);
  if (skip) return skip;
  const dir = opts.outDir || outDir();
  const fdir = opts.filingsDir || filingsDir();
  const fo = opts.fo || loadFoUniverse({ today: day });
  const from = addDays(day, -cfg.verifyLookbackDays);
  const hist = opts.histRows ? { ok: true, rows: opts.histRows } : loadHistoryCalendar({ fromDay: addDays(from, -1) });
  const liveCal = readJson(path.join(dir, 'calendar-live.json'), null);
  const rows = mergeCalendar(hist.rows, liveCal && liveCal.ok ? liveCal.rows : []);
  const entries = rows.filter((r) => r.isResults && fo.syms.has(r.sym) && r.meetingDate >= from && r.meetingDate <= day)
    .map((r) => ({ symbol: r.sym, meetingDate: r.meetingDate, announcedAt: r.announcedAt || null, cancelledAt: r.cancelledAt || null, movedTo: r.movedTo || null }))
    .sort((a, b) => a.meetingDate.localeCompare(b.meetingDate) || a.symbol.localeCompare(b.symbol));
  const nseByDay = new Map();
  for (let d = addDays(from, -10); d <= addDays(day, 1); d = addDays(d, 1)) nseByDay.set(d, readFilingsDay(d, fdir));
  const ctx = (bse) => ({ nseByDay, bse, nowMs, graceHours: cfg.missingGraceHours });
  let verified = entries.map((e) => verifyEntry(e, ctx(null)));

  /* evening BSE pass for what NSE's log did not settle (polite, capped) */
  const bseLog = { asked: 0, ok: 0, failed: 0, requests: 0, skipped: null };
  const unresolved = verified.filter((v) => ['NOT_YET', 'MISSING', 'UNVERIFIABLE'].includes(v.state) && v.meetingDate <= day);
  if (opts.noNet || opts.noBse) bseLog.skipped = opts.noNet ? 'NO_NET (flag)' : 'NO_BSE (flag)';
  else if (mins < hhmmToMins(cfg.bseFromHHMM)) bseLog.skipped = `before ${cfg.bseFromHHMM} IST (results mostly land after the close)`;
  else if (unresolved.length) {
    const { BseAnnouncements } = require('./bse-announcements');
    const fetchImpl = opts.bseFetch || politeFetch(cfg.bseGapMs);
    const bse = opts.bse || new BseAnnouncements({ fetch: fetchImpl, minGapMs: 0 });
    for (const v of unresolved.slice(0, cfg.bseMaxPerRun)) {
      bseLog.asked++;
      const r = await bse.get(v.symbol, { force: true, days: cfg.verifyLookbackDays + 2 });
      if (r.ok) bseLog.ok++; else bseLog.failed++;
      const again = verifyEntry(entries.find((e) => e.symbol === v.symbol && e.meetingDate === v.meetingDate), ctx({ asked: true, ok: !!r.ok, rows: r.rows || [], reason: r.reason || null }));
      if (!r.ok) again.bseReason = r.reason;
      verified = verified.map((x) => (x.symbol === again.symbol && x.meetingDate === again.meetingDate ? again : x));
    }
    if (unresolved.length > cfg.bseMaxPerRun) bseLog.skipped = `${unresolved.length - cfg.bseMaxPerRun} unresolved beyond bseMaxPerRun=${cfg.bseMaxPerRun}; the next run continues`;
    bseLog.requests = typeof fetchImpl.count === 'function' ? fetchImpl.count() : null;
  }

  /* reaction tracking: set up for each filing, fill when the session's bhav-equity file exists */
  const rFile = path.join(dir, 'reactions.json');
  const book = readJson(rFile, { about: 'next-session reaction to each verified results filing (docs/224). Paper/research only.', records: {} });
  for (const v of verified) {
    if (v.state !== 'FILED' && v.state !== 'OUTCOME_FILED') continue;
    const key = `${v.symbol}|${v.meetingDate}`;
    if (!book.records[key]) book.records[key] = newReactionRecord(v, cal, cfg);
  }
  const eqDir = opts.eqDir || EQ_DIR;
  for (const [k, rec] of Object.entries(book.records)) {
    if (rec.status !== 'PENDING' || !rec.reactionSession || rec.reactionSession > day) continue;
    const eq = readEquityDay(rec.reactionSession, eqDir);
    if (!eq) { rec.waiting = `no bt-data/bhav-equity file for ${rec.reactionSession} yet (node bt-bhav-equity.js after 18:00 adds it)`; continue; }
    book.records[k] = { ...fillReaction(rec, eq), fillDay: day };
  }
  book.updatedAt = new Date(nowMs).toISOString();
  writeAtomic(rFile, JSON.stringify(book, null, 1));

  /* board quality (docs/224 §9): the filed numbers of every FILED meeting, NSE XBRL, polite + capped, evenings only */
  const qf = cfg.board && cfg.board.qualityFetch ? cfg.board.qualityFetch : null;
  let qualityLog = { skipped: null };
  if (!qf || !qf.enabled) qualityLog.skipped = 'config board.qualityFetch.enabled is off';
  else if (opts.noNet || opts.noQuality) qualityLog.skipped = opts.noNet ? 'NO_NET (flag)' : 'NO_QUALITY (flag)';
  else if (mins < hhmmToMins(qf.fromHHMM)) qualityLog.skipped = `before ${qf.fromHHMM} IST`;
  else if (!verified.some((v) => v.state === 'FILED')) qualityLog.skipped = 'no FILED meeting in the window';
  else {
    try { qualityLog = await fillQuality({ verified, file: qualityFile(dir), fetchImpl: opts.qualityFetch || politeFetch(qf.gapMs), maxRequests: qf.maxRequestsPerRun, nowMs }); }
    catch (e) { qualityLog = { error: e.message }; }               // a quality failure must not cost the EOD file
  }

  const counts = {};
  for (const v of verified) counts[v.state] = (counts[v.state] || 0) + 1;
  const logDays = [...nseByDay.entries()].filter(([, r]) => r !== null).map(([d]) => d);
  const d = { kind: 'EVENTS-EOD', generatedAt: new Date(nowMs).toISOString(), day, hhmm, window: { from, to: day }, counts, verified,
              reactions: Object.values(book.records).filter((r) => r.meetingDate >= from || r.status === 'PENDING'),
              filingsLog: { dir: path.relative(ROOT, fdir).replace(/\\/g, '/'), daysPresent: logDays, daysAbsent: [...nseByDay.keys()].filter((x) => !logDays.includes(x) && x <= day) },
              bse: bseLog, quality: qualityLog, measured: cfg.measured, paperOnly: true };
  d.textGu = gujaratiEod(d);
  const tag = hhmm.replace(':', '');
  writeAtomic(path.join(dir, `${day}-eod.json`), JSON.stringify(d, null, 1));
  writeAtomic(path.join(dir, `${day}-eod-${tag}.gu.txt`), d.textGu + '\n');
  return d;
}

/* ── investing dry run ────────────────────────────────────────────────────── */
function extractInvestingDryRun(target, { write = false, fo = null, outDirPath = null, confirm = null } = {}) {
  const t = target || investingSavedDir();
  let files = [];
  if (fs.existsSync(t) && fs.statSync(t).isDirectory()) files = fs.readdirSync(t).filter((f) => /\.html?$/i.test(f)).map((f) => path.join(t, f));
  else if (fs.existsSync(t)) files = [t];
  if (!files.length) return { ok: false, reason: `no saved .html page at ${t} — nothing extracted (investing.com is never fetched live)`, files: [], rows: [] };
  const all = []; const perFile = [];
  for (const f of files) {
    const stat = fs.statSync(f);
    const r = parseInvestingEarnings(fs.readFileSync(f, 'utf8'), { sourceFile: path.relative(ROOT, f).replace(/\\/g, '/'), savedAt: stat.mtime.toISOString(), fo });
    perFile.push({ file: path.relative(ROOT, f).replace(/\\/g, '/'), ok: r.ok, rows: r.rows.length, reason: r.reason || null, handMadeFixture: /HANDMADE/i.test(f) });
    all.push(...r.rows);
  }
  const rows = confirm ? confirmEstimates(all, confirm.verified || [], confirm.calendar || []) : all;
  const statusCounts = {};
  for (const r of rows) statusCounts[r.status] = (statusCounts[r.status] || 0) + 1;
  const res = { ok: perFile.some((p) => p.ok), files: perFile, statusCounts, rows, wrote: null };
  if (write && res.ok) {
    const f = path.join(outDirPath || outDir(), 'investing-estimates.json');
    writeAtomic(f, JSON.stringify({ about: 'investing.com SAVED pages, extracted; every value UNVERIFIED until confirmEstimates() upgrades the DATE from an NSE/BSE record', extractedAt: new Date().toISOString(), files: perFile, statusCounts, rows }, null, 1));
    res.wrote = f;
  }
  return res;
}

/* ── smoke: 3 requests, >= 3.5 s apart, writes nothing ─────────────────────── */
async function smoke({ day = istParts(Date.now()).day, bseSymbol = 'INFY' } = {}) {
  const f = politeFetch(3500);
  const t0 = Date.now();
  const live = await refreshLiveCalendar({ from: day, to: addDays(day, 7), fetchImpl: f });
  const { BseAnnouncements } = require('./bse-announcements');
  const bse = new BseAnnouncements({ fetch: f, minGapMs: 0 });
  const b = await bse.get(bseSymbol, { force: true, days: 10 });
  const cls = {};
  for (const r of b.rows || []) { const c = classifyFiling(r) || 'other'; cls[c] = (cls[c] || 0) + 1; }
  return { requests: f.count(), seconds: Math.round((Date.now() - t0) / 100) / 10,
    nseBoardMeetings: { ok: live.ok, reason: live.reason, rows: live.rows.length, results: live.rows.filter((r) => r.kind === 'RESULTS').length,
                        withAnnouncedAt: live.rows.filter((r) => r.announcedAt).length, sample: live.rows.slice(0, 3) },
    bse: { symbol: bseSymbol, ok: b.ok, reason: b.reason || null, rows: (b.rows || []).length, classes: cls,
           sample: (b.rows || []).slice(0, 3).map((r) => ({ at: r.atRaw, category: r.category, subCategory: r.subCategory, title: String(r.title || '').slice(0, 90), class: classifyFiling(r) })) } };
}

/* ══ BOARD (docs/224 §9) ═════════════════════════════════════════════════════
 * One row per F&O results meeting in the window, every column decided HERE so the page
 * never computes a direction. INFO_ONLY.
 *   expected move   |reaction-session return| / median |daily return| of the 60 sessions
 *                   before the meeting, median over the stock's PAST results meetings
 *                   (point in time: only meetings whose reaction session is before the
 *                   row's date). Reaction session = first session strictly after the
 *                   meeting date: docs/193 §6 measured that day (11.49x). Stock basis when
 *                   n >= 8, else the universe median of every F&O results meeting so far.
 *   score           FIXED: floor(2 x expectedMoveX), clamped 1..10. Not tuned.
 *   quality         filed numbers only (NSE XBRL), never the price reaction.
 *   side            WAIT unless the pre-registered measurement (docs/224 §9) passed.
 * ═════════════════════════════════════════════════════════════════════════════ */
const MOVE_HIST_FILE = path.join(ROOT, 'bt-data', 'results-move-history.json');
const SIDE_HIST_FILE = path.join(ROOT, 'bt-data', 'results-side-history.json');
const qualityFile = (dir) => path.join(dir || outDir(), 'quality.json');

const BOARD_RULES = Object.freeze({
  reactionSession: 'first session strictly after the board-meeting date (docs/193 §6: the 11.49x day; most results land after hours)',
  baselineSessions: 60,
  baselineMinValid: 40,
  stockMinN: 8,
  score: 'score = floor(2 x expectedMoveX), clamped to 1..10: each 0.5x of a normal day is one point, 5x or more is 10. Fixed before any data was looked at; not tuned.',
  quality: Object.freeze({ patUpPct: 10, patDownPct: -10, revMinPct: 0 }),
  qualityRule: 'loss (PAT < 0) -> NEGATIVE; PAT YoY <= -10% -> NEGATIVE; PAT YoY >= +10% AND revenue YoY >= 0% -> POSITIVE; else NEUTRAL. Previous-year PAT <= 0 with a profit now -> NEUTRAL (YoY undefined). Same quarter one year earlier, same statement (consolidated preferred, standalone labelled). Never the price reaction.',
  side: Object.freeze({ minN: 30, ciLowAbove: 0.5 }),
  timeSlot: 'IST time of the first exchange RESULTS filing: before 09:15 PRE, 09:15 to before 15:30 MKT, 15:30 or later AFTER; a filing on a non-trading day is AFTER (it reacts at the next session).',
});
const TOOLTIPS = Object.freeze({
  upcomingSide: 'Direction not measured — size only',
  info: 'INFO_ONLY — research context, not a trade signal',
});

/** FIXED score mapping. null in -> null out (never a guessed score). */
function scoreOf(x) {
  if (x === null || x === undefined || !Number.isFinite(Number(x))) return null;
  return Math.min(10, Math.max(1, Math.floor(2 * Number(x) + 1e-9)));
}

/** @returns {{slot:'PRE'|'MKT'|'AFTER'|null, why:string}} */
function timeSlotOf(ts, cal) {
  const ms = toMs(ts);
  if (ms === null) return { slot: null, why: 'no timestamp' };
  const p = istParts(ms);
  if (cal && !cal.isTradingDay(p.day)) return { slot: 'AFTER', why: `${p.day} ${p.hhmm} IST is a non-trading day — reacts at the next session` };
  if (p.mins < 9 * 60 + 15) return { slot: 'PRE', why: `${p.hhmm} IST is before 09:15` };
  if (p.mins < 15 * 60 + 30) return { slot: 'MKT', why: `${p.hhmm} IST is between 09:15 and 15:30` };
  return { slot: 'AFTER', why: `${p.hhmm} IST is 15:30 or later` };
}

/** A meeting time stated in a board-meeting notice ("at 2.30 p.m.", "at 11:00 hrs"), or null. */
const NOTICE_TIME_RE = /\b(?:at|from|commencing\s+at|commence\s+at|time\s*:?)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?\s?m\b\.?|p\.?\s?m\b\.?|hrs\b\.?|hours\b)/i;
function noticeTimeOf(text) {
  const m = NOTICE_TIME_RE.exec(String(text || ''));
  if (!m) return null;
  let h = +m[1]; const mi = m[2] ? +m[2] : 0; const ap = m[3].toLowerCase().replace(/[\s.]/g, '');
  if (mi > 59 || h > 23) return null;
  if (ap.startsWith('pm') && h < 12) h += 12;
  if (ap.startsWith('am') && h === 12) h = 0;
  return { hhmm: `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`, text: m[0].trim() };
}

const median = (arr) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r2 = (v) => (v === null || v === undefined ? null : Math.round(v * 100) / 100);

/* corporate-action guard for raw NSE prevClose (docs bt-premove: prevClose is RAW, a split day is a fake move) */
/* bonus 1:4 .. 1:1 .. 9:1 and splits 2/2.5/4/5/10 ... — the share-count ratios NSE actually sees */
const CA_RATIOS = [1.25, 4 / 3, 1.5, 2, 2.5, 3, 4, 5, 6, 10, 20, 25, 50, 100];
/**
 * A price ratio near a split/bonus factor. With the futures OI of both days, the OI must have
 * jumped by the same factor (NSE multiplies open contracts on the ex-date) — that separates a
 * real -33% results crash from a 1:2 bonus. Without OI, the price ratio must be within 1%.
 */
function looksLikeCorporateAction(close, prevClose, futOi = null, futOiPrev = null) {
  const r = close / prevClose - 1;
  if (r > -0.15) return false;                         // splits/bonuses only push the raw price DOWN
  const F = prevClose / close;
  const near = (tol) => CA_RATIOS.some((v) => Math.abs(F / v - 1) <= tol);
  if (futOi > 0 && futOiPrev > 0) return near(0.03) && Math.abs((futOi / futOiPrev) / F - 1) <= 0.15;
  return near(0.01);
}
const MUHURAT = new Set(['2015-11-11', '2017-10-19', '2018-11-07', '2021-11-04', '2022-10-24', '2024-11-01', '2025-10-21']);

/**
 * Per-meeting move ratios from bt-data/bhav-equity (F&O stocks, 2014-09 ..). Offline, slow (~all files).
 * @param {object} a  eqDir; calRows board-meetings rows; toNseSym(bhavSym, day) -> today's NSE symbol
 * @returns {{events:object[], counts:object, range:string[]}}
 */
function buildMoveHistory({ eqDir = EQ_DIR, calRows, toNseSym = (s) => s }) {
  const files = fs.readdirSync(eqDir).filter((f) => /^eq-\d{8}\.csv\.gz$/.test(f)).sort();
  const days = []; const absBy = new Map();            // sym -> Map(dayIndex -> |r| or null (corporate action))
  let oiPrev = new Map(); const caDays = [];
  const counts = { files: files.length, muhuratSkipped: 0, corporateActionDays: 0, meetings: 0, events: 0,
    noReactionSession: 0, notInData: 0, reactionCorporateAction: 0, thinBaseline: 0, zeroBaseline: 0, cancelledSkipped: 0 };
  for (const f of files) {
    const day = `${f.slice(3, 7)}-${f.slice(7, 9)}-${f.slice(9, 11)}`;
    if (MUHURAT.has(day)) { counts.muhuratSkipped++; continue; }
    const di = days.length; days.push(day);
    const lines = zlib.gunzipSync(fs.readFileSync(path.join(eqDir, f))).toString('utf8').split('\n');
    const head = lines[0].trim().split(',');
    const iS = head.indexOf('sym'), iC = head.indexOf('close'), iP = head.indexOf('prevClose'), iO = head.indexOf('futOi');
    const oiToday = new Map();
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',');
      if (!cols[iS]) continue;
      const c = Number(cols[iC]), p = Number(cols[iP]);
      const oi = iO >= 0 ? Number(cols[iO]) : null;
      oiToday.set(cols[iS], oi);
      if (!(c > 0) || !(p > 0)) continue;
      const sym = toNseSym(cols[iS], day);
      let m = absBy.get(sym); if (!m) { m = new Map(); absBy.set(sym, m); }
      if (looksLikeCorporateAction(c, p, oi, oiPrev.get(cols[iS]))) { m.set(di, null); counts.corporateActionDays++; caDays.push(`${day} ${cols[iS]} ${r2((c / p - 1) * 100)}%`); }
      else m.set(di, Math.abs(c / p - 1));
    }
    oiPrev = oiToday;
  }
  const firstAfter = (d) => { let lo = 0, hi = days.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (days[mid] <= d) lo = mid + 1; else hi = mid; } return lo; };
  const events = [];
  const seen = new Set();
  for (const r of calRows) {
    if (!r || !r.isResults) continue;
    if (r.cancelledAt) { counts.cancelledSkipped++; continue; }
    if (r.meetingDate < days[0] || r.meetingDate >= days[days.length - 1]) continue;
    counts.meetings++;
    const m = absBy.get(r.sym);
    if (!m) { counts.notInData++; continue; }
    const ri = firstAfter(r.meetingDate);
    if (ri >= days.length || Date.parse(days[ri]) - Date.parse(r.meetingDate) > 7 * 86400e3) { counts.noReactionSession++; continue; }
    const key = `${r.sym}|${days[ri]}`;
    if (seen.has(key)) continue;                        // two results meetings reacting on the same session: one event
    const a = m.get(ri);
    if (a === undefined) { counts.notInData++; continue; }
    if (a === null) { counts.reactionCorporateAction++; continue; }
    const base = [];
    for (let i = ri - 1; i >= 0 && i >= ri - 1 - BOARD_RULES.baselineSessions && base.length < BOARD_RULES.baselineSessions; i--) {
      if (days[i] >= r.meetingDate) continue;           // the meeting day itself is not "normal"
      const v = m.get(i); if (typeof v === 'number') base.push(v);
    }
    if (base.length < BOARD_RULES.baselineMinValid) { counts.thinBaseline++; continue; }
    const b = median(base);
    if (!(b > 0)) { counts.zeroBaseline++; continue; }
    seen.add(key);
    events.push({ s: r.sym, m: r.meetingDate, r: days[ri], a: Math.round(a * 1e6) / 1e4, b: Math.round(b * 1e6) / 1e4, x: Math.round((a / b) * 1000) / 1000 });
  }
  events.sort((p, q) => p.r.localeCompare(q.r) || p.s.localeCompare(q.s));
  counts.events = events.length;
  return { events, counts, corporateActionDays: caDays, range: [days[0], days[days.length - 1]] };
}

/** Index a move history for point-in-time queries. */
function indexMoveHistory(h) {
  const bySym = new Map();
  for (const e of (h && h.events) || []) { if (!bySym.has(e.s)) bySym.set(e.s, []); bySym.get(e.s).push(e); }
  return { bySym, all: [...((h && h.events) || [])].sort((p, q) => p.r.localeCompare(q.r)), meta: h ? { builtAt: h.builtAt || null, range: h.range || null } : null, _u: new Map() };
}

/**
 * Point in time: only meetings whose reaction session is strictly before `day`.
 * @returns {{expectedMoveX, expectedMoveN, expectedMoveBasis, stock:{x,n}, universe:{x,n}, why}}
 */
function expectedMoveAt(sym, day, idx) {
  if (!idx || !idx.all.length) return { expectedMoveX: null, expectedMoveN: 0, expectedMoveBasis: null, stock: { x: null, n: 0 }, universe: { x: null, n: 0 }, why: 'no move history on disk (node results-watch.js --build-move-history)' };
  const own = (idx.bySym.get(sym) || []).filter((e) => e.r < day).map((e) => e.x);
  let u = idx._u.get(day);
  if (!u) { const xs = idx.all.filter((e) => e.r < day).map((e) => e.x); u = { x: r2(median(xs)), n: xs.length }; idx._u.set(day, u); }
  const stock = { x: r2(median(own)), n: own.length };
  if (own.length >= BOARD_RULES.stockMinN) {
    return { expectedMoveX: stock.x, expectedMoveN: stock.n, expectedMoveBasis: 'stock', stock, universe: u,
      why: `median of ${sym}'s ${stock.n} past results reactions (|first session after the meeting| / median |daily move| of the 60 sessions before)` };
  }
  if (!u.n) return { expectedMoveX: null, expectedMoveN: 0, expectedMoveBasis: null, stock, universe: u, why: `no results reactions before ${day} in the history` };
  return { expectedMoveX: u.x, expectedMoveN: u.n, expectedMoveBasis: 'universe', stock, universe: u,
    why: `${sym} has ${stock.n} past results reactions (< ${BOARD_RULES.stockMinN}); the universe median of ${u.n} F&O results reactions is used` };
}

/* ── filed numbers: NSE results XBRL ─────────────────────────────────────── */
const PAT_TAGS = ['ProfitOrLossAttributableToOwnersOfParent', 'ProfitLossForPeriod', 'ProfitLossForThePeriod'];
const REV_TAGS = ['RevenueFromOperations', 'Income', 'TotalIncome'];
/** Read the current-quarter (context OneD) figures from an NSE results XBRL (legacy in-bse-fin or integrated in-capmkt). */
function parseResultsXbrl(xml) {
  const src = String(xml || '');
  if (!/<xbrli:xbrl|<xbrl/i.test(src)) return { ok: false, reason: 'NOT_XBRL' };
  const val = (tag, ctx = 'OneD') => {
    const re = new RegExp(`<[\\w-]+:${tag}\\b([^>]*)>([^<]*)<`, 'g');
    let m;
    while ((m = re.exec(src))) if (new RegExp(`contextRef="${ctx}"`).test(m[1])) return m[2].trim();
    return null;
  };
  const num = (s) => (s === null || s === '' || !Number.isFinite(Number(s)) ? null : Number(s));
  const tags = {};
  for (const t of [...PAT_TAGS, ...REV_TAGS]) tags[t] = num(val(t));
  const end = val('DateOfEndOfReportingPeriod');
  return { ok: true, start: val('DateOfStartOfReportingPeriod'), end, nature: val('NatureOfReportStandaloneConsolidated'), audited: val('WhetherResultsAreAuditedOrUnaudited'), tags };
}

/**
 * The FIXED quality rule (BOARD_RULES.qualityRule) on two parsed filings of the same statement.
 * @param {object} now   parseResultsXbrl of this quarter;  prev  same quarter one year earlier
 */
function qualityOf(now, prev, { basis = null } = {}) {
  const Q = BOARD_RULES.quality;
  const pick = (list) => list.find((t) => now && prev && now.tags && prev.tags && now.tags[t] !== null && now.tags[t] !== undefined && prev.tags[t] !== null && prev.tags[t] !== undefined) || null;
  const patTag = pick(PAT_TAGS), revTag = pick(REV_TAGS);
  const base = { quality: null, qualityRule: BOARD_RULES.qualityRule, basis, patTag, revTag, patYoYPct: null, revYoYPct: null,
    numbers: now && prev ? { now: { end: now.end || null, pat: patTag ? now.tags[patTag] : null, revenue: revTag ? now.tags[revTag] : null },
                             prev: { end: prev.end || null, pat: patTag ? prev.tags[patTag] : null, revenue: revTag ? prev.tags[revTag] : null } } : null };
  if (!patTag) return { ...base, qualityWhy: 'PAT not found in both filings — no quality' };
  const cr = (v) => `₹${(v / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 1 })} cr`;
  const pN = now.tags[patTag], pP = prev.tags[patTag];
  const pct = (x, y) => Math.round((x / y - 1) * 1e8) / 1e6;     // % rounded to 1e-6 so 900/1000 is exactly -10
  const revYoY = revTag && prev.tags[revTag] > 0 ? pct(now.tags[revTag], prev.tags[revTag]) : null;
  const revTxt = revYoY === null ? 'revenue YoY n/a' : `revenue YoY ${revYoY >= 0 ? '+' : ''}${r2(revYoY)}% (${revTag})`;
  const lab = basis ? ` [${basis}]` : '';
  if (pN < 0) return { ...base, quality: 'NEGATIVE', revYoYPct: r2(revYoY), patYoYPct: pP > 0 ? r2(pct(pN, pP)) : null, qualityWhy: `loss: PAT ${cr(pN)} (${now.end || '?'}) vs ${cr(pP)} a year earlier; ${revTxt}${lab}` };
  if (!(pP > 0)) return { ...base, quality: 'NEUTRAL', revYoYPct: r2(revYoY), qualityWhy: `previous-year PAT ${cr(pP)} <= 0, PAT YoY undefined; ${revTxt}${lab}` };
  const patYoY = pct(pN, pP);
  const why = `PAT YoY ${patYoY >= 0 ? '+' : ''}${r2(patYoY)}% (${cr(pN)} vs ${cr(pP)}, ${patTag}); ${revTxt}${lab}`;
  const out = { ...base, patYoYPct: r2(patYoY), revYoYPct: r2(revYoY) };
  if (patYoY <= Q.patDownPct) return { ...out, quality: 'NEGATIVE', qualityWhy: why };
  if (patYoY >= Q.patUpPct && revYoY !== null && revYoY >= Q.revMinPct) return { ...out, quality: 'POSITIVE', qualityWhy: why };
  if (patYoY >= Q.patUpPct && revYoY === null) return { ...out, quality: 'NEUTRAL', qualityWhy: why + ' — POSITIVE needs revenue YoY >= 0, revenue not found' };
  return { ...out, quality: 'NEUTRAL', qualityWhy: why };
}

/* ── NSE results listings (polite; cookie from the page, as catalyst-calendar does) ── */
const IF_PAGE = 'https://www.nseindia.com/companies-listing/corporate-integrated-filing';
const IF_API = 'https://www.nseindia.com/api/integrated-filing-results?index=equities&type=Integrated%20Filing-%20Financials&symbol=';
const FR_API = 'https://www.nseindia.com/api/corporates-financial-results?index=equities&period=Quarterly&symbol=';
const MON3 = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
/** "30-SEP-2026" / "08-Oct-2026 22:07:33" -> "2026-09-30" / "2026-10-08 22:07:33"; else null */
function nseDt(s) {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})(?:\s+(\d{2}:\d{2}(?::\d{2})?))?/.exec(String(s || '').trim());
  if (!m || !MON3[m[2].toUpperCase()]) return null;
  const d = `${m[3]}-${MON3[m[2].toUpperCase()]}-${m[1].padStart(2, '0')}`;
  return m[4] ? `${d} ${m[4].length === 5 ? m[4] + ':00' : m[4]}` : d;
}
/** Both NSE listings -> one shape: {qe, consolidated:boolean, broadcastAt, xbrl, ixbrl, src}. */
function normaliseResultsListing(integrated, legacy) {
  const out = [];
  for (const r of (integrated && integrated.data) || (Array.isArray(integrated) ? integrated : [])) {
    const qe = nseDt(r.qe_Date); if (!qe || !/\.xml$/i.test(r.xbrl || '')) continue;
    out.push({ qe, consolidated: /^consolidated$/i.test(r.consolidated || ''), broadcastAt: nseDt(r.broadcast_Date), xbrl: r.xbrl, ixbrl: r.ixbrl || null, src: 'integrated', revised: /revis/i.test(r.type_Sub || '') });
  }
  for (const r of Array.isArray(legacy) ? legacy : []) {
    const qe = nseDt(r.toDate); if (!qe || !/\.xml$/i.test(r.xbrl || '') || r.period !== 'Quarterly') continue;
    if (!/non-cumulative/i.test(r.cumulative || 'Non-cumulative')) continue;
    out.push({ qe, consolidated: /^consolidated$/i.test(r.consolidated || ''), broadcastAt: nseDt(r.exchdisstime || r.broadCastDate || r.filingDate), xbrl: r.xbrl, ixbrl: null, src: 'legacy', revised: false });
  }
  return out;
}
const yearEarlier = (qe) => `${+qe.slice(0, 4) - 1}${qe.slice(4)}`;
/**
 * The filing of THIS meeting (broadcast on the meeting day .. +3 days) and the same statement one year earlier.
 * Consolidated preferred; standalone used (and labelled) only when no consolidated pair exists.
 */
function pickQualityPair(listing, meetingDate) {
  const lo = meetingDate, hi = addDays(meetingDate, 3);
  const cands = listing.filter((r) => r.broadcastAt && r.broadcastAt.slice(0, 10) >= lo && r.broadcastAt.slice(0, 10) <= hi && !r.revised)
    .sort((a, b) => a.broadcastAt.localeCompare(b.broadcastAt));
  for (const cons of [true, false]) {
    const now = cands.find((r) => r.consolidated === cons);
    if (!now) continue;
    const prev = listing.filter((r) => r.consolidated === cons && r.qe === yearEarlier(now.qe)).sort((a, b) => (a.src === 'integrated' ? -1 : 1) - (b.src === 'integrated' ? -1 : 1) || String(a.broadcastAt).localeCompare(String(b.broadcastAt)))[0];
    if (prev) return { now, prev, basis: cons ? 'consolidated' : 'standalone' };
  }
  return { now: cands[0] || null, prev: null, basis: null, why: cands.length ? `no filing of the same statement for the quarter ended ${yearEarlier(cands[0].qe)}` : `no results XBRL broadcast between ${lo} and ${hi}` };
}

/** Cookie-holding NSE client for the two listings + nsearchives XBRL, every request through `fetchImpl`, capped. */
function makeResultsClient(fetchImpl, { maxRequests = 20 } = {}) {
  const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36' };
  let cookie = ''; let used = 0;
  const budget = () => { if (used >= maxRequests) throw Object.assign(new Error(`request budget ${maxRequests} spent`), { budget: true }); used++; };
  const text = async (url, headers) => { budget(); const r = await fetchImpl(url, { headers: { ...UA, ...headers }, signal: AbortSignal.timeout(20000) }); return { status: r.status, ok: r.ok, txt: await r.text(), headers: r.headers }; };
  const warm = async () => {
    const r = await text(IF_PAGE, { Accept: 'text/html,application/xhtml+xml' });
    const set = r.headers && typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
    cookie = set.map((c) => String(c).split(';')[0]).join('; ');
  };
  const api = async (url) => {
    if (!cookie) await warm();
    let r = await text(url, { Accept: '*/*', Referer: IF_PAGE, Cookie: cookie });
    if (r.status === 401 || r.status === 403) { await warm(); r = await text(url, { Accept: '*/*', Referer: IF_PAGE, Cookie: cookie }); }
    if (!r.ok) throw new Error(`NSE HTTP ${r.status} for ${url.replace(/\?.*$/, '')}`);
    try { return JSON.parse(r.txt); } catch (e) { throw new Error(`NSE NOT_JSON (${r.txt.length} bytes) — usually an interstitial`); }
  };
  return {
    used: () => used,
    integrated: (sym) => api(IF_API + encodeURIComponent(sym)),
    legacy: (sym) => api(FR_API + encodeURIComponent(sym)),
    xbrl: async (url) => { const r = await text(url, { Accept: '*/*' }); if (!r.ok) throw new Error(`XBRL HTTP ${r.status}`); return r.txt; },
  };
}

/**
 * Quality of one filed meeting. Uses cache.xbrl (url -> parsed) and cache.listing (sym -> rows) first.
 * @returns record {sym, meetingDate, quality, qualityWhy, qualityRule, basis, patYoYPct, revYoYPct, numbers, links, fetchedAt}
 */
async function qualityForMeeting(sym, meetingDate, client, cache, { legacyFallback = true, nowMs = Date.now() } = {}) {
  const rec = { sym, meetingDate, fetchedAt: new Date(nowMs).toISOString(), quality: null, qualityRule: BOARD_RULES.qualityRule, links: {} };
  try {
    const L0 = cache.listing[sym];
    const hasWin = L0 && L0.integrated && L0.integrated.some((r) => r.broadcastAt && r.broadcastAt.slice(0, 10) >= meetingDate && r.broadcastAt.slice(0, 10) <= addDays(meetingDate, 3));
    if (!hasWin) {                                     // not cached, or cached before this filing appeared
      cache.listing[sym] = { ...(cache.listing[sym] || {}), integrated: normaliseResultsListing(await client.integrated(sym), null), at: new Date(nowMs).toISOString() };
    }
    let listing = cache.listing[sym].integrated.concat(cache.listing[sym].legacy || []);
    let pair = pickQualityPair(listing, meetingDate);
    if (pair.now && !pair.prev && legacyFallback && !cache.listing[sym].legacy) {
      cache.listing[sym].legacy = normaliseResultsListing(null, await client.legacy(sym));
      listing = cache.listing[sym].integrated.concat(cache.listing[sym].legacy);
      pair = pickQualityPair(listing, meetingDate);
    }
    rec.links.listing = IF_API + sym;
    if (!pair.now || !pair.prev) return { ...rec, qualityWhy: `numbers not obtainable: ${pair.why}`, retryable: !pair.now };
    const get = async (u) => { if (!cache.xbrl[u]) { const p = parseResultsXbrl(await client.xbrl(u)); if (!p.ok) throw new Error(`${p.reason} at ${u}`); cache.xbrl[u] = p; } return cache.xbrl[u]; };
    const now = await get(pair.now.xbrl); const prev = await get(pair.prev.xbrl);
    rec.links = { listing: IF_API + sym, xbrlNow: pair.now.xbrl, xbrlPrev: pair.prev.xbrl, ixbrlNow: pair.now.ixbrl || null };
    rec.filedAt = pair.now.broadcastAt; rec.quarterEnded = pair.now.qe;
    return { ...rec, ...qualityOf(now, prev, { basis: pair.basis }) };
  } catch (e) {
    return { ...rec, qualityWhy: `numbers not obtainable: ${e.message}`, retryable: true, budget: !!e.budget };
  }
}

/**
 * EVENTS-EOD hook: quality for every FILED meeting not yet settled, within a request budget.
 * Store: data/results-watch/quality.json {records:{"SYM|day":rec}, cache:{listing,xbrl}}.
 */
async function fillQuality({ verified, file, fetchImpl, maxRequests = 20, nowMs = Date.now(), maxAttempts = 3 }) {
  const store = readJson(file, { about: 'filed numbers -> results quality (docs/224 §9). Exchange XBRL only; never the price reaction.', records: {}, cache: { listing: {}, xbrl: {} } });
  store.cache = store.cache || { listing: {}, xbrl: {} };
  const client = makeResultsClient(fetchImpl, { maxRequests });
  const log = { asked: 0, settled: 0, failed: 0, budgetStop: false, requests: 0 };
  for (const v of verified) {
    if (v.state !== 'FILED') continue;
    const key = `${v.symbol}|${v.meetingDate}`;
    const old = store.records[key];
    if (old && (old.quality || !old.retryable || (old.attempts || 0) >= maxAttempts)) continue;
    log.asked++;
    const rec = await qualityForMeeting(v.symbol, v.meetingDate, client, store.cache, { nowMs });
    rec.attempts = ((old && old.attempts) || 0) + 1;
    if (rec.budget) { log.budgetStop = true; break; }
    store.records[key] = rec;
    if (rec.quality) log.settled++; else log.failed++;
  }
  log.requests = client.used();
  store.updatedAt = new Date(nowMs).toISOString();
  writeAtomic(file, JSON.stringify(store, null, 1));
  return log;
}

/* ── side measurement (pre-registered, docs/224 §9) ─────────────────────── */
/** Wilson score interval, 95%. */
function wilson(k, n, z = 1.959964) {
  if (!n) return [null, null];
  const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [(c - h) / d, (c + h) / d];
}
/** points [{quality, r}] -> the pre-registered verdict. */
function measureSide(points, rules = BOARD_RULES.side) {
  const use = points.filter((p) => (p.quality === 'POSITIVE' || p.quality === 'NEGATIVE') && Number.isFinite(p.r));
  const k = use.filter((p) => (p.quality === 'POSITIVE' ? p.r > 0 : p.r < 0)).length;
  const n = use.length;
  const [lo, hi] = wilson(k, n);
  const verdict = n < rules.minN ? 'NOT_ENOUGH' : (lo > rules.ciLowAbove ? 'EDGE' : 'NO_EDGE');
  return { n, k, hitPct: n ? r2((k / n) * 100) : null, ci95Pct: n ? [r2(lo * 100), r2(hi * 100)] : null, neutralExcluded: points.length - n,
    verdict, rule: `n >= ${rules.minN} and Wilson 95% lower bound > ${rules.ciLowAbove * 100}%`, preRegistered: 'docs/224 §9' };
}
function sideText(m) {
  if (!m || m.verdict === undefined) return 'quality→direction not measured (n=0)';
  if (m.verdict === 'NOT_ENOUGH') return `quality→direction not measured (n=${m.n}, needs ${BOARD_RULES.side.minN})`;
  if (m.verdict === 'NO_EDGE') return `measured, no edge (hit ${m.hitPct}%, CI ${m.ci95Pct[0]}–${m.ci95Pct[1]}%, n=${m.n})`;
  return `measured: hit ${m.hitPct}%, CI ${m.ci95Pct[0]}–${m.ci95Pct[1]}%, n=${m.n} — INFO_ONLY`;
}

/* ── board assembly (pure: every input injected) ─────────────────────────── */
const NSE_BM_PAGE = 'https://www.nseindia.com/companies-listing/corporate-filings-board-meetings';
const BOARD_DEFINITIONS = Object.freeze({
  sym: 'NSE symbol (F&O stocks only; universe = the latest bt-data/bhav-stocks file)',
  resultDate: 'the board-meeting date from NSE board-meeting intimations (bt-data/board-meetings.json + the live refresh)',
  reactionSession: BOARD_RULES.reactionSession,
  timeSlot: `${BOARD_RULES.timeSlot} Upcoming rows: only when the board-meeting notice states a meeting time (the meeting start, not the filing time); else null = "time not announced".`,
  status: 'UPCOMING = meeting later today or in the future, nothing filed yet; REPORTED = an NSE/BSE RESULTS filing was seen; POSTPONED = moved or cancelled; NOT_YET = the meeting date has passed and no results filing was seen (verifyState says why: NOT_YET / MISSING / UNVERIFIABLE / OUTCOME_FILED)',
  expectedMoveX: 'how many times a normal day the stock moved on the first session after its past results meetings: median of |that session\'s return| / median |daily return| of the 60 sessions before each meeting. Point in time. SIZE only, never direction.',
  expectedMoveN: 'how many past results reactions the median uses',
  expectedMoveBasis: `'stock' = the stock's own history (n >= ${BOARD_RULES.stockMinN}); 'universe' = the median over every F&O results reaction before this date (the stock has fewer than ${BOARD_RULES.stockMinN})`,
  score: BOARD_RULES.score,
  sign: "'±' = size only, no direction. '+' / '−' appear only when the side measurement passed (never computed in the page)",
  side: "'WAIT' unless a MEASURED side exists (docs/224 §9: n >= 30 and Wilson 95% lower bound > 50%). CALL/PUT would be INFO_ONLY",
  quality: `POSITIVE / NEGATIVE / NEUTRAL from the filed numbers only (NSE results XBRL), REPORTED rows only. ${BOARD_RULES.qualityRule}`,
  qualityWhy: 'the exact numbers used (PAT YoY %, revenue YoY %, the XBRL tags) or why there is no quality',
  source: 'calendar = NSE board-meeting intimation; filing = the exchange results filing (time + PDF); numbers = the XBRL files the quality used',
  info: TOOLTIPS.info,
  tooltips: { upcomingSide: TOOLTIPS.upcomingSide, reportedNoSide: 'Backend has no measured side — WAIT', score: 'Size of the expected move only (1-10), not a direction', expectedMove: 'x of a normal day for this stock, from its past results' },
});

/**
 * @param {object} a
 *   from, days, nowMs, cal, cfg, fo:{syms}, rows (merged calendar), nseByDay Map, eodVerified [], moveIdx, quality {records}, sideMeasurement
 */
function assembleBoard({ from, days, nowMs, cal, cfg, fo, rows, nseByDay, eodVerified = [], moveIdx, quality = { records: {} }, sideMeasurement = null }) {
  const today = istParts(nowMs).day;
  const watch = buildWatchList({ rows, fo: fo.syms, today: from, cal, n: days, measured: cfg.measured });
  /* point in time: a filing logged after `nowMs` does not exist yet for this board */
  const notLater = (t) => { const ms = toMs(t); return ms === null || ms <= nowMs; };
  nseByDay = new Map([...nseByDay].map(([d, r]) => [d, r ? r.filter((f) => notLater(f.sortTime)) : r]));
  const eodBy = new Map(eodVerified.filter((v) => notLater(v.filedAt)).map((v) => [`${v.symbol}|${v.meetingDate}`, v]));
  const sideOk = sideMeasurement && sideMeasurement.verdict === 'EDGE';
  const sideWhyReported = sideText(sideMeasurement);
  const out = [];
  for (const it of watch.items) {
    const key = `${it.symbol}|${it.meetingDate}`;
    let v = null;
    if (it.state === 'SCHEDULED') {
      v = verifyEntry({ symbol: it.symbol, meetingDate: it.meetingDate, announcedAt: it.announcedAt }, { nseByDay, bse: null, nowMs, graceHours: cfg.missingGraceHours });
      const e = eodBy.get(key);
      if (e && e.state === 'FILED' && v.state !== 'FILED') v = e;            // the evening BSE pass found it
    }
    let status;
    if (it.state !== 'SCHEDULED' || (v && v.state === 'POSTPONED')) status = 'POSTPONED';
    else if (v.state === 'FILED') status = 'REPORTED';
    else if (it.meetingDate > today || (it.meetingDate === today && v.state === 'NOT_YET')) status = 'UPCOMING';
    else status = 'NOT_YET';
    let ts;
    if (status === 'REPORTED') { const t = timeSlotOf(v.filedAt, cal); ts = { timeSlot: t.slot, timeSlotSource: `${v.filedSource} results filing ${v.filedAt} IST — ${t.why}` }; }
    else {
      const nt = noticeTimeOf(`${it.purpose || ''}`);
      if (nt) { const t = timeSlotOf(`${it.meetingDate} ${nt.hhmm}`, cal); ts = { timeSlot: t.slot, timeSlotSource: `board-meeting notice states the meeting time "${nt.text}" (meeting start, not the filing time)` }; }
      else ts = { timeSlot: null, timeSlotSource: 'time not announced' };
    }
    const em = expectedMoveAt(it.symbol, it.meetingDate, moveIdx);
    const q = status === 'REPORTED' ? quality.records[key] || null : null;
    const qual = q && q.quality ? q.quality : null;
    let sign = '±', side = 'WAIT', sideWhy;
    if (status !== 'REPORTED') sideWhy = TOOLTIPS.upcomingSide;
    else if (!qual) sideWhy = `no quality yet — ${sideWhyReported}`;
    else if (qual === 'NEUTRAL') sideWhy = `quality NEUTRAL — no side; ${sideWhyReported}`;
    else if (sideOk) { side = qual === 'POSITIVE' ? 'CALL' : 'PUT'; sign = qual === 'POSITIVE' ? '+' : '−'; sideWhy = `${sideWhyReported}`; }
    else sideWhy = sideWhyReported;
    const ev = v && v.evidence ? v.evidence.find((e) => e.class === 'RESULTS') || v.evidence[0] : null;
    out.push({
      sym: it.symbol, resultDate: it.meetingDate, weekday: it.weekday, reactionSession: it.reactionSession,
      timeSlot: ts.timeSlot, timeSlotSource: ts.timeSlotSource,
      status, verifyState: v ? v.state : it.state, movedTo: it.movedTo || (v && v.movedTo) || null,
      expectedMoveX: em.expectedMoveX, expectedMoveN: em.expectedMoveN, expectedMoveBasis: em.expectedMoveBasis,
      expectedMoveStock: em.stock, expectedMoveUniverse: em.universe, expectedMoveWhy: em.why,
      score: scoreOf(em.expectedMoveX),
      sign, side, sideWhy,
      quality: qual, qualityWhy: status !== 'REPORTED' ? 'results not filed yet' : (q ? q.qualityWhy : 'filed numbers not fetched yet (EVENTS-EOD 18:30 / 21:30 fetches them from NSE XBRL)'),
      qualityRule: BOARD_RULES.qualityRule, qualityBasis: q ? q.basis || null : null,
      patYoYPct: q ? q.patYoYPct ?? null : null, revYoYPct: q ? q.revYoYPct ?? null : null,
      info: 'INFO_ONLY',
      source: {
        calendar: { name: 'NSE board-meeting intimation', announcedAt: it.announcedAt, from: it.sources, purpose: it.purpose, url: NSE_BM_PAGE },
        filing: ev ? { source: ev.source, at: ev.at, subject: ev.subject, class: ev.class, url: ev.file || null } : null,
        numbers: q && q.links ? { quarterEnded: q.quarterEnded || null, xbrlNow: q.links.xbrlNow || null, xbrlPrev: q.links.xbrlPrev || null, ixbrlNow: q.links.ixbrlNow || null, fetchedAt: q.fetchedAt || null } : null,
      },
    });
  }
  return {
    ok: true, asOf: new Date(nowMs).toISOString(), info: 'INFO_ONLY', from, days, window: watch.window, sessions: watch.sessions, count: out.length, rows: out,
    sideMeasurement: sideMeasurement || { verdict: 'NOT_MEASURED', n: 0, note: 'no historical quality points on disk (bt-data/results-side-history.json)' },
    moveHistory: moveIdx && moveIdx.meta ? { ...moveIdx.meta, events: moveIdx.all.length, file: 'bt-data/results-move-history.json' } : { events: 0, note: 'missing — node results-watch.js --build-move-history' },
    rules: BOARD_RULES, definitions: BOARD_DEFINITIONS, paperOnly: true,
  };
}

/* ── board from disk (read-only; caches by mtime) ────────────────────────── */
const _bc = new Map();
function cachedByMtime(file, load) {
  let st = null; try { st = fs.statSync(file); } catch (e) { _bc.delete(file); return null; }
  const c = _bc.get(file);
  if (c && c.mtime === st.mtimeMs) return c.v;
  const v = load(); _bc.set(file, { mtime: st.mtimeMs, v });
  return v;
}
function loadMoveIndex(file = MOVE_HIST_FILE) { return cachedByMtime(file, () => { const h = readJson(file, null); return h ? indexMoveHistory(h) : null; }); }
function loadSideMeasurement(file = SIDE_HIST_FILE) { return cachedByMtime(file, () => { const h = readJson(file, null); return h && h.measurement ? h.measurement : null; }); }

function boardFromDisk({ from, days = 5, nowMs = Date.now(), dir = null, cal = null, cfg = null, fdir = null } = {}) {
  cfg = cfg || loadConfig(); cal = cal || makeCalendar();
  const d = dir || outDir();
  const day = from || istParts(nowMs).day;
  const hist = cachedByMtime(CAL_FILE, () => { const h = loadHistoryCalendar(); return h; }) || { ok: false, rows: [] };
  const lo = addDays(day, -40);
  const histRows = hist.rows.filter((r) => r && r.meetingDate >= lo);
  const live = readJson(path.join(d, 'calendar-live.json'), null);
  const liveOk = live && live.ok && (nowMs - Date.parse(live.fetchedAt)) <= cfg.liveCalendarMaxAgeDays * 86400e3;
  const rows = mergeCalendar(histRows, liveOk ? live.rows : []);
  const fo = loadFoUniverse({ today: day });
  const nseByDay = new Map();
  const fd = fdir || filingsDir();
  for (let x = addDays(day, -12); x <= addDays(day, 3 + days * 2); x = addDays(x, 1)) nseByDay.set(x, readFilingsDay(x, fd));
  let eodVerified = [];
  try { for (const f of fs.readdirSync(d).filter((n) => /^\d{4}-\d{2}-\d{2}-eod\.json$/.test(n)).sort().slice(-8)) { const j = readJson(path.join(d, f), null); if (j && Array.isArray(j.verified)) eodVerified.push(...j.verified); } } catch (e) { eodVerified = []; }
  const quality = readJson(qualityFile(d), { records: {} });
  const b = assembleBoard({ from: day, days, nowMs, cal, cfg, fo, rows, nseByDay, eodVerified, moveIdx: loadMoveIndex(), quality, sideMeasurement: loadSideMeasurement() });
  b.calendar = { history: hist.ok ? `bt-data/board-meetings.json (frozen at its last build)` : hist.reason, live: liveOk ? { ok: true, fetchedAt: live.fetchedAt } : { ok: false, warning: 'no live calendar refresh within the last days; meetings intimated after the frozen history file are missing' } };
  b.universe = { source: fo.source, asOf: fo.asOf, size: fo.syms.size };
  return b;
}

/* ── side backfill (offline study; polite, capped, resumable) ────────────── */
/**
 * Historical points for the pre-registered side test. For each symbol: both listings
 * (cached), every quarter with a same-statement filing one year earlier, both XBRLs
 * (cached), the results meeting it belongs to, and the raw/idio return of the first
 * session after that meeting (bt-data/bhav-equity). Writes SIDE_HIST_FILE.
 */
async function backfillSide({ syms, maxRequests = 20, fetchImpl, file = SIDE_HIST_FILE, calRows = null, eqDir = EQ_DIR, nowMs = Date.now() }) {
  const store = readJson(file, { about: 'historical quality x next-session direction for the pre-registered side test (docs/224 §9)', points: {}, cache: { listing: {}, xbrl: {} } });
  const client = makeResultsClient(fetchImpl, { maxRequests });
  const rowsCal = calRows || loadHistoryCalendar().rows;
  const meetingsBy = new Map();
  for (const r of rowsCal) if (r && r.isResults && !r.cancelledAt) { if (!meetingsBy.has(r.sym)) meetingsBy.set(r.sym, []); meetingsBy.get(r.sym).push(r.meetingDate); }
  let eqDays = []; try { eqDays = fs.readdirSync(eqDir).filter((f) => /^eq-\d{8}\.csv\.gz$/.test(f)).map((f) => `${f.slice(3, 7)}-${f.slice(7, 9)}-${f.slice(9, 11)}`).filter((x) => !MUHURAT.has(x)).sort(); } catch (e) { eqDays = []; }
  const log = { requests: 0, newPoints: 0, budgetStop: false, errors: [] };
  try {
    for (const sym of syms) {
      const L = store.cache.listing[sym] = store.cache.listing[sym] || {};
      if (!L.integrated) L.integrated = normaliseResultsListing(await client.integrated(sym), null);
      if (!L.legacy) L.legacy = normaliseResultsListing(null, await client.legacy(sym));
      const all = L.integrated.concat(L.legacy);
      const nows = all.filter((r) => r.broadcastAt && !r.revised).sort((a, b) => b.broadcastAt.localeCompare(a.broadcastAt));
      for (const now of nows) {
        const meeting = (meetingsBy.get(sym) || []).filter((m) => m <= now.broadcastAt.slice(0, 10) && m >= addDays(now.broadcastAt.slice(0, 10), -3)).sort().pop();
        if (!meeting) continue;
        const key = `${sym}|${meeting}`;
        if (store.points[key]) continue;
        const pair = pickQualityPair(all, meeting);
        if (!pair.now || !pair.prev || pair.now.xbrl !== now.xbrl) continue;
        const ri = eqDays.findIndex((x) => x > meeting);
        if (ri < 0 || Date.parse(eqDays[ri]) - Date.parse(meeting) > 7 * 86400e3) continue;
        const eq = readEquityDay(eqDays[ri], eqDir);
        const mine = eq && eq.find((x) => x.sym === sym);
        if (!mine) continue;
        const get = async (u) => { if (!store.cache.xbrl[u]) { const p = parseResultsXbrl(await client.xbrl(u)); store.cache.xbrl[u] = p; } return store.cache.xbrl[u]; };
        const a = await get(pair.now.xbrl); const b = await get(pair.prev.xbrl);
        if (!a.ok || !b.ok) continue;
        const q = qualityOf(a, b, { basis: pair.basis });
        const f = fillReaction({ symbol: sym, reactionSession: eqDays[ri] }, eq);
        if (f.status !== 'FILLED') continue;
        const c = Number(mine.close), p = Number(mine.prevClose);
        store.points[key] = { sym, meetingDate: meeting, quarterEnded: pair.now.qe, basis: pair.basis, quality: q.quality, qualityWhy: q.qualityWhy, reactionSession: eqDays[ri],
          r: looksLikeCorporateAction(c, p) ? null : Math.round((c / p - 1) * 1e6) / 1e6, idioPct: f.fill.idioPct, xbrlNow: pair.now.xbrl, xbrlPrev: pair.prev.xbrl };
        log.newPoints++;
      }
    }
  } catch (e) { if (e.budget) log.budgetStop = true; else log.errors.push(e.message); }
  log.requests = client.used();
  store.measurement = { ...measureSide(Object.values(store.points)), measuredAt: new Date(nowMs).toISOString() };
  store.updatedAt = new Date(nowMs).toISOString();
  writeAtomic(file, JSON.stringify(store, null, 1));
  return { log, measurement: store.measurement, points: Object.keys(store.points).length };
}

/* ── CLI ──────────────────────────────────────────────────────────────────── */
async function main() {
  const A = process.argv.slice(2);
  const opt = (n) => { const a = A.find((x) => x === '--' + n || x.startsWith('--' + n + '=')); return a === undefined ? undefined : (a.includes('=') ? a.slice(a.indexOf('=') + 1) : true); };
  const stamp = () => new Date(Date.now() + IST_MS).toISOString().slice(0, 19).replace('T', ' ') + ' IST';
  if (opt('smoke')) { console.log(JSON.stringify(await smoke({ bseSymbol: typeof opt('bse-symbol') === 'string' ? opt('bse-symbol') : 'INFY' }), null, 1)); return; }
  if (opt('build-move-history')) {
    const changes = BMH.loadSymbolChanges();
    const toNseSym = changes ? BMH.makeMapper(changes) : (s) => s;
    const t0 = Date.now();
    const h = buildMoveHistory({ calRows: loadHistoryCalendar().rows, toNseSym });
    const outFile = typeof opt('out') === 'string' ? path.resolve(opt('out')) : MOVE_HIST_FILE;
    const syms = new Set(h.events.map((e) => e.s));
    const per = [...syms].map((s) => h.events.filter((e) => e.s === s).length);
    const doc = { about: 'per results meeting: |first session after the meeting| / median |daily return| of the 60 sessions before (docs/224 §9). s=sym m=meeting r=reaction session a=|r| % b=baseline median |r| % x=a/b', builtAt: new Date().toISOString(),
      source: 'bt-data/board-meetings.json x bt-data/bhav-equity (raw NSE prevClose; corporate-action days dropped)', rules: { reactionSession: BOARD_RULES.reactionSession, baselineSessions: BOARD_RULES.baselineSessions, baselineMinValid: BOARD_RULES.baselineMinValid },
      range: h.range, counts: h.counts, corporateActionDays: h.corporateActionDays, symbols: syms.size, symbolsWithAtLeast8: per.filter((n) => n >= 8).length, universeMedianX: r2(median(h.events.map((e) => e.x))), events: h.events };
    writeAtomic(outFile, JSON.stringify(doc));
    console.log(JSON.stringify({ ...doc, events: undefined, corporateActionDays: doc.corporateActionDays.length + ' (listed in the file)', file: outFile, seconds: Math.round((Date.now() - t0) / 1000) }, null, 1));
    return;
  }
  if (opt('board')) {
    const b = boardFromDisk({ from: typeof opt('from') === 'string' ? opt('from') : undefined, days: Number(opt('days')) || 5, dir: typeof opt('out') === 'string' ? path.resolve(opt('out')) : null });
    console.log(JSON.stringify(opt('full') ? b : { ...b, rules: undefined, definitions: undefined }, null, 1));
    return;
  }
  if (opt('fetch-quality')) {
    /* quality for FILED meetings of the last verifyLookbackDays, polite and capped; writes <out>/quality.json */
    const cfg = loadConfig(); const cal = makeCalendar();
    const day = typeof opt('day') === 'string' ? opt('day') : istParts(Date.now()).day;
    const od = typeof opt('out') === 'string' ? path.resolve(opt('out')) : outDir();
    const b = boardFromDisk({ from: addDays(day, -cfg.verifyLookbackDays), days: cfg.verifyLookbackDays + 2, cfg, cal, dir: od });
    const verified = b.rows.filter((r) => r.status === 'REPORTED').map((r) => ({ symbol: r.sym, meetingDate: r.resultDate, state: 'FILED' }));
    const qf = cfg.board && cfg.board.qualityFetch ? cfg.board.qualityFetch : { maxRequestsPerRun: 20, gapMs: 3500 };
    const log = await fillQuality({ verified, file: qualityFile(od), fetchImpl: politeFetch(qf.gapMs), maxRequests: Number(opt('max-requests')) || qf.maxRequestsPerRun });
    console.log(JSON.stringify({ reported: verified.map((v) => `${v.symbol}|${v.meetingDate}`), log, file: qualityFile(od) }, null, 1));
    return;
  }
  if (opt('backfill-side')) {
    const syms = String(opt('syms') || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
    if (!syms.length) { console.log('usage: --backfill-side --syms=TCS,INFY [--max-requests=N] [--out=FILE]'); process.exitCode = 2; return; }
    const r = await backfillSide({ syms, maxRequests: Number(opt('max-requests')) || 20, fetchImpl: politeFetch(3500), file: typeof opt('out') === 'string' ? path.resolve(opt('out')) : SIDE_HIST_FILE });
    console.log(JSON.stringify(r, null, 1));
    return;
  }
  if (opt('extract-investing') !== undefined) {
    const t = typeof opt('extract-investing') === 'string' ? path.resolve(opt('extract-investing')) : null;
    const od = typeof opt('out') === 'string' ? path.resolve(opt('out')) : outDir();
    const today = istParts(Date.now()).day;
    /* confirm against what the exchange already says: the NSE calendar (history + the last
       live refresh) and the newest EOD verification, all read from disk — no request */
    const liveCal = readJson(path.join(od, 'calendar-live.json'), null);
    const calendar = mergeCalendar(loadHistoryCalendar({ fromDay: addDays(today, -45) }).rows, liveCal && liveCal.ok ? liveCal.rows : []);
    let eodFiles = [];
    try { eodFiles = fs.readdirSync(od).filter((f) => /-eod\.json$/.test(f)).sort(); } catch (e) { eodFiles = []; }
    const verified = [];
    for (const f of eodFiles.slice(-10)) { const j = readJson(path.join(od, f), null); if (j && Array.isArray(j.verified)) verified.push(...j.verified); }
    const r = extractInvestingDryRun(t, { write: !!opt('write'), fo: loadFoUniverse().syms, outDirPath: od, confirm: { verified, calendar } });
    console.log(JSON.stringify({ ...r, rows: r.rows.slice(0, 20).map((x) => ({ ...x, raw: undefined })), rowsTotal: r.rows.length, confirmedAgainst: { calendarRows: calendar.length, eodFiles: eodFiles.slice(-10) }, mode: opt('write') ? 'WRITE' : 'DRY RUN (nothing written)' }, null, 1));
    return;
  }
  const job = opt('job');
  const common = { noNet: !!opt('no-net'), noBse: !!opt('no-bse'), force: !!opt('force'),
    day: typeof opt('day') === 'string' ? opt('day') : undefined, outDir: typeof opt('out') === 'string' ? path.resolve(opt('out')) : undefined };
  const fns = { watch: jobWatch, preopen: jobPreopen, eod: jobEod };
  if (!fns[job]) { console.log('usage: node results-watch.js --job=watch|preopen|eod [--no-net] [--no-bse] [--day=YYYY-MM-DD] [--out=DIR] [--force]\n       node results-watch.js --extract-investing[=FILE|DIR] [--write]\n       node results-watch.js --smoke'); process.exitCode = 2; return; }
  console.log(`[results-watch] ${stamp()} job=${job} start${common.noNet ? ' (no-net)' : ''}`);
  const r = await fns[job](common);
  if (r.skipped) { console.log(`[results-watch] ${stamp()} job=${job} SKIPPED ${r.day}: ${r.reason}`); return; }
  if (job === 'watch') console.log(`[results-watch] ${stamp()} watch ${r.today}: ${r.count} F&O results meetings in ${r.sessions.length} sessions (${r.active} scheduled); live calendar ${r.calendar.live.ok ? 'ok ' + r.calendar.live.rows + ' rows' : 'NOT AVAILABLE: ' + r.calendar.live.reason}`);
  else if (job === 'preopen') console.log(r.textGu);
  else console.log(`[results-watch] ${stamp()} eod ${r.day}: ${JSON.stringify(r.counts)}; BSE ${JSON.stringify(r.bse)}\n${r.textGu}`);
}

module.exports = {
  loadConfig, makeCalendar, loadFoUniverse, loadHistoryCalendar, normaliseLiveRow, mergeCalendar, buildWatchList,
  politeFetch, makeBoardMeetingsFeed, refreshLiveCalendar, classifyFiling, readFilingsDay, verifyEntry,
  reactionSessionOf, newReactionRecord, fillReaction, readEquityDay, parseInvNumber, parseInvDate, parseInvestingEarnings,
  confirmEstimates, expiryDigest, gujaratiPreopen, gujaratiEod, jobWatch, jobPreopen, jobEod, extractInvestingDryRun, smoke,
  CONFIG_FILE,
  /* board (docs/224 §9) */
  BOARD_RULES, BOARD_DEFINITIONS, TOOLTIPS, MOVE_HIST_FILE, SIDE_HIST_FILE, scoreOf, timeSlotOf, noticeTimeOf, looksLikeCorporateAction,
  buildMoveHistory, indexMoveHistory, expectedMoveAt, parseResultsXbrl, qualityOf, nseDt, normaliseResultsListing, pickQualityPair,
  makeResultsClient, qualityForMeeting, fillQuality, wilson, measureSide, sideText, assembleBoard, boardFromDisk, backfillSide, qualityFile,
};
if (require.main === module) main().catch((e) => { console.error('[results-watch] FATAL', e && e.stack || e); process.exitCode = 1; });
