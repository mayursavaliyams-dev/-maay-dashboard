'use strict';
/* @test:unit @test:integration @test:failure — config-guard.js (owner order 2026-10-11): a config file that changed
   with no entry in its change log → startup warning + a P5 critical alert `configUnlogged`; a logged change → silent;
   first run → baseline, no alert; torn / invalid files handled. Everything runs in a temp directory: the real
   config files and data/ are never read for the checks and never written. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-guard-'));
process.env.OPTION_SYSTEM_CONFIG = path.join(tmp, 'option-system.json');
process.env.OPTION_SYSTEM_CHANGES_FILE = path.join(tmp, 'os-changes.jsonl');
fs.copyFileSync(path.join(__dirname, '..', 'config', 'option-system.json'), process.env.OPTION_SYSTEM_CONFIG);

const CG = require('../config-guard.js');
const OC = require('../option-config.js');
const AE = require('../alerts-engine.js');
console.log('config-guard\n');

const store = path.join(tmp, 'fingerprints.json'), incidents = path.join(tmp, 'incidents.jsonl');
const osSpec = () => ({ id: 'option-system', file: process.env.OPTION_SYSTEM_CONFIG, logs: [{ name: 'changes', file: process.env.OPTION_SYSTEM_CHANGES_FILE }], replay: (e, r) => CG.replayKeyRow(e, r) });
const cap = () => { const lines = []; return { lines, warn: (s) => lines.push('W ' + s), log: (s) => lines.push('L ' + s) }; };
const run = (specs, extra = {}) => { const log = cap(); const r = CG.startupCheck({ specs, storeFile: store, incidentsFile: incidents, log, ...extra }); return { r, log }; };
const editJson = (f, fn) => { const j = JSON.parse(fs.readFileSync(f, 'utf8')); fn(j); fs.writeFileSync(f, JSON.stringify(j, null, 2) + '\n'); };
const incidentRows = () => (fs.existsSync(incidents) ? fs.readFileSync(incidents, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

/* ── 1. first run: baseline, no alert ── */
{
  const { r, log } = run([osSpec()]);
  ok(r.firstRun && r.ok && r.findings.length === 0 && r.alerts.length === 0, 'first run (no fingerprint store): no finding, no alert');
  ok(r.files[0].baseline && fs.existsSync(store), 'the baseline is written to the store');
  const st = JSON.parse(fs.readFileSync(store, 'utf8'));
  ok(st.files['option-system'].flat['universe.stock_strikes_each_side'] === 3 && /^[0-9a-f]{64}$/.test(st.files['option-system'].sha), 'the store keeps every leaf value and the sha256 of the text');
  ok(!log.lines.some((l) => /UNLOGGED/.test(l)), 'and no warning line');
}

/* ── 2. a LOGGED change (through option-config, the API's own function) → silent ── */
{
  OC.reset();
  const p = OC.set('universe.stock_strikes_each_side', 2, 'test: logged change');
  ok(p.ok && p.changed.length === 1, 'option-config applies 3 → 2 and logs it (above 3 the 90% WebSocket rule refuses)');
  const { r, log } = run([osSpec()]);
  ok(r.ok && r.findings.length === 0 && r.alerts.length === 0 && r.files[0].rowsReplayed === 1, 'a logged change is explained by its log row: silent (1 row replayed)');
  ok(!log.lines.some((l) => /^W /.test(l)), 'no warning at all');
  const again = run([osSpec()]);
  ok(again.r.ok && again.r.files[0].rowsReplayed === 0, 'the next start reads only rows appended since (byte offset kept)');
}

