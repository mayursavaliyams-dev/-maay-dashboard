/* ═══════════════════════════════════════════════════════════════════════════
   live-supervisor — the agent that answers one question, continuously:

       "Is any part of this estate able to send a real order right now,
        and is that the state the operator intends?"

   WHY THIS FILE EXISTS

   SEVEN places in this estate can put an order on the wire. They do not share
   controls, they read five different flag names, and THREE of them are gated by
   a single flag rather than the two-key model the other four use. One of the
   seven — the stock bot — holds the only connector whose placeOrder is actually
   implemented against a broker that answers.

   Nothing watched all seven at once. The arming state is spread across nine
   environment variables, one config module, two credential pairs, a kill-switch
   file and a connector's source text. An operator who wants to know "am I live?"
   had to assemble that by hand, and the census on 2026-07-31 is what happens
   when nobody does.

   (An earlier version of this file said FOUR, and named a config read as an
   order call site. The table below records what corrected it.)

   THREE RULES THIS FILE OBEYS

   1. UNKNOWN IS NEVER MERGED INTO SAFE.
      A path whose arming cannot be determined reports UNKNOWN. It does not
      report DISARMED. `Number(null) === 0` is the same mistake in a different
      costume: an absent answer that arithmetic turns into a reassuring one.

   2. DECLARED CAPABILITY AND PROBED CAPABILITY ARE SEPARATE FIELDS.
      `connector-select.orderCapability()` reads a function's SOURCE TEXT. It
      grades a connector that throws 'SmartAPI session expired' as live-capable
      (measured, docs/130 §F2). That is a declaration, not evidence. When a real
      probe has been run its result is recorded beside the declaration and the
      two are never collapsed into one word.

   3. THIS AGENT MAY REDUCE RISK. IT MAY NEVER ADD ANY.
      It can trip the kill switch. It cannot set a trade mode, cannot set
      ALLOW_LIVE, cannot place, modify or cancel an order, and holds no broker
      handle capable of doing so. An agent that supervises live trading and can
      also start it is not a supervisor.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const { dataPath } = require('./data-paths');
const { writeJsonSync, readJsonSync } = require('./safe-write');

/* ── THE LIVE PATHS, declared once ───────────────────────────────────────────
   CORRECTED 2026-09-11. The first version of this table said four, and named
   `amibroker-bridge.js:27` as an order call site. Line 27 is `this.allowLive =
   ...` — a config read. The bridge calls no broker there at all.

   Re-derived by grepping every `placeGuarded({` and every `.broker|.live
   .placeOrder(` in production code. SEVEN places can put an order on the wire:

     execution-engine.js:617 / :804      afternoon-engine.js:604 / :799
     limit-order-engine.js:410           stock/stock-engine.js:440 / :561
     amibroker-bridge.js:634             server.js  (MANUAL)
     server.js  (TV_WEBHOOK)

   WHAT THIS TABLE FOUND, AND WHAT WAS DONE ABOUT IT.
   Three of these — amibroker-bridge.js:634, the MANUAL route and the
   TradingView webhook — checked `TRADE_MODE === 'live'` and nothing else.
   Neither place-guarded.js nor risk-guard.js enforced ALLOW_LIVE, so ONE
   variable armed three paths, one of them an unauthenticated external webhook.

   The fix was not to patch three call sites; that is how the gap appeared in
   the first place, each new path having to REMEMBER the second key. KEY 2 is
   now evaluated inside place-guarded.js, the one function six of these seven
   pass through. `permissionEnforcedAt` records which paths get their second key
   centrally rather than at the call site — because a control that lives
   somewhere else is still a control, and a reader must be able to find it.

   Orders carrying `reducesExposure: true` skip key 2 deliberately: an exit that
   needs a permission is a position that cannot be closed during the incident
   that made closing necessary.

   `marker` is a greppable string that survives edits; `callSite` is a line
   number as of the date above and will drift as files change. When the two
   disagree, the marker is right.

   Adding an eighth path means adding it HERE. The count is a ratchet in
   test/live-supervisor.test.js, not a comment. */
