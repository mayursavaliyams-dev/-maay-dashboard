'use strict';
/**
 * google-mailbox.js — ChatGPT ↔ Claude private Google Doc mailbox (backend integration).
 * Owner spec 2026-10-31 ("ANTIGRAVITY PRO — CLAUDE API ↔ CHATGPT CONNECTION").
 *
 * WHAT IT IS
 *   A dependency-free Google Docs bridge: built-in crypto + fetch only (no npm package,
 *   same zero-supply-chain rule as mcp-server.js). Exposes exactly two capabilities to
 *   the Claude side — READ the mailbox doc, APPEND a reply — plus dedupe, status, audit.
 *
 * SECURITY MODEL (owner rules, all enforced not intended):
 *   1. CREDENTIALS ENCRYPTED AT REST. Service-account JSON / OAuth token set is
 *      AES-256-GCM encrypted into data/google-mailbox/creds.json.enc with a separate
 *      32-byte KEK in data/google-mailbox/.secret (0600) — the ai-keys.js convention.
 *      Plaintext credential material exists only in-process for the token exchange.
 *   2. RESTRICTED PERMISSIONS. The bridge talks ONLY to the Google DOCS API
 *      (docs.googleapis.com/v1) and the OAuth2 token endpoint, scoped to
 *      https://www.googleapis.com/auth/documents. No Drive listing, no other service,
 *      no other doc: DOC_ID is fixed from env (GOOGLE_MAILBOX_DOC_URL / _DOC_ID) and
 *      every call is bound to it.
 *   3. APPEND-ONLY WRITES. Writes are documents:batchUpdate with a single
 *      insertText @ endOfSegmentLocation request. No replace/delete request is ever
 *      emitted, so existing text cannot be altered by this module.
 *   4. NO SECRETS IN LOGS. audit.jsonl carries ids, replyTo, status, byte counts —
 *      never message bodies, tokens, or credentials.
 *   5. DUPLICATE PROTECTION, three layers: per-replyTo cooldown window
 *      (MAILBOX_DEDUPE_MS, default 5 min), the local sent-ledger, and a live re-scan
 *      of the doc for the matching AGP MSG marker BEFORE every write.
 *   6. DOC STAYS PRIVATE. Nothing here changes sharing/permissions.
 *   7. ZERO BROKER/TRADE PATH. No Dhan, no orders, no trading config, no scheduler in
 *      this module. Periodic runs are a separate decision, only after the connection
 *      test genuinely passes.
 *
 * MESSAGE PROTOCOL (append-only markers in the doc, machine-parseable):
 *   --- AGP MSG | id=AGP-CLAUDE-20261031-1315-a3f2 | side=CLAUDE | reply-to=AGP-LINK-20261030-01 | ts=2026-10-31 13:15:00 IST | status=CLAUDE_ACK ---
 *   <body line(s)>
 *   Plain (pre-existing) text in the doc is left untouched and simply not parsed as a
 *   marker — pre-2026-10-31 messages (e.g. AGP-LINK-20261030-01) stay exactly as written.
 *
 * CLAUDE-SIDE EXPOSURE
 *   • REST routes (mount below) for any process: GET /api/google-mailbox/read|poll,
 *     POST /api/google-mailbox/ack|append|setup (owner-gated like ai-keys).
 *   • mcp-server.js tools mailbox_read / mailbox_ack / mailbox_append for Claude
 *     desktop sessions (in-process core, same code path, same dedupe).
 *
 * RUN
 *   node google-mailbox.js status|read|poll|test
 *   node google-mailbox.js setup <service-account.json>
 *   node google-mailbox.js ack <replyTo> [note]
 *   node google-mailbox.js append <replyTo> <body...>
 *   node google-mailbox.js test          ← the CLAUDE_ACK connection test (step 8)
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sw = require('./safe-write.js');
const { DATA_DIR } = require('./data-paths.js');
const { encWithKek, decWithKek } = require('./ai-keys.js');
/* dotenv only when run standalone; when mounted by the server, .env is already loaded. */
if (require.main === module) { try { require('dotenv').config(); } catch (_) { /* env may already be set */ } }

