'use strict';
/**
 * config-guard — a config file that changed WITHOUT an entry in its change log is reported at startup:
 * console.warn with the keys (old → new), one line per change in data/config-guard/incidents.jsonl, and a
 * P5 alert `configUnlogged` through the alerts engine (critical, so it is always delivered — even with the
 * type's Sound or Enabled switched off on the Alert Center).
 *
 * OWNER ORDER 2026-10-11: "any config change without a config_changes entry → startup warning + P5 alert."
 * WHY: at 11:47:06 IST config/option-system.json universe.stock_strikes_each_side went 5 → 7 and nobody could
 * say who did it (docs/226). That change WAS logged (POST /api/option-system, who "owner" = the page's default
 * box). This guard covers the other half: an edit that bypasses the API — a hand edit, a git checkout, a script
 * that writes the file — leaves no log line at all, and today nothing would notice.
 *
 * HOW (no writer is hooked; the logs ARE the evidence)
 *   data/config-guard/fingerprints.json keeps, per guarded file: sha256 of the text, every leaf value
 *   (dotted keys), and how many bytes of each change log had been read. At startup:
 *     expected = the stored leaves + every log row appended since (replayed in order)
 *     actual   = the file on disk now
 *   A leaf where actual ≠ expected, and the per-file rule cannot explain it, is UNLOGGED. A log row whose `old`
 *   is neither the expected value nor its own `new` is also reported: the file changed before that row was
 *   written (LOG_OLD_MISMATCH). Then the stored state becomes the file on disk (each incident is raised once;
 *   the incident file keeps it). An unreadable file is reported and its last good state is KEPT.
 *
 * GUARDED FILES (a file needs a change log to be guarded)
 *   config/option-system.json  ← data/option-system/changes.jsonl ({at, who, key, old, new}; option-config.js)
 *   config/alerts.json         ← data/alerts-engine/mute-changes.jsonl (mute) + config-changes.jsonl (settings
 *                                saves, added 2026-10-11 in alerts-engine.js). Explained without a row:
 *                                muteUpdatedAt (the mute row carries the time); a key the engine fills with its
 *                                default or drops as unknown on a write; a key option-system owns holding the
 *                                option-system value (that change is logged in option-system's log).
 *   data/config-overrides.json ← NO change log exists (engine on/off toggles in server.js write it without one).
 *                                Reported as a console warning "changed since the last start — this file has no
 *                                change log", never as an alert: every legitimate toggle would raise one.
 *
 * NOT COVERED (honest): a change made through the logged API with a wrong `who` — exactly the 11:47 case — is
 * "logged" and stays silent here. Who sat behind that API call is the control-auth audit ring (userAgent, ip),
 * which is in memory only and was lost at the 11:53 restart.
 *
 * Writes only data/config-guard/*. No broker call, no order code.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { dataPath } = require('./data-paths.js');
const { writeJsonSync, writeFileAtomicSync } = require('./safe-write');

const RULE_ID = 'configUnlogged';
const ROOT = __dirname;
const storeFileOf = () => dataPath(path.join('config-guard', 'fingerprints.json'), 'CONFIG_GUARD_FILE');
const incidentsFileOf = () => dataPath(path.join('config-guard', 'incidents.jsonl'), 'CONFIG_GUARD_INCIDENTS_FILE');

const isPlain = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const show = (v) => (v === undefined ? '(absent)' : JSON.stringify(v));
const rel = (f) => path.relative(ROOT, f).replace(/\\/g, '/') || f;

/** { a: { b: 1, c: [1] } } → { 'a.b': 1, 'a.c': [1] } — plain objects are walked, arrays and scalars are leaves */
function flatten(obj, prefix = '', out = {}) {
  if (!isPlain(obj)) { if (prefix) out[prefix] = obj; return out; }
  for (const k of Object.keys(obj)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (isPlain(obj[k])) flatten(obj[k], p, out); else out[p] = obj[k];
  }
  return out;
}

