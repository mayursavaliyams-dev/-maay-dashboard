'use strict';
/**
 * risk-guard × data gate — the feed is consulted at the one place every order passes.
 * Run: node test/risk-guard-data-gate.test.js
 *
 * @test:unit @test:integration @test:regression @test:failure
 * @test:boundary @test:characterization @test:security @test:rollback
 *
 * WHAT THIS WIRES, AND WHY IT WAS NOT WIRED BEFORE
 *
 * `data-gate.js` is a careful module. Measured 2026-09-08: `checkStrategy` had
 * ZERO call sites outside its own test, no engine called `checkInstrument`, and
 * `DQ_BLOCK_ON_STALE: true` was a setting that could not block anything. The
 * attestation reported the gate as "unevaluable" — literally true, and
 * indistinguishable from the real state, which was "nobody uses it".
 *
 * It is now consulted in `RiskGuardedBroker.placeOrder`, and the placement is the
 * argument: an engine that must remember to ask is an engine that will forget,
 * and asking in five engines is five chances to forget. The guard is the
 * chokepoint. Asking there is asking once, and this file is how "it asks" stops
 * being a claim.
 *
 * OBSERVE-ONLY BY DEFAULT. The gate has never run against real order flow. Arming
 * a control on the day it is first connected risks discovering its false-positive
 * rate by having it refuse everything, and the cost of that is a day of
 * forward-test data. `DQ_BLOCK_ON_ORDER=true` arms it. Same reasoning, and the
 * same `docs/000` doctrine — read-only first — as the kill switch's automatic
 * triggers.
 *
 * THE EXEMPTION THAT IS NOT A LOOPHOLE
 *
 * A reducing order passes even when the gate is armed. A feed outage is exactly
 * when an operator most needs to CLOSE a position; refusing an exit because the
 * data is stale keeps the risk on the book and adds no safety. The kill switch
 * and the breaker already carry this exemption with the reasoning written down.
 */

const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { RiskGuardedBroker } = require(path.join(ROOT, 'risk-guard.js'));
const { RiskManager } = require(path.join(ROOT, 'risk-manager.js'));
const riskConfig = require(path.join(ROOT, 'risk-config.js'));

/* DEFAULTS, not riskConfig.get(). The live config carries the operator's
   overrides — CAPITAL_TOTAL is 1,00,000 today — and a fixture that moves when
   the operator edits a file is not a fixture. risk-layer.test.js does the same. */
const CFG = { ...riskConfig.DEFAULTS };
const cfg = () => CFG;

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const quiet = { log() {}, warn() {}, error() {} };
const NOW = 1_700_000_000_000;

const HEALTHY = () => ({
  equity: 700000, startOfDayEquity: 700000, peakEquityToday: 700000,
  dayRealisedPnl: 0, deployed: 100000, deployedByUnderlying: { NIFTY: 100000 },
  openPositions: 2, lotsByInstrument: { NIFTY: 2 },
  greeks: { delta: 200, gamma: 5, vega: 500, theta: -1200 },
  totalRisk: 40000, riskByExpiry: { '2026-08-06': 10000 },
  riskByStrike: { 'NIFTY|24300|CE': 5000 },
  isExpiryDay: false, minutesToClose: 180, dataAgeMs: 500, consecutiveLosses: 0,
});
const INTENT = () => ({
  strategy: 'STRANGLE', instrument: 'NIFTY', strike: 24300, optionType: 'CE',
  side: 'BUY', expiry: '2026-08-06', stopDistance: 20, lotSize: 65, requestedLots: 2,
  marginVerdict: { fits: true, required: 92694, marginSource: 'broker', projectedPeak: 300000, projectedUtilisationPct: 43 },
});

/* A gate whose answer is chosen by the test. `checkInstrument` is the only method
   the guard calls, so that is the only one stubbed — a fuller fake would be
   testing this file's idea of DataGate rather than the guard's use of it. */
