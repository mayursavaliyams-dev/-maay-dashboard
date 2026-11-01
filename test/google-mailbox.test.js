'use strict';
/**
 * test/google-mailbox.test.js — ChatGPT↔Claude Google Doc mailbox (google-mailbox.js).
 * @test:unit @test:security
 * Run: node test/google-mailbox.test.js
 *
 * Everything here runs against an INJECTED fake Google transport — no live doc,
 * no real credential, no network. It proves the logic that MUST hold:
 *   - NOT_CONFIGURED when no credential is stored (fail-closed, no network)
 *   - credential is AES-256-GCM encrypted at rest; plaintext never in the file
 *   - markers parse; pre-existing plain text is ignored
 *   - APPEND-ONLY: a write ever emits ONLY insertText@endOfSegment — never
 *     replaceText / deleteContent / replaceAllText (the doc cannot be altered)
 *   - dedupe: cooldown, sent-ledger, and live already-in-doc re-scan all hold
 *   - no secret material in audit.jsonl or in any returned value
 *   - IST timestamp shape
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const GM = require(path.join(ROOT, 'google-mailbox.js'));
const sw = require(path.join(ROOT, 'safe-write.js'));

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.strictEqual(a, b, m); n++; };

const DOC = '1WBgB0zQ1JHfW5PHrLG11LipTK3VAA9dPPQIZxZobzsQ';
/* a REAL throwaway RSA key so the service-account JWT sign path (crypto.sign)
   exercises the genuine algorithm. It is generated in-process, never written to
   disk, and is not a real credential — the fake transport intercepts every call. */
const { privateKey: TEST_RSA } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const SA = {
  kind: 'service',
  client_email: 'mailbox@test-project.iam.gserviceaccount.com',
  private_key: TEST_RSA,
  private_key_id: 'kid123',
  token_uri: 'https://oauth2.googleapis.com/token',
};

/* fake transport: token exchange + docs GET + batchUpdate, all in-memory.
   state is attached to the returned fn (fn.state) so tests assert counters through it. */
function fakeTransport(seedText, state) {
  const fakeFetch = async function (url, init = {}) {
    const respond = (o) => ({ ok: o.status < 400, status: o.status, json: async () => o.body });
    if (String(url).includes('/token')) {
      state.tokenCalls++;
      return respond({ status: 200, body: { access_token: 'TOK' + state.tokenCalls, expires_in: 3600 } });
    }
    if (String(url).endsWith(`documents/${DOC}`) && (!init.method || init.method === 'GET')) {
      state.getCalls++;
      return respond({ status: 200, body: { body: { text: state.text }, updateTime: '2026-10-31T00:00:00Z' } });
    }
    if (String(url).endsWith(`documents/${DOC}:batchUpdate`)) {
      state.batchCalls++;
      const req = JSON.parse(init.body);
      state.batchRequests.push(req.requests);
      /* the fake "server" applies the append so a subsequent GET re-read sees it */
      const ins = req.requests.find((r) => r.insertText);
      if (ins) state.text += ins.insertText.text;
      return respond({ status: 200, body: { } });
    }
    state.unexpected.push(String(url));
    return respond({ status: 404, body: { error: { message: 'unexpected url' } } });
  };
  fakeFetch.state = state;
  return fakeFetch;
}

const preexisting =
  'This is the original mailbox text written by the owner, 10-30.\n' +
  'AGP-LINK-20261030-01 — first ChatGPT→Claude handshake line, not an AGP marker.\n' +
  '\n' +
  GM.markerText({ messageId: 'AGP-CHATGPT-20261030-2200-aa11', side: 'CHATGPT', replyTo: null, tsIst: '2026-10-30 22:00:00 IST', status: 'CLAUDE_CONN_TEST', body: 'Hello Claude, confirm you can read and append.' });

console.log('google-mailbox');

