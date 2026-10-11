'use strict';
/* @test:unit @test:integration @test:regression @test:failure — token-sources.js + the single Dhan TokenManager (docs/240).
   Owner order 2026-10-11: "All must use the shared TokenManager only … if two token sources disagree → P5 critical alert."
   Regression: 19:01 IST /api/health said valid:false (read DHAN_ACCESS_TOKEN) next to serverValid:true (the connector,
   on data/dhan-token.json). Every token here is a SYNTHETIC JWT built in this file; every check runs in a temp
   DATA_DIR, so the real data/dhan-token.json is never read or written. No network, no mint, no order code.
   The last section asserts that no fake token (or any 12+ char piece of one) reaches a log line, a result or a route. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tok-src-'));
const OLD_ENV = { ...process.env };
process.env.DATA_DIR = tmp;
delete process.env.DHAN_ACCESS_TOKEN;

const A = require(path.join(ROOT, 'dhan-auth.js'));
const TS = require(path.join(ROOT, 'token-sources.js'));
const AE = require(path.join(ROOT, 'alerts-engine.js'));
const BT = require(path.join(ROOT, 'broker-token.js'));
console.log('token-sources\n');

/* synthetic JWTs — distinct payloads and signatures so every fingerprint differs */
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const jwt = (expMs, tag) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(expMs / 1000), dhanClientId: '1100000000', tag })}.FAKESIG${tag}${'x'.repeat(24)}`;
const TOK_A = jwt(Date.now() + 15 * 3600e3, 'AAAAAAAAAAAA');
const TOK_B = jwt(Date.now() + 9 * 3600e3, 'BBBBBBBBBBBB');
const TOK_OLD = jwt(Date.now() - 3600e3, 'OLDOLDOLDOLD');
const ALL = [TOK_A, TOK_B, TOK_OLD];
const storeFile = path.join(tmp, 'dhan-token.json');
const setStore = (t) => { if (t) A.writeStored(t, 'test'); else { try { fs.unlinkSync(storeFile); } catch (_) { /* absent already */ } } };
const cap = () => { const lines = []; return { lines, warn: (s) => lines.push('W ' + s), log: (s) => lines.push('L ' + s) }; };
const seen = []; // every string a human or another module could see — checked for leaks at the end
const keep = (x) => { seen.push(typeof x === 'string' ? x : JSON.stringify(x)); return x; };

/* also capture REAL console output for the whole run */
const realLog = console.log, realWarn = console.warn, realErr = console.error;
const consoleOut = [];
const tee = (fn) => (...a) => { consoleOut.push(a.map(String).join(' ')); fn(...a); };
console.log = tee(realLog); console.warn = tee(realWarn); console.error = tee(realErr);

(async () => {

/* ── 1 · fingerprint ── */
{
  const f = A.fingerprint(TOK_A);
  ok(/^[0-9a-f]{8}$/.test(f) && f === A.fingerprint(TOK_A) && f !== A.fingerprint(TOK_B), 'fingerprint = first 8 hex of sha256: stable, and different tokens differ');
  ok(A.fingerprint(' ' + TOK_A + '\n') === f && A.fingerprint('') === null, 'whitespace is ignored; no token → null');
}

/* ── 2 · the TokenManager is the ONE source: current() ignores DHAN_ACCESS_TOKEN ── */
{
  setStore(TOK_A);
  process.env.DHAN_ACCESS_TOKEN = TOK_B;
  const c = await A.current({ fetchImpl: async () => { throw new Error('no network in this test'); } });
  ok(c.ok && c.token === TOK_A && c.source === 'data/dhan-token.json', 'current() returns the STORED token even with DHAN_ACCESS_TOKEN set (env ignored)');
  ok(A.served() && A.served().fingerprint === A.fingerprint(TOK_A) && !('token' in A.served()), 'and records what it served by fingerprint only');
  const v = keep(A.view());
  ok(v.fingerprint === A.fingerprint(TOK_A) && v.valid && v.sameAsServed === true && v.legacyEnvSet === true && v.hoursLeft > 14 && /IST$/.test(v.expiresAtIST),
    'view(): source, fingerprint, expiry (IST), hoursLeft, valid, sameAsServed; the legacy env var is reported as SET');
  ok(!Object.values(v).some((x) => x === TOK_A || x === TOK_B), 'view() never carries a token');
  delete process.env.DHAN_ACCESS_TOKEN;
}

/* ── 3 · /api/health's token block (broker-token) reads the TokenManager, not the env var ── */
{
  setStore(TOK_A);
  process.env.DHAN_ACCESS_TOKEN = '';                               // the owner removed it
  const st = keep(BT.statusForConnector('dhan'));
  ok(st.valid === true && st.source === 'data/dhan-token.json' && st.fingerprint === A.fingerprint(TOK_A) && st.tokenEnv === null,
    'THE 19:01 REGRESSION: with DHAN_ACCESS_TOKEN empty the Dhan status is valid, from data/dhan-token.json [was valid:false "no token or malformed JWT"]');
  ok(st.payload && Object.keys(st.payload).join() === 'exp' && st.servedFingerprint === A.fingerprint(TOK_A) && st.sameAsServed === true,
    'payload carries the exp claim alone (no client id), and servedFingerprint = fingerprint (same token as the connector)');
  setStore(null);
  const none = keep(BT.statusForConnector('dhan'));
  ok(none.valid === false && /no token in data\/dhan-token\.json/.test(none.reason), 'an empty store says so (by store name), not "malformed JWT"');
  delete process.env.DHAN_ACCESS_TOKEN;
}

/* ── 4 · check(): single source → agree ── */
{
  setStore(TOK_A);
  const r = keep(TS.check({ env: {}, served: () => null }));
  ok(r.agree === true && r.fingerprints.length === 1 && r.problems.length === 0, 'one source (the store) → agree:true, no problem');
  const names = r.sources.map((s) => s.name).join();
  ok(names === 'tokenManager,served,env,redis' && r.sources.find((s) => s.name === 'redis').used === false, 'every source is listed (tokenManager, served, env, redis — redis "not used")');
  const r2 = keep(TS.check({ env: {}, served: () => ({ fingerprint: A.fingerprint(TOK_A), source: 'data/dhan-token.json', at: 'x' }) }));
  ok(r2.agree === true && r2.fingerprints.length === 1, 'store + served with the same fingerprint → agree');
}

/* ── 5 · two DISAGREEING sources → mismatch + P5 alert object ── */
{
  setStore(TOK_A);
  const r = keep(TS.check({ env: {}, served: () => ({ fingerprint: A.fingerprint(TOK_B), source: 'freshly minted', at: 'x' }) }));
  ok(r.agree === false && r.problems.some((p) => p.type === 'MISMATCH') && r.fingerprints.length === 2, 'store ≠ served → agree:false, MISMATCH');
  const log = cap();
  const s = keep(TS.startupCheck({ env: { DHAN_ACCESS_TOKEN: TOK_B }, served: () => null, log }));
  ok(s.agree === false && s.problems.some((p) => p.type === 'MISMATCH') && s.problems.some((p) => p.type === 'LEGACY_ENV_SET'), 'store ≠ env → MISMATCH and LEGACY_ENV_SET');
  ok(s.alert && s.alert.rule === 'tokenSourceMismatch' && s.alert.priority === 'P5' && s.alert.critical === true && s.alert.notEmitted === 'no alerts engine',
    'the alert candidate is rule tokenSourceMismatch, P5, critical (no engine passed → notEmitted says so)');
  ok(s.alert.fields.tokenManager === A.fingerprint(TOK_A) && s.alert.fields.env === A.fingerprint(TOK_B), 'the alert names each source by fingerprint');
  ok(log.lines.filter((l) => /^W \[token-sources\]/.test(l)).length === 2 && log.lines.some((l) => l.includes(A.fingerprint(TOK_B))), 'console.warn: one line per problem, with source names + fingerprints');
  log.lines.forEach(keep);
}

/* ── 6 · env var set while the policy says removed → flagged even when it EQUALS the store ── */
{
  setStore(TOK_A);
  const r = keep(TS.check({ env: { DHAN_ACCESS_TOKEN: TOK_A }, served: () => null }));
  ok(r.agree === false && !r.problems.some((p) => p.type === 'MISMATCH') && r.problems.some((p) => p.type === 'LEGACY_ENV_SET'),
    'env var set to the SAME token → no MISMATCH but LEGACY_ENV_SET: agree:false (it must be removed)');
  const r2 = keep(TS.check({ env: { DHAN_ACCESS_TOKEN: '   ' }, served: () => null }));
  ok(r2.agree === true, 'an empty / whitespace-only env var counts as removed');
  setStore(null);
  const r3 = keep(TS.check({ env: {}, served: () => null }));
  ok(r3.agree === true && r3.problems.length === 1 && r3.problems[0].type === 'NO_STORE_TOKEN', 'no token anywhere → agree (nothing disagrees) but NO_STORE_TOKEN is reported, no alert');
}

/* ── 7 · through a REAL alerts engine: rule registered, on by default, delivered even when muted ── */
{
  setStore(TOK_A);
  const dir = fs.mkdtempSync(path.join(tmp, 'ae-'));
  const inbox = [];
  const E = new AE.AlertsEngine({ dir, configFile: path.join(dir, 'alerts.json'), noBuild: true, telegram: null, inbox: { send: async (x) => { inbox.push(x); return { delivered: true }; } } });
  ok(AE.RULE.tokenSourceMismatch && AE.RULE.tokenSourceMismatch.p === 'P5' && AE.RULE.tokenSourceMismatch.n === 36 && E.cfg.rules.tokenSourceMismatch.on === true,
    'tokenSourceMismatch is rule 36 in the registry (P5) and on by default');
  const cfgReal = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'alerts.json'), 'utf8'));
  ok(!!cfgReal.rules.tokenSourceMismatch && cfgReal.rules.tokenSourceMismatch.on === true, 'config/alerts.json carries the default {on:true}');
  E.setMute({ type: 'tokenSourceMismatch', enabled: false, sound: false, confirm: true });
  const s = keep(TS.startupCheck({ engine: E, env: { DHAN_ACCESS_TOKEN: TOK_B }, served: () => null, log: cap() }));
  const a = s.alert;
  ok(a && a.id && a.rule === 'tokenSourceMismatch' && a.priority === 'P5' && a.critical && !a.held, 'muted or not, the critical P5 alert is DELIVERED (not held)');
  ok(inbox.length === 1 && /tokenManager/.test(inbox[0].body) && inbox[0].body.includes(A.fingerprint(TOK_B)), 'it reaches the inbox with the fingerprints');
  keep(inbox); keep(fs.readFileSync(path.join(dir, `alerts-${a.day}.jsonl`), 'utf8'));
}

/* ── 8 · GET /api/token/sources ── */
{
  setStore(TOK_A);
  const express = require('express'); const http = require('http');
  const app = express(); TS.mount(app);
  const srv = http.createServer(app); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const body = await fetch(`http://127.0.0.1:${srv.address().port}/api/token/sources`).then((r) => r.text());
  srv.close();
  keep(body);
  const j = JSON.parse(body);
  ok(j.ok && typeof j.agree === 'boolean' && Array.isArray(j.sources) && j.rule === 'tokenSourceMismatch' && j.sources[0].fingerprint === A.fingerprint(TOK_A),
    'GET /api/token/sources → {agree, sources[{name, fingerprint, expiresAtIST}], problems, startup, rule}');
}

