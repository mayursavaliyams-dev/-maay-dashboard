/* ═══════════════════════════════════════════════════════════════════════════
   place-guarded — the one function every order call site uses. Phase 2.3.

   WHY A SHARED FUNCTION AND NOT SEVEN COPIES

   Seven call sites now need the same three steps: build an intent, ask the risk
   layer, attach the approval. Written seven times, six of them will drift and
   the seventh will be the one that matters. Written once, a change to the
   protocol reaches every site or fails to compile at every site.

   This is NOT a second chokepoint. The chokepoint is the guarded broker, which
   refuses any order without an approval regardless of who calls it. This
   function is a convenience that makes the correct call easy; the guarantee is
   still enforced one layer down, where it cannot be routed around.

   FAIL CLOSED, INCLUDING ON MISSING INPUTS

   No broker, no risk state, no intent — each is a refusal, not a fallback to
   the old path. A fallback would reintroduce exactly the bypass this phase
   removed, and it would do so on the days when something was already wrong,
   which is when it would be least noticed.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const { maySendLive } = require('./live-permission');

/**
 * @param {object} args
 *   broker    the RiskGuardedBroker. Required.
 *   intent    { strategy, instrument, strike, optionType, side, expiry,
 *               stopDistance, lotSize, requestedLots, marginVerdict }
 *   state     portfolio state from risk-state.buildRiskState(). Required.
 *   order     the broker payload (securityId, exchangeSegment, quantity, ...)
 *   log       optional
 * @returns {Promise<object>} the broker response
 * @throws   with a `code` — never resolves to a silent no-op
 */
async function placeGuarded({ broker, intent, state, order, log = console } = {}) {
  if (!broker || typeof broker.requestApproval !== 'function' || typeof broker.placeOrder !== 'function') {
    throw Object.assign(
      new Error('place-guarded: no guarded broker. An order call site was wired to something that is not the chokepoint.'),
      { code: 'ORDER_NO_BROKER' }
    );
  }
  if (!intent || !intent.instrument) {
    throw Object.assign(new Error('place-guarded: no intent — the risk layer cannot evaluate an unnamed order'), { code: 'ORDER_NO_INTENT' });
  }
  if (!state) {
    /* An absent portfolio state is not an empty one. Sending here would ask the
       risk layer to approve against nothing, and every check would come back
       UNEVALUABLE anyway — so refuse at the caller with a clearer reason. */
    throw Object.assign(
      new Error('place-guarded: no portfolio risk state. Nothing is approved against an unmeasured book.'),
      { code: 'ORDER_NO_RISK_STATE' }
    );
  }

  /* ── KEY 2, EVALUATED HERE RATHER THAN AT SIX CALL SITES ───────────────────
     docs/132 §3. `live-permission.js` gives the estate a two-key model: KEY 1
     says a component may act, KEY 2 says it may reach a broker. Four call sites
     evaluate both. Three do not:

       amibroker-bridge.js:634    server.js  strategy:'MANUAL'
       server.js  strategy:'TV_WEBHOOK'

     Those three are gated by `TRADE_MODE === 'live'` and nothing else, so a
     single variable armed three paths — one of them an unauthenticated external
     webhook whose callers cannot be enumerated from source. Measured: setting
     TRADE_MODE=live alone moved the live-supervisor verdict to ARMED naming
     exactly those three.

     The fix is not to patch three call sites. That is what produced the gap:
     each new order path has to REMEMBER the second key, and the one that
     forgets is the one nobody is watching. This is the function all of them go
     through, so the key is checked here and the guarantee becomes structural —
     the same reasoning that wrapped the broker instead of asking eight callers
     to consult the risk manager.

     EXITS DO NOT COME THROUGH HERE, and that is why no exemption exists.
     flatten.js and the engine exits call the guarded broker directly with a
     REDUCING approval (risk-guard approveReducing). Review 2026-09-15 removed a
     caller-declared `reducesExposure` exemption: this function cannot verify
     that claim, so honouring it let any entry payload skip the second key by
     asserting it. A protective stop from stop-loss.js takes the reducing path,
     not this one. */
  {
    const perm = maySendLive({
      capability: true,
      capabilityFlag: intent.capabilityFlag || 'TRADE_MODE',
      liveFlag: intent.liveFlag || 'ALLOW_LIVE',
    });
    if (!perm.allowed) {
      const err = Object.assign(
        new Error(`place-guarded: live permission withheld — ${perm.reason} (key ${perm.key})`),
        { code: 'LIVE_NOT_PERMITTED', key: perm.key, reason: perm.reason }
      );
      log.warn?.(`[order] LIVE BLOCKED ${intent.instrument} ${intent.strike ?? ''}${intent.optionType || ''} — ${perm.reason}`);
      throw err;
    }
  }

  /* A REDUCING ORDER IS APPROVED AS ONE. Found in review 2026-09-15: the
     reducesExposure flag skipped key 2 but the order then went through
     requestApproval as an ENTRY — so a protective stop from stop-loss.js could be
     refused by the daily-loss or position-count limits the losing trade had just
     tripped, exactly when the position needed closing. risk-guard already has
     the reducing path; it is used here. */
  const decision = broker.requestApproval(intent, state);
  if (!decision.approved) {
    const blocks = (decision.blocks || []).map(b => `${b.name}:${b.status}`).join(', ');
    const err = Object.assign(
      new Error(`place-guarded: risk layer refused — ${blocks || 'no reason reported'}`),
      { code: 'RISK_BLOCKED', blocks: decision.blocks || [], checks: decision.checks || [] }
    );
    log.warn?.(`[order] BLOCKED ${intent.instrument} ${intent.strike ?? ''}${intent.optionType || ''} — ${blocks}`);
    throw err;
  }

  return broker.placeOrder({ ...order, ...boundFields(intent), approval: decision.approval });
}

/* The guard compares the order against the approval on instrument, strike,
   type, side and lots. Those five fields are copied from the intent rather than
   left to the caller, so a payload that names the strike differently from the
   thing that was approved cannot be constructed by accident. */
function boundFields(intent) {
  return {
    instrument: intent.instrument,
    strike: intent.strike,
    optionType: intent.optionType,
    side: intent.side,
    lots: intent.requestedLots,
  };
}

module.exports = { placeGuarded };
