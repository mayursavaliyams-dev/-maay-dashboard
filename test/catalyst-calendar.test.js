'use strict';
/**
 * catalyst-calendar — the scheduled catalyst is found before it happens, and a
 * dividend is never called a move.
 * Run: node test/catalyst-calendar.test.js
 *
 * @test:unit @test:regression @test:boundary @test:failure
 *
 * Measured on 2026-09-16 over 2026-07-01..09-16: 213 F&O board-meeting
 * symbol-days, 7.04% of them moved >= 5%, against 1.60% on non-meeting
 * symbol-days of the SAME dates (4.39x, 6.3 sigma). RE-DERIVED the same day on
 * a 2026-04-01..06-30 holdout, that lift did not replicate (1.67x, 1.7 sigma),
 * so the module now publishes the POOLED 2.50x and section 7 asserts it. Two of the
 * 187 big moves were ex-dividend dates where the dividend was ~45% of the
 * "move" — MPHASIS and UNIONBANK, both of which fall below the 5% bar once it
 * is removed. Those two are regression-tested below, because the live moment
 * detector fires at 3% and would otherwise call a dividend an event.
 *
 * No network. Every fetch is injected.
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');   // used by section 8, which reads server.js
const ROOT = path.join(__dirname, '..');
const CC = require(path.join(ROOT, 'catalyst-calendar.js'));
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('catalyst-calendar\n');

/* A fetch that serves the page (for cookies) and then a JSON body. */
function fakeFetch(bodyByUrlPart, { status = 200 } = {}) {
  const calls = [];
  const fn = async (url) => {
    calls.push(String(url));
    if (/companies-listing/.test(url)) {
      return { status: 200, ok: true, text: async () => '<html></html>',
               headers: { getSetCookie: () => ['nsit=abc; Path=/', 'nseappid=xyz; Path=/'] } };
    }
    const key = Object.keys(bodyByUrlPart).find((k) => url.includes(k));
    const body = key ? bodyByUrlPart[key] : null;
    return { status, ok: status >= 200 && status < 300, text: async () => (typeof body === 'string' ? body : JSON.stringify(body || [])),
             headers: { getSetCookie: () => [] } };
  };
  fn.calls = calls;
  return fn;
}

/* ── §1 date and money helpers refuse to guess ────────────────────────────── */
{
  ok(CC.isoOf('23-Oct-2026') === '2026-10-23', '"23-Oct-2026" becomes an ISO date');
  ok(CC.isoOf('2026-10-23') === null && CC.isoOf('') === null && CC.isoOf('23/10/2026') === null,
     'any other shape yields null rather than a guessed date — a wrong catalyst date is worse than none');
  ok(CC.nseDate('2026-10-23') === '23-10-2026', 'and the reverse, for NSE\'s own date filter');
  ok(CC.rupeesOf('Dividend - Rs 62 Per Share') === 62, 'a rupee amount is read from the subject');
  ok(CC.rupeesOf('Dividend - Rs 1,250.50 Per Share') === 1250.5, 'with thousands separators and paise');
  ok(CC.rupeesOf('Interim Dividend') === null && CC.rupeesOf('Bonus 1:1') === null,
     'a subject with no amount yields NULL, never 0 — zero would mean "nothing mechanical happened"');
}

