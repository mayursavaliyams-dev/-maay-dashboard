/* Independent offline verifier: contiguous-run bitmap arithmetic, not Python's
 * repeated window-membership method. Uses Node built-ins only; no bot/network. */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const assert = require('assert/strict');
const here = __dirname;
const root = path.resolve(here, '../../..');
const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const sha = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const manifestPath = path.join(here, 'selection-manifest.json');
const manifest = read(manifestPath);
const result = read(path.join(here, 'result.json'));
assert.equal(sha(manifestPath), result.manifestSha256);
assert.deepEqual(manifest.selected.map(s => [s.symbol, s.date]), [
  ['360ONE', '2026-10-07'], ['ABB', '2026-10-08'],
  ['ABCAPITAL', '2026-10-09'], ['ADANIENSOL', '2026-10-12']]);
// Reconstruct the selection from the stored filename-only inventory, not current
// changing directory state. The original freeze records the audit-time inventory.
let after = '2026-10-06';
const chosen = [];
for (const item of manifest.inventoryByFilenameOnly) {
  const candidate = item.dates.find(d => !d.missingOffsets.length && d.weekday < 5 && d.date > after);
  if (candidate) {
    chosen.push([item.symbol, candidate.date]); after = candidate.date;
    if (chosen.length === 4) break;
  }
}
assert.deepEqual(chosen, manifest.selected.map(s => [s.symbol, s.date]));
assert.equal(manifest.inventoryByFilenameOnly.length, 148);
assert.equal(manifest.inventoryByFilenameOnly.filter(s => s.dates.some(d => !d.missingOffsets.length)).length, 146);

