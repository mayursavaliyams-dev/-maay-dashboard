/**
 * ui-strategy — T108 strategy.html vs PROMPT-strategy-ui-redesign.md (docs/233-UI-FOLLOWUPS.md "T108 strategy.html vs its prompt").
 * Run: node test/ui-strategy.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: the page's own functions (pnlAt, riskShape, exactShape, ltpOf, ltpBtn, oiCell, esc), cut out of the
 * inline <script> and run in a vm — no copy of the math lives in this test:
 *   · exact max profit / max loss / breakevens (straddle, strangle, spreads, condor, long call, short put),
 *     checked against a dense brute-force scan of the same pnlAt; a net-SHORT call is a capped profit and an
 *     unbounded LOSS (the old page said "Max Profit: Unbounded"); a short put's worst case is "@0";
 *   · null ≠ 0: a missing premium is "—" and a disabled button, never "₹0.0"; missing OI is "—" with no bar;
 *   · every server / exception string is escaped.
 * Source half: the 14 contract IDs + every other original ID kept; only the 3 contract endpoints; the one POST is
 * /api/pop/sell with the original payload; no order / live action; no `|| 75`; no alert(); no silent catch;
 * data-fit (one screen at 1366 and 390); phone summary above the bottom nav; chain fold; focus ring token.
 * Browser half (1366 / 390, dark + light, no page scroll, console, no POST) is a headless Edge run —
 * reports/ui/2026-10-12/t108-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const page = fs.readFileSync(path.join(PUB, 'strategy.html'), 'utf8');
const inline = ((page.match(/<script>([\s\S]*?)<\/script>/) || [])[1] || '').split('\r\n').join('\n');   // CRLF checkout: LF-only cutter (2b9c00bd class)
// comments may quote the old bug (the lot table, `|| 75`); assertions about CODE read this
const code = inline.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const EVIL = '<img src=x onerror=alert(1)>';

console.log('ui-strategy (T108: exact payoff extremes, null "—", IDs/endpoints kept, paper only, escaping, one screen)');

/* ── cut a function / const out of the inline script by brace matching ───────────────────────────── */
function cut(name) {
  let i = inline.indexOf('function ' + name + '(');
  if (i < 0) { i = inline.indexOf('const ' + name + ' ='); if (i < 0) throw new Error('not found: ' + name); const e = inline.indexOf(';\n', i); return inline.slice(i, e + 1); }
  let d = 0, j = inline.indexOf('{', i);
  for (; j < inline.length; j++) { if (inline[j] === '{') d++; else if (inline[j] === '}') { d--; if (!d) break; } }
  return inline.slice(i, j + 1);
}
const ctx = { legs: [], Number, Math, String, Set, console };
vm.createContext(ctx);
vm.runInContext([
  "const fmtN = v => Number(v).toLocaleString('en-IN');",
  "const fmtP = (v,d=2) => Number(v).toFixed(d);",
  cut('esc'), cut('ltpOf'), cut('pnlAt'), cut('riskShape'), cut('exactShape'),
  cut('legTagFor'), cut('ltpBtn'), cut('oiCell'), cut('fmtOI'),
  'this.api = { esc, ltpOf, pnlAt, riskShape, exactShape, ltpBtn, oiCell, setLegs: (l) => { legs = l; } };',
].join('\n').replace(/^let legs.*$/m, ''), ctx);
const A = ctx.api;
const L = 65;
const leg = (action, type, strike, premium, lots = 1) => ({ action, type, strike, premium, lots });

function brute(legs) {   // dense scan of the page's own pnlAt from 0 to 2× the top strike
  A.setLegs(legs);
  const top = Math.max(...legs.map((l) => l.strike)) * 2;
  let mx = -Infinity, mn = Infinity;
  for (let x = 0; x <= top; x += 0.5) { const v = A.pnlAt(x, L); if (v > mx) mx = v; if (v < mn) mn = v; }
  return { mx, mn };
}
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;