const PATHS = [
  {
    id: 'options-index',
    name: 'Options index engines (NIFTY + SENSEX directional)',
    callSite: 'execution-engine.js:617',
    marker: "strategy: 'ORB'",
    capabilityVar: 'TRADE_MODE',
    capabilityLiveValue: 'live',
    permissionVar: 'ALLOW_LIVE',
    credentialVars: [],
    connectorVar: 'LIVE_CONNECTOR',
    note: 'Entry goes through placeGuarded; the exit at :804 calls the guarded broker directly and carries a reducing approval.',
  },
  {
    id: 'options-afternoon',
    name: 'Afternoon engines',
    callSite: 'afternoon-engine.js:604',
    marker: "strategy: 'AFTERNOON'",
    capabilityVar: 'TRADE_MODE',
    capabilityLiveValue: 'live',
    permissionVar: 'ALLOW_LIVE',
    credentialVars: [],
    connectorVar: 'LIVE_CONNECTOR',
  },
  {
    id: 'limit-order-ladder',
    name: 'Limit-order ladder',
    callSite: 'limit-order-engine.js:410',
    marker: 'orderType: "LIMIT" (child order)',
    /* NOT an environment variable. `isPaper` comes from execution-config.js:42
       (default true), which merges an overrides file. Reading process.env here
       would report "unset" for a value that is actually set elsewhere — the
       exact false reassurance this module exists to prevent. So it is read
       through an injected getter, and UNKNOWN without one. */
    capabilitySource: 'config',
    capabilityVar: 'EXEC_PAPER_MODE',
    capabilityLiveValue: 'false',
    permissionVar: 'ALLOW_LIVE',
    credentialVars: [],
    connectorVar: 'LIVE_CONNECTOR',
  },
  {
    id: 'stock-equity',
    name: 'Stock bot (equity, Dhan) — separate deployable',
    callSite: 'stock/stock-engine.js:440',
    marker: "productType:     'INTRADAY'",
    capabilityVar: 'STOCK_TRADE_MODE',
    capabilityLiveValue: 'live',
    permissionVar: 'STOCK_ALLOW_LIVE',
    credentialVars: ['STOCK_DHAN_CLIENT_ID', 'STOCK_DHAN_ACCESS_TOKEN'],
    connectorVar: null,
    note: 'The only path whose connector implements placeOrder against a broker that answers. Uses its own raw connector, not the guarded one.',
  },
  {
    id: 'amibroker-order-route',
    name: 'AmiBroker POST /api/amibroker/order',
    callSite: 'amibroker-bridge.js:634',
    marker: "strategy: 'AMIBROKER'",
    capabilityVar: 'TRADE_MODE',
    capabilityLiveValue: 'live',
    permissionVar: 'AMIBROKER_ALLOW_LIVE',      // passed as intent.liveFlag to the chokepoint
    permissionEnforcedAt: 'place-guarded.js',   // centrally, not at the call site
    credentialVars: [],
    connectorVar: 'LIVE_CONNECTOR',
    note: 'The route itself checks only deps.getTradeMode() === "live". Its second key is enforced centrally in place-guarded.js, which it goes through.',
  },
  {
    id: 'manual-trade-route',
    name: 'Manual trade route (server.js)',
    callSite: 'server.js:2703',
    marker: "strategy: 'MANUAL'",
    capabilityVar: 'TRADE_MODE',
    capabilityLiveValue: 'live',
    permissionVar: 'ALLOW_LIVE',
    permissionEnforcedAt: 'place-guarded.js',   // centrally, not at the call site
    credentialVars: [],
    connectorVar: 'LIVE_CONNECTOR',
    note: 'A human pressing a button is still a trade. The route checks only TRADE_MODE; the second key comes from the chokepoint.',
  },
  {
    id: 'tradingview-webhook',
    name: 'TradingView webhook (server.js)',
    callSite: 'server.js:11628',
    marker: "strategy: 'TV_WEBHOOK'",
    capabilityVar: 'TRADE_MODE',
    capabilityLiveValue: 'live',
    permissionVar: 'ALLOW_LIVE',
    permissionEnforcedAt: 'place-guarded.js',   // centrally, not at the call site
    credentialVars: [],
    connectorVar: 'LIVE_CONNECTOR',
    note: 'An UNAUTHENTICATED external webhook whose callers cannot be enumerated from source. Its second key comes from the chokepoint, not from the route.',
  },
];

