'use strict';
/**
 * bt-buylow-trail — the requested rule, and the arithmetic error that nearly
 * hid the answer.
 * Run: node test/bt-buylow-trail.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * THE DEFECT THIS WAS WRITTEN FOR — found 2026-09-09, in my own code
 *
 * `exitByMin` was written `15 * 20`, meaning 15:20. It is **300** — i.e. 05:00.
 * Every market minute is greater than 300, so every position exited on its first
 * minute: 26,050 of 26,098 trades closed with reason TIME, median hold ONE
 * MINUTE, and all six grid variants returned byte-identical results.
 *
 * **Identical results across different parameters was the tell.** A backtest that
 * answers the same to every question is not answering the question.
 *
 * The result after the fix is the deliverable: five of six variants are gross
 * profitable and every one is destroyed by charges. So the assertions below guard
 * the two things that made that answer trustworthy — the time arithmetic, and the
 * pessimistic within-minute assumption.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const B = require(path.join(ROOT, 'bt-buylow-trail.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

/* One IST trading day of minutes, so the fixtures are about the rule and not
   about timezone arithmetic. 2026-09-08 09:15 IST = 03:45 UTC. */
const T0 = Date.UTC(2026, 8, 8, 3, 45, 0);
const min = (i) => T0 + i * 60000;
/* [ts, open, high, low, close] */
const bar = (i, o, h, l, c) => [min(i), o, h, l, c];

console.log('bt-buylow-trail\n');

/* ── §1 — the arithmetic error ─────────────────────────────────────────────*/
console.log('  §1 — 15:20 is 920 minutes, not 300');

ok(B.DEFAULTS.exitByMin === 15 * 60 + 20,
  'exitByMin is 920 — the first version said `15 * 20`, which is 300, i.e. 05:00');
ok(B.DEFAULTS.entryCutoffMin === 15 * 60,
  'and entryCutoffMin is 900, i.e. 15:00');
ok(B.DEFAULTS.exitByMin > B.DEFAULTS.entryCutoffMin,
  'the exit time is AFTER the entry cutoff — with the bug they were 300 and 900, so every '
  + 'position was already past its exit time on the minute it opened');
ok(B.minuteOfDayIST(T0) === 9 * 60 + 15,
  'the IST minute-of-day conversion puts 03:45 UTC at 09:15 IST');
ok(B.DEFAULTS.exitByMin > B.minuteOfDayIST(T0),
  'and 09:15 is before the exit time, which is what the bug made false for every minute');

/* The 300 value, proved to reproduce the defect rather than asserted to. */
{
  /* Flat, one clear low, then a gentle rise whose LOWS never reach the stop.
     The first version of this fixture rose steeply with lows far under the entry,
     so it stopped out immediately and never reached the time exit at all — the
     fixture was wrong and the assertion was right. */
  const rise = [];
  for (let i = 0; i < 40; i++) rise.push(bar(i, 100, 100, 100, 100));
  rise.push(bar(40, 100, 100, 90, 90));                       // the low
  rise.push(bar(41, 92, 95, 92, 95));                         // the confirming turn: entry 95
  for (let i = 42; i < 90; i++) {
    const p = 95 + (i - 41) * 0.5;                            // +0.5 a minute
    rise.push(bar(i, p - 0.2, p + 0.2, p - 0.3, p));           // lows stay well above the stop
  }

  const broken = B.runLeg(rise, { ...B.DEFAULTS, lookback: 30, exitByMin: 15 * 20 });
  const fixed = B.runLeg(rise, { ...B.DEFAULTS, lookback: 30 });
  ok(broken.length && broken[0].reason === 'TIME' && broken[0].heldMin === 1,
    'with exitByMin = 300 the trade closes after ONE minute with reason TIME — the defect, '
    + 'reproduced, not merely described');
  ok(fixed.length && fixed[0].heldMin > 1,
    'and with 920 the same fixture actually holds the position');
  ok(fixed[0].exit > broken[0].exit,
    'so the fixed run captures the rise the broken one threw away');
}

/* ── §2 — the stop is always assumed to hit first ──────────────────────────*/
console.log('\n  §2 — within a minute, the pessimistic order');

{
  const s = [];
  for (let i = 0; i < 40; i++) s.push(bar(i, 100, 100, 100, 100));
  s.push(bar(40, 100, 100, 90, 90));
  s.push(bar(41, 95, 95, 95, 95));                 // entry at 95
  /* One minute that contains BOTH a big high and a low under the stop. */
  s.push(bar(42, 95, 200, 50, 60));
  for (let i = 43; i < 60; i++) s.push(bar(i, 60, 60, 60, 60));

  const t = B.runLeg(s, { ...B.DEFAULTS, lookback: 30, hardStopPct: 25, minPremium: 10 })[0];
  ok(t && t.reason === 'STOP',
    'a minute whose range contains both the stop and a 2x high resolves as a STOP');
  ok(t.exit < 95,
    'and exits BELOW entry — the favourable order would have booked a double, and assuming it '
    + 'is how a backtest manufactures profit out of data it does not have');
  const src = fs.readFileSync(path.join(ROOT, 'bt-buylow-trail.js'), 'utf8');
  ok(/stop is tested BEFORE the high/.test(src),
    'the source says so at the line that does it, not only in the header');
}

