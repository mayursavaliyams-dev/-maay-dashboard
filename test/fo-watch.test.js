'use strict';
/**
 * fo-watch — the meeting alert, the pre-registered forecast, the IV pair, the
 * collector alarm and the registry. No network; every input is a fixture.
 * Run: node test/fo-watch.test.js
 *
 * @test:unit @test:regression @test:boundary @test:failure
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const W = require(path.join(__dirname, '..', 'fo-watch.js'));
const C = require(path.join(__dirname, '..', 'fo-calibration.js'));
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('fo-watch\n');

/* ── fixtures ─────────────────────────────────────────────────────────────── */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fo-watch-'));
const newsDir = path.join(tmp, 'news'); fs.mkdirSync(newsDir);
const collDir = path.join(tmp, 'news6'); fs.mkdirSync(collDir);   // section 6 only
/* Sections 2-5 are about meetings, not collection, so their archive is HEALTHY:
   every weekday they touch has a file, and the newest line is inside the
   two-hour limit at the clock each of them uses. Without this the collector
   alarm fires - correctly - and the meeting counts read one too high. */
const writeDay = (dir, day, captured) => fs.writeFileSync(path.join(dir, `news-${day}.jsonl`),
  JSON.stringify({ capturedAt: captured, headline: 'fixture' }) + '\n');
writeDay(newsDir, '2026-09-11', '2026-09-11T05:00:00Z');
writeDay(newsDir, '2026-09-12', '2026-09-12T05:00:00Z');
writeDay(newsDir, '2026-09-14', '2026-09-14T05:00:00Z');   // Monday: the weekday before the 15th
writeDay(newsDir, '2026-09-15', '2026-09-15T05:00:00Z');
writeDay(newsDir, '2026-09-16', '2026-09-16T03:30:00Z');
writeDay(newsDir, '2026-09-17', '2026-09-17T03:30:00Z');
const files = () => ({ file: path.join(tmp, 'watch.json'), ivFile: path.join(tmp, 'iv.jsonl'), ledgerFile: path.join(tmp, 'ledger.json'), newsDir });

function fakeCalendar(rows, { bmOk = true, now } = {}) {
  const key = (s, d) => `${s}|${d}`;
  const map = new Map(rows.map((r) => [key(r.symbol, r.date), r]));
  return {
    upcoming(days, { foOnly = false } = {}) {
      const today = W.istDate(now()); const limit = W.istDate(now() + days * 86400e3);
      return [...map.values()].filter((r) => r.date >= today && r.date <= limit && (!foOnly || r.fo))
        .map((r) => ({ ...r, noticeDays: Math.round((Date.parse(r.date) - Date.parse(today)) / 86400e3) }))
        /* The real calendar sorts by date then symbol; so does this, or the test
           would be asserting on the fixture's insertion order. */
        .sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));
    },
    meeting(s, d) { return map.get(key(s, d)) || null; },
    remove(s, d) { map.delete(key(s, d)); },
    ivContext(row) { const m = map.get(key(row.symbol, row.date)); return { symbol: row.symbol, date: row.date, scheduled: !!m, kind: m ? m.kind : null, atmIv: row.atmIv, spot: row.spot, daysToExpiry: row.daysToExpiry, src: row.src }; },
    status() { return { source: 'fake calendar', lastRefresh: { bmOk }, held: { meetings: map.size }, boardMeetings: { lastError: null } }; },
  };
}
const fakeElig = (syms, banned = []) => ({ snapshot: { day: '2026-09-16' }, isEligible: (s) => syms.includes(s), banned: (s) => banned.includes(s), lot: (s) => (syms.includes(s) ? 100 : null),
                                          status: () => ({ works: true, day: '2026-09-16', stale: false, staleWhy: null, count: syms.length, banDate: '2026-09-16', banDateMatchesDay: true, lastError: null }) });
/* CHANGED 2026-09-17 (docs/172): an IV quote is now an EXACT CONTRACT — strike, expiry,
   and both legs' bid, ask and IV — and a record without strikes is rejected NO_STRIKE.
   The old fixture carried only ATM summaries. It now carries a flat strike chain around
   the spot (every strike with the same premiums and IV), so each assertion below keeps
   its original numbers: IV 32.5 is the mean of CE 33.5 and PE 31.5, straddle (30+28)/1500. */
const rec = (at, iv, spot, ce, pe, expiry = '2026-09-30') => {
  const atm = Math.round(spot / 50) * 50;
  const leg = (ltp, legIv, side) => ({ key: `NSE_FO|TEST-${side}`, ltp, bid: +(ltp * 0.99).toFixed(2), ask: +(ltp * 1.01).toFixed(2), iv: legIv, oi: 1000 });
  const strikes = [];
  for (let k = atm - 200; k <= atm + 200; k += 50) strikes.push({ k, ce: leg(ce, iv + 1, 'CE'), pe: leg(pe, iv - 1, 'PE') });
  return { ok: true, at, strikes, ind: { atmIv: { v: iv }, atmIvCe: { v: iv + 1 }, atmIvPe: { v: iv - 1 }, spot: { v: spot }, atmStrike: { v: atm },
                                         atmCeLtp: { v: ce }, atmPeLtp: { v: pe }, expiry: { v: expiry } } };
};
const fakeAlerter = () => { const sent = []; return { sent, async send(row) { sent.push(row); return { delivered: true, id: row.id }; } }; };

/* Tuesday 2026-09-15 17:00 IST: the evening before a Wednesday meeting. */
let clock = Date.parse('2026-09-15T11:30:00Z');
const now = () => clock;
const MEET = [
  { symbol: 'INFY', date: '2026-09-16', kind: 'RESULTS', fo: true },
  { symbol: 'ABB', date: '2026-09-16', kind: 'FUND_RAISING', fo: true },
  { symbol: 'SMALLCO', date: '2026-09-16', kind: 'RESULTS', fo: false },
  { symbol: 'TCS', date: '2026-09-22', kind: 'RESULTS', fo: true },
];