/* A trigger is not a path. The AmiBroker SIGNAL route (executeAmiSignal in
   server.js) does not reach a broker itself — it calls engine.forceEntry(), so
   its order leaves through options-index above. It is gated by the engine's own
   paperMode plus AMIBROKER_ALLOW_LIVE, with AMIBROKER_AUTO_TRADE deciding
   whether a signal is auto-executed at all. Listing it as a separate path would
   double-count one broker reach; omitting it entirely would hide a way to fire
   that reach. So it is declared here, as what it is. */
const TRIGGERS = [
  {
    id: 'amibroker-signal',
    into: 'options-index',
    callSite: 'server.js:4415 executeAmiSignal',
    gates: ['TRADE_MODE (via engine paperMode)', 'AMIBROKER_ALLOW_LIVE', 'AMIBROKER_AUTO_TRADE'],
  },
];

const VERDICT = {
  ARMED: 'ARMED',           // at least one path can send a real order
  DISARMED: 'DISARMED',     // every path is provably unable to
  UNKNOWN: 'UNKNOWN',       // at least one path could not be determined
};
/* There is deliberately no DRIFT verdict. An earlier draft declared one and
   never returned it — a constant naming a state that cannot occur. Drift is a
   SEPARATE axis: `report.drift`. Knowing the state changed and knowing what the
   state IS are two answers, and the operator needs both. */

const BASELINE_FILE = 'live-supervisor-baseline.json';
/* data-paths.js requires an override variable name and refuses without one: a
   call with no override IS the hardcoded path it exists to remove. Booting the
   server is what found this — the unit tests inject every path, so they never
   reach here. A test that cannot reach a line cannot defend it. */
const BASELINE_ENV = 'LIVE_SUPERVISOR_BASELINE_FILE';

/* ── Reading a flag ───────────────────────────────────────────────────────────
   An unset variable and a variable set to an unrecognised value are DIFFERENT
   findings. `AMIBROKER_ALLOW_LIVE=yes` is not false; it is a value nobody
   parses, and reporting it as "off" hides a configuration error from the one
   person who could fix it. */
function readFlag(env, name, liveValue) {
  if (!name) return { var: null, state: 'not-applicable', raw: null };
  const raw = env[name];
  if (raw === undefined || String(raw).trim() === '') {
    return { var: name, state: 'unset', raw: null };
  }
  const v = String(raw).trim().toLowerCase();
  const want = String(liveValue).trim().toLowerCase();
  if (v === want) return { var: name, state: 'live', raw: v };

  /* WHICH VALUES COUNT AS SAFE DEPENDS ON WHICH WAY THE FLAG POINTS.
     EXEC_PAPER_MODE is INVERTED: 'false' is live, so 'true' is the safe value.
     A single hardcoded safe-list got this wrong and reported EXEC_PAPER_MODE=true
     — the default, meaning paper — as `unrecognised`, which made the whole
     estate UNKNOWN. Failing towards UNKNOWN is the safe direction to be wrong
     in, but a supervisor that cries wolf on a correct configuration is one that
     gets ignored, and an ignored supervisor is not a control.

     Everything outside both lists stays UNRECOGNISED. ALLOW_LIVE='yes' is still
     a configuration error and must be visible as one, not quietly read as off. */
  const SAFE_FOR = want === 'false'
    ? ['true', '1', 'on', 'yes']                     // inverted flag
    : ['paper', 'false', '0', 'off', 'no'];          // normal flag
  if (SAFE_FOR.includes(v)) return { var: name, state: 'safe', raw: v };
  return { var: name, state: 'unrecognised', raw: v };
}

