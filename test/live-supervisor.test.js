/* test/live-supervisor.test.js
 *
 * The supervisor's whole value is that it refuses to say "safe" when it means
 * "I could not tell". Most of these tests exist to make that refusal expensive
 * to remove.
 *
 * @test:unit      supervise/assessPath/readFlag/trail/diff, all with injected deps
 * @test:failure   unreadable flags, a throwing kill switch, a corrupt baseline,
 *                 a failing capability lookup, a kill switch that refuses to trip
 * @test:boundary  one-key vs two-key paths, inverted flags, partial coverage
 * @test:regression the default baseline path and the deferred first check are
 *                 pinned because BOOTING the server, not a test, found both
 * @test:security  no credential value may appear in the serialised report
 *
 * NOT claimed: characterization (new module), performance, memory-leak, rollback.
 */
'use strict';

const assert = require('assert');
const {
  supervise, LiveSupervisor, VERDICT, PATHS, TRIGGERS,
  readFlag, readPermission, assessPath, headline, fingerprint, diffFingerprints,
} = require('../live-supervisor');

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; }
  else { fail++; console.error('  FAIL: ' + msg); }
}
function eq(a, b, msg) { ok(a === b, `${msg} — expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }

/* A fully disarmed environment: what .env actually looks like today. */
const DISARMED = {
  TRADE_MODE: 'paper',
  LIVE_CONNECTOR: 'upstox',
  // ALLOW_LIVE unset
  // STOCK_* all unset
  AMIBROKER_AUTO_TRADE: 'true',
  // AMIBROKER_ALLOW_LIVE unset
};

const refuses = () => 'refuses';
/* The limit ladder's key 1 lives in execution-config, not the environment.
   Supplying a reader here keeps the other assertions about the OTHER paths. */
const paperCfg = () => true;      // EXEC_PAPER_MODE = true  → paper
const liveCfg  = () => false;     // EXEC_PAPER_MODE = false → live-capable
const capable = () => 'live-capable';

/* ── 1. flags ─────────────────────────────────────────────────────────────── */
console.log('\n1. reading a flag');
{
  eq(readFlag({}, 'X', 'live').state, 'unset', 'absent is unset');
  eq(readFlag({ X: '' }, 'X', 'live').state, 'unset', 'empty string is unset, not a value');
  eq(readFlag({ X: '   ' }, 'X', 'live').state, 'unset', 'whitespace is unset');
  eq(readFlag({ X: 'live' }, 'X', 'live').state, 'live', 'exact match is live');
  eq(readFlag({ X: 'LIVE' }, 'X', 'live').state, 'live', 'case does not matter');
  eq(readFlag({ X: 'paper' }, 'X', 'live').state, 'safe', 'paper is safe');
  eq(readFlag({ X: 'banana' }, 'X', 'live').state, 'unrecognised',
    'a value nobody parses is UNRECOGNISED, not safe');
  eq(readPermission({ X: 'true' }, 'X').state, 'live', 'permission is live only on true');
  eq(readPermission({ X: 'yes' }, 'X').state, 'unrecognised',
    '"yes" is not true — it is a configuration error and must be visible as one');
  eq(readFlag({}, null, 'live').state, 'not-applicable', 'a path with no such key');
}

/* ── 2. the whole estate, as it stands today ──────────────────────────────── */
console.log('\n2. the estate today');
{
  const r = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg });
  eq(r.verdict, VERDICT.DISARMED, 'the real .env is fully disarmed');
  eq(r.paths.length, 7, 'seven live paths are declared');
  ok(r.paths.every((p) => p.armed === false), 'every path is affirmatively false, not null');
  eq(r.unknowns.length > 0, true, 'guards not supplied, so there ARE unknowns listed');
}

/* ── 3. THE CORE RULE: unknown is never merged into safe ──────────────────── */
console.log('\n3. unknown never becomes disarmed');
{
  const env = { ...DISARMED, STOCK_TRADE_MODE: 'banana' };
  const r = supervise({ env, capabilityOf: refuses, configOf: paperCfg });
  eq(r.verdict, VERDICT.UNKNOWN, 'one unreadable flag makes the WHOLE verdict unknown');
  const stock = r.paths.find((p) => p.id === 'stock-equity');
  eq(stock.armed, null, 'the path itself is null, not false');
  ok(r.unknowns.some((u) => /stock-equity/.test(u)), 'the unknown is named, not just counted');

  // three readable disarmed paths must not average the unknown away
  const others = r.paths.filter((p) => p.id !== 'stock-equity');
  ok(others.every((p) => p.armed === false), 'the other six are still false');
  ok(r.verdict !== VERDICT.DISARMED, 'SIX SAFE PATHS DO NOT OUTVOTE ONE UNKNOWN');
}
{
  /* An unrecognised key 2 makes THAT path undetermined. The headline is ARMED
     anyway, and not because the unknown was averaged away: TRADE_MODE=live
     arms the three ONE-KEY paths outright, and ARMED outranks UNKNOWN. */
  const env = { ...DISARMED, TRADE_MODE: 'live', ALLOW_LIVE: 'sure' };
  const r = supervise({ env, capabilityOf: refuses, configOf: paperCfg });
  const idx = r.paths.find((p) => p.id === 'options-index');
  eq(idx.armed, null, 'an unrecognised permission value makes that path undetermined, not withheld');
  eq(r.verdict, VERDICT.UNKNOWN,
    'and the headline is UNKNOWN — now that every path reads ALLOW_LIVE, a bad value makes them all undetermined');
  ok(r.unknowns.some((u) => /options-index/.test(u)), 'the undetermined path is still named');
  ok(r.unknowns.some((u) => /tradingview-webhook/.test(u)),
    'including the paths whose second key is enforced centrally — they read the same flag');
}

/* ── 4. armed outranks unknown ────────────────────────────────────────────── */
console.log('\n4. precedence');
{
  const env = {
    ...DISARMED,
    TRADE_MODE: 'live', ALLOW_LIVE: 'true',
    STOCK_TRADE_MODE: 'banana',
  };
  const r = supervise({ env, capabilityOf: refuses, configOf: paperCfg });
  eq(r.verdict, VERDICT.ARMED, 'a real armed path outranks an undetermined one');
  ok(/options-index/.test(r.reason), 'the reason names which path is armed');
  ok(r.unknowns.some((u) => /stock-equity/.test(u)),
    'and the unknown is STILL reported, not dropped because something worse was found');
}

/* ── 5. two keys, and the credential barrier ──────────────────────────────── */
console.log('\n5. two keys and credentials');
{
  /* ═══ THE FINDING THIS SUITE EXISTS FOR, AND ITS FIX ═══
     "One key gives you PAPER, not live" is written in execution-engine.js and
     it was true THERE and nowhere else. Three paths — the AmiBroker order
     route, the manual trade route and the TradingView webhook — checked
     `TRADE_MODE === 'live'` and nothing more. Measured at the time: with
     TRADE_MODE=live and nothing else set, the verdict was

         ARMED — armed: amibroker-order-route, manual-trade-route,
                        tradingview-webhook

     KEY 2 now lives in place-guarded.js, the one function six of the seven
     paths pass through, so the estate is on two keys everywhere. This test
     pins the fixed state AND the way it is enforced, because a path rewired
     around the chokepoint would lose its second key without a word. */
  const one = supervise({ env: { ...DISARMED, TRADE_MODE: 'live' }, capabilityOf: refuses, configOf: paperCfg });

  eq(one.verdict, VERDICT.DISARMED, 'TRADE_MODE=live ALONE now arms nothing');
  ok(one.paths.every((p) => p.keys.count === 2), 'every path has two keys');

  const central = one.paths.filter((p) => p.keys.permission.enforcedAt === 'place-guarded.js');
  eq(central.length, 3, 'and three of them get key 2 from the chokepoint rather than their own code');
  ok(central.every((p) => p.armed === false), 'all three are withheld by it');
  ok(central.every((p) => p.notes.some((n) => /ENFORCED CENTRALLY/.test(n))),
    'each says so on every report — a control that lives elsewhere must be findable');
  ok(central.every((p) => p.notes.some((n) => /rewired around the chokepoint/.test(n))),
    'and names how the protection could be lost again');

  const p = one.paths.find((x) => x.id === 'options-index');
  eq(p.armed, false, 'the options engine is withheld too');
  ok(/ALLOW_LIVE/.test(p.reason), 'and the refusal names WHICH key was missing');
  eq(p.keys.permission.enforcedAt, 'call site', 'it checks its own second key, at the call site');

  const tv = one.paths.find((x) => x.id === 'tradingview-webhook');
  ok(tv.notes.some((n) => /UNAUTHENTICATED/.test(n)),
    'the webhook still records that its callers cannot be enumerated from source — the second key '
    + 'reduced the exposure, it did not make the route trusted');
}
{
  const env = { ...DISARMED, STOCK_TRADE_MODE: 'live', STOCK_ALLOW_LIVE: 'true' };
  const r = supervise({ env, capabilityOf: capable, configOf: paperCfg });
  const s = r.paths.find((p) => p.id === 'stock-equity');
  eq(s.armed, false, 'both keys live but no credentials — still disarmed');
  ok(/STOCK_DHAN_CLIENT_ID/.test(s.reason), 'the missing credential is named');
  ok(s.notes.some((n) => /credential it does not hold is a barrier/.test(n)),
    'the reason the credential barrier matters is carried with the finding');
}
{
  const env = {
    ...DISARMED,
    STOCK_TRADE_MODE: 'live', STOCK_ALLOW_LIVE: 'true',
    STOCK_DHAN_CLIENT_ID: 'x', STOCK_DHAN_ACCESS_TOKEN: 'y',
  };
  const r = supervise({ env, capabilityOf: capable, configOf: paperCfg });
  eq(r.verdict, VERDICT.ARMED, 'two keys plus its own credentials arms the stock bot');
}

/* ── 6. no credential VALUE ever leaves the report ────────────────────────── */
console.log('\n6. the report never carries a secret');
{
  const secret = 'sk-ThisMustNeverAppearAnywhere-9911';
  const env = {
    ...DISARMED,
    STOCK_TRADE_MODE: 'live', STOCK_ALLOW_LIVE: 'true',
    STOCK_DHAN_CLIENT_ID: 'client-123456', STOCK_DHAN_ACCESS_TOKEN: secret,
  };
  const r = supervise({ env, capabilityOf: capable, configOf: paperCfg });
  const blob = JSON.stringify(r);
  ok(!blob.includes(secret), 'the token value is absent from the serialised report');
  ok(!blob.includes('client-123456'), 'so is the client id');
  const cred = r.paths.find((p) => p.id === 'stock-equity')
    .credentials.find((c) => c.var === 'STOCK_DHAN_ACCESS_TOKEN');
  eq(cred.present, true, 'presence is reported');
  eq(cred.length, secret.length, 'length is reported — enough to spot a truncated paste');
}

/* ── 7. declared capability is never presented as evidence ────────────────── */
console.log('\n7. declared and probed are separate fields');
{
  const r = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg });
  const p = r.paths[0];
  eq(p.capabilityDeclared, 'refuses', 'the declaration is recorded');
  eq(p.capabilityProbed, null, 'and the probe is null until something actually probes');
  ok(!('capability' in p), 'there is no single merged `capability` field to misread');
}
{
  // a capability lookup that throws must not be read as "no capability"
  const r = supervise({ env: DISARMED, capabilityOf: () => { throw new Error('boom'); }, configOf: paperCfg });
  eq(r.paths[0].capabilityDeclared, 'unknown', 'a failed lookup is unknown, not none');
  ok(r.paths[0].notes.some((n) => /capability lookup failed/.test(n)), 'and it says so');
}
{
  // capability must NOT change the armed verdict in either direction
  const armedEnv = { ...DISARMED, TRADE_MODE: 'live', ALLOW_LIVE: 'true' };
  const a = supervise({ env: armedEnv, capabilityOf: refuses, configOf: paperCfg });
  eq(a.verdict, VERDICT.ARMED,
    'a path is ARMED even when its connector refuses — the day the connector works, nothing else must change');
}

/* ── 8. guards ────────────────────────────────────────────────────────────── */
console.log('\n8. guards, and whether anyone reads them');
{
  const ks = {
    status: () => ({ tripped: true, action: 'FLATTEN' }),
    blocksNewEntries: () => true,
    requiresFlatten: () => true,
  };
  const r = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg, killSwitch: ks });
  eq(r.guards.killSwitch.state, 'TRIPPED', 'a tripped switch reports tripped');
  eq(r.guards.killSwitch.flattenConsumedBy, null, 'nothing consumes requiresFlatten()');
  ok(/positions will NOT be flattened/.test(r.guards.killSwitch.caveat),
    'so the report says the flatten will not happen, instead of showing a reassuring TRIPPED');
}
{
  const ks = { status: () => { throw new Error('unreadable'); } };
  const r = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg, killSwitch: ks });
  eq(r.guards.killSwitch.state, 'UNKNOWN', 'a kill switch that cannot be read is UNKNOWN');
  ok(!r.guards.killSwitch.tripped, 'and is never reported as not-tripped');
}
{
  const r = supervise({
    env: DISARMED, capabilityOf: refuses, configOf: paperCfg,
    reconciliation: { verdict: 'MISMATCH', blocking: true },
  });
  eq(r.guards.reconciliation.blocking, true, 'blocking is surfaced');
  ok(/nothing is actually halted/.test(r.guards.reconciliation.caveat),
    'and the report states that blocking:true halts nothing today');
}
{
  const r = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg, reconciliation: null });
  eq(r.guards.reconciliation.state, 'UNKNOWN', 'reconciliation that never ran is UNKNOWN, not AGREED');
}
{
  const r = supervise({ env: { ...DISARMED, RISK_KILL_AUTO_ENFORCE: 'true' }, capabilityOf: refuses, configOf: paperCfg,
    killSwitch: { status: () => ({ tripped: false }), blocksNewEntries: () => false, requiresFlatten: () => false } });
  eq(r.guards.killSwitch.autoEnforce, true, 'auto-enforce is read');
  ok(!r.guards.killSwitch.caveat, 'and when it is on there is no caveat about it');
}

/* ── 9. drift ─────────────────────────────────────────────────────────────── */
console.log('\n9. drift');
{
  const a = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg });
  const b = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg, baseline: a.fingerprint });
  eq(b.drift.state, 'UNCHANGED', 'an identical estate does not drift');
  eq(b.drift.changes.length, 0, 'and reports no changes');
}
{
  const a = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg });
  const later = supervise({
    env: { ...DISARMED, TRADE_MODE: 'live', ALLOW_LIVE: 'true' },
    capabilityOf: refuses, configOf: paperCfg, baseline: a.fingerprint,
  });
  eq(later.drift.state, 'DRIFTED', 'flipping both keys is drift');
  eq(later.verdict, VERDICT.ARMED, 'and the verdict is still reported independently of the drift');
  ok(later.drift.changes.some((c) => c.field === 'key1' && c.to === 'live'),
    'the specific field that changed is named');
  ok(later.drift.changes.some((c) => c.field === 'key2'), 'both keys are reported, not just the first');
}
{
  const a = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg });
  const r = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg });
  eq(r.drift.state, 'NO_BASELINE', 'with no baseline, drift is NO_BASELINE — never UNCHANGED');
  ok(a.fingerprint.length === 7, 'a fingerprint covers every path');
}
{
  // a changed connector is drift even when both keys stay put
  const a = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg });
  const b = supervise({ env: { ...DISARMED, LIVE_CONNECTOR: 'dhan' }, capabilityOf: capable, configOf: paperCfg, baseline: a.fingerprint });
  eq(b.drift.state, 'DRIFTED', 'swapping the connector is drift');
  ok(b.drift.changes.some((c) => c.field === 'connector'), 'the connector change is named');
  ok(b.drift.changes.some((c) => c.field === 'capabilityDeclared' && c.to === 'live-capable'),
    'a connector that BECAME able to place orders is the single most important drift there is');
}

/* ── 10. the ratchet: four paths, no more, no fewer ───────────────────────── */
console.log('\n10. the path count is a ratchet');
{
  eq(PATHS.length, 7, 'SEVEN live paths. The first count said four and named a config read as an order call site');
  const ids = PATHS.map((p) => p.id).sort();
  assert.deepStrictEqual(ids, ['amibroker-order-route', 'limit-order-ladder', 'manual-trade-route',
    'options-afternoon', 'options-index', 'stock-equity', 'tradingview-webhook']);
  pass++;
  ok(PATHS.every((p) => p.marker), 'every path carries a greppable marker — a line number goes stale, a marker does not');
  eq(TRIGGERS.length, 1, 'and the AmiBroker SIGNAL route is declared as a TRIGGER, not double-counted as a path');
  eq(TRIGGERS[0].into, 'options-index', 'because its order leaves through the options engine');
  ok(PATHS.every((p) => /\.js:\d+$/.test(p.callSite)),
    'every declared path names a real file:line so the claim can be checked');
}

/* ── 11. the watcher alerts on transitions, not on states ─────────────────── */
console.log('\n11. the watcher');
{
  const alerts = [];
  let env = { ...DISARMED };
  const sup = new LiveSupervisor({
    env: {}, capabilityOf: refuses, configOf: paperCfg, baseline: null,
    onAlert: (a) => alerts.push(a),
  });
  // drive it manually with changing env
  sup.opts.env = env;
  sup.check();
  eq(alerts.length, 1, 'the first observation is an alert — there was no prior state');
  sup.check();
  eq(alerts.length, 1, 'an unchanged state raises NOTHING — an alert that fires every tick gets muted');
  sup.opts.env = { ...DISARMED, TRADE_MODE: 'live', ALLOW_LIVE: 'true' };
  sup.check();
  eq(alerts.length, 2, 'a transition raises exactly one alert');
  eq(alerts[1].from, VERDICT.DISARMED, 'the alert carries where it came from');
  eq(alerts[1].to, VERDICT.ARMED, 'and where it went');
}

/* ── 12. enforcement can only reduce risk ─────────────────────────────────── */
console.log('\n12. the supervisor may reduce risk and nothing else');
{
  const trips = [];
  const ks = { trip: (x) => trips.push(x), status: () => ({ tripped: false }),
    blocksNewEntries: () => false, requiresFlatten: () => false };
  const base = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg }).fingerprint;

  const off = new LiveSupervisor({
    env: { ...DISARMED, TRADE_MODE: 'live', ALLOW_LIVE: 'true' },
    capabilityOf: refuses, baseline: base, killSwitch: ks,
  });
  off.check();
  eq(trips.length, 0, 'enforce defaults to OFF — the supervisor observes unless told otherwise');

  const on = new LiveSupervisor({
    env: { ...DISARMED, TRADE_MODE: 'live', ALLOW_LIVE: 'true' },
    capabilityOf: refuses, configOf: paperCfg, baseline: base, killSwitch: ks, enforce: true,
  });
  on.check();
  eq(trips.length, 1, 'with enforce on, unrecorded drift into ARMED trips the kill switch');
  eq(trips[0].by, 'live-supervisor', 'the trip is attributed');
  ok(/LIVE_SUPERVISOR_DRIFT/.test(trips[0].reason), 'and carries a machine-readable reason');
}
{
  // UNKNOWN must escalate too — refusing to act on "I cannot tell" is how a
  // supervisor becomes decoration.
  const trips = [];
  const ks = { trip: (x) => trips.push(x) };
  const base = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg }).fingerprint;
  const on = new LiveSupervisor({
    env: { ...DISARMED, STOCK_TRADE_MODE: 'banana' },
    capabilityOf: refuses, baseline: base, killSwitch: ks, enforce: true,
  });
  const r = on.check();
  eq(r.verdict, VERDICT.UNKNOWN, 'the state is undetermined');
  eq(trips.length, 1, 'and an undetermined state with drift trips the switch too');
}
{
  // the API surface itself must not offer a way to arm anything
  const r = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg });
  ok(r.supervisorCannot.some((s) => /ALLOW_LIVE/.test(s)), 'the report states it cannot set ALLOW_LIVE');
  ok(r.supervisorCannot.some((s) => /place, modify or cancel an order/.test(s)),
    'and that it cannot touch an order');
  const mod = require('../live-supervisor');
  const names = Object.keys(mod).join(' ');
  ok(!/placeOrder|setTradeMode|setAllowLive|arm\b/.test(names),
    'the module exports NOTHING that could arm or trade');
}
{
  // a kill switch that throws must not take the supervisor down with it
  const ks = { trip: () => { throw new Error('kill switch unavailable'); } };
  const base = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg }).fingerprint;
  const on = new LiveSupervisor({
    env: { ...DISARMED, TRADE_MODE: 'live', ALLOW_LIVE: 'true' },
    capabilityOf: refuses, baseline: base, killSwitch: ks, enforce: true,
  });
  let threw = false;
  try { on.check(); } catch (e) { threw = true; }
  eq(threw, false, 'a supervisor that crashes the process it watches is not a supervisor');
}

/* ── 13. diff edge cases ──────────────────────────────────────────────────── */
console.log('\n13. diff edges');
{
  const prev = [{ id: 'a', key1: 'safe' }];
  const next = [{ id: 'a', key1: 'safe' }, { id: 'b', key1: 'live' }];
  const d = diffFingerprints(prev, next);
  ok(d.some((c) => c.id === 'b' && /new path appeared/.test(c.to)),
    'a live path that did not exist before is drift');
  const d2 = diffFingerprints(next, prev);
  ok(d2.some((c) => c.id === 'b' && /path disappeared/.test(c.to)),
    'and a path that vanished is drift too — it may have been renamed, not removed');
}

/* ── 14. the default path — the line the injected tests could not reach ─────
   Everything above injects, so nothing above ever called loadBaseline() or
   recordBaseline() with their DEFAULT arguments. Booting the server did, and it
   threw immediately: dataPath() refuses a call with no override variable name.
   A test that cannot reach a line cannot defend it, so these reach it. */
console.log('\n14. the default baseline path');
{
  const os = require('os'), fsx = require('fs'), pth = require('path');
  const { loadBaseline, recordBaseline, BASELINE_ENV } = require('../live-supervisor');
  const tmp = fsx.mkdtempSync(pth.join(os.tmpdir(), 'livesup-'));
  const file = pth.join(tmp, 'baseline.json');
  const prev = process.env[BASELINE_ENV];
  process.env[BASELINE_ENV] = file;
  try {
    let threw = null;
    try { loadBaseline(); } catch (e) { threw = e; }
    ok(threw === null, 'loadBaseline() with its DEFAULT path does not throw — ' + (threw && threw.message));
    eq(loadBaseline().state, 'ABSENT', 'a baseline that was never written is ABSENT, not empty');

    const r = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg });
    let threw2 = null;
    try { recordBaseline(r, { by: 'test' }); } catch (e) { threw2 = e; }
    ok(threw2 === null, 'recordBaseline() with its DEFAULT path does not throw — ' + (threw2 && threw2.message));

    const back = loadBaseline();
    eq(back.state, 'PRESENT', 'and it reads back');
    eq(back.by, 'test', 'carrying who recorded it');
    eq(back.fingerprint.length, 7, 'and all seven paths');

    fsx.writeFileSync(file, '{ not json');
    const bad = loadBaseline();
    ok(bad.state === 'UNREADABLE' || bad.state === 'ABSENT',
      'a corrupt baseline is UNREADABLE or ABSENT — never silently "nothing has changed"');
    ok(bad.fingerprint === null, 'and yields no fingerprint to compare against');
  } finally {
    if (prev === undefined) delete process.env[BASELINE_ENV]; else process.env[BASELINE_ENV] = prev;
    try { fsx.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
}

/* ── 15. reconciliation is re-read every tick ────────────────────────
   It was passed as a VALUE at construction, when reconciliation has never run,
   so the watcher reported "not supplied" for the life of the process. */
console.log('\n15. reconciliation is re-read every tick');
{
  let calls = 0;
  const states = [null, { verdict: 'AGREED', blocking: false }];
  const sup = new LiveSupervisor({
    env: DISARMED, capabilityOf: refuses, configOf: paperCfg, baseline: null,
    reconciliation: () => states[Math.min(calls++, 1)],
  });
  const a = sup.check();
  const b = sup.check();
  eq(a.guards.reconciliation.state, 'UNKNOWN', 'first tick: reconciliation has not run');
  eq(b.guards.reconciliation.state, 'AGREED', 'second tick: it has, and the watcher sees it');
  ok(calls >= 2, 'the getter is called once per check, not once per process');
}

/* ── 16. the watcher wakes on drift alone ────────────────────────────
   Capability deliberately does not feed `armed`, so a connector that BECOMES
   live-capable leaves the verdict unchanged. Alerting on verdict alone would
   have stayed silent through the single event this agent exists for. */
console.log('\n16. the watcher wakes on drift alone');
{
  const alerts = [];
  const base = supervise({ env: DISARMED, capabilityOf: refuses, configOf: paperCfg }).fingerprint;
  let cap = refuses;
  const sup = new LiveSupervisor({
    env: DISARMED, capabilityOf: (n) => cap(n), configOf: paperCfg, baseline: base,
    onAlert: (a) => alerts.push(a),
  });
  sup.check();
  const afterFirst = alerts.length;
  cap = capable;                       // the connector starts working
  const r = sup.check();
  eq(r.verdict, VERDICT.DISARMED, 'the verdict has NOT changed — every key is still withheld');
  eq(r.drift.state, 'DRIFTED', 'but the estate drifted');
  ok(alerts.length > afterFirst, 'and the watcher raised an alert anyway');
  eq(alerts[alerts.length - 1].trigger, 'drift', 'the alert says it was drift, not a verdict change');
  ok(alerts[alerts.length - 1].drift.some((c) => c.field === 'capabilityDeclared' && c.to === 'live-capable'),
    'and names the connector that became able to place orders');
}

/* ── 17. start() must not observe during module load ──────────────────
   Booting the server threw `ReferenceError: Cannot access 'reconciliation'
   before initialization`: the watcher is constructed part-way down server.js
   and its getter closes over a const declared thousands of lines later. A
   synchronous first check runs inside that temporal dead zone. */
console.log('\n17. the first check is deferred');
{
  let checks = 0;
  const sup = new LiveSupervisor({
    env: DISARMED, capabilityOf: refuses, configOf: paperCfg, baseline: null,
    intervalMs: 3600000,
    reconciliation: () => { checks++; return null; },
  });
  sup.start();
  eq(checks, 0, 'start() does NOT observe synchronously — the module around it may be half-built');
  eq(sup.last(), null, 'and there is no report yet');
  setImmediate(() => {
    ok(checks >= 1, 'the first observation lands on the next tick');
    ok(sup.last() !== null, 'and a report exists then');
    sup.stop();
    console.log(`\n${pass} passed, ${fail} failed`);
    if (fail) process.exit(1);
  });
}