(async () => {
  /* ── §1 which meetings, and the Friday rule ─────────────────────────────── */
  {
    const cal = fakeCalendar(MEET, { now });
    const w = new W.FoWatch({ ...files(), now });
    const ms = w.meetings({ calendar: cal, eligibility: fakeElig(['INFY', 'ABB', 'TCS'], ['ABB']) });
    ok(ms.map((m) => m.symbol).join() === 'ABB,INFY', 'today and the next weekday only, gated by the EXCHANGE eligibility file, so SMALLCO (not F&O) and TCS (next week) are out');
    const byS = Object.fromEntries(ms.map((m) => [m.symbol, m]));
    ok(byS.ABB.banned === true && byS.INFY.banned === false && byS.INFY.lot === 100, 'ban and lot come from the same file and ride along');
    const fri = Date.parse('2026-09-18T11:30:00Z');
    const w2 = new W.FoWatch({ ...files(), now: () => fri });
    const cal2 = fakeCalendar([{ symbol: 'X', date: '2026-09-21', fo: true }, { symbol: 'Y', date: '2026-09-22', fo: true }], { now: () => fri });
    const m2 = w2.meetings({ calendar: cal2, eligibility: null });
    ok(m2.length === 1 && m2[0].symbol === 'X', 'a Friday scan reaches Monday (X) but not Tuesday (Y) — the evening-before rule crosses the weekend');
    ok(W.nextWeekday('2026-09-18') === '2026-09-21' && W.prevWeekday('2026-09-21') === '2026-09-18', 'nextWeekday and prevWeekday skip Saturday and Sunday');
  }

  /* ── §2 the alert: measured numbers, day-only, once ─────────────────────── */
  const F = files();
  const cal = fakeCalendar(MEET, { now });
  const elig = fakeElig(['INFY', 'ABB', 'TCS'], ['ABB']);
  const alerter = fakeAlerter();
  const latest = new Map([['INFY', rec('2026-09-15T09:50:00Z', 32.5, 1500, 30, 28)]]);
  const quotes = new Map([['INFY', { price: 1500 }]]);
  const w = new W.FoWatch({ ...F, now });
  const t1 = await w.tick({ calendar: cal, eligibility: elig, latest, quotes, alerter });
  const sentById = (id) => alerter.sent.find((r) => r.id === id);
  ok(t1.alerted.length === 2 && !!sentById('bm:INFY:2026-09-16') && !!sentById('bm:ABB:2026-09-16'), 'one inbox row per meeting, each with a stable id');
  ok(alerter.sent.every((r) => r.kind === 'catalyst'), 'and nothing else was sent - the archive fixture is healthy, so the collector stayed quiet');
  const body = sentById('bm:INFY:2026-09-16').body;
  ok(/2\.5x/.test(body) && /1\.71x-3\.68x/.test(body) && /6\.07%/.test(body) && /2\.43%/.test(body), 'the body carries the MEASURED pooled lift and its interval');
  ok(!/4\.4x/.test(body) && /DAY ONLY/.test(body) && /not significant/.test(body), 'not the retracted 4.4x; it says DAY ONLY and quotes the out-of-sample result');
  ok(/IN BAN/.test(sentById('bm:ABB:2026-09-16').title) && /no new positions/.test(sentById('bm:ABB:2026-09-16').body), 'a banned name says so in the title and the body');
  const t2 = await w.tick({ calendar: cal, eligibility: elig, latest, quotes, alerter });
  ok(t2.alerted.length === 0 && alerter.sent.length === 2, 'a second scan the same evening sends nothing again');

  /* ── §3 the forecast: pre-registered, either-way, at the measured rate ───── */
  ok(t1.forecasted.length === 1 && /^bm:INFY:2026-09-16:/.test(t1.forecasted[0]), 'INFY (which had a quote) is registered in the ledger');
  ok(t1.forecastSkipped.length === 1 && t1.forecastSkipped[0].key === 'ABB|2026-09-16' && /no quote/.test(t1.forecastSkipped[0].why), 'ABB had no quote: skipped with the reason, to be retried');
  const led = C.load(F.ledgerFile).rows;
  ok(led.length === 1 && led[0].direction === 'EITHER' && led[0].thresholdPct === 5 && led[0].likelihood === 6, 'direction EITHER, threshold 5%, likelihood = the measured 6% base rate');
  ok(led[0].resolveAfter === new Date('2026-09-16T10:15:00Z').toISOString()   /* toISOString() carries millis */ && led[0].window === 'SCHEDULED_DAY', 'it resolves at 15:45 IST on the meeting day, not "now plus a window"');
  ok(/either direction/.test(led[0].criteria.rule) && led[0].criteria.anchorPrice === 1500 && typeof led[0].frozen === 'string', 'the scoring rule is written in words at record time and the row is hashed');
  ok(t2.forecasted.length === 0 && C.load(F.ledgerFile).rows.length === 1, 'the second scan does not register it twice');
  /* Now on the meeting day after the open, ABB gets a quote: too late. */
  clock = Date.parse('2026-09-16T05:00:00Z');
  quotes.set('ABB', { price: 5000 });
  const t3 = await w.tick({ calendar: cal, eligibility: elig, latest, quotes, alerter });
  ok(t3.forecasted.length === 0 && t3.forecastSkipped.some((s) => s.key === 'ABB|2026-09-16' && /opened/.test(s.why)), 'after the meeting-day open no forecast is registered — that would not be a forecast');
  ok(C.record({ symbol: 'ABB', likelihood: 6, scenario: 'x 5%', anchorPrice: 1, window: 'SCHEDULED_DAY', direction: 'EITHER', resolveAfter: '2026-09-16T03:00:00Z' }, { file: F.ledgerFile, now }).recorded === false,
     'and the ledger itself refuses an explicit resolveAfter that is already past');

  /* ── §2b THE ALERT MUST STATE WHAT ACTUALLY HAPPENED ────────────────────
     The body used to end "A forecast ... is registered in the calibration
     ledger" on EVERY alert, while the forecast was attempted in a separate
     branch that can skip. Live on 2026-09-16 the FEDERALBNK alert said exactly
     that with an empty ledger behind it. */
  {
    const bodyI = sentById('bm:INFY:2026-09-16').body;
    const bodyA = sentById('bm:ABB:2026-09-16').body;
    ok(/IS registered in the calibration ledger \(bm:INFY:2026-09-16:/.test(bodyI),
       'the alert for the meeting that WAS registered names the ledger row that will score it');
    ok(/NO forecast is registered for this meeting/.test(bodyA) && /no quote to anchor/.test(bodyA),
       'and the alert for the one that was NOT says so, with the reason — it never asserts a registration that was not made');
    ok(!/IS registered/.test(bodyA), 'the two bodies cannot both claim a registration');
    ok(/Not in the F&O ban list/.test(bodyI), 'a known-clear ban status is stated rather than left to silence');
  }
  {
    /* An UNKNOWN ban status is its own answer, never rendered as "not banned". */
    const unknownBan = { ...fakeElig(['INFY'], []), banned: () => null, bannedWhy: () => 'the ban file we hold states trade date 2026-09-15' };
    const aU = fakeAlerter();
    const wU = new W.FoWatch({ ...files(), file: path.join(tmp, 'w2c.json'), ledgerFile: path.join(tmp, 'l2c.json'), now: () => Date.parse('2026-09-15T11:30:00Z') });
    await wU.tick({ calendar: fakeCalendar(MEET, { now: () => Date.parse('2026-09-15T11:30:00Z') }), eligibility: unknownBan,
                    latest: new Map(), quotes: new Map([['INFY', { price: 1500 }]]), alerter: aU });
    const row = aU.sent.find((r) => r.id === 'bm:INFY:2026-09-16');
    ok(/BAN STATUS UNKNOWN/.test(row.title), 'the title says the ban status is UNKNOWN rather than staying silent');
    ok(/Ban status UNKNOWN/.test(row.body) && /trade date 2026-09-15/.test(row.body) && /NOT "not banned"/.test(row.body),
       'and the body gives the reason and says plainly that this is NOT "not banned" — the reading that would let someone open a position');
  }
  {
    /* THE INBOX CAN REFUSE. If it does, the meeting is not marked alerted. */
    const refusing = { sent: [], async send(r) { this.sent.push(r); return { delivered: false, reason: 'INBOX_FAILED' }; } };
    const nowR = () => Date.parse('2026-09-15T11:30:00Z');
    const R = { ...files(), file: path.join(tmp, 'w2d.json'), ledgerFile: path.join(tmp, 'l2d.json') };
    const wR = new W.FoWatch({ ...R, now: nowR });
    const tR = await wR.tick({ calendar: fakeCalendar(MEET, { now: nowR }), eligibility: fakeElig(['INFY', 'ABB', 'TCS'], ['ABB']),
                               latest: new Map(), quotes: new Map([['INFY', { price: 1500 }]]), alerter: refusing });
    ok(refusing.sent.length === 2 && tR.alerted.length === 0,
       'when the inbox REFUSES the row, nothing is recorded as alerted — the send was attempted, not achieved');
    ok(tR.errors.some((e) => /INBOX_FAILED/.test(e)), 'and the refusal is reported as an error, not swallowed');
    ok(wR.status().counts.alerted === 0, 'the state file holds no alerted key for a row the inbox never took');
    const tR2 = await wR.tick({ calendar: fakeCalendar(MEET, { now: nowR }), eligibility: fakeElig(['INFY', 'ABB', 'TCS'], ['ABB']),
                                latest: new Map(), quotes: new Map([['INFY', { price: 1500 }]]), alerter: refusing });
    ok(refusing.sent.length === 4, 'so the next tick TRIES AGAIN — a refused alert is retried, unlike a delivered one');
    ok(tR2.forecasted.length === 0 && C.load(R.ledgerFile).rows.length === 1,
       'while the forecast, which did succeed, is not registered a second time');
  }

  /* ── §3b THE EVENING HAS NO CACHED QUOTES. FOUND BY RUNNING IT. ──────────
     MEASURED live 2026-09-16 18:41 IST: the tick alerted FEDERALBNK's next-day
     board meeting and then refused the forecast, "no quote to anchor the move
     against". The refusal was right; the cause was that _soTick() returns early
     outside market hours, so the cached map it reads is empty BY CONSTRUCTION
     every evening. Left alone, every meeting-day forecast would be alerted and
     never scored. The tick now fetches the few anchors the cache lacks. */
  {
    const G = { ...files(), file: path.join(tmp, 'w3b.json'), ivFile: path.join(tmp, 'iv3b.jsonl'), ledgerFile: path.join(tmp, 'l3b.json') };
    const evening = Date.parse('2026-09-15T11:30:00Z');   // 17:00 IST, market shut
    const nowE = () => evening;
    const calE = fakeCalendar(MEET, { now: nowE });
    const eligE = fakeElig(['INFY', 'ABB', 'TCS'], ['ABB']);

    /* The live condition: an EMPTY cached map, exactly as an evening has. */
    const asked = [];
    const fetcher = async (syms) => {
      asked.push([...syms].sort().join(','));
      return { quotes: new Map(syms.map((s) => [s, { price: s === 'INFY' ? 1500 : 5000 }])), missing: [], error: null };
    };
    const aE = fakeAlerter();
    const wE = new W.FoWatch({ ...G, now: nowE });
    const tE = await wE.tick({ calendar: calE, eligibility: eligE, latest: new Map(), quotes: new Map(), fetchQuotes: fetcher, alerter: aE });
    ok(tE.forecasted.length === 2 && tE.forecastSkipped.length === 0,
       'with an EMPTY cache both meetings are still registered — the evening pass no longer depends on a map that is empty by construction');
    ok(asked.length === 1 && asked[0] === 'ABB,INFY',
       'and ONE fetch covered both symbols: only names with a meeting are ever asked for');
    const rowsE = C.load(G.ledgerFile).rows;
    ok(rowsE.length === 2 && rowsE.every((r) => r.anchorSource === 'fetched for this forecast'),
       'each row records WHERE its anchor came from, so a forecast\'s anchor is always traceable');
    ok(tE.anchors.fetched.sort().join() === 'ABB,INFY' && tE.anchors.missing.length === 0,
       'the tick reports which anchors it had to fetch and which it never got');
  }
  {
    /* The cache wins when it has the price, and only the gap is fetched. */
    const G = { ...files(), file: path.join(tmp, 'w3c.json'), ivFile: path.join(tmp, 'iv3c.jsonl'), ledgerFile: path.join(tmp, 'l3c.json') };
    const evening = Date.parse('2026-09-15T11:30:00Z');
    const nowE = () => evening;
    const asked = [];
    const fetcher = async (syms) => { asked.push(syms.join(',')); return { quotes: new Map([['ABB', { price: 5000 }]]), missing: [], error: null }; };
    const wE = new W.FoWatch({ ...G, now: nowE });
    const tE = await wE.tick({ calendar: fakeCalendar(MEET, { now: nowE }), eligibility: fakeElig(['INFY', 'ABB', 'TCS'], ['ABB']),
                               latest: new Map(), quotes: new Map([['INFY', { price: 1500 }]]), fetchQuotes: fetcher, alerter: fakeAlerter() });
    ok(asked.length === 1 && asked[0] === 'ABB', 'a symbol the cache already priced is NOT fetched again — only the gap is');
    const byS = Object.fromEntries(C.load(G.ledgerFile).rows.map((r) => [r.symbol, r]));
    ok(byS.INFY.anchorSource === 'cached sweep quote' && byS.ABB.anchorSource === 'fetched for this forecast',
       'and the two anchors are labelled differently, because they came from different places');
  }
  {
    /* A FAILED fetch must never become an invented price. */
    const G = { ...files(), file: path.join(tmp, 'w3d.json'), ivFile: path.join(tmp, 'iv3d.jsonl'), ledgerFile: path.join(tmp, 'l3d.json') };
    const nowE = () => Date.parse('2026-09-15T11:30:00Z');
    const wE = new W.FoWatch({ ...G, now: nowE });
    const tE = await wE.tick({ calendar: fakeCalendar(MEET, { now: nowE }), eligibility: fakeElig(['INFY', 'ABB', 'TCS']),
                               latest: new Map(), quotes: new Map(),
                               fetchQuotes: async () => { throw new Error('yahoo refused'); }, alerter: fakeAlerter() });
    ok(tE.forecasted.length === 0 && tE.forecastSkipped.length === 2,
       'when the fetch throws, nothing is registered');
    ok(tE.forecastSkipped.every((x) => /yahoo refused/.test(x.why)),
       'and every skip carries the real reason — a failed fetch is a skip, never an invented anchor');
    ok(C.load(G.ledgerFile).rows.length === 0, 'the ledger stays empty rather than gaining a row with a made-up price');
    const wF = new W.FoWatch({ ...files(), file: path.join(tmp, 'w3e.json'), now: nowE });
    const tF = await wF.tick({ calendar: fakeCalendar(MEET, { now: nowE }), eligibility: fakeElig(['INFY', 'ABB', 'TCS']),
                               latest: new Map(), quotes: new Map(), alerter: fakeAlerter() });
    ok(tF.forecasted.length === 0 && /from the cache or a fetch/.test(tF.forecastSkipped[0].why),
       'and with no fetcher supplied at all the skip says the cache AND a fetch were both unavailable');
  }

  /* ── §3e A CORRECTED NUMBER MUST REACH THE ROW THAT QUOTES IT ────────────
     FOUND IN THE LIVE INBOX, 2026-09-16 19:05. The FEDERALBNK board-meeting row
     still read "95% CI 1.57x-3.44x" — an interval retracted hours earlier —
     because the alert had been sent once and the once-only guard meant it could
     never be written again. A whole session spent correcting that figure
     everywhere, and the one copy a person reads kept it. */
  {
    const G = { ...files(), file: path.join(tmp, 'w3f.json'), ivFile: path.join(tmp, 'iv3f.jsonl'), ledgerFile: path.join(tmp, 'l3f.json') };
    const nowF = () => Date.parse('2026-09-15T11:30:00Z');
    const aF = fakeAlerter();
    const args = () => ({ calendar: fakeCalendar(MEET, { now: nowF }), eligibility: fakeElig(['INFY', 'ABB', 'TCS'], ['ABB']),
                          latest: new Map(), quotes: new Map([['INFY', { price: 1500 }], ['ABB', { price: 5000 }]]), alerter: aF });
    const wF = new W.FoWatch({ ...G, now: nowF });
    const t1 = await wF.tick(args());
    ok(t1.alerted.length === 2 && t1.measuredFingerprint === W.measuredFingerprint(),
       'the first tick sends both alerts and records the fingerprint of the figures they quote');
    const t2 = await wF.tick(args());
    ok(t2.alerted.length === 0 && t2.alertResent.length === 0,
       'an unchanged measurement sends nothing again — this is not a timer, it is a correction check');

    /* The measurement is corrected. The rows already in the inbox must not keep
       the withdrawn one. */
    const realCi = W.MEASURED.ci95.slice();
    const fpBefore = W.measuredFingerprint();
    wF.state.alerted['INFY|2026-09-16'].fp = 'stale-figures';
    const t3 = await wF.tick(args());
    ok(t3.alerted.length === 1 && t3.alertResent.length === 1 && /the measurement it quotes changed/.test(t3.alertResent[0].why),
       'when the figures an alert quoted have changed, that alert is sent again — and only that one');
    ok(aF.sent.filter((r) => r.id === 'bm:INFY:2026-09-16').length === 2
       && aF.sent[aF.sent.length - 1].id === 'bm:INFY:2026-09-16',
       'it is re-sent under the SAME id, so the inbox updates the row in place rather than adding a second one');
    ok(wF.state.alerted['INFY|2026-09-16'].firstAt === t1.at && wF.state.alerted['INFY|2026-09-16'].fp === fpBefore,
       'and the row keeps when it was FIRST sent, while carrying the corrected fingerprint');
    ok(realCi[0] === W.MEASURED.ci95[0], 'the real measurement was never mutated by this test');

    /* A row written before fingerprints existed is stamped, not re-sent. */
    const wG = new W.FoWatch({ ...G, file: path.join(tmp, 'w3g.json'), now: nowF });
    wG.state.alerted['INFY|2026-09-16'] = { at: '2026-09-15T10:00:00Z', date: '2026-09-16' };
    const aG = fakeAlerter();
    const tG = await wG.tick({ ...args(), alerter: aG });
    /* ASSERTION REVERSED 2026-09-16, WITH THE LIVE CASE AS PROOF.
       It first asserted that a row of unknown vintage is STAMPED, not re-sent,
       on the reasoning that a re-send might be noise. The running system
       refuted that the same evening: the only board-meeting row in the real
       inbox was of unknown vintage and was still quoting a confidence interval
       withdrawn hours earlier. The inbox dedupes on the id and updates in
       place, so a refresh adds no row at all — the "noise" it was avoiding does
       not exist, while the stale number it preserved certainly did. */
    ok(tG.alertUnknownVintage.some((x) => x.key === 'INFY|2026-09-16')
       && aG.sent.some((r) => r.id === 'bm:INFY:2026-09-16'),
       'a row from before fingerprints existed is REFRESHED once, because what it quoted is unknown and the inbox updates it in place');
    ok(/unknown/.test(tG.alertUnknownVintage.find((x) => x.key === 'INFY|2026-09-16').why),
       'and the tick says why it refreshed it, rather than looking like a duplicate send');
    ok(wG.state.alerted['INFY|2026-09-16'].fpBackfilled === true
       && wG.state.alerted['INFY|2026-09-16'].firstAt === '2026-09-15T10:00:00Z',
       'it is marked as backfilled and keeps the moment it was FIRST sent, so the refresh does not rewrite its history');
  }

  /* ── §7b A SOURCE THAT REPORTS NO TIMES IS NOT A FAILING SOURCE ──────────
     Two real feeds return a status with no lastOkAt and no lastAttemptAt field
     at all. They were reported FAILING with works:true and lastError:null on
     the same row — an absent field rendered as a verdict about the source. */
  {
    const w7b = new W.FoWatch({ ...files(), file: path.join(tmp, 'w7b.json'), now: () => Date.parse('2026-09-16T06:00:00Z') });
    const rows = w7b.registry({ feeds: {
      /* exactly the shape bse-announcements.js returns */
      noClock: { source: 'BSE corporate announcements (per scrip)', tier: 'PRIMARY', works: true, scripCodes: 4200, lastError: null, stats: { calls: 12, ok: 11 } },
      neverRan: { source: 'never called', works: false, stats: { calls: 0 } },
      reallyFailing: { source: 'tried and failed', works: false, lastOkAt: null, lastAttemptAt: Date.parse('2026-09-16T05:59:00Z'), lastError: 'HTTP_503', stats: { calls: 4 } },
    } });
    const by = Object.fromEntries(rows.map((r) => [r.source, r]));
    ok(by.noClock.freshness === 'NO_TIMESTAMPS' && /says nothing about whether it is working/.test(by.noClock.freshnessNote),
       'a status carrying no timestamp FIELD is NO_TIMESTAMPS, and the row says that is a statement about what we can see');
    ok(by.noClock.works === true && by.noClock.calls === 12,
       'while still reporting that it works and how many calls it has made — the facts it DOES carry');
    ok(by.neverRan.freshness === 'NEVER_CALLED' && by.reallyFailing.freshness === 'FAILING',
       'a source that never ran and one that ran and never succeeded remain distinct from both — three states, not one bucket');
    ok(by.reallyFailing.lastError === 'HTTP_503', 'and a genuinely failing source still shows why');
  }

  /* ── §4 IV before and after ─────────────────────────────────────────────── */
  ok(t1.iv.before.length === 1 && t1.iv.before[0] === 'INFY|2026-09-16', 'a BEFORE line was written for INFY from the evening record');
  ok(t1.iv.skipped.some((s) => s.key === 'ABB|2026-09-16' && /no option record/.test(s.why)), 'ABB had no option record: skipped with the reason');
  let lines = fs.readFileSync(F.ivFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  ok(lines.length === 1 && lines[0].phase === 'BEFORE' && lines[0].atmIv === 32.5 && lines[0].straddlePct === 3.87 && lines[0].daysToExpiry === 15 && lines[0].scheduled === true,
     'the BEFORE line has ATM IV, the straddle as % of spot ((30+28)/1500), days to expiry and the calendar flag');
  /* Same-day record on the meeting day: not AFTER. */
  clock = Date.parse('2026-09-17T04:30:00Z');   // Thursday morning, IST 10:00
  latest.set('INFY', rec('2026-09-16T09:50:00Z', 22, 1450, 20, 18));
  const t4 = await w.tick({ calendar: cal, eligibility: elig, latest, quotes, alerter });
  ok(t4.iv.after.length === 0 && t4.iv.skipped.some((s) => s.phase === 'AFTER' && /not after 2026-09-16/.test(s.why)), 'a record from the meeting day itself is NOT the after-picture');
  latest.set('INFY', rec('2026-09-17T04:20:00Z', 22, 1450, 20, 18));
  const t5 = await w.tick({ calendar: cal, eligibility: elig, latest, quotes, alerter });
  ok(t5.iv.after.length === 1, 'a record from the day after is');
  lines = fs.readFileSync(F.ivFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const pair = lines.find((l) => l.phase === 'PAIR');
  /* CHANGED 2026-09-17 (docs/172): the AFTER quote is written INSIDE the pair line, so a
     pair is on disk whole or not at all — two lines, not three. */
  ok(lines.length === 2 && pair && pair.valid === true && pair.after && pair.after.strike === 1500 && pair.ivBefore === 32.5 && pair.ivAfter === 22 && pair.ivChangePct === -32.31,
    'a BEFORE line and one PAIR line holding the AFTER quote on the SAME 1500 strike (not the new 1450 ATM): IV 32.5 -> 22 = -32.31%');
  /* CHANGED 2026-09-17 evening (operator decision): a pair without vendor quote times is a
     RESEARCH note and does not count toward the 30. The target count is strict-only, and
     null while strictness cannot be judged — the research count is reported beside it. */
  {
    const ip = w.targets({ ledgerReport: C.report({ file: F.ledgerFile }) }).ivPairs;
    ok(ip.researchPairs === 1 && ip.pairs === null && ip.strictPairs === null && ip.status === 'NOT_EVALUABLE',
      'the pair is 1 RESEARCH pair; the 30-target count is strict-only and reads null (NOT_EVALUABLE), not 1');
  }

  /* ── §4b the before-picture is the LAST one before the event day ───────────
     Added 2026-09-17: the first in-hours reading used to be kept forever. */
  {
    const H = { ...files(), file: path.join(tmp, 'w4b.json'), ivFile: path.join(tmp, 'iv4b.jsonl'), ledgerFile: path.join(tmp, 'l4b.json') };
    const TCSM = [{ symbol: 'TCS', date: '2026-09-22', kind: 'RESULTS', fo: true }];
    const TEVE = [{ symbol: 'TCS', date: '2026-09-17', kind: 'RESULTS', fo: true }];
    clock = Date.parse('2026-09-21T04:30:00Z');   // Monday 10:00 IST, the day before
    const ab = fakeAlerter();
    const lt = new Map([['TCS', rec('2026-09-21T04:25:00Z', 20, 3000, 40, 38)]]);
    const qt = new Map([['TCS', { price: 3000 }]]);
    const eb = fakeElig(['TCS'], []);
    const wb = new W.FoWatch({ ...H, now });
    const b1 = await wb.tick({ calendar: fakeCalendar(TCSM, { now }), eligibility: eb, latest: lt, quotes: qt, alerter: ab });
    ok(b1.iv.before.join() === 'TCS|2026-09-22', 'the 10:00 reading the day before is captured');
    clock = Date.parse('2026-09-21T09:30:00Z');   // 15:00 IST, same day
    lt.set('TCS', rec('2026-09-21T09:25:00Z', 23.5, 3010, 45, 41));
    const b2 = await wb.tick({ calendar: fakeCalendar(TCSM, { now }), eligibility: eb, latest: lt, quotes: qt, alerter: ab });
    const st = wb.state.ivBefore['TCS|2026-09-22'];
    ok((b2.iv.beforeRefreshed || []).join() === 'TCS|2026-09-22' && st.atmIv === 23.5 && st.captures === 2,
      'the 15:00 reading REPLACES it — the before-picture is the one nearest the event, as the comment always promised');
    const lb = fs.readFileSync(H.ivFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    ok(lb.length === 2 && lb[1].supersedes === lb[0].at && lb[1].capture === 2,
      'both readings stay in the file, and the newer one names the one it superseded — nothing is overwritten on disk');
    clock = Date.parse('2026-09-22T04:30:00Z');   // meeting day
    lt.set('TCS', rec('2026-09-22T04:20:00Z', 30, 3100, 60, 20));
    await wb.tick({ calendar: fakeCalendar(TCSM, { now }), eligibility: eb, latest: lt, quotes: qt, alerter: ab });
    ok(wb.state.ivBefore['TCS|2026-09-22'].atmIv === 23.5,
      'a reading from the MEETING DAY never replaces a day-before one — the outcome may already be public');

    /* THE LIVE SHAPE: stock-options writes `at` as epoch ms, not an ISO string.
       Every fixture above used strings, and live capture threw "Invalid time value"
       on 2026-09-17 while this suite passed. */
    {
      const H3 = { ...files(), file: path.join(tmp, 'w4e.json'), ivFile: path.join(tmp, 'iv4e.jsonl'), ledgerFile: path.join(tmp, 'l4e.json') };
      clock = Date.parse('2026-09-21T04:30:00Z');
      const lt3 = new Map([['TCS', { ...rec('x', 19, 3000, 40, 38), at: Date.parse('2026-09-21T04:25:00Z') }]]);
      const we = new W.FoWatch({ ...H3, now });
      const e1 = await we.tick({ calendar: fakeCalendar(TCSM, { now }), eligibility: eb, latest: lt3, quotes: qt, alerter: fakeAlerter() });
      ok(e1.errors.length === 0 && e1.iv.before.join() === 'TCS|2026-09-22' && we.state.ivBefore['TCS|2026-09-22'].atmIv === 19,
        'a record whose `at` is epoch MILLISECONDS — the shape the live store writes — is captured, not thrown on');
      lt3.set('TCS', { ...rec('x', 19, 3000, 40, 38), at: 'not a time' });
      const we2 = new W.FoWatch({ ...H3, file: path.join(tmp, 'w4f.json'), ivFile: path.join(tmp, 'iv4f.jsonl'), now });
      const e2 = await we2.tick({ calendar: fakeCalendar(TCSM, { now }), eligibility: eb, latest: lt3, quotes: qt, alerter: fakeAlerter() });
      ok(e2.errors.length === 0 && e2.iv.skipped.some((s) => /CAPTURE_TIME_UNREADABLE/.test(s.why)),
        'and an unreadable time is a STATED skip, not an exception');
    }

    /* only a same-day reading exists: kept, and flagged */
    const H2 = { ...files(), file: path.join(tmp, 'w4c.json'), ivFile: path.join(tmp, 'iv4c.jsonl'), ledgerFile: path.join(tmp, 'l4c.json') };
    clock = Date.parse('2026-09-17T04:30:00Z');
    const lt2 = new Map([['TCS', rec('2026-09-17T04:20:00Z', 21, 3000, 40, 38)]]);
    const wc = new W.FoWatch({ ...H2, now });
    await wc.tick({ calendar: fakeCalendar(TEVE, { now }), eligibility: eb, latest: lt2, quotes: qt, alerter: fakeAlerter() });
    const lc = fs.readFileSync(H2.ivFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    ok(lc.length === 1 && lc[0].sameDayAsEvent === true && wc.state.ivBefore['TCS|2026-09-17'].sameDay === true,
      'when only a meeting-day reading exists it is kept, and flagged sameDayAsEvent');
    clock = Date.parse('2026-09-18T04:30:00Z');
    lt2.set('TCS', rec('2026-09-18T04:20:00Z', 17, 3050, 30, 28));
    await wc.tick({ calendar: fakeCalendar(TEVE, { now }), eligibility: eb, latest: lt2, quotes: qt, alerter: fakeAlerter() });
    const pc = fs.readFileSync(H2.ivFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((l) => l.phase === 'PAIR');
    ok(pc && pc.beforeSameDay === true && wc.targets({ ledgerReport: C.report({ file: H2.ledgerFile }) }).ivPairs.sameDayBefore === 1,
      'and its PAIR carries beforeSameDay, counted apart in the targets — so the two kinds are never averaged together unseen');
  }

  /* ── §5 postponed / cancelled ───────────────────────────────────────────── */
  {
    clock = Date.parse('2026-09-15T12:30:00Z');
    const G = { ...files(), file: path.join(tmp, 'w5.json'), ivFile: path.join(tmp, 'iv5.jsonl'), ledgerFile: path.join(tmp, 'l5.json') };
    const a5 = fakeAlerter();
    const c5 = fakeCalendar(MEET, { now });
    const w5 = new W.FoWatch({ ...G, now });
    await w5.tick({ calendar: c5, eligibility: elig, latest, quotes, alerter: a5 });
    c5.remove('INFY', '2026-09-16');
    const c5bad = { ...c5, status: () => ({ lastRefresh: { bmOk: false } }) };
    const tb = await w5.tick({ calendar: c5bad, eligibility: elig, latest, quotes, alerter: a5 });
    ok(tb.changed.length === 0, 'when the calendar refresh FAILED a vanished meeting is not reported — a failed fetch is not a cancellation');
    const tg = await w5.tick({ calendar: c5, eligibility: elig, latest, quotes, alerter: a5 });
    ok(tg.changed.length === 1 && a5.sent.some((r) => r.id === 'bm-changed:INFY:2026-09-16' && /no longer listed/.test(r.title)), 'when it succeeded, the vanished meeting reaches the inbox as changed');
    const tg2 = await w5.tick({ calendar: c5, eligibility: elig, latest, quotes, alerter: a5 });
    ok(tg2.changed.length === 0, 'once');
  }

  /* ── §6 the collector alarm ─────────────────────────────────────────────── */
  {
    const H = { ...files(), newsDir: collDir, file: path.join(tmp, 'w6.json'), ivFile: path.join(tmp, 'iv6.jsonl'), ledgerFile: path.join(tmp, 'l6.json') };
    const a6 = fakeAlerter();
    /* Wednesday 11:00 IST; Tuesday's file is missing; today's has a fresh line. */
    clock = Date.parse('2026-09-16T05:30:00Z');
    fs.writeFileSync(path.join(collDir, 'news-2026-09-16.jsonl'), JSON.stringify({ capturedAt: '2026-09-16T05:00:00Z' }) + '\n');
    const w6 = new W.FoWatch({ ...H, now });
    const c1 = await w6.collector({ alerter: a6 });
    ok(c1.missingDay === '2026-09-15' && c1.sent.includes('collector:missing:2026-09-15') && /wrote nothing on 2026-09-15/.test(a6.sent[0].title), 'a previous weekday with no archive file is an inbox row');
    ok(/NOT a quiet day/.test(a6.sent[0].body), 'and the body says a missing day is not a quiet day');
    ok(c1.todayRows === 1 && c1.stalledMin === 30 && c1.sent.length === 1, 'today is 30 minutes fresh: no stall alarm');
    const c2 = await w6.collector({ alerter: a6 });
    ok(c2.sent.length === 0, 'the missing-day row is sent once');
    clock = Date.parse('2026-09-16T08:00:00Z');   // 13:30 IST, newest line 3h old
    const c3 = await w6.collector({ alerter: a6 });
    ok(c3.stalledMin === 180 && c3.sent.includes('collector:stalled:2026-09-16') && /has not written for 180 min/.test(a6.sent[1].title), 'three hours without a write inside the session is an inbox row');
    clock = Date.parse('2026-09-16T12:00:00Z');   // 17:30 IST, after the close
    const c4 = await w6.collector({ alerter: a6 });
    ok(c4.stalledMin === null && c4.sent.length === 0, 'after the close the stall check does not run');
    fs.writeFileSync(path.join(collDir, 'news-2026-09-15.jsonl'), '');
    clock = Date.parse('2026-09-16T05:30:00Z');
    const w6b = new W.FoWatch({ ...H, newsDir: collDir, file: path.join(tmp, 'w6b.json'), now });
    const c5 = await w6b.collector({ alerter: a6 });
    ok(c5.missingDay === null, 'once the file exists (even empty) the missing-day check is quiet — emptiness is retention\'s check');
  }

  /* ── §7 the registry ────────────────────────────────────────────────────── */
  {
    clock = Date.parse('2026-09-16T06:00:00Z');
    const w7 = new W.FoWatch({ ...files(), file: path.join(tmp, 'w7.json'), now });
    const feeds = {
      never: { source: 'A', works: false, lastOkAt: null, stats: { calls: 0 }, note: 'never called in this process' },
      fresh: { source: 'B', works: true, lastAttemptAt: clock - 60e3, lastOkAt: clock - 60e3, rowsLastTime: 12, stats: { calls: 3 } },
      stale: { source: 'C', works: true, lastAttemptAt: clock - 60e3, lastOkAt: clock - 5 * 3600e3, rowsLastTime: 4, lastError: 'HTTP_503: refused', stats: { calls: 9 } },
      failing: { source: 'D', works: false, lastAttemptAt: clock - 60e3, lastOkAt: null, lastError: 'UNREACHABLE: timeout', stats: { calls: 2 } },
    };
    const rows = w7.registry({ feeds, eligibility: elig, calendar: cal, ledgerReport: C.report({ file: F.ledgerFile }) });
    const by = Object.fromEntries(rows.map((r) => [r.source, r]));
    ok(by.never.freshness === 'NEVER_CALLED' && by.fresh.freshness === 'FRESH' && by.stale.freshness === 'STALE' && by.failing.freshness === 'FAILING', 'freshness is one of NEVER_CALLED / FRESH / STALE / FAILING, from the feed\'s own counters');
    ok(by.stale.ageMin === 300 && by.stale.lastError === 'HTTP_503: refused' && by.failing.lastAttemptAt !== null, 'age in minutes, the last error, and the last ATTEMPT (not just the last success) are all shown');
    ok(by.foEligibility && by.foEligibility.freshness === 'FRESH' && by.foEligibility.day === '2026-09-16', 'the eligibility file is a row with its date');
    ok(by.catalystCalendar && by.catalystCalendar.freshness === 'FRESH' && by.foCalibration && by.foCalibration.total === 1, 'so are the calendar and the ledger');
  }

  /* ── §8 the ledger's three metrics and the frozen hash ──────────────────── */
  {
    const L = path.join(tmp, 'l8.json');
    const T = Date.parse('2026-09-15T11:30:00Z');
    const e = (sym, dir) => ({ symbol: sym, likelihood: 6, scenario: 'closes at least 5% away', anchorPrice: 100, window: 'SCHEDULED_DAY', direction: dir, thresholdPct: 5, resolveAfter: '2026-09-16T10:15:00Z' });
    C.record(e('UP6', 'EITHER'), { file: L, now: () => T });
    C.record(e('DN6', 'EITHER'), { file: L, now: () => T });
    C.record(e('FLAT', 'EITHER'), { file: L, now: () => T });
    C.record(e('WRONGWAY', 'NEGATIVE'), { file: L, now: () => T });
    const r = C.resolve({ UP6: 106, DN6: 94, FLAT: 102, WRONGWAY: 106 }, { file: L, now: () => Date.parse('2026-09-16T10:20:00Z') });
    ok(r.hit === 2 && r.miss === 2, 'EITHER: +6% and -6% are HITs, +2% is a MISS; a NEGATIVE forecast that went +6% is a MISS');
    const rep = C.report({ file: L });
    ok(rep.metrics.direction.hit === 2 && rep.metrics.dayMove.hit === 3, 'but the DAY-MOVE metric counts the wrong-way +6% as a move: direction 2/4, day-move 3/4 — two numbers, never one');
    ok(rep.metrics.direction.ratePct === null && rep.metrics.dayMove.ratePct === null && rep.metrics.pnl.status === 'UNAVAILABLE', 'no rate below 30 for either, and P&L is UNAVAILABLE rather than invented');
    ok(rep.integrity.frozen === 4 && rep.integrity.tampered === 0, 'all four rows carry a hash that still matches');
    const raw = JSON.parse(fs.readFileSync(L, 'utf8'));
    const rowsArr = Array.isArray(raw) ? raw : raw.rows;
    rowsArr[0].likelihood = 90;
    fs.writeFileSync(L, JSON.stringify(raw));
    ok(C.report({ file: L }).integrity.tampered === 1, 'changing a forecast field after the fact is counted as TAMPERED');
    const tg = new W.FoWatch({ ...files(), file: path.join(tmp, 'w8.json'), ledgerFile: L, now }).targets({ moves: { total: 10, warned: 4 } });
    ok(tg.forecastsScored.scored === 4 && tg.forecastsScored.status === 'COLLECTING' && tg.preWarnRate.ratePct === 40 && tg.preWarnRate.status === 'COLLECTING', 'the targets say COLLECTING at 4 scored and 10 moves, even though 40% > 30% — a count is not proof');
    ok(new W.FoWatch({ ...files(), file: path.join(tmp, 'w8b.json'), ledgerFile: L, now }).targets({}).preWarnRate.status === 'DENOMINATOR_NOT_SUPPLIED', 'without the move denominator the pre-warn rate says so instead of showing a number');
  }

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
