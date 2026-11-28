'use strict';
/* TASK C — ai-keys.js: encrypted AI API-key manager.
   @test:unit @test:security
   Run: node test/ai-keys.test.js
   - key Save → ENCRYPTED at rest (plaintext never in keys.json)
   - Invalid / short / bad-provider key → SAFE error
   - API Permissions: unauthorized (remote, auth off) → 403 loopback-only; viewer → 403
   - wrong KEK (fresh process) → safe null / DECRYPT_FAIL, never a leak
   - audit log carries only the MASKED form
   - 0 broker calls, no trading path touched */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const AK = require(path.join(ROOT, 'ai-keys.js'));

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.strictEqual(a, b, m); n++; };
const NO_NET = (prov, k) => ({ status: 'UNVERIFIED', detail: 'stubbed (no network in tests)' });

const NOW = () => Date.UTC(2026, 9, 27);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-keys-test-'));
const M = AK({ dir: tmp, now: NOW, testProvider: NO_NET });

console.log('ai-keys');

/* ── 1. save → ENCRYPTED at rest ────────────────────────────────────────── */
const s1 = M.save({ provider: 'anthropic', key: 'sk-ant-test-abc123', model: 'claude-haiku-4-5', makeDefault: true });
eq(s1.ok, true, 'save returns ok');
eq(s1.masked, 'sk-a…c123', 'masked form first4…last4');
eq(s1.default, true, 'makeDefault honored');
const keysFile = path.join(tmp, 'keys.json');
const keysJson = JSON.parse(fs.readFileSync(keysFile, 'utf8'));
eq(keysJson.defaultProvider, 'anthropic', 'default persisted');
ok(String(keysJson.providers.anthropic.enc).startsWith('v1:'), 'stored blob is the v1 encrypted form');
ok(!fs.readFileSync(keysFile, 'utf8').includes('sk-ant-test-abc123'), 'PLAINTEXT KEY NEVER in keys.json');
const secretFile = path.join(tmp, '.secret');
const kek = fs.readFileSync(secretFile, 'utf8').trim();
eq(/^[0-9a-f]{64}$/.test(kek), true, 'KEK is a 32-byte hex file');

/* in-process round-trip (the only place the plaintext exists) */
eq(M.getSecret('anthropic'), 'sk-ant-test-abc123', 'getSecret round-trips the real key');
eq(M.getSecret('nope'), null, 'unknown provider → null');

/* ── 2. invalid input → safe error ─────────────────────────────────────── */
eq(M.save({ provider: 'tesla', key: 'x'.repeat(20) }).ok, false, 'unknown provider rejected');
eq(M.save({ provider: 'openai', key: 'short' }).ok, false, 'short key rejected');
eq(M.save({ provider: 'openai' }).ok, false, 'missing key rejected');

/* ── 3. list → masked only, never the secret ───────────────────────────── */
const L = M.list();
eq(L.ok, true, 'list ok');
eq(L.providers.length, 1, 'one provider listed');
eq(L.providers[0].masked, 'sk-a…c123', 'list shows the mask');
eq(L.providers[0].keyAgeDays, 0, 'keyAgeDays from the fixed now');
ok(!JSON.stringify(L).includes('sk-ant-test-abc123'), 'list NEVER leaks the plaintext key');

/* ── 4. audit log: masked only, never plaintext ─────────────────────────── */
M.save({ provider: 'gemini', key: 'giz-gemini-key-000' });
const audit = fs.readFileSync(path.join(tmp, 'audit.jsonl'), 'utf8');
ok(audit.includes('giz-…-000'), 'audit carries the MASKED gemini key');
ok(!audit.includes('sk-ant-test-abc123'), 'audit NEVER contains the plaintext anthropic key');
ok(!audit.includes('giz-gemini-key-000'), 'audit NEVER contains the plaintext gemini key');