/* ── 3. an UNLOGGED change (hand edit of the file) → warning + P5 critical alert ── */
{
  editJson(process.env.OPTION_SYSTEM_CONFIG, (j) => { j.universe.stock_strikes_each_side = 7; });
  const { r, log } = run([osSpec()]);
  const f = r.findings.find((x) => x.type === 'UNLOGGED');
  ok(f && f.changes.length === 1 && f.changes[0].key === 'universe.stock_strikes_each_side' && f.changes[0].old === 2 && f.changes[0].new === 7, 'the finding names the key, the last logged value (2) and the value on disk (7)');
  ok(log.lines.some((l) => /^W \[config-guard\] UNLOGGED CHANGE .*option-system\.json: universe\.stock_strikes_each_side 2 → 7/.test(l)), 'console.warn at startup: "UNLOGGED CHANGE …: universe.stock_strikes_each_side 2 → 7"');
  const a = r.alerts[0];
  ok(a && a.rule === 'configUnlogged' && a.priority === 'P5' && a.critical === true, 'the alert is rule configUnlogged, P5, critical');
  ok(a.fields.extra2.some((x) => x === 'universe.stock_strikes_each_side: 2 → 7') && /no log entry/.test(a.title), 'and carries key: old → new in its text');
  ok(a.notEmitted === 'no alerts engine', 'with no engine given, the candidate is returned (and says it was not emitted)');
  ok(incidentRows().length === 1 && incidentRows()[0].type === 'UNLOGGED', 'one incident row in incidents.jsonl');
  const next = run([osSpec()]);
  ok(next.r.ok && next.r.alerts.length === 0, 'raised once: the next start compares against the file as it is now');
}

/* ── 4. through a REAL alerts engine: delivered even with the type muted ── */
{
  const dir = fs.mkdtempSync(path.join(tmp, 'ae-'));
  const inbox = [];
  const E = new AE.AlertsEngine({ dir, configFile: path.join(dir, 'alerts.json'), noBuild: true, telegram: null, inbox: { send: async (x) => { inbox.push(x); return { delivered: true }; } } });
  ok(AE.RULE.configUnlogged && AE.RULE.configUnlogged.p === 'P5' && E.cfg.rules.configUnlogged.on === true, 'the rule is in the registry (P5) and on by default');
  const m = E.setMute({ type: 'configUnlogged', enabled: false, sound: false, confirm: true });
  ok(m.status === 200 && E.muteOf('configUnlogged').enabled === false, 'the owner can switch the type OFF (P5 is not locked) …');
  editJson(process.env.OPTION_SYSTEM_CONFIG, (j) => { j.score.trade_min = 9; });
  const { r } = run([osSpec()], { engine: E });
  const a = r.alerts[0];
  ok(a && a.id && a.rule === 'configUnlogged' && a.priority === 'P5' && a.critical && !a.held, '… but a critical P5 configUnlogged alert is still DELIVERED (not held)');
  ok(a.delivered.some((d) => d.ch === 'inbox') && inbox.length === 1 && /score\.trade_min: 8 → 9/.test(inbox[0].body), 'it reaches the inbox with "score.trade_min: 8 → 9"');
  ok(fs.readFileSync(path.join(dir, `alerts-${a.day}.jsonl`), 'utf8').includes('"rule":"configUnlogged"'), 'and is in the day\'s alert log');
  editJson(process.env.OPTION_SYSTEM_CONFIG, (j) => { j.score.trade_min = 8; });
  run([osSpec()]);                                                      // re-baseline (incident 3, alert)
}

/* ── 5. a hand edit BEFORE a logged change: the row's `old` disagrees ── */
{
  editJson(process.env.OPTION_SYSTEM_CONFIG, (j) => { j.universe.min_stock_price = 60; });   // unlogged 50 → 60
  OC.reset(); OC.set('universe.min_stock_price', 70, 'test: logged after a hand edit');     // logged 60 → 70
  const { r } = run([osSpec()]);
  const f = r.findings.find((x) => x.type === 'LOG_OLD_MISMATCH');
  ok(f && f.key === 'universe.min_stock_price' && f.old === 50 && f.new === 60, 'LOG_OLD_MISMATCH: the log says 60 → 70 but the last logged state was 50 — the 50 → 60 step had no log row');
  ok(!r.findings.some((x) => x.type === 'UNLOGGED') && r.alerts.length === 1, 'the final value (70) is the logged one, so only the mismatch is raised');
}