const gate = (answer) => ({
  checkInstrument: () => (typeof answer === 'function' ? answer() : answer),
});
const REFUSE = { allowed: false, reason: 'FEED_OUTAGE', detail: 'the feed is in outage' };
const ALLOW = { allowed: true, reason: 'OK', detail: null };

function build({ dataGate = null, armed = false } = {}) {
  const sent = [];
  const raw = { placeOrder: async (o) => { sent.push(o); return { orderId: 'X1' }; } };
  const rm = new RiskManager({ cfg, log: quiet, now: () => NOW });
  const g = new RiskGuardedBroker(raw, { riskManager: rm, cfg, log: quiet, now: () => NOW, dataGate });
  g.dataGateArmed = armed;          // set directly: the env is read at construction
  return { g, sent };
}

const order = (approval) => ({
  instrument: 'NIFTY', strike: 24300, optionType: 'CE', side: 'BUY', lots: 2, approval,
});

async function throwsWith(fn, code, msg) {
  let err = null;
  try { await fn(); } catch (e) { err = e; }
  ok(err && err.code === code, `${msg} (got ${err ? err.code : 'no throw'})`);
  return err;
}

(async () => {

console.log('risk-guard × data gate\n');

/* ── §0 — the baseline, or nothing below means anything ──────────────────────*/
console.log('  §0 — baseline');
{
  const { g, sent } = build();
  const d = g.requestApproval(INTENT(), HEALTHY());
  ok(d.approved === true, 'a healthy intent is approved with no gate present');
  await g.placeOrder(order(d.approval));
  ok(sent.length === 1, 'and the order reaches the broker — the guard without a gate is unchanged');
  ok(g.stats.dataGateWouldBlock === 0 && g.stats.dataGateBlocked === 0,
    'and no gate counter moves, because there was no gate to consult');
}

/* ── §1 — observe-only: it counts, it does not block ─────────────────────────*/
console.log('\n  §1 — observe-only (the default)');
{
  const { g, sent } = build({ dataGate: gate(REFUSE), armed: false });
  const d = g.requestApproval(INTENT(), HEALTHY());
  await g.placeOrder(order(d.approval));
  ok(sent.length === 1, 'a refusing gate does NOT stop the order while unarmed');
  ok(g.stats.dataGateWouldBlock === 1,
    'but it is COUNTED — this is the number that answers "should we arm it?" from evidence rather than opinion');
  ok(g.stats.dataGateBlocked === 0, 'and nothing is recorded as actually blocked, because nothing was');
  ok(g.lastDataGate && g.lastDataGate.reason === 'FEED_OUTAGE' && g.lastDataGate.armed === false,
    'the verdict is retained with its arming state, so a reader can tell what it meant at the time');
}

/* ── §2 — armed: it refuses, with its own code ───────────────────────────────*/
console.log('\n  §2 — armed');
{
  const { g, sent } = build({ dataGate: gate(REFUSE), armed: true });
  const d = g.requestApproval(INTENT(), HEALTHY());
  await throwsWith(() => g.placeOrder(order(d.approval)), 'RISK_DATA_GATE',
    'an armed gate refuses the order');
  ok(sent.length === 0, 'and nothing reached the broker');
  ok(g.stats.dataGateBlocked === 1 && g.stats.refusedAtSend === 1,
    'the refusal is counted both as a gate block and as a send refusal');
  ok(g.stats.dataGateWouldBlock === 0,
    'and NOT as a would-block — "it blocked" and "it would have blocked" are different facts');
}

/* ── §3 — an allowing gate changes nothing ───────────────────────────────────*/
console.log('\n  §3 — a healthy feed');
{
  const { g, sent } = build({ dataGate: gate(ALLOW), armed: true });
  const d = g.requestApproval(INTENT(), HEALTHY());
  await g.placeOrder(order(d.approval));
  ok(sent.length === 1, 'an armed gate that allows lets the order through');
  ok(g.stats.dataGateBlocked === 0 && g.stats.dataGateWouldBlock === 0, 'and moves no counter');
}

/* ── §4 — EXITS ARE NEVER BLOCKED, even armed ────────────────────────────────*/
console.log('\n  §4 — the exemption');
{
  const { g, sent } = build({ dataGate: gate(REFUSE), armed: true });
  const a = g.approveReducing({ instrument: 'NIFTY', strike: 24300, optionType: 'CE', side: 'SELL', requestedLots: 2 });
  await g.placeOrder({ instrument: 'NIFTY', strike: 24300, optionType: 'CE', side: 'SELL', lots: 2, approval: a.approval || a });
  ok(sent.length === 1,
    'a REDUCING order passes an armed, refusing gate — an outage is exactly when an exit is most needed, '
    + 'and refusing it keeps the risk on the book while adding no safety');
  ok(g.stats.dataGateBlocked === 0, 'and it is not counted as blocked, because it was not');
  ok(g.lastDataGate && g.lastDataGate.reducing === true,
    'the verdict records that this order was reducing, so the exemption is visible in the trail rather than inferred');
}

/* ── §5 — a gate that throws has not approved anything ───────────────────────*/
console.log('\n  §5 — the gate itself fails');
{
  const { g, sent } = build({ dataGate: { checkInstrument: () => { throw new Error('dq exploded'); } }, armed: true });
  const d = g.requestApproval(INTENT(), HEALTHY());
  const err = await throwsWith(() => g.placeOrder(order(d.approval)), 'RISK_DATA_GATE',
    'a THROWING gate blocks when armed — it has not approved anything');
  ok(err && /GATE_ERROR/.test(err.message), 'and the reason names the failure rather than the feed');
  ok(sent.length === 0, 'nothing reached the broker');
  ok(g.stats.dataGateUneval === 1,
    'it is counted as UNEVALUABLE, not as a feed outage — "the gate broke" and "the feed is down" are different');
}
{
  const { g, sent } = build({ dataGate: { checkInstrument: () => { throw new Error('dq exploded'); } }, armed: false });
  const d = g.requestApproval(INTENT(), HEALTHY());
  await g.placeOrder(order(d.approval));
  ok(sent.length === 1 && g.stats.dataGateUneval === 1,
    'unarmed, a throwing gate is counted and the order proceeds — the same trade-off as everything else here');
}

/* ── §6 — the check runs at SEND, not at approval ────────────────────────────
 *
 * The gap between approval and send is where a feed goes stale on an order that
 * was fine when it was approved. The kill switch is re-checked at send for the
 * same reason, and its comment says so. */
console.log('\n  §6 — when it is asked');
{
  let answer = ALLOW;
  const { g, sent } = build({ dataGate: gate(() => answer), armed: true });
  const d = g.requestApproval(INTENT(), HEALTHY());
  ok(d.approved === true, 'approved while the feed was healthy');
  answer = REFUSE;                       // the feed dies between approval and send
  await throwsWith(() => g.placeOrder(order(d.approval)), 'RISK_DATA_GATE',
    'and refused at SEND, because the feed died in between — an approval is about the moment it was issued');
  ok(sent.length === 0, 'nothing reached the broker');
}

/* ── §7 — the wiring is present in server.js ─────────────────────────────────
 *
 * §0-§6 prove the guard's behaviour. This proves the guard is actually GIVEN a
 * gate in the running system — the exact thing that was missing, and that no
 * behavioural test of the module could have caught. */
console.log('\n  §7 — the wiring');
{
  const fs = require('fs');
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  ok(/guardedBroker\.dataGate\s*=\s*dataGate/.test(src),
    'server.js hands the data gate to the guarded broker');
  ok(/dataConsumers:\s*\{\s*riskGuard:\s*guardedBroker\.dataGate\s*\}/.test(src),
    'and names the guard — not the five engines — as the attestation\'s data consumer');
}

console.log(`\n${pass} assertions passed`);

})().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
