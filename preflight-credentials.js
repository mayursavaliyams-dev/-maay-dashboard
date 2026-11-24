#!/usr/bin/env node
/**
 * preflight-credentials.js — does each credential actually WORK?
 * Run:  npm run preflight:creds
 *
 * WHY THIS EXISTS — a defect measured on 2026-09-08
 *
 * `ANTHROPIC_API_KEY` was present in `.env`. `claude-ai.aiAvailable()` reported
 * `{ enabled: true, keyPresent: true, reason: null }` — which every consumer
 * reads as "fine". Every actual call returned **HTTP 401, "API key is invalid."**
 *
 * The consequence is worse than an outage. `fo-agents.js` cannot tell a network
 * failure from a bad key from a disabled integration — deliberately, because all
 * three mean "no answer" to a reader. So all ten agents would have gone
 * permanently `UNAVAILABLE` while the health check said the credential was
 * present. **A key that is present and dead is indistinguishable from a key that
 * works, until you spend one request finding out.**
 *
 * So this file spends that request. Presence is not readiness.
 *
 * THREE OUTCOMES PER CREDENTIAL, AND THE THIRD IS NOT A FAILURE
 *
 *   READY        a real call succeeded
 *   REJECTED     the service answered and refused it — bad, expired, revoked
 *   ABSENT       nothing is configured. Not broken; not set up
 *   UNREACHABLE  no answer at all — network, DNS, timeout. NOT the same as
 *                REJECTED: one is your credential, the other is your connection,
 *                and treating them alike sends you to fix the wrong thing
 *
 * WHAT THIS FILE WILL NEVER DO
 *
 * Print a credential, or any prefix or suffix of one. Not in output, not in an
 * error, not in a log line. It reports LENGTH and SHAPE only, because "the key is
 * 26 characters" is enough to spot a placeholder and is not enough to use.
 * Service error messages are scrubbed before printing.
 *
 * Exit codes:  0 = everything configured is READY   1 = something is REJECTED
 *              2 = something is UNREACHABLE and nothing is REJECTED
 */
'use strict';
require('dotenv').config();

const https = require('https');

const c = (n, s) => `\x1b[${n}m${s}\x1b[0m`;
const env = (k) => {
  const v = process.env[k];
  return (v === undefined || String(v).trim() === '') ? null : String(v);
};

/* Scrub anything credential-shaped out of a message before it is printed. A
   service that echoes the key back in its error is not hypothetical. */
const scrub = (s) => String(s || '')
  .replace(/sk-[A-Za-z0-9_-]{8,}/g, '<redacted>')
  .replace(/eyJ[A-Za-z0-9_.-]{20,}/g, '<redacted-jwt>')
  .replace(/\b[0-9]{6,}:[A-Za-z0-9_-]{20,}\b/g, '<redacted-token>')
  .slice(0, 160);

function post(opts, body) {
  return new Promise((resolve) => {
    const req = https.request({ ...opts, timeout: 15000 }, (res) => {
      let d = '';
      res.on('data', (x) => (d += x));
      res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ status: null, error: 'timed out after 15s' }); });
    req.on('error', (e) => resolve({ status: null, error: e.message }));
    if (body) req.write(body);
    req.end();
  });
}

const jsonMsg = (body) => {
  try {
    const j = JSON.parse(body);
    return scrub((j.error && (j.error.message || j.error.type))
      || (j.errors && j.errors[0] && j.errors[0].message)
      || j.description || j.message || '');
  } catch { return scrub(String(body).slice(0, 120)); }
};

/* ── the checks ─────────────────────────────────────────────────────────────*/