/** the file's text, or why not: { exists, text?, error? } */
function readText(file) {
  try { return { exists: true, text: fs.readFileSync(file, 'utf8') }; }
  catch (e) { return e.code === 'ENOENT' ? { exists: false } : { exists: true, error: `${e.code || 'read error'}: ${e.message}` }; }
}
function parseJson(text) {
  try { return { ok: true, value: JSON.parse(text) }; }
  catch (e) { return { ok: false, error: e.message }; }
}

/** rows appended to a JSONL log since byte `from` → { rows, bytes, truncated, bad } */
function readLogSince(file, from = 0) {
  let buf;
  try { buf = fs.readFileSync(file); }
  catch (e) {
    if (e.code === 'ENOENT') return { rows: [], bytes: 0, truncated: from > 0, bad: [], missing: true };
    return { rows: [], bytes: from, truncated: false, bad: [`${rel(file)}: ${e.message}`], error: true };
  }
  if (buf.length < from) return { rows: [], bytes: buf.length, truncated: true, bad: [] };
  /* only whole lines: a row being appended right now is read at the next start */
  const tail = buf.subarray(from);
  const lastNl = tail.lastIndexOf(10);
  const whole = lastNl >= 0 ? tail.subarray(0, lastNl + 1) : Buffer.alloc(0);
  const rows = [], bad = [];
  for (const line of whole.toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); }
    catch (e) { bad.push(`${rel(file)}: unreadable row (${e.message}): ${line.slice(0, 120)}`); }
  }
  return { rows, bytes: from + whole.length, truncated: false, bad };
}

/* ── replay: one log row applied to the expected leaves. Returns a finding when the row's `old` disagrees ── */
function replayKeyRow(exp, row) {
  if (!row || typeof row.key !== 'string') return null;
  const cur = exp[row.key];
  let finding = null;
  if ('old' in row && !same(cur, row.old) && !same(cur, row.new)) {
    finding = { type: 'LOG_OLD_MISMATCH', key: row.key, old: cur, new: row.old, at: row.at || null, who: row.who || null,
      why: `the log says ${row.key} was ${show(row.old)} before this change, but the last logged state is ${show(cur)} — the file changed in between without a log row` };
  }
  if (row.op === 'del') delete exp[row.key]; else exp[row.key] = row.new;
  return finding;
}
function replayAlertsRow(exp, row, logName) {
  if (logName === 'settings') return replayKeyRow(exp, row);
  if (!row) return null;
  if (row.via === 'mute' && typeof row.type === 'string' && isPlain(row.to)) {
    const base = `mute.${row.type}`;
    if (row.to.sound !== false && row.to.enabled !== false) { delete exp[`${base}.sound`]; delete exp[`${base}.enabled`]; }
    else { exp[`${base}.sound`] = row.to.sound !== false; exp[`${base}.enabled`] = row.to.enabled !== false; }
  } else if (row.via === 'settings' && isPlain(row.after)) {
    for (const k of Object.keys(exp)) if (k.startsWith('mute.')) delete exp[k];
    Object.assign(exp, flatten(row.after, 'mute'));
  }
  return null;
}

/* ── per-file explanations for differences that are not changes ── */
function alertsExplainer() {
  let ctx = null;
  const build = () => {
    const AE = require('./alerts-engine.js');
    const defaults = flatten(AE.defaultConfig());
    const owned = {};
    try {
      const sys = require('./option-config.js').load();
      for (const [, p, fn] of AE.OS_ALERTS) Object.assign(owned, flatten(fn(sys), p));
    } catch (e) { console.warn('[config-guard] option-system values unavailable for the alerts.json check:', e.message); }
    return { defaults, owned };
  };
  return (key, expected, actual) => {
    if (!ctx) ctx = build();
    if (expected === undefined && key in ctx.defaults && same(actual, ctx.defaults[key])) return 'default value filled in by the alerts engine on a write';
    if (actual === undefined && !(key in ctx.defaults)) return 'unknown key dropped by the alerts engine on a write';
    /* Telegram REMOVED 2026-10-12 (A16): an engine started before that still writes its old OFF values back; never "on" */
    if (expected === undefined && /^channels\.telegram(Digest|Priorities)?$/.test(key) && actual !== true && !(key in ctx.defaults)) return 'old Telegram OFF value written by an engine started before 2026-10-12 (Telegram removed; dropped at the next write)';
    if (key in ctx.owned && same(actual, ctx.owned[key])) return 'value set by config/option-system.json (logged in its own change log)';
    return null;
  };
}