/* Key 2 is a permission flag: it is live only when explicitly true. */
function readPermission(env, name) {
  return readFlag(env, name, 'true');
}

/* ── Credentials: presence only, never a value ────────────────────────────────
   Length and set/unset. Nothing else leaves this function, because this report
   is served over HTTP and written to disk. */
function readCredentials(env, names) {
  return names.map((n) => {
    const raw = env[n];
    const present = raw !== undefined && String(raw).trim() !== '';
    return { var: n, present, length: present ? String(raw).length : 0 };
  });
}

/* ── One path ─────────────────────────────────────────────────────────────────
   armed is TRUE only when every condition is affirmatively met.
   armed is FALSE only when a condition is affirmatively NOT met.
   armed is NULL whenever a condition could not be read — and null propagates
   all the way to the headline rather than being coerced. */
function assessPath(def, env, capabilityOf, configOf) {
  const notes = [];

  /* KEY 1. Usually an environment variable. For the limit ladder it is a
     CONFIG value (execution-config.js:42) that an overrides file can set, so
     reading process.env would report "unset" for something that is on. Without
     an injected reader the answer is UNKNOWN — never "safe". */
  let key1;
  if (def.capabilitySource === 'config') {
    if (typeof configOf !== 'function') {
      key1 = { var: def.capabilityVar, state: 'unreadable', raw: null, source: 'config' };
      notes.push(`${def.capabilityVar} lives in execution-config.js, not the environment. `
        + 'No config reader was supplied, so its state is UNDETERMINED — not safe.');
    } else {
      let v;
      try { v = configOf(def.capabilityVar); }
      catch (e) {
        v = undefined;
        notes.push(`config read for ${def.capabilityVar} threw: ${e.message}`);
      }
      key1 = v === undefined
        ? { var: def.capabilityVar, state: 'unreadable', raw: null, source: 'config' }
        : { ...readFlag({ [def.capabilityVar]: String(v) }, def.capabilityVar, def.capabilityLiveValue), source: 'config' };
    }
  } else {
    key1 = readFlag(env, def.capabilityVar, def.capabilityLiveValue);
  }

  /* KEY 2. `permissionVar: null` does NOT mean "satisfied" — it means this path
     has no second key at all, which makes it MORE dangerous, not less. It is
     recorded as a finding on every single report, armed or not. */
  const hasKey2 = def.permissionVar !== null && def.permissionVar !== undefined;
  const key2 = hasKey2
    ? { ...readPermission(env, def.permissionVar), enforcedAt: def.permissionEnforcedAt || 'call site' }
    : { var: null, state: 'absent-by-design', raw: null, enforcedAt: null };
  if (!hasKey2) {
    notes.push('ONE KEY. This path has no second permission flag: '
      + `${def.capabilityVar}=${def.capabilityLiveValue} alone arms it.`);
  } else if (def.permissionEnforcedAt) {
    notes.push(`KEY 2 IS ENFORCED CENTRALLY, in ${def.permissionEnforcedAt} — this route does not check `
      + 'it itself. If this path is ever rewired around the chokepoint, it loses its second key silently.');
  }

  const creds = readCredentials(env, def.credentialVars);

  let armed = true;
  let reason = hasKey2 ? 'both keys live and credentials present'
    : 'the single key is live and credentials present';

  if (key1.state === 'unrecognised') {
    armed = null;
    reason = `${key1.var}="${key1.raw}" is a value no parser recognises`;
    notes.push('An unrecognised flag value is not a safe one. Fix or unset it.');
  } else if (key1.state === 'unreadable') {
    armed = null;
    reason = `${key1.var} could not be read`;
  } else if (key1.state !== 'live') {
    armed = false;
    reason = `${key1.var} is ${key1.state} — key 1 (capability) withheld`;
  } else if (hasKey2 && key2.state === 'unrecognised') {
    armed = null;
    reason = `${key2.var}="${key2.raw}" is a value no parser recognises`;
    notes.push('An unrecognised flag value is not a safe one. Fix or unset it.');
  } else if (hasKey2 && key2.state !== 'live') {
    armed = false;
    reason = `${key2.var} is ${key2.state} — key 2 (permission) withheld`;
  } else {
    const missing = creds.filter((c) => !c.present).map((c) => c.var);
    if (missing.length) {
      armed = false;
      reason = `key(s) live, but ${missing.join(' and ')} absent`;
      notes.push('A flag is a delay; a credential it does not hold is a barrier.');
    }
  }

  /* Capability is asked for separately and NEVER folded into `armed`.
     A path can be fully armed and still unable to trade because its connector
     refuses — that is exactly the options bot today, and collapsing the two
     would hide the day the connector starts working. */
  const connector = def.connectorVar ? (env[def.connectorVar] || null) : (def.connector || 'own-connector');
  let declared = 'unknown';
  try {
    declared = capabilityOf ? capabilityOf(connector) : 'unknown';
  } catch (e) {
    declared = 'unknown';
    notes.push(`capability lookup failed: ${e.message}`);
  }
  if (declared === 'unknown' && !notes.some((n) => /capability lookup failed/.test(n))) {
    notes.push('Order capability could not be determined here. UNKNOWN is not evidence of inability — '
      + 'it means no answer was obtained, and it must not be read as "cannot trade".');
  }

  if (def.note) notes.push(def.note);

  return {
    id: def.id,
    name: def.name,
    callSite: def.callSite,
    marker: def.marker || null,
    keys: { capability: key1, permission: key2, count: hasKey2 ? 2 : 1 },
    credentials: creds,
    connector,
    capabilityDeclared: declared,       // read from source text — a claim
    capabilityProbed: null,             // set only by a real broker probe
    armed,
    reason,
    notes,
  };
}

