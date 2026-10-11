/* ═══════════════════════════════════════════════════════════════════════════
   control-auth — the gate on the controls whose misuse is most expensive.

   WHY THIS IS NOT `auth.requireRole`

   `auth.js:requireRole` is a NO-OP when AUTH_ENABLED is false, and AUTH_ENABLED
   defaults to false. That is a defensible design for the dashboard: opt-in auth
   on a read surface. Applied to the kill switch it is not a gate at all, and it
   would look exactly like one in review.

   The endpoints this protects — trip the kill switch, RESET the kill switch,
   reload risk configuration, emergency stop — are reachable through a public
   tunnel today. Resetting a tripped kill switch from the internet is the single
   cheapest way to lose money in this system.

   So this gate NEVER no-ops.

   THE FAIL-CLOSED DEFAULT IS THE POINT

   If no CONTROL_TOKEN is configured and session auth is off, there is no way to
   authenticate — so the gate does not "allow because it cannot check". It falls
   back to LOOPBACK ONLY and tells the operator why. That is the same outcome
   the session brief prescribes as its stop condition, made automatic rather
   than remembered.

   THE PHONE MUST STILL WORK

   The manual flatten procedure (doc 073 §6) begins with "kill the bot from your
   phone". A gate that a phone browser cannot pass has not secured the system;
   it has removed the operator's stop button. So a query parameter is accepted
   alongside a header, because a phone browser can send one and cannot easily
   send the other. The trade-off is real — query strings land in browser history
   and proxy logs — and it is taken deliberately: an operator who cannot stop
   the bot is a worse outcome than a token in a history entry, and the token can
   be rotated.

   WHAT IS LOGGED

   Every request, allowed or denied, with its source. Never the credential
   itself, not even when it was wrong: a rejected token in a log is still a
   token someone typed, and logs are read by more people than credentials are.

   THE DISK AUDIT (owner work order 2026-10-11 STEP 1, docs/206 §9)

   The ring below is memory only. On 2026-10-11 the userAgent of the 11:47 POST
   that set universe.stock_strikes_each_side 5 → 7 was in that ring and was lost
   at the 11:53 restart, so WHO made the change stays Unknown (docs/226 §1).
   Every gated request is therefore ALSO appended to
   data/audit/config-audit-<IST day>.jsonl (CONFIG_AUDIT_DIR overrides the
   directory; test/run.js redirects it): auditId, at, route, ip, forwarded-for,
   userAgent, origin, referer, a per-browser session id (cookie `ag_sid`, set
   HttpOnly + SameSite=Strict on the response when absent), the auth user when
   the auth layer has one, `who` and `reason` as sent, the body's KEY NAMES and
   non-secret scalar values, and — when the route's module sets
   req.auditChanges — old → new per key. An ALLOWED request is written when its
   response finishes (so the status and the module's old → new are known); a
   DENIED one at once. Files are never deleted. A failed audit write is counted
   and printed; it never blocks the request (the module's own change log is
   the record that must exist — this file is the evidence of who sent it).
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { dataPath } = require('./data-paths.js');

const LOG_MAX = 500;

/* ── disk audit helpers ─────────────────────────────────────────────────── */
const AUDIT_ENV = 'CONFIG_AUDIT_DIR';
const auditDirOf = () => dataPath('audit', AUDIT_ENV);
const IST_MS = 5.5 * 3600e3;
const istDay = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const auditFileFor = (day, dir = auditDirOf()) => path.join(dir, `config-audit-${day}.jsonl`);
const SID_COOKIE = 'ag_sid';
const SID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const SID_MAX_AGE_S = 400 * 86400;          // browsers cap a cookie's life at 400 days
/* body leaves whose NAME looks like a credential are recorded as present, never with their value */
const SECRET_KEY_RE = /token|secret|passw|pwd|apikey|api_key|auth|cookie|otp|^pin$|^ct$|^key$|credential/i;

/** the ag_sid cookie value, or null when absent / malformed */
function sessionCookieOf(req) {
  const raw = req && req.headers && req.headers.cookie;
  if (typeof raw !== 'string' || !raw) return null;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== SID_COOKIE) continue;
    const v = part.slice(eq + 1).trim();
    return SID_RE.test(v) ? v : null;
  }
  return null;
}

/** add one Set-Cookie without dropping any the response already carries; false when the response cannot take one */
function appendSetCookie(res, value) {
  if (!res || typeof res.setHeader !== 'function' || typeof res.getHeader !== 'function' || res.headersSent) return false;
  const prev = res.getHeader('Set-Cookie');
  const list = prev == null ? [] : Array.isArray(prev) ? prev : [String(prev)];
  res.setHeader('Set-Cookie', [...list, value]);
  return true;
}