/** The production list. Paths follow each owner's own overrides, so a redirected test never reads the real files. */
function defaultSpecs() {
  const aeDir = dataPath('alerts-engine', 'ALERTS_ENGINE_DIR');
  return [
    { id: 'option-system', file: process.env.OPTION_SYSTEM_CONFIG || path.join(ROOT, 'config', 'option-system.json'),
      logs: [{ name: 'changes', file: dataPath(path.join('option-system', 'changes.jsonl'), 'OPTION_SYSTEM_CHANGES_FILE') }],
      replay: (exp, row) => replayKeyRow(exp, row), via: 'POST /api/option-system (page /option-system.html)' },
    { id: 'alerts', file: path.join(ROOT, 'config', 'alerts.json'),
      logs: [{ name: 'mute', file: path.join(aeDir, 'mute-changes.jsonl') }, { name: 'settings', file: path.join(aeDir, 'config-changes.jsonl') }],
      replay: replayAlertsRow, ignore: ['muteUpdatedAt'], explain: alertsExplainer(), via: 'POST /api/alerts-engine/settings or /mute (page /alerts.html)' },
    { id: 'config-overrides', file: dataPath('config-overrides.json', 'CONFIG_OVERRIDES_FILE'), logs: [], mode: 'nolog',
      via: 'engine on/off toggles in server.js (no change log exists)' },
  ];
}

/** Load the store. Missing → empty (first run). Unreadable → empty + quarantined copy + a finding. */
function loadStore(file) {
  const r = readText(file);
  if (!r.exists) return { store: { version: 1, files: {} }, firstRun: true };
  const p = r.error ? { ok: false, error: r.error } : parseJson(r.text);
  if (p.ok && isPlain(p.value) && isPlain(p.value.files)) return { store: p.value, firstRun: false };
  const q = `${file}.unreadable-${Date.now()}`;
  try { if (r.text !== undefined) writeFileAtomicSync(q, r.text); }
  catch (e) { console.warn('[config-guard] could not keep a copy of the unreadable store:', e.message); }
  return { store: { version: 1, files: {} }, firstRun: true,
    finding: { type: 'STORE_UNREADABLE', file: rel(file), why: `fingerprint store unreadable (${p.ok ? 'not a {files:{}} object' : p.error}) — changes made while it was broken cannot be checked; copy kept at ${rel(q)}; new baseline taken` } };
}