/* ── §2 a window is required, and a failure is never an empty day ─────────── */
{
  const bm = new CC.BoardMeetings({ fetch: fakeFetch({}) });
  ok(bm.status().works === false && /never called/.test(bm.status().note || ''),
     'before any call the feed says "never called", not "working"');
}
(async () => {
  const bm = new CC.BoardMeetings({ fetch: fakeFetch({ 'corporate-board-meetings': [] }) });
  const r = await bm.fetch();
  ok(r.ok === false && r.reason === 'NO_RANGE',
     'fetch() without a window is REFUSED — NSE\'s own default turned out to be an archive ending in Oct 2025');

  const f2 = fakeFetch({ 'corporate-board-meetings': [] }, { status: 503 });
  const bm2 = new CC.BoardMeetings({ fetch: f2, minGapMs: 0 });
  const r2 = await bm2.setRange({ from: '2026-09-16', to: '2026-10-07' }).fetch();
  ok(r2.ok === false && r2.reason === 'HTTP_503' && r2.rows.length === 0,
     'an HTTP failure is ok:false with its reason — rows is empty but ok says why, so nobody reads it as "no meetings"');
  ok(bm2._cookie === '', 'and the session cookie is dropped on failure — a stale NSE cookie HANGS rather than 401s');

  const bm3 = new CC.BoardMeetings({ fetch: fakeFetch({ 'corporate-board-meetings': '<html>interstitial</html>' }), minGapMs: 0 });
  const r3 = await bm3.setRange({ from: '2026-09-16', to: '2026-10-07' }).fetch();
  ok(r3.ok === false && r3.reason === 'NOT_JSON', 'a 200 carrying an interstitial is NOT_JSON, not an empty window');

  /* ── §3 rows are normalised, and the class is recorded but not used as a filter ── */
  const BM_ROWS = [
    { bm_symbol: 'INFY', bm_date: '23-Oct-2026', bm_purpose: 'Financial Results/Dividend', bm_desc: 'to consider Unaudited Financial results', sm_name: 'Infosys Limited' },
    { bm_symbol: 'ABB', bm_date: '13-Nov-2026', bm_purpose: 'Board Meeting Intimation', bm_desc: 'to consider raising of funds by issue of NCD', sm_name: 'ABB India' },
    { bm_symbol: 'XYZNOTFO', bm_date: '20-Sep-2026', bm_purpose: 'Board Meeting Intimation', bm_desc: 'buyback of equity shares', sm_name: 'Some Small Co' },
    { bm_symbol: '', bm_date: '20-Sep-2026', bm_purpose: 'junk', bm_desc: '' },
    { bm_symbol: 'TCS', bm_date: 'not-a-date', bm_purpose: 'junk', bm_desc: '' },
  ];
  const bm4 = new CC.BoardMeetings({ fetch: fakeFetch({ 'corporate-board-meetings': BM_ROWS }), minGapMs: 0 });
  const r4 = await bm4.setRange({ from: '2026-09-16', to: '2026-11-30' }).fetch();
  ok(r4.ok && r4.rows.length === 3, 'rows with no symbol or an unparsable date are dropped, the rest kept (3 of 5)');
  ok(r4.rows.find((x) => x.symbol === 'INFY').kind === 'RESULTS', 'a results meeting is classed RESULTS');
  ok(r4.rows.find((x) => x.symbol === 'ABB').kind === 'FUND_RAISING', 'and a fund raising as FUND_RAISING');
  ok(r4.rows.find((x) => x.symbol === 'XYZNOTFO').kind === 'BUYBACK', 'the class comes from the purpose AND the description');

  /* ── §4 the calendar answers the two questions a caller has ──────────────── */
  const CA_ROWS = [
    { symbol: 'MPHASIS', exDate: '08-Jul-2026', subject: 'Dividend - Rs 62 Per Share', recDate: '08-Jul-2026', faceVal: '10' },
    { symbol: 'UNIONBANK', exDate: '03-Jul-2026', subject: 'Dividend - Rs 5 Per Share', recDate: '03-Jul-2026', faceVal: '10' },
    { symbol: 'SOMECO', exDate: '10-Jul-2026', subject: 'Bonus 1:1', recDate: '10-Jul-2026', faceVal: '2' },
    { symbol: 'NOAMT', exDate: '11-Jul-2026', subject: 'Interim Dividend', recDate: '11-Jul-2026', faceVal: '2' },
  ];
  const universe = new Set(['INFY', 'ABB', 'MPHASIS', 'UNIONBANK', 'TCS']);
  const NOW = Date.parse('2026-09-16T06:00:00Z');
  const cal = new CC.CatalystCalendar({
    fetch: fakeFetch({ 'corporate-board-meetings': BM_ROWS, 'corporates-corporateActions': CA_ROWS }),
    universe, minGapMs: 0, now: () => NOW,
  });
  const ref = await cal.refresh();
  ok(ref.bmOk && ref.caOk && ref.meetings === 3 && ref.actions === 4, 'refresh() loads both feeds and says how many of each it holds');
  ok(ref.window.from === '2026-09-09' && ref.window.to === '2026-10-07', 'the window is behindDays..aheadDays around the supplied clock');

  ok(cal.isMeetingDay('INFY', '2026-10-23') === true, 'a scheduled meeting is found by symbol and date');
  ok(cal.isMeetingDay('INFY', '2026-10-22') === false, 'and the day before it is not');

  const up = cal.upcoming(60, { foOnly: true });
  ok(up.length === 2 && up[0].symbol === 'INFY' && up[0].noticeDays === 37,
     'upcoming() returns F&O meetings in date order with the NOTICE each gave (INFY +37 days)');
  ok(up.every((x) => x.fo === true), 'and foOnly keeps out the non-F&O name');
  ok(cal.upcoming(60).length === 3, 'without foOnly the non-F&O meeting is included');
  ok(cal.upcoming(3).length === 0, 'a three-day horizon holds nothing — 69 of 95 real rows give 0-2 days of notice');

  /* ── §5 THE REGRESSION: a dividend is not a move ─────────────────────────── */
  const mp = cal.mechanical('MPHASIS', '2026-07-08', { dayPct: -5.59, prevClose: 2374.60 });
  ok(mp.status === 'ADJUSTED' && mp.mechanicalPct === 2.61 && mp.adjustedPct === -2.98,
     'MPHASIS 2026-07-08: Rs 62 on a 2374.60 close is 2.61%, so the measured -5.59% is really -2.98%');
  ok(Math.abs(mp.adjustedPct) < 5,
     'and that puts it BELOW the 5% bar — it was never a big move, which is why 187 is really 185');
  const ub = cal.mechanical('UNIONBANK', '2026-07-03', { dayPct: -6.46, prevClose: 174.35 });
  ok(ub.status === 'ADJUSTED' && ub.mechanicalPct === 2.87 && ub.adjustedPct === -3.59,
     'UNIONBANK 2026-07-03: Rs 5 on 174.35 is 2.87%, so -6.46% is really -3.59%');
  ok(Math.abs(ub.adjustedPct) > 3,
     'it still clears the 3% moment threshold, so the detector may keep it — but on the adjusted number, not the raw one');

  ok(cal.mechanical('INFY', '2026-07-08', { dayPct: -5, prevClose: 100 }).status === 'NOT_EX_DATE',
     'a stock with no corporate action that day is NOT_EX_DATE');
  const bonus = cal.mechanical('SOMECO', '2026-07-10', { dayPct: -48, prevClose: 200 });
  ok(bonus.status === 'UNKNOWN_SIZE' && bonus.adjustedPct === null && /ratio, not a subtraction/.test(bonus.why),
     'a BONUS ex-date refuses to adjust: the change is a ratio, and that day must not be scored at all');
  const noamt = cal.mechanical('NOAMT', '2026-07-11', { dayPct: -4, prevClose: 100 });
  ok(noamt.status === 'UNKNOWN_SIZE' && noamt.mechanicalPct === null,
     'a dividend with no readable amount is UNKNOWN_SIZE — and UNKNOWN is not zero');
  const nopx = cal.mechanical('MPHASIS', '2026-07-08', { dayPct: -5.59 });
  ok(nopx.status === 'UNKNOWN_SIZE', 'without a previous close the mechanical part cannot be computed, and is not assumed');

  /* A DEGENERATE QUOTE MUST NOT BECOME "0% MECHANICAL".
     server.js recovers the previous close from a Yahoo quote as
     price / (1 + changePct/100). A changePct of -100 makes that infinite. If
     mechanical() accepted it, amount/Infinity would be 0 and a dividend would be
     reported as having explained nothing — the `null != 0` defect wearing a new
     hat. Verified by hand on 2026-09-16 and bound here so it cannot regress. */
  for (const [px, label] of [[Infinity, 'Infinity, from a -100% quote'], [0, 'zero'], [-5, 'negative']]) {
    const m = cal.mechanical('MPHASIS', '2026-07-08', { dayPct: -5.59, prevClose: px });
    ok(m.status === 'UNKNOWN_SIZE' && m.mechanicalPct === null && m.adjustedPct === null,
       `a previous close of ${label} yields UNKNOWN_SIZE with a null size — never 0%, which would say the dividend explained nothing`);
  }

  /* ── §6 the IV record that makes the open question answerable ────────────── */
  const iv = cal.ivContext({ symbol: 'INFY', date: '2026-10-23', atmIv: 34.2, spot: 1500, daysToExpiry: 7, src: 'upstox chain' });
  ok(iv.scheduled === true && iv.kind === 'RESULTS' && iv.atmIv === 34.2,
     'ivContext marks a reading as taken on a scheduled event day, with the event class');
  ok(cal.ivContext({ symbol: 'INFY', date: '2026-10-22', atmIv: 30 }).scheduled === false,
     'and on any other day it records that no event was scheduled');
  ok(cal.ivContext({ symbol: 'INFY', date: '2026-10-23' }).atmIv === null,
     'a missing IV is null, never 0 — 0 IV would read as a free option');

  /* ── §7 what the module claims about itself ──────────────────────────────── */
  const st = cal.status();
  /* ASSERTION CORRECTED 2026-09-16, WITH PROOF, NOT TO MAKE A TEST PASS.
     This line pinned lift === 4.4 and sigma === 6.3 from the 07-01..09-16
     window. Re-running the same derivation on an untouched earlier window
     (2026-04-01..06-30) gave 5.12% of meeting days vs 3.07% of same-date
     control days = 1.67x at 1.7 sigma, which is not significant. The two
     windows pooled give 6.07% of 428 vs 2.43% of 16,864 = 2.50x, z = 4.76,
     95% CI 1.71x-3.68x. The old assertion was pinning a number that a holdout
     refuted, so it was pinning the wrong thing: an in-sample figure quoted as
     the module's headline claim. It now pins the pooled figure AND the fact
     that the retracted one is still carried, visibly, beside it. */
  ok(st.measured.lift === 2.50 && st.measured.z === 4.76 && st.measured.meetingDays === 428,
     'status() carries the POOLED measurement that survived a holdout: 428 meeting-days, 2.50x lift, z = 4.76');
  ok(st.measured.inSample.lift === 4.39 && st.measured.outOfSample.significant === false,
     'and it still carries the retracted in-sample 4.4x beside the holdout that refuted it — a withdrawn number is shown, not deleted');
  ok(st.measured.medianAbsMovePct === 1.33 && /does not find the SIZE/.test(st.measured.note),
     'and the half that refuses the trade: the median meeting day moves 1.33%, and the note says so');
  ok(/NOT supported/.test(st.measured.straddle) && /UNKNOWN/.test(st.measured.straddle),
     'buying premium is stated as NOT supported, and whether selling pays is stated as UNKNOWN');
  ok(/two-day alarm/.test(st.notice), 'and the notice is described as a two-day alarm, not a quarterly map');
  ok(st.held.foMeetings === 2 && st.held.exDates === 4, 'status counts what is actually held, F&O separately');

  /* ── §8 THE WIRING, not the module: the set server.js hands over ────────── */
  /* The module's gate was correct and the live page was still wrong, because
     server.js built the calendar's universe from every listed row instead of
     the F&O rows. Measured 2026-09-16 17:43 IST on the running image: EQUITASBNK,
     MUTHOOTCAP, TEMPSENS and VENUSPIPES — all f=0 — shown as F&O meetings. A
     module test cannot see the argument it is given; this reads the caller. */
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const ctor = serverSrc.slice(serverSrc.indexOf('const _calendar = new CatalystCalendar('));
  const ctorBlock = ctor.slice(0, ctor.indexOf('});') + 3);
  ok(/r\.f === 1/.test(ctorBlock), 'server.js filters the calendar\'s universe to rows with f === 1');
  ok(!/new Set\(_soUniverse\.keys\(\)\)/.test(ctorBlock), 'and no longer hands it every listed symbol via _soUniverse.keys()');

  console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
