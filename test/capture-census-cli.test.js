'use strict';
// @test:unit @test:integration @test:regression @test:failure
// Full source evaluated unchanged in a VM; every project dependency and all data I/O mocked.
// Optional argv[2] selects a baseline source. Never builds or writes a real census.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const sourcePath = process.argv[2] || path.join(__dirname, '..', 'tools', 'capture-census.js');
const source = fs.readFileSync(sourcePath, 'utf8');
let checks = 0, failed = 0;
function check(label, fn) { checks++; try { fn(); } catch (e) { failed++; console.error('FAIL ' + label + ': ' + e.message.slice(0, 180).replace(/\s+/g, ' ')); } }
function eq(a, b, label) { check(label, () => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b)); }
function fixture(options = {}) {
  const calls = { input: 0, discovery: 0, config: 0, writes: [] };
  const dirs = { optCandles: 'fixture/index', optArchive: 'fixture/archive', blastMin: 'fixture/stock', alerts: 'fixture/alerts', writing: 'fixture/writing', cards: 'fixture/cards', out: 'fixture/output' };
  const fakeFs = {
    existsSync() { calls.input++; return false; },
    readdirSync() { calls.input++; return []; },
    readFileSync() { calls.input++; throw new Error('Unexpected fixture read'); },
  };
  const archive = {
    listDays() { calls.discovery++; return ['2026-11-02', '2026-11-03']; },
    readDay(day) {
      calls.input++;
      if (!options.zeroMove) return null;
      const t = Date.parse(day + 'T03:51:00Z');
      return { savedAt: t + 180000, series: { 'NIFTY|25000|CE': [[t, 10, 11, 9, 10], [t + 60000, 10, 11, 9, 10]] } };
    },
  };
  const sw = {
    withLock(file, fn) { return fn(); },
    readJsonSync() { calls.config++; return { inputs: { emaCardsDir: 'fixture/cards' } }; },
    writeJsonSync(file, report) { calls.writes.push({ file: file.replace(/\\/g, '/'), report }); },
  };
  const mod = { exports: {} };
  const fakeRequire = name => {
    if (name === './census-publication') return { inspectPriceInputs: () => ({ status: 'usable', reasons: [], fixture: 'CLI selector only' }), assertPublishable: () => {} };
    if (name === 'fs') return fakeFs;
    if (name === 'path') return path;
    if (name === 'zlib') return { gunzipSync() { throw new Error('Unexpected gzip fixture access'); } };
    if (name.endsWith('safe-write.js')) return sw;
    if (name.endsWith('opt-candles-archive.js')) return archive;
    if (name.endsWith('official-option-bars.js')) return { loader: () => ({ ok: false, why: 'fixture: no official bars', get: () => null, missingWhy: () => 'fixture unavailable' }) };
    throw new Error('Unmocked dependency: ' + name);
  };
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require: fakeRequire, __dirname: path.dirname(sourcePath), console: { log() {}, error() {} } }, { filename: sourcePath });
  return { api: mod.exports, calls, dirs };
}

// Invalid invocation must fail BEFORE config access, stored-day discovery, or publication.
const invalidArgs = [
  ['--day'], ['--day', '--no-write'], ['--day', '2026-11-6'],
  ['2026-02-30'], ['2025-02-29'], ['1900-02-29'], ['2026-04-31'],
  ['2026-00-10'], ['2026-13-01'], ['2026-11-00'], ['2026-11-31'],
  ['2026-11-06T00:00:00Z'], [' 2026-11-06'], ['2026-11-06 '],
  ['--date', '2026-11-06'], ['--days', '2026-11-06'], ['unexpected'],
  ['--bars'], ['--bars', 'bogus'], ['--bars', '--no-write'],
  ['--bars', 'OFFICIAL'], ['--bars=official'], ['--day=2026-11-06'],
  ['--day', '2026-11-06', '2026-11-05'], ['2026-11-05', '--day', '2026-11-06'],
  ['--day', '2026-11-06', '--day', '2026-11-06'],
  ['--bars', 'sampled', '--bars', 'official'], ['--no-write', '--no-write'],
  ['2026-11-06', '--unknown'], ['2026-11-06', '2026-02-30'],
];
for (const args of invalidArgs) {
  const f = fixture();
  check('reject ' + JSON.stringify(args), () => assert.throws(() => f.api.main(args)));
  eq(f.calls, { input: 0, discovery: 0, config: 0, writes: [] }, 'no side effects ' + JSON.stringify(args));
}

