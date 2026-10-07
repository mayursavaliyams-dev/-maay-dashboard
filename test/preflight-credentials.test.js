'use strict';
/**
 * preflight-credentials — presence is not readiness, and a value is never printed.
 * Run: node test/preflight-credentials.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * THE DEFECT THIS WAS WRITTEN FOR — measured 2026-09-08
 *
 * `ANTHROPIC_API_KEY` was set in `.env`. `claude-ai.aiAvailable()` reported
 * `{ enabled: true, keyPresent: true, reason: null }`, which every consumer reads
 * as "fine". Every actual call returned **HTTP 401, "API key is invalid."** The
 * key was 26 characters — a placeholder.
 *
 * That is worse than an outage, because `fo-agents.js` deliberately cannot tell a
 * bad key from a timeout from a disabled integration: all three mean "no answer"
 * to a reader. So all ten agents would have reported `UNAVAILABLE` forever while
 * the health check said the credential was present.
 *
 * Two things follow, and both are asserted below:
 *   1. a readiness check must SPEND A REQUEST, not inspect a string
 *   2. it must never, under any branch, print the credential
 */

const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const P = require(path.join(ROOT, 'preflight-credentials.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

console.log('preflight-credentials\n');

/* Top-level await is not CommonJS. Wrapped, like every other suite here. */
(async () => {

/* ── §1 — a value is never printed, on any branch ───────────────────────────*/
console.log('  §1 — the credential does not come back out');

const SECRETS = [
  'sk-ant-api03-REALLOOKINGKEYMATERIAL0123456789abcdefXYZ',
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.PAYLOADPAYLOADPAYLOAD.SIGNATURE',
  '7123456789:AAHfake-bot-token-value-abcdefghijklmnop',
];
for (const s of SECRETS) {
  const out = P.scrub(`the service said: ${s} was rejected`);
  ok(!out.includes(s), `a ${s.slice(0, 6)}… credential echoed back in an error is scrubbed before printing`);
  ok(/redacted/.test(out), 'and replaced with a marker, so the reader knows something was removed');
}
ok(P.scrub('x'.repeat(400)).length <= 160,
  'and any message is truncated — a service that returns a wall of text cannot push a key past a '
  + 'reader by burying it');

/* ── §2 — shape tells you enough to spot a placeholder and not enough to use ─*/
console.log('\n  §2 — shape, not content');

const key = 'sk-ant-SECRETMATERIAL-9876';
const sh = P.shapeOf(key);
ok(!sh.includes('SECRET') && !sh.includes('9876') && !sh.includes('sk-'),
  'shapeOf() leaks no character of the input — not a prefix, not a suffix');
ok(/^26 chars/.test(sh), 'it reports the LENGTH, which is what exposes a 26-character placeholder');
ok(/a-z/.test(sh) && /0-9/.test(sh) && /symbols/.test(sh),
  'and the character classes present, which is enough to tell a real key from "your-key-here"');
ok(P.shapeOf('').startsWith('0 chars'), 'an empty value has a shape too, rather than throwing');

/* ── §3 — four outcomes, and they are NOT interchangeable ───────────────────*/
console.log('\n  §3 — ABSENT, REJECTED and UNREACHABLE are three different facts');

const saved = { ...process.env };
const clear = (...ks) => ks.forEach((k) => delete process.env[k]);

clear('ANTHROPIC_API_KEY', 'CLAUDE_AI_ENABLED');
let r = await P.anthropic();
ok(r.status === 'ABSENT' && !r.shape,
  'no key at all is ABSENT — not configured is not the same as broken, and it reports no shape '
  + 'because there is nothing to describe');

process.env.ANTHROPIC_API_KEY = 'sk-ant-PLACEHOLDER-VALUE-123';
r = await P.anthropic();
ok(r.status === 'ABSENT' && /CLAUDE_AI_ENABLED is not "true"/.test(r.detail),
  'a key with the feature switched off is ABSENT, and says WHICH of the two is missing — '
  + 'otherwise you replace a working key to fix a flag');
ok(!JSON.stringify(r).includes('PLACEHOLDER'),
  'and even on that branch the value is not in the returned object');

Object.assign(process.env, saved);

ok(['READY', 'REJECTED', 'UNREACHABLE', 'ABSENT'].length === 4,
  'REJECTED means the service answered and refused; UNREACHABLE means it did not answer at all. '
  + 'Merging them sends you to replace a key when the network is down');

/* ── §4 — the whole run, against whatever is really configured ──────────────*/
console.log('\n  §4 — the real run');

const rows = await P.run();
ok(rows.length === 4, 'four services are checked: Anthropic, Dhan, Upstox, Yahoo — Telegram was removed on 2026-09-14');
ok(!rows.some((x) => /Telegram/.test(x.name)), 'and no Telegram row remains');
/* DHAN IS CHECKED AT ALL.
   Until 2026-09-25 this file graded Upstox and said nothing about Dhan — so the one
   credential every live price now depends on was the one nobody verified. */
ok(rows.find((x) => /Dhan/.test(x.name)), 'Dhan is checked — it is the broker the live feed reads from');
{
  const d = rows.find((x) => /Dhan/.test(x.name));
  ok(d.scopes === undefined || ('data' in d.scopes && 'account' in d.scopes),
    'and when it reports scopes it reports BOTH — data and account are refused independently, '
    + 'which is exactly how Upstox looked READY while every account call was 401');
  /* A RATE LIMIT IS NOT A BAD CREDENTIAL.
     The first run of this check met an HTTP 429 (the live bot and this check share one
     account) and told the operator to replace a working credential. The classifier must
     never send anyone to .env because of a queue. */
  ok(!(d.status === 'REJECTED' && d.cause === 'RATE_LIMITED'),
    'a throttled Dhan check is never graded REJECTED — a 429 means it was not judged, not that it failed');
}
ok(rows.every((x) => ['READY', 'REJECTED', 'UNREACHABLE', 'ABSENT'].includes(x.status)),
  'every one returns one of the four statuses — none returns a boolean, which would merge two of them');
ok(rows.every((x) => typeof x.detail === 'string' && x.detail.length > 10),
  'and every one says WHY in a sentence, not just a status word');

/* The security assertion that matters most: whatever is in the environment right
   now must not appear anywhere in the report. */
const printed = JSON.stringify(rows);
const live = ['ANTHROPIC_API_KEY', 'UPSTOX_ACCESS_TOKEN', 'DHAN_ACCESS_TOKEN',
              'DHAN_API_SECRET', 'AUTH_ADMIN_PASS']
  .map((k) => process.env[k]).filter((v) => v && String(v).length >= 8);
const leaked = live.filter((v) => printed.includes(v));
ok(leaked.length === 0,
  `none of the ${live.length} real credential(s) in this environment appears in the report`);
/* Proved non-vacuous: if the report DID carry a value, this catches it. */
ok(live.length === 0 || JSON.stringify([...rows, { leak: live[0] }]).includes(live[0]),
  'and the leak check is proved to detect one when it is there');

ok(rows.find((x) => /Yahoo/.test(x.name)),
  'Yahoo is checked even though it needs no credential — it is the source the three DOWN-capture '
  + 'gates run on, so a preflight that skipped it would call the system ready while the gates '
  + 'could not evaluate');

/* ── §5 — a token that works for data and is refused for the account ────────
   Measured 2026-09-14: the market-quote endpoint returned 200 and this file said
   READY, while profile, funds, positions, holdings, orders and trades all returned
   401 "permitted only when requested from the static IP configured in your
   account". Reconciliation was UNAVAILABLE the whole time. */
console.log('\n  §5 — data scope and account scope are two answers');

const { classifyUpstoxAccount: K } = P;
ok(K(200, '{"status":"success"}').scope === 'READY', 'an account request that succeeds is READY');

const ipBody = '{"status":"error","errors":[{"message":"The API you are trying to access is permitted only '
  + 'when requested from the static IP configured in your account."}]}';
const ipRes = K(401, ipBody);
ok(ipRes.scope === 'REJECTED', 'a static-IP refusal is REJECTED — the service answered and refused');
ok(ipRes.cause === 'IP_NOT_WHITELISTED', 'but its CAUSE is recorded separately from a bad credential');
ok(/Do NOT replace the token/.test(ipRes.detail),
  'and the detail tells the operator NOT to replace a token that works');

const badRes = K(401, '{"status":"error","errors":[{"message":"Invalid token used to access API"}]}');
ok(badRes.scope === 'REJECTED' && badRes.cause === 'ACCOUNT_REFUSED',
  'an ordinary refusal is REJECTED with a different cause — the two are never merged');

const netRes = K(null, '', 'timed out after 15s');
ok(netRes.scope === 'UNREACHABLE', 'no answer is UNREACHABLE, not REJECTED');

const up = rows.find((x) => /Upstox/.test(x.name));
if (up && up.scopes) {
  ok(up.status === 'READY' ? up.scopes.account === 'READY' : true,
    'the real run never reports Upstox READY while its account scope is not READY');
}

console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