async function anthropic() {
  const name = 'Anthropic — the 10 F&O agents';
  const vars = ['CLAUDE_AI_ENABLED', 'ANTHROPIC_API_KEY'];
  const key = env('ANTHROPIC_API_KEY');
  const on = String(env('CLAUDE_AI_ENABLED') || '').toLowerCase() === 'true';

  if (!key) return { name, vars, status: 'ABSENT', detail: 'ANTHROPIC_API_KEY is not set' };
  if (!on) {
    return { name, vars, status: 'ABSENT',
             detail: 'the key is set but CLAUDE_AI_ENABLED is not "true", so nothing will call it',
             shape: shapeOf(key) };
  }

  const probeModel = process.env.CLAUDE_MODEL || 'claude-haiku-4-5-20251001';
  const body = JSON.stringify({ model: probeModel,
                                max_tokens: 4, messages: [{ role: 'user', content: 'ping' }] });
  /* T15 budget guard (docs/241): the probe is a paid call too. Fail-closed: refused → not probed. */
  const spend = require('./api-spend.js');
  let g = null;
  try { g = spend.guard('P2'); } catch (e) { g = { allowed: false, reason: `guard error: ${e.message}` }; }
  if (!g || g.allowed !== true) {
    return { name, vars, status: 'UNREACHABLE', shape: shapeOf(key),
             detail: `not probed: the API budget guard refused the paid call (${(g && g.reason) || 'no answer'})` };
  }
  /* Optional gateway/reseller base URL (https only, e.g. https://claude.opuscode.pro/api); unset = direct Anthropic. */
  const target = { hostname: 'api.anthropic.com', path: '/v1/messages' };
  try {
    const b = String(env('ANTHROPIC_BASE_URL') || '').trim();
    if (b) { const u = new URL(b); if (u.protocol === 'https:') { target.hostname = u.host; target.path = u.pathname.replace(/\/+$/, '') + '/v1/messages'; } }
  } catch (_) { /* invalid URL: keep the default */ }
  const auth = target.hostname === 'api.anthropic.com' ? { 'x-api-key': key } : { authorization: 'Bearer ' + key };
  const r = await post({ ...target, method: 'POST',
    headers: { 'content-type': 'application/json', ...auth,
               'anthropic-version': '2023-06-01', 'content-length': Buffer.byteLength(body) } }, body);

  if (r.status === null) return { name, vars, status: 'UNREACHABLE', detail: scrub(r.error), shape: shapeOf(key) };
  if (r.status === 200) {
    try {
      const u = (typeof r.body === 'string' ? JSON.parse(r.body) : r.body || {}).usage;
      if (u) spend.record('anthropic', probeModel, u.input_tokens, u.output_tokens, { priority: 'P2', purpose: 'preflight-probe' });
    } catch (e) { console.error('[preflight] api-spend record failed:', e.message); }
  }
  if (r.status === 200) return { name, vars, status: 'READY', detail: 'a real request succeeded', shape: shapeOf(key) };
  /* A Claude subscription is not an API key. An operator who has only the former
     should turn the integration off, not go looking for a replacement key. */
  return { name, vars, status: 'REJECTED', shape: shapeOf(key),
           detail: `HTTP ${r.status} — ${jsonMsg(r.body)} If you have no Anthropic API key (a Claude `
                 + 'subscription is not one), set CLAUDE_AI_ENABLED=false instead.' };
}

