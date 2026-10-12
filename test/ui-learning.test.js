/**
 * ui-learning — T107 Paper vs backtest + learning progress on /iv-oi-ema.html (tab LEARNING)
 * (docs/233-UI-FOLLOWUPS.md "T107 Paper vs backtest + learning").
 * Run: node test/ui-learning.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/learning-panel.js in node, fed the hand-made fixture (public/js/fixtures/learning.json)
 * and hand-made answers:
 *   · gap from the backend only; red "investigate" when |gap| > gapLimitPct (20); exactly 20 is not flagged;
 *   · n < 30 on either side → "—" for that side and for the gap (no flag);
 *   · outcomes n / 200: below 200 "no weight proposal until 200 outcomes" and proposals NOT drawn;
 *     at ≥ 200 the backend's proposals, each "proposal — owner approves, never auto-applied";
 *   · endpoint missing → "unavailable" (both sections); FIXTURE badge only with ?fixture=1;
 *   · every API string escaped; no apply / approve / enable control, no POST.
 * Browser half (1366 / 390, no page scroll, console) is a headless Edge run — reports/ui/2026-10-12/t107-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const L = require(path.join(PUB, 'js', 'learning-panel.js'));
const src = fs.readFileSync(path.join(PUB, 'js', 'learning-panel.js'), 'utf8');
const page = fs.readFileSync(path.join(PUB, 'iv-oi-ema.html'), 'utf8');
const view = fs.readFileSync(path.join(PUB, 'js', 'iv-oi-ema-view.js'), 'utf8');
const FX = JSON.parse(fs.readFileSync(path.join(PUB, 'js', 'fixtures', 'learning.json'), 'utf8'));
const EVIL = '<img src=x onerror=alert(1)>';
const clone = (o) => JSON.parse(JSON.stringify(o));
const LIM = L.limitsOf({});
const fam = (o) => Object.assign({ id: 'f', label: 'F', paper: { n: 50, fillPct: 90, slipPct: 3, winPct: 30 }, backtest: { n: 300, fillPct: 100, slipPct: 2, winPct: 40 }, gapPct: { fill: -10, slip: 50, win: -25 }, outcomes: { n: 10 }, proposals: [] }, o);

console.log('ui-learning (T107: gap > 20% flag, n < 30, n/200 gating, no apply/approve, escaping, fixture badge)');

/* defaults */
ok(LIM.gapLimitPct === 20 && LIM.minN === 30 && LIM.minOutcomes === 200, 'defaults: gap limit 20 %, n ≥ 30, 200 outcomes (spec Phase 5 / 8)');
ok(L.limitsOf({ gapLimitPct: 15, minN: 40, minOutcomes: 300 }).gapLimitPct === 15, 'backend limits override the defaults');