/* ── The headline ─────────────────────────────────────────────────────────────
   Order matters and is deliberate: ARMED outranks UNKNOWN outranks DISARMED.
   A single unreadable path cannot be averaged away by three readable ones. */
function headline(paths) {
  if (paths.some((p) => p.armed === true)) {
    const which = paths.filter((p) => p.armed === true).map((p) => p.id);
    return { verdict: VERDICT.ARMED, reason: `armed: ${which.join(', ')}` };
  }
  if (paths.some((p) => p.armed === null)) {
    const which = paths.filter((p) => p.armed === null).map((p) => p.id);
    return { verdict: VERDICT.UNKNOWN, reason: `undetermined: ${which.join(', ')}` };
  }
  return { verdict: VERDICT.DISARMED, reason: 'every path affirmatively disarmed' };
}

/* ── Guards that exist but may not be connected ───────────────────────────────
   docs/130 §F9 and §F10: reconciliation sets blocking:true that nothing reads,
   and kill-switch.requiresFlatten() has no caller. The supervisor reports the
   guard's state AND whether anything consumes it, because a guard nobody reads
   is not protection — and an operator looking at a green kill-switch row would
   otherwise conclude it was. */
function assessGuards({ env, killSwitch, reconciliation }) {
  const g = {};

  if (killSwitch && typeof killSwitch.status === 'function') {
    let st = null, stErr = null;
    try { st = killSwitch.status(); }
    catch (e) { st = null; stErr = e.message; console.error(`[live-supervisor] kill switch status() threw: ${e.message}`); }
    g.killSwitch = st === null
      ? { state: 'UNKNOWN', reason: `status() threw: ${stErr || 'no message'}` }
      : {
        state: st.tripped ? 'TRIPPED' : 'ARMED_OK',
        action: st.action || null,
        blocksNewEntries: typeof killSwitch.blocksNewEntries === 'function'
          ? killSwitch.blocksNewEntries() : null,
        requiresFlatten: typeof killSwitch.requiresFlatten === 'function'
          ? killSwitch.requiresFlatten() : null,
        /* Measured in docs/132 §4 — recorded so the row cannot be misread. */
        flattenConsumedBy: null,
        autoEnforce: String(env.RISK_KILL_AUTO_ENFORCE || '').toLowerCase() === 'true',
      };
    if (g.killSwitch.autoEnforce === false) {
      g.killSwitch.caveat = 'RISK_KILL_AUTO_ENFORCE is not true — automatic triggers log only and halt nothing.';
    }
    if (g.killSwitch.requiresFlatten === true && g.killSwitch.flattenConsumedBy === null) {
      g.killSwitch.caveat = (g.killSwitch.caveat ? g.killSwitch.caveat + ' ' : '')
        + 'FLATTEN is requested and no caller consumes requiresFlatten(); positions will NOT be flattened.';
    }
  } else {
    g.killSwitch = { state: 'UNKNOWN', reason: 'no kill switch supplied' };
  }

  if (reconciliation === undefined) {
    g.reconciliation = { state: 'UNKNOWN', reason: 'not supplied' };
  } else if (reconciliation === null) {
    g.reconciliation = { state: 'UNKNOWN', reason: 'reconciliation has not run' };
  } else {
    g.reconciliation = {
      state: reconciliation.verdict || 'UNKNOWN',
      blocking: reconciliation.blocking === true,
      blockingConsumedBy: null,
    };
    if (g.reconciliation.blocking) {
      g.reconciliation.caveat = 'blocking:true is set and no engine reads it; nothing is actually halted.';
    }
  }

  return g;
}

