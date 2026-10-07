'use strict';
/**
 * iv-quote-pair — exact-contract pre/post-event option quotes and the valid-pair count.
 * Run: node test/iv-quote-pair.test.js
 *
 * @test:unit @test:integration @test:regression @test:failure @test:boundary @test:rollback
 *
 * THE PATH UNDER TEST: stock-options record → FoWatch.quoteFor/buildIvQuote →
 * data/iv-context.jsonl → FoWatch.targets().ivPairs, all in a temp directory with an
 * injected clock and no network.
 *
 * WHAT IT GUARDS (docs/172): an IV pair must compare the SAME contract (symbol, expiry,
 * strike, both legs) with quality-checked quotes whose times are kept apart; anything
 * else is rejected with a reason; only valid unique pairs count; repeated scans do not
 * inflate the count; a failed write does not advance state; a legacy before-picture is
 * never "completed" by inventing a historical quote.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const W = require(path.join(ROOT, 'fo-watch.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-pair-'));
const newsDir = path.join(tmp, 'news'); fs.mkdirSync(newsDir);

let clock = Date.parse('2026-09-17T09:30:00Z');   // 15:00 IST, the day before
const now = () => clock;

const MEET = [{ symbol: 'TCS', date: '2026-09-18', kind: 'RESULTS', fo: true }];
function calendarOf(rows) {
  const map = new Map(rows.map((r) => [`${r.symbol}|${r.date}`, r]));
  return {
    upcoming(days, { foOnly = false } = {}) {
      const today = W.istDate(now()); const limit = W.istDate(now() + days * 86400e3);
      return [...map.values()].filter((r) => r.date >= today && r.date <= limit && (!foOnly || r.fo)).map((r) => ({ ...r, noticeDays: 1 }));
    },
    meeting(s, d) { return map.get(`${s}|${d}`) || null; },
    ivContext(r) { return r; },
    status() { return { lastRefresh: { bmOk: true }, held: { meetings: map.size }, boardMeetings: { lastError: null } }; },
  };
}
const elig = { snapshot: { day: '2026-09-17' }, isEligible: () => true, banned: () => false, lot: () => 175,
               status: () => ({ works: true, day: '2026-09-17', stale: false, count: 1, banDate: '2026-09-17', banDateMatchesDay: true }) };
const alerter = { sent: [], async send(r) { this.sent.push(r); return { delivered: true, id: r.id }; } };

/** A sweep record: strikes 3900..4100, the given ATM, one expiry. Legs editable per strike. */
function record({ at, spot = 4000, atm = 4000, expiry = '2026-09-29', iv = 20, ce = 50, pe = 48, edit = null }) {
  const strikes = [3900, 3950, 4000, 4050, 4100].map((k) => {
    const s = { k, ce: { key: `NSE_FO|TCS${k}CE`, ltp: ce, bid: ce - 0.5, ask: ce + 0.5, bidQty: 175, askQty: 350, iv: iv + 1, oi: 9000 },
                   pe: { key: `NSE_FO|TCS${k}PE`, ltp: pe, bid: pe - 0.5, ask: pe + 0.5, bidQty: 175, askQty: 175, iv: iv - 1, oi: 8000 } };
    return edit ? edit(s) || s : s;
  });
  const atMs = W.timeMs(at);
  return { v: 1, symbol: 'TCS', at, day: atMs === null ? null : W.istDate(atMs), ok: true, strikes,
           ind: { spot: { v: spot }, expiry: { v: expiry }, atmStrike: { v: atm } } };
}
const files = (name) => ({ file: path.join(tmp, `${name}.json`), ivFile: path.join(tmp, `${name}.jsonl`),
                           ledgerFile: path.join(tmp, `${name}-ledger.json`), newsDir });
const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const tick = (w, latest, cal = calendarOf(MEET)) => w.tick({ calendar: cal, eligibility: elig, latest, quotes: new Map([['TCS', { price: 4000 }]]), alerter });

