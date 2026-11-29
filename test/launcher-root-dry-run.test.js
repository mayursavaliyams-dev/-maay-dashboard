'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SCRIPTS = [
  'scripts/run-daily-oi-archive.ps1',
  'scripts/install-daily-oi-task.ps1',
  'tools/phase4-fetch-detached.ps1',
  'scripts/backup-before-format.ps1',
];


test('legacy PowerShell scripts resolve the repo root and dry-run without side effects', () => {
  for (const relative of SCRIPTS) {
    const output = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, relative), '-DryRun'], { encoding: 'utf8' });
    const result = JSON.parse(output.trim());
    assert.strictEqual(result.mode, 'DRY_RUN', relative);
    assert.strictEqual(path.resolve(result.root), ROOT, relative);
  }
});
