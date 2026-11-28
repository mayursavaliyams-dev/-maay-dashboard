'use strict';
/**
 * dhan-auth — a fresh Dhan access token every day, without a browser.
 *
 * THE ROUTE, MEASURED BEFORE IT WAS USED (2026-09-24)
 *
 *   Dhan's own documentation pages describe only browser flows, so the headless
 *   route was probed with deliberately invalid values before a line was written:
 *
 *     POST auth.dhan.co/app/generateAccessToken?dhanClientId=&pin=&totp=
 *          → {"message":"Unauthorized Request"}   the route EXISTS and refused them
 *     the same call with a JSON body   → 400      so the fields go in the QUERY STRING
 *     api.dhan.co/v2/app/generateAccessToken → 404  that host does not serve it
 *
 *   The response carries a JWT valid for about 24 hours. TOTP must be enabled on
 *   the account first.
 *
 * WHAT THIS FILE WILL NOT DO
 *
 *   It never logs, returns or stores the PIN, the TOTP secret or the TOTP code,
 *   and it never puts the token in an error message. A failure says WHICH step
 *   failed and what the broker answered, which is what an operator needs, and
 *   nothing that would leak the account if a log were shared.
 *
 *   It does not place orders and knows nothing about them. Minting a token is a
 *   read of the account's identity; trading is gated elsewhere, deliberately.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./data-paths');

const AUTH_URL = () => String(process.env.DHAN_AUTH_URL || 'https://auth.dhan.co').replace(/\/+$/, '');
/* Measured 2026-09-24: the FIRST auth call of the session took longer than 8 s and timed
   out, while every call after it answered in 36-116 ms. A timeout that is shorter than
   the broker's slowest normal reply turns a working credential into a failure report. */
const TIMEOUT_MS = () => Number(process.env.DHAN_TIMEOUT_MS || 20000);
const BASE_URL = () => String(process.env.DHAN_BASE_URL || 'https://api.dhan.co').replace(/\/+$/, '');
const REFRESH_BEFORE_H = () => Number(process.env.DHAN_TOKEN_REFRESH_BEFORE_H || 3);
/* Claude chat ORDER-20261124-1830: no mint during the trading session. Trading day (market-calendar) 09:00-15:40 IST:
   mint only as an EMERGENCY when < 30 min are left. After 15:40, and on holidays/weekends: the normal <= 3 h rule. */
const EMERGENCY_H = 0.5;
function refreshDecision(hoursLeft, now = Date.now()) {
  if (hoursLeft === null) return { mint: false, rule: 'expiry-unknown' };
  const ist = new Date(now + 5.5 * 3600e3);
  const day = ist.toISOString().slice(0, 10), min = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  let trading = false;
  try { trading = !!require('./market-calendar').isTradingDay(day); } catch (_) { trading = false; }
  if (trading && min >= 9 * 60 && min < 15 * 60 + 40) {
    return hoursLeft < EMERGENCY_H ? { mint: true, rule: 'EMERGENCY' } : { mint: false, rule: 'session-no-mint' };
  }
  return hoursLeft <= REFRESH_BEFORE_H() ? { mint: true, rule: 'window-3h' } : { mint: false, rule: 'window-3h' };
}
/* The operator's own file names it CLIENT_CODE; earlier drafts said CLIENT_ID.
   Both are read, because a credential that exists under the "wrong" name is not
   a missing credential, and guessing which one is right would be a coin toss. */
const clientId = () => String(process.env.DHAN_CLIENT_CODE || process.env.DHAN_CLIENT_ID || '').trim();

/* ── TOTP (RFC 6238), from the standard library only ───────────────────────── */

/** Base32 (RFC 4648) → bytes. Spaces and padding are tolerated; case is not significant. */
function base32Decode(secret) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = String(secret || '').toUpperCase().replace(/[=\s-]/g, '');
  if (!clean) throw new Error('the TOTP secret is empty');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = A.indexOf(ch);
    if (idx < 0) throw new Error('the TOTP secret is not valid base32 — copy it exactly as Dhan showed it');
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}

/**
 * The 6-digit code for a moment in time.
 * @param {string} secret base32
 * @param {number} [atMs] defaults to now
 */