async function upstox() {
  const name = 'Upstox — market feed and account';
  const vars = ['UPSTOX_ACCESS_TOKEN', 'UPSTOX_API_KEY', 'UPSTOX_API_SECRET'];
  const token = env('UPSTOX_ACCESS_TOKEN');
  if (!token) return { name, vars, status: 'ABSENT', detail: 'UPSTOX_ACCESS_TOKEN is not set — no live chain, no live index quotes' };

  const r = await post({ hostname: 'api.upstox.com', method: 'GET',
    path: '/v2/market-quote/ltp?instrument_key=' + encodeURIComponent('NSE_INDEX|Nifty 50'),
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } }, null);

  if (r.status === null) return { name, vars, status: 'UNREACHABLE', detail: scrub(r.error), shape: shapeOf(token) };
  if (r.status === 200) {
    const extra = (!env('UPSTOX_API_KEY') || !env('UPSTOX_API_SECRET'))
      ? ' — but UPSTOX_API_KEY/SECRET are absent, so the token cannot be refreshed automatically and '
        + 'will need replacing by hand when it expires'
      : '';
    /* THE QUOTE PROVES THE TOKEN. IT DOES NOT PROVE THE ACCOUNT.
       Measured 2026-09-14: this check graded Upstox READY because the market-quote
       endpoint returned 200 — while profile, funds, positions, holdings, the order
       book and the trade book ALL returned HTTP 401, "permitted only when requested
       from the static IP configured in your account". Reconciliation sat at
       UNAVAILABLE and this file said READY. Presence is not readiness, again: a
       credential that works for half its job is not ready for the other half.
       So a second request is spent on an account endpoint, and both scopes are
       reported and never merged into one word. */
    const a = await post({ hostname: 'api.upstox.com', method: 'GET', path: '/v2/user/profile',
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } }, null);
    const account = classifyUpstoxAccount(a.status, a.body, a.error);
    if (account.scope === 'READY') {
      return { name, vars, status: 'READY', scopes: { data: 'READY', account: 'READY' },
               detail: 'a real quote request and a real account request both succeeded' + extra,
               shape: shapeOf(token) };
    }
    return { name, vars, status: account.scope, cause: account.cause,
             scopes: { data: 'READY', account: account.scope },
             detail: account.detail + extra, shape: shapeOf(token) };
  }
  return { name, vars, status: 'REJECTED', detail: `HTTP ${r.status} — ${jsonMsg(r.body)}`, shape: shapeOf(token) };
}

/* Pure, so the classification is testable without a network.
   A static-IP refusal is REJECTED — the service answered and refused — but its
   CAUSE is not the credential, and the one piece of advice this file prints for
   REJECTED ("replace the value in .env") would send the operator to break a token
   that works. So the cause is carried separately and the advice follows it. */
function classifyUpstoxAccount(status, body, error) {
  if (status === null || status === undefined) {
    return { scope: 'UNREACHABLE', cause: 'NETWORK',
             detail: `market data works, but the account request got no answer: ${scrub(error)}` };
  }
  if (status === 200) return { scope: 'READY', cause: null, detail: 'the account request succeeded' };
  if (/static IP/i.test(String(body || ''))) {
    return { scope: 'REJECTED', cause: 'IP_NOT_WHITELISTED',
             detail: 'the TOKEN IS VALID — market data works. Every ACCOUNT API (profile, funds, positions, '
                   + 'orders) is refused because this request did not come from the static IP registered in '
                   + 'your Upstox developer app. Do NOT replace the token. Register this machine\'s public IP '
                   + 'there, or run from the machine whose IP is registered.' };
  }
  return { scope: 'REJECTED', cause: 'ACCOUNT_REFUSED',
           detail: `market data works, but the account API refused: HTTP ${status} — ${jsonMsg(body)}` };
}

/**
 * Dhan — the broker this bot now reads its market data from.
 *
 * Added 2026-09-25. Until then this file graded UPSTOX and said nothing at all about
 * Dhan, so the credential that every live price depends on was the one credential
 * nobody checked. Two scopes are spent and reported separately, for the same reason
 * the Upstox check does it: a token that answers for quotes and is refused for the
 * account is not "ready", it is half ready, and merging those into one word is how
 * reconciliation sat UNAVAILABLE while a preflight said READY.
 *
 * No credential value is printed. The PIN and the TOTP secret are never sent anywhere
 * by this check — it verifies the token that is already minted and does not mint one,
 * because a preflight that quietly rotates a credential is not a preflight.
 */
