/**
 * ui-pop — T109 pop.html vs PROMPT-pop-seller-ui-sensibull.md (docs/233-UI-FOLLOWUPS.md "T109 pop.html vs its prompt").
 * Run: node test/ui-pop.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: the page's own functions (classify, maxLossCell, lotCheck, popTxt, sliderTxt, pfPct, cmpBy, esc),
 * cut out of the inline <script> and run in a vm — no copy of the logic lives in this test:
 *   · a 2-leg short strangle is UNDEFINED risk, max loss UNBOUNDED, never "Iron Condor";
 *   · a real 4-leg condor is defined, max loss is the engine's number;
 *   · wings count PER SIDE: 2 shorts + 2 bought PUTS leaves the call side naked → UNDEFINED (old rule said defined);
 *   · an engine number for an uncovered structure is shown as ✗, never used; defined with no maxLoss = NOT SENT;
 *   · PoP never prints a bare 100% (≥99%); null PoP is "—"; the slider tops out at 99;
 *   · lot is the engine's, checked against window.instLot (the registry); no literal lot on the page;
 *   · missing values sort last; escaping of server strings.
 * Source half: the 13 contract IDs; only /api/pop/{scan,payoff,sell,close,status,...} endpoints; the sell payload keeps
 * paperOnly:true; CLOSE no longer sends exitPremium: 0; no alert(); no silent catch; no hardcoded expiry weekday;
 * data-fit; the 0/26 warning and the "gross" label.
 * Browser half (1366/390, dark+light, no page scroll, console) is a headless Edge run — reports/ui/2026-10-12/t109-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const page = fs.readFileSync(path.join(PUB, 'pop.html'), 'utf8');
const inline = ((page.match(/<script>([\s\S]*?)<\/script>/) || [])[1] || '').split('\r\n').join('\n');   // CRLF checkout: LF-only cutter (2b9c00bd class)
const code = inline.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const EVIL = '<img src=x onerror=alert(1)>';

console.log('ui-pop (T109: honest structure, unbounded loss, ≥99% PoP, registry lot, IDs/endpoints kept, escaping)');

function cut(name) {
  let i = inline.indexOf('function ' + name + '(');
  if (i < 0) {
    i = inline.indexOf('const ' + name + ' =');
    if (i < 0) throw new Error('not found: ' + name);
    const e = inline.indexOf(';\n', i); return inline.slice(i, e + 1);
  }
  let d = 0, j = inline.indexOf('{', i);
  for (; j < inline.length; j++) { if (inline[j] === '{') d++; else if (inline[j] === '}') { d--; if (!d) break; } }
  return inline.slice(i, j + 1);
}
const win = { instLot: (i) => ({ NIFTY: 65, BANKNIFTY: 30 })[i] ?? null };
const ctx = { window: win, Number, Math, String, console, activeInst: 'NIFTY' };
vm.createContext(ctx);
vm.runInContext([
  "const fmtN = v => Number(v).toLocaleString('en-IN');",
  "const DASH = '<span class=\"tok-dash\"></span>';",
  cut('has'), cut('esc'), cut('actOf'), cut('classify'), cut('maxLossCell'), cut('lotCheck'),
  cut('popTxt'), cut('sliderTxt'), cut('pfPct'), cut('cmpBy'),
  'this.api = { has, esc, classify, maxLossCell, lotCheck, popTxt, sliderTxt, pfPct, cmpBy, setInst: (i) => { activeInst = i; } };',
].join('\n'), ctx);
const A = ctx.api;
const L = (action, type, strike, premium) => ({ action, type, strike, premium });

/* ── structure honesty ─────────────────────────────────────────────────────────────────── */
const strangle = { legs: [L('SELL', 'CE', 22750, 10), L('SELL', 'PE', 22050, 12)], maxLoss: null, definedRisk: false, maxProfit: 1430, lot: 65 };
let k = A.classify(strangle);
ok(!k.defined && k.name === 'SHORT STRANGLE' && k.ceOpen && k.peOpen, '2-leg payload → SHORT STRANGLE, undefined, both sides open');
ok(!/IRON CONDOR/.test(k.name), 'a 2-leg structure is never called an Iron Condor');
let ml = A.maxLossCell(strangle, k);
ok(ml.unbounded && /^UNBOUNDED/.test(ml.html) && ml.value === null, 'short strangle max loss = UNBOUNDED (not blank, not 0)');

const noAction = { legs: [{ type: 'CE', strike: 22750, premium: 10 }, { type: 'PE', strike: 22050, premium: 12 }] };
ok(!A.classify(noAction).defined && A.classify(noAction).shorts === 2, 'legs with no action count as SELL (same default the payoff POST uses)');