/** the per-browser session: { id, isNew }. Sets the cookie on `res` when the request had none. Idempotent per request. */
function sessionOf(req, res) {
  if (req && req.agSession) return req.agSession;
  const have = sessionCookieOf(req);
  const s = have ? { id: have, isNew: false, cookieSet: false }
    : { id: crypto.randomBytes(18).toString('base64url'), isNew: true, cookieSet: false };
  if (s.isNew) s.cookieSet = appendSetCookie(res, `${SID_COOKIE}=${s.id}; Path=/; Max-Age=${SID_MAX_AGE_S}; HttpOnly; SameSite=Strict`);
  if (req) req.agSession = s;
  return s;
}

const clip = (v, n) => (typeof v === 'string' ? (v.length > n ? v.slice(0, n) + '…' : v) : v);
/** the body as KEY NAMES plus non-secret scalar values (strings clipped) — never a credential, never a large blob */
function bodySummary(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { keys: [], values: {} };
  const keys = [], values = {};
  const walk = (o, p, depth) => {
    for (const k of Object.keys(o)) {
      if (keys.length >= 60) return;
      const q = p ? `${p}.${k}` : k, v = o[k];
      if (v && typeof v === 'object' && !Array.isArray(v) && depth < 4) { walk(v, q, depth + 1); continue; }
      keys.push(q);
      if (SECRET_KEY_RE.test(k)) { values[q] = '***'; continue; }
      if (v === null || typeof v === 'boolean' || typeof v === 'number') values[q] = v;
      else if (typeof v === 'string') values[q] = clip(v, 120);
      else if (Array.isArray(v)) values[q] = v.length <= 12 && v.every((x) => x === null || ['string', 'number', 'boolean'].includes(typeof x)) ? v.map((x) => clip(x, 40)) : `[${v.length} items]`;
    }
  };
  walk(body, '', 0);
  return { keys, values };
}

const AUDIT_STATS = { written: 0, failed: 0, lastError: null, lastFile: null };
/** append one record to the day's file (IST day of record.at). Never throws. → the file path, or null on failure */
function writeAudit(record, dir = auditDirOf()) {
  try {
    const file = auditFileFor(istDay(Date.parse(record.at) || Date.now()), dir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify(record) + '\n');
    AUDIT_STATS.written++; AUDIT_STATS.lastFile = file;
    return file;
  } catch (e) {
    AUDIT_STATS.failed++; AUDIT_STATS.lastError = e.message;
    console.error('[control-auth] audit record NOT written to disk:', e.message);
    return null;
  }
}

/** the records of one auditId (its day is inside the id: a-YYYYMMDD-xxxxxxxx). [] when absent. */
function readAudit(auditId, dir = auditDirOf()) {
  const m = /^a-(\d{4})(\d{2})(\d{2})-[0-9a-f]{8,}$/.exec(String(auditId || ''));
  if (!m) return [];
  let text = '';
  try { text = fs.readFileSync(auditFileFor(`${m[1]}-${m[2]}-${m[3]}`, dir), 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.includes(auditId)) continue;
    let row = null;
    try { row = JSON.parse(line); } catch (e) { row = { unreadable: line.slice(0, 200), error: e.message }; }
    if (row && (row.auditId === auditId || row.unreadable)) out.push(row);
  }
  return out;
}

const newAuditId = (ms) => `a-${istDay(ms).replace(/-/g, '')}-${crypto.randomBytes(5).toString('hex')}`;

function timingSafeEqual(a, b) {
  const A = Buffer.from(String(a || ''), 'utf8');
  const B = Buffer.from(String(b || ''), 'utf8');
  // Length is not secret and comparing different lengths would throw, so it is
  // checked first. The remaining comparison is constant-time.
  if (A.length !== B.length || A.length === 0) return false;
  return crypto.timingSafeEqual(A, B);
}

/* The logged path must not carry the credential.

   The phone path puts the token in the query string — deliberately, because a
   phone browser can send one and cannot easily send a header. That means
   `req.originalUrl` contains the secret, and writing it to the audit log would
   defeat the whole "never log the credential" rule through the back door.

   Found on 2026-07-31 by the Block 1 HTTP proof, which reported
   `token present anywhere in log? true`. The unit test had asserted the
   opposite and passed, because it built its request with the token in
   `req.query` and a clean `url` — a shape no real request ever has. */
