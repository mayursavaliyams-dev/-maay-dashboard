'use strict';
/**
 * T36 — boot-reasons: one row per boot, clean-shutdown marker, read-only API. docs/228 "T36".
 * Runs in a temp dir; the parent-process lookup is stubbed (no PowerShell spawned).
 *
 * @test:unit @test:regression
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BR = require(path.join(__dirname, '..', 'boot-reasons.js'));
let n = 0, failures = 0;
const pending = [];
const t = (name, fn) => pending.push([name, fn]);
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };
const ok = (c, m) => { n++; assert.ok(c, m); };

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'boot-reasons-'));
const fakeExec = (out, err = null) => (_cmd, _args, _o, cb) => setImmediate(() => cb(err, out));
const boot = (logDir, extra = {}) => new Promise((resolve) => {
  BR.recordBoot({ logDir, platform: 'win32', ppid: 1234, pid: 999, env: {}, machineUptimeSec: 5000,
    exec: fakeExec(JSON.stringify({ parentName: 'cmd.exe', parentCmd: 'cmd.exe /c node server.js', grandparentName: 'explorer.exe', grandparentPid: 1 })),
    ...extra, onWritten: resolve });
});
const quiet = (fn) => async () => { const w = console.warn; console.warn = () => {}; try { await fn(); } finally { console.warn = w; } };

t('one row per boot, with every field; first boot has no clean marker -> clean:false', quiet(async () => {
  const d = tmp();
  const row = await boot(d);
  const r = BR.readBoots({ logDir: d });
  eq(r.total, 1); eq(r.rows[0].bootId, row.bootId);
  for (const k of ['at', 'bootId', 'pid', 'ppid', 'parentName', 'grandparentName', 'startedBy', 'startedByBasis', 'machineUptimeSec', 'lastExitHint']) ok(k in row, `field ${k}`);
  eq(row.pid, 999); eq(row.ppid, 1234); eq(row.parentName, 'cmd.exe');
  eq(row.lastExitHint.clean, false);
  await boot(d);
  eq(BR.readBoots({ logDir: d }).total, 2, 'second boot = second row');
}));
t('graceful shutdown marker -> next boot says clean + signal, marker consumed once', quiet(async () => {
  const d = tmp();
  await boot(d);
  ok(BR.markCleanShutdown('SIGHUP', { logDir: d }));
  const r2 = await boot(d);
  eq(r2.lastExitHint.clean, true); eq(r2.lastExitHint.signal, 'SIGHUP');
  const r3 = await boot(d);
  eq(r3.lastExitHint.clean, false, 'a consumed marker does not count twice (killed run after a clean one)');
}));
t('parent lookup fails -> names null, error recorded, row still written', quiet(async () => {
  const d = tmp();
  const row = await boot(d, { exec: fakeExec('', new Error('powershell timeout')) });
  eq(row.parentName, null); eq(row.grandparentName, null); ok(/timeout/.test(row.parentLookupError));
  eq(BR.readBoots({ logDir: d }).total, 1);
}));
t('startedBy: env wins; WmiPrvSE grandparent + fresh machine boot -> at-logon task (Estimated)', () => {
  eq(BR.inferStartedBy({ env: { ANTIGRAVITY_STARTED_BY: 'watchdog' } }).startedBy, 'watchdog');
  const w = BR.inferStartedBy({ env: {}, parentName: 'cmd.exe', grandparentName: 'WmiPrvSE.exe', machineUptimeSec: 65 });
  ok(/AntigravityBot-Server/.test(w.startedBy) && /Estimated/.test(w.startedBy)); ok(/WmiPrvSE/.test(w.startedByBasis));
  const l = BR.inferStartedBy({ env: {}, parentName: 'cmd.exe', grandparentName: 'WmiPrvSE.exe', machineUptimeSec: 9000 });
  ok(/start-bot.ps1 launcher/.test(l.startedBy));
  const u = BR.inferStartedBy({ env: {}, parentName: 'x.exe', grandparentName: 'y.exe' });
  eq(u.startedBy, null, 'unknown stays null, not a guess');
});
t('launcher.log LAUNCH banner within 3 min is reported (IST wall clock)', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'launcher.log'), '\n====\nLAUNCH 2026-10-11 21:05:20\n====\n[start] node server.js  (detached)\n');
  const now = Date.parse('2026-10-11T21:06:00+05:30');
  const b = BR._launcherBanner(d, now);
  eq(b.recent, true); eq(b.ageMs, 40000); eq(b.at, '2026-10-11 21:05:20 IST');
  eq(BR._launcherBanner(d, now + 3600e3).recent, false);
  eq(b.reason, null, 'an old banner without a reason stays null');
});
t('launcher.log LAUNCH banner carries the restart reason (owner 2026-11-23)', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'launcher.log'), '\r\n====\r\nLAUNCH 2026-11-23 23:40:00 reason=watchdog: /api/health failed 2x in 60 s\r\n====\r\n');
  const b = BR._launcherBanner(d, Date.parse('2026-11-23T23:40:30+05:30'));
  eq(b.at, '2026-11-23 23:40:00 IST'); eq(b.reason, 'watchdog: /api/health failed 2x in 60 s');
});
t('readBoots: newest first, limit clamped, a torn line is counted not thrown', quiet(async () => {
  const d = tmp();
  for (let i = 0; i < 3; i++) await boot(d);
  fs.appendFileSync(path.join(d, 'boot-reasons.jsonl'), '{"torn\n');
  const r = BR.readBoots({ logDir: d, limit: 2 });
  eq(r.rows.length, 2); eq(r.total, 3); eq(r.invalidLines, 1);
  ok(r.rows[0].at >= r.rows[1].at);
  eq(BR.readBoots({ logDir: d, limit: 'abc' }).rows.length, 3);
  eq(BR.readBoots({ logDir: tmp() }).exists, false);
}));
t('GET /api/boot-reasons is read only and returns rows + current', quiet(async () => {
  const d = tmp();
  await boot(d);
  const h = {};
  BR.mount({ get: (p, fn) => { h[p] = fn; } }, { logDir: d });
  const before = fs.readFileSync(path.join(d, 'boot-reasons.jsonl'), 'utf8');
  const res = { json(b) { this.body = b; return this; }, status(c) { this.code = c; return this; } };
  h['/api/boot-reasons']({ query: { limit: '5' } }, res);
  eq(res.body.ok, true); eq(res.body.rows.length, 1); ok(res.body.current && res.body.current.bootId);
  eq(fs.readFileSync(path.join(d, 'boot-reasons.jsonl'), 'utf8'), before, 'the API writes nothing');
}));
t('server.js wiring: recordBoot at startup and markCleanShutdown in the graceful handler', () => {
  const s = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  ok(/BR\.mount\(app\);[^\n]*BR\.recordBoot\(\)/.test(s), 'mount + recordBoot block');
  const g = s.slice(s.indexOf('function _gracefulShutdown('), s.indexOf("process.on('SIGINT'"));
  ok(/markCleanShutdown\(sig\)/.test(g), 'marker written in _gracefulShutdown');
});

(async () => {
  for (const [name, fn] of pending) {
    try { await fn(); console.log(`  ✓ ${name}`); }
    catch (e) { failures++; console.log(`  ✗ ${name}\n      ${e && e.message}`); }
  }
  console.log(failures ? `\nFAIL — ${failures} failing` : `\n${n} assertions passed`);
  if (failures) process.exit(1);
})();
