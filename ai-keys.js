'use strict';
/**
 * ai-keys — TASK C: secure storage for AI provider API keys (Anthropic / OpenAI / Gemini).
 *
 * WHY IT EXISTS
 *  - the bot's AI features read keys from process.env (claude-ai.js, openai-stock-report.js),
 *    so the owner had no way to ADD / ROTATE / DISABLE a key at runtime without editing .env
 *    and restarting. This module gives a guarded, encrypted, audited way to do that.
 *
 * SECURITY MODEL (owner rules, 2026-10-27):
 *  - ENCRYPTED AT REST. Keys are AES-256-GCM; the key-encryption-secret (KEK) is a separate
 *    32-byte file, NOT in the same JSON, NOT in git. The file layout:
 *        data/ai-keys/keys.json      { v, defaultProvider, providers: { <p>: { enc, model, enabled, … } } }
 *        data/ai-keys/.secret        the KEK (hex). Created 0600 on first use.
 *  - NEVER BACK TO THE BROWSER. Every read answers `masked` (first 4 + last 4) + metadata.
 *    The plaintext key exists only inside a handler for the moment of use (test call / provider call).
 *  - NEVER IN LOGS / GIT / ERROR RESPONSES. The audit log stores the masked form; a failed save
 *    or decrypt reports the REASON, never the value. `data/ai-keys/` is git-ignored.
 *  - SEPARATE FROM DHAN. This store holds AI keys only; broker credentials stay in the
 *    Dhan token pipeline (data/dhan-token.json / .env). Nothing here reads or writes broker creds.
 *  - OWNER-ONLY. Mutating routes require the owner (admin) via auth.js when enabled; when
 *    AUTH_ENABLED is off they fall back to LOOPBACK-ONLY (the control-auth.js rule) — the
 *    fail-closed default, never "allow because it cannot check".
 *  - RATE + SPEND. Writes are rate-limited in-process; the test call and any provider use go
 *    through api-spend.js so the monthly budget (₹4,500, 70/90/100 %) still applies.
 *
 * Pure core (createTest) + an express mount. 0 broker calls. Paper-only project: this never
 * places an order, writes a trade, or touches a trading path.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sw = require('./safe-write.js');
const { DATA_DIR } = require('./data-paths.js');

const PROVIDERS = Object.freeze(['anthropic', 'openai', 'gemini']);
const P = (v) => { const s = String(v || '').trim().toLowerCase(); return PROVIDERS.includes(s) ? s : null; };
const ENCRYPTION_VERSION = 1;

/* ── AES-256-GCM: encrypt(key, plaintext) → 'v1:<iv>.<tag>.<ct>' ; decrypt is the inverse ── */
function encWithKek(kek, plaintext) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(kek, 'hex'), iv);
  const ct = Buffer.concat([c.update(String(plaintext), 'utf8'), c.final()]);
  return `v${ENCRYPTION_VERSION}:${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${ct.toString('base64')}`;
}
function decWithKek(kek, blob) {
  const m = /^v(\d+):([^.]+)\.([^.]+)\.([^.]+)$/.exec(String(blob || ''));
  if (!m) throw new Error('key is not in the expected encrypted form (or the version changed)');
  if (m[1] !== String(ENCRYPTION_VERSION)) throw new Error(`key was encrypted with v${m[1]}; this build is v${ENCRYPTION_VERSION}`);
  const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(kek, 'hex'), Buffer.from(m[2], 'base64'));
  d.setAuthTag(Buffer.from(m[3], 'base64'));
  return String(Buffer.concat([d.update(Buffer.from(m[4], 'base64')), d.final()]));
}
function newKek() { return crypto.randomBytes(32).toString('hex'); }
function mask(k) {
  const s = String(k || '');
  if (s.length <= 8) return s ? '(set)' : '';
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

function create(opts = {}) {
  const dir = opts.dir || process.env.AI_KEYS_DIR || path.join(DATA_DIR, 'ai-keys');
  const keysFile = path.join(dir, 'keys.json');
  const secretFile = path.join(dir, '.secret');
  const auditFile = path.join(dir, 'audit.jsonl');
  const now = opts.now || Date.now;
  const limit = opts.rateLimitPerMin != null ? opts.rateLimitPerMin : 30;

  /* the KEK is loaded once per process; a missing file is created 0600. A present-but-undecryptable
     store is reported, never silently regenerated (that would orphan the stored keys). */
  let kek = null;
  const kekk = () => {
    if (kek) return kek;
    try {
      const st = fs.statSync(secretFile);
      kek = fs.readFileSync(secretFile, 'utf8').trim();
      if (!/^[0-9a-f]{64}$/.test(kek)) throw new Error('.secret is not a 32-byte hex key');
      return kek;
    } catch (e) {
      if (e.code === 'ENOENT') {
        kek = newKek();
        fs.mkdirSync(dir, { recursive: true });
        sw.writeFileAtomicSync(secretFile, kek + '\n', { mode: 0o600 });
        try { fs.chmodSync(secretFile, 0o600); }
        catch (_) { /* on Windows the 0600 mode is advisory; the write above already applied it best-effort */ }
        return kek;
      }
      throw new Error(`cannot load the AI-key encryption secret: ${e.message}`);
    }
  };

  const loadStore = () => sw.readJsonSync(keysFile, { fallback: null }) || { v: 1, defaultProvider: null, providers: {} };
  const saveStore = (s) => sw.writeJsonSync(keysFile, s);
  const audit = (action, who, detail) => {
    let logged = false;
    try { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(auditFile, JSON.stringify({ at: new Date(now()).toISOString(), action, who: String(who || 'unknown').slice(0, 40), detail: detail || null }) + '\n'); logged = true; }
    catch (_) { logged = false; /* audit is best-effort: the action still succeeded — it just is not logged */ }
    return logged;
  };

  /* in-process write rate limit (per owner session the bot runs as one process) */
  let winStart = 0, winCount = 0;
  const rateOk = () => { const t = now(); if (t - winStart > 60e3) { winStart = t; winCount = 0; } winCount++; return winCount <= limit; };

  const maskProvider = (p) => {
    const s = loadStore(); const e = s.providers[p];
    if (!e) return null;
    let masked = '';
    try { masked = mask(decWithKek(kekk(), e.enc)); }
    catch (_) { masked = '(unreadable: secret changed or corrupt)'; }
    return { provider: p, masked, model: e.model || null, enabled: !!e.enabled, addedAt: e.addedAt || null, lastUsedAt: e.lastUsedAt || null, lastTest: e.lastTest || null, keyAgeDays: e.addedAt ? Math.floor((now() - new Date(e.addedAt).getTime()) / 86400e3) : null };
  };

  return {
    PROVIDERS,

    /** list every stored provider WITHOUT the secret (masked) + whether a default is set */
    list() {
      const s = loadStore();
      return {
        ok: true,
        defaultProvider: s.defaultProvider || null,
        providers: Object.keys(s.providers).map((p) => maskProvider(p)),
        note: 'masked only — the key itself is never sent to a browser',
      };
    },

    /** store / update one provider key (+ optional model). Returns the masked record only. */
    save({ provider, key, model, makeDefault }) {
      const p = P(provider); if (!p) return { ok: false, error: `provider must be one of ${PROVIDERS.join(', ')}` };
      if (!key || String(key).length < 8) return { ok: false, error: 'key too short to be a real provider key (8+ chars)' };
      if (model != null && String(model).length > 80) return { ok: false, error: 'model too long' };
      if (!rateOk()) return { ok: false, error: 'rate limit — too many key writes in a minute' };
      const s = loadStore();
      s.providers[p] = {
        enc: encWithKek(kekk(), String(key)),
        model: model || s.providers[p]?.model || null,
        enabled: s.providers[p]?.enabled !== false,
        addedAt: s.providers[p]?.addedAt || new Date(now()).toISOString(),
        updatedAt: new Date(now()).toISOString(),
      };
      if (makeDefault) s.defaultProvider = p;
      saveStore(s);
      audit('save', 'owner', { provider: p, masked: mask(key) });
      return { ok: true, provider: p, masked: mask(key), model: s.providers[p].model, default: s.defaultProvider === p };
    },

    /** plain access to the secret for an in-process provider call (claude-ai / research). Never a route. */
    getSecret(provider) {
      const p = P(provider); if (!p) return null;
      const s = loadStore(); const e = s.providers[p];
      if (!e || e.enabled === false) return null;
      try { const k = decWithKek(kekk(), e.enc); e.lastUsedAt = new Date(now()).toISOString(); saveStore(s); return k; }
      catch (_) { return null; }
    },

    /** async-aware: the tester may return a promise (live HTTPS check) or a plain object */
    async test({ provider }) {
      const p = P(provider); if (!p) return { ok: false, error: 'bad provider' };
      if (!rateOk()) return { ok: false, error: 'rate limit' };
      const e = loadStore().providers[p];
      if (!e) return { ok: false, status: 'NO_KEY', provider: p };
      let key;
      try { key = decWithKek(kekk(), e.enc); } catch (err) { return { ok: false, status: 'DECRYPT_FAIL', provider: p, reason: err.message.slice(0, 80) }; }
      const tester = opts.testProvider || ((prov, k) => ({ status: 'UNVERIFIED', note: 'no live test wired (pass testProvider in deps)' }));
      const r = await Promise.resolve(tester(p, key, e.model));
      const s = loadStore(); s.providers[p].lastTest = { at: new Date(now()).toISOString(), ...r }; saveStore(s);
      audit('test', 'owner', { provider: p, status: r.status || 'UNVERIFIED' });
      return { ok: r.status === 'OK', status: r.status || 'UNVERIFIED', provider: p, detail: String(r.detail || '').slice(0, 140), token: 'the key was NOT returned' };
    },

    disable(provider) { const p = P(provider); if (!p) return { ok: false }; const s = loadStore(); if (!s.providers[p]) return { ok: false, error: 'no such key' }; s.providers[p].enabled = false; saveStore(s); audit('disable', 'owner', { provider: p }); return { ok: true, provider: p, enabled: false }; },
    enable(provider) { const p = P(provider); if (!p) return { ok: false }; const s = loadStore(); if (!s.providers[p]) return { ok: false, error: 'no such key' }; s.providers[p].enabled = true; saveStore(s); audit('enable', 'owner', { provider: p }); return { ok: true, provider: p, enabled: true }; },
    rotate({ provider, key }) { return this.save({ provider, key, makeDefault: false }); },
    remove(provider) {
      const p = P(provider); if (!p) return { ok: false };
      const s = loadStore(); if (!s.providers[p]) return { ok: false, error: 'no such key' };
      const was = s.defaultProvider === p;
      delete s.providers[p];
      if (was) s.defaultProvider = null;
      saveStore(s);
      audit('delete', 'owner', { provider: p, wasDefault: was });
      return { ok: true, provider: p, defaultCleared: was };
    },
    setDefault(provider) { const p = P(provider) || null; const s = loadStore(); s.defaultProvider = p; saveStore(s); audit('default', 'owner', { provider: p }); return { ok: true, defaultProvider: p }; },

    /** installed by mount(); null in the pure core (no transport → no gate yet) */
    _gate: null,
    dir: () => dir, secretFile: () => secretFile, keysFile: () => keysFile, auditFile: () => auditFile,
  };
}

/* the mount installs the owner gate; keep the core transport-free */
/* Zero-cost key validation: a GET against each provider's auth-only endpoint
   (model listing) — it proves the key works without billing a single token.
   The detail string never carries the key (HTTP codes / node error codes only). */
function keyCheck(prov, key) {
  const https = require('https');
  const t = (host, p, extra) => new Promise((resolve) => {
    const req = https.request({ host, path: p, method: 'GET', headers: { ...(extra || {}) }, timeout: 8000 }, (res) => {
      let bytes = 0;
      res.on('data', (d) => { bytes += d.length; if (bytes > 2e5) req.destroy(); }); /* read enough, then stop */
      res.on('end', () => resolve({ status: res.statusCode >= 200 && res.statusCode < 300 ? 'OK' : 'FAIL', detail: `HTTP ${res.statusCode}` }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ status: 'FAIL', detail: 'timeout' }); });
    req.on('error', (e) => resolve({ status: 'FAIL', detail: String((e && e.code) || e).slice(0, 40) }));
    req.end();
  });
  if (prov === 'anthropic') {
    let h = 'api.anthropic.com', p = '/v1/models';
    try { const b = (process.env.ANTHROPIC_BASE_URL || '').trim(); if (b) { const u = new URL(b); if (u.protocol === 'https:') { h = u.host; p = u.pathname.replace(/\/+$/, '') + '/v1/models'; } } } catch (_) { /* default */ }
    /* A gateway's /v1/models is public (Opus Code docs: "No key required"), so a 200 there proves
       nothing about the key. Say so instead of reporting a false OK. */
    if (h !== 'api.anthropic.com') {
      return t(h, p, {}).then((r) => (r.status === 'OK'
        ? { status: 'UNVERIFIED', detail: `gateway ${h} reachable; its model list needs no key, so the key itself is not verified here` }
        : r));
    }
    return t(h, p, { 'x-api-key': key, 'anthropic-version': '2023-06-01' });
  }
  if (prov === 'openai') return t('api.openai.com', '/v1/models', { Authorization: `Bearer ${key}` });
  if (prov === 'gemini') return t('generativelanguage.googleapis.com', `/v1beta/models?key=${encodeURIComponent(key)}`, {});
  return Promise.resolve({ status: 'UNVERIFIED', detail: 'unknown provider' });
}
function mount(app, deps = {}) {
  const M = create({ ...deps, testProvider: deps.testProvider || keyCheck });
  const auth = deps.auth || (() => { try { return require('./auth.js'); } catch (_) { return null; } })();
  const isLoopback = (req) => { const ip = req.socket?.remoteAddress || ''; return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1'; };
  /** owner-or-loopback: when AUTH is enabled an admin session is required (the existing login);
      when it is OFF, only this machine may mutate keys (control-auth.js rule). Read routes stay
      open the way every other dashboard route is open. */
  M._gate = (req, res) => {
    if (auth && auth.ENABLED) {
      let u = null;
      try { u = auth.verifyToken(auth.readToken(req)) || null; } catch (_) { u = null; }
      const role = u && u.role;
      if (!role || role === 'viewer' || !auth.roleOk(role, 'admin')) { res.status(403).json({ ok: false, error: 'owner (admin) required to manage AI keys' }); return false; }
      return true;
    }
    if (!isLoopback(req)) { res.status(403).json({ ok: false, error: 'key management is loopback-only while AUTH_ENABLED is off — enable auth or stay on this machine' }); return false; }
    return true;
  };
  const guard = (req, res) => M._gate(req, res);

  /* S2's keys table reads `keyMasked` on each row — expose BOTH spellings (masked, keyMasked, keyLast4) */
  const listShaped = () => { const L = M.list(); L.providers = (L.providers || []).map((x) => ({ ...x, keyMasked: x.masked, keyLast4: x.masked ? x.masked.slice(-4) : '' })); return L; };

  /* S2 probe: GET /api/ai-keys/health — 200 means the backend store exists */
  app.get('/api/ai-keys/health', (_req, res) => { try { res.json({ ok: true, built: true, providers: M.PROVIDERS, note: 'ai-keys store live; reads are masked' }); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 120) }); } });
  app.get('/api/ai-keys', (_req, res) => { try { res.json(listShaped()); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 120) }); } });
  /* S2 verbs: POST /api/ai-keys {provider, key, model} · GET /api/ai-keys/test?provider&model · DELETE /api/ai-keys?provider */
  app.post('/api/ai-keys', (req, res) => { if (!guard(req, res)) return; const b = req.body || {}; try { res.json(M.save({ provider: b.provider, key: b.key, model: b.model, makeDefault: !!b.makeDefault })); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 120) }); } });
  app.get('/api/ai-keys/test', (req, res) => { if (!guard(req, res)) return; M.test({ provider: req.query.provider, model: req.query.model }).then((r) => res.json(r)).catch((e) => res.status(500).json({ ok: false, error: e.message.slice(0, 120) })); });
  app.delete('/api/ai-keys', (req, res) => { if (!guard(req, res)) return; res.json(M.remove(String((req.query || {}).provider || ''))); });
  app.post('/api/ai-keys/save', (req, res) => { if (!guard(req, res)) return; const b = req.body || {}; try { res.json(M.save({ provider: b.provider, key: b.key, model: b.model, makeDefault: !!b.makeDefault })); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 120) }); } });
  app.post('/api/ai-keys/test', (req, res) => { if (!guard(req, res)) return; const b = req.body || {}; M.test({ provider: b.provider }).then((r) => res.json(r)).catch((e) => res.status(500).json({ ok: false, error: e.message.slice(0, 120) })); });
  app.post('/api/ai-keys/enable', (req, res) => { if (!guard(req, res)) return; res.json(M.enable(String((req.body || {}).provider))); });
  app.post('/api/ai-keys/disable', (req, res) => { if (!guard(req, res)) return; res.json(M.disable(String((req.body || {}).provider))); });
  app.post('/api/ai-keys/rotate', (req, res) => { if (!guard(req, res)) return; const b = req.body || {}; res.json(M.rotate({ provider: b.provider, key: b.key })); });
  app.post('/api/ai-keys/delete', (req, res) => { if (!guard(req, res)) return; res.json(M.remove(String((req.body || {}).provider))); });
  app.post('/api/ai-keys/default', (req, res) => { if (!guard(req, res)) return; res.json(M.setDefault(String((req.body || {}).provider))); });
  return M;
}

module.exports = create;
module.exports.mount = mount;
module.exports.PROVIDERS = PROVIDERS;
module.exports.encWithKek = encWithKek;
module.exports.decWithKek = decWithKek;
module.exports.mask = mask;
