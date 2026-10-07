'use strict';
/**
 * filing-events — exchange filings become lane events without being guessed at.
 * Run: node test/filing-events.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHAT CHANGED — 2026-09-11
 *
 * Every F&O lane read only Tier-B media: 21,820 items over 60 days from five
 * outlets. `nse-announcements.js` added the first primary source, and this module
 * is how it reaches the lanes.
 *
 * It is deliberately NOT a detector. `detectDealEvents` infers an event class
 * from headline keywords, which is right for prose and wrong here, because the
 * exchange states the category AND the filer. That removes the media path's two
 * largest error sources at once — classification and attribution.
 *
 * The risk this file guards is the opposite one. A filing carries the exchange's
 * authority, so a WRONG class on a filing is worse than no event at all. The
 * endpoint returns only the latest ~20 rows, so the full category list cannot be
 * enumerated; two snapshots produced nine distinct categories. Anything not
 * actually observed is therefore left UNMAPPED — counted and surfaced, never bent
 * into the nearest-looking class.
 */

const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { FilingEvents, MAP, NOT_A_CATALYST, TIER, classify, T } = require(path.join(ROOT, 'filing-events.js'));
const foMonitor = require(path.join(ROOT, 'fo-monitor.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const NOW = Date.UTC(2026, 8, 11, 6, 0, 0);
const filing = (o = {}) => ({
  symbol: 'RELIANCE', company: 'Reliance Industries Limited', isin: 'INE002A01018',
  industry: 'Refineries', category: 'Bagging/Receiving of orders/contracts',
  text: 'Order worth Rs 4,500 crore from NTPC', attachment: 'https://nsearchives/x.pdf',
  at: NOW - 3600000, atRaw: '11-Sep-2026 10:30:00', seq: 99, ...o,
});

console.log('filing-events\n');

/* ── §1 — the exchange classifies, we do not ───────────────────────────────*/
console.log('  §1 — the category is stated, not inferred');

{
  const fe = new FilingEvents();
  const ev = fe.toEvents([filing()], { now: NOW });
  ok(ev.length === 1 && ev[0].eventType === 'ORDER / DEAL',
    'a "Bagging/Receiving of orders/contracts" filing becomes an ORDER / DEAL event from the '
    + 'EXCHANGE\'s own category — no keyword had to match, and none was consulted');
  ok(ev[0].stocks.length === 1 && ev[0].stocks[0] === 'RELIANCE',
    'and the symbol is the FILER, not a company name matched out of prose — there is no way for '
    + 'this to confuse Reliance Industries with Reliance Power');
  ok(ev[0].tier === TIER && TIER === 'A1',
    'the event carries tier A1, because a Reg-30 filing is a disclosure obligation, not a report');
  ok(/disclosure obligation/.test(ev[0].tierNote), 'and says why, in words');
}

{
  const fe = new FilingEvents();
  /* The same text as a headline would key on "order" and could be classified by
     either path. The point is that the filing does not DEPEND on the words. */
  const ev = fe.toEvents([filing({ text: null })], { now: NOW });
  ok(ev.length === 1 && ev[0].eventType === 'ORDER / DEAL',
    'a filing with NO text at all still classifies correctly — the category alone carries it, '
    + 'which is exactly what a keyword detector cannot do');
}

/* ── §2 — the refusal to guess ─────────────────────────────────────────────*/
console.log('\n  §2 — an unknown category produces nothing, loudly');

{
  const fe = new FilingEvents();
  const ev = fe.toEvents([filing({ category: 'Scheme of Arrangement' })], { now: NOW });
  ok(ev.length === 0,
    'a category nobody has decided on produces NO event. Bending it toward M&A because it sounds '
    + 'like M&A would put the exchange\'s authority behind a claim the exchange did not make');
  const u = fe.unmapped();
  ok(u.length === 1 && u[0].category === 'Scheme of Arrangement' && u[0].count === 1,
    'it is recorded as unmapped, with a count — silently dropping it would hide the gap');
  ok(u[0].lastSymbol === 'RELIANCE',
    'and carries an example symbol, so the gap can be judged rather than merely counted');
  ok(/worklist, not a failure/.test(fe.status().note),
    'the status calls it a WORKLIST — this is the cost of refusing to guess, and it is meant to '
    + 'be read and worked off, not treated as an error');
}

{
  const fe = new FilingEvents();
  fe.toEvents([filing({ category: 'X' }), filing({ category: 'X' }), filing({ category: 'Y' })], { now: NOW });
  const u = fe.unmapped();
  ok(u[0].category === 'X' && u[0].count === 2 && u[1].count === 1,
    'repeats are counted and the list is ordered by frequency, so the most valuable category to '
    + 'decide on next is the one at the top');
}

/* ── §3 — "not a catalyst" and "never seen" are different states ───────────*/
console.log('\n  §3 — a decision and an absence are not the same');

{
  const fe = new FilingEvents();
  const ev = fe.toEvents([filing({ category: 'Copy of Newspaper Publication' })], { now: NOW });
  ok(ev.length === 0, 'a category judged not to be a catalyst produces no event');
  ok(fe.unmapped().length === 0,
    'and does NOT enter the worklist — we have decided about it. Collapsing the two would make '
    + 'the worklist useless by filling it with things already settled');
  ok(fe.status().stats.notCatalyst === 1 && fe.status().stats.unmapped === 0,
    'the two are counted separately');
}

ok(/echo/.test(NOT_A_CATALYST['Spurt in Volume']),
  '"Spurt in Volume" is the EXCHANGE asking a company to explain a move that already happened — '
  + 'the reason recorded says trading it would be trading the echo');
ok(/notice/.test(NOT_A_CATALYST['Analysts/Institutional Investor Meet/Con. Call Updates']),
  'and a concall INTIMATION is distinguished from the concall\'s content — the notice that one '
  + 'will happen is not the thing that moves a stock');

/* ── §4 — time is never invented ───────────────────────────────────────────*/
console.log('\n  §4 — freshness');

{
  const fe = new FilingEvents();
  const ev = fe.toEvents([filing({ at: null })], { now: NOW });
  ok(ev.length === 0 && fe.status().stats.noTime === 1,
    'a filing whose timestamp could not be read produces no event and is COUNTED — dating it '
    + '"now" would make an old filing look like a fresh catalyst, which is the whole claim a '
    + 'catalyst feed makes');
}

{
  const fe = new FilingEvents();
  const ev = fe.toEvents([filing({ at: NOW - 48 * 3600000 })], { now: NOW });
  ok(ev.length === 0, 'and a filing older than the 24h window is out, matching detectDealEvents');
}

/* ── §5 — no sentiment is invented either ──────────────────────────────────*/
console.log('\n  §5 — a filing states a fact, not a direction');

{
  const fe = new FilingEvents();
  const ev = fe.toEvents([filing()], { now: NOW });
  ok(ev[0].sentiment.score === 0 && ev[0].sentiment.label === 'NEUTRAL',
    'the event carries NEUTRAL sentiment. An order win is not automatically bullish at an '
    + 'unstated size, and putting a direction on an exchange document would be our opinion wearing '
    + 'the exchange\'s authority');
  ok(ev[0].id === 'nsefiling:99',
    'the id is the exchange sequence — stable across runs and carrying nothing mutable, the same '
    + 'rule that stopped 55 outcome records being split on 2026-09-07');
}

/* ── §6 — the tier survives the lane pipeline ──────────────────────────────*/
console.log('\n  §6 — scan() no longer hardcodes tier B');

{
  const universe = new Map([['RELIANCE', { s: 'RELIANCE', f: 1 }]]);
  const fe = new FilingEvents();
  const events = fe.toEvents([filing()], { now: NOW });
  const r = foMonitor.scan(null, () => events, universe, { now: NOW, minScore: 0 });
  ok(r.candidates.length === 1, 'the filing event reaches the lane as a candidate');
  ok(r.candidates[0].tier === 'A1',
    'and arrives carrying A1. scan() used to hardcode tier B with the note "Every source here is '
    + 'Tier B" — true until there was a primary source, and false the moment there was one');
  ok(/disclosure obligation/.test(r.candidates[0].tierNote), 'with the A1 note, not the media one');
}

{
  const universe = new Map([['RELIANCE', { s: 'RELIANCE', f: 1 }]]);
  const mediaEvent = {
    id: 'n1', title: 'Reliance bags order', eventType: 'ORDER / DEAL', eventWeight: 0.9,
    stocks: ['RELIANCE'], ts: NOW, sentiment: { score: 0 },
  };
  const r = foMonitor.scan(null, () => [mediaEvent], universe, { now: NOW, minScore: 0 });
  ok(r.candidates[0].tier === 'B',
    'an event that states NO tier still defaults to B — a new source cannot inherit the '
    + 'exchange\'s authority by staying silent, which is the direction this default must fail in');
  ok(/media headline/.test(r.candidates[0].tierNote), 'and keeps the media note');
}

/* ── classify(): four states, and none of them collapse into another ──────── */
{
  const c = classify;
  const mapped = c('Bagging/Receiving of orders/contracts');
  ok(mapped.verdict === 'MAPPED' && mapped.type === T.ORDER && mapped.weight === 0.9 && mapped.tier === 'A1',
     'a decided category is MAPPED, with its lane class, its weight and the exchange tier');
  const no = c('Copy of Newspaper Publication');
  ok(no.verdict === 'NOT_A_CATALYST' && /already public/.test(no.why) && no.type === null,
     'a category decided NOT to be an event says so WITH the reason, and carries no class');
  const un = c('Some Category Nobody Has Ruled On');
  ok(un.verdict === 'UNMAPPED' && /never been decided/.test(un.why) && /NOT the same/.test(un.why),
     'an unseen category is UNMAPPED - a worklist entry, and the text says it is NOT the same as "not a catalyst"');
  ok(c(null).verdict === 'NO_CATEGORY' && c('').verdict === 'NO_CATEGORY' && c('   ').verdict === 'NO_CATEGORY',
     'a filing with no category at all is NO_CATEGORY, not UNMAPPED - the feed said nothing, rather than something undecided');
  ok(/not inferred from the text/.test(c(null).why),
     'and the class is NOT guessed from the prose: a wrong class on a Reg-30 filing would carry the exchange\'s authority into a claim it never made');
  ok(c('  Record Date  ').verdict === 'MAPPED',
     'the category is trimmed before lookup, exactly as toEvents() trims it, so the two can never disagree about the same filing');
}

console.log(`\n${pass} assertions passed`);