let files = 0, rowsChecked = 0, aggregateChecks = 0, totalDuplicateKeys = 0;
let totalDuplicateExtraRows = 0, totalConflictingKeys = 0;
const allRows = [], summaries = [], emptyFiles = [], checkedHashes = {};
const payloadFields = ['o','h','l','c','v','oi','iv','spot'];
function aggregate(rows) {
  const a = {distinctObservedStrikeCases: rows.length,
    presentLabels: rows.reduce((n,r) => n+r.minutesPresent, 0), possibleLabels: rows.length*375};
  a.labelCoveragePct = a.presentLabels/a.possibleLabels*100;
  for (const h of [9,18]) {
    const full = rows.reduce((n,r) => n+r[`full${h}`], 0);
    const allGridStarts = rows.reduce((n,r) => n+r[`allGridStarts${h}`], 0);
    const entryPresentStarts = rows.reduce((n,r) => n+r[`entryPresentStarts${h}`], 0);
    a[h] = {full, allGridStarts, allGridCoveragePct: full/allGridStarts*100,
      entryPresentStarts, conditionalCoveragePct: full/entryPresentStarts*100};
  }
  return a;
}
function compare(actual, expected, label) {
  for (const [k,v] of Object.entries(actual)) {
    if (v && typeof v === 'object') compare(v, expected[k], `${label}.${k}`);
    else if (typeof v === 'number') assert.ok(Math.abs(v-expected[k]) < 1e-9, `${label}.${k}: ${v} != ${expected[k]}`);
    else assert.deepEqual(v, expected[k], `${label}.${k}`);
    aggregateChecks++;
  }
}
for (const selected of manifest.selected) {
  const observed = result.cases.find(c => c.symbol === selected.symbol && c.date === selected.date);
  const start = Date.parse(selected.date + 'T09:15:00+05:30')/1000;
  const strikes = new Map(), pairObservations = new Map(), statusCounts = {};
  let excluded = 0, regular = 0;
  const sources = Object.entries(selected.files);
  assert.deepEqual(sources.map(([k]) => Number(k)).sort((a,b) => a-b), [-3,-2,-1,0,1,2,3]);
  for (const [offset,relative] of sources) {
    const p = path.join(root,relative);
    assert.equal(sha(p), selected.sourceHashesBeforeParsing[relative]);
    checkedHashes[relative] = sha(p); files++;
    const x = JSON.parse(zlib.gunzipSync(fs.readFileSync(p)).toString('utf8'));
    const s = observed.sources.find(s => s.path === relative);
    assert.deepEqual(x.request, s.request);
    assert.equal(x.request.symbol, selected.symbol);
    assert.equal(x.request.type, 'CE');
    assert.equal(x.request.from, selected.date);
    assert.equal(x.request.to, selected.date);
    assert.equal(x.request.offset, Number(offset));
    assert.equal(x.expiryIdentity, 'ROLLING_MONTH_NEAREST_NOT_EXACT_EXPIRY');
    assert.equal(x.timestampUnit, 'seconds');
    assert.equal(x.interval, 1);
    assert.equal(x.fetchedAt, s.fetchedAt);
    assert.equal(x.status, s.status);
    assert.equal(x.t.length, x.strike.length);
    statusCounts[x.status] = (statusCounts[x.status] || 0) + 1;
    if (x.status === 'EMPTY') emptyFiles.push({symbol:selected.symbol,date:selected.date,offset:Number(offset),path:relative,fetchedAt:x.fetchedAt});
    let fileRegular = 0, fileExcluded = 0;
    x.t.forEach((t,i) => {
      const strike = x.strike[i];
      assert.ok(Number.isInteger(t) && Number.isFinite(strike) && strike > 0);
      const index = (t-start)/60;
      if (!Number.isInteger(index) || index < 0 || index >= 375) {
        assert.ok(t >= start + 375*60 && t < start+24*3600, 'Unexpected non-postsession exclusion');
        excluded++; fileExcluded++; return;
      }
      regular++; fileRegular++;
      if (!strikes.has(strike)) strikes.set(strike, Array(375).fill(false));
      strikes.get(strike)[index] = true;
      const key = `${strike}@${t}`;
      if (!pairObservations.has(key)) pairObservations.set(key, []);
      pairObservations.get(key).push(payloadFields.map(k => x[k]?.[i] ?? null));
    });
    assert.equal(fileRegular, s.regularRows);
    assert.equal(fileExcluded, s.excludedRows.atOrAfter1530 || 0);
  }
  assert.deepEqual(statusCounts, observed.statusCounts);
  assert.equal(regular, observed.regularRows);
  assert.equal(excluded, observed.excludedRows.atOrAfter1530);
  assert.equal(observed.invalidRows, 0);
  assert.deepEqual(observed.invalidFiles, []);
  assert.deepEqual(observed.missingFiles, []);
  let dup = 0, extra = 0, conflict = 0;
  for (const values of pairObservations.values()) if (values.length > 1) {
    dup++; extra += values.length - 1;
    if (new Set(values.map(v => JSON.stringify(v))).size > 1) conflict++;
  }
  assert.equal(dup,observed.duplicateKeys);
  assert.equal(extra,observed.duplicateExtraRows);
  assert.equal(conflict,observed.conflictingKeys);
  totalDuplicateKeys += dup; totalDuplicateExtraRows += extra; totalConflictingKeys += conflict;
  const rows = [];
  for (const [strike,bits] of [...strikes].sort((a,b) => a[0]-b[0])) {
    const runs = []; let length = 0;
    for (const bit of [...bits,false]) {
      if (bit) length++;
      else if (length) { runs.push(length); length=0; }
    }
    const row = {symbol:selected.symbol,date:selected.date,strike,
      minutesPresent:bits.filter(Boolean).length,gridMinutes:375};
    row.coveragePct = row.minutesPresent/375*100;
    for (const h of [9,18]) {
      row[`full${h}`] = runs.reduce((sum,len) => sum+Math.max(0,len-h),0);
      row[`allGridStarts${h}`] = 375-h;
      row[`entryPresentStarts${h}`] = bits.slice(0,375-h).filter(Boolean).length;
      row[`allGridCoveragePct${h}`] = row[`full${h}`]/(375-h)*100;
      row[`conditionalCoveragePct${h}`] = row[`full${h}`]/row[`entryPresentStarts${h}`]*100;
    }
    compare(row, observed.strikeTable.find(r => r.strike === strike), `${selected.symbol}.${strike}`);
    rowsChecked++; rows.push(row);
  }
  assert.equal(rows.length,observed.strikeTable.length);
  compare(aggregate(rows),observed.aggregate,selected.symbol);
  allRows.push(...rows);
  summaries.push({symbol:selected.symbol,date:selected.date,aggregate:aggregate(rows),statusCounts,excludedRows:excluded});
}
compare(aggregate(allRows),result.pooled,'pooled');
assert.equal(totalDuplicateKeys,result.duplicateKeys);
assert.equal(totalDuplicateExtraRows,result.duplicateExtraRows);
assert.equal(totalConflictingKeys,result.conflictingKeys);
assert.equal(files,28);
assert.equal(rowsChecked,30);
const verification = {status:'PASS',verifiedAtUTC:new Date().toISOString(),
  method:'Independent Node built-ins verifier; exact strike/timestamp bitmaps and maximal contiguous-run counts; no Python analysis imports.',
  manifestSha256:sha(manifestPath),filesChecked:files,strikeRowsChecked:rowsChecked,
  recursiveFieldChecks:aggregateChecks,sourceHashes:checkedHashes,emptyFiles,
  duplicateKeys:totalDuplicateKeys,duplicateExtraRows:totalDuplicateExtraRows,conflictingKeys:totalConflictingKeys,
  cases:summaries,pooled:aggregate(allRows),
  artifactHashes:Object.fromEntries(['freeze_selection.py','analyze.py','verify.js','result.json','REPORT.md','strike-coverage.csv','source-files.csv','duplicates.json'].map(n => [n,sha(path.join(here,n))]))};
fs.writeFileSync(path.join(here,'verification.json'),JSON.stringify(verification,null,2)+'\n');
console.log(JSON.stringify({status:verification.status,filesChecked:files,strikeRowsChecked:rowsChecked,recursiveFieldChecks:aggregateChecks,emptyFiles,pooled:verification.pooled}));
