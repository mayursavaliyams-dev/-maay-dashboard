'use strict';
/**
 * leg-absence — an absent field must reach the screen as absent, not as zero.
 * Run: node test/leg-absence.test.js
 *
 * @test:unit @test:characterization @test:regression @test:failure
 * @test:boundary @test:integration @test:rollback @test:security
 *
 * WHY THIS FILE EXISTS
 *
 * "null is not zero" has now been the root cause four times in this repository:
 * the calibration gate scoring missing predictions as 0%, a UI sort ranking null
 * first, open interest published as 0, and — traced 2026-09-08 — the option-chain
 * connector itself.
 *
 * Each time it was fixed at one site, and each time the value had already been
 * zeroed somewhere upstream or was re-zeroed somewhere downstream. On 2026-09-02
 * `server.js` added `_numOrNull` and repaired `_updateOptHL`'s callers; it could
 * not work, because `upstox-connector.js:_leg` had already run
 * `Number(md.oi || 0)`, and `_numOrNull(0)` returns 0. The same request then hit
 * `oi: Number(leg.oi || 0)` in the returned object.
 *
 * THREE launderers, one value, one path. Removing any two of them changes nothing.
 *
 * So this file does not test a function. It tests the PATH, at every layer that
 * touched the value, with the one input that exposes all of them: a vendor payload
 * with `market_data` present and `option_greeks` entirely absent — which the repo's
 * own measurement says happens on real chains (server.js records 2 of 166 legs with
 * no greeks at all and 73 of 166 mixed).
 *
 * WHAT IT WOULD HAVE CAUGHT
 *
 * A leg with no delta reaching the old option heatmap page (removed 26-11-2026), where
 * `pop = (1 - |delta|) * 100` rendered it as 100% probability of profit, in the
 * deepest green, as the safest-looking cell on the page. Absence ranked best.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const ROOT = path.join(__dirname, '..');

console.log('leg-absence — absence must survive every layer\n');

/* ── LAYER 1: the connector ───────────────────────────────────────────────────
 * `_leg` is an instance method with no network dependency, so it can be called
 * on a bare instance. Constructing the connector requires no credentials for
 * this path — but if that ever changes, borrow the method rather than skip. */
const { UpstoxConnector } = (() => {
  const m = require(path.join(ROOT, 'upstox-connector.js'));
  return { UpstoxConnector: m.UpstoxConnector || m };
})();

const legOf = (payload) => {
  const proto = UpstoxConnector.prototype || UpstoxConnector;
  assert.ok(typeof proto._leg === 'function', 'upstox-connector still exposes _leg');
  return proto._leg.call(Object.create(proto), payload);
};

console.log('  layer 1 — upstox-connector._leg');

/* The case that matters: the vendor sent the leg, with prices, and no greeks. */
const noGreeks = legOf({
  instrument_key: 'NSE_FO|12345',
  market_data: { ltp: 42.5, close_price: 40, volume: 1200 },
  // option_greeks deliberately absent — this is the real-world shape
});

for (const g of ['delta', 'gamma', 'theta', 'vega', 'iv', 'pop']) {
  ok(noGreeks[g] === null,
    `absent option_greeks → ${g} is null, not 0 (was Number(undefined || 0) === 0)`);
}
ok(noGreeks.ltp === 42.5, 'a value that WAS supplied still comes through (ltp 42.5)');
ok(noGreeks.oi === null, 'absent open interest is null — this is the field the operator saw as "OI 0"');
ok(noGreeks.changeOI === null,
  'absent prev_oi → changeOI is null. Reporting 0 said "OI did not change", which is a measurement');
ok(noGreeks.volume === 1200, 'a supplied volume survives');
ok(noGreeks.open === null && noGreeks.high === null && noGreeks.low === null,
  'the chain endpoint carries no intraday OHL: null, not literal zeros claiming the option traded at 0');