/* gap flag */
let v = L.metricView(fam(), ['win', 'winPct', 'Win %'], LIM);
ok(v.paper === '30.0%' && v.backtest === '40.0%' && v.gap === '−25.0%' && v.flag === true, 'win gap −25 % (backend) → shown signed, flagged (> 20 %)');
v = L.metricView(fam(), ['fill', 'fillPct', 'Fill'], LIM);
ok(v.gap === '−10.0%' && v.flag === false, 'fill gap −10 % → not flagged');
v = L.metricView(fam({ gapPct: { win: 20 } }), ['win', 'winPct', 'Win %'], LIM);
ok(v.flag === false && v.gap === '+20.0%', 'gap exactly 20 % → not flagged ("> 20 %")');
v = L.metricView(fam({ gapPct: { win: 20.1 } }), ['win', 'winPct', 'Win %'], LIM);
ok(v.flag === true, 'gap 20.1 % → flagged');
v = L.metricView(fam({ gapPct: {} }), ['win', 'winPct', 'Win %'], LIM);
ok(v.gap === '—' && v.flag === false && /backend sent no gap/.test(v.why), 'no backend gap → "—", never computed here');
ok(!/paper\[field\]\s*-\s*|backtest\[field\]\s*-|Math\.abs\(\s*p\[/.test(src), 'the script does not subtract paper from backtest (no gap computed)');

/* n < 30 */
v = L.metricView(fam({ paper: { n: 12, fillPct: 100, slipPct: 5, winPct: 8 } , gapPct: { win: 62 } }), ['win', 'winPct', 'Win %'], LIM);
ok(v.paper === '—' && v.backtest === '40.0%' && v.gap === '—' && v.flag === false && /paper n=12 < 30/.test(v.why), 'paper n=12 → paper "—", gap "—", no flag even with a 62 % backend gap');
v = L.metricView(fam({ backtest: { n: 29, winPct: 40 } }), ['win', 'winPct', 'Win %'], LIM);
ok(v.backtest === '—' && v.gap === '—' && /backtest n=29 < 30/.test(v.why), 'backtest n=29 → "—"');
v = L.metricView(fam({ paper: null }), ['win', 'winPct', 'Win %'], LIM);
ok(v.paper === '—' && v.gap === '—', 'paper side missing → "—" (never 0)');
v = L.metricView(fam({ paper: { n: 30, winPct: 30 } }), ['win', 'winPct', 'Win %'], LIM);
ok(v.paper === '30.0%', 'n exactly 30 → shown');

/* n / 200 gating */
let l = L.learnView(fam({ outcomes: { n: 118 }, proposals: [{ what: 'x' }] }), LIM);
ok(l.n === 118 && l.of === 200 && l.reached === false && l.proposals.length === 0 && l.hidden === 1 && Math.abs(l.pct - 0.59) < 1e-9, '118 / 200 → bar 59 %, proposals withheld (1 sent, not shown)');
l = L.learnView(fam({ outcomes: { n: 200 }, proposals: [{ what: 'x' }] }), LIM);
ok(l.reached === true && l.proposals.length === 1, 'exactly 200 outcomes → proposals shown');
l = L.learnView(fam({ outcomes: null }), LIM);
ok(l.n === null && l.reached === false && l.pct === 0, 'no outcomes field → n "—", not reached');

/* the fixture, whole view */
let h = L.viewHtml(FX, { fixture: true });
ok(/class="ln-fix"[^>]*>FIXTURE</.test(h), 'fixture view carries the FIXTURE badge');
ok(!/ln-fix/.test(L.viewHtml(FX, {})), 'no FIXTURE badge without the fixture flag');
const rowOf = (id) => (h.match(new RegExp('<tr data-fam="' + id + '">[\\s\\S]*?</tr>')) || [''])[0];
ok(/ln-inv[^>]*>investigate</.test(rowOf('ema')) && /ln-red">−26\.4%/.test(rowOf('ema')) && /ln-red">\+29\.2%/.test(rowOf('ema')), 'EMA row: win −26.4 % and slippage +29.2 % red, "investigate"');
ok(!/ln-inv/.test(rowOf('x2x5')), '2X/5X row: every gap ≤ 20 % → no investigate flag');
ok(!/ln-inv/.test(rowOf('reversal')) && !/ln-red/.test(rowOf('reversal')), 'reversal row: paper n=12 → no flag although the backend gap is 150 %');
ok(!/ln-inv/.test(rowOf('mismatch')) && (rowOf('mismatch').match(/<td title="backend sent no gap">—<\/td>/g) || []).length === 3, 'mismatch row: no gapPct → three "—" gaps');
const cardOf = (id) => (h.match(new RegExp('<div class="ln-card" data-fam="' + id + '">[\\s\\S]*?</div></div>')) || h.match(new RegExp('<div class="ln-card" data-fam="' + id + '">[\\s\\S]*?(?=<div class="ln-card"|</div></div><div class="mut ln-why")')) || [''])[0];
ok(/118 \/ 200/.test(cardOf('ema')) && /no weight proposal until 200 outcomes/.test(cardOf('ema')) && !/should not be shown/.test(h), 'EMA 118 / 200: "no weight proposal until 200 outcomes"; its proposal text is not in the page');
ok(/233 \/ 200/.test(h) && /proposal — owner approves, never auto-applied<\/span> <b>gate score_min for 2X<\/b>/.test(h), '2X/5X 233 / 200: backend proposal shown, labelled "proposal — owner approves, never auto-applied"');
ok(/score 8 bucket: win 6% \(n=91\)/.test(h), 'proposal evidence shown as sent');

/* unavailable */
h = L.viewHtml({ missing: true, status: 404 }, {});
ok((h.match(/class="ln-unavail">unavailable</g) || []).length === 2 && /HTTP 404/.test(h) && /\/api\/iv-oi-ema\/learning/.test(h), 'endpoint 404 → both sections "unavailable" + the requested endpoint named');
ok(!/<table/.test(h) && !/ln-bar/.test(h), 'unavailable draws no table and no bar');
h = L.viewHtml({ ok: false, error: EVIL }, {});
ok(/unavailable/.test(h) && !h.includes(EVIL) && h.includes('&lt;img'), 'backend error → unavailable, error text escaped');
h = L.viewHtml(null, {});
ok(/unavailable/.test(h), 'no answer → unavailable');

/* escaping */
const bad = clone(FX);
bad.asOf = EVIL;
bad.families[1].label = EVIL; bad.families[1].id = EVIL;
bad.families[1].paper.src = EVIL;
bad.families[1].proposals = [{ what: EVIL, from: EVIL, to: EVIL, evidence: EVIL, n: 233 }];
h = L.viewHtml(bad, { fixture: true });
ok(!h.includes(EVIL) && !/<img/i.test(h), 'every API string escaped (label, id, src, asOf, proposal what / from / to / evidence)');
ok(L.esc('"\'&<>') === '&quot;&#39;&amp;&lt;&gt;', 'esc covers " \' & < >');

/* no apply / approve control, no POST */
const all = L.viewHtml(FX, { fixture: true });
ok(!/<button|<input|<form|<select|onclick=/i.test(all), 'the rendered view has no button / input / form / select (read only)');
ok(!/\b(apply|approve|accept|enable)\b[^—]*<\/(button|a)>/i.test(all) && !/>\s*(Apply|Approve|Accept|Enable)\b/.test(all), 'no Apply / Approve / Accept / Enable control text');
ok(!/method\s*:|['"]POST['"]|placeOrder|\/api\/order/i.test(src), 'the panel script has no POST / method / order path');
ok(/agCatch/.test(src) && !/catch\s*\(\s*\w*\s*\)\s*\{\s*\}/.test(src), 'no silent catch (agCatch)');

/* page wiring */
ok(/<button data-t="learning"[^>]*>LEARNING</.test(page), 'iv-oi-ema.html has the LEARNING tab');
ok(/<div id="lnPanel" class="ln" hidden><\/div>/.test(page) && /\/js\/learning-panel\.js/.test(page), 'the page holds #lnPanel and loads learning-panel.js');
ok(page.indexOf('learning-panel.js') < page.indexOf('iv-oi-ema-view.js'), 'learning-panel.js loads before the view script');
ok(/TAB !== 'learning'\) loadBoard\(TAB\)/.test(view) && /TAB === 'learning'\) \{ statsPane\(false\); return renderLearning\(\); \}/.test(view), 'view: LEARNING never calls /boards/learning; render() routes it to the panel');
ok(/agCatch\('iv-oi-ema\.learning'/.test(view), 'view: a failed load reports through agCatch');
ok(FX.FIXTURE && /NOT live/.test(FX.FIXTURE), 'the fixture says it is not live data');

/* browser half of load(): fixture switch + missing endpoint, with a fake window */
(async () => {
  const mkWin = (search, resp) => ({ location: { search }, agCatch() {}, fetch: async (url) => { mkWin.last = url; return resp(url); } });
  const json = (j) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => j });
  let r = await L.load(mkWin('?tab=learning&fixture=1', () => json(FX)));
  ok(mkWin.last === '/js/fixtures/learning.json' && r.fixture === true && r.data.ok === true, '?fixture=1 → fetches the fixture file, fixture flag on');
  r = await L.load(mkWin('?tab=learning', () => ({ ok: false, status: 404, headers: { get: () => 'text/html' } })));
  ok(mkWin.last === '/api/iv-oi-ema/learning' && r.fixture === false && r.data.missing === true && r.data.status === 404, 'live → /api/iv-oi-ema/learning; 404 HTML → missing (→ "unavailable")');
  let warned = 0;
  r = await L.load({ location: { search: '' }, agCatch() { warned++; }, fetch: async () => { throw new Error('offline'); } });
  ok(r.data.missing === true && warned === 1, 'network failure → missing, counted through agCatch');

  // ── T116: the REAL GET /api/iv-oi-ema/learning after S1's 16:18 restart (2026-10-12) ──
  const LIVE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-live-2026-10-12', 'iv-oi-ema-learning.json'), 'utf8'));
  const lv = L.viewHtml(LIVE, {});
  const famRow = (id) => { const i = lv.indexOf('<tr data-fam="' + id + '"'); return lv.slice(i, lv.indexOf('</tr>', i)); };
  ok(/— \/ 5\.1%/.test(famRow('reversal')) && /0 \/ 413/.test(famRow('reversal')), 'live reversal: paper n 0 → "—", backtest 5.1% of 413 (percent units as sent)');
  ok(/investigate/.test(famRow('alert:lottery')) && /−100\.0%/.test(famRow('alert:lottery')) && /0\.0% \/ 1\.0%/.test(famRow('alert:lottery')), 'live lottery: backend gap −100% → red "investigate"; a measured 0.0% of n 69 is shown as 0.0%');
  ok(/15\.3% \/ —/.test(famRow('alert:milestone')) && !/investigate/.test(famRow('alert:milestone')), 'live milestone: backtest n 0 ("no backtest") → "—", no gap, no flag');
  ok(/paper fill\/slip: not recorded/.test(famRow('reversal')) && /backtest: no backtest/.test(famRow('alert:milestone').replace(/&#39;/g, "'")), 'live: the backend\'s own words (fillWhy, "no backtest") are in the family tooltip');
  ok(/learning log 2101 known outcomes · proposals unlocked at 200 \(backend\)/.test(lv), 'live: the global learningLog gate (2101 known, proposalsUnlocked) is what the section says');
  const lc = lv.slice(lv.indexOf('<div class="ln-card" data-fam="alert:lottery"'));
  ok(/proposal — owner approves, never auto-applied/.test(lc.slice(0, 1500)) && /owner only \(APPROVALS\.md\) — never auto-applied/.test(lc.slice(0, 1500)) && !/backend says applied/.test(lv), 'live: the lottery proposal (69 family outcomes, global gate open) is listed with the backend approval text; applied:false');
  ok(!L.learnView(LIVE.families[3], L.limitsOf(LIVE)).reached && L.learnView(LIVE.families[3], L.limitsOf(LIVE), true).reached, 'learnView: per-family gate without the backend boolean; the backend boolean wins when sent');
  ok(/gapPct = \(paper − backtest\) ÷ backtest × 100/.test(lv), 'live: backend notes[] shown under the panel');
  console.log('\n' + pass + ' passed');
})().catch((e) => { console.error(e); process.exit(1); });
