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

  const body = JSON.stringify({ model: process.env.CLAUDE_MODEL || 'claude-haiku-4-5-20251001',
                                max_tokens: 4, messages: [{ role: 'user', content: 'ping' }] });
  const r = await post({ hostname: 'api.anthropic.com', path: '/v1/messages', method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key,
               'anthropic-version': '2023-06-01', 'content-length': Buffer.byteLength(body) } }, body);

  if (r.status === null) return { name, vars, status: 'UNREACHABLE', detail: scrub(r.error), shape: shapeOf(key) };
  if (r.status === 200) return { name, vars, status: 'READY', detail: 'a real request succeeded', shape: shapeOf(key) };
  return { name, vars, status: 'REJECTED', detail: `HTTP ${r.status} — ${jsonMsg(r.body)}`, shape: shapeOf(key) };
}

async function telegram() {
  const name = 'Telegram — alert delivery';
  const vars = ['TELEGRAM_ENABLED', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'];
  const token = env('TELEGRAM_BOT_TOKEN');
  const chat = env('TELEGRAM_CHAT_ID');
  const on = String(env('TELEGRAM_ENABLED') || '').toLowerCase() === 'true';

  if (!token) return { name, vars, status: 'ABSENT', detail: 'TELEGRAM_BOT_TOKEN is not set — every send returns DISABLED and is counted' };
  if (!chat) return { name, vars, status: 'ABSENT', detail: 'a token without TELEGRAM_CHAT_ID has nowhere to send', shape: shapeOf(token) };
  if (!on) return { name, vars, status: 'ABSENT', detail: 'token and chat are set but TELEGRAM_ENABLED is not "true"', shape: shapeOf(token) };

  /* getMe proves the token. It does not prove the chat id, and this says so
     rather than implying a message would arrive. */
  const r = await post({ hostname: 'api.telegram.org', path: `/bot${token}/getMe`, method: 'GET' }, null);
  if (r.status === null) return { name, vars, status: 'UNREACHABLE', detail: scrub(r.error), shape: shapeOf(token) };
  if (r.status === 200) {
    return { name, vars, status: 'READY', shape: shapeOf(token),
             detail: 'the bot token is valid. NOTE: this does not prove TELEGRAM_CHAT_ID is right — '
                   + 'only an actual send does. Use POST /api/alerts/test for that.' };
  }
  return { name, vars, status: 'REJECTED', detail: `HTTP ${r.status} — ${jsonMsg(r.body)}`, shape: shapeOf(token) };
}

async function upstox() {
  const name = 'Upstox — the market feed';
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
    return { name, vars, status: 'READY', detail: 'a real quote request succeeded' + extra, shape: shapeOf(token) };
  }
  return { name, vars, status: 'REJECTED', detail: `HTTP ${r.status} — ${jsonMsg(r.body)}`, shape: shapeOf(token) };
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
  return Promise.all([anthropic(), telegram(), upstox(), yahoo()]);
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
      console.log(`  ${c(31, '✗ ' + rejected.length + ' credential(s) REJECTED')} — the service answered and refused them.`);
      console.log('    Replace the value in .env. Do not paste it into a chat or a commit.\n');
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

module.exports = { run, anthropic, telegram, upstox, yahoo, shapeOf, scrub };
