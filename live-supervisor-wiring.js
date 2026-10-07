/* live-supervisor-wiring — the two adapters that connect live-supervisor.js to
   this deployable's actual objects.
 *
 * WHY IT IS A SEPARATE FILE
 *
 * live-supervisor.js is pure: everything is injected, so it can be tested
 * without a broker, a filesystem or a clock. The moment it reaches for
 * `killSwitch` or `require('./upstox-connector')` it stops being that. These two
 * functions hold the impurity so the supervisor does not have to.
 *
 * A DISCLOSURE, so nobody reads the numbers wrong
 *
 * scripts/catch-triage.js scans server.js and nothing else (line 48). Both
 * functions below began life inside server.js and were counted there. Moving
 * them here lowers that count by two WITHOUT making the system any safer, and a
 * ratchet that can be satisfied by moving code is one worth knowing the shape
 * of. So: neither catch below is silent. Both log, and both return a value the
 * supervisor is built to treat as UNKNOWN rather than as a safe answer.
 */
'use strict';

const { orderCapability } = require('./connector-select');

/* Order capability, asked of a connector INSTANCE built with dummy credentials.
   Never touches the network, never uses a real key.

   The answer is a DECLARATION read from source text (docs/130 §F2), and the
   supervisor labels it as one and keeps `capabilityProbed` separate.

   The stock bot's connector is deliberately NOT inspected. test/estate-boundary
   .test.js turned red when this required './stock/equity-connector', and it was
   right to: server.js reaching into that deployable is the exact coupling that
   once let one TRADE_MODE arm two bots (stock/arming.js). A supervisor that
   breaks the boundary in order to report on it has made the estate worse. That
   path reports UNKNOWN, and the stock deployable supervises its own connector. */
function declaredCapability(name) {
  try {
    if (name === 'upstox') {
      return orderCapability(new (require('./upstox-connector'))({ accessToken: 'x' }));
    }
    if (name === 'dhan') {
      /* CHANGED 2026-09-24: live-connector.js was the OLD Dhan path and could not even be
         loaded — it requires dhan-client.js, dhan-ws-feed.js and dhan-auth's old shape,
         all three deleted when that account closed. Requiring it threw, the catch below
         reported "unknown", and "we could not check" is not the same claim as "the module
         is gone". dhan-connector.js is the real one now (docs/181); it reports "refuses". */
      return orderCapability(new (require('./dhan-connector'))({}));
    }
  } catch (e) {
    console.error(`[live-supervisor] capability lookup for "${name}" failed: ${e.message} — reporting UNKNOWN, which is not the same as "cannot trade".`);
    return 'unknown';
  }
  return 'unknown';
}

/* The supervisor wants reconciliation's VERDICT — `verdict(result, heartbeat)` —
   not the raw compare. Mirrors what the readiness route does.
   Returns null when reconciliation has never run, which the supervisor turns
   into UNKNOWN rather than into AGREED. */
function reconciliationVerdict({ reconciliation, lastReconcile, heartbeat, expected } = {}) {
  if (!reconciliation || lastReconcile === undefined || lastReconcile === null) return null;
  try {
    const hb = heartbeat
      ? (heartbeat.status(expected).components || []).find((c) => c.name === 'reconcile') || null
      : null;
    return reconciliation.verdict(lastReconcile, hb);
  } catch (e) {
    console.error(`[live-supervisor] reconciliation verdict failed: ${e.message} — reporting UNKNOWN.`);
    return null;
  }
}

/* KEY 1 for the limit-order ladder is not an environment variable: it is
   EXEC_PAPER_MODE in execution-config.js, which merges an overrides file.
   Reading process.env for it would report "unset" for a value that is actually
   set — the false reassurance the supervisor exists to prevent. */
function execConfigValue(name) {
  try {
    const cfg = require('./execution-config').get();
    return cfg ? cfg[name] : undefined;
  } catch (e) {
    console.error(`[live-supervisor] execution-config read for ${name} failed: ${e.message} — reporting UNDETERMINED.`);
    return undefined;
  }
}

module.exports = { declaredCapability, reconciliationVerdict, execConfigValue };