/* ── exact extremes ─────────────────────────────────────────────────────────────────────────────── */
let legs = [leg('SELL', 'CE', 22350, 100), leg('SELL', 'PE', 22350, 90)];
A.setLegs(legs); let X = A.exactShape(L);
ok(!X.profitUnbounded && near(X.maxP, 190 * L), 'short straddle: max profit is CAPPED at the premium (₹12,350) — not "Unbounded"');
ok(X.lossUnbounded && X.maxL === null, 'short straddle: max LOSS is unbounded (null, never a clipped number)');
ok(X.BEps.length === 2 && near(X.BEps[0], 22160, 0.01) && near(X.BEps[1], 22540, 0.01), 'short straddle: breakevens exactly 22,160 / 22,540');

legs = [leg('BUY', 'CE', 22350, 100)]; A.setLegs(legs); X = A.exactShape(L);
ok(X.profitUnbounded && X.maxP === null && near(X.maxL, -100 * L), 'long call: profit unbounded ▲, max loss = premium (₹6,500)');
ok(X.maxLAt !== 0, 'long call: the flat loss below the strike is not labelled "@0"');

legs = [leg('BUY', 'CE', 22350, 100), leg('SELL', 'CE', 22400, 75)];
let B = brute(legs); A.setLegs(legs); X = A.exactShape(L);
ok(!X.profitUnbounded && !X.lossUnbounded && near(X.maxP, B.mx) && near(X.maxL, B.mn), 'bull call spread: exact max P / max L equal the brute-force scan');
ok(X.maxLAt !== 0, 'bull call spread: max loss not tagged "@0" (flat from 0 up to the long strike)');

legs = [leg('SELL', 'PE', 22250, 100)]; A.setLegs(legs); X = A.exactShape(L);
ok(!X.lossUnbounded && X.maxLAt === 0 && near(X.maxL, -(22250 - 100) * L), 'short put: worst case at index 0 = −₹14,46,250, tagged "@0" (the ±7% scan reported a clipped figure)');
ok(A.riskShape().downUncapped === true, 'short put: riskShape still flags the uncovered put');

legs = [leg('SELL', 'CE', 22400, 76), leg('BUY', 'CE', 22450, 56.75), leg('SELL', 'PE', 22300, 65), leg('BUY', 'PE', 22250, 47.9)];
B = brute(legs); A.setLegs(legs); X = A.exactShape(L);
ok(near(X.maxP, B.mx) && near(X.maxL, B.mn) && !X.lossUnbounded && !X.profitUnbounded, 'iron condor: defined both sides; max P / max L equal the brute-force scan');
ok(X.BEps.length === 2 && X.BEps[0] > 22250 && X.BEps[1] < 22450, 'iron condor: two breakevens inside the wings');
legs = [leg('SELL', 'CE', 22400, 70), leg('SELL', 'PE', 22300, 60)];
B = brute(legs); A.setLegs(legs); X = A.exactShape(L);
ok(X.lossUnbounded && near(X.maxP, B.mx), 'short strangle: loss unbounded, max profit = premium (brute force agrees)');
legs = [leg('BUY', 'PE', 22350, 90), leg('SELL', 'CE', 22400, 75)]; A.setLegs(legs); X = A.exactShape(L);
ok(X.lossUnbounded && !X.profitUnbounded, 'synthetic bear: short call ⇒ loss unbounded');