/* A genuine zero must NOT be turned into an absence — the inverse error. */
const realZeros = legOf({
  instrument_key: 'NSE_FO|9',
  market_data: { ltp: 0.05, oi: 0, prev_oi: 0, volume: 0 },
  option_greeks: { delta: 0, gamma: 0, theta: -0.4, vega: 0, iv: 11.2 },
});
ok(realZeros.oi === 0, 'a vendor-supplied OI of 0 stays 0 — absence and zero are BOTH representable');
ok(realZeros.delta === 0, 'a genuine delta of exactly 0 on a far-OTM leg stays 0, and is not read as absent');
ok(realZeros.changeOI === 0, 'oi 0 and prev_oi 0 is a real "no change", and stays 0');
ok(realZeros.theta === -0.4, 'a negative greek is not confused with a falsy one');

/* An empty payload must not invent a leg. */
ok(Object.keys(legOf(null)).length === 0, 'no payload → no leg, rather than a leg of zeros');

/* ── LAYER 2: the server's own null helper ────────────────────────────────────
 * `_numOrNull` is the fix that could not work while layer 1 zeroed its input.
 * Its contract is what makes layer 1 worth changing. */
console.log('\n  layer 2 — server.js _numOrNull contract');
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const helperSrc = serverSrc.match(/const _numOrNull = \([\s\S]*?\n\};/);
ok(!!helperSrc, 'server.js still defines _numOrNull');
const _numOrNull = vm.runInNewContext(`${helperSrc[0]}; _numOrNull`, {});

ok(_numOrNull(null) === null, '_numOrNull(null) is null');
ok(_numOrNull(undefined) === null, '_numOrNull(undefined) is null');
ok(_numOrNull('') === null, '_numOrNull("") is null — an empty cell is not a zero');
ok(_numOrNull(0) === 0, '_numOrNull(0) is 0 — and THIS is why layer 1 had to change: once the '
  + 'connector had written 0, no downstream helper could ever recover the absence');
ok(_numOrNull(null, null, 7) === 7, '_numOrNull falls through to the first present value');
ok(_numOrNull(null, null, null) === null, '_numOrNull with nothing present is null, not 0');

/* ── LAYER 3 removed 26-11-2026: the page it executed (ami-heatmap.html) was removed with AmiBroker. ── */

/* ── LAYER 4: the analytics endpoints must not fabricate ──────────────────────
 * These two routes call the connector directly, bypassing the Black-Scholes
 * recovery in normalizeLeg, and used to substitute a literal 12% IV, a delta
 * chosen from moneyness, and a hardcoded 50th IV percentile. */
console.log('\n  layer 4 — the analytics endpoints');

/* Comments are stripped first, and that is not a detail.
 *
 * The fix for each of these leaves a comment behind QUOTING the code it removed —
 * that is how this repository records a retraction, and it is worth keeping. A
 * check that reads the file as prose cannot tell the quotation from the code, and
 * would report the defect as still present forever. Strip, then match, so this is
 * a statement about what executes. (`catch-triage.test.js` does the same, for the
 * same reason.) */
const stripComments = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const serverCode = stripComments(serverSrc);

ok(stripComments('/* iv: s.ce.iv || 12 */ const x = 1;').indexOf('|| 12') === -1,
  'the comment stripper actually removes a quoted defect (otherwise every check below is vacuous)');
ok(stripComments('const y = a || 12;').indexOf('|| 12') !== -1,
  'and it leaves real code alone');

ok(!/iv: s\.(ce|pe)\.iv \|\| 12/.test(serverCode),
  'no endpoint substitutes a fabricated 12% implied volatility for an absent one');
ok(!/ivPercentile: 50\b/.test(serverCode),
  'ivPercentile is no longer the literal 50 — nothing in the repo computes a percentile for it');
ok(!/delta: s\.strike [<>] atm \? -?0\.85/.test(serverCode),
  'no endpoint invents a delta from whether the strike is above or below the money');
ok(/oiCoverage/.test(serverCode),
  'the chain analytics report how many legs had no OI, instead of summing absences as zero');
ok(!/oi: Number\(leg\.oi \|\| 0\)/.test(serverCode),
  'normalizeLeg no longer re-zeroes the OI it was just handed — the third launderer on the path');

console.log(`\n${pass} assertions passed`);