/* ── 6. torn / invalid files ── */
{
  const good = fs.readFileSync(process.env.OPTION_SYSTEM_CONFIG, 'utf8');
  fs.writeFileSync(process.env.OPTION_SYSTEM_CONFIG, good.slice(0, 200));            // a torn write
  const { r, log } = run([osSpec()]);
  ok(r.findings[0].type === 'UNREADABLE' && r.alerts[0].critical && log.lines.some((l) => /UNREADABLE/.test(l)), 'a torn config file: UNREADABLE warning + critical P5');
  const st = JSON.parse(fs.readFileSync(store, 'utf8'));
  ok(st.files['option-system'].flat['universe.min_stock_price'] === 70, 'the last good state is KEPT (not replaced by nothing)');
  fs.writeFileSync(process.env.OPTION_SYSTEM_CONFIG, good);
  ok(run([osSpec()]).r.ok, 'restored to the last good text: silent again');

  fs.writeFileSync(store, '{"version":1,"files":{"option-sys');                  // a torn store
  const t = run([osSpec()]);
  ok(t.r.findings[0].type === 'STORE_UNREADABLE' && t.r.alerts.length === 1 && t.r.files[0].baseline, 'a torn fingerprint store: STORE_UNREADABLE alert, then a fresh baseline');
  ok(fs.readdirSync(tmp).some((x) => x.startsWith('fingerprints.json.unreadable-')), 'and the unreadable store is kept as a copy');

  fs.appendFileSync(process.env.OPTION_SYSTEM_CHANGES_FILE, '{"at":"x","key":"universe.min_stock_price","old":70,"new":');   // half a row
  const h = run([osSpec()]);
  ok(h.r.ok, 'a half-written last log row is not consumed (read at the next start, when it is whole)');
  fs.writeFileSync(process.env.OPTION_SYSTEM_CHANGES_FILE, '');                   // log shortened
  const tr = run([osSpec()]);
  ok(tr.r.findings.some((x) => x.type === 'LOG_TRUNCATED'), 'a change log shorter than at the last start: LOG_TRUNCATED');

  fs.unlinkSync(process.env.OPTION_SYSTEM_CONFIG);
  const d = run([osSpec()]);
  ok(d.r.findings.some((x) => x.type === 'DELETED'), 'a deleted config file: DELETED');
  fs.writeFileSync(process.env.OPTION_SYSTEM_CONFIG, good);
  ok(run([osSpec()]).r.ok, 'it reappearing is a new baseline, not an alert');
}

