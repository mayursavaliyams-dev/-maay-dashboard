'use strict';
/**
 * results-watch — calendar -> watch list, verification states, the investing.com saved-page
 * extractor (hand-made fixture), holiday skip, reaction set-up, and the jobs' DISABLED flag.
 * Run: node test/results-watch.test.js
 *
 * @test:unit @test:regression @test:boundary @test:failure
 *
 * No network: every job runs with noNet and injected calendars, universes and directories
 * under a temp folder; nothing under data/ is read for writing. The filing rows below copy
 * the SHAPE of real rows the bot logged on 2026-10-08/09 (data/nse-filings) and the BSE rows
 * measured on 2026-10-10 (TCS), so the classifier is tested on what the exchanges send.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.join(__dirname, '..');
const RW = require(path.join(ROOT, 'results-watch.js'));
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); console.log('  ✓ ' + m); pass++; };
console.log('results-watch\n');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'results-watch-'));
const HOL = new Map([['2026-10-20', 'Dussehra'], ['2026-11-10', 'Diwali Balipratipada']]);
const cal = RW.makeCalendar(HOL);
const cfg = RW.loadConfig();
const FO = new Set(['TCS', 'HCLTECH', 'RBLBANK', 'DMART', 'WIPRO', 'INFY', 'CROMPTON', 'KOTYARKX', 'ANANDRATHI', 'GICRE']);
const ist = (s) => Date.parse(s.replace(' ', 'T') + '+05:30');

/* ── §1 config and calendar ─────────────────────────────────────────────── */
console.log('§1 config, trading calendar, holiday skip');
{
  eq(cfg.measured.meetingDayLift, 2.91, 'config carries the docs/193 meeting-day lift 2.91x');
  eq(cfg.measured.nextSessionLift, 11.49, 'config carries the docs/193 next-session lift 11.49x');
  ok(/NOT A SIGNAL/.test(cfg.measured.verdict), 'config states the lifts are context, not a signal');
  const bad = path.join(TMP, 'bad.json'); fs.writeFileSync(bad, '{"sessionsAhead":5}');
  assert.throws(() => RW.loadConfig(bad), /measured/); ok(true, 'a config without the measured block is refused (no guessed numbers)');
  eq(cal.sessionsFrom('2026-10-16', 3), ['2026-10-16', '2026-10-19', '2026-10-21'], 'sessions skip the weekend AND the Dussehra holiday');
  eq(cal.sessionsFrom('2026-10-10', 1), ['2026-10-12'], 'from a Saturday the first session is Monday');
  eq(cal.next('2026-10-19'), '2026-10-21', 'the session after Mon 19-Oct is Wed 21-Oct (20-Oct holiday)');
  eq(cal.onOrBefore('2026-10-20'), '2026-10-19', 'a holiday expiry moves to the previous session');
}

