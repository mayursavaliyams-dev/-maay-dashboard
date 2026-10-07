'use strict';
/**
 * stock-option-movers — the option that moved is named from two readings of the
 * SAME contract, and everything that is not comparable says so.
 * Run: node test/stock-option-movers.test.js
 *
 * @test:unit @test:regression @test:boundary @test:failure
 *
 * The defect this guards against is the tempting one: reporting a premium
 * percentage across a strike roll. When the spot crosses to the next strike the
 * ATM moves with it, and "20 -> 40" is then two different contracts, not a
 * double. No holder of either one saw that move.
 */
const assert = require('assert');
const path = require('path');
const M = require(path.join(__dirname, '..', 'stock-option-movers.js'));
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('stock-option-movers\n');

const V = (v, src) => ({ v, src: src || 'test' });
/** A stock-options record, only the fields movers reads. */
const rec = ({ sym = 'ABB', at = Date.parse('2026-09-16T05:00:00Z'), atm = 1000, ce = 20, pe = 18,
               ceSpread = 4, peSpread = 4, delta = null, ok: good = true, reason = null } = {}) => ({
  v: 1, symbol: sym, at, day: '2026-09-16', ok: good, reason,
  ind: good ? {
    spot: V(1002), expiry: V('2026-09-24'), atmStrike: V(atm),
    atmCeLtp: V(ce), atmPeLtp: V(pe),
    atmCeSpreadPct: V(ceSpread), atmPeSpreadPct: V(peSpread),
    atmIv: V(30), pcrOi: V(0.8), maxPain: V(1000),
  } : null,
  delta, master: { lot: 250, banToday: false },
});

/* ── §1 no sweep is not "nothing moved" ───────────────────────────────────── */
{
  const r = M.movers({ latest: new Map(), dayFirst: new Map() });
  ok(r.evaluable === false && r.rows.length === 0, 'an empty store yields no rows and evaluable:false');
  ok(/NOT "no option moved"/.test(r.why) && /has not been read even once/.test(r.why),
     'and the reason says the chain was never read — never that nothing moved');
}

/* ── §2 the same contract, two readings ───────────────────────────────────── */
{
  const first = rec({ ce: 20, pe: 18 });
  const now = rec({ at: Date.parse('2026-09-16T09:00:00Z'), ce: 31, pe: 12,
                    delta: { atmCeLtpPct: 10, atmPeLtpPct: -5, ceOiPct: 12, peOiPct: -3, atmIv: 4, sameAtm: true, src: 'previous sweep 15 min earlier' } });
  const r = M.movers({ latest: new Map([['ABB', now]]), dayFirst: new Map([['ABB', first]]) });
  const row = r.rows[0];
  ok(row.verdict === 'MOVED', 'a 55% call move since the first sweep of the day is MOVED');
  ok(row.ce.sinceOpenPct === 55 && row.pe.sinceOpenPct === -33.33, 'both legs carry their own since-open percentage');
  ok(row.ce.sinceSweepPct === 10 && row.pe.sinceSweepPct === -5, 'and the since-previous-sweep percentages come from the record delta');
  ok(row.biggestMovePct === 55, 'the row ranks on the largest absolute move across the four numbers');
  ok(row.ce.spreadPct === 4 && row.lines.some((l) => l.kind === 'cost' && /not a gain/.test(l.rule)),
     'the bid-ask spread is carried beside the move, with the rule that a move under it is not a gain');
  ok(row.lot === 250 && row.banToday === false, 'the lot and the F&O ban flag travel with the row');
}

/* ── §3 THE REGRESSION: a strike roll is not a price move ─────────────────── */
{
  const first = rec({ atm: 1000, ce: 20 });
  const now = rec({ atm: 1100, ce: 40, at: Date.parse('2026-09-16T09:00:00Z'), delta: { atmCeLtpPct: null, atmPeLtpPct: null, ceOiPct: 5, peOiPct: 1, atmIv: 1, sameAtm: false, src: 'previous sweep' } });
  const r = M.movers({ latest: new Map([['ABB', now]]), dayFirst: new Map([['ABB', first]]) });
  const row = r.rows[0];
  ok(row.ce.sinceOpenPct === null, 'when the ATM strike rolled 1000 -> 1100 the percentage is NULL, not +100%');
  ok(row.verdict === 'UNEVALUABLE', 'and with nothing comparable the verdict is UNEVALUABLE, not QUIET');
  const line = row.lines.find((l) => l.kind === 'premium-since-open');
  ok(/two different contracts/.test(line.src), 'the line explains that these are two different contracts');
}

/* ── §4 a percentage on a tiny premium is noise ───────────────────────────── */
{
  const first = rec({ ce: 0.4 });
  const now = rec({ ce: 1.2, at: Date.parse('2026-09-16T09:00:00Z') });
  const r = M.movers({ latest: new Map([['ABB', now]]), dayFirst: new Map([['ABB', first]]) });
  const row = r.rows[0];
  ok(row.ce.sinceOpenPct === null, '0.40 -> 1.20 is +200% and is refused: the earlier premium is under the floor');
  ok(/under the 2 floor/.test(row.lines.find((l) => l.kind === 'premium-since-open').src), 'and the floor is named in the line');
  const r2 = M.movers({ latest: new Map([['ABB', now]]), dayFirst: new Map([['ABB', first]]), opts: { minPremium: 0.1 } });
  ok(r2.rows[0].ce.sinceOpenPct === 200, 'lowering the floor is allowed and disclosed in thresholds');
  ok(r2.thresholds.minPremium === 0.1, 'the thresholds used are returned with the result');
}

