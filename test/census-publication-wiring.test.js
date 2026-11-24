'use strict';
/** @test:unit @test:regression @test:failure @test:characterization
 * Entire unmodified census/daily sources run in VM contexts. All runtime I/O,
 * archives, compression, official loader, locks and persistence are in memory.
 * Only test/source/helper files are read from disk. No real runner or child process.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const helper = require('../tools/census-publication.js');
const root = path.resolve(__dirname, '..');
const censusPath = path.join(root, 'tools', 'capture-census.js');
const dailyPath = path.join(root, 'tools', 'hypotheses-daily.js');
const censusSource = fs.readFileSync(censusPath, 'utf8');
const dailySource = fs.readFileSync(dailyPath, 'utf8');
const DAY = '2026-11-06', EXISTING = 'existing historical bytes\r\n{not even valid JSON}\r\n';
const at = (m) => Date.parse(DAY + 'T00:00:00Z') - 19800000 + m * 60000;
let checks = 0;
function eq(a, b, label) { assert.deepStrictEqual(a, b, label); checks++; }
function ok(value, label) { assert.ok(value, label); checks++; }
function fixture(opts = {}) {
  const files = new Map(), calls = [], writes = [], logs = [];
  const idx = { date: DAY, savedAt: at(1000), series: { 'NIFTY|25000|CE': [], 'NIFTY|25100|CE': [] } };
  for (let m = 561; m <= 929; m++) for (const rows of Object.values(idx.series)) rows.push([at(m), 0.5, 0.5, 0.5, 0.5]);
  const rows = [{ keys: ['ITC|PE|400|2026-11-24', 'ITC|CE|400|2026-11-24'], o: [null, null], at: at(560) }];
  for (let m = 560; m <= 929; m++) rows.push({ t: at(m) + 1234, m, p: [0.5, 0.5], v: [0, 0] });
  const dirs = {
    optCandles: path.join(root, 'data', 'opt-candles'), optArchive: path.join(root, 'market-data', 'opt-candles-archive'),
    blastMin: path.join(root, 'data', 'blast-watch', 'min'), alerts: path.join(root, 'data', 'alerts-engine'),
    writing: path.join(root, 'data', 'writing-flow'), cards: path.join(root, 'data', 'ema-scanner'), out: path.join(root, 'data', 'capture-census'),
  };
  const sampleFile = path.join(dirs.out, DAY + '.json'), officialFile = path.join(dirs.out, 'official', DAY + '.json');
  const blast = path.join(dirs.blastMin, DAY + '.jsonl.gz');
  const officialRaw = path.join(root, 'bt-data', 'official-opt-1min', DAY + '.json.gz');
  if (opts.damage === 'late-index') for (const a of Object.values(idx.series)) a.shift();
  if (opts.damage === 'late-stock') rows.splice(1, 1);
  if (opts.damage === 'gap-index') for (const a of Object.values(idx.series)) a.splice(100, 1);
  if (opts.damage === 'gap-stock') rows.splice(101, 1);
  if (opts.damage === 'bad-volume-shape') rows[100].v = [0];
  if (opts.damage === 'duplicate-header') rows[0].keys[1] = rows[0].keys[0];
  if (opts.damage === 'nonstring-header') rows[0].keys[1] = 42;
  if (opts.damage === 'null-jsonl') rows.splice(100, 0, null);
  if (opts.damage === 'empty-index') idx.series = {};
  if (opts.damage === 'empty-stock') rows.splice(1);
  if (opts.damage === 'wrong-day') for (const a of Object.values(idx.series)) a[0][0] -= 86400000;
  if (opts.damage !== 'missing-stock') files.set(blast, rows.map((r) => JSON.stringify(r)).join('\n') + (opts.damage === 'bad-jsonl' ? '\nBAD JSON' : ''));
  if (opts.officialPresent !== false) files.set(officialRaw, 'mock official input');
  if (opts.existing) { files.set(sampleFile, EXISTING); files.set(officialFile, EXISTING); }
  const fakeFs = {
    existsSync: (file) => files.has(file),
    readFileSync: (file, encoding) => {
      calls.push('read:' + file);
      if (!files.has(file)) { const e = new Error('missing fixture'); e.code = 'ENOENT'; throw e; }
      return encoding ? files.get(file) : Buffer.from(files.get(file));
    },
    readdirSync: (dir) => { calls.push('list:' + dir); return []; },
    appendFileSync: (file, content) => { calls.push('append:' + file); files.set(file, (files.get(file) || '') + content); },
  };
  const sw = {
    readJsonSync: (file, options) => file === path.join(root, 'config', 'alerts.json') ? { inputs: { emaCardsDir: 'data/ema-scanner' } } : options && 'fallback' in options ? options.fallback : null,
    withLock: (file, fn) => {
      calls.push('lock:' + file);
      if (opts.lockFail) { const e = new Error('fixture lock unavailable'); e.code = 'FIXTURE_LOCK_FAILED'; throw e; }
      if (opts.race) files.set(file, EXISTING);
      return fn();
    },
    writeJsonSync: (file, value) => { writes.push(file); files.set(file, JSON.stringify(value)); },
    writeFileAtomicSync: (file, value) => { writes.push(file); files.set(file, value); },
  };
  const archive = {
    readDay: () => {
      if (opts.damage === 'corrupt-index') throw new Error('fixture corrupt index');
      return opts.damage === 'missing-index' ? null : idx;
    },
    listDays: () => [DAY],
  };
  const official = { loader: () => ({
    ok: !opts.badOfficial, calls: 0,
    why: 'fixture missing official data',
    missingWhy: () => 'selective contract not fetched',
    get: (sym, side, strike) => {
      if (opts.badOfficial || (sym === 'NIFTY' && strike !== 25000) || (sym === 'ITC' && side !== 'PE')) return null;
      return [{ t: at(600), o: 0.5, h: 0.5, l: 0.5, c: 0.5, v: 0 }];
    },
  }) };
  const zlib = { gunzipSync: (b) => { if (opts.damage === 'corrupt-stock') throw new Error('fixture bad gzip'); return b; } };
  const censusModule = { exports: {} };
  function censusRequire(id) {
    if (id === 'fs') return fakeFs;
    if (id === 'path') return path;
    if (id === 'zlib') return zlib;
    if (id === './census-publication' || id.endsWith('census-publication.js')) return helper;
    if (id.endsWith('opt-candles-archive.js')) return archive;
    if (id.endsWith('safe-write.js')) return sw;
    if (id.endsWith('official-option-bars.js')) return official;
    throw new Error('DENIED require: ' + id);
  }
  censusRequire.main = {};
  vm.runInNewContext(censusSource, { require: censusRequire, module: censusModule, __dirname: path.dirname(censusPath), Map, Set, console: { log: (s) => logs.push(s), warn: (s) => logs.push(s) } }, { filename: censusPath, timeout: 3000 });
  const C = censusModule.exports;
  function daily(cli = true) {
    const H = {
      INFO: 'fixture', PREREG: { evalFrom: '2026-10-14', GATE: { randomIter: 1 }, H2: { cutoffHms: [15, 0, 0] }, H4: { volDays: 5 } },
      dirOf: () => path.join(root, 'data', 'hypotheses'), atHms: () => at(900), atMin: (_day, m) => at(m),
      loadSnapFile: () => { calls.push('fill-compute'); return null; },
      readJsonl: () => [], deriveH3: () => [], appendRows: (_d, r) => { calls.push('append-rows'); return r; },
      readDay: () => [{ hypothesis: 'H4', symbol: 'TEST', features: {} }],
      preopenFile: () => path.join(root, 'virtual-preopen'), h4Outcome: () => { calls.push('fill-outcome'); return { r: null }; },
      rewriteDay: () => calls.push('fill-write'),
    };
    const MS = { censusFileOf: () => null };
    const mod = { exports: {} }, proc = { argv: ['node', dailyPath, '--day', DAY, '--no-miss-study'], execPath: 'NEVER_EXECUTE' };
    function req(id) {
      if (id === 'fs') return fakeFs;
      if (id === 'path') return path;
      if (id === 'zlib') return zlib;
      if (id === 'child_process') return { spawnSync: () => { throw new Error('DENIED child process'); } };
      if (id.endsWith('hypotheses.js')) return H;
      if (id.endsWith('safe-write.js')) return sw;
      if (id.endsWith('capture-census.js')) return C;
      if (id.endsWith('miss-study.js')) return MS;
      if (id.endsWith('market-calendar.js')) return { isTradingDay: () => true, prevTradingDay: () => '2026-11-05' };
      throw new Error('DENIED require: ' + id);
    }
    req.main = cli ? mod : {};
    vm.runInNewContext(dailySource, { require: req, module: mod, process: proc, __dirname: path.dirname(dailyPath), Map, Set, console: { log: (s) => logs.push(s) } }, { filename: dailyPath, timeout: 3000 });
    return { proc, result: cli ? null : mod.exports.run(proc.argv.slice(2)) };
  }
  return { C, dirs, files, sampleFile, officialFile, calls, writes, logs, daily };
}
function invoke(f, entry) {
  if (entry === 'buildDay') return f.C.buildDay(DAY, f.dirs);
  if (entry === 'main sampled') return f.C.main([DAY]);
  if (entry === 'main official') return f.C.main([DAY, '--bars', 'official']);
  return f.C.publishReport(f.C.census(DAY, f.dirs), f.dirs.out);
}
function errorCode(fn, expected) {
  let err;
  try { fn(); } catch (e) { err = e; }
  ok(err, 'operation refused'); eq(err.code, expected, err.message);
}
const entries = ['buildDay', 'main sampled', 'main official', 'publishReport'];
const damages = ['missing-index', 'missing-stock', 'corrupt-index', 'corrupt-stock', 'late-index', 'late-stock', 'gap-index', 'gap-stock', 'bad-jsonl', 'bad-volume-shape', 'duplicate-header', 'empty-index', 'empty-stock', 'wrong-day', 'nonstring-header', 'null-jsonl'];
for (const entry of entries) for (const damage of damages) for (const existing of [false, true]) {
  const f = fixture({ damage, existing });
  errorCode(() => invoke(f, entry), 'CENSUS_INPUT_UNAVAILABLE');
  eq(f.writes.length, 0, entry + ' refuses ' + damage + ' before write');
  eq(f.calls.filter((s) => s.startsWith('lock:')).length, 0, 'invalid evidence refused before lock');
  eq(f.files.get(f.sampleFile), existing ? EXISTING : undefined, 'sampled bytes unchanged');
  eq(f.files.get(f.officialFile), existing ? EXISTING : undefined, 'official bytes unchanged');
}
for (const entry of entries) {
  const f = fixture(); invoke(f, entry);
  eq(f.writes.length, 1, entry + ' publishes complete legitimate zero-move input');
  const written = JSON.parse(f.files.get(f.writes[0]));
  eq(written.summary.baseRate.moves2x, 0); eq(written.sources.alerts, null);
  eq(written.coverage.priceInputs.status, 'usable');
  if (entry === 'main official') {
    eq(written.coverage.priceInputs.official.lowerBound, true);
    eq(written.officialCoverage.INDEX.official, 1); eq(written.officialCoverage.INDEX.tracked, 2);
    eq(written.officialCoverage.STOCK.official, 1); eq(written.officialCoverage.STOCK.tracked, 2);
  }
  for (const variant of [{ existing: true }, { race: true }, { existing: true, lockFail: true }, { lockFail: true }]) {
    const x = fixture(variant);
    errorCode(() => invoke(x, entry), variant.lockFail ? 'FIXTURE_LOCK_FAILED' : 'CENSUS_REPORT_EXISTS');
    eq(x.writes.length, 0, 'existing/race/lock failure never writes');
    const target = entry === 'main official' ? x.officialFile : x.sampleFile;
    eq(x.files.get(target), variant.existing || variant.race ? EXISTING : undefined, 'lock failure preserves output');
  }
}
for (const damage of [undefined, ...damages]) for (const mode of ['sampled', 'official']) {
  const f = fixture({ damage, existing: true });
  f.C.main([DAY, '--bars', mode, '--no-write']);
  eq(f.writes.length, 0); eq(f.calls.filter((s) => s.startsWith('lock:')).length, 0);
  eq(f.files.get(f.sampleFile), EXISTING); eq(f.files.get(f.officialFile), EXISTING);
  const report = f.C.census(DAY, f.dirs, { bars: mode });
  ok(report.coverage.priceInputs && report.coverage.priceInputs.status, 'diagnostic readiness returned');
}
{
  const f = fixture();
  errorCode(() => f.C.publishReport({ day: DAY, bars: 'sampled', coverage: {} }, f.dirs.out), 'CENSUS_INPUT_UNAVAILABLE');
  eq(f.writes.length, 0, 'legacy report without readiness rejected');
  eq(f.calls.length, 0, 'legacy report rejected without any filesystem access');
}
for (const damage of damages) for (const existing of [false, true]) {
  const f = fixture({ damage, existing }); const d = f.daily();
  eq(d.proc.exitCode, 1, 'daily invalid publication exits 1');
  eq(f.writes.filter((s) => s.includes('capture-census')).length, 0, 'daily both writer sites guarded');
  eq(f.files.get(f.sampleFile), existing ? EXISTING : undefined);
  eq(f.files.get(f.officialFile), existing ? EXISTING : undefined);
  ok(f.logs.some((s) => s.startsWith('ERR 1 sampled census')), 'sampled error visible');
  ok(f.logs.some((s) => s.startsWith('ERR 2b official census')), 'official error visible');
  ok(f.logs.some((s) => s.includes('CENSUS_NOT_PUBLISHED')), 'outcome dependency error visible');
  eq(f.calls.filter((s) => ['fill-compute', 'append-rows', 'fill-outcome', 'fill-write'].includes(s)).length, 0, 'no fill/outcome mutations');
  ok(f.writes.some((s) => s.endsWith('eval-latest.json')), 'independent evaluation continues');
  ok(f.calls.some((s) => s.includes('eval-history.jsonl')), 'evaluation history continues');
}
for (const variant of [{ existing: true }, { race: true }, { lockFail: true }, { badOfficial: true }]) {
  const f = fixture(variant); const d = f.daily();
  eq(d.proc.exitCode, 1); eq(f.calls.includes('fill-compute'), false); eq(f.calls.includes('fill-write'), false);
  ok(f.writes.some((s) => s.endsWith('eval-latest.json')));
  if (variant.badOfficial) {
    ok(f.files.has(f.sampleFile), 'sound sampled report still publishes independently');
    eq(f.files.has(f.officialFile), false, 'unavailable official report blocked');
    ok(f.logs.some((s) => s.startsWith('OK  1 sampled census')));
    ok(f.logs.some((s) => s.startsWith('ERR 2b official census')));
  }
}
for (const officialPresent of [false, true]) {
  const f = fixture({ officialPresent }); const d = f.daily();
  eq(d.proc.exitCode, undefined, 'healthy daily succeeds');
  ok(f.files.has(f.sampleFile)); eq(f.files.has(f.officialFile), officialPresent);
  ok(f.calls.includes('fill-compute')); ok(f.calls.includes('fill-outcome')); ok(f.calls.includes('fill-write'));
  ok(f.writes.some((s) => s.endsWith('eval-latest.json')));
}
{
  const f = fixture({ damage: 'missing-stock' }); const d = f.daily(false);
  eq(d.proc.exitCode, undefined, 'imported runner leaves host status untouched');
  ok(d.result.steps.some((s) => !s.ok)); eq(d.result.fill, null); ok(d.result.ev);
}
console.log('census-publication-wiring: ' + checks + ' checks passed');