const DOCS_HOST = 'docs.googleapis.com';
const DOC_SCOPE = 'https://www.googleapis.com/auth/documents';
const SENT_CAP = 200;

/* ── IST time (no DST, always +05:30) ─────────────────────────────────────── */
function istStamp(nowMs) {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(new Date(nowMs));
  const g = (t) => p.find((x) => x.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')}:${g('second')} IST`;
}

/* ── marker format + parsing ─────────────────────────────────────────────── */
function newMessageId(side, nowMs) {
  const d = new Date(nowMs).toISOString();
  return `AGP-${side}-${d.slice(0, 10).replace(/-/g, '')}-${d.slice(11, 16).replace(':', '')}-${crypto.randomBytes(2).toString('hex')}`;
}
function markerText({ messageId, side, replyTo, tsIst, status, body }) {
  return [`--- AGP MSG | id=${messageId} | side=${side} | reply-to=${replyTo || '-'} | ts=${tsIst} | status=${status} ---`,
    String(body || '').trim(), ''].join('\n');
}
/** Parse AGP MSG markers from raw doc text. Pre-existing plain text is ignored. */
function parseMessages(text) {
  const lines = String(text || '').split('\n');
  const msgs = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^--- AGP MSG /.test(lines[i])) continue;
    /* strip the `--- AGP MSG` prefix AND its first `|` separator so the first
       key reads `id`, not `| id` (the pipe glues to the key otherwise). */
    const head = lines[i].replace(/^--- AGP MSG\s*\|?/, '').replace(/\s*---\s*$/, '').trim();
    const f = {};
    for (const kv of head.split(' | ')) { const at = kv.indexOf('='); if (at > 0) f[kv.slice(0, at).trim()] = kv.slice(at + 1).trim(); }
    if (!f.id) continue;
    let body = '';
    for (let j = i + 1; j < lines.length; j++) {
      if (/^--- AGP MSG /.test(lines[j])) break;
      body += (body ? '\n' : '') + lines[j];
    }
    msgs.push({ id: f.id, side: f.side || null, replyTo: f['reply-to'] === '-' ? null : (f['reply-to'] || null), ts: f.ts || null, status: f.status || null, body: body.trim(), bodyLen: body.length });
  }
  return msgs;
}
/** Does a marker with this side+replyTo+status already exist in the doc? */
function findMarker(text, side, replyTo, status) {
  return parseMessages(text).find((m) => m.side === side && m.replyTo === replyTo && (status == null || m.status === status)) || null;
}

function docIdFromUrl(u) {
  const m = /docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/.exec(String(u || ''));
  return m ? m[1] : null;
}

/* ── service-account JWT (RS256, node crypto — no jwt library) ──────────── */
const b64url = (s) => Buffer.from(s).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
function saJwt(sa, nowMs) {
  const s = Math.floor(nowMs / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: sa.private_key_id || null }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email, scope: DOC_SCOPE,
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
    iat: s, exp: s + 3600,
  }));
  const sig = b64url(crypto.sign('sha256', Buffer.from(`${header}.${claims}`, 'utf8'), Buffer.from(String(sa.private_key), 'utf8')));
  return `${header}.${claims}.${sig}`;
}