function totp(secret, atMs = Date.now(), { step = 30, digits = 6, algo = 'sha1' } = {}) {
  const counter = Math.floor(atMs / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac(algo, base32Decode(secret)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[offset] & 0x7f) << 24 | hmac[offset + 1] << 16 | hmac[offset + 2] << 8 | hmac[offset + 3]) % 10 ** digits;
  return String(code).padStart(digits, '0');
}

/** Seconds until the current code changes — useful to avoid sending one that is about to die. */
function secondsLeftInWindow(atMs = Date.now(), step = 30) { return step - Math.floor(atMs / 1000) % step; }

/* ── the token store ───────────────────────────────────────────────────────── */

const FILE = () => path.join(dataDir('.', 'DATA_DIR'), 'dhan-token.json');

/** A JWT's expiry, or null when the token is not a JWT or carries no `exp`. */
function expiryOf(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  try {
    const pad = (s) => s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
    const claims = JSON.parse(Buffer.from(pad(parts[1]), 'base64').toString('utf8'));
    return claims && claims.exp ? claims.exp * 1000 : null;
  } catch (_) { return null; }
}

function readStored() {
  try {
    const j = require('./safe-write').readJsonSync(FILE(), { fallback: null });
    return j && j.token ? j : null;
  } catch (_) { return null; }
}

function writeStored(token, source) {
  const exp = expiryOf(token);
  const row = { token, source, savedAt: new Date().toISOString(),
                expiresAt: exp ? new Date(exp).toISOString() : null,
                expiryKnown: exp !== null };
  try {
    fs.mkdirSync(path.dirname(FILE()), { recursive: true });
    fs.writeFileSync(FILE(), JSON.stringify(row, null, 1), { mode: 0o600 });
    return { ok: true, ...row, token: undefined };
  } catch (e) { return { ok: false, error: e.message }; }
}

/* ── the TokenManager's read side (docs/240) ──────────────────────────────────
   Every reader in the bot asks THIS file: current()/ensureValid() for a token to send,
   peek() for a synchronous expiry check, view() for anything shown to a human. A token
   is identified in logs, routes and alerts ONLY by its fingerprint — the first 8 hex of
   sha256 — never by the token or any part of it. */
const STORE_SOURCE = 'data/dhan-token.json';
const LEGACY_ENV = 'DHAN_ACCESS_TOKEN';

/** First 8 hex of sha256 of the (whitespace-stripped) token; null when there is none. */
function fingerprint(token) {
  const t = String(token || '').replace(/\s+/g, '');
  return t ? crypto.createHash('sha256').update(t).digest('hex').slice(0, 8) : null;
}

/* The last token this process handed to a caller (the connector, the chain, the feed).
   Only its fingerprint is kept: it is the proof that the token the health panel reads is
   the token the broker calls are using. */
let SERVED = null;
function noteServed(token, source, now = Date.now()) {
  const fp = fingerprint(token);
  if (fp) SERVED = { fingerprint: fp, source, at: new Date(now).toISOString() };
}
function served() { return SERVED ? { ...SERVED } : null; }

/** The stored token, synchronously, for callers that cannot await (an expiry check). */
function peek() {
  const s = readStored();
  return s && s.token ? { token: s.token, source: STORE_SOURCE } : null;
}

/** The stored token or '' — the fallback for legacy constructors that once read DHAN_ACCESS_TOKEN. */
function storedToken() { const p = peek(); return p ? p.token : ''; }

/** Fail-closed expiry check for the order engines: no stored token, no exp claim, or past it → true. */
function expiredSync(now = Date.now()) {
  const p = peek();
  const e = p ? expiryOf(p.token) : null;
  return !e || e <= now;
}

const istOf = (ms) => new Date(ms + 5.5 * 3600e3).toISOString().replace('T', ' ').slice(0, 19) + ' IST';

/**
 * What the TokenManager holds — for /api/health, /api/broker/token-status, risk panels.
 * Never the token. `exp` (seconds) is the JWT's own exp claim, kept for callers that
 * computed an expiry from the payload.
 */