const lyingEngine = { ...strangle, maxLoss: 5000 };
ml = A.maxLossCell(lyingEngine, A.classify(lyingEngine));
ok(ml.unbounded && /UNBOUNDED/.test(ml.html) && /✗ engine sent/.test(ml.html), 'a finite maxLoss on an uncovered structure is shown as ✗, max loss stays UNBOUNDED');

const condor = { legs: [L('SELL', 'CE', 22750, 30), L('BUY', 'CE', 22850, 15), L('SELL', 'PE', 22050, 28), L('BUY', 'PE', 21950, 23)], maxLoss: 5200, definedRisk: true };
k = A.classify(condor); ml = A.maxLossCell(condor, k);
ok(k.defined && k.name === 'IRON CONDOR' && !k.mismatch, '4-leg payload (two shorts + two same-side wings) → IRON CONDOR, defined');
ok(!ml.unbounded && ml.value === 5200 && /5,200/.test(ml.html), 'iron condor max loss = the engine number (₹5,200)');
const condorNoML = { ...condor, maxLoss: undefined };
ml = A.maxLossCell(condorNoML, A.classify(condorNoML));
ok(ml.html === 'NOT SENT' && ml.value === null && ml.cls === 'warn', 'defined structure with no maxLoss → NOT SENT (amber), never 0');

const wrongWings = { legs: [L('SELL', 'CE', 22750, 10), L('SELL', 'PE', 22050, 12), L('BUY', 'PE', 21950, 5), L('BUY', 'PE', 21900, 4)], definedRisk: true };
k = A.classify(wrongWings);
ok(!k.defined && k.ceOpen && !k.peOpen, 'MATH: 2 shorts + 2 bought PUTS → call side naked → UNDEFINED (the old any-2-longs rule said defined)');
ok(k.mismatch === true, 'engine definedRisk=true against naked legs is flagged as a mismatch');
ok(A.maxLossCell(wrongWings, k).unbounded, '…and its max loss is UNBOUNDED');
const shortCallOnly = { legs: [L('SELL', 'CE', 22750, 10)] };
k = A.classify(shortCallOnly);
ok(!k.defined && k.ceOpen && !k.peOpen && A.maxLossCell(shortCallOnly, k).unbounded, 'a lone short call is unbounded (right tail only)');
const bearCall = { legs: [L('SELL', 'CE', 22750, 10), L('BUY', 'CE', 22850, 4)], maxLoss: 390 };
ok(A.classify(bearCall).defined, 'a short call covered by a bought call is defined');

/* ── PoP: never a bare 100% ───────────────────────────────────────────────────────────── */
const strip = (h) => String(h).replace(/<[^>]+>/g, '');
ok(A.popTxt(99.9) === '≥99%' && A.popTxt(100) === '≥99%' && A.popTxt(99) === '≥99%', 'PoP 99/99.9/100 → "≥99%"');
ok(A.popTxt(86.34) === '86.3%', 'PoP 86.34 → "86.3%"');
ok(/tok-dash/.test(A.popTxt(null)) && /tok-dash/.test(A.popTxt(undefined)) && !/0/.test(strip(A.popTxt(null))), 'PoP null → "—", not 0%');
ok(A.sliderTxt(99) === '≥99%' && A.sliderTxt(75) === '75%', 'slider label tops out at "≥99%"');
ok(/id="popSlider"[^>]*max="99"/.test(page), 'the PoP slider max is 99 (it read a bare "100%" at max)');
ok(!/[^≥\d]100%/.test(code), 'no bare "100%" string in the page code');

/* ── lot: engine number cross-checked against the registry ────────────────────────────── */
ctx.api.setInst('NIFTY');
ok(/65/.test(A.lotCheck(65)) && /✓/.test(A.lotCheck(65)), 'engine lot 65 = registry 65 → ✓');
ok(/✗ registry 65/.test(A.lotCheck(75)), 'engine lot 75 vs registry 65 → ✗ registry 65');
ok(/tok-dash/.test(A.lotCheck(null)), 'missing lot → "—", never a literal');
ctx.api.setInst('SENSEX');
ok(/registry \?/.test(A.lotCheck(20)), 'registry has no lot → "registry ?" badge, not a guess');
ok(!/lot\s*[:=]\s*\d|\|\|\s*(65|75|30|20|15|25)\b/.test(code), 'no literal lot fallback in the page code');
ok(/src="\/js\/instrument-meta\.js"/.test(page), 'instrument-meta.js (generated from the registry) is loaded');

