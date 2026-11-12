'use strict';
// @test:unit @test:regression @test:failure
// Pure report functions and disposable local files only; no run()/health(),
// provider requests, credentials, scheduled tasks or production writes.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const { parseArgs, selectDays, summarize, render, readManifest, checkManifest, acquire } = require('../tools/stock-weekly-report');
let checks = 0;
const equal = (a, b, message) => { checks++; assert.deepStrictEqual(a, b, message); };
const check = (v, message) => { checks++; assert.ok(v, message); };
const fails = (fn, expected, message) => { checks++; assert.throws(fn, expected, message); };
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-weekly-report-'));
const project = path.join(fixture, 'project with spaces');
const out = path.join(project, 'outputs', 'stock-weekly-reports');
const at = (d, time = '18:30:00') => Date.parse(d + 'T' + time + '+05:30');
const dayAt = ms => new Date(ms + 19800000).toISOString().slice(0, 10);
function calendar(overrides = {}) {
  return { sessionAt(ms, options) {
    equal(options, { segment: 'NSE_CASH', cashClass: 'UNKNOWN' }, 'cash calendar checked without guessing stock class');
    const d = dayAt(ms), weekday = new Date(d + 'T00:00:00Z').getUTCDay();
    return { calendarKnown: true, yearCovered: true, special: false, tradingDay: weekday !== 0 && weekday !== 6, timingsKnown: true, source: 'SYNTHETIC_TEST', closeMin: 915, ...overrides[d] };
  } };
}
function baseResult() {
  return { days: ['2026-11-02'], symbolDays: [{ day: '2026-11-02', symbol: 'AAA', sourceVerified: true, expectedMinutes: 360, presentMinutes: 360, missingMinutes: 0, knownVolumeMinutes: 360, stSignals: 1, oneSideTransitions: 0, waitReasons: { UNKNOWN_ELIGIBILITY: 3 } }], signals: [{ symbol: 'AAA' }], oneSideTransitions: [], outcomes: [] };
}
try {
  fs.mkdirSync(project, { recursive: true });
  const defaults = parseArgs(['--project-root', project]);
  equal(defaults.latest, 5, 'default latest five completed regular sessions');
  equal(defaults.out, out, 'dedicated output root');
  equal(parseArgs(['--project-root', project, '--latest', '1']).latest, 1, 'bounded latest count');
  equal(parseArgs(['--project-root', project, '--from', '2024-02-29', '--to', '2024-03-01']).latest, undefined, 'valid leap-day explicit range');
  equal(parseArgs(['--project-root', project, '--out', path.join(out, 'nested')]).out, path.join(out, 'nested'), 'dedicated subdirectory allowed');
  for (const bad of [
    ['--latest', '0'], ['--latest', '6'], ['--latest', '01'], ['--latest', '5.0'], ['--latest', '-1'],
    ['--latest'], ['--latest', '--out'], ['--unknown', 'x'], ['orphan'],
    ['--latest', '2', '--latest', '2'], ['--project-root', project, '--project-root', project],
    ['--from', '2026-11-02'], ['--to', '2026-11-06'],
    ['--from', '2026-02-30', '--to', '2026-03-01'], ['--from', '2025-02-29', '--to', '2025-03-01'],
    ['--from', '2026-1-01', '--to', '2026-01-03'], ['--from', '2026-11-06', '--to', '2026-11-02'],
    ['--from', '2026-10-01', '--to', '2026-11-02'],
    ['--latest', '5', '--from', '2026-11-02', '--to', '2026-11-06'],
    ['--out', path.join(project, 'data')], ['--out', out + '-other'], ['--out', path.join(out, '..', 'escape')]
  ]) fails(() => parseArgs(['--project-root', project, ...bad]), /argument|latest|Valid|Output/i, 'invalid CLI rejected: ' + JSON.stringify(bad));
  const weekend = selectDays({ latest: 5 }, calendar({ '2026-11-08': { special: true, tradingDay: true } }), at('2026-11-08'));
  equal(weekend.days, ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'], 'special Sunday/weekend excluded from five sessions');
  equal(weekend.excluded, [{ day: '2026-11-08', reason: 'SPECIAL_SESSION_EXCLUDED' }, { day: '2026-11-07', reason: 'NON_TRADING_DAY' }], 'specific excluded session reasons');
  const beforeClose = selectDays({ latest: 1 }, calendar(), at('2026-11-06', '15:30:04'));
  equal(beforeClose.days, ['2026-11-05'], 'five-second completion margin');
  equal(beforeClose.excluded[0].reason, 'SESSION_NOT_COMPLETED', 'incomplete session explicit');
  equal(selectDays({ latest: 1 }, calendar(), at('2026-11-06', '15:30:05')).days, ['2026-11-06'], 'completed threshold inclusive');
  equal(selectDays({ latest: 1 }, calendar({ '2026-11-06': { closeMin: 960 } }), at('2026-11-06', '15:40:00')).days, ['2026-11-05'], 'verified later close respected');
  const dated = selectDays({ from: '2026-11-05', to: '2026-11-09' }, calendar(), at('2026-11-06'));
  equal(dated.days, ['2026-11-05', '2026-11-06'], 'explicit range contains only completed sessions');
  check(dated.excluded.some(d => d.day === '2026-11-09' && d.reason === 'FUTURE_SESSION'), 'future session named');
  for (const patch of [{ calendarKnown: false }, { yearCovered: false }]) fails(() => selectDays({ latest: 1 }, calendar({ '2026-11-06': patch }), at('2026-11-06')), /CALENDAR_UNVERIFIED/, 'unknown calendar fails closed');
  for (const patch of [{ timingsKnown: false }, { source: null }, { closeMin: NaN }]) fails(() => selectDays({ latest: 1 }, calendar({ '2026-11-06': patch }), at('2026-11-06')), /SESSION_TIMINGS_UNVERIFIED/, 'unknown session timing fails closed');
  fails(() => selectDays({ from: '2026-11-07', to: '2026-11-08' }, calendar(), at('2026-11-08')), /COMPLETED_REGULAR_SESSIONS_UNAVAILABLE/, 'empty selection fails closed');
  let result = baseResult(), summary = summarize(result);
  equal(summary.measurements.length, 4, 'two signal families at two horizons');
  check(summary.measurements.every(m => m.measured === 0 && m.averageDirectionalPct === null), 'absent evidence stays null, never zero percent');
  equal(summary.optionPnl, null, 'unknown executable option P&L remains null');
  equal(summary.optionStatus, 'EXACT_CONTRACT_EXECUTION_UNVERIFIED', 'option limitation explicit');
  equal(summary.coverage[0].completeSymbols, 1, 'complete verified price/volume coverage counted');
  result.symbolDays.push({ ...result.symbolDays[0], symbol: 'BBB', sourceVerified: false, knownVolumeMinutes: 0, waitReasons: { UNKNOWN_ELIGIBILITY: 2, MISSING_CANDLES: 4 } });
  summary = summarize(result);
  equal(summary.coverage[0].completeSymbols, 1, 'unverified source cannot count complete');
  equal(summary.waitReasons, { UNKNOWN_ELIGIBILITY: 5, MISSING_CANDLES: 4 }, 'wait reasons aggregate across symbols');
  result.outcomes = [
    { kind: 'SUPERTREND_EMA', horizons: { 9: { status: 'MEASURED', directionalPct: 2 }, 18: { status: 'MISSING_EXIT', directionalPct: null } } },
    { kind: 'SUPERTREND_EMA', horizons: { 9: { status: 'MEASURED', directionalPct: -1 }, 18: { status: 'MISSING_ENTRY', directionalPct: null } } },
    { kind: 'ONE_SIDE_TRANSITION', horizons: { 9: { status: 'MEASURED', directionalPct: 0 }, 18: { status: 'MISSING_EXIT', directionalPct: null } } }
  ];
  summary = summarize(result);
  equal(summary.measurements[0].averageDirectionalPct, .5, 'directional observed changes averaged');
  equal(summary.measurements[0].measured, 2, 'measured observations counted separately');
  equal(summary.measurements[1].averageDirectionalPct, null, 'missing exit average remains unknown');
  equal(summary.measurements[1].missing, 2, 'missing horizons counted');
  equal(summary.measurements[2].averageDirectionalPct, 0, 'genuine measured zero preserved');
  for (const invalid of [null, undefined, NaN, Infinity, -Infinity, '1']) {
    const malformed = baseResult();
    malformed.outcomes = [{ kind: 'SUPERTREND_EMA', horizons: { 9: { status: 'MEASURED', directionalPct: invalid }, 18: { status: 'MISSING_EXIT', directionalPct: null } } }];
    fails(() => summarize(malformed), /INVALID_MEASURED_RETURN/, 'invalid measured return cannot become an average: ' + invalid);
  }
  const unsafe = '<script>alert("fixture")</script>&\'|';
  const report = { finishedAt: '2026-11-08T13:00:00Z', days: result.days, status: 'PARTIAL', summary, sampleSignals: [{ symbol: unsafe, decisionAt: '2026-11-02T05:00:00Z', direction: 'UP', evidenceScore: 4 }], excluded: [{ day: '2026-11-08', reason: unsafe }], inputDiagnostics: { reason: unsafe }, healthChecks: [{ ok: false }], fingerprint: 'SYNTHETIC_ONLY', manifest: [{ path: unsafe, sha256: null }] };
  const rendered = render(report);
  check(rendered.html.includes('<html lang="gu">'), 'Gujarati HTML language declared');
  check(rendered.html.includes('રોજનો Stock Backtest Report'), 'Gujarati report title');
  check(rendered.html.includes('ડેટા મળ્યો નથી'), 'unknown data clearly named');
  check(rendered.markdown.includes('આગળનું પગલું'), 'next step included in Markdown');
  check(rendered.markdown.includes('```text') && rendered.markdown.includes('→ WAIT'), 'if-this-then-that diagram exported');
  check(!rendered.html.includes('<script>'), 'untrusted evidence cannot inject HTML scripts');
  check(rendered.html.includes('&lt;script&gt;alert(&quot;fixture&quot;)&lt;/script&gt;&amp;&#39;'), 'full special-character escaping');
  check(rendered.html.includes('window.print()'), 'PDF print action available');
  check(rendered.markdown.includes('win rate નથી'), 'no fabricated trading win rate');
  const evidence = path.join(project, 'evidence.txt');
  fs.writeFileSync(evidence, 'held source A');
  const manifest = [readManifest(project, 'evidence.txt'), readManifest(project, 'missing.txt')];
  equal(manifest[1], { path: 'missing.txt', sha256: null, bytes: null }, 'missing input hashed as unknown');
  equal(manifest[0].bytes, Buffer.byteLength('held source A'), 'evidence byte count');
  equal(checkManifest(project, manifest), [], 'unchanged evidence passes');
  fs.writeFileSync(evidence, 'held source B');
  equal(checkManifest(project, manifest), ['evidence.txt'], 'same-length changed bytes detected');
  fs.writeFileSync(path.join(project, 'missing.txt'), 'newly available');
  equal(checkManifest(project, manifest).sort(), ['evidence.txt', 'missing.txt'], 'newly appeared evidence detected');
  const activeDir = path.join(fixture, 'active');
  const activeLock = acquire(activeDir);
  equal(JSON.parse(fs.readFileSync(activeLock)).pid, process.pid, 'lock records actual worker PID');
  fails(() => acquire(activeDir), /REPORT_ALREADY_RUNNING/, 'active lock prevents overlap');
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { windowsHide: true, encoding: 'utf8', timeout: 5000 });
  equal(dead.status, 0, 'disposable child exits');
  const deadPid = Number(dead.stdout);
  check(Number.isInteger(deadPid) && deadPid > 0 && deadPid !== process.pid, 'real exited child PID used as stale fixture');
  const staleDir = path.join(fixture, 'stale'); fs.mkdirSync(staleDir);
  const oldBytes = JSON.stringify({ pid: deadPid, at: '2000-01-01T00:00:00Z', evidence: 'preserve original bytes' });
  fs.writeFileSync(path.join(staleDir, 'worker.lock'), oldBytes);
  const staleLock = acquire(staleDir);
  equal(JSON.parse(fs.readFileSync(staleLock)).pid, process.pid, 'dead worker replaced by current lock');
  const archived = fs.readdirSync(staleDir).filter(n => n.startsWith('worker.lock.stale-'));
  equal(archived.length, 1, 'stale lock archived once');
  equal(fs.readFileSync(path.join(staleDir, archived[0]), 'utf8'), oldBytes, 'stale lock evidence preserved byte-for-byte');
  check(fs.readdirSync(staleDir).some(n => n.startsWith('worker-acquire.lock.released-')), 'acquisition gate evidence archived');
  check(!fs.existsSync(path.join(staleDir, 'worker-acquire.lock')), 'completed acquisition releases its exclusive gate');
  const gatedDir = path.join(fixture, 'gated'); fs.mkdirSync(gatedDir);
  const gateBytes = JSON.stringify({ pid: deadPid, at: '2000-01-01T00:00:00Z' });
  fs.writeFileSync(path.join(gatedDir, 'worker-acquire.lock'), gateBytes);
  fails(() => acquire(gatedDir), /LOCK_CHECK_IN_PROGRESS_OR_ABANDONED/, 'abandoned acquisition gate requires inspection');
  equal(fs.readFileSync(path.join(gatedDir, 'worker-acquire.lock'), 'utf8'), gateBytes, 'abandoned gate never silently replaced');
  check(!fs.existsSync(path.join(gatedDir, 'worker.lock')), 'blocked gate creates no concurrent worker lock');
  for (const [name, content] of [['malformed', '{'], ['bad-pid', '{"pid":0}'], ['string-pid', '{"pid":"123"}']]) {
    const dir = path.join(fixture, name); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'worker.lock'), content);
    fails(() => acquire(dir), /UNKNOWN_WORKER_LOCK/, 'unknown lock is never overridden: ' + name);
    equal(fs.readFileSync(path.join(dir, 'worker.lock'), 'utf8'), content, 'unknown lock preserved: ' + name);
  }
  // Execute real report orchestration in a separate disposable project. The
  // loader/replay are deliberate empty fixtures; http.get is replaced before
  // requiring the runner, so not even a real localhost request is made.
  const emptyRoot = path.join(fixture, 'empty project'), emptyTools = path.join(emptyRoot, 'tools');
  fs.mkdirSync(emptyTools, { recursive: true });
  const required = ['stock-paper-movement.js', 'ema-scanner/candles.js', 'ema-scanner/session.js', 'ema-scanner/indicators.js', 'ema-scanner/config.js', 'market-calendar.js', 'option-config.js', 'data-paths.js', 'safe-write.js', 'config/ema-scanner.json', 'config/option-system.json', 'config/market-holidays.json'];
  for (const name of required) { const file = path.join(emptyRoot, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, name.endsWith('.json') ? '{}' : '// SYNTHETIC EMPTY REPORT FIXTURE\n'); }
  fs.writeFileSync(path.join(emptyRoot, 'ema-scanner', 'config.js'), 'module.exports={validate:x=>x,applyOptionSystem:x=>({raw:x})};');
  fs.writeFileSync(path.join(emptyRoot, 'market-calendar.js'), 'module.exports={create:()=>({sessionAt:()=>({calendarKnown:true,yearCovered:true,special:false,tradingDay:true,timingsKnown:true,source:"SYNTHETIC_TEST",closeMin:930})})};');
  fs.copyFileSync(path.join(__dirname, '..', 'tools', 'stock-weekly-report.js'), path.join(emptyTools, 'stock-weekly-report.js'));
  fs.writeFileSync(path.join(emptyTools, 'stock-weekly-inputs.js'), 'module.exports={loadInputs:()=>({symbols:{},manifest:[],diagnostics:{status:"COMPLETE_INPUTS",fixture:true}})};');
  fs.writeFileSync(path.join(emptyTools, 'stock-weekly-replay.js'), 'module.exports={replay:()=>{throw new Error("Empty input must not replay an invented symbol")}};');
  const wrapper = path.join(emptyRoot, 'run-empty-test.js');
  fs.writeFileSync(wrapper, `
const fs=require('fs'),path=require('path'),http=require('http'),{EventEmitter}=require('events');
Date.now=()=>Date.parse('2026-11-08T18:30:00+05:30');
let healthCalls=0;
http.get=(url,opts,callback)=>{
 if(url!=='http://127.0.0.1:3000/healthz')throw new Error('Unexpected network target');
 healthCalls++;const req=new EventEmitter();req.destroy=()=>{};
 process.nextTick(()=>{const res=new EventEmitter();res.statusCode=200;res.setEncoding=()=>{};callback(res);res.emit('data',JSON.stringify({status:'ok',bootId:1794092203123,uptimeSec:12}));res.emit('end');});return req;
};
const runner=require('./tools/stock-weekly-report');
const opts=runner.parseArgs(['--project-root',__dirname,'--latest','5']);
runner.run(opts).then(audit=>{
 const report=JSON.parse(fs.readFileSync(path.join(audit.report,'report.json')));
 const mirror=JSON.parse(fs.readFileSync(path.join(__dirname,'public','stock-weekly-report.json')));
 process.stdout.write('\\n'+JSON.stringify({auditStatus:audit.status,runDir:audit.report,reportStatus:report.status,mirrorStatus:mirror.status,healthCalls,measurements:report.summary.measurements,coverage:report.summary.coverage}));
}).catch(e=>{console.error(e.stack);process.exitCode=1;});
`);
  const emptyRun = spawnSync(process.execPath, [wrapper], { cwd: emptyRoot, windowsHide: true, encoding: 'utf8', timeout: 10000, env: { ...process.env, NODE_OPTIONS: '' } });
  equal(emptyRun.status, 0, 'isolated empty runner succeeds: ' + emptyRun.stderr);
  const emptyReport = JSON.parse(emptyRun.stdout);
  equal(emptyReport.auditStatus, 'COMPLETE', 'report writing complete is separate from data sufficiency');
  equal(emptyReport.reportStatus, 'NO_DATA', 'zero symbols never labeled a complete price replay');
  equal(emptyReport.mirrorStatus, 'NO_DATA', 'public mirror retains NO_DATA status');
  equal(emptyReport.healthCalls, 2, 'only two mocked local health reads');
  check(emptyReport.measurements.every(m => m.averageDirectionalPct === null), 'empty report contains no fabricated averages');
  check(emptyReport.coverage.every(c => c.symbols === 0 && c.completeSymbols === 0), 'zero symbol coverage explicit');
  const heldInput = path.join(emptyRoot, 'held-input.json');
  fs.writeFileSync(heldInput, '{"fixture":"original"}');
  fs.writeFileSync(path.join(emptyTools, 'stock-weekly-inputs.js'), `
const fs=require('fs'),path=require('path'),crypto=require('crypto');
module.exports={loadInputs:({projectRoot,days})=>{
 const bytes=fs.readFileSync(path.join(projectRoot,'held-input.json'));
 return {symbols:{AAA:{rows:[]}},manifest:[{path:'held-input.json',sha256:crypto.createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length}],
 diagnostics:{status:'PARTIAL_INPUTS',fixture:true,membership:[{day:days[0],status:'MISSING',errors:['dated membership unavailable']}]}};
}};
`);
  fs.writeFileSync(path.join(emptyTools, 'stock-weekly-replay.js'), `
const fs=require('fs'),path=require('path');
module.exports={replay:({days,projectRoot})=>{
 if(process.argv[2]==='change-input')fs.writeFileSync(path.join(projectRoot,'held-input.json'),'changed during replay');
 if(process.argv[2]==='change-source')fs.writeFileSync(path.join(projectRoot,'stock-paper-movement.js'),'// changed during replay');
 return {symbolDays:days.map(day=>({day,symbol:'AAA',sourceVerified:true,expectedMinutes:360,presentMinutes:360,missingMinutes:0,knownVolumeMinutes:360,stSignals:0,oneSideTransitions:0,waitReasons:{}})),signals:[],oneSideTransitions:[],outcomes:[],parameters:{fixture:true},limitations:['synthetic orchestration only']};
}};
`);
  const runIsolated = mode => spawnSync(process.execPath, [wrapper, mode], { cwd: emptyRoot, windowsHide: true, encoding: 'utf8', timeout: 10000, env: { ...process.env, NODE_OPTIONS: '' } });
  const lastJson = output => JSON.parse(output.trim().split(/\r?\n/).at(-1));
  const partialRun = runIsolated('plain');
  equal(partialRun.status, 0, 'isolated complete-price partial-membership runner succeeds: ' + partialRun.stderr);
  const partialReport = lastJson(partialRun.stdout);
  check(partialReport.coverage.every(c => c.symbols === 1 && c.completeSymbols === 1), 'fixture has complete price/volume coverage');
  equal(partialReport.reportStatus, 'PARTIAL', 'missing membership keeps complete prices PARTIAL');
  equal(partialReport.mirrorStatus, 'PARTIAL', 'mirror preserves membership limitation');
  const immutableNames = ['report.json', 'replay.json', 'report.md', 'report.html'];
  const immutable = Object.fromEntries(immutableNames.map(name => [name, fs.readFileSync(path.join(partialReport.runDir, name))]));
  const cachedRun = runIsolated('plain');
  equal(cachedRun.status, 0, 'unchanged evidence cache succeeds: ' + cachedRun.stderr);
  const cachedReport = lastJson(cachedRun.stdout);
  equal(cachedReport.auditStatus, 'CACHED', 'unchanged evidence reuses prior result');
  equal(cachedReport.runDir, partialReport.runDir, 'cache points to original immutable run');
  equal(cachedReport.healthCalls, 1, 'cache performs one mocked health check without replay');
  for (const name of immutableNames) equal(fs.readFileSync(path.join(partialReport.runDir, name)), immutable[name], 'cache preserves original history bytes: ' + name);
  const publishedFiles = [path.join(emptyRoot, 'outputs', 'stock-weekly-reports', 'latest.json'), ...['stock-weekly-report.json', 'stock-weekly-report.md', 'stock-weekly-backtest.html'].map(name => path.join(emptyRoot, 'public', name))];
  const published = new Map(publishedFiles.map(file => [file, fs.readFileSync(file)]));
  for (const mode of ['change-input', 'change-source']) {
    // Different initial held input intentionally defeats the prior cache. The
    // fixture replay then mutates an already-hashed input/source mid-run.
    fs.writeFileSync(heldInput, JSON.stringify({ fixture: 'before-' + mode }));
    const failedRun = runIsolated(mode);
    equal(failedRun.status, 1, mode + ' refuses publication');
    check(failedRun.stderr.includes('INPUT_OR_SOURCE_CHANGED_DURING_REPLAY'), mode + ' names changed-evidence failure');
    const failureStatus = JSON.parse(fs.readFileSync(path.join(emptyRoot, 'outputs', 'stock-weekly-reports', 'status.json')));
    equal(failureStatus.status, 'FAILED', mode + ' records FAILED status');
    equal(failureStatus.error, 'INPUT_OR_SOURCE_CHANGED_DURING_REPLAY', mode + ' records precise failure');
    for (const [file, bytes] of published) equal(fs.readFileSync(file), bytes, mode + ' preserves previous publication: ' + path.basename(file));
    for (const name of immutableNames) equal(fs.readFileSync(path.join(partialReport.runDir, name)), immutable[name], mode + ' preserves immutable history: ' + name);
  }
  console.log('PASS stock-weekly-report: ' + checks + ' checks; synthetic calendar/evidence, disposable locks; no network or production writes');
} finally {
  const resolved = path.resolve(fixture), tempPrefix = path.resolve(os.tmpdir()) + path.sep;
  if (!resolved.startsWith(tempPrefix) || !path.basename(resolved).startsWith('stock-weekly-report-')) throw new Error('Unsafe fixture cleanup target');
  fs.rmSync(resolved, { recursive: true, force: true });
}