(async () => {
/* docId is captured at create() time, so it must be set BEFORE any GM() call.
   One shared doc target for the whole suite; each block still uses its own temp
   dir so on-disk state stays isolated. */
process.env.GOOGLE_MAILBOX_DOC_ID = DOC;

/* ── 1. NOT_CONFIGURED: no credential, no network ───────────────────────── */
{
  const t = fakeTransport('', { tokenCalls: 0, getCalls: 0, batchCalls: 0, batchRequests: [], unexpected: [], text: preexisting });
  const M = GM({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'gm-')), http: t, now: () => Date.UTC(2026, 9, 31, 8, 0, 0) });
  const r = await M.read();
  eq(r.ok, false, 'read is not ok with no credential');
  eq(r.status, 'NOT_CONFIGURED', 'status is NOT_CONFIGURED');
  eq(t.state.getCalls, 0, 'no doc GET attempted (fail-closed, no network before credential)');
  const st = await M.ack({ replyTo: 'AGP-LINK-20261030-01' });
  eq(st.status, 'NOT_CONFIGURED', 'ack is NOT_CONFIGURED with no credential');
  eq(t.state.batchCalls, 0, 'no batchUpdate attempted when not configured');
}

/* ── 2. credential setup → ENCRYPTED at rest ───────────────────────────── */
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-'));
  const M = GM({ dir: tmp });
  const r = M.setup({ kind: 'service', json: JSON.stringify(SA) });
  ok(r.ok, 'setup stores the credential');
  const encFile = path.join(tmp, 'creds.json.enc');
  const blob = JSON.parse(fs.readFileSync(encFile, 'utf8'));
  ok(String(blob).startsWith('v1:'), 'stored credential is the v1 encrypted form');
  const raw = fs.readFileSync(encFile, 'utf8');
  ok(!raw.includes('mailbox@test-project'), 'PLAINTEXT client_email never in creds.json.enc');
  ok(!raw.includes('BEGIN PRIVATE KEY'), 'PLAINTEXT private_key never in creds.json.enc');
}

/* ── 3. read parses markers; pre-existing plain text ignored ───────────── */
{
  const t = fakeTransport(preexisting, { tokenCalls: 0, getCalls: 0, batchCalls: 0, batchRequests: [], unexpected: [], text: preexisting });
  const M = GM({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'gm-')), http: t, now: () => Date.UTC(2026, 9, 31, 8, 0, 0) });
  M.setup({ kind: 'service', json: JSON.stringify(SA) });
  const r = await M.read();
  ok(r.ok, 'read ok once configured');
  eq(r.markerCount, 1, 'exactly one AGP marker parsed');
  eq(r.messages[0].id, 'AGP-CHATGPT-20261030-2200-aa11', 'the marker id parsed');
  eq(r.messages[0].side, 'CHATGPT', 'the marker side parsed');
  ok(String(r.messages[0].body).includes('Hello Claude'), 'the marker body parsed');
  ok(t.state.unexpected.length === 0, 'no unexpected URL hit');
}

/* ── 4. ACK append → APPEND-ONLY request + sent-ledger, no secret in audit ─ */
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-'));
  const t = fakeTransport('', { tokenCalls: 0, getCalls: 0, batchCalls: 0, batchRequests: [], unexpected: [], text: preexisting });
  const M = GM({ dir: tmp, http: t, dedupeMs: 300000, now: () => Date.UTC(2026, 9, 31, 8, 0, 0) });
  M.setup({ kind: 'service', json: JSON.stringify(SA) });
  const r = await M.ack({ replyTo: 'AGP-LINK-20261030-01', note: 'connection test' });
  eq(r.ok, true, 'ack appended');
  eq(r.status, 'APPENDED', 'status APPENDED');
  ok(r.messageId.startsWith('AGP-CLAUDE-'), 'new id is a CLAUDE-side AGP id');
  eq(t.state.batchCalls, 1, 'exactly one batchUpdate issued');
  const req = t.state.batchRequests[0];
  eq(req.length, 1, 'a single request in the write');
  ok(req[0].insertText && req[0].insertText.endOfSegmentLocation, 'write is insertText @ endOfSegment');
  ok(!req[0].replaceText && !req[0].deleteContent && !req[0].replaceAllText, 'NO replace/delete request — the doc can only be appended');
  ok(String(req[0].insertText.text).includes('CLAUDE_ACK — AGP-LINK-20261030-01'), 'the ack payload names the target');
  /* IST shape */
  ok(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} IST$/.test(r.tsIst), 'timestamp is IST-shaped');
  /* sent-ledger */
  const state = sw.readJsonSync(path.join(tmp, 'state.json'), { fallback: null });
  ok(state.sent[0].messageId === r.messageId, 'sent ledger recorded the messageId');
  /* audit carries no secret material */
  const audit = fs.readFileSync(path.join(tmp, 'audit.jsonl'), 'utf8');
  ok(!audit.includes('BEGIN PRIVATE KEY'), 'audit log has no private key');
  ok(!audit.includes('mailbox@test-project'), 'audit log has no client_email');
  ok(!audit.includes('TOK'), 'audit log has no access token');
}