/* ── expiry: from the engine, never a hardcoded weekday ───────────────────────────────── */
ok(!/\b(Mon|Tue|Wed|Thu|Fri)(day|sday|nesday|rsday)?\b/.test(code), 'no expiry weekday name in the page code (NIFTY/SENSEX were once swapped)');
ok(/scanData\.daysToExpiry/.test(code) && /ic\.daysToExpiry/.test(code), 'DTE shown from the engine payload');

/* ── payoff hover %, sorting, escaping ────────────────────────────────────────────────── */
ok(A.pfPct(-26901, 1651) === -1629 && A.pfPct(700, 1400) === 50, 'hover % = P&L ÷ engine max profit');
ok(A.pfPct(500, null) === null && A.pfPct(500, 0) === null, 'no max profit → no %, not 0%');
const rows = [{ pop: 80 }, { pop: null }, { pop: 95 }];
ok(JSON.stringify(rows.slice().sort(A.cmpBy('pop', -1)).map((r) => r.pop)) === '[95,80,null]', 'sort desc: missing PoP last');
ok(JSON.stringify(rows.slice().sort(A.cmpBy('pop', 1)).map((r) => r.pop)) === '[80,95,null]', 'sort asc: missing PoP still last');
ok(A.esc(EVIL) === '&lt;img src=x onerror=alert(1)&gt;' && A.esc(null) === '', 'esc() neutralises HTML; null → ""');
ok(/scanError\('Scan failed', d\.error\)/.test(code) && /\$\{esc\(title\)\}<\/b>\$\{esc\(detail\)\}/.test(code), 'scan error text is escaped (it went raw into innerHTML)');
ok(/esc\(ic\.riskNote\)/.test(code) && /esc\(\(e && e\.message\)/.test(code), 'engine riskNote and exception text are escaped');
ok(!/onclick='sellOne\(\$\{JSON\.stringify/.test(code) && /onclick="sellOne\(\$\{i\}, this\)"/.test(code), 'SELL carries a row index, not raw JSON in an attribute');

/* ── source contract ──────────────────────────────────────────────────────────────────── */
const IDS = ['tbMode', 'tbSpot', 'warnBar', 'popSlider', 'popValLbl', 'minPremInput', 'sortMode', 'scanInfo', 'scanBody', 'icCard', 'payoffChart', 'bookList', 'bookCredit'];
ok(IDS.every((id) => page.includes('id="' + id + '"')), 'all 13 contract IDs present');
['ctxIV', 'ctxDTE', 'autoState', 'autoPaperBtn', 'sellStructBtn', 'pfSub', 'pfTip', 'pfA11y'].forEach((id) => assert.ok(page.includes('id="' + id + '"'), id));
ok(true, 'the other original IDs (ctxIV, ctxDTE, autoState, autoPaperBtn, sellStructBtn, pfSub, pfTip, pfA11y) kept');
const eps = [...new Set((code.match(/\/api\/[a-z0-9\-/]+/gi) || []))].sort();
ok(JSON.stringify(eps) === JSON.stringify(['/api/pop/close', '/api/pop/payoff', '/api/pop/scan', '/api/pop/sell', '/api/pop/status']), 'only the 5 original /api/pop endpoints: ' + eps.join(' '));
ok(/paperOnly: true,\s*source: 'pop-manual'/.test(code) && /paperOnly: true, source: auto \? 'pop-auto' : 'pop-manual'/.test(code), 'both sell payloads keep paperOnly:true and their source');
ok(!/confirmLive|\/api\/(order|execute|place)/i.test(code), 'no live / order / execute action');
ok(!/exitPremium:\s*0\b/.test(code) && /exitPremium: x/.test(code), 'MATH: CLOSE no longer books the whole credit as profit (exitPremium: 0 removed, the price is asked)');
ok(!/\balert\(/.test(code), 'no alert()');
ok(!/catch\s*\(\s*\w*\s*\)\s*\{\s*\}/.test(code) && !/\.catch\(\s*\(\)\s*=>/.test(code), 'no silent catch');
ok((code.match(/agCatch\('pop\./g) || []).length >= 10, 'catches are counted by agCatch (pop.* tags)');
ok(/data-fit/.test(page), 'data-fit marker kept (owner rule 2026-10-12: the page scrolls at 1366 / 390, nothing scrolls inside)');
ok(/0 wins in 26/.test(page) && /gross/.test(page), 'the 0/26 backtest warning and the "gross" label are on the page');
ok(/\.sr-only\{/.test(page), '.sr-only is defined (the chart summary used to print on screen)');
ok(/expiry only \(no T\+0 from the API\)/.test(code), 'payoff is labelled expiry-only; no fake T+0 line');
ok(/k\.peOpen\) arrow\(/.test(code) && /k\.ceOpen\) arrow\(/.test(code), 'unbounded-tail arrows are drawn per open side');

console.log(`\nui-pop: ${pass} passed`);