(async () => {
  console.log('iv-quote-pair\n');

  /* ── §1 time: numeric epoch and ISO, never invented ─────────────────────── */
  console.log('  §1 — times');
  {
    ok(W.timeMs(1789619873826) === 1789619873826 && W.timeMs('2026-09-17T09:25:00Z') === Date.parse('2026-09-17T09:25:00Z'),
      'epoch milliseconds and ISO strings both read as the same kind of instant');
    ok(W.timeMs('not a time') === null && W.timeMs(null) === null && W.timeMs(undefined) === null && W.timeMs(NaN) === null,
      'unreadable, null, undefined and NaN are null — never "now"');
    const epoch = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE', rec: record({ at: Date.parse('2026-09-17T09:25:00Z') }), now: clock });
    const iso = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE', rec: record({ at: '2026-09-17T09:25:00Z' }), now: clock });
    ok(epoch.reasons.length === 0 && iso.reasons.length === 0 && epoch.quote.captureAt === iso.quote.captureAt && epoch.quote.captureAt === '2026-09-17T09:25:00.000Z',
      'a numeric record and an ISO record give the same captureAt and both pass');
    const bad = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE', rec: record({ at: 'garbage' }), now: clock });
    ok(bad.quote === null && /CAPTURE_TIME_UNREADABLE/.test(bad.reasons[0]), 'an unreadable record time is a rejection, not a substituted clock');
    const q = epoch.quote;
    ok(q.eventDate === '2026-09-18' && q.eventTime === null && q.publicationAt === null && q.vendorQuoteAt === null
       && /no per-quote timestamp/.test(q.vendorQuoteWhy) && /date only/.test(q.eventTimeWhy) && /no publication time/.test(q.publicationWhy),
      'event date, event time, publication time and vendor quote time are separate fields; the unknown ones are null WITH a reason');
    ok(q.vendorQuoteAt !== q.captureAt, 'the vendor quote time is never filled with our capture time');
    const future = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE', rec: record({ at: clock + 10 * 60000 }), now: clock });
    ok(future.reasons.includes('CAPTURE_TIME_IN_FUTURE'), 'a capture time in the future is rejected');
  }

  /* ── §2 the contract and the quality gate ────────────────────────────────── */
  console.log('\n  §2 — contract identity and quote quality');
  {
    const good = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE', rec: record({ at: clock - 5 * 60000 }), now: clock }).quote;
    ok(good.contract.symbol === 'TCS' && good.contract.expiry === '2026-09-29' && good.contract.strike === 4000,
      'the quote names its contract: symbol, expiry, strike');
    ok(good.ce.side === 'CE' && good.ce.instrumentKey === 'NSE_FO|TCS4000CE' && good.ce.bid === 49.5 && good.ce.ask === 50.5 && good.ce.iv === 21 && good.ce.ivUnit === 'percent'
       && good.pe.side === 'PE' && good.pe.instrumentKey === 'NSE_FO|TCS4000PE' && good.pe.iv === 19,
      'each leg carries side, instrument id, bid, ask, IV with its unit');
    ok(good.ivMean === 20 && /Upstox option chain/.test(good.source) && good.quality.ok === true, 'IV is the mean of the two legs; the source is named; quality ok');

    const stale = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE', rec: record({ at: clock - 45 * 60000 }), now: clock });
    ok(stale.reasons.some((r) => /^STALE_QUOTE/.test(r)), 'a 45-minute-old read during the session is STALE_QUOTE');
    const evening = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE',
      rec: record({ at: Date.parse('2026-09-17T09:50:00Z') }), now: Date.parse('2026-09-17T13:00:00Z') });
    ok(evening.reasons.length === 0, 'but the session\'s last read, looked at in the evening, is not stale — its age is measured to that session\'s close');

    const noPe = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE', now: clock,
      rec: record({ at: clock - 60000, edit: (s) => (s.k === 4000 ? { ...s, pe: null } : s) }) });
    ok(noPe.reasons.includes('MISSING_LEG_PE'), 'a strike with no put is MISSING_LEG_PE');
    const noIv = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE', now: clock,
      rec: record({ at: clock - 60000, edit: (s) => (s.k === 4000 ? { ...s, ce: { ...s.ce, iv: 0 } } : s) }) });
    ok(noIv.reasons.includes('NO_IV_CE'), 'an IV of 0 is NO_IV_CE, not a zero volatility');
    const crossed = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE', now: clock,
      rec: record({ at: clock - 60000, edit: (s) => (s.k === 4000 ? { ...s, ce: { ...s.ce, bid: 51, ask: 50 } } : s) }) });
    ok(crossed.reasons.includes('CROSSED_CE'), 'ask below bid is CROSSED_CE');
    const noBid = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE', now: clock,
      rec: record({ at: clock - 60000, edit: (s) => (s.k === 4000 ? { ...s, pe: { ...s.pe, bid: 0 } } : s) }) });
    ok(noBid.reasons.includes('NO_BID_PE'), 'a zero bid is NO_BID_PE');
    const wide = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE', now: clock,
      rec: record({ at: clock - 60000, edit: (s) => (s.k === 4000 ? { ...s, ce: { ...s.ce, bid: 40, ask: 60 } } : s) }) });
    ok(wide.reasons.includes('WIDE_SPREAD_CE'), 'a 40% spread is WIDE_SPREAD_CE');
    const noExp = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE', now: clock, rec: record({ at: clock - 60000, expiry: null }) });
    ok(noExp.reasons.includes('NO_EXPIRY'), 'no expiry is NO_EXPIRY');
    const offChain = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'AFTER', now: Date.parse('2026-09-19T05:00:00Z'), strike: 4500,
      rec: record({ at: Date.parse('2026-09-19T04:55:00Z') }) });
    ok(offChain.reasons.includes('STRIKE_NOT_LISTED'), 'a before strike missing from the after chain is STRIKE_NOT_LISTED');
    const early = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'AFTER', now: clock, rec: record({ at: clock - 60000 }) });
    ok(early.quote === null && /not after 2026-09-18/.test(early.phaseReason), 'a pre-event record is "not yet" for AFTER, not a quality failure');
  }

  /* ── §3 a full pair on the same contract, written and read back ─────────── */
  console.log('\n  §3 — a valid pair, written once, read back');
  const F = files('pair');
  const w = new W.FoWatch({ ...F, now });
  const latest = new Map();
  {
    clock = Date.parse('2026-09-17T09:30:00Z');
    latest.set('TCS', record({ at: Date.parse('2026-09-17T09:25:00Z'), iv: 22 }));
    const t1 = await tick(w, latest);
    ok(t1.iv.before.join() === 'TCS|2026-09-18' && t1.errors.length === 0, 'the day-before read becomes the before-quote');
    const b = w.state.ivBefore['TCS|2026-09-18'];
    ok(b.schemaVersion === W.QUOTE_SCHEMA && b.strike === 4000 && b.expiry === '2026-09-29' && b.firstSeenAt && b.captureAt === '2026-09-17T09:25:00.000Z',
      'state holds the whole schema-2 quote, with firstSeenAt from this watch\'s first alert');

    /* the event day passes; the stock gaps up and the ATM moves to 4100 */
    clock = Date.parse('2026-09-19T04:00:00Z');
    latest.set('TCS', record({ at: Date.parse('2026-09-19T03:55:00Z'), spot: 4102, atm: 4100, iv: 16 }));
    const t2 = await tick(w, latest, calendarOf([]));
    ok(t2.iv.after.join() === 'TCS|2026-09-18', 'the first valid read after the event completes the pair');
    const pairs = lines(F.ivFile).filter((l) => l.phase === 'PAIR');
    ok(pairs.length === 1, 'exactly one pair line on disk');
    const p = pairs[0];
    ok(p.valid === true && p.reasons.length === 0 && p.after.strike === 4000 && p.after.expiry === '2026-09-29' && p.contract.strike === 4000,
      'READ BACK: the after-quote is on the BEFORE strike 4000 and expiry — not the new 4100 ATM');
    ok(p.before.captureAt === '2026-09-17T09:25:00.000Z' && p.after.captureAt === '2026-09-19T03:55:00.000Z' && p.before.vendorQuoteAt === null && p.after.vendorQuoteAt === null && p.writtenAt,
      'READ BACK: both capture times, both null vendor times and the write time survive the disk round trip');
    ok(p.after.ce.instrumentKey === 'NSE_FO|TCS4000CE' && p.before.pe.bid === 47.5 && p.ivBefore === 22 && p.ivAfter === 16 && p.ivChangePts === -6,
      'READ BACK: legs, bid/ask and IV survive; IV 22 → 16 = -6 points');
    ok(p.strict === null && /vendor quote times/.test(p.strictWhy), 'strictness is null with its reason — the broker sends no vendor quote time');

    const tg = w.targets({ ledgerReport: { byAgent: {}, scored: 0 } }).ivPairs;
    ok(tg.researchPairs === 1 && tg.onDisk.researchUnique === 1 && tg.diskAgrees === true && tg.strictPairs === null && tg.pairs === null && tg.status === 'NOT_EVALUABLE' && tg.onDisk.strictUnique === null,
      'the counter reads 1 RESEARCH pair and the disk read-back agrees; the 30-target (strict) count is null and NOT_EVALUABLE — never the research count, never 0');
    ok(p.pairClass === 'RESEARCH' && p.countsTowardTarget === false, 'READ BACK: the pair line itself says RESEARCH and that it does not count toward the target');

    /* repeated scans */
    for (let i = 0; i < 3; i++) { clock += 60 * 60000; latest.set('TCS', record({ at: clock - 5 * 60000, spot: 4102, atm: 4100, iv: 15 })); await tick(w, latest, calendarOf([])); }
    ok(lines(F.ivFile).filter((l) => l.phase === 'PAIR').length === 1 && w.targets({ ledgerReport: { byAgent: {} } }).ivPairs.researchPairs === 1,
      'three more scans write no second pair and the count stays 1');

    /* a duplicate pair row on disk (state save failed after the append) counts once */
    fs.appendFileSync(F.ivFile, JSON.stringify(p) + '\n');
    const d = w.pairsOnDisk();
    ok(d.researchUnique === 1 && d.duplicatePairRows === 1, 'a duplicated pair line on disk is counted once, and the duplicate is reported');
    fs.appendFileSync(F.ivFile, '{not json\n');
    ok(w.pairsOnDisk().unreadableLines === 1, 'an unreadable line is counted, not fatal');
  }

  /* ── §4 rejected pairs ───────────────────────────────────────────────────── */
  console.log('\n  §4 — mismatches are rejected with a reason');
  {
    /* expiry rolled between before and after */
    const G = files('expiry'); const wg = new W.FoWatch({ ...G, now }); const lg = new Map();
    clock = Date.parse('2026-09-17T09:30:00Z');
    lg.set('TCS', record({ at: clock - 5 * 60000 }));
    await tick(wg, lg);
    clock = Date.parse('2026-09-19T04:00:00Z');
    lg.set('TCS', record({ at: clock - 5 * 60000, expiry: '2026-10-27' }));
    const te = await tick(wg, lg, calendarOf([]));
    ok(te.iv.after.length === 0 && te.iv.rejected.some((r) => r.reasons.some((x) => /EXPIRY_MISMATCH/.test(x))) && !wg.state.ivAfter['TCS|2026-09-18'],
      'an after-quote on a different expiry is EXPIRY_MISMATCH: no pair, retried while the window is open');
    clock = Date.parse('2026-09-23T04:00:00Z');
    lg.set('TCS', record({ at: clock - 5 * 60000, expiry: '2026-10-27' }));
    await tick(wg, lg, calendarOf([]));
    const rp = lines(G.ivFile).filter((l) => l.phase === 'PAIR');
    ok(rp.length === 1 && rp[0].valid === false && rp[0].reasons.some((x) => /NO_VALID_AFTER_QUOTE/.test(x)) && rp[0].reasons.some((x) => /EXPIRY_MISMATCH/.test(x)),
      'past the after-window it is written ONCE as a rejected pair with both reasons');
    const tgr = wg.targets({ ledgerReport: { byAgent: {} } }).ivPairs;
    ok(tgr.researchPairs === 0 && tgr.rejectedPairs === 1 && tgr.onDisk.rejectedUnique === 1, 'and it counts as rejected, never as valid');

    /* the before strike is not listed afterwards */
    const H = files('strike'); const wh = new W.FoWatch({ ...H, now }); const lh = new Map();
    clock = Date.parse('2026-09-17T09:30:00Z');
    lh.set('TCS', record({ at: clock - 5 * 60000, atm: 4000 }));
    await tick(wh, lh);
    clock = Date.parse('2026-09-19T04:00:00Z');
    lh.set('TCS', record({ at: clock - 5 * 60000, edit: (s) => (s.k === 4000 ? { ...s, k: 4025 } : s) }));
    const ts = await tick(wh, lh, calendarOf([]));
    ok(ts.iv.rejected.some((r) => r.reasons.includes('STRIKE_NOT_LISTED')) && !wh.state.ivAfter['TCS|2026-09-18'],
      'when the before strike is not in the after chain it is STRIKE_NOT_LISTED — no substitute strike');

    /* a stale after quote is not accepted */
    lh.set('TCS', record({ at: clock - 90 * 60000 }));
    const tst = await tick(wh, lh, calendarOf([]));
    ok(tst.iv.rejected.some((r) => r.reasons.some((x) => /^STALE_QUOTE/.test(x))), 'a stale after-quote is rejected STALE_QUOTE');
  }

  /* ── §5 legacy before-pictures are not completed by invention ───────────── */
  console.log('\n  §5 — legacy records stay readable and are never back-filled');
  {
    const L = files('legacy');
    /* the schema-1 state row written before today: no strike, no expiry */
    fs.writeFileSync(L.file, JSON.stringify({ alerted: {}, forecasted: {}, changed: {}, collectorAlerted: {},
      ivBefore: { 'TCS|2026-09-18': { at: '2026-09-17T08:09:57.044Z', atmIv: 17.09, recordDay: '2026-09-17', sameDay: false, captures: 3 } }, ivAfter: {} }));
    fs.writeFileSync(L.ivFile, JSON.stringify({ symbol: 'TCS', date: '2026-09-18', atmIv: 17.09, phase: 'BEFORE', at: '2026-09-17T08:09:57.044Z' }) + '\n');
    const wl = new W.FoWatch({ ...L, now });
    ok(wl.stateError === null && wl.state.ivBefore['TCS|2026-09-18'].atmIv === 17.09 && wl.state.ivRejected && typeof wl.state.ivRejected === 'object',
      'a schema-1 state file still loads, and gains the new ivRejected map');
    clock = Date.parse('2026-09-19T04:00:00Z');
    const ll = new Map([['TCS', record({ at: clock - 5 * 60000 })]]);
    await tick(wl, ll, calendarOf([]));
    const lp = lines(L.ivFile).filter((l) => l.phase === 'PAIR');
    ok(lp.length === 1 && lp[0].valid === false && /BEFORE_CONTRACT_UNKNOWN/.test(lp[0].reasons[0]) && lp[0].after === null,
      'a legacy before-picture with no strike becomes ONE rejected pair, BEFORE_CONTRACT_UNKNOWN, with no after-quote invented');
    ok(lines(L.ivFile).filter((l) => l.phase === 'BEFORE').length === 1, 'and no historical before-quote was written');
    const tl = wl.targets({ ledgerReport: { byAgent: {} } }).ivPairs;
    ok(tl.researchPairs === 0 && tl.rejectedPairs === 1, 'it counts as rejected, not valid');

    const U = files('unvalidated');
    fs.writeFileSync(U.file, JSON.stringify({ alerted: {}, forecasted: {}, changed: {}, collectorAlerted: {},
      ivBefore: { 'INFY|2026-09-10': { at: '2026-09-09T09:00:00Z', atmIv: 30 } }, ivAfter: { 'INFY|2026-09-10': { at: '2026-09-11T04:00:00Z', atmIv: 22 } } }));
    const wu = new W.FoWatch({ ...U, now });
    const tu = wu.targets({ ledgerReport: { byAgent: {} } }).ivPairs;
    ok(tu.researchPairs === 0 && tu.unvalidatedPairs === 1, 'a pair recorded before validity existed is UNVALIDATED — it is not counted as valid');

    const mixed = files('mixedcols');
    fs.writeFileSync(mixed.ivFile, JSON.stringify({ phase: 'PAIR', symbol: 'X', date: '2026-09-01', ivBefore: 1, ivAfter: 2 }) + '\n');
    const wm = new W.FoWatch({ ...mixed, now });
    ok(wm.pairsOnDisk().legacyPairRows === 1 && wm.pairsOnDisk().researchUnique === 0, 'a legacy pair line on disk is counted as legacy, not valid');
  }

  /* ── §6 disk-write failure ───────────────────────────────────────────────── */
  console.log('\n  §6 — a failed write does not advance state');
  {
    const D = files('diskfail');
    fs.mkdirSync(D.ivFile);                                   // the jsonl path is a DIRECTORY: every append fails
    const wd = new W.FoWatch({ ...D, now }); const ld = new Map();
    clock = Date.parse('2026-09-17T09:30:00Z');
    ld.set('TCS', record({ at: clock - 5 * 60000 }));
    const f1 = await tick(wd, ld);
    ok(f1.errors.some((e) => /iv before TCS\|2026-09-18: not written/.test(e)) && !wd.state.ivBefore['TCS|2026-09-18'] && wd.ivWriteErrors === 1,
      'the append fails: the error is reported, the write-error counter rises, and NO before-quote is recorded in state');
    const tgd = wd.targets({ ledgerReport: { byAgent: {} } }).ivPairs;
    ok(tgd.writeErrors === 1 && tgd.onDisk.researchUnique === null && tgd.diskAgrees === null && /EISDIR|illegal|directory/i.test(tgd.onDisk.error || ''),
      'the targets say the file could not be read: researchUnique null and agreement null — not 0 and not true');
    fs.rmSync(D.ivFile, { recursive: true, force: true });
    clock += 60 * 60000; ld.set('TCS', record({ at: clock - 5 * 60000 }));
    const f2 = await tick(wd, ld);
    ok(f2.iv.before.join() === 'TCS|2026-09-18' && lines(D.ivFile).filter((l) => l.phase === 'BEFORE').length === 1,
      'on the next scan with a writable disk the before-quote is written — the failure was retried, not lost');
  }

  /* ── §7 no quote after the fact (operator decision, 2026-09-17 evening) ─────
   * The live case: the server restarted at 17:36 IST holding only records restored from
   * the archive; its first scan was due at 08:36 IST on the meeting day, before the open. */
  console.log('\n  §7 — a missed before-quote is not written afterwards');
  {
    const restored = { ...record({ at: Date.parse('2026-09-17T09:47:20Z') }), restored: true };
    const r1 = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE', rec: restored, now: Date.parse('2026-09-17T12:36:00Z') });
    ok(r1.reasons.some((x) => /^RESTORED_RECORD_NOT_OBSERVED_LIVE/.test(x)), 'a record restored from the archive after a restart is rejected, even the same evening');
    const r2 = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'AFTER', rec: { ...record({ at: Date.parse('2026-09-19T04:00:00Z') }), restored: true }, now: Date.parse('2026-09-19T04:05:00Z') });
    ok(r2.reasons.some((x) => /^RESTORED_RECORD_NOT_OBSERVED_LIVE/.test(x)), 'and so is a restored after-record — the next live read supplies it');
    const late = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE',
      rec: record({ at: Date.parse('2026-09-17T09:47:20Z') }), now: Date.parse('2026-09-18T03:06:00Z') });
    ok(late.reasons.some((x) => /^LATE_BEFORE_WRITE/.test(x)), 'yesterday\'s LIVE record, scanned the next morning (08:36 IST), is LATE_BEFORE_WRITE');
    const sameEvening = W.buildIvQuote({ symbol: 'TCS', date: '2026-09-18', phase: 'BEFORE',
      rec: record({ at: Date.parse('2026-09-17T09:47:20Z') }), now: Date.parse('2026-09-17T11:30:00Z') });
    ok(sameEvening.reasons.length === 0, 'while the same live record scanned that same evening is still valid');

    /* end to end: the restart case writes nothing */
    const R = files('restart'); const wr = new W.FoWatch({ ...R, now }); const lr = new Map();
    clock = Date.parse('2026-09-18T03:06:00Z');   // 08:36 IST on the meeting day
    lr.set('TCS', { ...record({ at: Date.parse('2026-09-17T09:47:20Z') }), restored: true });
    const tr = await tick(wr, lr);
    ok(!wr.state.ivBefore['TCS|2026-09-18'] && lines(R.ivFile).length === 0 && tr.iv.skipped.some((s) => /RESTORED_RECORD_NOT_OBSERVED_LIVE/.test(s.why) && /LATE_BEFORE_WRITE/.test(s.why)),
      'END TO END: the 08:36 meeting-day scan with a restored record writes NO before-quote, and says both reasons');
  }

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