async function dhan() {
  const name = 'Dhan — market feed and account';
  const vars = ['DHAN_CLIENT_CODE', 'DHAN_PIN + DHAN_TOTP_SECRET (token: data/dhan-token.json via dhan-auth, docs/240)'];
  let auth;
  try { auth = require('./dhan-auth.js'); }
  catch (e) { return { name, vars, status: 'ABSENT', detail: `dhan-auth is not loadable: ${scrub(e.message)}` }; }

  const client = env('DHAN_CLIENT_CODE') || env('DHAN_CLIENT_ID');
  if (!client) return { name, vars, status: 'ABSENT', detail: 'DHAN_CLIENT_CODE is not set — no live chain, no live index quotes' };

  let stored = null;
  try { stored = auth.readStored(); } catch (_) { stored = null; }
  /* docs/240: the TokenManager's store is the only source; DHAN_ACCESS_TOKEN is not read. */
  const token = stored && stored.token;
  if (!token) {
    return { name, vars, status: 'ABSENT',
             detail: 'no access token in data/dhan-token.json — the bot mints one at boot from the PIN and TOTP secret; run the server' };
  }

  const head = { Accept: 'application/json', 'access-token': token, 'client-id': client };
  const base = String(process.env.DHAN_BASE_URL || 'https://api.dhan.co').replace(/^https?:\/\//, '').replace(/\/+$/, '');

  /* scope 1: market data */
  const q = await post({ hostname: base, method: 'POST', path: '/v2/marketfeed/ltp',
    headers: { ...head, 'Content-Type': 'application/json' } }, JSON.stringify({ IDX_I: [13] }));
  if (q.status === null) return { name, vars, status: 'UNREACHABLE', detail: scrub(q.error), shape: shapeOf(token) };

  /* Dhan answers HTTP 200 even when it refuses, so the BODY decides, not the status. */
  const refusedBody = (b) => /DH-90[0-9]|Invalid|Unauthor|expired/i.test(String(b || ''));
  /* A RATE LIMIT IS NOT A BAD CREDENTIAL.
     Measured 2026-09-25 on the first run of this check: Dhan answered 429 because the
     live server and a tool were reading on the same account, and this file duly told
     the operator to "replace the value in .env" — advice that would have destroyed a
     working credential to fix a queue. The refusal has to be classified by its cause,
     which is the lesson the Upstox branch below already carries in writing. */
  const throttled = (r) => r.status === 429 || /too many|rate limit|\b805\b/i.test(String(r.body || ''));
  if (throttled(q)) {
    return { name, vars, status: 'UNREACHABLE', cause: 'RATE_LIMITED',
             detail: 'the broker throttled this check (HTTP 429) — the credential was never judged. Dhan counts per ACCOUNT, so the running bot and this check compete; re-run it when the bot is stopped, or outside market hours.',
             shape: shapeOf(token) };
  }
  const dataOk = q.status === 200 && !refusedBody(q.body);
  if (!dataOk) {
    return { name, vars, status: 'REJECTED', cause: 'TOKEN',
             detail: `market data refused — HTTP ${q.status}, ${jsonMsg(q.body)} The token is minted daily from the PIN and TOTP secret; check those, not the token.`,
             shape: shapeOf(token) };
  }

  /* scope 2: the account */
  const f = await post({ hostname: base, method: 'GET', path: '/v2/fundlimit', headers: head }, null);
  if (throttled(f)) {
    return { name, vars, status: 'READY', scopes: { data: 'READY', account: 'UNKNOWN' },
             detail: 'market data works; the account scope was throttled (HTTP 429) and therefore NOT checked — it is unknown, not broken',
             shape: shapeOf(token) };
  }
  const accountOk = f.status === 200 && !refusedBody(f.body);
  if (accountOk) {
    return { name, vars, status: 'READY', scopes: { data: 'READY', account: 'READY' },
             detail: 'a real quote request and a real account request both succeeded', shape: shapeOf(token) };
  }
  return { name, vars, status: 'REJECTED', cause: 'ACCOUNT_SCOPE', scopes: { data: 'READY', account: 'REJECTED' },
           detail: `market data works; the account endpoint refused — HTTP ${f.status}, ${jsonMsg(f.body)} Reads are fine, reconciliation and funds are not. Do NOT replace a token that just answered a quote.`,
           shape: shapeOf(token) };
}

async function yahoo() {
  const name = 'Yahoo Finance — per-stock price and volume';
  const vars = ['(no credential)'];
  /* No key, but it is the source the three DOWN-capture gates run on, so a
     preflight that omitted it would call the system ready when the gates
     could not evaluate. */
  try {
    const YahooFinance = require('yahoo-finance2').default;
    const yf = new YahooFinance({ suppressNotices: ['yahooSurvey'] });
    const q = await yf.quote('RELIANCE.NS', undefined, { validateResult: false });
    if (q && Number.isFinite(Number(q.regularMarketPrice))) {
      return { name, vars, status: 'READY', detail: 'a real per-stock quote came back — the already-priced, '
             + 'contradiction and confirmation gates can evaluate' };
    }
    return { name, vars, status: 'REJECTED', detail: 'a response came back with no usable price' };
  } catch (e) {
    return { name, vars, status: 'UNREACHABLE', detail: scrub(e.message) };
  }
}

/** Length and character classes only. Enough to spot a placeholder, not enough to use. */
function shapeOf(v) {
  const s = String(v);
  const cls = [];
  if (/[a-z]/.test(s)) cls.push('a-z');
  if (/[A-Z]/.test(s)) cls.push('A-Z');
  if (/[0-9]/.test(s)) cls.push('0-9');
  if (/[^A-Za-z0-9]/.test(s)) cls.push('symbols');
  return `${s.length} chars · ${cls.join(', ') || 'none'}`;
}

/* ── report ─────────────────────────────────────────────────────────────────*/

const COLOUR = { READY: 32, REJECTED: 31, UNREACHABLE: 33, ABSENT: 90 };

async function run() {
  return Promise.all([anthropic(), dhan(), upstox(), yahoo()]);
}

if (require.main === module) {
  (async () => {
    console.log('\n  preflight: credentials — does each one actually WORK?\n');
    console.log(c(90, '  Presence is not readiness. Each check below spends one real request.'));
    console.log(c(90, '  No credential value is printed, here or in any error.\n'));

    const rows = await run();
    for (const r of rows) {
      console.log(`  ${c(COLOUR[r.status], r.status.padEnd(12))} ${r.name}`);
      console.log(`  ${' '.repeat(12)} ${c(90, r.vars.join(', '))}`);
      if (r.shape) console.log(`  ${' '.repeat(12)} ${c(90, 'shape: ' + r.shape)}`);
      console.log(`  ${' '.repeat(12)} ${r.detail}\n`);
    }

    const rejected = rows.filter((r) => r.status === 'REJECTED');
    const unreachable = rows.filter((r) => r.status === 'UNREACHABLE');
    const absent = rows.filter((r) => r.status === 'ABSENT');

    if (rejected.length) {
      /* The advice follows the CAUSE. Telling the operator to replace a token that
         works, because the refusal was about where the request came from, is how a
         working integration gets broken while trying to fix it. */
      const ipOnly = rejected.filter((r) => r.cause === 'IP_NOT_WHITELISTED');
      const badKey = rejected.filter((r) => r.cause !== 'IP_NOT_WHITELISTED');
      console.log(`  ${c(31, '✗ ' + rejected.length + ' REJECTED')} — the service answered and refused.`);
      if (badKey.length) {
        console.log(`    Replace the value in .env for: ${badKey.map((r) => r.name).join('; ')}.`);
        console.log('    Do not paste it into a chat or a commit.');
      }
      if (ipOnly.length) {
        console.log(`    Do NOT replace the token for: ${ipOnly.map((r) => r.name).join('; ')}.`);
        console.log('    Register this machine\'s public IP as the static IP in the broker\'s developer app.');
      }
      console.log('');
      process.exit(1);
    }
    if (unreachable.length) {
      console.log(`  ${c(33, '⚠ ' + unreachable.length + ' UNREACHABLE')} — no answer at all. That is a connection`);
      console.log('    problem, not a credential problem. Check the network before changing keys.\n');
      process.exit(2);
    }
    console.log(`  ${c(32, '✓ everything configured is READY')}`
      + (absent.length ? c(90, ` (${absent.length} not configured — see above)`) : '') + '\n');
    process.exit(0);
  })();
}

module.exports = { run, anthropic, upstox, yahoo, shapeOf, scrub, classifyUpstoxAccount };