/* ── 9 · order engines: the expiry check reads the TokenManager store (fail closed) ── */
{
  const engines = { execution: require(path.join(ROOT, 'execution-engine.js')), afternoon: require(path.join(ROOT, 'afternoon-engine.js')), stock: require(path.join(ROOT, 'stock', 'stock-engine.js')) };
  const klass = (m) => (typeof m === 'function' && m.prototype && m.prototype._isTokenExpired ? m : Object.values(m).find((v) => typeof v === 'function' && v.prototype && v.prototype._isTokenExpired));
  for (const [name, m] of Object.entries(engines)) {
    const K = klass(m); const f = () => K.prototype._isTokenExpired.call({});
    /* characterization (same answers as before the change, when env and store held the same token) */
    setStore(TOK_A); const valid = f();
    setStore(TOK_OLD); const expired = f();
    setStore(null); const missing = f();
    setStore('not-a-jwt'); const malformed = f();
    ok(valid === false && expired === true && missing === true && malformed === true, `${name}: valid → false; expired, missing, malformed → true (fail closed, unchanged)`);
    /* the change: the env var alone no longer makes a token */
    setStore(null); process.env.DHAN_ACCESS_TOKEN = TOK_A;
    ok(f() === true, `${name}: a valid DHAN_ACCESS_TOKEN with an EMPTY store → expired (env not read, docs/240)`);
    delete process.env.DHAN_ACCESS_TOKEN;
  }
}