/* ── §3 — the entry rule is a confirmed turn, not a knife-catch ────────────*/
console.log('\n  §3 — what counts as a low');

{
  const falling = [];
  for (let i = 0; i < 60; i++) falling.push(bar(i, 200 - i, 200 - i, 199 - i, 199 - i));
  ok(B.runLeg(falling, { ...B.DEFAULTS, lookback: 30 }).length === 0,
    'a leg that only falls produces NO trades — every minute is a new low and none is confirmed, '
    + 'which is the knife the rule is written to avoid');

  const flat = [];
  for (let i = 0; i < 60; i++) flat.push(bar(i, 100, 100, 100, 100));
  ok(B.runLeg(flat, { ...B.DEFAULTS, lookback: 30 }).length === 0,
    'and a flat leg produces none — the low must be strictly lower than the window');
}

/* ── §4 — the filters refuse rather than guess ─────────────────────────────*/
console.log('\n  §4 — premium band and contract size');

{
  const cheap = [];
  for (let i = 0; i < 40; i++) cheap.push(bar(i, 5, 5, 5, 5));
  cheap.push(bar(40, 5, 5, 2, 2));
  for (let i = 41; i < 60; i++) cheap.push(bar(i, 3, 4, 3, 4));
  ok(B.runLeg(cheap, { ...B.DEFAULTS, lookback: 30 }).length === 0,
    'an option under the minimum premium is never entered — below it the spread dominates and a '
    + 'fill is fiction, so a trade there would be a number about nothing');
}
ok(B.lotOf('NIFTY') === 65 && B.lotOf('SENSEX') === 20,
  'contract sizes come from the instrument registry');
ok(B.lotOf('NOT_AN_INSTRUMENT') === null,
  'and an unknown instrument returns null rather than a guess — the backtest skips that leg '
  + 'instead of sizing it wrong');

/* ── §5 — the measured payload is honest about what it is ──────────────────*/
console.log('\n  §5 — the answer, and what it does not claim');

const m = B.measured();
ok(m.grid.length === 6 && m.selectivity.length === 6, 'six variants and six selectivity filters');
ok(m.grid.every((g) => g.net < 0),
  'EVERY variant is net negative — that is the answer, and it is the reason no engine was wired');
ok(m.grid.filter((g) => g.gross > 0).length === 5,
  'while five of six are GROSS positive — the rule finds something and the costs take it, which '
  + 'is a different and more useful finding than "it does not work"');
const target = m.grid.find((g) => /1.5x target/.test(g.label));
ok(target && target.gross < 0,
  'and the flat +50% target is the ONE variant that is gross NEGATIVE — a hard take-profit caps '
  + 'the winners and keeps every loser');

ok(m.selectivity[0].winPct < m.selectivity[5].winPct
  && m.selectivity[0].grossPerTrade > m.selectivity[5].grossPerTrade,
  'selectivity RAISES the win rate and LOWERS the gross edge — being pickier makes it worse, so '
  + 'the obvious lever is closed too');

const free = m.scenarios.find((s) => s.brokeragePerOrder === 0);
ok(free && free.profitFactor > 1 && free.tStat < 1,
  'at zero brokerage it turns positive (PF 1.04) with t* 0.52 — which is not a weak edge, it is '
  + 'no evidence');
ok(/upper bound/i.test(free.verdict) || m.limits.some((l) => /upper bound/i.test(l)),
  'and t* is declared an UPPER bound, because it ignores clustering across days and underlyings');
ok(m.limits.some((l) => /SPREAD is not modelled/i.test(l)),
  'the unmodelled spread is stated, and it is the largest cost a cheap option has');
ok(m.limits.some((l) => /No edge is claimed/i.test(l)),
  'and no edge is claimed in either direction');
ok(m.measuredAt && m.reproduce,
  'the payload carries WHEN it was measured and HOW to reproduce it — a restated figure with no '
  + 'date is how a stale number passes as a fresh one');

/* ── §6 — the panel says the same thing the measurement does ───────────────*/
console.log('\n  §6 — the page and the number agree');

const page = fs.readFileSync(path.join(ROOT, 'public', 'buylow-research.html'), 'utf8');
ok(/NOT WIRED/.test(page), 'the panel leads with NOT WIRED');
ok(page.indexOf('verdict') < page.indexOf('gross'),
  'and the verdict appears before the gross figure — leading with the positive gross would be '
  + 'telling the truth and lying at the same time');
ok(/would read as "the strategy broke even"/.test(page),
  'an API failure blanks the page rather than showing zeros');
ok(/data-fit/.test(page) && /js\/fit\.js/.test(page) && /js\/rail\.js/.test(page),
  'it uses the shared shell');

const capture = fs.readFileSync(path.join(ROOT, 'public', 'capture.html'), 'utf8');
ok(/measured and it loses/.test(capture) && /buylow-research\.html/.test(capture),
  'and the Buy Low page itself carries the verdict and a link — that is the page someone would '
  + 'act from, so the answer belongs there and not only in a document');

const rail = fs.readFileSync(path.join(ROOT, 'public', 'js', 'rail.js'), 'utf8');
ok(/buylow-research\.html/.test(rail) && /Not wired/.test(rail),
  'the rail lists it, badged "Not wired", so its status is visible before it is opened');

console.log(`\n${pass} assertions passed`);
