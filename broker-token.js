'use strict';
/**
 * broker-token — how long the ACTIVE broker's access token has left.
 *
 * This is dhan-auth.js with the vendor taken out of it. The Dhan account was
 * closed on 2026-09-18 and every path in this bot now runs on Upstox, but the
 * thing dhan-auth actually did was not Dhan-specific at all: it read a JWT's
 * `exp` claim and said how many hours remained. Upstox issues a JWT too, so the
 * logic survives the broker and the name should not have outlived it.
 *
 * WHY THE TOKEN IS READ FROM THE NAMED CONNECTOR, NOT FROM A FIXED VARIABLE
 *
 * The old code read DHAN_ACCESS_TOKEN unconditionally and published the answer
 * as "the token" on /api/health. After the connector moved to Upstox that panel
 * kept reporting a Dhan token — valid:false, "expired 2026-07-06" — while the
 * bot was in fact running on a live Upstox token good until 2027. A health panel
 * that reports the credential of a broker this process does not use is worse
 * than no panel: it manufactures an outage that is not happening, and it hides
 * the expiry that would be a real one.
 *
 * So the token is looked up BY CONNECTOR NAME. An unknown connector returns a
 * status that says it does not know, which is the honest answer and not the same
 * claim as "expired".
 */

const TOKEN_ENV = {
  upstox: 'UPSTOX_ACCESS_TOKEN',
  kotak:  'KOTAK_ACCESS_TOKEN',
  /* Dhan is NOT here since 2026-10-11 (docs/240): its token is read from the
     TokenManager (dhan-auth.js → data/dhan-token.json) in statusForConnector below,
     and DHAN_ACCESS_TOKEN is no longer read anywhere at runtime. */
};

function normalizeToken(value) {
  return String(value || '').replace(/\s+/g, '').trim();
}

function decodeJwtPart(part) {
  const clean = String(part || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function isLikelyJwt(token) {
  const parts = normalizeToken(token).split('.');
  return parts.length === 3 && parts.every(Boolean);
}

function decodeToken(token) {
  const clean = normalizeToken(token);
  if (!isLikelyJwt(clean)) return null;
  try { return JSON.parse(decodeJwtPart(clean.split('.')[1])); } catch (_) { return null; }
}

/** @returns {{valid, reason, expiresAt, expiresAtIST, hoursLeft, payload?}} */
function getBrokerTokenStatus(token) {
  const payload = decodeToken(token);
  const exp = Number(payload && payload.exp || 0);
  if (!exp) {
    return { valid: false, reason: 'no token or malformed JWT', expiresAt: null, expiresAtIST: null, hoursLeft: null };
  }
  const secsLeft = exp - Math.floor(Date.now() / 1000);
  return {
    valid: secsLeft > 0,
    expiresAt: new Date(exp * 1000).toISOString(),
    expiresAtIST: new Date((exp + 5.5 * 3600) * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' IST',
    hoursLeft: +(secsLeft / 3600).toFixed(2),
    reason: secsLeft > 0 ? null : 'expired',
    payload,
  };
}

/**
 * The status of whichever connector this process actually declared.
 *
 * `connector` is CONNECTOR_NAME from connector-select — the declared name, not a
 * guess from which credentials happen to be present. That is the same rule
 * connector-select enforces at startup and the reason it refuses to boot rather
 * than substitute one broker for another.
 */
function statusForConnector(connectorName, env = process.env) {
  const name = String(connectorName || '').toLowerCase();
  /* DHAN READS THE TOKENMANAGER, NOT A VARIABLE (docs/240, 2026-10-11).
     The bot's Dhan token lives in data/dhan-token.json, owned by dhan-auth.js. Reading
     DHAN_ACCESS_TOKEN here gave /api/health "valid:false, no token" while the connector —
     on the stored token — reported serverValid:true. Both now come from the same store,
     and the token is named by fingerprint only. `payload` carries the exp claim alone. */
  if (name === 'dhan') {
    const v = require('./dhan-auth').view();
    return { connector: name, tokenEnv: null, source: v.source, fingerprint: v.fingerprint,
      valid: v.valid, reason: v.reason, expiresAt: v.expiresAt, expiresAtIST: v.expiresAtIST, hoursLeft: v.hoursLeft,
      servedFingerprint: v.served ? v.served.fingerprint : null, sameAsServed: v.sameAsServed,
      legacyEnvSet: v.legacyEnvSet, payload: v.exp ? { exp: v.exp } : null };
  }
  const key = TOKEN_ENV[name];
  if (!key) {
    return { connector: name || null, tokenEnv: null, valid: null, reason:
      `no token variable is known for connector "${name || '(unnamed)'}" — this is "not known", not "expired"`,
      expiresAt: null, expiresAtIST: null, hoursLeft: null };
  }
  return { connector: name, tokenEnv: key, ...getBrokerTokenStatus(env[key]) };
}

module.exports = { getBrokerTokenStatus, statusForConnector, normalizeToken, decodeToken, TOKEN_ENV };