(async () => {   // opening of the async block closed at section 8 (restored 2026-11-29: it had been lost, the suite did not parse)
/* ── 5. wrong KEK (fresh process) → safe, no crash, no leak ─���──────────── */
fs.writeFileSync(secretFile, '00'.repeat(32) + '\n');
const MX = AK({ dir: tmp, now: NOW, testProvider: NO_NET });
eq(MX.getSecret('anthropic'), null, 'wrong KEK → getSecret null, never a crash');
const t1 = await MX.test({ provider: 'anthropic' });
eq(t1.status, 'DECRYPT_FAIL', 'test reports DECRYPT_FAIL with the reason only');
ok(!JSON.stringify(t1).includes('sk-ant'), 'decrypt failure leaks nothing of the key');
eq(MX.list().providers[0].masked, '(unreadable: secret changed or corrupt)', 'list degrades to an unreadable mask, not the key');
eq(MX.save({ provider: 'openai', key: 'sk-openai-after-kek-change' }).ok, true, 'a NEW save under the new KEK still works');
fs.writeFileSync(secretFile, kek + '\n');
eq(AK({ dir: tmp, now: NOW, testProvider: NO_NET }).getSecret('anthropic'), 'sk-ant-test-abc123', 'restored KEK decrypts the old key again');

/* ── 6. test(): NO_KEY / default UNVERIFIED / wired tester OK ─────────── */
const M2 = AK({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'ai-keys-test2-')), now: NOW, testProvider: NO_NET });
eq((await M2.test({ provider: 'anthropic' })).status, 'NO_KEY', 'no key stored → NO_KEY (not a fake PASS)');
eq((await M2.test({ provider: 'bad' })).ok, false, 'bad provider → safe error');
M2.save({ provider: 'openai', key: 'sk-openai-test-123' });
eq((await M2.test({ provider: 'openai' })).status, 'UNVERIFIED', 'stub tester → UNVERIFIED, not a fake PASS');
const M3 = AK({
  dir: fs.mkdtempSync(path.join(os.tmpdir(), 'ai-keys-test3-')),
  now: NOW,
  testProvider: (prov, k) => Promise.resolve(k === 'sk-openai-test-123' ? { status: 'OK', detail: 'live' } : { status: 'FAIL', detail: 'bad key' }),
});
M3.save({ provider: 'openai', key: 'sk-openai-test-123' });
const t3 = await M3.test({ provider: 'openai' });
eq(t3.ok, true, 'wired tester → OK when the key validates');
eq(t3.detail, 'live', 'tester detail surfaced');

