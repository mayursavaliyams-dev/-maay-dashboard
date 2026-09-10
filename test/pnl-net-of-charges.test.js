'use strict';
/**
 * pnl-net-of-charges — the number that compounds into persisted equity must be net.
 * Run: node test/pnl-net-of-charges.test.js
 *
 * @test:unit @test:characterization @test:regression @test:failure
 * @test:boundary @test:integration @test:rollback @test:performance
 *
 * WHAT WAS WRONG
 *
 * `execution-engine.js` and `afternoon-engine.js` both imported `roundTripCharges`
 * and both used it in exactly ONE place: the pre-trade edge guard, which decides
 * whether a trade is worth taking. The realised P&L at exit was gross:
 *
 *     const pnlAbs = ((mult - 1) * pos.deployed).toFixed(0);
 *     ...
 *     this.recordTradeResult({ pnl: parseFloat(pnlAbs) });
 *
 * and `recordTradeResult` compounds that figure into `this.capital`, which is
 * persisted to data/equity-*.json. So the paper equity curve drifted UPWARD by
 * the full charge amount on every round trip — and that same equity is what
 * position sizing and the day-loss brake read. A paper book that quietly pays no
 * brokerage is not a paper book; it is a different strategy with better
 * economics than the one that would be run live.
 *
 * WHY THIS FILE EXISTS RATHER THAN A LINE IN AN EXISTING SUITE
 *
 * Nothing in test/ exercised the exit P&L of either engine. The suite reported
 * 121/121 both before and after the arithmetic changed, which is precisely the
 * problem this repository keeps rediscovering: a green suite is evidence about
 * what is covered, not about what is correct.
 *
 * The engines are not constructed here — they need a broker, a signal source and
 * a price feed. What IS pinned is the arithmetic and the contract around it,
 * executed against the real charges.js, plus a source-level check that neither
 * engine has quietly gone back to booking gross.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { roundTripCharges } = require(path.join(ROOT, 'charges.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const near = (a, b, tol, m) => ok(Math.abs(a - b) <= tol, `${m} (${a} ≈ ${b})`);

console.log('pnl-net-of-charges\n');

/* ── §1 — charges are real money, and big enough to change the sign ───────────
 *
 * The whole argument for this change is that the number is not negligible. If it
 * were, booking gross would be a rounding error rather than a defect. */
console.log('  §1 — the size of the thing that was being ignored');

const LOT = 65;                       // NIFTY, broker-verified in instrument-registry
const entry = 100, qty = LOT * 1;     // one lot at ₹100
const rt = roundTripCharges(entry, entry * 1.01, qty);
ok(rt && Number.isFinite(rt.total), 'roundTripCharges returns a finite total');
ok(rt.total > 0, `a round trip costs something (₹${rt.total.toFixed(2)} on ₹${entry * qty} deployed)`);

/* A +1% move on one lot: gross gain vs the cost of taking it. */
const deployed = entry * qty;
const gross1pc = deployed * 0.01;
ok(gross1pc > 0, `a +1% move is a ₹${gross1pc.toFixed(0)} gross gain`);
ok(gross1pc - rt.total < gross1pc,
  `and net it is ₹${(gross1pc - rt.total).toFixed(0)} — the charge is ${(rt.total / gross1pc * 100).toFixed(0)}% of the gross move`);

/* THE CASE THAT MATTERS: a trade that is a winner gross and a loser net. If the
   engine books gross, this trade increments the win count, resets the
   consecutive-loss counter, and adds to persisted equity. All three are wrong. */
const smallMovePct = (rt.total / deployed) * 0.5;      // half the charge, as a fraction
const grossSmall = deployed * smallMovePct;
const netSmall = grossSmall - rt.total;
ok(grossSmall > 0 && netSmall < 0,
  `a +${(smallMovePct * 100).toFixed(3)}% move is +₹${grossSmall.toFixed(0)} gross and ₹${netSmall.toFixed(0)} NET — `
  + 'a winner that is a loser. Booking gross would call this a win, reset the loss streak, and grow equity');

/* ── §2 — the drift, quantified over a run of trades ──────────────────────────
 *
 * One trade is a rounding error. The engines compound, so the question is what
 * this does to the equity file over a forward test. */
console.log('\n  §2 — what booking gross does to a persisted equity curve');

const TRADES = 100;
let capGross = 100000, capNet = 100000;
for (let i = 0; i < TRADES; i++) {
  /* A deliberately NEUTRAL strategy: exactly break-even gross, every trade.
     Any divergence below is charges alone, not strategy performance. */
  const dep = 10000;
  const g = 0;
  const c = roundTripCharges(50, 50, dep / 50).total;
  capGross += g;
  capNet += g - c;
}
ok(capGross === 100000, 'a break-even-gross strategy leaves gross equity exactly unchanged');
ok(capNet < capGross,
  `and net equity is ₹${capNet.toFixed(0)} after ${TRADES} trades — a ₹${(capGross - capNet).toFixed(0)} gap `
  + 'that the gross book reported as zero');
ok((capGross - capNet) / 100000 > 0.005,
  `the gap is ${(((capGross - capNet) / 100000) * 100).toFixed(1)}% of starting capital, not a rounding error`);

/* ── §3 — an unknown charge is not a zero charge ──────────────────────────────
 *
 * The engines compute quantity from `pos.quantity`, falling back to lots × lot
 * size. When neither is available the charge is UNKNOWN. The rule this project
 * applies everywhere else says that must not become 0 — the row is booked gross
 * and labelled GROSS so no reader can mistake it for a net figure. */
console.log('\n  §3 — the unknown case');

