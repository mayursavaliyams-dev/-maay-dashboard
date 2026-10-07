'use strict';
/**
 * fo-stockdata — the three gates, tested on their REFUSALS.
 * Run: node test/fo-stockdata.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 *
 * docs/137 task 6: this module had no test. It holds the rules that erode most
 * easily — strict null coercion, and a market-confirmation gate that must never
 * return the design's full CONFIRMED because per-stock OI does not exist here. A
 * test that proves the module returns a number when given numbers protects
 * nothing; these prove what it refuses.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const S = require(path.join(ROOT, 'fo-stockdata.js'));
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('fo-stockdata\n');

console.log('  §1 — null is not zero');
ok(S.num(null) === null && S.num(undefined) === null && S.num('') === null && S.num(' ') === null && S.num('x') === null,
  'null, undefined, empty, blank and garbage all coerce to null');
ok(S.num(0) === 0 && S.num('1.5') === 1.5, 'a real zero and a numeric string survive');
{
  const q = S.shape({ symbol: 'ABC.NS', regularMarketPrice: 100, regularMarketVolume: 500, averageDailyVolume10Day: 0 });
  ok(q.volumeRatio === null, 'a zero average volume gives a null ratio, not Infinity and not 0');
  ok(q.symbol === 'ABC' && q.yahooSymbol === 'ABC.NS', 'the .NS suffix is stripped from the symbol and kept as yahooSymbol');
  const q2 = S.shape({ symbol: 'ABC.NS' });
  ok(q2.price === null && q2.changePct === null && q2.volumeRatio === null, 'a quote with nothing in it is all null');
}

console.log('\n  §2 — already-priced refuses to guess');
{
  const r = S.alreadyPriced(null, 'NEGATIVE');
  ok(r.status === 'UNEVALUABLE' && /NOT "has not moved yet"/.test(r.reason),
    'no quote is UNEVALUABLE, and the reason names the reading that would wave a stale catalyst through');
  ok(S.alreadyPriced({ changePct: -5 }, null).status === 'UNEVALUABLE', 'no direction is UNEVALUABLE — there is nothing to compare the move against');
  ok(S.alreadyPriced({ changePct: -5 }, 'NEGATIVE', { alreadyPricedPct: 3 }).status === 'PRICED', 'a 5% move with the catalyst past a 3% line is PRICED');
  ok(S.alreadyPriced({ changePct: -1 }, 'NEGATIVE', { alreadyPricedPct: 3 }).status === 'FRESH', 'and 1% is FRESH');
  ok(S.alreadyPriced({ changePct: 5 }, 'NEGATIVE', { alreadyPricedPct: 3 }).status === 'FRESH',
    'a move AGAINST the catalyst is not "already priced" — that is the contradiction gate\'s question');
}

console.log('\n  §3 — market confirmation can never say CONFIRMED');
{
  const src = fs.readFileSync(path.join(ROOT, 'fo-stockdata.js'), 'utf8');
  const fn = src.slice(src.indexOf('function marketConfirmation('), src.indexOf('\nfunction evaluate('));
  ok(!/status: 'CONFIRMED'/.test(fn), 'the function has no CONFIRMED branch — per-stock OI is absent, so the design\'s full alignment cannot be evaluated');
  ok(S.marketConfirmation({ changePct: -4, volumeRatio: 2 }, 'NEGATIVE').status === 'PRICE_VOLUME_ONLY', 'the best it can say is PRICE_VOLUME_ONLY');
  const noVol = S.marketConfirmation({ changePct: -4, volumeRatio: null }, 'NEGATIVE');
  ok(noVol.status === 'UNEVALUABLE' && noVol.missing.includes('volume'), 'no volume ratio is UNEVALUABLE with volume named as missing — not NOT_CONFIRMED');
  ok(S.marketConfirmation({ changePct: 2, volumeRatio: 3 }, 'NEGATIVE').status === 'NOT_CONFIRMED', 'price moving against the catalyst is NOT_CONFIRMED even on heavy volume');
  ok(S.marketConfirmation({ changePct: -4, volumeRatio: 1.1 }, 'NEGATIVE').status === 'NOT_CONFIRMED', 'price agreeing on thin volume is NOT_CONFIRMED — a move without participation');
  ok(S.marketConfirmation(null, 'NEGATIVE').status === 'UNEVALUABLE', 'no quote is UNEVALUABLE');
}

console.log('\n  §4 — evaluate returns all gates together');
{
  const e = S.evaluate('ABC', { changePct: -4, volumeRatio: 2 }, 'NEGATIVE');
  ok(e.alreadyPriced && e.contradiction && e.confirmation && e.transmission, 'a caller cannot obtain the encouraging gate without the discouraging one');
  ok(/No test has produced a false-positive rate/.test(e.thresholdNote), 'the thresholds are disclosed as judgements with no measured false-positive rate');
}
console.log(`\n${pass} assertions passed`);