function view({ now = Date.now() } = {}) {
  const s = readStored();
  const token = s && s.token ? s.token : '';
  const expMs = token ? expiryOf(token) : null;
  const sv = served();
  const fp = fingerprint(token);
  return {
    source: STORE_SOURCE, present: !!token, fingerprint: fp,
    valid: !!(expMs && expMs > now),
    reason: !token ? `no token in ${STORE_SOURCE}` : !expMs ? 'token has no readable exp claim' : expMs > now ? null : 'expired',
    expiresAt: expMs ? new Date(expMs).toISOString() : null,
    expiresAtIST: expMs ? istOf(expMs) : null,
    hoursLeft: expMs ? +((expMs - now) / 3600e3).toFixed(2) : null,
    exp: expMs ? Math.floor(expMs / 1000) : null,
    savedAt: s ? s.savedAt || null : null, mintedBy: s ? s.source || null : null,
    served: sv,
    sameAsServed: sv && fp ? sv.fingerprint === fp : null,
    legacyEnvSet: !!String(process.env[LEGACY_ENV] || '').trim(),
  };
}

/* ── minting ───────────────────────────────────────────────────────────────── */

/**
 * Ask Dhan for a new access token.
 * @returns {{ok:boolean, token?:string, step:string, status?:number, message?:string, expiresAt?:string|null}}
 */
async function mint({ now = Date.now(), fetchImpl = fetch } = {}) {
  const id = clientId();
  const pin = String(process.env.DHAN_PIN || '').trim();
  const secret = String(process.env.DHAN_TOTP_SECRET || '').trim();
  const missing = [];
  if (!id) missing.push('DHAN_CLIENT_CODE');
  if (!pin) missing.push('DHAN_PIN');
  if (!secret) missing.push('DHAN_TOTP_SECRET');
  if (missing.length) return { ok: false, step: 'credentials', message: `${missing.join(' and ')} not set in .env` };

  let code;
  try {
    /* A code with a second left on it can expire in flight; wait for the next window. */
    const left = secondsLeftInWindow(now);
    const at = left <= 2 ? now + (left + 1) * 1000 : now;
    code = totp(secret, at);
  } catch (e) { return { ok: false, step: 'totp', message: e.message }; }

  const q = new URLSearchParams({ dhanClientId: id, pin, totp: code });
  let res, body;
  try {
    res = await fetchImpl(`${AUTH_URL()}/app/generateAccessToken?${q}`, {
      method: 'POST', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS()),
    });
    body = await res.text();
  } catch (e) { return { ok: false, step: 'request', message: e.message }; }

  let j = null; try { j = JSON.parse(body); } catch (_) { /* a non-JSON body is reported as text below */ }
  /* Dhan answers HTTP 200 even when it refuses, so the BODY decides, not the status. */
  const token = j && (j.accessToken || j.access_token || (j.data && (j.data.accessToken || j.data.access_token)));
  if (!token) {
    const msg = (j && (j.message || j.error || j.errorMessage)) || String(body || '').slice(0, 160);
    return { ok: false, step: 'broker-refused', status: res.status, message: msg || 'no token in the reply' };
  }
  const saved = writeStored(token, 'generateAccessToken');
  noteServed(token, 'freshly minted', now);
  return { ok: true, step: 'done', status: res.status, token,
            expiresAt: saved.expiresAt || null, expiryKnown: !!saved.expiryKnown, stored: saved.ok,
            storeError: saved.ok ? null : saved.error };
}

/**
 * The token to use right now: the stored one while it has life left, else a new one.
 *
 * SINGLE SOURCE (docs/240, owner order 2026-10-11): this file is the bot's ONE Dhan
 * TokenManager and data/dhan-token.json is its ONE store. DHAN_ACCESS_TOKEN is NOT read
 * here any more. Until 2026-10-11 a pasted variable "always won", while /api/health read
 * the same variable directly — so the health panel and the connector could be looking at
 * two different tokens and nothing would say so (19:01 IST: valid:false next to
 * serverValid:true). If the variable is still set, token-sources.js flags it at startup
 * (P5 tokenSourceMismatch); it is never used to talk to the broker.
 */
async function current({ now = Date.now(), force = false, fetchImpl = fetch } = {}) {
  if (!force) {
    const s = readStored();
    if (s && s.token) {
      const exp = expiryOf(s.token);
      const hoursLeft = exp ? (exp - now) / 3600000 : null;
      if (!refreshDecision(hoursLeft, now).mint) {
        noteServed(s.token, STORE_SOURCE, now);
        return { ok: true, token: s.token, source: STORE_SOURCE, expiresAt: s.expiresAt,
                 expiryKnown: exp !== null, hoursLeft: hoursLeft === null ? null : Math.round(hoursLeft * 10) / 10 };
      }
    }
  }
  const m = await mint({ now, fetchImpl });
  if (!m.ok) return m;
  return { ok: true, token: m.token, source: 'freshly minted', expiresAt: m.expiresAt, expiryKnown: m.expiryKnown };
}