/* ── §5 a quiet option, and an unreadable chain ───────────────────────────── */
{
  const first = rec({ ce: 20, pe: 18 });
  const now = rec({ ce: 21, pe: 17.5, at: Date.parse('2026-09-16T09:00:00Z'), delta: { atmCeLtpPct: 1, atmPeLtpPct: -1, ceOiPct: 0, peOiPct: 0, atmIv: 0, sameAtm: true, src: 'previous sweep' } });
  const bad = rec({ sym: 'XYZ', ok: false, reason: 'NO_INSTRUMENT_KEY' });
  const r = M.movers({ latest: new Map([['ABB', now], ['XYZ', bad]]), dayFirst: new Map([['ABB', first]]) });
  ok(r.rows.find((x) => x.symbol === 'ABB').verdict === 'QUIET', 'a 5% move is QUIET against a 20% day threshold');
  const x = r.rows.find((x2) => x2.symbol === 'XYZ');
  ok(x.verdict === 'UNEVALUABLE' && /NO_INSTRUMENT_KEY/.test(x.why), 'an unreadable chain is UNEVALUABLE with the broker reason, not QUIET');
  ok(r.counts.QUIET === 1 && r.counts.UNEVALUABLE === 1, 'the counts separate the two');
}

/* ── §6 the scheduled side carries its measurement, never a forecast ──────── */
{
  const fakeCal = {
    upcoming: () => ([{ symbol: 'INFY', date: '2026-10-23', noticeDays: 2, kind: 'RESULTS', purpose: 'Financial Results', company: 'Infosys' }]),
    status: () => ({ lastRefresh: { bmOk: true, bmReason: null },
                     notice: 'MEASURED: of 95 rows ahead, 69 gave 0-2 days of notice — a two-day alarm, not a quarterly map.',
                     /* The pooled figure the calendar now publishes. The fixture mirrors the real
                        MEASURED object so nobody reads 4.4x out of this file as current. */
                     measured: { window: '2026-04-01..06-30 + 2026-07-01..09-16, pooled', meetingRatePct: 6.07, controlRatePct: 2.43,
                                 lift: 2.50, ci95: [1.71, 3.68], z: 4.76, sigmaExcess: 4.76, medianAbsMovePct: 1.33,
                                 inSample: { lift: 4.39, sigmaExcess: 6.3 },
                                 outOfSample: { lift: 1.67, significant: false },
                                 note: 'the calendar finds the DAY, not the SIZE or the SIDE.' } }),
  };
  const c = M.coming({ calendar: fakeCal, days: 7, latest: new Map([['INFY', rec({ sym: 'INFY' })]]) });
  ok(c.evaluable === true && c.rows.length === 1, 'a scheduled F&O meeting is returned');
  ok(c.rows[0].measured.lift === 2.50 && c.rows[0].measured.z === 4.76 && c.rows[0].measured.ci95[1] === 3.68,
     'every row carries the measured lift, its significance and its interval, passed THROUGH from the calendar rather than restated here');
  ok(c.rows[0].measured.inSample.lift === 4.39 && c.rows[0].measured.outOfSample.significant === false,
     'including the retracted in-sample figure and the holdout that refuted it, so a row can never show a withdrawn number as current');
  ok(!/1\.33%/.test(c.rows[0].says) && !/9 up/.test(c.rows[0].says),
     'and says() states no number of its own - a number in prose cannot be kept in step with the constant it came from');
  /* THE CLAIM AND THE SCORE, TIED TOGETHER. */
  ok(c.rows[0].forecast.registered === null && /UNKNOWN/.test(c.rows[0].forecast.why),
     'with no forecast map the row says whether it is being scored is UNKNOWN - never "no"');
  const c2 = M.coming({ calendar: fakeCal, days: 7, latest: new Map(), forecasts: {} });
  ok(c2.rows[0].forecast.registered === false && /not registered yet/.test(c2.rows[0].forecast.why),
     'with a map that does not hold it, the row says NOT REGISTERED and why');
  const c3 = M.coming({ calendar: fakeCal, days: 7, latest: new Map(), forecasts: { 'INFY|2026-10-23': { id: 'bm:INFY:2026-10-23:1', anchorPrice: 1500 } } });
  ok(c3.rows[0].forecast.registered === true && c3.rows[0].forecast.anchorPrice === 1500 && /scored after the close/.test(c3.rows[0].forecast.why),
     'and when it IS registered the row carries the ledger id and the anchor price the score will be measured from');
  /* Case-insensitive on purpose: the sentence begins "Not the size", and an
     earlier version of this line tested /not the size/ and failed on the capital
     letter. The module's wording was correct; the assertion was not. */
  ok(/not the size/i.test(c.rows[0].says) && /not the side/i.test(c.rows[0].says), 'and states that it says neither the size nor the side');
  ok(c.rows[0].haveChain === true, 'it says whether we already hold an option chain for that symbol');
  ok(/two-day alarm/.test(c.notice), 'the notice distribution travels with the list');

  const dead = { upcoming: () => [], status: () => ({ lastRefresh: { bmOk: false, bmReason: 'HTTP_503' }, notice: '', measured: {} }) };
  const d = M.coming({ calendar: dead });
  ok(d.evaluable === false && /not "nothing scheduled"/.test(d.why),
     'a feed that did not answer yields an empty list that explicitly is NOT "nothing scheduled"');
  ok(M.coming({}).evaluable === false, 'and no calendar at all is refused rather than assumed empty');
}

console.log(`\n${pass} assertions passed`);
