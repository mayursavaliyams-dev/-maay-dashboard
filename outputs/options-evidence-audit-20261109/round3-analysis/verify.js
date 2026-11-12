'use strict';
// Independent offline reconstruction in JavaScript. No application imports or network calls.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const HERE = __dirname;
const ROOT = path.resolve(HERE, '../../..');
const result = JSON.parse(fs.readFileSync(path.join(HERE, 'result.json'), 'utf8'));
let checks = 0;
function eq(actual, expected, label) {
  checks++;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(label);
}
function sha(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function csv(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { if (quoted && text[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
    else if (c === ',' && !quoted) { row.push(cell); cell = ''; }
    else if (c === '\n' && !quoted) { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const header = rows.shift();
  return rows.map(r => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}
function holdCounts(mask, n) {
  const prefix = [0];
  for (const x of mask) prefix.push(prefix[prefix.length - 1] + (x ? 0 : 1));
  let full = 0, entry = 0;
  for (let i = 0; i < mask.length - n; i++) {
    if (mask[i]) entry++;
    if (prefix[i + n + 1] === prefix[i]) full++;
  }
  return { full, entry, all: mask.length - n };
}
for (const missing of [[], [0], [374], [100], [0, 100, 101, 374]]) {
  const mask = Array.from({ length: 375 }, (_, i) => !missing.includes(i));
  for (const n of [9, 18]) {
    const slow = mask.slice(0, -n).reduce((sum, _, i) => sum + (mask.slice(i, i + n + 1).every(Boolean) ? 1 : 0), 0);
    eq(holdCounts(mask, n).full, slow, 'Synthetic hole and endpoint fixture');
  }
}
const start = Date.parse('2026-10-06T09:15:00+05:30') / 1000;
const strikeMasks = new Map(), multiplicity = new Map();
let total = 0, regular = 0, post = 0;
for (const item of result.q7.offsetFiles) {
  const x = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(ROOT, item.path))).toString());
  eq(x.request.offset, item.offset, 'Offset identity');
  eq(x.request.type, 'CE', 'Option side');
  eq(x.expiryIdentity, 'ROLLING_MONTH_NEAREST_NOT_EXACT_EXPIRY', 'No exact expiry claim');
  let count = 0;
  x.t.forEach((t, i) => {
    total++;
    if (t >= start && t < start + 375 * 60 && (t - start) % 60 === 0) {
      regular++; count++;
      if (!strikeMasks.has(x.strike[i])) strikeMasks.set(x.strike[i], Array(375).fill(false));
      strikeMasks.get(x.strike[i])[(t - start) / 60] = true;
      const key = `${x.strike[i]}|${t}`;
      multiplicity.set(key, (multiplicity.get(key) || 0) + 1);
    } else if (t >= start + 375 * 60 && t <= start + 384 * 60) post++;
  });
  eq(count, item.regularRows, 'Per-offset regular count');
}
eq(total, result.q7.rawRows, 'Raw cache rows');
eq(regular, result.q7.regularRows, 'Regular cache rows');
eq(post, 70, 'Post-session labels');
eq(multiplicity.size, result.q7.distinctStrikeMinutePairs, 'Unique strike-minute count');
eq([...multiplicity.values()].filter(x => x > 1).length, 0, 'No join collision');
eq([...strikeMasks.keys()].sort((a,b) => a-b), result.q7.coverageTable.map(r => r.strike), 'All returned strikes');
for (const row of result.q7.coverageTable) {
  const mask = strikeMasks.get(row.strike);
  eq(mask.filter(Boolean).length, row.minutesPresent, 'Per-strike regular count');
  for (const n of [9, 18]) {
    const x = holdCounts(mask, n);
    eq(x.full, row[`full${n}`], 'Prefix-sum full-hold count');
    eq(x.entry, row[`entryPresentStarts${n}`], 'Entry-present denominator');
    eq(x.all, row[`allGridStarts${n}`], 'All-grid denominator');
  }
}
for (const n of [9, 18]) {
  const counts = [...strikeMasks.values()].map(mask => holdCounts(mask, n));
  const full = counts.reduce((s,c) => s+c.full,0), all = counts.reduce((s,c) => s+c.all,0), entry = counts.reduce((s,c) => s+c.entry,0);
  eq(full, result.q7.pooledHolds[n].full, 'Pooled full count');
  eq(all, result.q7.pooledHolds[n].allGridStarts, 'Pooled all-grid denominator');
  eq(entry, result.q7.pooledHolds[n].entryPresentStarts, 'Pooled entry-present denominator');
}
const replay = JSON.parse(fs.readFileSync(path.join(ROOT, 'outputs/stock-weekly-reports/2026-11-08T16-17-22-287Z-22532/replay.json'), 'utf8'));
const signals = replay.signals;
const candidates = csv(fs.readFileSync(path.join(ROOT, 'outputs/options-evidence-audit-20261109/run-001/signals.csv'), 'utf8')).filter(x => x.kind === 'SUPERTREND_EMA');
const byId = new Map(candidates.map(r => [r.signalId, r]));
const days = new Map();
let pre = 0, exact = 0;
for (const signal of signals) {
  eq(Date.parse(signal.decisionAt), signal.decisionMs, 'Decision timestamp and milliseconds agree');
  eq(signal.kind, 'SUPERTREND_EMA', 'Signal family');
  const c = byId.get(signal.signalId);
  for (const key of ['symbol', 'day', 'direction', 'decisionAt']) eq(c[key], signal[key], 'Candidate/raw identity join');
  const local = new Date(signal.decisionMs + 330 * 60 * 1000);
  const ms = ((local.getUTCHours() * 60 + local.getUTCMinutes()) * 60 + local.getUTCSeconds()) * 1000 + local.getUTCMilliseconds();
  const before = ms < 14 * 60 * 60 * 1000;
  pre += Number(before); exact += Number(ms === 14 * 60 * 60 * 1000);
  if (!days.has(signal.day)) days.set(signal.day, { n:0, pre:0, symbols:new Set() });
  const d = days.get(signal.day); d.n++; d.pre += Number(before); d.symbols.add(signal.symbol);
}
eq(signals.length, result.q9.rawSignals, 'Raw signal total');
eq(new Set(signals.map(s => s.signalId)).size, result.q9.uniqueSignalIds, 'Unique signal IDs');
eq(new Set(signals.map(s => s.symbol)).size, result.q9.uniqueSymbols, 'Unique symbols');
eq(pre, result.q9.before1400, 'Decision time cutoff');
eq(exact, 0, 'No decisions exactly at cutoff');
eq(signals.length - pre, result.q9.atOrAfter1400, 'After-cutoff complement');
for (const row of result.q9.days) {
  const d = days.get(row.day);
  eq([d.n, d.pre, d.symbols.size], [row.signals, row.before1400, row.uniqueSymbols], 'Day counts');
}
const mapped = candidates.filter(x => x.logicalKey);
eq(mapped.length, result.q9.candidateMapping.mappedSignalRows, 'Mapped candidate rows');
eq(candidates.length - mapped.length, result.q9.candidateMapping.unmappedSignalRows, 'Unmapped candidate rows');
eq(new Set(mapped.map(x => x.logicalKey)).size, result.q9.candidateMapping.distinctLogicalTuples, 'Diagnostic tuples');
const forbidden = new Set(['expiry','expirydate','strike','strikeprice','securityid','instrumentkey','logicalkey']);
function contractFields(x) {
  if (!x || typeof x !== 'object') return [];
  return Object.entries(x).flatMap(([k,v]) => [...(forbidden.has(k.toLowerCase()) ? [k] : []), ...contractFields(v)]);
}
eq(signals.flatMap(contractFields), [], 'Raw signals have no exact option identity fields');
eq(result.q9.uniqueOptionContractsNamedByRawSignals, null, 'Undefined contract count is not zero');
eq(result.q8.bars, null, 'Unrun retrieval is not zero bars');
for (const [relative, expected] of Object.entries(result.sourceHashes)) eq(sha(path.join(ROOT, relative)), expected, 'Input source hash unchanged');
const report = { status:'PASS', checksPassed:checks, verifiedAt:new Date().toISOString(), sourceHashChecks:Object.keys(result.sourceHashes).length,
  providerRequests:0, methodology:'Independent JavaScript timestamp masks and prefix sums; raw replay millisecond cross-check and independent CSV parsing.',
  scope:'Verifies held-cache counts and signal counts only. Does not certify expiry identity, fills, P&L or fresh provider availability.',
  artifactHashes:Object.fromEntries(['analyze.py','result.json','REPORT.md','q7-coverage.csv','q9-by-day.csv','verify.js'].map(n => [n,sha(path.join(HERE,n))])) };
fs.writeFileSync(path.join(HERE,'verification.json'), JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