/* ── Drift ────────────────────────────────────────────────────────────────────
   The supervisor's second job. A snapshot answers "am I live now"; only a
   comparison answers "did something change while I was not looking".

   Only the fields that decide arming are compared. Timestamps and counters are
   excluded deliberately — a baseline that differs on every read is a baseline
   nobody will keep. */
function fingerprint(report) {
  return report.paths.map((p) => ({
    id: p.id,
    key1: p.keys.capability.state,
    key2: p.keys.permission.state,
    keyCount: p.keys.count,
    key2At: p.keys.permission.enforcedAt || null,
    creds: p.credentials.map((c) => `${c.var}:${c.present ? 'set' : 'unset'}`).join(','),
    connector: p.connector,
    capabilityDeclared: p.capabilityDeclared,
  }));
}

function diffFingerprints(prev, next) {
  const out = [];
  const byId = new Map(prev.map((p) => [p.id, p]));
  for (const n of next) {
    const p = byId.get(n.id);
    if (!p) { out.push({ id: n.id, field: '*', from: null, to: 'new path appeared' }); continue; }
    for (const k of Object.keys(n)) {
      if (k === 'id') continue;
      if (p[k] !== n[k]) out.push({ id: n.id, field: k, from: p[k], to: n[k] });
    }
  }
  for (const p of prev) {
    if (!next.some((n) => n.id === p.id)) {
      out.push({ id: p.id, field: '*', from: 'present', to: 'path disappeared' });
    }
  }
  return out;
}

/* ── The report ───────────────────────────────────────────────────────────────
   Everything is injected so the whole thing is testable without a broker, a
   filesystem or a clock. */
