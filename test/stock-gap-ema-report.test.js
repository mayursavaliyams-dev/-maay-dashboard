'use strict';
// Pure synthetic rendering: no files, browser, network, process or bot state.
const assert = require('assert');
const { renderReport } = require('../tools/stock-gap-ema-report');
let n = 0;
const check = (v, label) => { n++; assert.ok(v, label); };
const equal = (a, b, label) => { n++; assert.deepStrictEqual(a, b, label); };
const fixture = () => ({
  generatedAt: '2026-11-08T13:00:00Z', days: ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'], status: 'PARTIAL', unitLabel: 'Stock × session', baseline: { label: 'EMA9/21 + ST10/2', signals: 17 },
  arms: [
    { id: 'EMA9_21', label: 'GAP + EMA9/21', candidateCount: 12, matchedBaselineCount: 6, lead: { earlier: 3, same: 1, later: 2, medianMinutes: 6 }, cohorts: { candidateOnly: 6, baselineOnly: 11, neither: 90, ineligible: 7 }, stockReturns: { 9: { meanDirectionalPct: .4, samples: 10 }, 18: { meanDirectionalPct: -.2, samples: 8 } }, paired18: { samples: 4, candidateMeanPct: .3, baselineMeanPct: -.1 } },
    { id: 'EMA5_13', label: 'GAP + EMA5/13', candidateCount: 13, matchedBaselineCount: 7, lead: { earlier: 2, same: 1, later: 4, medianMinutes: -3 }, cohorts: { candidateOnly: 6, baselineOnly: 10, neither: 90, ineligible: 7 }, stockReturns: { 9: { meanDirectionalPct: 0, samples: 11 }, 18: { meanDirectionalPct: null, samples: 0 } }, paired18: { samples: 0, candidateMeanPct: null, baselineMeanPct: null } }
  ], diagnostics: { eligibilityLateDays: ['2026-11-02', '2026-11-03', '2026-11-04'], coverageText: 'Synthetic data', missingText: 'Corporate actions unverified' }, sources: [{ path: 'data/fixture.json', sha256: 'a'.repeat(64) }], notes: ['Synthetic only']
});
const view = fixture(), before = JSON.stringify(view), result = renderReport(view);
equal(JSON.stringify(view), before, 'renderer leaves input untouched');
equal(renderReport(view), result, 'deterministic rendering');
check(result.html.includes('<html lang="gu">'), 'Gujarati document language');
check(result.html.includes('વહેલો signal કેટલો ઉપયોગી?'), 'plain Gujarati purpose');
check(result.html.includes('GAP + EMA9/21') && result.html.includes('GAP + EMA5/13'), 'two comparison arms');
check(result.html.includes('+6.0 મિનિટ'), 'positive signed median shown as earlier convention');
check(result.html.includes('-3.0 મિનિટ'), 'negative signed median retained');
check(result.html.includes('+0.400%') && result.html.includes('-0.200%'), 'stock direction returns retain signs');
check(result.html.includes('0.000%'), 'measured zero stays zero');
check(result.html.includes('એ જ જોડાયેલા નમૂના'), 'paired cohort explicit');
check(result.html.includes('+0.300%') && result.html.includes('-0.100%'), 'paired candidate and baseline separate');
check(result.html.includes('ફક્ત Candidate') && result.html.includes('ફક્ત Baseline') && result.html.includes('બંનેમાં signal નહીં'), 'unmatched/neither cohorts separate');
check(result.html.includes('બાકાત (INELIGIBLE)') && result.html.includes('કુલ Stock × session'), 'excluded observations and full denominator named');
equal((result.html.match(/<td>120<\/td>/g) || []).length, 2, 'both totals include excluded sessions exactly once');
check(result.markdown.includes('કુલ = Candidate'), 'denominator formula explicit in export');
check(result.html.includes('09:18') && result.html.includes('09:30') && result.html.includes('09:36'), 'early observation, unchanged entry and old baseline wait distinguished');
check(result.html.includes('INFO_ONLY') && result.markdown.includes('INFO_ONLY'), 'informational scope');
check(result.html.includes('Corporate actions') && result.html.includes('out-of-sample'), 'adjustment and exploratory limits');
check(result.html.includes('ત્રણ દિવસ મોડાં'), 'late eligibility caveat');
check(result.markdown.includes('સમયલાભ ફક્ત EMA બદલવાથી'), 'speed confound explicit');
check(result.html.includes('Raw gap ≥ 0.5%'), 'fixed raw gap threshold');
check(result.markdown.includes('Raw gap ≤ −0.5%') && result.markdown.includes('→ WAIT'), 'downside and conflict diagram');
check(result.markdown.includes('```text'), 'diagram available in Markdown');
check(result.html.includes('@media(max-width:600px)') && result.html.includes('overflow-x:auto') && result.html.includes('name="viewport"'), 'mobile viewport and table overflow');
check(result.html.includes('@media print') && result.html.includes('window.print()'), 'print path');
check(result.html.includes('d.open=true'), 'printing includes collapsible evidence');
check(result.html.includes('href="/stock-gap-ema-study.md" download'), 'Markdown download URL');
check(result.html.includes('href="/stock-weekly-backtest.html"'), 'Stock Backtest navigation');
check(result.html.includes('tabindex="0"') && result.html.includes('scope="col"'), 'keyboard table access and header semantics');
check(result.html.includes('SHA256 ' + 'a'.repeat(64)), 'source hash displayed');
const unknown = fixture();
unknown.arms = [{}, { candidateCount: null, matchedBaselineCount: 0, lead: { medianMinutes: 99 }, stockReturns: { 9: { meanDirectionalPct: 99, samples: 0 } }, paired18: { samples: null, candidateMeanPct: 99, baselineMeanPct: 99 } }];
const unknownReport = renderReport(unknown);
check(unknownReport.html.includes('ડેટા મળ્યો નથી'), 'unknown values visible');
check(!unknownReport.html.includes('+99'), 'unmatched or unsampled evidence cannot claim earlier time or positive return');
check(!unknownReport.html.includes('0.000%'), 'missing evidence cannot fabricate zero return');
check(!unknownReport.html.includes('NaN') && !unknownReport.html.includes('undefined'), 'missing fields rendered cleanly');
const unknownDenominator = fixture(); unknownDenominator.arms.forEach(a => { a.cohorts.ineligible = null; });
check(!renderReport(unknownDenominator).html.includes('<td>120</td>'), 'unknown excluded count cannot fabricate full denominator');
const invalidMatch = fixture();
invalidMatch.arms[0].matchedBaselineCount = null;
invalidMatch.arms[0].lead.earlier = 99;
invalidMatch.arms[0].lead.medianMinutes = 99;
check(!renderReport(invalidMatch).html.includes('99'), 'unknown matching cannot claim earlier count or median');
const invalidPair = fixture(); invalidPair.arms[0].paired18.baselineMeanPct = null;
check(!renderReport(invalidPair).html.includes('+0.300%'), 'missing paired baseline cannot present a one-sided comparison');
const bad = fixture();
bad.arms[0].lead.medianMinutes = NaN;
bad.arms[0].stockReturns[9].meanDirectionalPct = Infinity;
bad.arms[0].paired18.samples = -1;
bad.arms[0].candidateCount = 2.5;
const badReport = renderReport(bad);
check(!badReport.html.includes('NaN') && !badReport.html.includes('Infinity'), 'nonfinite values never printed as evidence');
check(!badReport.html.includes('+0.300%'), 'invalid paired sample count hides paired mean');
const zeroLead = fixture(); zeroLead.arms[0].lead.medianMinutes = 0;
check(renderReport(zeroLead).html.includes('0.0 મિનિટ'), 'measured simultaneous median preserved');
const direct = fixture(); direct.crossArm = { samples: 260, earlier: 142, equal: 110, later: 8, medianMinutes: 3 };
const directReport = renderReport(direct);
check(directReport.html.includes('એ જ 260 Stock × session') && directReport.html.includes('વહેલું 142, સમાન 110, મોડું 8'), 'direct arm comparison uses identical cohort counts');
check(directReport.html.includes('મધ્યમ સમયલાભ +3.0 મિનિટ'), 'direct paired median displayed, never subtracts baseline medians');
check(directReport.markdown.includes('સીધી 5/13 vs 9/21 સરખામણી'), 'direct comparison exported');
check(directReport.html.includes('Baseline સામેની medians અલગ નમૂના પર'), 'different baseline cohorts explicit');
for (const crossArm of [undefined, { samples: 0, earlier: 0, equal: 0, later: 0, medianMinutes: null }, { samples: 2, earlier: 2, equal: 1, later: 0, medianMinutes: 99 }, { samples: 1, earlier: 1, equal: 0, later: 0, medianMinutes: Infinity }]) {
  const invalidCross = fixture(); invalidCross.crossArm = crossArm;
  const crossHtml = renderReport(invalidCross).html;
  check(crossHtml.includes('સમાન Stock × sessionના માપ: ડેટા મળ્યો નથી') && !crossHtml.includes('મધ્યમ સમયલાભ +99'), 'missing or inconsistent cross-arm evidence stays unknown');
}
check(directReport.html.includes('2×ATR10') && directReport.html.includes('4% → WAIT') && directReport.html.includes('બંને EMAની ઢાળ'), 'compact full candidate confirmation/no-chase rules');
check(directReport.html.includes('@media print{.source{display:none}.source-print-note{display:block}}'), 'long source inventory hidden only in print');
check(directReport.html.includes('સંપૂર્ણ source paths અને SHA256 hashes Download Markdownમાં છે') && directReport.markdown.includes('SHA256 ' + 'a'.repeat(64)), 'print notes where full source inventory remains available');
const injected = fixture(), attack = '<script>alert("x")</script>&\'|\nnext';
injected.arms[0].label = attack; injected.status = attack; injected.unitLabel = attack;
injected.diagnostics.coverageText = attack; injected.notes = [attack]; injected.sources = [{ path: attack, sha256: attack }];
const safe = renderReport(injected);
check(!safe.html.includes('<script>'), 'untrusted data cannot create script tag');
check(safe.html.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;'), 'HTML special characters escaped');
check(safe.markdown.includes('\\|') && !safe.markdown.includes('<script>'), 'Markdown table pipes and HTML escaped');
for (const invalid of [null, {}, { arms: [] }, { arms: [{}] }, { arms: [null, {}] }]) { n++; assert.throws(() => renderReport(invalid), TypeError); }
console.log('PASS stock-gap-ema-report: ' + n + ' pure rendering checks');