// Every calendar-invalid/nonstring buildDay value must reject before defaultDirs runs.
for (const day of ['bad', '2026-02-30', '2025-02-29', '1900-02-29', '2026-04-31', '2026-00-01', '2026-13-01', '2026-11-00', '2026-11-31', '2026-11-6', '', null, undefined, 20261106, {}, ['2026-11-06'], new String('2026-11-06')]) {
  const f = fixture();
  check('buildDay reject ' + String(day), () => assert.throws(() => f.api.buildDay(day)));
  eq(f.calls, { input: 0, discovery: 0, config: 0, writes: [] }, 'buildDay no input ' + String(day));
}

// Supported selectors, flag orders, leap dates, and explicit multiple positional dates.
const validCases = [
  { args: [], days: ['2026-11-02', '2026-11-03'], discover: 1 },
  { args: ['--no-write'], days: ['2026-11-02', '2026-11-03'], discover: 1, dry: true },
  { args: ['--bars', 'official'], days: ['2026-11-02', '2026-11-03'], discover: 1, official: true },
  { args: ['--bars', 'sampled'], days: ['2026-11-02', '2026-11-03'], discover: 1 },
  { args: ['2026-11-06'], days: ['2026-11-06'] },
  { args: ['--day', '2026-11-06'], days: ['2026-11-06'] },
  { args: ['2026-11-06', '2026-11-05'], days: ['2026-11-06', '2026-11-05'] },
  { args: ['--no-write', '--day', '2026-11-06', '--bars', 'sampled'], days: ['2026-11-06'], dry: true },
  { args: ['--bars', 'official', '--day', '2026-11-06'], days: ['2026-11-06'], official: true },
  { args: ['2026-11-06', '--bars', 'official', '--no-write'], days: ['2026-11-06'], official: true, dry: true },
  { args: ['2000-02-29', '2024-02-29'], days: ['2000-02-29', '2024-02-29'] },
];
for (const c of validCases) {
  const f = fixture(); let rows;
  check('valid invocation ' + JSON.stringify(c.args), () => { rows = f.api.main(c.args); });
  eq(rows && rows.map(r => r.day), c.days, 'requested day order');
  eq(f.calls.discovery, c.discover || 0, 'explicit day bypasses discovery');
  eq(f.calls.writes.map(w => w.report.day), c.dry ? [] : c.days, 'only requested publications');
  check('correct output namespace', () => assert.ok(f.calls.writes.every(w => w.file.endsWith((c.official ? '/official/' : '/') + w.report.day + '.json') && w.file.includes('/official/') === !!c.official && w.report.bars === (c.official ? 'official' : 'sampled'))));
}

// Readiness is mocked in this CLI-selector fixture; real publication safeguards are tested separately.
for (const day of ['2000-02-29', '2024-02-29', '2026-11-06']) {
  const f = fixture(); let out;
  check('valid buildDay ' + day, () => { out = f.api.buildDay(day, f.dirs); });
  eq(f.calls.writes.length, 1, 'valid selector reaches the mocked publisher');
  eq(out && out.coverage.missing.length, 2, 'both absent sources disclosed');
  eq(out && out.summary.baseRate.moves2x, 0, 'diagnostic count is retained by selector fixture');
  eq(out && out.summary.acceptance, null, 'missing alerts retain null acceptance');
}
{
  const f = fixture({ zeroMove: true });
  const out = f.api.buildDay('2026-11-06', f.dirs);
  eq(out.coverage.trackedBy.INDEX, 1, 'real zero-move fixture tracked');
  eq(out.coverage.eligibleBy.INDEX, 1, 'real zero-move fixture eligible');
  eq(out.summary.baseRate.moves2x, 0, 'legitimate zero-move session retained');
  eq(f.calls.writes.length, 1, 'legitimate zero-move report still publishes');
}
console.log(`capture-census CLI: ${checks - failed}/${checks} checks PASS; ${failed} failures`);
if (failed) process.exitCode = 1;