/**
 * Does the broker still accept this token? Asked by USING it, not by reading its date.
 *
 * A JWT can be inside its own validity and still be dead: a new login elsewhere, a PIN
 * change or a revoked API access all end a token without touching what is written in it.
 *
 * THE DISTINCTION THIS KEEPS
 *
 *   valid        the broker answered normally
 *   refused      the broker answered, and rejected the token
 *   unreachable  we never got an answer — a timeout, DNS, no internet
 *
 * The third is NOT the second. Treating "could not ask" as "not valid" would mint a new
 * token on every network hiccup, which burns the daily consent quota and hides the real
 * fault (the internet), so it returns unreachable and mints nothing.
 */
async function verify(token, { fetchImpl = fetch } = {}) {
  const t = String(token || '').trim();
  if (!t) return { state: 'refused', why: 'there is no token to check' };
  const client = clientId();
  try {
    const r = await fetchImpl(`${BASE_URL()}/v2/fundlimit`, {
      method: 'GET',
      headers: { Accept: 'application/json', 'access-token': t, 'client-id': client },
      signal: AbortSignal.timeout(TIMEOUT_MS()),
    });
    const body = await r.text();
    let j = null; try { j = JSON.parse(body); } catch (_) { /* text is reported below */ }
    if (r.status >= 200 && r.status < 300 && j && !j.errorType && !j.errorCode) {
      return { state: 'valid', status: r.status };
    }
    const msg = (j && (j.errorMessage || j.message || j.errorCode)) || String(body || '').slice(0, 140);
    /* 5xx is the broker being unwell, not a verdict on the credential. */
    if (r.status >= 500) return { state: 'unreachable', status: r.status, why: `the broker returned ${r.status}: ${msg}` };
    return { state: 'refused', status: r.status, why: msg || `HTTP ${r.status}` };
  } catch (e) {
    return { state: 'unreachable', why: e.message };
  }
}

/**
 * The call for application start-up: make sure there is a token the broker ACCEPTS.
 *
 * Order: use what we have → check it by using it → mint only if the broker refused it.
 * It mints at most once, so a credential that is simply wrong produces one clear failure
 * instead of a loop against the account.
 */
async function ensureValid({ now = Date.now(), fetchImpl = fetch } = {}) {
  const trail = [];
  const held = await current({ now, fetchImpl });
  if (!held.ok) return { ok: false, step: held.step || 'current', message: held.message, trail };
  trail.push({ step: 'held', source: held.source, expiresAt: held.expiresAt || null });

  const v = await verify(held.token, { fetchImpl });
  trail.push({ step: 'verify', state: v.state, why: v.why || null });
  if (v.state === 'valid') return { ok: true, token: held.token, source: held.source, expiresAt: held.expiresAt || null, verified: true, minted: false, trail };
  if (v.state === 'unreachable') {
    /* We could not ask. The token may be perfectly good; say so and mint nothing. */
    return { ok: false, unreachable: true, token: held.token, source: held.source, expiresAt: held.expiresAt || null,
             verified: false, minted: false, message: `could not reach the broker to check the token: ${v.why}`, trail };
  }

  const m = await mint({ now, fetchImpl });
  trail.push({ step: 'mint', ok: m.ok, message: m.ok ? null : m.message });
  if (!m.ok) return { ok: false, step: m.step, message: m.message, wasRefused: v.why, minted: false, trail };

  const v2 = await verify(m.token, { fetchImpl });
  trail.push({ step: 'verify-again', state: v2.state, why: v2.why || null });
  if (v2.state !== 'valid') {
    return { ok: false, step: 'verify-after-mint', minted: true,
             message: `a new token was issued but the broker still ${v2.state === 'refused' ? 'refuses it' : 'could not be reached'}: ${v2.why || ''}`, trail };
  }
  return { ok: true, token: m.token, source: 'freshly minted after the old one was refused',
           expiresAt: m.expiresAt || null, verified: true, minted: true, replacedBecause: v.why, trail };
}

