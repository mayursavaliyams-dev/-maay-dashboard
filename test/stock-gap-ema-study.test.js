'use strict';
// Synthetic adapter/CLI + disposable evidence verification only. main() and the
// actual five-session study are never executed; no network/production writes.
const assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { parseArgs, verify, matchFrozenManifest, assembleView, DAYS } = require('../tools/stock-gap-ema-study');
const { renderReport } = require('../tools/stock-gap-ema-report');
let n = 0;
const check = (v, label) => { n++; assert.ok(v, label); };
const equal = (a, b, label) => { n++; assert.deepStrictEqual(a, b, label); };
const fail = (fn, pattern, label) => { n++; assert.throws(fn, pattern, label); };
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-gap-study-'));
const root = path.join(fixture, 'project with spaces');
function fakeArm(id) {
  return { id, counts: { MATCHED: 3, CANDIDATE_ONLY: 2, BASELINE_ONLY: 4, NEITHER: 5, INELIGIBLE: 6 },
    lead: { earlier: 1, equal: 1, later: 1, medianMinutes: -3 },
    markouts: { 9: { measured: 4, meanDirectionalPct: .25 }, 18: { measured: 2, meanDirectionalPct: -.4 } },
    paired: { 18: { measured: 1, meanCandidatePct: .3, meanBaselinePct: -.2 } } };
}
try {
  fs.mkdirSync(root);
  equal(parseArgs(['--project-root', root]), { projectRoot: root }, 'explicit root preserves spaces');
  equal(parseArgs([]).projectRoot, path.resolve(__dirname, '..'), 'default root is owning checkout');
  for (const args of [
    ['--project-root'], ['--root', root], ['--project-root', '--from'], ['--project-root', ''],
    ['--project-root', root, '--project-root', root], ['--from', '2026-11-02'], ['--latest', '5'],
    ['--out', root], ['--threshold', '1'], ['--fast', '5'], ['extra']
  ]) fail(() => parseArgs(args), /frozen|Only --project-root/, 'unapproved CLI mutation rejected: ' + args.join(' '));
  equal(DAYS, ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'], 'study sessions frozen');
  const original = Buffer.from('immutable synthetic input'), input = path.join(root, 'held.json');
  fs.writeFileSync(input, original);
  const manifest = [{ path: 'held.json', sha256: hash(original) }, { path: 'missing.json', sha256: null }];
  equal(verify(root, manifest), undefined, 'matching and explicitly absent evidence accepted');
  equal(fs.readFileSync(input), original, 'verification never edits evidence');
  fs.writeFileSync(input, 'mutated synthetic input');
  fail(() => verify(root, manifest), /EVIDENCE_CHANGED.*held\.json/, 'changed input rejected');
  fs.writeFileSync(input, original);
  fs.writeFileSync(path.join(root, 'missing.json'), '{}');
  fail(() => verify(root, manifest), /EVIDENCE_CHANGED.*missing\.json/, 'newly appeared formerly missing input rejected');
  fail(() => verify(root, [{ path: 'never-present.json', sha256: hash('{}') }]), /EVIDENCE_CHANGED/, 'disappeared required input rejected');
  for (const file of ['..', path.join('..', 'outside.json'), path.join(fixture, 'outside.json'), '', '.']) {
    fail(() => verify(root, [{ path: file, sha256: null }]), /path|Evidence|EISDIR/i, 'invalid/outside evidence path rejected: ' + file);
  }
  for (const malformed of [null, {}, [null], [{ path: 'held.json' }], [{ path: 'held.json', sha256: 'bad' }]]) fail(() => verify(root, malformed), /manifest/i, 'malformed evidence refused');
  const frozen = [{ path: 'data/fo-eligibility/2026-11-02.json', sha256: hash('snapshot') }, { path: 'data/ema-scanner/warm/AAA.json', sha256: hash('candles') }, { path: 'data/ema-scanner/warm/BBB.json', sha256: null }];
  const frozenBefore = JSON.stringify(frozen);
  equal(matchFrozenManifest(frozen, [...frozen].reverse().map(m => ({ ...m, bytes: 99 }))), undefined, 'frozen equality is independent of record order and byte metadata');
  equal(matchFrozenManifest(frozen, frozen.map(m => ({ ...m, path: m.path.replace(/\//g, '\\') }))), undefined, 'Windows slash spelling normalized');
  equal(JSON.stringify(frozen), frozenBefore, 'frozen manifest matching does not mutate input');
  fail(() => matchFrozenManifest(frozen, frozen.slice(1)), /CURRENT_INPUTS_DIFFER_FROM_FROZEN_BASELINE/, 'omitted input refused');
  fail(() => matchFrozenManifest(frozen, [...frozen, { path: 'data/ema-scanner/warm/NEW.json', sha256: hash('new') }]), /CURRENT_INPUTS_DIFFER_FROM_FROZEN_BASELINE/, 'newly consumed input refused');
  fail(() => matchFrozenManifest(frozen, frozen.map((m, i) => i === 0 ? { ...m, sha256: hash('changed') } : m)), /CURRENT_INPUTS_DIFFER_FROM_FROZEN_BASELINE/, 'changed current hash refused');
  fail(() => matchFrozenManifest(frozen, frozen.map((m, i) => i === 2 ? { ...m, sha256: hash('appeared') } : m)), /CURRENT_INPUTS_DIFFER_FROM_FROZEN_BASELINE/, 'formerly missing input cannot silently appear');
  fail(() => matchFrozenManifest(frozen, frozen.map((m, i) => i === 0 ? { ...m, sha256: null } : m)), /CURRENT_INPUTS_DIFFER_FROM_FROZEN_BASELINE/, 'required frozen input cannot silently disappear');
  fail(() => matchFrozenManifest([...frozen, frozen[0]], frozen), /Duplicate/, 'duplicate expected paths refused');
  fail(() => matchFrozenManifest(frozen, [...frozen, { ...frozen[0], path: frozen[0].path.replace(/\//g, '\\') }]), /Duplicate/, 'slash-normalized current duplicate refused');
  for (const malformed of [null, [], [null], [{ path: '', sha256: null }], [{ path: 'data/file', sha256: 'invalid' }]]) fail(() => matchFrozenManifest(frozen, malformed), /manifest/i, 'malformed current frozen manifest refused');
  const result = { arms: [fakeArm('EMA9_21'), fakeArm('EMA5_13')], cohorts: [
    { comparisons: { EMA9_21: { baselineSignalId: 'same-baseline' }, EMA5_13: { baselineSignalId: 'same-baseline' } }, waitReasons: { NO_GAP: 2 } },
    { comparisons: { EMA9_21: { baselineSignalId: 'other-baseline' }, EMA5_13: { baselineSignalId: null } }, waitReasons: { NO_GAP: 3, UNKNOWN_ELIGIBILITY: 1 } }
  ] };
  while (result.cohorts.length < 20) result.cohorts.push({ comparisons: {}, waitReasons: {} });
  const meta = { finishedAt: '2026-11-09T00:00:00Z', symbols: { AAA: {}, BBB: {} }, manifest: [{ path: 'held.json', sha256: hash(original) }],
    inputDiagnostics: { membership: [
      { day: '2026-11-02', fetchedAt: '2026-11-02T09:00:00+05:30' },
      { day: '2026-11-03', fetchedAt: '2026-11-03T09:18:05+05:30' },
      { day: '2026-11-04', fetchedAt: '2026-11-04T09:18:06+05:30' },
      { day: '2026-11-05', fetchedAt: null },
      { day: '2026-11-06', fetchedAt: '2026-11-06T10:00:00+05:30' }
    ] }, referenceDiagnostics: { missingRows: 2, status: 'PARTIAL', days: [{ day: '2026-11-02', status: 'COMPLETE' }] } };
  const before = JSON.stringify({ result, meta }), view = assembleView(result, meta);
  equal(JSON.stringify({ result, meta }), before, 'adapter does not mutate evidence');
  equal(view.days, DAYS, 'adapter retains frozen five days');
  equal(view.baseline.signals, 2, 'baseline IDs deduplicated across both arms');
  equal(view.arms[0].candidateCount, 5, 'matched plus candidate-only count');
  equal(view.arms[0].matchedBaselineCount, 3, 'matched count separate');
  equal(view.arms[0].lead, { earlier: 1, same: 1, later: 1, medianMinutes: -3 }, 'equal maps to same and negative lead preserved');
  equal(view.arms[0].cohorts, { candidateOnly: 2, baselineOnly: 4, neither: 5, ineligible: 6, total: 20 }, 'unmatched, neither, excluded and total counts map independently');
  equal(view.arms[0].stockReturns, { 9: { meanDirectionalPct: .25, samples: 4 }, 18: { meanDirectionalPct: -.4, samples: 2 } }, '9/18min means retain their own sample counts');
  equal(view.arms[0].paired18, { samples: 1, candidateMeanPct: .3, baselineMeanPct: -.2 }, 'paired sample count is not mixed with standalone18m sample');
  equal(view.diagnostics.eligibilityLateDays, ['2026-11-04', '2026-11-06'], 'late-date strings compatible with renderer; exact threshold is not late');
  equal(view.diagnostics.reasonCounts, { NO_GAP: 5, UNKNOWN_ELIGIBILITY: 1 }, 'wait reason evidence aggregated');
  equal(view.sources, meta.manifest, 'source hashes retained');
  equal(view.crossArm, { samples: 0, earlier: 0, equal: 0, later: 0, medianMinutes: null }, 'no joint candidates means no direct timing claim');
  const joint = [9, 0, -3, 3].map((minutes, i) => ({ comparisons: {
    EMA9_21: { candidateSignalId: 'nine-' + i, candidateAt: new Date(Date.parse('2026-11-02T09:30:05+05:30') + minutes * 60000).toISOString() },
    EMA5_13: { candidateSignalId: 'five-' + i, candidateAt: '2026-11-02T09:30:05+05:30' }
  } }));
  joint.push({ comparisons: { EMA9_21: { candidateSignalId: 'unmatched', candidateAt: '2026-11-02T09:18:05+05:30' } } });
  const directView = assembleView({ ...result, cohorts: joint }, meta);
  equal(directView.crossArm, { samples: 4, earlier: 2, equal: 1, later: 1, medianMinutes: 1.5 }, 'direct timing uses shared cohort only, signed median, not subtraction of baseline medians');
  joint.push({ comparisons: { EMA9_21: { candidateSignalId: 'bad', candidateAt: 'invalid' }, EMA5_13: { candidateSignalId: 'other', candidateAt: '2026-11-02T09:30:05+05:30' } } });
  equal(assembleView({ ...result, cohorts: joint }, meta).crossArm, directView.crossArm, 'invalid joint time cannot create a direct timing claim');
  const rendered = renderReport(view);
  check(rendered.html.includes('-3.0 મિનિટ'), 'actual adapter feeds signed median renderer');
  check(rendered.html.includes('2026-11-04, 2026-11-06'), 'late dates readable');
  check(!rendered.html.includes('[object Object]'), 'object-shaped diagnostics do not leak into presentation');
  check(rendered.html.includes('+0.300%') && rendered.html.includes('-0.200%'), 'paired values rendered from exact paired cohort');
  const missing = fakeArm('EMA5_13');
  missing.counts = { MATCHED: 0, CANDIDATE_ONLY: 0, BASELINE_ONLY: 2, NEITHER: 3, INELIGIBLE: 1 };
  missing.lead = { earlier: 0, equal: 0, later: 0, medianMinutes: null };
  missing.markouts = { 9: { measured: 0, meanDirectionalPct: null }, 18: { measured: 0, meanDirectionalPct: null } };
  missing.paired = { 18: { measured: 0, meanCandidatePct: null, meanBaselinePct: null } };
  const missingView = assembleView({ ...result, arms: [missing, { ...missing, id: 'EMA9_21' }] }, meta);
  equal(missingView.arms[0].lead.medianMinutes, null, 'unmatched timing remains null through adapter');
  equal(missingView.arms[0].stockReturns[18].meanDirectionalPct, null, 'missing stock return remains null through adapter');
  check(!renderReport(missingView).html.includes('0.000%'), 'adapter/renderer never invent zero-percent return');
  console.log('PASS stock-gap-ema-study: ' + n + ' synthetic CLI/manifest/adapter checks; main not executed');
} finally {
  const resolved = path.resolve(fixture), prefix = path.resolve(os.tmpdir()) + path.sep;
  if (!resolved.startsWith(prefix) || !path.basename(resolved).startsWith('stock-gap-study-')) throw new Error('Unsafe fixture cleanup target');
  fs.rmSync(resolved, { recursive: true, force: true });
}