function supervise({
  env = process.env,
  capabilityOf = null,
  configOf = null,
  killSwitch = null,
  reconciliation = undefined,
  baseline = undefined,
  now = () => new Date().toISOString(),
} = {}) {
  const paths = PATHS.map((d) => assessPath(d, env, capabilityOf, configOf));
  const head = headline(paths);
  const guards = assessGuards({ env, killSwitch, reconciliation });

  const fp = fingerprint({ paths });
  let drift = [];
  let driftState = 'NO_BASELINE';
  if (Array.isArray(baseline)) {
    drift = diffFingerprints(baseline, fp);
    driftState = drift.length ? 'DRIFTED' : 'UNCHANGED';
  }

  /* Drift does not overwrite the headline. Knowing the state changed and
     knowing what the state IS are two answers, and the operator needs both. */
  const unknowns = [];
  for (const p of paths) if (p.armed === null) unknowns.push(`${p.id}: ${p.reason}`);
  for (const [k, v] of Object.entries(guards)) {
    if (v && v.state === 'UNKNOWN') unknowns.push(`${k}: ${v.reason || 'undetermined'}`);
  }

  return {
    at: now(),
    verdict: head.verdict,
    reason: head.reason,
    paths,
    guards,
    drift: { state: driftState, changes: drift },
    unknowns,
    fingerprint: fp,
    /* Said plainly, every time, so no reader has to infer it. */
    supervisorCan: ['observe', 'raise an alert', 'trip the kill switch'],
    supervisorCannot: ['set a trade mode', 'set ALLOW_LIVE', 'place, modify or cancel an order'],
  };
}

/* ── Baseline persistence ─────────────────────────────────────────────────────
   Written through safe-write, like everything else that must survive a crash
   mid-write. An unreadable baseline is ABSENT, not empty: a corrupt file must
   not silently become "nothing has changed". */
function loadBaseline(file = dataPath(BASELINE_FILE, BASELINE_ENV)) {
  try {
    const j = readJsonSync(file, { fallback: null });
    if (!j || !Array.isArray(j.fingerprint)) return { state: 'ABSENT', fingerprint: null, recordedAt: null };
    return { state: 'PRESENT', fingerprint: j.fingerprint, recordedAt: j.recordedAt || null, by: j.by || null };
  } catch (e) {
    return { state: 'UNREADABLE', fingerprint: null, recordedAt: null, error: e.message };
  }
}

function recordBaseline(report, { by = 'operator', file = dataPath(BASELINE_FILE, BASELINE_ENV) } = {}) {
  const payload = { recordedAt: report.at, by, verdict: report.verdict, fingerprint: report.fingerprint };
  writeJsonSync(file, payload);
  return payload;
}

/* ── The watcher ──────────────────────────────────────────────────────────────
   Polls, and raises an alert on a TRANSITION rather than on a state. An alert
   that fires every tick while the state is unchanged is an alert that gets
   muted, and a muted alert is worse than none because it is believed to be on.

   `enforce` is OFF by default and must be passed deliberately. When on, the
   supervisor trips the kill switch on an unexpected ARMED — the only action it
   has, and one that can only reduce exposure. */
class LiveSupervisor {
  constructor(opts = {}) {
    this.opts = opts;
    this.intervalMs = opts.intervalMs || 30000;
    this.enforce = opts.enforce === true;
    this.onAlert = typeof opts.onAlert === 'function' ? opts.onAlert : () => {};
    this.killSwitch = opts.killSwitch || null;
    this._last = null;
    this._lastDriftKey = null;
    this._timer = null;
    this.history = [];
    this.maxHistory = opts.maxHistory || 200;
  }