const qtyOf = (pos, lotSize) => Number(pos.quantity)
  || (Number(pos.lots) > 0 && Number(lotSize) > 0 ? Number(pos.lots) * Number(lotSize) : null);

ok(qtyOf({ quantity: 130 }, 65) === 130, 'quantity is used directly when the engine recorded it');
ok(qtyOf({ lots: 2 }, 65) === 130, 'lots × lot size when only lots were recorded');
ok(qtyOf({ lots: 2 }, null) === null, 'an unknown lot size yields null, not a guessed contract count');
ok(qtyOf({}, 65) === null, 'no quantity and no lots yields null');
ok(qtyOf({ lots: 0 }, 65) === null, 'zero lots is not a tradeable size, and is not silently treated as one');

/* ── §4 — neither engine has gone back to booking gross ──────────────────────
 *
 * Source-level, and deliberately so: the arithmetic above is pinned by execution,
 * but "does the ENGINE apply it" is a question about two specific call sites that
 * cannot be reached without constructing a broker. Comments are stripped first —
 * the fix leaves a note quoting the old line, and a check that reads prose would
 * report the defect as present forever. */
console.log('\n  §4 — the engines themselves');

const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
ok(strip('/* const pnlAbs = ((mult - 1) * pos.deployed) */ x').indexOf('pos.deployed') === -1,
  'the comment stripper removes a quoted defect (otherwise §4 is vacuous)');

/* There are TWO P&L sites in each engine and they are not the same claim:
 *
 *   the MARK on an open position  — pos.pnlAbs, displayed live
 *   the BOOKING at exit           — feeds recordTradeResult and persisted equity
 *
 * The defect that mattered was the second one. An earlier draft of this test
 * asserted that the gross expression appeared NOWHERE, which is wrong on its own
 * terms: the gross mark is a legitimate quantity and is deliberately kept under
 * its original name so existing readers of pos.pnlAbs do not silently change
 * meaning. A test has to say which site it is talking about. */
for (const f of ['execution-engine.js', 'afternoon-engine.js']) {
  const code = strip(fs.readFileSync(path.join(ROOT, f), 'utf8'));

  /* Isolate _exit() — from the exit-price mark down to recordTradeResult. */
  const exitBlock = code.slice(code.indexOf('const mult   = exitPrice / pos.entryPrice'));
  ok(exitBlock.length > 200, `${f}: the exit path was found (it computes mult from exitPrice)`);

  ok(!/const pnlAbs = \(\(mult - 1\) \* pos\.deployed\)\.toFixed\(0\)/.test(exitBlock),
    `${f}: the BOOKED P&L is no longer the raw gross expression`);
  ok(/grossAbs/.test(exitBlock) && /roundTripCharges\(pos\.entryPrice, exitPrice/.test(exitBlock),
    `${f}: charges are computed from the position's own entry and exit at the point of booking`);
  ok(/pnlBasis/.test(exitBlock),
    `${f}: every closed row carries pnlBasis, so a reader can tell NET from GROSS`);
  ok(/charges === null \? grossAbs : \(grossAbs - charges\)/.test(exitBlock),
    `${f}: an uncomputable charge books gross rather than subtracting a zero`);
  ok(/recordTradeResult\(\{ pnl: parseFloat\(pnlAbs\) \}\)/.test(exitBlock),
    `${f}: it is the NET figure that reaches recordTradeResult, and therefore persisted equity`);
  ok(/netAbs >= 0 \? '✅' : '❌'/.test(exitBlock),
    `${f}: the log's tick mark follows the net result — a +1% move that paid 1.4% is a loss`);

  /* And the mark, which is a smaller but real overstatement: pos.pnlAbs is read
     as "what I get if I exit now", which is net of the round trip. */
  const markBlock = code.slice(code.indexOf('const mult   = ltp / pos.entryPrice'),
                               code.indexOf('const mult   = exitPrice / pos.entryPrice'));
  ok(/pnlAbsNet/.test(markBlock),
    `${f}: the open position also carries a NET mark beside the gross one`);
  ok(/_mtmCharges === null \? null :/.test(markBlock),
    `${f}: and the net mark is null — not zero — when the contract count cannot be resolved`);
}

/* ── §5 — the charge model's own limits, stated ───────────────────────────────
 *
 * Not a defect being fixed here, but a live one that this test must not paper
 * over: charges.js has no date parameter, so every historical backtest applies
 * today's rate card. That is docs/113 F27. */
console.log('\n  §5 — what this test does NOT establish');

/* Reported, NOT asserted, and the distinction is the point.
 *
 * An earlier draft asserted that charges.js is not date-aware. That is a test
 * that fails the day someone FIXES the defect — it pins the bug in place and
 * makes the repair look like a regression. A limitation belongs in the output
 * where a reader will see it, not in an assertion that punishes closing it.
 *
 * What this file establishes: the LIVE path now charges correctly and the net
 * figure is what reaches persisted equity. What it does not and cannot
 * establish: whether the RATES are right for any date other than today.
 * charges.js takes (entry, exit, quantity) and no date, so every historical
 * backtest in this repository applies the current rate card to every bar it
 * reads. That is docs/113 F27 and it is not fixed here. */
console.log('  NOTE: roundTripCharges takes no date, so historical backtests apply');
console.log('        today\'s rate card to every bar. docs/113 F27 — open, not fixed here.');
ok(roundTripCharges.length === 3,
  'roundTripCharges(entry, exit, quantity) — three parameters, none of them a date. '
  + 'If this ever becomes four, the note above should be revisited rather than deleted');

console.log(`\n${pass} assertions passed`);