/* ── null ≠ 0 ───────────────────────────────────────────────────────────────────────────────────── */
ok(A.ltpOf(null) === null && A.ltpOf({}) === null && A.ltpOf({ ltp: 0 }) === null && A.ltpOf({ ltp: '' }) === null && A.ltpOf({ ltp: 'x' }) === null, 'ltpOf: missing / 0 / blank / text premium → null (unknown)');
ok(A.ltpOf({ ltp: '102.5' }) === 102.5, 'ltpOf: a quoted premium passes through');
A.setLegs([]);
let h = A.ltpBtn(22350, 'CE', null, '');
ok(/>—<\/button>/.test(h) && /disabled/.test(h) && !/₹0/.test(h), 'chain: a missing premium renders "—", disabled — never "₹0.0"');
ok(!/onclick/.test(h), 'chain: a missing premium has no add action');
A.setLegs([leg('SELL', 'CE', 22350, 100)]);
h = A.ltpBtn(22350, 'CE', null, 'selected');
ok(/onclick="clickLeg\(22350,'CE',null\)"/.test(h) && /<span>—<\/span>/.test(h), 'chain: a leg whose premium went missing still shows "—" and can be removed');
h = A.ltpBtn(22350, 'PE', 87.2, '');
ok(/₹87\.2/.test(h) && /clickLeg\(22350,'PE',87\.2\)/.test(h), 'chain: a quoted premium shows ₹ and adds the leg');
let o = A.oiCell(null, 100, 'ce', 22350);
ok(/>—</.test(o.html) && o.bg === '', 'chain: missing OI is "—" with no bar');
o = A.oiCell(0, 100, 'ce', 22350);
ok(o.html.includes('>0<') && o.bg === '', 'chain: a real zero OI reads 0 (and differs from missing)');
ok(/clickLeg[\s\S]{0,400}no premium reported — leg not added/.test(inline), 'clickLeg refuses a leg without a premium');
ok(/a blank premium is unknown, not ₹0/.test(inline) && !/prem\|\|0/.test(inline), 'manual add refuses a blank premium (was `prem||0` → a ₹0 leg)');
ok(/skipped \(no premium\)/.test(inline), 'a preset that drops a leg for want of a premium says which leg (a condor without a wing is a strangle)');
ok(/unknownAll\('no verified lot size'\)/.test(inline) && /__lotRuleSelfCheck/.test(inline), 'lot rule: unknown lot → every summary cell "—" (self-check kept)');

