'use strict';
/**
 * token-sources — does every place that could hold a Dhan token agree? (docs/240)
 *
 * OWNER ORDER 2026-10-11: "All must use the shared TokenManager only … add a startup check:
 * if two token sources disagree → P5 critical alert."
 * WHY: 19:01 IST GET /api/health said token valid:false ("no token or malformed JWT", read
 * from DHAN_ACCESS_TOKEN) next to serverValid:true (the connector, on data/dhan-token.json).
 * Two readers, two sources, and nothing noticed.
 *
 * THE SOURCES (inventory, docs/240 §1)
 *   tokenManager  data/dhan-token.json via dhan-auth.js — THE source; every runtime reader uses it
 *   served        the token dhan-auth last handed to a caller in THIS process (fingerprint only)
 *   env           DHAN_ACCESS_TOKEN — legacy. No runtime code reads it since 2026-10-11, so if it
 *                 is still set it is an orphan copy: flagged whatever its value (policy: removed)
 *   redis         not used — no module stores a Dhan token in Redis (grep 2026-10-11); reported so
 *                 the answer is "checked, not used", not silence
 *
 * WHAT IT NEVER DOES: print, return or store a token or any part of one. A token is named by
 * fingerprint (first 8 hex of sha256, dhan-auth.fingerprint) + its JWT exp + the source name.
 * No broker call, no mint, no order code. Writes nothing but the alert (through the engine).
 */
const auth = require('./dhan-auth');

const RULE_ID = 'tokenSourceMismatch';
const istOf = (ms) => new Date(ms + 5.5 * 3600e3).toISOString().replace('T', ' ').slice(0, 19) + ' IST';

function describe(name, token, now, extra = {}) {
  const t = String(token || '').replace(/\s+/g, '');
  if (!t) return { name, present: false, ...extra };
  const expMs = auth.expiryOf(t);
  return { name, present: true, fingerprint: auth.fingerprint(t),
    expiresAtIST: expMs ? istOf(expMs) : null, hoursLeft: expMs ? +((expMs - now) / 3600e3).toFixed(2) : null,
    jwt: expMs !== null, ...extra };
}

/**
 * Every source, fingerprinted.
 * @param {object} [o] { env, now, store: () => ({token}|null), served: () => ({fingerprint,...}|null) } — injectable for tests
 */
function collect(o = {}) {
  const env = o.env || process.env;
  const now = o.now || Date.now();
  const store = o.store || auth.peek;
  const served = o.served || auth.served;
  const sources = [];
  let st = null; try { st = store(); } catch (_) { st = null; }   // an unreadable store is reported as absent below
  sources.push(describe('tokenManager', st && st.token, now, { where: auth.STORE_SOURCE, authoritative: true }));
  const sv = served();
  sources.push(sv ? { name: 'served', present: true, fingerprint: sv.fingerprint, where: `in-memory (${sv.source}, ${sv.at})` }
                  : { name: 'served', present: false, where: 'in-memory — nothing handed out yet in this process' });
  sources.push(describe('env', env[auth.LEGACY_ENV], now, { where: `process.env.${auth.LEGACY_ENV} (legacy, ignored since 2026-10-11)` }));
  sources.push({ name: 'redis', present: false, used: false, where: 'not used — no module stores a Dhan token in Redis' });
  return sources;
}

/**
 * The verdict. agree = every PRESENT source has the same fingerprint AND the legacy env var is not set.
 * @returns {{agree, sources, fingerprints, problems:[{type, why}], checkedAt}}
 */
function check(o = {}) {
  const now = o.now || Date.now();
  const sources = collect({ ...o, now });
  const present = sources.filter((s) => s.present);
  const fps = [...new Set(present.map((s) => s.fingerprint))];
  const problems = [];
  if (fps.length > 1) {
    problems.push({ type: 'MISMATCH', why: `sources disagree: ${present.map((s) => `${s.name}=${s.fingerprint}`).join(', ')}` });
  }
  const envSrc = sources.find((s) => s.name === 'env');
  if (envSrc && envSrc.present) {
    problems.push({ type: 'LEGACY_ENV_SET', why: `${auth.LEGACY_ENV} is still set (fingerprint ${envSrc.fingerprint}) — it is ignored; remove it from .env and restart` });
  }
  const tm = sources.find((s) => s.name === 'tokenManager');
  if (!tm.present) problems.push({ type: 'NO_STORE_TOKEN', why: `no token in ${auth.STORE_SOURCE} yet — the boot check mints one when PIN + TOTP are set` });
  const disagree = problems.some((p) => p.type === 'MISMATCH' || p.type === 'LEGACY_ENV_SET');
  return { ok: true, agree: !disagree, sources, fingerprints: fps, problems, checkedAt: new Date(now).toISOString(),
    note: 'tokens are named by fingerprint (first 8 hex of sha256) only; the token itself is never returned' };
}

/** the alert candidate for the engine (P5, critical → always delivered) */
function buildAlert(r) {
  const bad = r.problems.filter((p) => p.type === 'MISMATCH' || p.type === 'LEGACY_ENV_SET');
  const fields = {};
  for (const s of r.sources) if (s.present) fields[s.name] = s.fingerprint;
  fields.why = bad.map((p) => p.why).join(' · ');
  /* extra3 is what formatMessage prints on line 3 (the inbox body): source=fingerprint, then why */
  fields.extra3 = [...r.sources.filter((s) => s.present).map((s) => `${s.name} ${s.fingerprint}`), fields.why];
  return { rule: RULE_ID, priority: 'P5', critical: true, tag: 'INDEX', subject: 'dhan-token',
    title: `Dhan token sources disagree: ${bad.map((p) => p.type).join(' + ')}`,
    fields, gu: 'Dhan token બે જગ્યાએ જુદો છે — docs/240 જુઓ' };
}

let LAST = null;
/**
 * At the bot's start: warn (names + fingerprints only) and raise the P5 alert when sources disagree.
 * @param {object} deps { engine, log, env, now, store, served }
 */
function startupCheck(deps = {}) {
  const log = deps.log || console;
  const r = check(deps);
  const line = r.sources.filter((s) => s.present).map((s) => `${s.name}=${s.fingerprint}`).join(' ') || 'no source holds a token';
  if (r.agree) log.log(`[token-sources] agree: ${line}${r.problems.length ? ` · ${r.problems.map((p) => p.why).join(' · ')}` : ''}`);
  else {
    for (const p of r.problems) log.warn(`[token-sources] ${p.type}: ${p.why}`);
    const cand = buildAlert(r);
    let a = null;
    if (deps.engine && typeof deps.engine.emit === 'function') {
      try { a = deps.engine.emit(cand, deps.now || Date.now()); }
      catch (e) { log.warn(`[token-sources] P5 alert NOT raised (${e.message})`); }
      r.alert = a || { ...cand, notEmitted: 'engine.emit returned null (rule off or deduped)' };
    } else r.alert = { ...cand, notEmitted: 'no alerts engine' };
  }
  LAST = r;
  return r;
}

/** GET /api/token/sources — a fresh check (includes `served` once the connector has asked) + the startup result. */
function mount(app) {
  app.get('/api/token/sources', (_req, res) => {
    try { res.json({ ...check(), startup: LAST ? { at: LAST.checkedAt, agree: LAST.agree, problems: LAST.problems, alert: LAST.alert ? { id: LAST.alert.id || null, held: LAST.alert.held || null, notEmitted: LAST.alert.notEmitted || null } : null } : null, rule: RULE_ID }); }
    catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });
}

module.exports = { collect, check, buildAlert, startupCheck, mount, RULE_ID, last: () => LAST };