/* ── 7. enable/disable/rotate/delete/default ───────────────────────────── */
eq(M2.disable('openai').ok, true, 'disable ok');
eq(M2.getSecret('openai'), null, 'disabled key → no secret handed out');
eq(M2.enable('openai').ok, true, 'enable ok');
eq(M2.getSecret('openai'), 'sk-openai-test-123', 'enabled key decrypts');
eq(M2.rotate({ provider: 'openai', key: 'sk-openai-rotated-99' }).masked, 'sk-o…d-99', 'rotate stores the NEW key, returns its mask');
eq(M2.getSecret('openai'), 'sk-openai-rotated-99', 'rotate replaced the stored key');
eq(M2.setDefault('openai').defaultProvider, 'openai', 'setDefault');
eq(M2.setDefault(null).defaultProvider, null, 'setDefault(null) clears');
eq(M2.remove('openai').ok, true, 'delete ok');
eq(M2.list().providers.length, 0, 'deleted provider gone');
eq(M2.remove('openai').ok, false, 'deleting a missing provider → safe error');
})().then(() => {

/* ── 8. HTTP gate: loopback-only (auth off) + role rules (auth on) ─────── */
function fakeApp() {
  const app = { routes: {} };
  app.get = (p, h) => { app.routes['GET ' + p] = h; };
  app.post = (p, h) => { app.routes['POST ' + p] = h; };
  app.delete = (p, h) => { app.routes['DELETE ' + p] = h; };
  return app;
}
function run(handler, req) {
  let sent = null;
  const res = { status(c) { this.code = c; return this; }, json(o) { sent = o; return this; } };
  handler(req, res);
  return { code: res.code, body: sent };
}

function httpParts() {
  /* AUTH off: remote client 403 (fail-closed), local client allowed, writes stay in tmp */
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-keys-test4-'));
  const FA = fakeApp();
  AK.mount(FA, { auth: { ENABLED: false }, dir: tmpDir, now: NOW, testProvider: NO_NET });
  ok(Object.keys(FA.routes).length >= 8, 'all ai-key routes registered (health + list + S2 verbs + POST verbs)');
  ok(Object.keys(FA.routes).includes('GET /api/ai-keys/health'), 'S2 probe route present');
  ok(Object.keys(FA.routes).includes('DELETE /api/ai-keys'), 'S2 delete verb present');
  const save = FA.routes['POST /api/ai-keys/save'];
  const remote = { socket: { remoteAddress: '203.0.113.7' }, body: { provider: 'anthropic', key: 'sk-ant-remote-try' } };
  eq(run(save, remote).code, 403, 'REMOTE client, AUTH off → 403 (loopback-only)');
  eq(run(save, remote).body.ok, false, '403 body is a safe error, no key echoed');
  const local = { socket: { remoteAddress: '127.0.0.1' }, body: { provider: 'anthropic', key: 'sk-ant-local-999' } };
  const r2 = run(save, local);
  eq(r2.code, undefined, 'LOCAL client is not 403');
  eq(r2.body.ok, true, 'local save succeeds');
  eq(run(save, { ...local, body: {} }).body.ok, false, 'empty body from local → validation error object, not a crash');
  eq(run(FA.routes['GET /api/ai-keys'], { socket: { remoteAddress: '8.8.8.8' }, body: {} }).body.ok, true, 'READ route stays open (masked only)');
  const hr = run(FA.routes['GET /api/ai-keys/health'], { socket: { remoteAddress: '8.8.8.8' } });
  eq(hr.body.built, true, 'health answers built:true');

  /* S2 verb routes: GET /api/ai-keys/test and DELETE /api/ai-keys honor the gate too */
  const delR = run(FA.routes['DELETE /api/ai-keys'], { socket: { remoteAddress: '203.0.113.7' }, query: { provider: 'anthropic' } });
  eq(delR.code, 403, 'remote DELETE → 403');
  const delL = run(FA.routes['DELETE /api/ai-keys'], { socket: { remoteAddress: '127.0.0.1' }, query: { provider: 'anthropic' } });
  eq(delL.body.ok, true, 'local delete succeeds');

  /* AUTH on: admin passes, viewer and no-token are 403 even on loopback */
  const FA2 = fakeApp();
  AK.mount(FA2, {
    now: NOW,
    dir: fs.mkdtempSync(path.join(os.tmpdir(), 'ai-keys-test5-')),
    testProvider: NO_NET,
    auth: {
      ENABLED: true,
      readToken: (req) => String(req.headers.cookie || '').replace('ag_token=', '').trim() || null,
      verifyToken: (tok) => (tok === 'admin-tok' ? { role: 'admin' } : tok === 'viewer-tok' ? { role: 'viewer' } : null),
      roleOk: (role, min) => ({ viewer: 0, trader: 1, admin: 2 }[role] >= { viewer: 0, trader: 1, admin: 2 }[min]),
    },
  });
  const s2 = FA2.routes['POST /api/ai-keys/save'];
  eq(run(s2, { headers: { cookie: 'ag_token=viewer-tok' }, body: {} }).code, 403, 'viewer role → 403');
  eq(run(s2, { headers: { cookie: 'ag_token=bogus' }, body: {} }).code, 403, 'invalid token → 403');
  eq(run(s2, { headers: {}, body: {} }).code, 403, 'no token → 403');
  const ra = run(s2, { headers: { cookie: 'ag_token=admin-tok' }, body: {} });
  eq(ra.code, undefined, 'admin passes the gate (the response is a validation error, not a 403)');
  eq(ra.body.ok, false, '…because the body was empty');

  /* S2's row shape: keyMasked / keyLast4 spellings */
  const sa = run(FA2.routes['POST /api/ai-keys'], { headers: { cookie: 'ag_token=admin-tok' }, body: { provider: 'openai', key: 'sk-openai-shaped-1' } });
  eq(sa.body.ok, true, 'S2 POST /api/ai-keys verb works for admin');
  const ls = run(FA2.routes['GET /api/ai-keys'], { headers: { cookie: 'ag_token=admin-tok' } }).body;
  eq(ls.providers.length, 1, 'one row after the S2 save');
  ok(ls.providers[0].keyMasked, 'row carries the keyMasked spelling S2 reads');
  eq(ls.providers[0].keyMasked, ls.providers[0].masked, 'keyMasked == masked');
}

/* ── 9. pure helpers on edge inputs ─────────────────────────────────────── */
function pureParts() {
  eq(AK.mask(''), '', 'empty key → empty mask');
  eq(AK.mask('abc'), '(set)', 'short set key → (set), not the value');
  const blob = AK.encWithKek(kek, 'hello');
  eq(AK.decWithKek(kek, blob), 'hello', 'enc/dec round-trip');
  assert.throws(() => AK.decWithKek('00'.repeat(32), blob), null, 'wrong KEK → GCM auth tag fails (throws, caught upstream)');
  assert.throws(() => AK.decWithKek(kek, 'garbage'), null, 'malformed blob → safe throw');
  eq(AK.PROVIDERS.includes('gemini'), true, 'gemini is a known provider');
}

httpParts(); pureParts();   // called inside the block that declares them (2026-11-29 fix)
}).then(() => { console.log(`PASS ai-keys (${n} checks)`); }).catch((e) => { console.error(e); process.exit(1); });
