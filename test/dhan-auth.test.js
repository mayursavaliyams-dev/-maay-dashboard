'use strict';
/**
 * dhan-auth — a daily token without a browser, and a check that uses it (docs/180).
 * Run: node test/dhan-auth.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary @test:integration
 *
 * WHAT THIS GUARDS
 *
 *   1. The TOTP generator is the real RFC 6238 one, proven on its published vectors.
 *   2. A token is judged by USING it, not by the date written inside it.
 *   3. "The broker could not be reached" is NEVER read as "the token is invalid".
 *      That mistake would mint a token on every network hiccup, burn the daily
 *      quota, and hide the actual fault.
 *   4. Nothing that could compromise the account — the PIN, the TOTP secret, a
 *      generated code, or the token — appears in any status, error or log line.
 *
 * No network call is made here: every broker reply is a stub.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const A = require(path.join(ROOT, 'dhan-auth.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

/* a JWT with a chosen expiry — only the middle part matters here */
const jwt = (expMs) => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64({ exp: Math.floor(expMs / 1000), dhanClientId: '1100000000' })}.signature`;
};
const reply = (status, body) => ({ status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

console.log('dhan-auth\n');

(async () => {

/* ── §1 TOTP ─────────────────────────────────────────────────────────────── */
console.log('  §1 — the code generator is the standard one');
{
  const S = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';     // RFC 6238 "12345678901234567890"
  const vectors = [[59000, '287082'], [1111111109000, '081804'], [1234567890000, '005924'], [2000000000000, '279037']];
  ok(vectors.every(([t, want]) => A.totp(S, t) === want), 'all four published RFC 6238 vectors match');
  ok(A.totp(S, 59000) !== A.totp(S, 89000), 'a later 30-second window gives a different code');
  /* one window is [990s, 1020s); 1000s and 1015s are both inside it */
  ok(A.totp(S, 1000_000) === A.totp(S, 1015_000), 'and the code holds still inside its own window');
  ok(A.totp(S, 1019_999) !== A.totp(S, 1020_000), 'while crossing the window boundary changes it');
  assert.throws(() => A.base32Decode('not base32!!'), /base32/, 'a bad secret is rejected');
  ok(true, 'a secret that is not base32 is refused with a reason, not silently turned into a wrong code');
  assert.throws(() => A.base32Decode(''), /empty/);
  ok(true, 'an empty secret is refused too');
  ok(A.secondsLeftInWindow(0) === 30 && A.secondsLeftInWindow(29000) === 1, 'the window countdown is right, so a code about to die is not sent');
}

/* ── §2 the expiry inside the token ──────────────────────────────────────── */
console.log('\n  §2 — reading a token\'s own date');
{
  const t = jwt(Date.parse('2026-09-25T13:10:36Z'));
  ok(A.expiryOf(t) === Date.parse('2026-09-25T13:10:36Z'), 'a JWT expiry is read');
  ok(A.expiryOf('not-a-jwt') === null && A.expiryOf('') === null, 'anything that is not a JWT gives null — never a guessed date');
}

/* ── §3 verify: the three states that must stay apart ────────────────────── */
console.log('\n  §3 — valid, refused, unreachable are three different answers');
{
  const good = await A.verify('x', { fetchImpl: async () => reply(200, { dhanClientId: '1100000000', availabelBalance: 0 }) });
  ok(good.state === 'valid', 'a normal answer means the token is accepted');
  const bad = await A.verify('x', { fetchImpl: async () => reply(401, { errorMessage: 'Invalid Authentication', errorCode: 'DH-901' }) });
  ok(bad.state === 'refused' && /Invalid Authentication/.test(bad.why), 'a rejection is REFUSED, and carries the broker\'s own words');
  const down = await A.verify('x', { fetchImpl: async () => { throw new Error('The operation was aborted due to timeout'); } });
  ok(down.state === 'unreachable' && /timeout/.test(down.why), 'a timeout is UNREACHABLE — not a verdict on the token');
  const server = await A.verify('x', { fetchImpl: async () => reply(503, 'gateway down') });
  ok(server.state === 'unreachable', 'a 5xx is the broker being unwell, also UNREACHABLE');
  ok((await A.verify('')).state === 'refused', 'no token at all is refused without a call');
}

/* ── §4 ensureValid: mint only when the broker actually refused ──────────── */
console.log('\n  §4 — a new token is minted only when the old one was refused');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dhan-'));
  const OLD = { ...process.env };
  process.env.DATA_DIR = tmp;
  process.env.DHAN_CLIENT_CODE = '1100000000';
  process.env.DHAN_PIN = '123456';
  process.env.DHAN_TOTP_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  delete process.env.DHAN_ACCESS_TOKEN;

  const live = jwt(Date.now() + 20 * 3600e3);
  const fresh = jwt(Date.now() + 24 * 3600e3);
  A.writeStored(live, 'test');

  let mints = 0, verifies = 0;
  const stub = (verdicts) => async (url) => {
    if (String(url).includes('generateAccessToken')) { mints++; return reply(200, { accessToken: fresh }); }
    verifies++; return verdicts[Math.min(verifies - 1, verdicts.length - 1)];
  };

  const okRun = await A.ensureValid({ fetchImpl: stub([reply(200, { dhanClientId: '1100000000' })]) });
  ok(okRun.ok && okRun.verified && okRun.minted === false && mints === 0,
    'a stored token the broker accepts is used as it is — nothing is minted');

  mints = 0; verifies = 0;
  const refusedRun = await A.ensureValid({ fetchImpl: stub([reply(401, { errorMessage: 'Invalid Authentication' }), reply(200, { dhanClientId: '1100000000' })]) });
  ok(refusedRun.ok && refusedRun.minted === true && mints === 1, 'a REFUSED token is replaced — once, not in a loop');
  ok(/Invalid Authentication/.test(refusedRun.replacedBecause || ''), 'and the answer says why it was replaced');

  mints = 0; verifies = 0;
  const downRun = await A.ensureValid({ fetchImpl: async (url) => {
    if (String(url).includes('generateAccessToken')) { mints++; return reply(200, { accessToken: fresh }); }
    throw new Error('getaddrinfo ENOTFOUND api.dhan.co');
  } });
  ok(downRun.ok === false && downRun.unreachable === true && mints === 0,
    'THE ONE THAT MATTERS: the broker unreachable mints NOTHING — "could not ask" is not "not valid"');
  ok(downRun.token === A.readStored().token, 'and the token we already hold is handed back, because it may be perfectly good');

  mints = 0; verifies = 0;
  const stillBad = await A.ensureValid({ fetchImpl: stub([reply(401, { errorMessage: 'Invalid Authentication' }), reply(401, { errorMessage: 'Invalid Authentication' })]) });
  ok(stillBad.ok === false && stillBad.minted === true && mints === 1 && /still refuses/.test(stillBad.message),
    'a brand-new token the broker still refuses is reported as such, and minting does not repeat');

  /* CHANGED 2026-10-11 (docs/240, owner: "all must use the shared TokenManager only"): a pasted
     DHAN_ACCESS_TOKEN no longer wins — it is ignored, and token-sources.js flags it at startup. */
  process.env.DHAN_ACCESS_TOKEN = jwt(Date.now() + 10 * 3600e3);
  const pasted = await A.current();
  ok(pasted.token === A.readStored().token && pasted.token !== process.env.DHAN_ACCESS_TOKEN && pasted.source === 'data/dhan-token.json',
    'a token pasted in .env is IGNORED — the TokenManager store is the one source (docs/240)');
  ok(A.status().pastedTokenSet === true && A.view().legacyEnvSet === true, 'but its presence is reported (status/view), so the startup check can flag it');
  delete process.env.DHAN_ACCESS_TOKEN;

  /* the refusal when nothing is configured */
  delete process.env.DHAN_PIN;
  const noCreds = await A.mint({});
  ok(noCreds.ok === false && noCreds.step === 'credentials' && /DHAN_PIN/.test(noCreds.message), 'a missing credential is named, not guessed around');

  process.env = OLD;
  fs.rmSync(tmp, { recursive: true, force: true });
}

/* ── §5 nothing secret leaks ─────────────────────────────────────────────── */
console.log('\n  §5 — a status or an error never carries the account');
{
  const OLD = { ...process.env };
  process.env.DHAN_CLIENT_CODE = '1100000000';
  process.env.DHAN_PIN = '987654';
  process.env.DHAN_TOTP_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
  const st = JSON.stringify(A.status());
  ok(!st.includes('987654'), 'the PIN is not in the status');
  ok(!st.includes('JBSWY3DPEHPK3PXP'), 'the TOTP secret is not in the status');
  ok(/pinSet|totpSecretSet/.test(st), 'the status says only WHETHER they are set');
  const refused = await A.mint({ fetchImpl: async () => reply(200, { message: 'Unauthorized Request', status: 'error' }) });
  ok(refused.ok === false && !JSON.stringify(refused).includes('987654'), 'a refusal message carries no PIN');
  ok(/Unauthorized Request/.test(refused.message), 'it carries the broker\'s own words instead');
  const src = fs.readFileSync(path.join(ROOT, 'dhan-auth.js'), 'utf8');
  ok(!/console\.(log|warn|error)/.test(src), 'and the module prints nothing at all — a caller decides what is shown');
  process.env = OLD;
}

/* ── §6 wired ────────────────────────────────────────────────────────────── */
console.log('\n  §6 — wired');
{
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  ok(/_dhanTokenCheck\('boot'\)/.test(server), 'the server checks the token at start-up');
  /* 2026-10-10 (S1 step 1): the periodic check moved from its own setInterval onto the
     shared minute tick (timer ratchet, test/fo-resolver). Same period
     (DHAN_TOKEN_CHECK_MIN, min 5, default 30). Asserted: it is registered, AND the shared
     runner is actually driven by a live setInterval — a registry nobody ticks would pass
     the first half alone. */
  ok(/_onSharedTick\('dhan-token',\s*Math\.max\(5, Number\(process\.env\.DHAN_TOKEN_CHECK_MIN \|\| 30\)\) \* 60000,\s*\(\) => _dhanTokenCheck\('periodic'\)\)/.test(server)
    && /setInterval\(\(\) => \{ _persistOptHLDay\(\); _runSharedTicks\(\); \}, 60 \* 1000\)/.test(server),
    'and keeps checking, because a 24-hour token expires inside a running session');
  ok(/app\.get\('\/api\/dhan\/token'/.test(server) && /app\.post\('\/api\/dhan\/token\/refresh'/.test(server), 'its state can be read, and a refresh can be asked for');
  /* CHANGED 2026-10-11 (docs/240): broker-token reads Dhan from the TokenManager, not a variable */
  const bt = fs.readFileSync(path.join(ROOT, 'broker-token.js'), 'utf8');
  ok(!/dhan:\s*'DHAN_ACCESS_TOKEN'/.test(bt) && /name === 'dhan'[\s\S]{0,400}require\('\.\/dhan-auth'\)\.view\(\)/.test(bt),
    'broker-token reads the Dhan token through dhan-auth.view() (the TokenManager), not DHAN_ACCESS_TOKEN');
}

/* ── §N no mint during the trading session (Claude chat ORDER-1830) ───────── */
console.log('  §N — token refresh window');
{
  const at = (d, h, m) => Date.UTC(2026, 10, d, h, m) - 5.5 * 3600e3;    // IST wall clock -> epoch
  const D = A.refreshDecision;
  ok(D(2.9, at(25, 10, 0)).mint === false, 'trading day 10:00, 2.9 h left: NO mint (was minting at <= 3 h)');
  ok(D(0.33, at(25, 10, 0)).mint === true && D(0.33, at(25, 10, 0)).rule === 'EMERGENCY', 'trading day 10:00, 20 min left: EMERGENCY mint');
  ok(D(2.5, at(25, 15, 41)).mint === true, 'trading day 15:41, 2.5 h left: mint (<= 3 h rule)');
  ok(D(3.5, at(25, 15, 41)).mint === false, 'trading day 15:41, 3.5 h left: no mint yet');
  ok(D(2.9, at(24, 10, 0)).mint === true, 'holiday 10:00, 2.9 h left: mint (<= 3 h rule)');
  ok(D(2.9, at(25, 8, 30)).mint === true, 'trading day 08:30 (before the session): <= 3 h rule');
  ok(D(null, at(25, 10, 0)).mint === false, 'unknown expiry: never mints here');
}

console.log(`\n${pass} assertions passed`);

})().catch((e) => { console.error(e); process.exit(1); });