/* ── 10 · connector-select: a pasted token alone is no longer a credential ── */
{
  const { selectConnector } = require(path.join(ROOT, 'connector-select.js'));
  class Fake { constructor(o) { this.opts = o; } }
  let err = null;
  try { selectConnector({ LIVE_CONNECTOR: 'dhan', DHAN_CLIENT_ID: '1100000000', DHAN_ACCESS_TOKEN: TOK_A }, { dhan: Fake, upstox: Fake, kotak: Fake }); } catch (e) { err = e; }
  ok(err && err.code === 'CONNECTOR_CREDENTIALS' && /DHAN_PIN/.test(err.message) && !err.message.includes(TOK_A), 'LIVE_CONNECTOR=dhan with only DHAN_ACCESS_TOKEN → refused, PIN + TOTP named, token not echoed');
  keep(err.message);
}

/* ── 11 · ratchet: no runtime file reads DHAN_ACCESS_TOKEN's VALUE any more ── */
{
  const offenders = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (/^(node_modules|deprecated|archive|backups|dist|public|data|bt-data|test|\.git|\.tmp.*)$/.test(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!/\.(js|mjs|cjs)$/.test(e.name)) continue;
      const lines = fs.readFileSync(p, 'utf8').split('\n');
      lines.forEach((l, i) => { if (/env(\.|\[['"])DHAN_ACCESS_TOKEN\b/.test(l) && !/^\s*(\/\/|\*|\/\*)/.test(l)) offenders.push(`${path.relative(ROOT, p)}:${i + 1}`); });
    }
  };
  walk(ROOT);
  ok(offenders.length === 0, `no runtime code reads process.env.DHAN_ACCESS_TOKEN (presence checks go through dhan-auth LEGACY_ENV) ${offenders.join(' ')}`);
}

/* ── 12 · NOTHING printed or returned contains a fake token (or a 12+ char piece of one) ── */
{
  console.log = realLog; console.warn = realWarn; console.error = realErr;
  const hay = seen.concat(consoleOut).join('\n');
  const pieces = [];
  for (const t of ALL) { for (const part of t.split('.')) if (part.length >= 12) pieces.push(part); pieces.push(t); }
  const leaked = pieces.filter((p) => hay.includes(p));
  ok(hay.length > 2000 && leaked.length === 0, `no fake token, header, payload or signature appears in ${seen.length} results/logs/routes + ${consoleOut.length} console lines`);
}

process.env = OLD_ENV;
console.log(`\n${n} assertions passed`);
})().catch((e) => { console.log = realLog; console.warn = realWarn; console.error = realErr; console.error(e); process.exit(1); });
