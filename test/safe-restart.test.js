'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const script = path.join(__dirname, '..', 'tools', 'safe-restart.ps1');
const state = path.join(os.tmpdir(), 'sr-state-' + process.pid + '.json');
function run(env, args = []) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Reason', 'test', '-Commit', 'abc', '-DryRun', ...args],
    { env: { ...process.env, SR_STATE: state, SR_DIRTY: 'none', ...env }, encoding: 'utf8', timeout: 90000 });
  return { code: r.status, out: String(r.stdout) + String(r.stderr) };
}
test('trading day 10:00 refuses', () => { const r = run({ SR_NOW: '2026-11-25T10:00', SR_HEALTH: 'ok' }); assert.strictEqual(r.code, 2); assert.match(r.out, /trading day/); });
test('10:00 emergency + health down allows', () => { const r = run({ SR_NOW: '2026-11-25T10:00', SR_HEALTH: 'fail' }, ['-Emergency']); assert.strictEqual(r.code, 0); });
test('10:00 emergency + health ok refuses', () => { const r = run({ SR_NOW: '2026-11-25T10:00', SR_HEALTH: 'ok' }, ['-Emergency']); assert.strictEqual(r.code, 2); });
test('16:00 allows', () => { const r = run({ SR_NOW: '2026-11-25T16:00', SR_HEALTH: 'ok' }); assert.strictEqual(r.code, 0); assert.match(r.out, /ALLOW/); });
test('second within 60 min refuses', () => {
  fs.writeFileSync(state, JSON.stringify({ lastPlannedRestartIST: '2026-11-25T15:30:00' }));
  const r = run({ SR_NOW: '2026-11-25T16:00' });
  fs.rmSync(state, { force: true });
  assert.strictEqual(r.code, 2); assert.match(r.out, /rate limit/);
});
test('dirty server.js refuses UNCOMMITTED', () => { const r = run({ SR_NOW: '2026-11-25T16:00', SR_DIRTY: 'server.js' }); assert.strictEqual(r.code, 2); assert.match(r.out, /UNCOMMITTED: server\.js/); });
test('holiday 10:00 allows', () => { const r = run({ SR_NOW: '2026-01-26T10:00' }); assert.strictEqual(r.code, 0); });