/** Check one file against its stored state. Pure apart from reading the file and its logs. */
function checkFile(spec, prev) {
  const file = spec.file, findings = [], explained = [], notes = [];
  const r = readText(file);
  const logState = {};
  const nextLogs = () => { const o = {}; for (const L of spec.logs || []) o[L.name] = { file: rel(L.file), bytes: logState[L.name] !== undefined ? logState[L.name] : (prev && prev.logs && prev.logs[L.name] ? prev.logs[L.name].bytes : 0) }; return o; };

  if (!r.exists) {
    if (prev && prev.exists) findings.push({ type: 'DELETED', file: rel(file), why: 'the file existed at the last start and is gone now' });
    return { id: spec.id, file: rel(file), findings, explained, notes, next: { exists: false, sha: null, flat: {}, at: new Date().toISOString(), logs: nextLogs() } };
  }
  const parsed = r.error ? { ok: false, error: r.error } : parseJson(r.text);
  if (!parsed.ok) {
    findings.push({ type: 'UNREADABLE', file: rel(file), why: `not valid JSON (${parsed.error}) — the last good state is kept for the next check` });
    return { id: spec.id, file: rel(file), findings, explained, notes, next: prev || null, keep: true };
  }
  const actual = flatten(parsed.value);
  const digest = sha(r.text);
  if (!prev || !prev.exists) {
    if (!prev) notes.push('first run: baseline created, nothing to compare');
    else notes.push('the file was absent at the last start and exists now: baseline created');
    for (const L of spec.logs || []) { const lr = readLogSince(L.file, 0); logState[L.name] = lr.bytes; }
    return { id: spec.id, file: rel(file), findings, explained, notes, baseline: !prev, next: { exists: true, sha: digest, flat: actual, at: new Date().toISOString(), logs: nextLogs() } };
  }

  /* expected = last state + every log row since */
  const exp = { ...(prev.flat || {}) };
  let rowsSeen = 0;
  for (const L of spec.logs || []) {
    const from = prev.logs && prev.logs[L.name] ? prev.logs[L.name].bytes : 0;
    const lr = readLogSince(L.file, from);
    logState[L.name] = lr.bytes;
    if (lr.truncated) findings.push({ type: 'LOG_TRUNCATED', file: rel(L.file), why: `the change log is shorter than at the last start (${from} → ${lr.bytes} bytes): rows were removed or the log was replaced` });
    for (const b of lr.bad) notes.push(b);
    for (const row of lr.rows) { rowsSeen++; const f = spec.replay ? spec.replay(exp, row, L.name) : null; if (f) findings.push({ ...f, file: rel(file), log: rel(L.file) }); }
  }

  const ignore = new Set(spec.ignore || []);
  const changes = [];
  for (const k of new Set([...Object.keys(exp), ...Object.keys(actual)])) {
    if (ignore.has(k) || same(exp[k], actual[k])) continue;
    const why = spec.explain ? spec.explain(k, exp[k], actual[k]) : null;
    if (why) explained.push({ key: k, old: exp[k], new: actual[k], why });
    else changes.push({ key: k, old: exp[k], new: actual[k] });
  }
  if (changes.length) {
    if (spec.mode === 'nolog') notes.push(...changes.map((c) => `changed since the last start (this file has no change log): ${c.key} ${show(c.old)} → ${show(c.new)}`));
    else findings.push({ type: 'UNLOGGED', file: rel(file), changes, why: `${changes.length} key(s) differ from the last logged state and no row in ${(spec.logs || []).map((L) => rel(L.file)).join(' / ')} explains them` });
  }
  return { id: spec.id, file: rel(file), findings, explained, notes, rowsReplayed: rowsSeen, shaChanged: digest !== prev.sha,
    next: { exists: true, sha: digest, flat: actual, at: new Date().toISOString(), logs: nextLogs() } };
}

/** The alert candidate for the alerts engine (P5, critical → always delivered). */
function buildAlert(f) {
  const lines = f.type === 'UNLOGGED' ? f.changes.slice(0, 8).map((c) => `${c.key}: ${show(c.old)} → ${show(c.new)}`) : [f.why];
  if (f.type === 'UNLOGGED' && f.changes.length > 8) lines.push(`… ${f.changes.length - 8} more (data/config-guard/incidents.jsonl)`);
  const title = f.type === 'UNLOGGED' ? `Config changed with no log entry: ${f.changes.length} key(s)` :
    f.type === 'LOG_OLD_MISMATCH' ? `Config changed with no log entry before a logged change of ${f.key}` :
      f.type === 'UNREADABLE' ? 'Config file unreadable at startup' :
        f.type === 'DELETED' ? 'Config file deleted' :
          f.type === 'LOG_TRUNCATED' ? 'Config change log shortened' : 'Config fingerprint store unreadable';
  return {
    rule: RULE_ID, priority: 'P5', critical: true, title, subject: f.file || 'config',
    onceKey: `cfgguard|${f.type}|${f.file || ''}|${sha(JSON.stringify(f)).slice(0, 16)}`,
    fields: { extra2: lines.slice(0, 9), extra3: ['who/when unknown — check git status, data/config-guard/incidents.jsonl'] },
    gu: 'કોન્ફિગ ફાઇલમાં લોગ વગર ફેરફાર થયો છે — કોણે કર્યો તે તપાસો.',
  };
}

const ALERTABLE = new Set(['UNLOGGED', 'LOG_OLD_MISMATCH', 'UNREADABLE', 'DELETED', 'LOG_TRUNCATED', 'STORE_UNREADABLE']);
let LAST = null;

