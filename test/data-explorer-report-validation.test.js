'use strict';
// @test:unit @test:regression
// Isolated report fixtures only. No broker, service boot, network or production write.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { readJsonSync } = require('../safe-write');
const source = fs.readFileSync(path.join(__dirname, '..', 'data-explorer-mount.js'), 'utf8');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'data-explorer-report-test-'));
const reports = path.join(ROOT, 'reports', 's3');
fs.mkdirSync(reports, { recursive: true });
const fileOf = kind => path.join(reports, (kind === 'lake' ? 'data-lake-quality-' : 'd1-discovery-') + '2099-01-01.json');
let assertions = 0;
const eq = (a, b, msg) => { assertions++; assert.strictEqual(a, b, msg); };
const same = (a, b, msg) => { assertions++; assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b, msg); };
const moduleObject = { exports: {} };
const dependencies = { fs, path, './big-move-facts': {}, './safe-write': { readJsonSync } };
const req = name => { if (!Object.prototype.hasOwnProperty.call(dependencies, name)) throw Error('Unexpected dependency: ' + name); return dependencies[name]; };
vm.runInNewContext('(function(require,module,exports,__dirname){' + source + '\n})', { Date })(req, moduleObject, moduleObject.exports, ROOT);
const api = moduleObject.exports;
const read = kind => kind === 'lake' ? api.lakeCoverage() : api.discoveryD1();
const write = (kind, data) => fs.writeFileSync(fileOf(kind), JSON.stringify(data));
const lake = () => ({ ok: true, stale: false, years: [2026], datasets: [{ id: 'fo', label: 'F&O', layer: 'raw', rows: null, lastUpdate: null, coverage: { 2026: { days: 1, expected: 2, pct: 50 }, 2025: null }, gaps: [] }] });
const d1 = () => ({ ok: true, runDate: null, rows: [{ feature: 'expiry_week', featureNo: 'F28', bucket: 'yes', label: 'OPT2X_PE', status: 'CONFIRMED', liftConfirm: 3, direction: '-', years: [{ year: 2026, n: 0, hits: 0, lift: null, ci: [null, null] }] }] });
async function rejects(kind, value, field) {
  write(kind, value);
  const result = await read(kind);
  eq(result.ok, false, kind + ': malformed report must not succeed');
  eq(result.error, 'BAD_REPORT_SHAPE', kind + ': schema error');
  eq(result.field, field, kind + ': field diagnosis');
}
async function run() {
  eq((await read('lake')).error, 'NO_LAKE_REPORT', 'missing lake report stays explicit');
  eq((await read('d1')).error, 'NO_D1_REPORT', 'missing D1 report stays explicit');
  for (const kind of ['lake', 'd1']) {
    for (const value of [null, [], 4, 'report']) await rejects(kind, value, 'report');
    for (const value of [{}, { ok: 'false' }, { ok: 1 }]) await rejects(kind, value, 'ok');
    write(kind, { ok: false });
    eq((await read(kind)).error, 'S3_REPORT_SAYS_FAIL', kind + ': producer failure honored');
    fs.writeFileSync(fileOf(kind), '{broken');
    eq((await read(kind)).error, 'BAD_JSON', kind + ': syntax error');
    const backup = fileOf(kind) + '.bak';
    const valid = kind === 'lake' ? lake() : d1();
    fs.writeFileSync(backup, JSON.stringify(valid));
    eq((await read(kind)).error, 'BAD_JSON', kind + ': older backup must not impersonate latest');
    eq(fs.readFileSync(fileOf(kind), 'utf8'), '{broken', kind + ': latest file is never rewritten');
    eq(fs.readFileSync(backup, 'utf8'), JSON.stringify(valid), kind + ': backup is unchanged');
    write(kind, valid);
    eq((await read(kind)).ok, true, kind + ': valid primary wins over backup');
    const stale = { ...valid, stale: 'false' };
    await rejects(kind, stale, 'stale');
    await rejects(kind, { ...valid, staleWhy: {} }, 'staleWhy');
  }
  for (const [value, field] of [
    [{ ok: true }, 'years'],
    [{ ...lake(), years: {} }, 'years'],
    [{ ...lake(), years: ['2026'] }, 'years'],
    [{ ...lake(), datasets: {} }, 'datasets'],
    [{ ...lake(), datasets: [null] }, 'datasets[0]'],
    [{ ...lake(), datasets: [{}] }, 'datasets[0].id'],
  ]) await rejects('lake', value, field);
  for (const [key, value] of [['label', ''], ['layer', null], ['rows', '2'], ['lastUpdate', {}], ['gaps', {}], ['gaps', [null]], ['coverage', []], ['coverage', { 2026: [] }], ['coverage', { 2026: { pct: '50' } }]]) {
    const report = lake(); report.datasets[0][key] = value;
    const field = key === 'coverage' && !Array.isArray(value) ? (Array.isArray(value[2026]) ? 'coverage.2026' : 'coverage.2026.pct') : key;
    await rejects('lake', report, 'datasets[0].' + field);
  }
  const extensionLake = { ...lake(), protocol: { futureExtension: true } }; write('lake', extensionLake);
  eq((await read('lake')).ok, true, 'D1-only metadata does not constrain unrelated lake extensions');
  const goodLake = lake(); write('lake', goodLake);
  const lc = await read('lake');
  eq(lc.ok, true, 'valid lake accepted');
  same(lc.years, goodLake.years, 'years preserved');
  same(lc.datasets, goodLake.datasets, 'valid nullable lake evidence preserved');
  const nullableLake = lake(); nullableLake.datasets[0].gaps = null; nullableLake.datasets[0].coverage = null;
  write('lake', nullableLake); const nullableLc = await read('lake');
  eq(nullableLc.ok, true, 'nullable optional lake collections accepted');
  same(nullableLc.datasets[0].coverage, {}, 'null coverage keeps legacy empty projection');
  same(nullableLc.datasets[0].gaps, [], 'null gaps keep legacy empty projection');
  for (const [value, field] of [
    [{ ok: true }, 'rows'], [{ ...d1(), rows: {} }, 'rows'], [{ ...d1(), rows: [null] }, 'rows[0]'],
    [{ ...d1(), rows: [{}] }, 'rows[0].feature'], [{ ...d1(), protocol: [] }, 'protocol']
  ]) await rejects('d1', value, field);
  for (const [key, value] of [
    ['feature', ''], ['bucket', {}], ['label', null], ['featureNo', 28], ['status', false],
    ['n', '5'], ['baseRate', '0.1'], ['liftDiscovery', '2'], ['nConfirm', '9'],
    ['liftConfirm', '3'], ['liftConfirm', null], ['liftConfirmCi', [1]], ['liftConfirmCi', [1, '3']],
    ['liftDiscoveryCi', {}], ['bhSignificant', 'true'], ['inConfirmList', 1], ['years', {}],
    ['years', [null]], ['years', [{ year: '2026' }]], ['years', [{ year: 2026, hits: '1' }]],
    ['years', [{ year: 2026, ci: [1] }]]
  ]) {
    const report = d1(); report.rows[0][key] = value;
    const field = key === 'years' && Array.isArray(value) ? ('years[0]' + (value[0] && typeof value[0].year === 'number' ? (value[0].hits ? '.hits' : '.ci') : '')) : key;
    await rejects('d1', report, 'rows[0].' + field);
  }
  const missingLift = d1(); delete missingLift.rows[0].liftConfirm;
  await rejects('d1', missingLift, 'rows[0].liftConfirm');
  const zeroD1 = d1(); Object.assign(zeroD1.rows[0], { liftConfirm: 0, n: 0, baseRate: 0, nConfirm: 0 });
  write('d1', zeroD1); const zd = await read('d1');
  eq(zd.ok, true, 'valid zero statistics accepted'); same(zd.rows, zeroD1.rows, 'zero values preserved');
  // JSON syntax permits overflowing numeric literals, which JSON.parse turns into Infinity.
  fs.writeFileSync(fileOf('d1'), JSON.stringify(d1()).replace('"liftConfirm":3', '"liftConfirm":1e400'));
  eq((await read('d1')).error, 'BAD_REPORT_SHAPE', 'overflowing JSON statistics rejected');
  const goodD1 = d1(); write('d1', goodD1); const d = await read('d1');
  eq(d.ok, true, 'minimal valid D1 accepted'); same(d.rows, goodD1.rows, 'valid D1 evidence preserved');
  const nullableD1 = d1(); Object.assign(nullableD1.rows[0], { status: 'NOT_SIGNIFICANT', use: null, liftConfirm: null, liftConfirmCi: null, years: null, n: null, baseRate: null, bhSignificant: null });
  write('d1', nullableD1); const nd = await read('d1');
  eq(nd.ok, true, 'legitimate nullable unconfirmed D1 accepted'); same(nd.rows, nullableD1.rows, 'nulls are not coerced to zero');
  write('d1', goodD1); let body; const res = { status() { return this; }, json(value) { body = value; return this; } };
  await api.discoveryD1Cell({ query: { feature: 'expiry_week', bucket: 'yes', label: 'OPT2X_PE' } }, res);
  eq(body.ok, true, 'valid cell lookup succeeds'); same(body.years, goodD1.rows[0].years, 'nullable year confidence interval preserved');
  write('d1', { ok: true, rows: {} });
  await api.discoveryD1Cell({ query: { feature: 'expiry_week' } }, res);
  eq(body.error, 'BAD_REPORT_SHAPE', 'malformed report does not throw in cell lookup');
  eq((await api.bigMoveWatch()).error, 'BAD_REPORT_SHAPE', 'malformed report stops before score/dependency work');
  write('lake', { ok: true, years: [], datasets: [] });
  eq((await read('lake')).ok, true, 'valid empty lake report accepted');
  write('d1', { ok: true, rows: [] });
  eq((await read('d1')).ok, true, 'valid empty D1 report accepted');
  console.log(assertions + ' assertions passed');
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  // Only remove this test's newly created temporary directory.
  if (!ROOT.startsWith(path.join(os.tmpdir(), 'data-explorer-report-test-'))) throw Error('Unexpected fixture path');
  fs.rmSync(ROOT, { recursive: true, force: true });
});