const SECRET_PARAMS = ['ct', 'control_token', 'token', 'key', 'access_token'];
function redactPath(url) {
  const s = String(url || '');
  const q = s.indexOf('?');
  if (q < 0) return s;
  const base = s.slice(0, q);
  const parts = s.slice(q + 1).split('&').map(kv => {
    const eq = kv.indexOf('=');
    const k = eq < 0 ? kv : kv.slice(0, eq);
    return SECRET_PARAMS.includes(k.toLowerCase()) ? `${k}=***` : kv;
  });
  return `${base}?${parts.join('&')}`;
}

function sourceOf(req) {
  const fwd = req.headers?.['x-forwarded-for'];
  const direct = req.ip || req.socket?.remoteAddress || req.connection?.remoteAddress || null;
  return {
    // Behind a tunnel `direct` is the tunnel. Both are recorded because either
    // alone is misleading, and x-forwarded-for is caller-supplied and therefore
    // evidence of a claim rather than of a fact.
    direct: direct || null,
    forwardedFor: fwd ? String(fwd).split(',')[0].trim() : null,
    forwardedRaw: fwd ? String(fwd) : null,
    userAgent: req.headers?.['user-agent'] || null,
  };
}

function isLoopback(src) {
  const d = String(src.direct || '');
  const looksLocal = d === '127.0.0.1' || d === '::1' || d === '::ffff:127.0.0.1' || d === 'localhost';
  // A forwarded-for header means the request arrived through a proxy or tunnel.
  // Its presence disqualifies loopback regardless of what `direct` says, because
  // `direct` is then the proxy and proves nothing about the caller.
  return looksLocal && !src.forwardedRaw;
}

class ControlAuth {
  /**
   * @param {object} deps
   *   token   () => the configured shared secret, or null
   *   auth    the auth.js module (optional; used when session auth is on)
   *   now     () => epoch ms
   *   log
   */
  constructor(deps = {}) {
    this.getToken = deps.token || (() => process.env.CONTROL_TOKEN || null);
    this.auth = deps.auth || null;
    this.now = deps.now || (() => Date.now());
    this.log = deps.log || console;
    /* disk audit: deps.auditDir overrides; deps.audit === false switches it off (a unit test that wants memory only) */
    this.auditDir = deps.auditDir || null;
    this.auditOn = deps.audit !== false;
    this._log = [];
    this.stats = { allowed: 0, denied: 0, loopbackAllowed: 0, unconfiguredDenials: 0 };
  }

  /** Configuration state, for the status endpoint and the startup banner. */
  mode() {
    const tok = this.getToken();
    const sessionAuth = !!(this.auth && this.auth.ENABLED);
    if (tok) return { mode: 'token', sessionAuth, note: 'CONTROL_TOKEN is set' };
    if (sessionAuth) return { mode: 'session', sessionAuth, note: 'admin session required' };
    return {
      mode: 'loopback-only', sessionAuth: false,
      note: 'no CONTROL_TOKEN and session auth is off — control endpoints are reachable from this host ONLY. ' +
            'Set CONTROL_TOKEN to allow the operator phone through the tunnel.',
    };
  }

  _record(entry) {
    this._log.push(entry);
    if (this._log.length > LOG_MAX) this._log.shift();
    return entry;
  }

  recent(limit = 100) { return this._log.slice(-limit); }

  /** disk audit state, for the status endpoint */
  auditStatus() { return { on: this.auditOn, dir: this.auditDir || auditDirOf(), ...AUDIT_STATS }; }

  /** the auth layer's user for this request, when session auth is on and a valid token is present */
  _userOf(req) {
    if (!(this.auth && this.auth.ENABLED)) return null;
    try {
      const u = this.auth.verifyToken(this.auth.readToken(req));
      return u ? { sub: u.sub || null, role: u.role || null } : null;
    } catch (e) { return { error: String(e.message || e).slice(0, 120) }; }
  }

  /** the disk record of one gated request (the credential is never part of it) */
  _auditRecord(req, res, entry, src) {
    const h = req.headers || {};
    const sess = sessionOf(req, res);
    const body = req.body;
    const b = body && typeof body === 'object' ? body : {};
    return {
      auditId: entry.auditId, at: entry.at, action: entry.action, outcome: entry.outcome,
      via: entry.via || null, reason: entry.reason || null,
      route: `${req.method} ${entry.path}`,
      ip: src.direct, forwardedFor: src.forwardedRaw, userAgent: src.userAgent,
      origin: h.origin || null, referer: h.referer || h.referrer || null,
      session: sess.id, sessionNew: sess.isNew, sessionCookieSet: sess.cookieSet,
      user: this._userOf(req),
      who: typeof b.who === 'string' ? clip(b.who, 120) : (b.who === undefined ? null : '(not a string)'),
      whyGiven: typeof b.reason === 'string' ? clip(b.reason, 300) : null,
      body: bodySummary(body),
    };
  }