/**
 * Run the startup check. deps: { engine (AlertsEngine), specs, storeFile, incidentsFile, log, now }
 * → { ok, at, firstRun, files: [...], findings: [...], alerts: [...] }  (alerts: what engine.emit returned, or the
 * candidates when no engine was given)
 */
function startupCheck(deps = {}) {
  const log = deps.log || console;
  const now = deps.now || Date.now;
  const storeFile = deps.storeFile || storeFileOf();
  const incidentsFile = deps.incidentsFile || incidentsFileOf();
  const specs = deps.specs || defaultSpecs();
  const { store, firstRun, finding: storeFinding } = loadStore(storeFile);
  const files = [], findings = [];
  if (storeFinding) findings.push(storeFinding);
  for (const spec of specs) {
    let res;
    try { res = checkFile(spec, store.files[spec.id]); }
    catch (e) { res = { id: spec.id, file: rel(spec.file), findings: [{ type: 'UNREADABLE', file: rel(spec.file), why: `check failed: ${e.message}` }], explained: [], notes: [], keep: true, next: store.files[spec.id] || null }; }
    files.push(res);
    findings.push(...res.findings);
    if (res.next) store.files[spec.id] = res.next;
  }
  store.version = 1; store.checkedAt = new Date(now()).toISOString();
  try { fs.mkdirSync(path.dirname(storeFile), { recursive: true }); writeJsonSync(storeFile, store, { pretty: true }); }
  catch (e) { log.warn(`[config-guard] fingerprint store NOT written (${e.message}) — the next start compares against the older state`); }

  for (const r of files) {
    for (const nte of r.notes) log.warn(`[config-guard] ${r.file}: ${nte}`);
    for (const x of r.explained) log.log(`[config-guard] ${r.file}: ${x.key} ${show(x.old)} → ${show(x.new)} — explained: ${x.why}`);
  }
  const alerts = [];
  const at = new Date(now()).toISOString();
  for (const f of findings) {
    if (f.type === 'UNLOGGED') for (const c of f.changes) log.warn(`[config-guard] UNLOGGED CHANGE ${f.file}: ${c.key} ${show(c.old)} → ${show(c.new)} — no entry in its change log`);
    else log.warn(`[config-guard] ${f.type} ${f.file || ''}: ${f.why}`);
    try { fs.mkdirSync(path.dirname(incidentsFile), { recursive: true }); fs.appendFileSync(incidentsFile, JSON.stringify({ at, ...f }) + '\n'); }
    catch (e) { log.warn(`[config-guard] incident not recorded (${e.message})`); }
    if (!ALERTABLE.has(f.type)) continue;
    const cand = buildAlert(f);
    if (deps.engine && typeof deps.engine.emit === 'function') {
      let a = null;
      try { a = deps.engine.emit(cand, now()); }
      catch (e) { log.warn(`[config-guard] P5 alert NOT raised (${e.message})`); }
      alerts.push(a || { ...cand, notEmitted: 'engine.emit returned null (rule off or deduped)' });
    } else alerts.push({ ...cand, notEmitted: 'no alerts engine' });
  }
  if (!findings.length) log.log(`[config-guard] ${files.map((r) => `${r.file} ${r.baseline ? 'baseline created' : 'ok'}`).join(' · ')}`);
  LAST = { ok: !findings.length, at, firstRun, files: files.map((r) => ({ id: r.id, file: r.file, baseline: !!r.baseline, findings: r.findings.length, explained: r.explained, notes: r.notes, rowsReplayed: r.rowsReplayed || 0 })), findings, alerts };
  return LAST;
}

/** read-only status route: the last startup result + the incident tail */
function mount(app) {
  app.get('/api/config-guard', (_req, res) => {
    const inc = readLogSince(incidentsFileOf(), 0);
    res.json({ ok: true, last: LAST, incidents: inc.rows.slice(-50), incidentsFile: rel(incidentsFileOf()), store: rel(storeFileOf()), rule: RULE_ID });
  });
}

module.exports = { startupCheck, checkFile, buildAlert, flatten, readLogSince, loadStore, defaultSpecs, replayKeyRow, replayAlertsRow, alertsExplainer, mount, RULE_ID, last: () => LAST };
