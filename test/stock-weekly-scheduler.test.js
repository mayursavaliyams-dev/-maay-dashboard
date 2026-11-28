'use strict';
// @test:integration @test:regression @test:failure
// Actual PS5 scripts, disposable fake worker and mocked task cmdlets only.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
if (process.platform !== 'win32') { console.log('SKIP: Windows PowerShell scheduler regression requires Windows'); process.exit(0); }
const source = path.resolve(__dirname, '..');
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-weekly-scheduler-'));
const root = path.join(fixture, 'project with spaces');
const scripts = path.join(root, 'scripts');
const worker = path.join(root, 'tools', 'stock-weekly-report.js');
const out = path.join(root, 'outputs', 'stock-weekly-reports');
const log = path.join(out, 'worker.log');
let checks = 0;
const check = (value, message) => { checks++; assert.ok(value, message); };
const equal = (a, b, message) => { checks++; assert.deepStrictEqual(a, b, message); };
const psQuote = value => "'" + value.replace(/'/g, "''") + "'";
function run(script, args = []) {
  return spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', script, ...args], {
    cwd: fixture, windowsHide: true, encoding: 'utf8', timeout: 30000,
    env: { ...process.env, NODE_OPTIONS: '' }
  });
}
function fakeWorker(body) {
  fs.writeFileSync(worker, "const fs=require('fs');fs.writeFileSync('observed.json',JSON.stringify({args:process.argv.slice(2),cwd:process.cwd()}));\n" + body);
}
function installerCase(mode, install = false) {
  const record = path.join(fixture, 'task-record-' + mode + '.json');
  const wrapper = path.join(fixture, 'mock-' + mode + '.ps1');
  const mock = `
$ErrorActionPreference = 'Stop'
$MockMode = ${psQuote(mode)}
$MockRecord = ${psQuote(record)}
function Get-TimeZone { if ($MockMode -eq 'timezone') { return [pscustomobject]@{ Id='UTC' } }; return [pscustomobject]@{ Id='India Standard Time' } }
function Get-ScheduledTask {
  param($TaskPath, $ErrorAction)
  if ($TaskPath -ne '\\' -or $ErrorAction -ne 'Stop') { throw 'Task inventory must fail closed' }
  if ($MockMode -eq 'inventory-error') { throw 'Mock inventory access denied' }
  if ($MockMode -eq 'conflict') { return [pscustomobject]@{ TaskName='Codex-Stock-Weekly-Backtest'; Description='someone else owns this' } }
  if ($MockMode -eq 'existing' -or $MockMode -eq 'existing-utc' -or $MockMode -eq 'existing-bare-user' -or $MockMode -eq 'existing-sid' -or $MockMode -eq 'wrong-time' -or $MockMode -eq 'wrong-principal' -or $MockMode -eq 'wrong-settings' -or $MockMode -eq 'wrong-offset' -or $MockMode -eq 'repetition') {
    $MockTime = if ($MockMode -eq 'wrong-time') { '2026-11-08T09:30:00+05:30' } elseif ($MockMode -eq 'wrong-offset') { '2026-11-08T18:30:00Z' } elseif ($MockMode -eq 'existing-utc') { '2026-11-08T13:00:00Z' } else { '2026-11-08T18:30:00+05:30' }
    $MockRepeat = if ($MockMode -eq 'repetition') { 'PT5M' } else { '' }
    $MockUser = if ($MockMode -eq 'wrong-principal') { 'S-1-5-18' } elseif ($MockMode -eq 'existing-bare-user') { [Environment]::UserName } elseif ($MockMode -eq 'existing-sid') { [Security.Principal.WindowsIdentity]::GetCurrent().User.Value } else { [Security.Principal.WindowsIdentity]::GetCurrent().Name }
    $MockInstances = if ($MockMode -eq 'wrong-settings') { 'Parallel' } else { 'IgnoreNew' }
    return [pscustomobject]@{
      TaskName='Codex-Stock-Weekly-Backtest'
      Description='Codex stock weekly report v1; offline latest five completed regular NSE sessions; 18:30 IST; no orders or bot restart.'
      Actions=@([pscustomobject]@{ Execute=(Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'); Arguments=('-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + ${psQuote(path.join(scripts, 'run-stock-weekly-report.ps1'))} + '"'); WorkingDirectory=${psQuote(root)} })
      Triggers=@([pscustomobject]@{ CimClass=[pscustomobject]@{CimClassName='MSFT_TaskDailyTrigger'}; DaysInterval=1; StartBoundary=$MockTime; Enabled=$true; Repetition=[pscustomobject]@{Interval=$MockRepeat}; RandomDelay='PT0S'; EndBoundary='' })
      Principal=[pscustomobject]@{ UserId=$MockUser; LogonType='Interactive'; RunLevel='Limited' }
      Settings=[pscustomobject]@{ MultipleInstances=$MockInstances; ExecutionTimeLimit='PT45M'; StartWhenAvailable=$true; Enabled=$true }
    }
  }
  return $null
}
function New-ScheduledTaskAction { param($Execute,$Argument,$WorkingDirectory); [pscustomobject]@{Execute=$Execute;Arguments=$Argument;WorkingDirectory=$WorkingDirectory} }
function New-ScheduledTaskTrigger { param([switch]$Daily,[DateTime]$At); [pscustomobject]@{Daily=[bool]$Daily;Hour=$At.Hour;Minute=$At.Minute} }
function New-ScheduledTaskSettingsSet { param($MultipleInstances,[switch]$StartWhenAvailable,[TimeSpan]$ExecutionTimeLimit); [pscustomobject]@{MultipleInstances=$MultipleInstances;StartWhenAvailable=[bool]$StartWhenAvailable;Minutes=$ExecutionTimeLimit.TotalMinutes} }
function New-ScheduledTaskPrincipal { param($UserId,$LogonType,$RunLevel); [pscustomobject]@{UserId=$UserId;LogonType=$LogonType;RunLevel=$RunLevel} }
function Register-ScheduledTask {
  param($TaskPath,$TaskName,$Description,$Action,$Trigger,$Settings,$Principal,$ErrorAction)
  if ($MockMode -eq 'race') { throw 'Mock concurrent registration conflict' }
  if ($MockMode -ne 'install') { throw 'Registration forbidden in this test case' }
  [pscustomobject]@{TaskPath=$TaskPath;TaskName=$TaskName;Description=$Description;Action=$Action;Trigger=$Trigger;Settings=$Settings;Principal=$Principal;ErrorAction=$ErrorAction} | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $MockRecord -Encoding utf8
}
. ${psQuote(path.join(scripts, 'install-stock-weekly-report-task.ps1'))} ${install ? '-Install' : ''}
`;
  fs.writeFileSync(wrapper, mock);
  const result = run(wrapper);
  return { ...result, record: fs.existsSync(record) ? JSON.parse(fs.readFileSync(record, 'utf8').replace(/^\uFEFF/, '')) : null };
}
try {
  fs.mkdirSync(scripts, { recursive: true });
  fs.mkdirSync(path.dirname(worker), { recursive: true });
  fs.mkdirSync(out, { recursive: true });
  for (const name of ['run-stock-weekly-report.ps1', 'install-stock-weekly-report-task.ps1']) fs.copyFileSync(path.join(source, 'scripts', name), path.join(scripts, name));
  const launcher = path.join(scripts, 'run-stock-weekly-report.ps1');
  const expectedArgs = ['--project-root', root, '--latest', '5', '--out', out];
  fs.writeFileSync(log, 'prior history\n');
  fakeWorker("console.error('fixture warning');console.log('worker completed');process.exitCode=0;");
  let result = run(launcher);
  equal(result.status, 0, 'stderr warning is not a failed run: ' + result.stderr);
  let observed = JSON.parse(fs.readFileSync(path.join(root, 'observed.json')));
  equal(observed.args, expectedArgs, 'exact offline report arguments');
  equal(observed.cwd, root, 'project cwd with spaces');
  let content = fs.readFileSync(log, 'utf8');
  check(content.startsWith('prior history'), 'append-only small log');
  check(content.includes('fixture warning'), 'native warning retained');
  check(content.includes('worker completed'), 'worker completion retained');
  check(content.includes('code=0'), 'successful actual exit logged');
  fakeWorker("console.error('fixture deliberate failure');process.exitCode=23;");
  result = run(launcher);
  equal(result.status, 23, 'native nonzero exit preserved');
  content = fs.readFileSync(log, 'utf8');
  check(content.includes('fixture deliberate failure'), 'failure stderr retained');
  check(content.includes('code=23'), 'actual failure exit logged');
  fakeWorker('process.exitCode=0;');
  equal(run(launcher).status, 0, 'quiet successful worker');
  const archivedBytes = Buffer.alloc(5 * 1024 * 1024, 'a');
  fs.writeFileSync(log, archivedBytes);
  fakeWorker("console.log('z'.repeat(6000));for(let i=0;i<550;i++)console.log('bounded-line-'+i);");
  result = run(launcher);
  equal(result.status, 0, 'bounded logging succeeds');
  content = fs.readFileSync(log, 'utf8');
  check(content.includes('omittedConsoleLines=51'), 'output beyond 500 lines counted');
  check(content.includes('truncatedConsoleLines=1'), 'long console lines counted');
  check(Buffer.byteLength(content) < 20000, 'new active log bounded');
  const archives = fs.readdirSync(path.join(out, 'console-archive'));
  equal(archives.length, 1, 'one archived log, no deletion');
  equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(out, 'console-archive', archives[0]))).digest('hex'), crypto.createHash('sha256').update(archivedBytes).digest('hex'), 'archive byte preservation');
  result = installerCase('plan');
  equal(result.status, 0, 'plan exits successfully: ' + result.stderr);
  equal(JSON.parse(result.stdout).status, 'PLAN_ONLY', 'default plan does not install');
  equal(result.record, null, 'default no registration');
  result = installerCase('install', true);
  equal(result.status, 0, 'mock installation succeeds: ' + result.stderr);
  equal(JSON.parse(result.stdout).status, 'REGISTERED', 'structured status');
  equal(result.record.TaskPath, '\\', 'root task folder only');
  equal(result.record.TaskName, 'Codex-Stock-Weekly-Backtest', 'single expected task');
  equal(result.record.Trigger, { Daily: true, Hour: 18, Minute: 30 }, 'daily 18:30 local IST trigger');
  equal(result.record.Settings, { MultipleInstances: 'IgnoreNew', StartWhenAvailable: true, Minutes: 45 }, 'nonoverlap catch-up 45min limit');
  equal(result.record.Principal.LogonType, 'Interactive', 'no stored password');
  equal(result.record.Principal.RunLevel, 'Limited', 'no elevation');
  equal(result.record.Action.WorkingDirectory, root, 'correct working directory');
  check(result.record.Action.Arguments.includes('-WindowStyle Hidden'), 'hidden task window');
  check(result.record.Action.Arguments.endsWith('"' + launcher + '"'), 'quoted exact launcher path');
  equal(result.record.ErrorAction, 'Stop', 'registration errors terminate');
  result = installerCase('existing', true);
  equal(result.status, 0, 'known matching task recognized: ' + result.stderr);
  equal(JSON.parse(result.stdout).status, 'ALREADY_CONFIGURED', 'idempotent status');
  equal(result.record, null, 'existing task never overwritten');
  result = installerCase('existing-utc', true);
  equal(result.status, 0, 'UTC serialized 13:00Z means18:30 IST: ' + result.stderr);
  equal(JSON.parse(result.stdout).status, 'ALREADY_CONFIGURED', 'UTC-equivalent trigger recognized');
  equal(result.record, null, 'UTC-equivalent task is not rewritten');
  for (const mode of ['existing-bare-user', 'existing-sid']) {
    result = installerCase(mode, true);
    equal(result.status, 0, 'same user SID recognized for ' + mode + ': ' + result.stderr);
    equal(JSON.parse(result.stdout).status, 'ALREADY_CONFIGURED', 'normalized user is idempotent: ' + mode);
    equal(result.record, null, 'normalized user task is not rewritten: ' + mode);
  }
  for (const mode of ['timezone', 'inventory-error', 'conflict', 'wrong-time', 'wrong-principal', 'wrong-settings', 'wrong-offset', 'repetition', 'race']) {
    result = installerCase(mode, true);
    check(result.status !== 0, mode + ' fails closed');
    equal(result.record, null, mode + ' causes no registration');
  }
  console.log('PASS stock-weekly-scheduler: ' + checks + ' checks; disposable worker, scheduler cmdlets mocked; zero production task operations');
} finally {
  const resolved = path.resolve(fixture);
  const safeTmp = path.resolve(os.tmpdir()) + path.sep;
  if (!resolved.startsWith(safeTmp) || !path.basename(resolved).startsWith('stock-weekly-scheduler-')) throw new Error('Unsafe temporary cleanup target');
  fs.rmSync(resolved, { recursive: true, force: true });
}