  _auditWrite(rec) { if (this.auditOn) writeAudit(rec, this.auditDir || auditDirOf()); }

  /**
   * Express middleware. Never a no-op.
   * @param {string} action  what is being controlled, for the log
   */
  gate(action) {
    return (req, res, next) => {
      const src = sourceOf(req);
      const presented =
        (req.headers?.['x-control-token']) ||
        (req.query && (req.query.ct || req.query.control_token)) ||
        (typeof req.headers?.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
          ? req.headers.authorization.slice(7) : null) ||
        null;

      const tok = this.getToken();
      const nowMs = this.now();
      const auditId = newAuditId(nowMs);
      const deny = (reason, status = 401) => {
        this.stats.denied++;
        const e = this._record({
          at: new Date(nowMs).toISOString(), action, outcome: 'DENIED', reason,
          method: req.method, path: redactPath(req.originalUrl || req.url),
          credentialPresented: !!presented,       // never the credential itself
          src, auditId, session: sessionOf(req, res).id,
        });
        this.log.warn?.(`[control-auth] DENIED ${action} from ${src.forwardedFor || src.direct || '?'} — ${reason}`);
        this._auditWrite({ ...this._auditRecord(req, res, e, src), status });
        return res.status(status).json({ error: 'unauthorized', action, reason, auditId });
      };
      const allow = (via) => {
        this.stats.allowed++;
        const e = this._record({
          at: new Date(nowMs).toISOString(), action, outcome: 'ALLOWED', via,
          method: req.method, path: redactPath(req.originalUrl || req.url),
          credentialPresented: !!presented, src, auditId, session: sessionOf(req, res).id,
        });
        this.log.warn?.(`[control-auth] ALLOWED ${action} via ${via} from ${src.forwardedFor || src.direct || '?'}`);
        req.controlVia = via;
        req.auditId = auditId;
        /* written when the response ends, so the status and the module's old → new (req.auditChanges) are in it;
           a response that never finishes (client gone) is written on 'close' with finished:false */
        if (res && typeof res.once === 'function') {
          let done = false;
          const fin = (finished) => () => {
            if (done) return; done = true;
            /* built here, not at allow time: a route-level json() parser runs AFTER this gate, so req.body is only
               complete once the handler has run */
            this._auditWrite({ ...this._auditRecord(req, res, e, src), status: res.statusCode || null, finished, result: req.auditResult || null, changes: req.auditChanges || null });
          };
          res.once('finish', fin(true)); res.once('close', fin(false));
        } else this._auditWrite({ ...this._auditRecord(req, res, e, src), status: null, finished: null, result: null, changes: null });
        return next();
      };

      // 1. shared secret
      if (tok) {
        if (presented && timingSafeEqual(presented, tok)) return allow('control-token');
        // Fall through to a session check rather than denying here — an admin
        // with a valid session should not be locked out because they omitted a
        // token they were never given.
      }

      // 2. admin session, when platform auth is on
      if (this.auth && this.auth.ENABLED) {
        const u = this.auth.verifyToken(this.auth.readToken(req));
        if (u && this.auth.roleOk(u.role, 'admin')) return allow(`session:${u.sub}`);
        if (u) return deny(`role '${u.role}' is not admin`, 403);
      }

      // 3. nothing is configured — loopback only, and say so
      if (!tok && !(this.auth && this.auth.ENABLED)) {
        if (isLoopback(src)) { this.stats.loopbackAllowed++; return allow('loopback'); }
        this.stats.unconfiguredDenials++;
        return deny('no CONTROL_TOKEN configured and session auth is off — control endpoints are loopback-only until one is set');
      }

      return deny(presented ? 'invalid control token' : 'no credential presented');
    };
  }
}

module.exports = {
  ControlAuth, timingSafeEqual, isLoopback, sourceOf, redactPath,
  // disk audit (docs/206 §9)
  sessionOf, sessionCookieOf, bodySummary, writeAudit, readAudit, auditFileFor, auditDirOf, istDay, newAuditId,
  AUDIT_ENV, SID_COOKIE, AUDIT_STATS,
};