/* ── 5. dedupe: cooldown (second identical ACK inside the window) ───────── */
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-'));
  const t = fakeTransport('', { tokenCalls: 0, getCalls: 0, batchCalls: 0, batchRequests: [], unexpected: [], text: preexisting });
  const base = Date.UTC(2026, 9, 31, 8, 0, 0);
  let clock = base;
  const M = GM({ dir: tmp, http: t, dedupeMs: 300000, now: () => clock });
  M.setup({ kind: 'service', json: JSON.stringify(SA) });
  const r1 = await M.ack({ replyTo: 'AGP-LINK-20261030-01' });
  eq(r1.status, 'APPENDED', 'first ack appended');
  clock = base + 60e3; /* 60s later, still inside the 5-min window */
  const r2 = await M.ack({ replyTo: 'AGP-LINK-20261030-01' });
  eq(r2.ok, false, 'second ack refused');
  eq(r2.status, 'DUPLICATE_SKIPPED', 'reason: cooldown dedupe');
  eq(r2.reason, 'cooldown', 'cooldown tag');
  eq(t.state.batchCalls, 1, 'no second write went to the doc');
}

/* ── 6. dedupe: live re-scan — an ACK already in the doc blocks a fresh write ─ */
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-'));
  /* seed the doc WITH a pre-existing CLAUDE_ACK for the target */
  const seeded = preexisting + '\n' + GM.markerText({
    messageId: 'AGP-CLAUDE-20261030-2300-bb22', side: 'CLAUDE', replyTo: 'AGP-LINK-20261030-01',
    tsIst: '2026-10-30 23:00:00 IST', status: 'CLAUDE_ACK', body: 'CLAUDE_ACK — AGP-LINK-20261030-01 — already answered',
  });
  const t = fakeTransport(seeded, { tokenCalls: 0, getCalls: 0, batchCalls: 0, batchRequests: [], unexpected: [], text: seeded });
  const M = GM({ dir: tmp, http: t, now: () => Date.UTC(2026, 9, 31, 9, 0, 0) });
  M.setup({ kind: 'service', json: JSON.stringify(SA) });
  const r = await M.ack({ replyTo: 'AGP-LINK-20261030-01' });
  eq(r.ok, false, 'an identical ACK already in the doc is not re-written');
  eq(r.status, 'DUPLICATE_SKIPPED', 'reason: already-in-doc');
  eq(r.reason, 'already-in-doc', 'live re-scan tag');
  eq(r.existingId, 'AGP-CLAUDE-20261030-2300-bb22', 'the existing marker id is reported');
  eq(t.state.batchCalls, 0, 'no write issued because the doc already had the answer');
}

/* ── 7. poll: read-only, records the other side's messages, never writes ── */
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-'));
  const t = fakeTransport('', { tokenCalls: 0, getCalls: 0, batchCalls: 0, batchRequests: [], unexpected: [], text: preexisting });
  const M = GM({ dir: tmp, http: t, now: () => Date.UTC(2026, 9, 31, 9, 0, 0) });
  M.setup({ kind: 'service', json: JSON.stringify(SA) });
  const r = await M.poll();
  ok(r.ok, 'poll ok');
  eq(r.newMessages.length, 1, 'poll surfaces the other side (CHATGPT) marker');
  eq(r.newMessages[0].side, 'CHATGPT', 'it is the CHATGPT message');
  eq(t.state.batchCalls, 0, 'polling NEVER writes to the doc');
}

console.log(`google-mailbox: ${n} assertions passed (no live doc, no real credential, no network)`);
})().catch((e) => { console.error(e); process.exit(1); });
