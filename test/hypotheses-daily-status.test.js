'use strict';
/** @test:unit @test:regression @test:failure @test:characterization
 * Offline runner contract: full source in a VM; all dependencies denied unless explicitly mocked.
 * No actual CLI, repository dependency loading, network, credentials, child process or data writes.
 * Optional argv[2] selects source for baseline/candidate comparison. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const sourcePath = process.argv[2] || path.join(__dirname, '..', 'tools', 'hypotheses-daily.js');
const source = fs.readFileSync(sourcePath, 'utf8');
let checks = 0, failures = 0;
function ok(value, label) { checks++; if (!value) { failures++; console.error('FAIL ' + label); } }
function fixture(options = {}) {
  const logs = [], calls = [], writes = [];
  const fault = options.fault;
  const fail = (name) => { calls.push(name); if (fault === name) throw new Error('fixture ' + name); };
  const P = { evalFrom: '2026-10-14', GATE: { randomIter: 1 }, H2: { cutoffHms: [15, 0, 0] }, H4: { volDays: 5 } };
  const H = {
    PREREG: P, INFO: 'fixture', dirOf: () => '/virtual/hyp', atHms: () => 0, atMin: () => 0,
    loadSnapFile: () => { fail('fill-compute'); return null; },
    deriveH3: () => [], appendRows: (d, rows) => rows, readJsonl: () => [],
    readDay: () => [{ hypothesis: 'H4', symbol: 'TEST', features: {} }],
    preopenFile: () => '/virtual/preopen.json', h4Outcome: () => { fail('fill-outcome'); return { r: null }; },
    rewriteDay: () => fail('fill-write'),
  };
  const fakeFs = {
    readdirSync: () => { fail('eval-compute'); return []; },
    existsSync: () => options.officialFile !== false,
    readFileSync: () => { const e = new Error('fixture missing'); e.code = 'ENOENT'; throw e; },
    appendFileSync: (file, value) => { fail('history-write'); writes.push({ file, value }); },
  };
  const sw = {
    readJsonSync: () => null,
    writeJsonSync: (file, value) => {
      const name = file.includes('capture-census') ? (file.includes('official') ? 'official-write' : 'sampled-write') : file.endsWith('eval-latest.json') ? 'eval-write' : 'miss-write';
      fail(name); writes.push({ file, value });
    },
    writeFileAtomicSync: (file, value) => { fail('weekly-write'); writes.push({ file, value }); },
  };
  const CC = { census: (day, ignored, config) => { fail(config.bars + '-compute'); return { day, bars: config.bars, summary: { baseRate: { moves2x: 0 } } }; }, publishReport: (c, outDir) => sw.writeJsonSync(path.join(outDir, c.day + '.json'), c) };
  const MS = {
    censusDaysSince: () => { fail('miss-days'); return options.noMissDays ? [] : ['2026-11-06']; },
    study: () => { fail('miss-compute'); return { censusBars: 'sampled' }; },
    summarise: () => ({ n: {} }), censusFileOf: () => null,
  };
  const calendar = {
    isTradingDay: () => { fail('pre-step'); return options.trading !== false; },
    prevTradingDay: () => '2026-11-08',
  };
  const args = ['--day', '2026-11-09', ...(options.args || ['--fetch-official', '--weekly'])];
  const proc = { argv: ['node', sourcePath, ...args], execPath: 'NO_REAL_EXECUTABLE' };
  if (options.exitCode !== undefined) proc.exitCode = options.exitCode;
  const mod = { exports: {} };
  function req(id) {
    if (id === 'fs') return fakeFs;
    if (id === 'path') return path;
    if (id === 'zlib') return { gunzipSync: () => { throw new Error('unexpected decompression'); } };
    if (id === 'child_process') return { spawnSync: () => {
      fail('fetch-throw');
      return { status: fault === 'fetch-nonzero' ? 2 : fault === 'fetch-null' ? null : 0, stderr: 'fixture child failure' };
    } };
    if (id.endsWith('hypotheses.js')) return H;
    if (id.endsWith('safe-write.js')) return sw;
    if (id.endsWith('market-calendar.js')) return calendar;
    if (id.endsWith('capture-census.js')) return CC;
    if (id.endsWith('miss-study.js')) return MS;
    throw new Error('DENIED require: ' + id);
  }
  req.main = options.imported ? {} : mod;
  let result = null, error = null;
  try {
    vm.runInNewContext(source, { require: req, module: mod, process: proc, __dirname: path.dirname(sourcePath), console: { log: (line) => logs.push(line) } }, { filename: sourcePath, timeout: 1000 });
    if (options.imported) result = mod.exports.run(args, options.over || {});
  } catch (e) { error = e; }
  return { logs, calls, writes, proc, result, error };
}
const failuresByStep = [
  ['sampled-compute', '1 sampled census'], ['sampled-write', '1 sampled census'],
  ['fetch-nonzero', '2a official fetch'], ['fetch-null', '2a official fetch'], ['fetch-throw', '2a official fetch'],
  ['official-compute', '2b official census'], ['official-write', '2b official census'],
  ['miss-days', '3 miss-study forward'], ['miss-compute', '3 miss-study forward'], ['miss-write', '3 miss-study forward'],
  ['fill-compute', '4 re-derive + outcomes'], ['fill-outcome', '4 re-derive + outcomes'], ['fill-write', '4 re-derive + outcomes'],
  ['eval-compute', '5 evaluate'], ['eval-write', '5 evaluate'], ['history-write', '5 evaluate'],
  ['weekly-write', '6 weekly report'],
];
for (const [fault, step] of failuresByStep) {
  const r = fixture({ fault });
  ok(!r.error, fault + ': contained');
  const censusFailure = step === '1 sampled census' || step === '2b official census';
  ok(r.logs.filter((line) => line.startsWith('ERR')).length === (censusFailure ? 2 : 1), fault + ': failure plus dependent outcome skip when needed');
  if (censusFailure) ok(!r.calls.includes('fill-compute'), fault + ': no dependent outcome mutation');
  ok(r.logs.some((line) => line.startsWith('ERR ' + step)), fault + ': right step reported');
  ok(r.proc.exitCode === 1, fault + ': CLI nonzero');
  if (!step.startsWith('6 ')) {
    const later = step.startsWith('5 ') ? 'weekly-write' : 'eval-write';
    // Evaluation can fail before producing ev; its absence legitimately suppresses the weekly report.
    if (fault !== 'eval-compute') ok(r.calls.includes(later), fault + ': subsequent work continues');
  }
  const imported = fixture({ fault, imported: true, exitCode: 7 });
  ok(!imported.error && imported.result.steps.some((s) => !s.ok), fault + ': imported run returns failure');
  ok(imported.proc.exitCode === 7, fault + ': imported run leaves host exit code intact');
}
const healthy = fixture();
ok(!healthy.error && healthy.logs.length === 7 && healthy.logs.every((line) => line.startsWith('OK ')), 'healthy: all seven steps succeed');
ok((healthy.proc.exitCode || 0) === 0, 'healthy: status zero');
ok(healthy.calls.includes('fetch-throw') && healthy.calls.includes('official-compute'), 'healthy: optional fetch and census exercised');
ok(healthy.writes.length === 6, 'healthy: all writes captured in memory');
ok(fixture({ exitCode: 9 }).proc.exitCode === 9, 'success preserves preexisting nonzero exit code');
const missing = fixture({ officialFile: false });
ok(!missing.error && missing.logs.every((line) => line.startsWith('OK ')), 'official absent: successful skip');
ok(missing.logs.some((line) => line.includes('skipped: no official option bars')), 'official absent: reason preserved');
ok(!missing.calls.includes('official-compute') && (missing.proc.exitCode || 0) === 0, 'official absent: no census computation or failure');
const nontrading = fixture({ trading: false, args: [] });
ok(!nontrading.error && nontrading.logs.length === 2, 'nontrading: only miss-study and evaluation');
ok(!nontrading.calls.includes('sampled-compute') && !nontrading.calls.includes('fill-compute') && !nontrading.calls.includes('fetch-throw'), 'nontrading: trading-only work skipped');
ok((nontrading.proc.exitCode || 0) === 0, 'nontrading: status zero');
const flags = fixture({ args: ['--no-miss-study'] });
ok(!flags.error && flags.logs.every((line) => line.startsWith('OK ')), 'flags: remaining steps succeed');
ok(!flags.calls.includes('miss-days') && !flags.calls.includes('fetch-throw') && !flags.calls.includes('weekly-write'), 'flags: explicit/default skips honored');
ok((flags.proc.exitCode || 0) === 0, 'flags: status zero');
const noDays = fixture({ noMissDays: true });
ok(!noDays.error && !noDays.calls.includes('miss-compute') && noDays.calls.includes('miss-write'), 'no miss-study days: explanatory result written without study');
ok((noDays.proc.exitCode || 0) === 0, 'no miss-study days: status zero');
const overrides = fixture({ imported: true, over: { skipCensus: true, skipMissStudy: true } });
ok(!overrides.error && overrides.result.steps.every((s) => s.ok), 'import overrides: remaining work succeeds');
ok(!overrides.calls.includes('sampled-compute') && !overrides.calls.includes('miss-days') && !overrides.calls.includes('fetch-throw'), 'import overrides: census and miss-study suppressed');
ok(overrides.proc.exitCode === undefined, 'import success leaves exit code unset');
for (const imported of [false, true]) {
  const r = fixture({ fault: 'pre-step', imported, exitCode: 8 });
  ok(r.error && r.error.message === 'fixture pre-step', 'pre-step throws, imported=' + imported);
  ok(!r.logs.length && r.proc.exitCode === 8, 'pre-step not converted to silent success, imported=' + imported);
}
console.log('hypotheses-daily-status: ' + checks + ' checks, ' + failures + ' failed');
if (failures) process.exitCode = 1;
