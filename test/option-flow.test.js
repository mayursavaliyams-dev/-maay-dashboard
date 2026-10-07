'use strict';
/**
 * option-flow — "only buyers active, sellers stepped away", measured per side.
 * Run: node test/option-flow.test.js
 *
 * @test:unit @test:boundary @test:failure @test:regression
 *
 * THE THING THIS GUARDS
 *
 * A label as strong as ONLY_BUYERS must need every leg of its evidence: the queue
 * leaning to buyers, the premium rising, contracts actually trading, and the open
 * interest that moved sitting on the buying side. Any missing input is NOT_EVALUABLE
 * with the reason — never MIXED by default, and never a guess.
 */

const assert = require('assert');
const path = require('path');
const F = require(path.join(__dirname, '..', 'option-flow.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const T0 = Date.parse('2026-09-17T04:00:00Z');
const leg = (o) => ({ ltp: 5, oi: 1000, vol: 100, bid: 4.9, ask: 5.1, bidQty: 500, askQty: 500, ...o });
const strike = (k, ce = {}, pe = {}) => ({ k, ce: leg(ce), pe: leg(pe) });
const rec = (strikes, at = T0, atm = 100) => ({ ok: true, day: '2026-09-17', at, ind: { atmStrike: { v: atm } }, strikes });
const ks = [90, 95, 100, 105, 110];
const base = () => ks.map((k) => strike(k));

console.log('option-flow\n');

/* ── §1 not evaluable, each with its reason ─────────────────────────────── */
console.log('  §1 — what it refuses to judge');
{
  const r = F.assess(rec(base()), null);
  ok(r.ce.state === 'NOT_EVALUABLE' && /no earlier read/.test(r.ce.why), 'the first read of the day is NOT_EVALUABLE — there is nothing to compare');
  const quiet = F.assess(rec(base(), T0 + 15 * 60000), rec(base()));
  ok(quiet.ce.state === 'NOT_EVALUABLE' && /nothing traded/.test(quiet.ce.why), 'no contracts traded between reads → NOT_EVALUABLE, not MIXED');
  const noQty = ks.map((k) => strike(k, { ltp: 6, oi: 1200, vol: 200, bidQty: null, askQty: null }));
  const nq = F.assess(rec(noQty, T0 + 15 * 60000), rec(base()));
  ok(nq.ce.state === 'NOT_EVALUABLE' && /no queue quantities/.test(nq.ce.why), 'no bid/ask quantities from the broker → NOT_EVALUABLE');
  const noAtm = F.assess({ ...rec(base()), ind: { atmStrike: { v: null } } }, rec(base()));
  ok(noAtm.ce.state === 'NOT_EVALUABLE' && noAtm.pe.state === 'NOT_EVALUABLE', 'no ATM strike → both sides NOT_EVALUABLE');
  const other = F.assess(rec(base(), T0 + 15 * 60000), { ...rec(base()), day: '2026-09-16' });
  ok(other.ce.state === 'NOT_EVALUABLE' && other.sinceMin === null, 'a previous record from ANOTHER day is not compared with');
}

/* ── §2 only buyers ──────────────────────────────────────────────────────── */
console.log('\n  §2 — ONLY_BUYERS needs every leg');
{
  /* calls: premium 5 → 6, OI 1000 → 1300, 200 more traded, bid queue 900 vs ask 100 */
  const hot = ks.map((k) => strike(k, { ltp: 6, oi: 1300, vol: 300, bidQty: 900, askQty: 100 }));
  const r = F.assess(rec(hot, T0 + 15 * 60000), rec(base()));
  ok(r.ce.state === 'ONLY_BUYERS' && /new buying/.test(r.ce.why), 'calls: premium up, OI up, traded, queue 90% bids → ONLY_BUYERS (new buying)');
  ok(r.ce.buyPressure === 0.9 && r.ce.buySideShare === 1 && r.ce.premiumChangePct === 20 && r.ce.leading === 'NEW_BUYING' && r.sinceMin === 15,
    'with its measures: buy pressure 0.9, all moved OI on the buying side, premium +20%, 15 minutes apart');
  ok(r.pe.state === 'NOT_EVALUABLE', 'and the put side, which did not trade, is judged separately — NOT_EVALUABLE');

  const cover = ks.map((k) => strike(k, { ltp: 6, oi: 700, vol: 300, bidQty: 900, askQty: 100 }));
  const c = F.assess(rec(cover, T0 + 15 * 60000), rec(base()));
  ok(c.ce.state === 'ONLY_BUYERS' && /sellers are closing/.test(c.ce.why) && c.ce.leading === 'SELLERS_COVERING',
    'premium up with OI FALLING is sellers buying back — still only buyers in the market, and it says which story it is');

  const balanced = ks.map((k) => strike(k, { ltp: 6, oi: 1300, vol: 300, bidQty: 500, askQty: 500 }));
  ok(F.assess(rec(balanced, T0 + 15 * 60000), rec(base())).ce.state === 'MIXED',
    'the same rise with an even queue (50/50) is MIXED — the queue leg is required');

  const down = ks.map((k) => strike(k, { ltp: 4, oi: 1300, vol: 300, bidQty: 900, askQty: 100 }));
  ok(F.assess(rec(down, T0 + 15 * 60000), rec(base())).ce.state !== 'ONLY_BUYERS',
    'a buy-heavy queue with the premium FALLING is not ONLY_BUYERS');
}

/* ── §3 sellers not quoting, and the mirror image ────────────────────────── */
console.log('\n  §3 — sellers not quoting, and ONLY_SELLERS');
{
  const away = ks.map((k) => strike(k, { ltp: 6, oi: 1300, vol: 300, ask: null, askQty: 0, bidQty: 800 }));
  const r = F.assess(rec(away, T0 + 15 * 60000), rec(base()));
  ok(r.ce.sellersNotQuoting === 5 && r.ce.state === 'ONLY_BUYERS', 'a live bid with no ask on all 5 strikes counts 5 sellers-not-quoting');

  const dump = ks.map((k) => strike(k, {}, { ltp: 3, oi: 1400, vol: 400, bidQty: 50, askQty: 950 }));
  const s = F.assess(rec(dump, T0 + 15 * 60000), rec(base()));
  ok(s.pe.state === 'ONLY_SELLERS' && s.pe.leading === 'NEW_SELLING', 'puts: premium down, OI up, ask-heavy queue → ONLY_SELLERS (new selling)');
}

/* ── §4 window and rules ─────────────────────────────────────────────────── */
console.log('\n  §4 — the window and the stated rules');
{
  const wide = [80, 85, 90, 95, 100, 105, 110, 115, 120].map((k) => strike(k));
  const r = F.assess(rec(wide, T0 + 15 * 60000), rec(wide));
  ok(r.ce.strikesInWindow === 5, `only the ATM and ${F.WINDOW} strikes each side are read`);
  ok(r.rules.minPressure === 0.75 && r.rules.minSideShare === 0.8 && /judgement/.test(r.rules.grade),
    'every result carries its thresholds, graded as judgement');
  const flat = JSON.stringify(r);
  ok(!/"direction"|"stance"|"likelihood"/.test(flat), 'no direction, stance or likelihood field anywhere');
}

console.log(`\n${pass} assertions passed`);