/* ── escaping ───────────────────────────────────────────────────────────────────────────────────── */
ok(!/</.test(A.esc(EVIL)) && A.esc(EVIL).includes('&lt;img'), 'esc() neutralises markup');
ok(A.esc(null) === '' && A.esc('a"b\'c&') === 'a&quot;b&#39;c&amp;', 'esc(): null → "", quotes and & escaped');
ok(/<b>Could not load the chain<\/b>'\+esc\(e\.message\|\|e\)/.test(inline), 'chain error text is escaped (was raw e.message into innerHTML)');
ok(/function showExecResult[\s\S]{0,300}esc\(head\)[\s\S]{0,200}esc\(t\)/.test(inline), 'paper-execute read-out escapes the server reason');
ok(!/\balert\(/.test(inline.replace(/\/\*[\s\S]*?\*\//g, '')),'no alert(): the paper result stays on the page');

/* ── contract: IDs, endpoints, paper only ───────────────────────────────────────────────────────── */
const IDS = ['instSel', 'lotsSel', 'expiryDays', 'spotInfo', 'chainContent', 'legsBody', 'payoffCanvas', 'payoffInfo',
  'sumNet', 'sumMaxP', 'sumMaxL', 'sumBE', 'sumRR', 'sumLot'];
const OTHER = ['summaryBar', 'card-sumNet', 'card-sumMaxP', 'card-sumMaxL', 'card-sumBE', 'card-sumRR', 'card-sumLot', 'presetGrid',
  'riskNote', 'lastChange', 'manualToggle', 'manualRow', 'mAction', 'mType', 'mStrike', 'mPrem', 'execBtn', 'execSub',
  'unboundedWarn', 'payoffTip', 'payoffA11y', 'chainScroll'];
ok(IDS.every((id) => page.includes(`id="${id}"`)), 'the 14 contract IDs (§2) are all still in the page');
ok(OTHER.every((id) => page.includes(`id="${id}"`)), 'every other original ID kept (' + OTHER.length + ')');
const apis = [...new Set((inline.match(/\/api\/[A-Za-z0-9_${}()/?.=-]*/g) || []))].sort();
ok(JSON.stringify(apis) === JSON.stringify(['/api/${sigPath}', '/api/options/chain?instrument=${inst()}', '/api/pop/sell']), 'only the three contract endpoints are used: ' + apis.join(' · '));
const posts = inline.match(/method\s*:\s*'(POST|PUT|DELETE|PATCH)'/g) || [];
ok(posts.length === 1 && /fetch\('\/api\/pop\/sell',\{\s*method:'POST'/.test(inline), 'exactly one non-GET request, and it is the paper /api/pop/sell');
ok(/body:JSON\.stringify\(\{inst:inst\(\),side:`SELL_\$\{l\.type\}`,strike:l\.strike,\s*type:l\.type,premium:l\.premium,lot:l\.lots\*L,pop:null\}\)/.test(inline), '/api/pop/sell payload unchanged {inst, side, strike, type, premium, lot, pop:null}');
ok(!/placeOrder|\/order|live order'|LIVE EXECUTE|BUY NOW|SELL NOW/i.test(inline.replace(/no live order[^'`"]*/gi, '')), 'no order / live action anywhere in the script');
ok(/id="execBtn"[^>]*>PAPER EXECUTE \(₹0 risk\)</.test(page) && /PAPER ONLY/.test(page), 'the one action is still PAPER EXECUTE (₹0 risk); PAPER ONLY chip kept');
ok(!/\|\|\s*75/.test(code) && !/lotSize\s*=\s*\{/.test(code) &&/window\.instLot\(inst\(\)\)/.test(inline), 'lot only from window.instLot — no `|| 75`, no lot table');
ok(/<script src="\/js\/instrument-meta\.js"><\/script>/.test(page), 'instrument-meta.js still loaded');

/* ── no silent catch ────────────────────────────────────────────────────────────────────────────── */
ok(!/\.catch\(\s*\(\)\s*=>\s*null\s*\)/.test(inline), 'no `.catch(()=>null)`: fetch failures go through agCatch');
ok(!/catch\s*\([^)]*\)\s*\{\s*\}/.test(inline), 'no empty catch block');
ok((inline.match(/agCatch\('strategy\./g) || []).length >= 5, 'agCatch tags on chain, spot, loadChain, pop-sell JSON, executePaper');

/* ── layout: one screen, phone summary, chain fold, focus ring ─────────────────────────────────── */
/* Owner rule 2026-10-12 (docs/233 "full-page scroll") replaced "one screen": the page scrolls, nothing scrolls inside */
ok(/<main class="layout" data-fit>/.test(page) && /src="\/js\/fit\.js"/.test(page), 'main.layout keeps its data-fit marker and fit.js (now a full-page helper, no height cap)');
ok(/\.zone-payoff,\.zone-chain\{position:static;\}/.test(page) && !/\.zone-chain #chainScroll\{max-height/.test(page) && !/#chainScroll\{max-height/.test(page),
  'desktop: payoff and chain are not pinned and the chain has no height cap — every strike shows, the page scrolls (owner rule 2026-10-12)');
ok(/@media \(max-width:600px\)\{\s*\.summarybar\{bottom:calc\(58px \+ env\(safe-area-inset-bottom\)\)/.test(page), 'phone: the summary bar sits above ui-kit\'s 58 px bottom nav (BE / R:R / Lots were hidden under it)');
ok(/function reserveSummary\(\)/.test(inline) && /main\.style\.marginBottom = want/.test(inline), 'phone: the bar height is reserved as main margin so the last chain rows are not covered');
ok(/id="chainFold"[^>]*aria-expanded="true"[^>]*aria-controls="chainScroll"/.test(page) && /function toggleChainFold\(\)/.test(inline), 'phone: the chain folds (Hide/Show chain, aria-expanded)');
ok(!/(outline|border-color)\s*:[^;]*var\(--focus\)/.test(page), '--focus (a box-shadow ring) is never used as an outline / border colour');
ok(/const refocus = /.test(inline) && /b\.focus\(\{ preventScroll: true \}\)/.test(inline), 'keyboard: focus returns to the same premium after the chain re-renders (Enter → ↓ → Enter)');
ok(/padX = Math\.max\(\(k1 - k0\) \* 0\.35/.test(inline) && !/spotRef\*0\.93/.test(inline), 'payoff window spans strikes + spot + breakevens (no fixed ±7% squeeze)');
ok(/the edge of the chart is <b>not<\/b> the edge of the risk/.test(inline), 'unbounded banner still says the chart edge is not the risk edge');

console.log(`\nui-strategy: ${pass} passed`);