/** What the operator may see: never the token, the PIN, the secret or a code. */
function status({ now = Date.now() } = {}) {
  const s = readStored();
  const exp = s ? expiryOf(s.token) : null;
  return {
    clientIdSet: !!clientId(), pinSet: !!String(process.env.DHAN_PIN || '').trim(),
    totpSecretSet: !!String(process.env.DHAN_TOTP_SECRET || '').trim(),
    /* true = the legacy variable is still in the environment. It is IGNORED (docs/240) and
       flagged by token-sources.js; the key keeps its old name for tools/monday-preflight. */
    pastedTokenSet: !!String(process.env[LEGACY_ENV] || '').trim(),
    canMintWithoutBrowser: !!(clientId() && process.env.DHAN_PIN && process.env.DHAN_TOTP_SECRET),
    stored: s ? { savedAt: s.savedAt, source: s.source, expiresAt: s.expiresAt, expiryKnown: !!s.expiryKnown,
                  hoursLeft: exp ? Math.round(((exp - now) / 3600000) * 10) / 10 : null } : null,
    refreshBeforeHours: REFRESH_BEFORE_H(), file: FILE(),
    note: 'a token is minted only when the stored one is inside the refresh window; DHAN_ACCESS_TOKEN is ignored (docs/240)',
  };
}

/* ── LEGACY HELPERS, restored 2026-10-10 (S1 step 1) ─────────────────────────
   The rewrite (fa2b1d0d) dropped six pure helpers that dhan-client.js,
   dhan-ws-feed.js and live-connector.js still destructure at require time —
   and stock/equity-connector.js requires dhan-ws-feed.js, so moving that trio to
   deprecated/ would break a module that still loads it. With them missing every
   one of those constructors threw "normalizeDhanClientId is not a function".
   These are THIN and PURE: string trimming and a JWT payload decode (the same
   decode expiryOf above uses). No I/O, no network, nothing printed, and no order
   path — whether any order can be sent stays decided by TRADE_MODE/ALLOW_LIVE in
   the transports, not here. Bodies match the pre-rewrite file (06a2220c). */
function normalizeDhanClientId(value) { return String(value || '').trim(); }
function normalizeDhanAccessToken(value) { return String(value || '').replace(/\s+/g, '').trim(); }
function isLikelyJwt(token) {
  const parts = normalizeDhanAccessToken(token).split('.');
  return parts.length === 3 && parts.every(Boolean);
}
function decodeDhanAccessToken(token) {
  const clean = normalizeDhanAccessToken(token);
  if (!isLikelyJwt(clean)) return null;
  const part = clean.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  try { return JSON.parse(Buffer.from(part + '='.repeat((4 - (part.length % 4)) % 4), 'base64').toString('utf8')); }
  catch (_) { return null; }   // malformed payload → "no token" below, which names the reason
}
function getDhanTokenStatus(token) {
  const payload = decodeDhanAccessToken(token);
  const exp = Number((payload && payload.exp) || 0);
  if (!exp) return { valid: false, reason: 'no token or malformed JWT', expiresAt: null, hoursLeft: null };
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
function validateDhanCredentials(clientIdValue, token) {
  const normalizedClientId = normalizeDhanClientId(clientIdValue);
  const tokenStatus = getDhanTokenStatus(token);
  const tokenClientId = normalizeDhanClientId(tokenStatus.payload && tokenStatus.payload.dhanClientId);
  if (!normalizedClientId) return { ok: false, reason: 'missing client id', tokenStatus, tokenClientId };
  if (!tokenStatus.valid) return { ok: false, reason: tokenStatus.reason || 'invalid token', tokenStatus, tokenClientId };
  if (tokenClientId && tokenClientId !== normalizedClientId) {
    return { ok: false, reason: `token client id ${tokenClientId} does not match DHAN_CLIENT_ID ${normalizedClientId}`, tokenStatus, tokenClientId };
  }
  return { ok: true, reason: null, tokenStatus, tokenClientId };
}

module.exports = { refreshDecision, totp, base32Decode, secondsLeftInWindow, expiryOf, mint, current, verify, ensureValid, status, readStored, writeStored,
  fingerprint, peek, view, served, noteServed, expiredSync, storedToken, STORE_SOURCE, LEGACY_ENV, getToken: current,
  normalizeDhanClientId, normalizeDhanAccessToken, isLikelyJwt, decodeDhanAccessToken, getDhanTokenStatus, validateDhanCredentials };