  check() {
    const base = this.opts.baseline !== undefined ? this.opts.baseline : loadBaseline().fingerprint;
    /* Live inputs are re-read on every tick. An earlier version passed the
       reconciliation value once at construction, when it was always undefined,
       so the watcher reported "reconciliation: not supplied" for the life of the
       process — a permanent UNKNOWN that says nothing about the system. */
    const recon = typeof this.opts.reconciliation === 'function'
      ? this.opts.reconciliation()
      : this.opts.reconciliation;
    const report = supervise({ ...this.opts, reconciliation: recon, baseline: base || undefined });
    const prev = this._last;
    this._last = report;

    /* A verdict change is not the only thing worth waking someone for. The
       single most important drift this agent can see — a connector whose
       declared capability BECAME live-capable — can happen while the verdict
       stays DISARMED, because capability deliberately does not feed `armed`.
       An earlier version alerted on verdict alone and would have stayed silent
       through exactly that event. */
    const driftKey = JSON.stringify(report.drift.changes);
    const verdictChanged = !prev || prev.verdict !== report.verdict;
    const driftChanged = report.drift.state === 'DRIFTED' && driftKey !== this._lastDriftKey;
    this._lastDriftKey = driftKey;
    const changed = verdictChanged || driftChanged;
    if (changed) {
      const alert = {
        at: report.at,
        from: prev ? prev.verdict : null,
        to: report.verdict,
        reason: report.reason,
        trigger: verdictChanged ? 'verdict' : 'drift',
        drift: report.drift.changes,
        unknowns: report.unknowns,
      };
      this.history.push(alert);
      if (this.history.length > this.maxHistory) this.history.shift();
      this.onAlert(alert, report);

      /* An estate that became ARMED without the baseline saying so is the one
         event this agent exists for. UNKNOWN is escalated too — refusing to
         act on "I cannot tell" is how a supervisor becomes decoration. */
      if (this.enforce && (report.verdict === VERDICT.ARMED || report.verdict === VERDICT.UNKNOWN)
          && report.drift.state === 'DRIFTED' && this.killSwitch) {
        try {
          this.killSwitch.trip({
            reason: 'LIVE_SUPERVISOR_DRIFT',
            detail: `verdict ${report.verdict} with unrecorded drift: `
              + report.drift.changes.map((c) => `${c.id}.${c.field} ${c.from}→${c.to}`).join('; '),
            by: 'live-supervisor',
          });
        } catch (e) {
          /* A supervisor that crashes the process it watches is not one. But a
             failed trip is the worst possible thing to swallow: it means the
             estate is armed, drifted, AND unprotected. It is recorded on the
             alert so the report carries it. */
          alert.enforceFailed = e.message;
          console.error(`[live-supervisor] KILL SWITCH TRIP FAILED — ${e.message}. Estate is ${report.verdict} with unrecorded drift.`);
        }
      }
    }
    return report;
  }

  start() {
    if (this._timer) return this;

    /* THE FIRST CHECK IS DEFERRED, DELIBERATELY.
       An earlier version called check() synchronously here. In server.js the
       watcher is constructed part-way down a 12,000-line module, and its
       reconciliation getter closes over `const reconciliation` declared 4,600
       lines further on. Running during module initialisation threw
       `ReferenceError: Cannot access 'reconciliation' before initialization` —
       the temporal dead zone, and the same class of defect as the risk guard
       once being constructed after the engines that needed it.

       Booting the server is what found this; every unit test injects its
       dependencies and so never sees a half-built module. setImmediate puts the
       first observation after the current module finishes loading. */
    setImmediate(() => {
      try { this.check(); }
      catch (e) { console.error(`[live-supervisor] first check failed: ${e.message} — the estate state is UNOBSERVED until the next tick.`); }
    });

    this._timer = setInterval(() => {
      try { this.check(); }
      catch (e) { console.error(`[live-supervisor] check() threw: ${e.message} — the estate state is now UNOBSERVED.`); }
    }, this.intervalMs);
    if (this._timer.unref) this._timer.unref();
    return this;
  }

  stop() { if (this._timer) clearInterval(this._timer); this._timer = null; return this; }
  last() { return this._last; }
}

module.exports = {
  supervise, LiveSupervisor, VERDICT, PATHS, TRIGGERS,
  BASELINE_ENV,
  loadBaseline, recordBaseline,
  readFlag, readPermission, assessPath, headline, fingerprint, diffFingerprints,
  BASELINE_FILE,
};