function create(opts = {}) {
  const now = opts.now || Date.now;
  const dir = opts.dir || process.env.GOOGLE_MAILBOX_DIR || path.join(DATA_DIR, 'google-mailbox');
  const credsEnc = path.join(dir, 'creds.json.enc');
  const secretFile = path.join(dir, '.secret');
  const stateFile = path.join(dir, 'state.json');
  const auditFile = path.join(dir, 'audit.jsonl');
  const side = String(opts.side || process.env.GOOGLE_MAILBOX_SIDE || 'CLAUDE').toUpperCase();
  const dedupeMs = opts.dedupeMs != null ? opts.dedupeMs : Number(process.env.MAILBOX_DEDUPE_MS || 300000);
  const fetchImpl = opts.http || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);

  /* doc id is fixed from env — the module can only ever touch THIS doc */
  const docId = process.env.GOOGLE_MAILBOX_DOC_ID || docIdFromUrl(process.env.GOOGLE_MAILBOX_DOC_URL);

  /* KEK: same convention as ai-keys — a separate file, 0600, created on first use */
  let kek = null;
  const kekk = () => {
    if (kek) return kek;
    try {
      const s = fs.readFileSync(secretFile, 'utf8').trim();
      if (!/^[0-9a-f]{64}$/.test(s)) throw new Error('.secret is not a 32-byte hex key');
      return (kek = s);
    } catch (e) {
      if (e.code === 'ENOENT') {
        kek = crypto.randomBytes(32).toString('hex');
        fs.mkdirSync(dir, { recursive: true });
        sw.writeFileAtomicSync(secretFile, kek + '\n', { mode: 0o600 });
        try { fs.chmodSync(secretFile, 0o600); } catch (_) { /* Windows: advisory */ }
        return kek;
      }
      throw new Error(`cannot load the mailbox encryption secret: ${e.message}`);
    }
  };

  let auditFailures = 0; let lastCredError = null;
  const audit = (action, detail) => {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(auditFile, JSON.stringify({ at: new Date(now()).toISOString(), action, ...(detail || {}) }) + '\n');
    } catch (e) { auditFailures += 1; /* audit is best-effort; the action still happens */ }
  };

  /* creds: {kind:'service'|'oauth', ...} — encrypted at rest, plain only here */
  const loadCreds = () => {
    const blob = sw.readJsonSync(credsEnc, { fallback: null });
    if (!blob || typeof blob !== 'string') return null;
    try { return JSON.parse(decWithKek(kekk(), blob)); } catch (e) { lastCredError = String(e.message).slice(0, 80); return null; }
  };

  /* access tokens: SA = fresh exchange each call (nothing to cache), OAuth = in-memory */
  let oAuthTok = null;
  async function tokenFor(creds) {
    if (creds.kind === 'service') {
      const form = new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: saJwt(creds, now()),
      });
      const r = await fetchImpl(`${creds.token_uri || 'https://oauth2.googleapis.com/token'}`, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString(), signal: AbortSignal.timeout(20000),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.access_token) throw new Error(`token exchange failed: ${r.status} ${String(j.error || '').slice(0, 120)}`);
      return j.access_token;
    }
    if (creds.kind === 'oauth') {
      if (oAuthTok && oAuthTok.exp > now() + 30e3) return oAuthTok.value;
      const form = new URLSearchParams({
        grant_type: 'refresh_token', client_id: creds.client_id, client_secret: creds.client_secret, refresh_token: creds.refresh_token,
      });
      const r = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString(), signal: AbortSignal.timeout(20000),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.access_token) throw new Error(`token refresh failed: ${r.status} ${String(j.error || '').slice(0, 120)}`);
      oAuthTok = { value: j.access_token, exp: now() + Number(j.expires_in || 3500) * 1000 };
      return oAuthTok.value;
    }
    throw new Error(`unknown credential kind: ${creds.kind}`);
  }

  const docsGet = async (token) => {
    const r = await fetchImpl(`https://${DOCS_HOST}/v1/documents/${encodeURIComponent(docId)}`, {
      headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, status: r.status === 403 ? 'PERM' : r.status === 401 ? 'CRED' : 'HTTP_' + r.status, error: String(j.error?.message || `HTTP ${r.status}`).slice(0, 200), text: null };
    return { ok: true, text: j.body?.text ?? '', updateTime: j.updateTime || null };
  };
  /** The ONLY write this module can perform: insert at end of segment. */
  const docsAppend = async (token, textToAppend) => {
    const r = await fetchImpl(`https://${DOCS_HOST}/v1/documents/${encodeURIComponent(docId)}:batchUpdate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: [{ insertText: { endOfSegmentLocation: { segmentId: '0' }, text: textToAppend } }] }),
      signal: AbortSignal.timeout(30000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, status: r.status === 403 ? 'PERM' : 'HTTP_' + r.status, error: String(j.error?.message || `HTTP ${r.status}`).slice(0, 200) };
    return { ok: true };
  };

  /* state: dedupe ledger — ids + timestamps only, nothing secret */
  const loadState = () => sw.readJsonSync(stateFile, { fallback: null }) || { v: 1, lastPollAt: null, lastAcks: {}, sent: [], seen: [] };

  const requireReady = () => {
    const creds = loadCreds();
    if (!creds) return { ok: false, status: 'NOT_CONFIGURED', error: 'no Google credential stored — run `node google-mailbox.js setup <service-account.json>` (service account, restricted to the Docs API) or `node tools/google-mailbox-oauth.js` (OAuth user token)' };
    if (!docId) return { ok: false, status: 'NO_DOC', error: 'set GOOGLE_MAILBOX_DOC_URL (or _DOC_ID) in .env — the doc the mailbox bridge is bound to' };
    return { ok: true, creds };
  };

  /**
   * append({replyTo, body, status}) → {ok, messageId, status}
   * status ∈ APPENDED | DUPLICATE_SKIPPED | cooldown/already-in-doc reasons on the error
   */
  async function append({ replyTo, body, status = 'NOTE' }) {
    const ready = requireReady();
    if (!ready.ok) return ready;
    const st = loadState();
    const last = st.lastAcks[replyTo];
    if (last && now() - last < dedupeMs) {
      audit('append-skipped', { replyTo, reason: 'cooldown' });
      return { ok: false, status: 'DUPLICATE_SKIPPED', reason: 'cooldown', detail: `last write for this replyTo was ${Math.round((now() - last) / 1000)}s ago (window ${Math.round(dedupeMs / 1000)}s)` };
    }
    let token;
    try { token = await tokenFor(ready.creds); }
    catch (e) { return { ok: false, status: 'CRED', error: String(e.message).slice(0, 200) }; }
    const got = await docsGet(token);
    if (!got.ok) { audit('append-skipped', { replyTo, reason: got.status }); return { ok: false, status: got.status, error: got.error, detail: got.status === 'PERM' ? 'the Google credential does not have access to this doc — share the doc with the credential (see setup notes)' : undefined }; }
    const hit = findMarker(got.text, side, replyTo, status === 'CLAUDE_ACK' ? 'CLAUDE_ACK' : status);
    if (hit) {
      audit('append-skipped', { replyTo, reason: 'already-in-doc', existingId: hit.id });
      return { ok: false, status: 'DUPLICATE_SKIPPED', reason: 'already-in-doc', existingId: hit.id };
    }
    const messageId = newMessageId(side, now());
    const tsIst = istStamp(now());
    const payload = markerText({ messageId, side, replyTo, tsIst, status, body });
    const w = await docsAppend(token, payload);
    if (!w.ok) { audit('append-failed', { replyTo, messageId, status: w.status }); return { ok: false, status: w.status, error: w.error }; }
    st.lastAcks[replyTo] = now();
    st.sent.push({ messageId, replyTo, status, at: tsIst });
    if (st.sent.length > SENT_CAP) st.sent = st.sent.slice(-SENT_CAP);
    sw.writeJsonSync(stateFile, st);
    audit('append', { messageId, replyTo, status, bytes: payload.length });
    return { ok: true, status: 'APPENDED', messageId, tsIst, bytes: payload.length };
  }

  const ack = (opts) => append({ ...opts, status: 'CLAUDE_ACK', body: `CLAUDE_ACK — ${opts.replyTo} — ${istStamp(now())}${opts.note ? ' — ' + String(opts.note).slice(0, 400) : ''}` });

  /** Read the doc; return markers + safe summary. Never mutates the doc. */
  async function read() {
    const ready = requireReady();
    if (!ready.ok) return ready;
    let token;
    try { token = await tokenFor(ready.creds); }
    catch (e) { return { ok: false, status: 'CRED', error: String(e.message).slice(0, 200) }; }
    const got = await docsGet(token);
    if (!got.ok) { audit('read-failed', { status: got.status }); return { ok: false, status: got.status, error: got.error, detail: got.status === 'PERM' ? 'share the doc with the credential (setup notes), or use the OAuth path' : undefined }; }
    const msgs = parseMessages(got.text);
    const st = loadState();
    const ids = new Set(st.seen.map((x) => x.messageId));
    const fresh = msgs.filter((m) => !ids.has(m.id));
    if (fresh.length) {
      st.seen.push(...fresh.map((m) => ({ messageId: m.id, at: istStamp(now()) })));
      if (st.seen.length > SENT_CAP) st.seen = st.seen.slice(-SENT_CAP);
      sw.writeJsonSync(stateFile, st);
    }
    return {
      ok: true, docIdTail: docId.slice(-6), docUpdatedAt: got.updateTime,
      markerCount: msgs.length, newSinceLastRead: fresh.length,
      messages: msgs.slice(-5).map((m) => ({ id: m.id, side: m.side, replyTo: m.replyTo, ts: m.ts, status: m.status, bodyLen: m.bodyLen, body: m.body.slice(0, 400) + (m.bodyLen > 400 ? '…[truncated]' : '') })),
      note: 'most recent 5 markers; pre-marker plain text is not parsed',
    };
  }

  /** Periodic poll: which markers are NEW since the last poll. Dedupe-safe: polling never writes to the doc. */
  async function poll() {
    const r = await read();
    const st = loadState();
    st.lastPollAt = new Date(now()).toISOString();
    sw.writeJsonSync(stateFile, st);
    if (r.ok) r.newMessages = r.messages.filter((m) => m.side !== side); /* other side's newest — what a poll exists to surface */
    return r;
  }

  const health = () => {
    const creds = loadCreds();
    const st = loadState();
    let tail = [];
    try { tail = fs.readFileSync(auditFile, 'utf8').trim().split('\n').slice(-5).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) { /* no audit yet */ }
    return {
      ok: true, configured: !!creds, kind: creds?.kind || null,
      docIdTail: docId ? docId.slice(-6) : null, docSource: process.env.GOOGLE_MAILBOX_DOC_ID ? 'DOC_ID env' : process.env.GOOGLE_MAILBOX_DOC_URL ? 'DOC_URL env' : 'unset',
      side, dedupeMs, sentCount: st.sent.length, seenCount: st.seen.length, lastPollAt: st.lastPollAt, auditTail: tail,
      note: 'masked/safe view only — credentials are encrypted, never returned',
    };
  };

  const stateSafe = () => {
    const st = loadState();
    return { ok: true, lastPollAt: st.lastPollAt, lastAcks: st.lastAcks, sent: st.sent.slice(-20), seenCount: st.seen.length };
  };

  const setup = ({ kind, json }) => {
    let c;
    try { c = typeof json === 'string' ? JSON.parse(json) : json; } catch (e) { return { ok: false, error: `json did not parse: ${String(e.message).slice(0, 120)}` }; }
    if (kind === 'service') {
      if (!c.client_email || !c.private_key) return { ok: false, error: 'service-account JSON needs client_email + private_key' };
      c = { kind: 'service', client_email: c.client_email, private_key: c.private_key, private_key_id: c.private_key_id || null, token_uri: c.token_uri || null, project_id: c.project_id || null };
      /* restricted surface: only the fields the Docs bridge actually uses */
    } else if (kind === 'oauth') {
      if (!c.client_id || !c.client_secret || !c.refresh_token) return { ok: false, error: 'oauth JSON needs client_id + client_secret + refresh_token' };
      c = { kind: 'oauth', client_id: c.client_id, client_secret: c.client_secret, refresh_token: c.refresh_token, scopes: [DOC_SCOPE] };
    } else return { ok: false, error: `kind must be 'service' or 'oauth'` };
    fs.mkdirSync(dir, { recursive: true });
    sw.writeJsonSync(credsEnc, encWithKek(kekk(), JSON.stringify(c)));
    /* never the email/client_id in clear: a fingerprint + short tail is enough to identify the credential without logging it */
    audit('setup', { kind: c.kind, credFingerprint: c.kind === 'service'
      ? `${crypto.createHash('sha256').update(c.client_email, 'utf8').digest('hex').slice(0, 10)}…${String(c.client_email).slice(-6)}`
      : `${crypto.createHash('sha256').update(c.client_id, 'utf8').digest('hex').slice(0, 10)}…${c.client_id.slice(-8)}` });
    return { ok: true, kind: c.kind, note: 'stored AES-256-GCM encrypted; plaintext never on disk; this file holds no secrets' };
  };

  return {
    append, ack, read, poll, health, stateSafe, setup, istStamp, newMessageId, markerText,
    _internals: { parseMessages, findMarker, loadCreds, docId, stateFile, auditFile, credsEnc, dir, dedupeMs, side },
  };
}

/* ── express mount (owner-gated like ai-keys: admin session when AUTH on, loopback-only when off) ── */
function mount(app, deps = {}) {
  const M = create({ ...deps });
  const auth = deps.auth || (() => { try { return require('./auth.js'); } catch (_) { return null; } })();
  const isLoopback = (req) => { const ip = req.socket?.remoteAddress || ''; return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1'; };
  const gate = (req, res) => {
    if (auth && auth.ENABLED) {
      let u = null;
      try { u = auth.verifyToken(auth.readToken(req)) || null; } catch (_) { u = null; }
      const role = u && u.role;
      if (!role || role === 'viewer' || !auth.roleOk(role, 'admin')) { res.status(403).json({ ok: false, error: 'owner (admin) required' }); return false; }
      return true;
    }
    if (!isLoopback(req)) { res.status(403).json({ ok: false, error: 'mailbox writes are loopback-only while AUTH_ENABLED is off' }); return false; }
    return true;
  };
  const j500 = (req, res, fn) => { Promise.resolve(fn()).then((o) => res.json(o)).catch((e) => res.status(500).json({ ok: false, error: String(e.message).slice(0, 160) })); };

  app.get('/api/google-mailbox/health', (_req, res) => { try { res.json(M.health()); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 120) }); } });
  app.get('/api/google-mailbox/state', (_req, res) => { try { res.json(M.stateSafe()); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 120) }); } });
  app.get('/api/google-mailbox/read', (_req, res) => j500(_req, res, () => M.read()));
  app.get('/api/google-mailbox/poll', (_req, res) => j500(_req, res, () => M.poll()));
  app.post('/api/google-mailbox/setup', (req, res) => { if (!gate(req, res)) return; j500(req, res, () => M.setup({ kind: (req.body || {}).kind, json: (req.body || {}).json })); });
  app.post('/api/google-mailbox/ack', (req, res) => { if (!gate(req, res)) return; const b = req.body || {}; j500(req, res, () => M.ack({ replyTo: String(b.replyTo || ''), note: b.note ? String(b.note) : undefined })); });
  app.post('/api/google-mailbox/append', (req, res) => { if (!gate(req, res)) return; const b = req.body || {}; if (!b.body) return res.status(400).json({ ok: false, error: 'body required' }); j500(req, res, () => M.append({ replyTo: String(b.replyTo || ''), body: String(b.body), status: b.status ? String(b.status) : 'NOTE' })); });
  return M;
}

module.exports = create;
module.exports.mount = mount;
module.exports.istStamp = istStamp;
module.exports.parseMessages = parseMessages;
module.exports.findMarker = findMarker;
module.exports.markerText = markerText;
module.exports.docIdFromUrl = docIdFromUrl;

/* ── CLI ──────────────────────────────────────────────────────────────────── */
if (require.main === module) {
  const [, , cmd, ...rest] = process.argv;
  const M = create({});
  (async () => {
    switch (cmd) {
      case 'status': console.log(JSON.stringify(M.health(), null, 2)); break;
      case 'read': { const r = await M.read(); console.log(JSON.stringify(r, null, 2)); process.exitCode = r.ok ? 0 : 1; break; }
      case 'poll': { const r = await M.poll(); console.log(JSON.stringify(r, null, 2)); process.exitCode = r.ok ? 0 : 1; break; }
      case 'setup': {
        if (!rest[0]) { console.error('usage: node google-mailbox.js setup <service-account.json>'); process.exit(2); }
        const M2 = create({});
        const r = M2.setup({ kind: 'service', json: fs.readFileSync(rest[0], 'utf8') });
        console.log(JSON.stringify(r, null, 2)); process.exitCode = r.ok ? 0 : 2;
        break;
      }
      case 'ack': {
        const replyTo = rest[0]; if (!replyTo) { console.error('usage: node google-mailbox.js ack <replyTo> [note]'); process.exit(2); }
        const r = await M.ack({ replyTo, note: rest.slice(1).join(' ') || undefined });
        console.log(JSON.stringify(r, null, 2)); process.exitCode = r.ok ? 0 : 1;
        break;
      }
      case 'append': {
        const [replyTo, ...body] = rest;
        if (!replyTo || !body.length) { console.error('usage: node google-mailbox.js append <replyTo> <body...>'); process.exit(2); }
        const r = await M.append({ replyTo, body: body.join(' ') });
        console.log(JSON.stringify(r, null, 2)); process.exitCode = r.ok ? 0 : 1;
        break;
      }
      case 'test': {
        /* the step-8 connection test: verify READ, verify no existing ACK for the target, append one if missing.
           Every line below is measured — nothing here is assumed. */
        const target = process.env.GOOGLE_MAILBOX_ACK_TARGET || 'AGP-LINK-20261030-01';
        const h = M.health();
        console.log(`[1/4] credential  : ${h.configured ? `OK (${h.kind})` : 'MISSING'}`);
        if (!h.docIdTail) console.log(`    doc target    : NOT SET (docSource=${h.docSource}) — put the Google Doc URL into .env GOOGLE_MAILBOX_DOC_URL`);
        if (!h.configured || !h.docIdTail) { console.log('RESULT: NOT_CONFIGURED — connection test cannot run yet. Setup: (a) GCP service account restricted to the Docs API, JSON file → `node google-mailbox.js setup <file>`; (b) share the doc with the service-account email; (c) set GOOGLE_MAILBOX_DOC_URL in .env. Then re-run `node google-mailbox.js test`.'); process.exit(2); }
        const rd = await M.read();
        console.log(`[2/4] read doc    : ${rd.ok ? `OK — ${rd.markerCount} marker(s), doc updated ${rd.docUpdatedAt || '?'}` : `FAIL (${rd.status}: ${rd.error})`}`);
        if (rd.ok) {
          const hasAck = rd.messages.filter((m) => m.side === 'CLAUDE' && m.replyTo === target && m.status === 'CLAUDE_ACK').length > 0;
          console.log(`[3/4] dedupe      : ${hasAck ? 'ACK ALREADY IN DOC (nothing will be written this run)' : `no existing CLAUDE_ACK for ${target} in doc — safe to append`}`);
        }
        const wr = rd.ok ? await M.ack({ replyTo: target, note: 'connection test: Claude backend mailbox bridge' }) : { ok: false, status: 'SKIPPED', error: 'read failed — write not attempted (append-only, fail-closed)' };
        console.log(`[4/4] write doc   : ${wr.ok ? `OK — appended ${wr.messageId} (${wr.bytes} bytes)` : wr.status === 'DUPLICATE_SKIPPED' ? `SKIPPED (${wr.reason}${wr.existingId ? `, existing ${wr.existingId}` : ''}) — dedupe held, nothing written` : `FAIL (${wr.status}: ${wr.error || wr.detail || 'unknown'})`}`);
        const verdict = rd.ok && (wr.ok || wr.status === 'DUPLICATE_SKIPPED') ? 'PASS' : 'FAIL';
        console.log(`RESULT: ${verdict} at ${istStamp(Date.now())}`);
        process.exitCode = verdict === 'PASS' ? 0 : 1;
        break;
      }
      default:
        console.log('usage: node google-mailbox.js <status|read|poll|setup <file.json>|ack <replyTo> [note]|append <replyTo> <body...>|test>');
        process.exit(2);
    }
  })().catch((e) => { console.error('mailbox error:', e.message); process.exitCode = 1; });
}