/* ── §2 calendar -> watch list ──────────────────────────────────────────── */
console.log('\n§2 calendar -> watch list');
const HIST = [
  { sym: 'DMART', meetingDate: '2026-10-10', announcedAt: '2026-10-01T10:00:00+05:30', purpose: 'Board Meeting Intimation | Financial Results', isResults: true, changeNotice: false },
  { sym: 'HCLTECH', meetingDate: '2026-10-12', announcedAt: '2026-09-17T17:22:56+05:30', resultsAnnouncedAt: '2026-09-17T17:22:56+05:30', purpose: 'Board Meeting Intimation | Financial Results/Dividend', isResults: true, changeNotice: false },
  { sym: 'RBLBANK', meetingDate: '2026-10-12', announcedAt: '2026-10-05T10:00:00+05:30', purpose: 'Financial Results', isResults: true, changeNotice: false },
  { sym: 'SMALLCO', meetingDate: '2026-10-12', announcedAt: '2026-10-05T10:00:00+05:30', purpose: 'Financial Results', isResults: true, changeNotice: false },
  { sym: 'GICRE', meetingDate: '2026-10-13', announcedAt: '2026-10-05T10:00:00+05:30', purpose: 'Fund raising', isResults: false, changeNotice: false },
  { sym: 'WIPRO', meetingDate: '2026-10-15', announcedAt: '2026-10-05T16:32:25+05:30', purpose: 'Financial Results', isResults: true, changeNotice: false },
  { sym: 'CROMPTON', meetingDate: '2026-10-16', announcedAt: '2026-10-06T10:00:00+05:30', purpose: 'Financial Results', isResults: true, changeNotice: false, cancelledAt: '2026-10-09T18:00:00+05:30', movedTo: '2026-10-21' },
  { sym: 'INFY', meetingDate: '2026-10-23', announcedAt: '2026-09-15T18:26:43+05:30', purpose: 'Financial Results', isResults: true, changeNotice: false },
  { sym: 'TCS', meetingDate: '2026-10-08', announcedAt: '2026-09-10T10:00:00+05:30', purpose: 'Financial Results', isResults: true, changeNotice: false },
];
{
  const w = RW.buildWatchList({ rows: HIST, fo: FO, today: '2026-10-12', cal, n: 5, measured: cfg.measured });
  const syms = w.items.map((x) => `${x.meetingDate}:${x.symbol}`);
  eq(w.sessions, ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16'], 'five sessions from Monday');
  eq(syms, ['2026-10-10:DMART', '2026-10-12:HCLTECH', '2026-10-12:RBLBANK', '2026-10-15:WIPRO', '2026-10-16:CROMPTON'], 'F&O results meetings only, inside the window; Saturday meeting kept (reacts Monday)');
  ok(!syms.some((s) => /SMALLCO|GICRE|INFY|TCS/.test(s)), 'non-F&O, non-results, beyond-window and already-past (before last session) rows are excluded');
  const dm = w.items.find((x) => x.symbol === 'DMART');
  eq([dm.meetingIsSession, dm.reactionSession, dm.lift.meetingDay, dm.lift.nextSession, dm.reactsToday], [false, '2026-10-12', null, 11.49, true], 'a Saturday meeting: no meeting-day lift, reaction Monday at 11.49x');
  const hc = w.items.find((x) => x.symbol === 'HCLTECH');
  eq([hc.lift.meetingDay, hc.reactionSession, hc.noticeDays], [2.91, '2026-10-13', 25], 'a session-day meeting: 2.91x that day, reaction next session, notice days from the results intimation');
  const cr = w.items.find((x) => x.symbol === 'CROMPTON');
  eq([cr.state, cr.movedTo], ['MOVED', '2026-10-21'], 'a moved meeting stays visible, flagged MOVED with its new date');
  eq(w.active, 4, 'active counts only SCHEDULED rows');
  const w2 = RW.buildWatchList({ rows: [...HIST, { sym: 'WIPRO', meetingDate: '2026-10-19', isResults: true }, { sym: 'INFY', meetingDate: '2026-10-21', isResults: true }], fo: FO, today: '2026-10-16', cal, n: 3, measured: cfg.measured });
  eq(w2.window.to, '2026-10-21', 'the window end skips the holiday (3 sessions from Fri 16-Oct end Wed 21-Oct)');
  eq(w2.items.find((x) => x.symbol === 'WIPRO' && x.meetingDate === '2026-10-19').reactionSession, '2026-10-21', 'a meeting on the day before a holiday reacts after the holiday');
}

/* ── §3 live refresh merge (change notices) ─────────────────────────────── */
console.log('\n§3 live calendar merge');
{
  const live = [
    { symbol: 'TATAELXSI', date: '2026-10-13', purpose: 'Board Meeting Intimation', desc: 'to consider the Unaudited Financial results for the quarter ended September 2026', kind: 'RESULTS', announcedAt: '2026-10-09T16:00:00+05:30' },
    { symbol: 'WIPRO', date: '2026-10-15', purpose: 'Board Meeting Intimation', desc: 'The Board meeting scheduled to be held on October 15, 2026 has been postponed to October 22, 2026', kind: 'OTHER', announcedAt: '2026-10-11T10:00:00+05:30' },
  ];
  const m = RW.mergeCalendar(HIST, live);
  const get = (s, d) => m.find((r) => r.sym === s && r.meetingDate === d);
  ok(get('TATAELXSI', '2026-10-13') && get('TATAELXSI', '2026-10-13').isResults, 'a meeting intimated after the frozen history file is added from the live refresh');
  eq([get('WIPRO', '2026-10-15').cancelledAt, get('WIPRO', '2026-10-15').movedTo], ['2026-10-11T10:00:00+05:30', '2026-10-22'], 'a live postponement cancels the old date and names the new one');
  ok(get('WIPRO', '2026-10-22') && get('WIPRO', '2026-10-22').derived && get('WIPRO', '2026-10-22').isResults, 'the new date is created (derived) and inherits isResults');
  eq(get('HCLTECH', '2026-10-12').sources, ['history'], 'untouched history rows keep their source');
}

/* ── §4 filing classifier on real-shape rows ────────────────────────────── */
console.log('\n§4 filing classifier');
{
  const C = RW.classifyFiling;
  eq(C({ subject: 'Outcome of Board Meeting', detail: 'Tata Consultancy Services Limited has submitted to the Exchange, the financial results for the period ended September 30, 2026.' }), 'RESULTS', 'NSE outcome naming financial results -> RESULTS');
  eq(C({ subject: 'Outcome of Board Meeting', detail: 'Can Fin Homes Limited has submitted to the Exchange regarding the Outcome of Board Meeting of Un-Audited Financial Results for the 2nd Quarter' }), 'RESULTS', 'NSE outcome "Un-Audited Financial Results" -> RESULTS');
  eq(C({ subject: 'Outcome of Board Meeting', detail: 'General Insurance Corporation of India has informed the Exchange regarding Outcome of Board Meeting held on October 09, 2026, wherein the Board approved' }), 'OUTCOME', 'NSE outcome that does not name results -> OUTCOME (held, open the PDF)');
  eq(C({ subject: 'Integrated Filing- Financial', detail: 'Integrated Filing (Financials) for the quarter ended 30th June, 2026' }), 'RESULTS', 'Integrated Filing- Financial -> RESULTS');
  eq(C({ subject: 'Updates', detail: "Kotyark Industries Limited has informed the Exchange regarding 'Cancellation of Board Meeting scheduled to be held on Monday, October 12, 2026'." }), 'CHANGE', 'a board-meeting cancellation under "Updates" -> CHANGE');
  eq(C({ subject: 'Corporate Insolvency Resolution Process', detail: 'regarding the postponement of the 13th COC meeting to be held on Thursday, October 08, 2026' }), null, 'a postponed COC meeting is not a board-meeting change');
  eq(C({ subject: 'Reply to Clarification- Financial results', detail: 'clarification' }), null, 'a clarification reply is not a results filing');
  eq(C({ category: 'Result', subCategory: 'Financial Results', title: 'Financial Results For The Quarter And Six-Month Period Ended September 30, 2026' }), 'RESULTS', 'BSE Result / Financial Results row -> RESULTS (shape measured 2026-10-10)');
  eq(C({ category: 'Board Meeting', subCategory: 'Outcome of Board Meeting', title: 'Board Meeting Outcome for Financial Results For The Quarter And Six-Month Period' }), 'RESULTS', 'BSE Board Meeting outcome naming results -> RESULTS');
  eq(C({ category: 'Company Update', subCategory: 'Newspaper Publication', title: 'Announcement under Regulation 30 (LODR)-Newspaper Publication' }), null, 'BSE newspaper publication -> not a filing of results');
}

/* ── §5 verification states ─────────────────────────────────────────────── */
console.log('\n§5 verification states: FILED / OUTCOME_FILED / POSTPONED / NOT_YET / MISSING / UNVERIFIABLE');
{
  const day = (d, rows) => [d, rows];
  const nseByDay = new Map([
    day('2026-10-08', [{ symbol: 'TCS', subject: 'Outcome of Board Meeting', detail: 'Tata Consultancy Services Limited has submitted to the Exchange, the financial results for the period ended September 30, 2026.', sortTime: '2026-10-08 15:40:12', file: 'https://nsearchives.nseindia.com/corporate/TCS.pdf' }]),
    day('2026-10-09', [
      { symbol: 'GICRE', subject: 'Outcome of Board Meeting', detail: 'has informed the Exchange regarding Outcome of Board Meeting held on October 09, 2026, wherein the Board approved', sortTime: '2026-10-09 19:11:55' },
      { symbol: 'KOTYARKX', subject: 'Updates', detail: "has informed the Exchange regarding 'Cancellation of Board Meeting scheduled to be held on Monday, October 12, 2026'.", sortTime: '2026-10-09 16:01:00' },
      { symbol: 'WIPRO', subject: 'Updates', detail: 'The Board meeting scheduled to be held on October 15, 2026 has been postponed to October 22, 2026', sortTime: '2026-10-09 17:00:00' },
      { symbol: 'INFY', subject: 'Updates', detail: 'Cancellation of Board Meeting scheduled to be held on October 14, 2026', sortTime: '2026-10-09 17:00:00' },
    ]),
    day('2026-10-10', []), day('2026-10-11', []), day('2026-10-12', []), day('2026-10-13', []), day('2026-10-14', []), day('2026-10-15', []), day('2026-10-16', []),
    day('2026-10-05', null), day('2026-10-06', null),
  ]);
  const ctx = (now, bse = null) => ({ nseByDay, bse, nowMs: ist(now), graceHours: cfg.missingGraceHours });
  const v1 = RW.verifyEntry({ symbol: 'TCS', meetingDate: '2026-10-08' }, ctx('2026-10-08 21:30'));
  eq([v1.state, v1.filedSource, v1.filedAt], ['FILED', 'NSE', '2026-10-08 15:40:12'], 'TCS: results filing on the meeting day -> FILED with time and source');
  ok(v1.evidence[0].file && /TCS/.test(v1.evidence[0].file), 'evidence carries the exchange PDF link');
  eq(RW.verifyEntry({ symbol: 'GICRE', meetingDate: '2026-10-09' }, ctx('2026-10-09 21:30')).state, 'OUTCOME_FILED', 'outcome without the word results -> OUTCOME_FILED, not FILED');
  const k = RW.verifyEntry({ symbol: 'KOTYARKX', meetingDate: '2026-10-12', announcedAt: '2026-10-01T10:00:00+05:30' }, ctx('2026-10-12 15:50'));
  eq([k.state, k.linked], ['POSTPONED', true], 'a cancellation notice naming this date -> POSTPONED');
  const w = RW.verifyEntry({ symbol: 'WIPRO', meetingDate: '2026-10-15', announcedAt: '2026-10-05T16:32:25+05:30' }, ctx('2026-10-15 21:30'));
  eq([w.state, w.movedTo], ['POSTPONED', '2026-10-22'], 'a postponement notice -> POSTPONED with movedTo read from the text');
  eq(RW.verifyEntry({ symbol: 'WIPRO', meetingDate: '2026-10-22', announcedAt: '2026-10-09T17:00:00+05:30' }, ctx('2026-10-12 08:45')).state, 'NOT_YET', 'the notice that created the NEW date does not postpone the new date');
  eq(RW.verifyEntry({ symbol: 'INFY', meetingDate: '2026-10-16', announcedAt: '2026-09-15T18:26:43+05:30' }, ctx('2026-10-16 15:50')).state, 'NOT_YET', 'a cancellation naming a DIFFERENT date is another meeting, not this one');
  eq(RW.verifyEntry({ symbol: 'KOTYARKX', meetingDate: '2026-10-12', announcedAt: '2026-10-09T18:00:00+05:30' }, ctx('2026-10-12 15:50')).state, 'NOT_YET', 'a change notice older than this meeting\'s intimation is ignored');
  eq(RW.verifyEntry({ symbol: 'CROMPTON', meetingDate: '2026-10-16', cancelledAt: '2026-10-09T18:00:00+05:30', movedTo: '2026-10-21' }, ctx('2026-10-16 21:30')).state, 'POSTPONED', 'a calendar cancellation -> POSTPONED (source calendar)');
  const ny = RW.verifyEntry({ symbol: 'HCLTECH', meetingDate: '2026-10-12' }, ctx('2026-10-12 21:30'));
  eq(ny.state, 'NOT_YET', 'meeting day evening, nothing filed -> NOT_YET');
  eq(RW.verifyEntry({ symbol: 'HCLTECH', meetingDate: '2026-10-12' }, ctx('2026-10-13 08:59')).state, 'NOT_YET', 'still NOT_YET until meeting day + grace (09:00 next day)');
  const mi = RW.verifyEntry({ symbol: 'HCLTECH', meetingDate: '2026-10-12' }, ctx('2026-10-13 15:50'));
  eq([mi.state, mi.logDaysPresent], ['MISSING', 2], 'window closed, logs present, nothing seen -> MISSING');
  const un = RW.verifyEntry({ symbol: 'HCLTECH', meetingDate: '2026-10-05' }, ctx('2026-10-08 15:50'));
  eq(un.state, 'UNVERIFIABLE', 'window closed but no filings log for those days -> UNVERIFIABLE, never MISSING');
  const bseRow = { category: 'Result', subCategory: 'Financial Results', title: 'Financial Results For The Quarter Ended September 30, 2026', at: ist('2026-10-05 16:10'), atRaw: '2026-10-05T16:10:00' };
  const vb = RW.verifyEntry({ symbol: 'HCLTECH', meetingDate: '2026-10-05' }, ctx('2026-10-08 18:30', { asked: true, ok: true, rows: [bseRow] }));
  eq([vb.state, vb.filedSource, vb.bseAsked], ['FILED', 'BSE', true], 'a BSE results row settles what the NSE log could not -> FILED (BSE)');
  const vbOld = RW.verifyEntry({ symbol: 'HCLTECH', meetingDate: '2026-10-05' }, ctx('2026-10-08 18:30', { asked: true, ok: true, rows: [{ ...bseRow, at: ist('2026-07-15 16:10') }] }));
  eq(vbOld.state, 'MISSING', 'a BSE results row from another quarter does not count (BSE answered, nothing in the window -> MISSING)');
}

/* ── §6 reaction tracking ───────────────────────────────────────────────── */
console.log('\n§6 next-session reaction set-up and fill');
{
  eq(RW.reactionSessionOf('2026-10-08 15:40:12', cal), '2026-10-09', 'filed 15:40 (after the close) -> next session');
  eq(RW.reactionSessionOf('2026-10-09 13:15:00', cal), '2026-10-09', 'filed 13:15 on a session -> that session');
  eq(RW.reactionSessionOf('2026-10-10 21:07:26', cal), '2026-10-12', 'filed on a Saturday -> Monday');
  eq(RW.reactionSessionOf('2026-10-19 19:00:00', cal), '2026-10-21', 'filed the evening before the Dussehra holiday -> the session after it');
  const rec = RW.newReactionRecord({ symbol: 'TCS', meetingDate: '2026-10-08', filedAt: '2026-10-08 15:40:12', filedSource: 'NSE', state: 'FILED' }, cal, cfg);
  eq([rec.reactionSession, rec.baseSession, rec.status, rec.measuredLift], ['2026-10-09', '2026-10-08', 'PENDING', 11.49], 'record: reaction and base sessions, PENDING, carries the 11.49x context');
  const eqRows = [
    { sym: 'TCS', close: '3150', prevClose: '3000' },   // +5.0%
    { sym: 'A', close: '101', prevClose: '100' }, { sym: 'B', close: '99', prevClose: '100' }, { sym: 'C', close: '100', prevClose: '100' },
    { sym: 'D', close: '0', prevClose: '100' },
  ];
  const f = RW.fillReaction(rec, eqRows);
  eq([f.status, f.fill.retPct, f.fill.mktPct, f.fill.nStocks], ['FILLED', 5, 0.5, 4], 'r = close/prevClose - 1; mkt = median of all valid rows; a zero close is dropped, not counted');
  eq([f.fill.idioPct, f.fill.e1, f.fill.up], [4.5, false, true], 'idiosyncratic 4.5% is below the 5% E1 bar');
  eq(RW.fillReaction(rec, [{ sym: 'A', close: '1', prevClose: '1' }]).status, 'NO_PRICE', 'symbol absent from the file -> NO_PRICE, never a zero move');
}

/* ── §7 investing.com extractor (HAND-MADE fixture, no network) ─────────── */
console.log('\n§7 investing.com saved-page extractor');
{
  const FIX = path.join(__dirname, 'fixtures', 'investing-earnings-calendar.HANDMADE.html');
  const html = fs.readFileSync(FIX, 'utf8');
  ok(/HAND-MADE FIXTURE\. NOT A CAPTURED INVESTING\.COM PAGE/.test(html), 'the fixture says, in its first lines, that it is hand-made and not a captured page');
  const r = RW.parseInvestingEarnings(html, { fo: FO });
  eq([r.ok, r.rows.length], [true, 5], 'five company rows parsed');
  const tcs = r.rows.find((x) => x.symbol === 'TCS');
  eq([tcs.date, tcs.epsActual, tcs.epsEst, tcs.revActual, tcs.revEst, tcs.marketCap, tcs.time], ['2026-10-08', 36.1, 35, 660e9, 650e9, 12e12, 'AFTER_CLOSE'], 'TCS row: date from the day header, B/T suffixes, "/ forecast" cells, time');
  const hcl = r.rows.find((x) => x.symbol === 'HCLTECH');
  eq([hcl.epsActual, hcl.revActual, hcl.epsEst, hcl.time], [null, null, 16.5, 'BEFORE_OPEN'], '"--" is null, never 0');
  const sm = r.rows.find((x) => x.symbol === 'XYZSMALL');
  eq([sm.fo, sm.company, sm.revEst, sm.time], [false, 'Small Example & Co Ltd', 850e6, null], 'non-F&O flagged fo:false; entity decoded; M suffix; blank time is null');
  ok(r.rows.every((x) => x.status === 'UNVERIFIED' && x.verification === null), 'every extracted row starts UNVERIFIED');
  eq(RW.parseInvNumber('1,234.5'), 1234.5, 'thousands separators');
  eq(RW.parseInvNumber('abc'), null, 'garbage -> null');
  const bad = RW.parseInvestingEarnings('<html><div class="newLayout">Earnings</div></html>');
  eq([bad.ok, bad.reason, bad.rows.length], [false, 'LAYOUT_NOT_RECOGNISED', 0], 'an unrecognised layout is ok:false with a reason, never an empty success');
  const verified = [{ symbol: 'TCS', meetingDate: '2026-10-08', state: 'FILED', evidence: [{ source: 'NSE', at: '2026-10-08 15:40:12' }] }];
  const c = RW.confirmEstimates(r.rows, verified, HIST);
  const st = (s) => c.find((x) => x.symbol === s).status;
  eq(st('TCS'), 'DATE_CONFIRMED', 'TCS date confirmed by the NSE results filing');
  eq(st('HCLTECH'), 'DATE_SCHEDULED_BY_NSE', 'HCLTECH date matches an NSE board-meeting intimation');
  eq(st('INFY'), 'DATE_CONFLICT', 'INFY: investing.com says 15-Oct, NSE says 23-Oct -> DATE_CONFLICT');
  eq(c.find((x) => x.symbol === 'INFY').verification.nseDate, '2026-10-23', 'the conflict names the NSE date');
  eq(st('XYZSMALL'), 'UNVERIFIED', 'no exchange record -> stays UNVERIFIED');
  ok(/never confirms/.test(c.find((x) => x.symbol === 'TCS').verification.note), 'even a confirmed row says the estimates are not exchange figures');
  const src = fs.readFileSync(path.join(ROOT, 'results-watch.js'), 'utf8');
  ok(!/https?:\/\/[^\s'"`]*investing\.com/i.test(src), 'results-watch.js contains no investing.com URL (no live fetch possible)');
  const dry = RW.extractInvestingDryRun(path.join(TMP, 'no-such-dir'));
  eq([dry.ok, dry.rows.length], [false, 0], 'dry run with no saved pages says so and extracts nothing');
  const dry2 = RW.extractInvestingDryRun(FIX, { fo: FO, confirm: { verified, calendar: HIST } });
  eq([dry2.ok, dry2.files[0].handMadeFixture, dry2.wrote], [true, true, null], 'dry run on the fixture: parsed, flagged hand-made, nothing written');
}

/* ── §8 jobs end-to-end (noNet, temp dirs) ──────────────────────────────── */
console.log('\n§8 jobs end-to-end (no network)');
(async () => {
  const out = path.join(TMP, 'out'); const fdir = path.join(TMP, 'filings'); const eqDir = path.join(TMP, 'eq');
  fs.mkdirSync(fdir, { recursive: true }); fs.mkdirSync(eqDir, { recursive: true });
  const fo = { syms: FO, source: 'test', asOf: '2026-10-07', stockExpiries: ['2026-10-27', '2026-11-23'] };
  const registry = { instruments: () => ['NIFTY', 'SENSEX'], expiryType: () => 'WEEKLY', nextExpiry: (i) => (i === 'NIFTY' ? '2026-10-20' : '2026-10-15') };
  const common = { noNet: true, cal, fo, outDir: out, histRows: HIST, filingsDir: fdir, eqDir, registry, config: cfg };

  const hol = await RW.jobWatch({ ...common, day: '2026-10-20', nowMs: ist('2026-10-20 08:40') });
  eq([hol.skipped, hol.reason], [true, 'NSE holiday: Dussehra'], 'RESULTS-WATCH on an NSE holiday skips and says why');
  const sat = await RW.jobEod({ ...common, day: '2026-10-10', nowMs: ist('2026-10-10 15:50') });
  eq([sat.skipped, sat.reason], [true, 'weekend'], 'EVENTS-EOD on a weekend skips');
  ok(!fs.existsSync(path.join(out, '2026-10-20-watch.json')), 'a skipped job writes nothing');

  const w = await RW.jobWatch({ ...common, day: '2026-10-12', nowMs: ist('2026-10-12 08:40') });
  ok(fs.existsSync(path.join(out, '2026-10-12-watch.json')) && w.count === 5, 'RESULTS-WATCH writes <day>-watch.json');
  eq(w.calendar.live.ok, false, 'without a live refresh the output says so (frozen-history warning)');
  ok(/NOT in this list/.test(w.calendar.live.warning), 'and warns that later intimations are missing');

  const p = await RW.jobPreopen({ ...common, day: '2026-10-12', nowMs: ist('2026-10-12 08:45') });
  eq(p.resultsToday.map((x) => x.symbol), ['HCLTECH', 'RBLBANK'], 'EVENTS-PREOPEN: today\'s results meetings');
  eq(p.reactionToday.map((x) => x.symbol), ['DMART'], 'EVENTS-PREOPEN: today is the reaction session of the Saturday meeting');
  eq([p.exDates.ok, p.ban.ok], [false, false], 'no network -> ex-dates and ban list reported unavailable, not empty');
  const nifty = p.expiry.index.find((x) => x.inst === 'NIFTY');
  eq([nifty.registryDate, nifty.session], ['2026-10-20', '2026-10-19'], 'expiry digest: a holiday expiry is shown on the previous session, with a note');
  eq(p.expiry.stock.next, '2026-10-27', 'stock F&O expiry from the exchange bhavcopy list');
  const gu = fs.readFileSync(path.join(out, '2026-10-12-preopen.gu.txt'), 'utf8');
  ok(/પ્રી-ઓપન/.test(gu) && /HCLTECH/.test(gu) && /DMART/.test(gu) && /11\.49/.test(gu), 'Gujarati digest written, names the stocks and the lift');
  ok(/સંકેત નથી/.test(gu), 'Gujarati digest says it is not a signal');

  /* EOD: filings logs for 12/13-Oct, TCS-style filing for HCLTECH, nothing for RBLBANK */
  const line = (o) => JSON.stringify(o) + '\n';
  fs.writeFileSync(path.join(fdir, '2026-10-12.jsonl'), line({ symbol: 'HCLTECH', subject: 'Outcome of Board Meeting', detail: 'HCL Technologies Limited has submitted to the Exchange, the financial results for the period ended September 30, 2026.', sortTime: '2026-10-12 17:05:00', file: 'x.pdf' }) + '{"torn');
  fs.writeFileSync(path.join(fdir, '2026-10-13.jsonl'), '');
  const e1 = await RW.jobEod({ ...common, day: '2026-10-12', nowMs: ist('2026-10-12 21:30') });
  const st = (s) => e1.verified.find((v) => v.symbol === s).state;
  eq([st('HCLTECH'), st('RBLBANK'), st('DMART')], ['FILED', 'NOT_YET', 'UNVERIFIABLE'], 'EVENTS-EOD 21:30: HCLTECH FILED, RBLBANK NOT_YET, DMART (no Saturday log) UNVERIFIABLE');
  eq(e1.bse.skipped, 'NO_NET (flag)', 'no BSE request without the network');
  const book = JSON.parse(fs.readFileSync(path.join(out, 'reactions.json'), 'utf8'));
  eq([book.records['HCLTECH|2026-10-12'].reactionSession, book.records['HCLTECH|2026-10-12'].status], ['2026-10-13', 'PENDING'], 'reaction record set up for the filing (17:05 -> next session), PENDING');
  ok(fs.readdirSync(out).some((f) => /^2026-10-12-eod-2130\.gu\.txt$/.test(f)), 'Gujarati EOD text written per run time');

  /* next day: the bhav-equity file exists -> filled; RBLBANK now MISSING */
  const csv = 'date,sym,open,high,low,close,prevClose\n2026-10-13,HCLTECH,1,1,1,1590,1500\n2026-10-13,A,1,1,1,100,100\n2026-10-13,B,1,1,1,101,100\n';
  fs.writeFileSync(path.join(eqDir, 'eq-20261013.csv.gz'), zlib.gzipSync(csv));
  const e2 = await RW.jobEod({ ...common, day: '2026-10-13', nowMs: ist('2026-10-13 15:50') });
  eq(e2.verified.find((v) => v.symbol === 'RBLBANK').state, 'MISSING', 'next day after the grace: RBLBANK MISSING (logs present, nothing seen)');
  const filled = e2.reactions.find((r) => r.symbol === 'HCLTECH');
  eq([filled.status, filled.fill.retPct, filled.fill.mktPct, filled.fill.idioPct, filled.fill.e1], ['FILLED', 6, 1, 5, true], 'reaction filled from bhav-equity: +6% vs median +1% = 5% idiosyncratic, E1');
  const e3 = await RW.jobEod({ ...common, day: '2026-10-13', nowMs: ist('2026-10-13 18:30') });
  eq(Object.keys(JSON.parse(fs.readFileSync(path.join(out, 'reactions.json'), 'utf8')).records).length, 1, 're-running EOD does not duplicate reaction records');
  ok(e3.counts.FILED === 1, 'EOD is idempotent');
  const out2 = path.join(TMP, 'out-corrupt'); fs.mkdirSync(out2, { recursive: true });
  fs.writeFileSync(path.join(out2, 'reactions.json'), '{"records": {"HCLTECH|2026-10-12": ');
  let threw = null;
  try { await RW.jobEod({ ...common, outDir: out2, day: '2026-10-13', nowMs: ist('2026-10-13 15:50') }); } catch (e) { threw = e.message; }
  ok(threw && /corrupt/.test(threw) && fs.readFileSync(path.join(out2, 'reactions.json'), 'utf8').startsWith('{"records"'), 'a corrupt reaction book fails the run and is left untouched (never replaced by an empty one)');

  /* §9 polite fetch, mount, installer */
  console.log('\n§9 polite fetch, read-only routes, Task Scheduler installer (DISABLED)');
  const stamps = [];
  const pf = RW.politeFetch(60, async (u) => { stamps.push(Date.now()); return { ok: true, url: u }; });
  await Promise.all([pf('a'), pf('b'), pf('c')]);
  ok(pf.count() === 3 && stamps[1] - stamps[0] >= 55 && stamps[2] - stamps[1] >= 55, 'politeFetch serialises requests at least the gap apart (and counts them)');

  const routes = new Map();
  const app = { get: (p0, h) => routes.set(p0, h) };
  require(path.join(ROOT, 'results-watch.mount.js'))(app, { dir: out });
  ok(['/api/results-watch', '/api/results-watch/day', '/api/results-watch/reactions', '/api/results-watch/days'].every((r0) => routes.has(r0)), 'mount registers four GET routes (no POST: read-only)');
  let body = null; let code = 200;
  const res = { json: (j) => { body = j; return res; }, status: (s) => { code = s; return res; } };
  routes.get('/api/results-watch/day')({ query: { day: '2026-10-12', kind: 'preopen' } }, res);
  ok(body.ok && body.data.kind === 'EVENTS-PREOPEN', '/day returns the preopen file');
  routes.get('/api/results-watch/day')({ query: { day: '../../x', kind: 'watch' } }, res);
  eq(code, 400, 'a bad day parameter is refused (no path traversal)');
  routes.get('/api/results-watch/day')({ query: { day: '2026-10-21', kind: 'eod' } }, res);
  eq([body.ok, body.error], [false, 'NO_FILE'], 'a day with no file is NO_FILE, not an empty day');

  const ps1 = fs.readFileSync(path.join(ROOT, 'tools', 'results-watch-install.ps1'), 'utf8');
  ok(/New-ScheduledTaskSettingsSet -Disable /.test(ps1), 'installer registers the job tasks with Enabled = false (-Disable)');
  ok(/\$Monday = '2026-10-12'/.test(ps1) && /"\$Monday \$t"/.test(ps1), 'every job trigger starts on Monday 2026-10-12 (StartBoundary)');
  ok(/"\$Monday 07:55"/.test(ps1) && /-Once/.test(ps1), 'a one-shot enable task at Monday 07:55');
  for (const n of ['RESULTS-WATCH', 'EVENTS-PREOPEN', 'EVENTS-EOD']) ok(ps1.includes(`Name = '${n}'`), `installer defines ${n}`);
  ok(/'15:50', '18:30', '21:30'/.test(ps1) && /'08:45'/.test(ps1) && /'08:40'/.test(ps1), 'job times 08:40 / 08:45 / 15:50, 18:30, 21:30');
  for (const f of ['results-watch.bat', 'results-watch-enable.bat']) {
    const b = fs.readFileSync(path.join(ROOT, 'tools', f), 'utf8');
    ok(!/[^\r]\n/.test(b) && /\r\n/.test(b), `${f} has CRLF line endings only`);
    ok(/"bt-data\\logs\\results-watch\.log"/.test(b), `${f} logs to bt-data\\logs\\results-watch.log (backslashes intact)`);
  }
  const en = fs.readFileSync(path.join(ROOT, 'tools', 'results-watch-enable.bat'), 'utf8');
  ok(['RESULTS-WATCH', 'EVENTS-PREOPEN', 'EVENTS-EOD'].every((n) => en.includes(`schtasks /Change /TN "Expiry-Friday-5x ${n}" /ENABLE`)), 'the enable script enables exactly the three job tasks');
  const rwCode = fs.readFileSync(path.join(ROOT, 'results-watch.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok(!/placeOrder|place-guarded|order-path|dhan-connector|broker-connector|live-connector/.test(rwCode), 'results-watch.js requires no broker or order module and calls no placeOrder');

  /* live state of the registered tasks — only meaningful before the enable time */
  const enableAt = Date.parse(cfg.jobs.enableAt);
  if (process.platform === 'win32' && Date.now() < enableAt) {
    const { spawnSync } = require('child_process');
    for (const n of ['RESULTS-WATCH', 'EVENTS-PREOPEN', 'EVENTS-EOD']) {
      const q = spawnSync('schtasks', ['/Query', '/TN', `Expiry-Friday-5x ${n}`, '/FO', 'LIST'], { encoding: 'utf8' });
      if (q.status !== 0) { console.log(`  - ${n}: not registered on this machine (skip)`); continue; }
      ok(/Status:\s+Disabled/i.test(q.stdout), `registered task "Expiry-Friday-5x ${n}" is Disabled before ${cfg.jobs.enableAt}`);
    }
  } else console.log('  - live task-state check skipped (not Windows, or past the enable time)');

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exitCode = 1; });