/* ── 7. config/alerts.json: mute rows, settings rows, engine normalisation ── */
{
  const dir = fs.mkdtempSync(path.join(tmp, 'ae2-'));
  const cfgFile = path.join(dir, 'alerts.json');
  const E = new AE.AlertsEngine({ dir, configFile: cfgFile, noBuild: true, telegram: null, inbox: { send: async () => ({}) } });
  E._writeConfig(E.cfg);                                                        // the file the engine would write
  const spec = () => ({ id: 'alerts', file: cfgFile, logs: [{ name: 'mute', file: path.join(dir, 'mute-changes.jsonl') }, { name: 'settings', file: path.join(dir, 'config-changes.jsonl') }],
    replay: CG.replayAlertsRow, ignore: ['muteUpdatedAt'], explain: CG.alertsExplainer() });
  fs.rmSync(store);
  ok(run([spec()]).r.files[0].baseline, 'alerts.json: baseline');
  E.setMute({ type: 'ivSpike', sound: false });
  ok(run([spec()]).r.ok, 'a mute change (logged in mute-changes.jsonl) is silent');
  E.setMute({ type: 'ivSpike', sound: true });
  const s = E.saveConfig({ ...E.cfg, budgetRs: 30000 });
  ok(s.ok && fs.readFileSync(path.join(dir, 'config-changes.jsonl'), 'utf8').includes('"key":"budgetRs","old":25000,"new":30000'), 'a settings save now logs one row per changed key (config-changes.jsonl)');
  ok(run([spec()]).r.ok, 'so a settings save is silent too');
  editJson(cfgFile, (j) => { delete j.rules.configUnlogged; });                // a file without the new rule …
  run([spec()]);                                                                 // (unlogged removal: raised, re-baselined)
  E.setMute({ type: 'ivSpike', sound: false });                                  // … rewritten by the engine with its default filled in
  const nr = run([spec()]);
  ok(nr.r.ok && nr.r.files[0].explained.some((x) => x.key === 'rules.configUnlogged.on' && /default value filled/.test(x.why)), 'a default the engine fills in on a write is explained, not alerted');
  editJson(cfgFile, (j) => { j.rules.ivSpike.points = 99; });
  const u = run([spec()]);
  ok(u.r.findings[0].type === 'UNLOGGED' && u.r.findings[0].changes[0].key === 'rules.ivSpike.points', 'a hand edit of alerts.json (rules.ivSpike.points) is UNLOGGED');
  /* the daily P2 trade cap (2026-10-11): a file written before the cap existed has no `cap` keys; setting it through the
     settings path logs them as op 'add' (no `old`), so the guard sees a logged change — no UNLOGGED, no LOG_OLD_MISMATCH */
  editJson(cfgFile, (j) => { j.rules.ivSpike.points = 3; delete j.cap; });
  run([spec()]);                                                                 // re-baseline on a file without cap
  const E3 = new AE.AlertsEngine({ dir, configFile: cfgFile, noBuild: true, telegram: null, inbox: { send: async () => ({}) } });
  const sc = E3.saveConfig({ ...E3.cfg, cap: { p2TradePerDay: 30, p2OverflowMinScore: 9 } }, { who: 'owner order 2026-10-11', reason: 'alert noise cap' });
  const capRows = fs.readFileSync(path.join(dir, 'config-changes.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => /^cap\./.test(r.key));
  const cr = run([spec()]);
  ok(sc.ok && capRows.length === 2 && capRows.every((r) => r.op === 'add' && !('old' in r) && r.who === 'owner order 2026-10-11') && cr.r.ok && cr.r.findings.length === 0,
    'cap.p2TradePerDay / cap.p2OverflowMinScore set via the settings path: 2 logged add rows (who + reason), the guard is silent');
  editJson(cfgFile, (j) => { j.cap.p2TradePerDay = 50; });
  const cu = run([spec()]);
  ok(cu.r.findings[0] && cu.r.findings[0].type === 'UNLOGGED' && cu.r.findings[0].changes[0].key === 'cap.p2TradePerDay', 'a hand edit of the cap is UNLOGGED (configUnlogged)');
}

/* ── 8. a file with no change log: warned, never alerted ── */
{
  const f = path.join(tmp, 'config-overrides.json');
  fs.writeFileSync(f, JSON.stringify({ BOUNCE_ENGINE_ENABLED: true }));
  const spec = { id: 'config-overrides', file: f, logs: [], mode: 'nolog' };
  run([spec]);
  fs.writeFileSync(f, JSON.stringify({ BOUNCE_ENGINE_ENABLED: false }));
  const { r, log } = run([spec]);
  ok(r.ok && r.alerts.length === 0 && log.lines.some((l) => /no change log\): BOUNCE_ENGINE_ENABLED true → false/.test(l)), 'config-overrides.json (no log exists): a console warning, no alert');
}

/* ── 9. the shipped registry and config ── */
{
  const real = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'alerts.json'), 'utf8'));
  const v = AE.validateConfig(real);
  ok(v.ok && v.config.rules.configUnlogged.on === true, 'config/alerts.json validates with the new rule on');
  const ids = CG.defaultSpecs().map((s) => s.id).join(',');
  ok(ids === 'option-system,alerts,config-overrides', 'production specs: option-system, alerts, config-overrides (no-log)');
  const src = fs.readFileSync(path.join(__dirname, '..', 'alerts-engine.mount.js'), 'utf8');
  ok(/if \(!deps\.noTimer && deps\.configGuard !== false\)/.test(src) && /CG\.startupCheck\(\{ engine: E \}\)/.test(src), 'the check runs from the alerts-engine mount (production only), with that engine — no server.js change');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${n} assertions passed`);
