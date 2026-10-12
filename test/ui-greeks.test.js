/**
 * ui-greeks — T110 greeks.html vs PROMPT-greeks-tab-v2.md (docs/233-UI-FOLLOWUPS.md "T110 greeks.html vs its prompt").
 * Run: node test/ui-greeks.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: the page's own functions are cut out of the inline <script> and run in a vm against a stub DOM, fed
 * by the REAL payoff-engine.buildPayoff (the same engine POST /api/strategy/payoff calls) — no copy of the logic here:
 *   · short-leg signs: short call delta < 0, short option theta > 0, vega < 0 — in the engine AND as rendered;
 *   · position Greek = per-unit × side × lots × lot (legPosGreek; engine 2 lots = 2× 1 lot; lot 65 = 65× lot 1);
 *   · a missing premium is "—" everywhere P&L appears (board, expiry column, reading, chain button), never ₹0;
 *   · units are labelled (₹/day, ₹ per +1 point, ₹ per +1 vol point, ₹/unit, per-unit chain, /1.00vol);
 *   · all-zero chain Greeks are unknown at any premium; IV 0 = NO IV; placeholder IV = ESTIMATED; PoP never 100%;
 *   · lot mismatch between engine and registry blocks the ₹ board; escaping of server strings.
 * Source half: element IDs and the 6 endpoints kept; lotSize is sent; no order action; no silent catch;
 * no ivPercentile/ivRank/GEX; no literal lot; no `Number(p.premium)||0`.
 * Browser half (1366/390, dark+light, no page scroll, console) is a headless Edge run — reports/ui/2026-10-12/t110-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const payoffEngine = require('../payoff-engine');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const page = fs.readFileSync(path.join(PUB, 'greeks.html'), 'utf8');
const inline = (page.match(/<script>([\s\S]*?)<\/script>/) || [])[1] || '';
const code = inline.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const EVIL = '<img src=x onerror=alert(1)>';

console.log('ui-greeks (T110: short-leg signs, qty×lot, missing premium "—", units, honesty flags, IDs/endpoints, escaping)');

function cut(name) {
  let i = inline.indexOf('function ' + name + '(');
  if (i < 0) {
    i = inline.indexOf('const ' + name + ' ');
    if (i < 0) throw new Error('not found: ' + name);
    const e = inline.indexOf('\n', i); return inline.slice(i, e);   // one-line consts
  }
  let d = 0, j = inline.indexOf('{', i);
  for (; j < inline.length; j++) { if (inline[j] === '{') d++; else if (inline[j] === '}') { d--; if (!d) break; } }
  return inline.slice(i, j + 1);
}

// stub DOM: every id is a plain object; innerHTML/textContent/className are just fields
const els = {};
const el = id => els[id] || (els[id] = { id, innerHTML: '', textContent: '', className: '', value: 'NIFTY' });
const win = { instLot: (i) => ({ NIFTY: 65 })[i] ?? null };
const ctx = { window: win, document: {}, Number, Math, String, Array, JSON, isFinite, console, Set, Object };
vm.createContext(ctx);
vm.runInContext([
  'let legs = []; let chain = null, prefill = null, payoff = null; let spot = 22400, atm = 22400, dte = 2;',
  'const $ = id => __el(id);',
  "const fmtN = v => Number(v).toLocaleString('en-IN');",
  'const inst = () => $("instSel").value;',
  'const _err = {}; const agCatch = () => {};',
  'function renderChain(){} function recompute(){}',
  cut('lot'), cut('DASH'), cut('has'), cut('rupee'), cut('rupeeTxt'), cut('rupAbs'), cut('sgnNum'), cut('esc'),
  cut('premOk'), cut('popTxt'), cut('legPosGreek'), cut('PLACEHOLDER_IVS'), cut('ivIsEstimated'), cut('ivBadge'),
  cut('greekUnknown'), cut('addLeg'), cut('legDeltaCell'), cut('renderLegs'), cut('anyIvEstimated'),
  cut('missingPremium'), cut('lotMismatch'), cut('renderBoard'), cut('MOVES'), cut('IVSH'), cut('expiryPnlAt'),
  cut('taylorPnl'), cut('scenarioGrid'), cut('repricedPnl'), cut('renderScenarios'), cut('ivBreakeven'),
  'this.api = { has, rupee, sgnNum, esc, premOk, popTxt, legPosGreek, ivIsEstimated, ivBadge, greekUnknown, addLeg,',
  '  renderLegs, renderBoard, renderScenarios, missingPremium, lotMismatch, ivBreakeven, scenarioGrid, repricedPnl,',
  '  set: (k, v) => { if (k === "legs") legs = v; else if (k === "payoff") payoff = v; else if (k === "chain") chain = v; },',
  '  get legs() { return legs; } };',
].join('\n'), Object.assign(ctx, { __el: el }));
const A = ctx.api;
const engine = (lg, lotSize = 65) => payoffEngine.buildPayoff(lg, { spot: 22400, dteDays: 2, lotSize, applyCosts: false, pricing: 'ltp' });
const strip = s => String(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

// ── 1. short-leg signs: the engine ────────────────────────────────────────────────────────────────
const shortCE = engine([{ side: 'SELL', type: 'CE', strike: 22500, premium: 80, lots: 1, iv: 14.5 }]);
const longCE = engine([{ side: 'BUY', type: 'CE', strike: 22500, premium: 80, lots: 1, iv: 14.5 }]);
const shortPE = engine([{ side: 'SELL', type: 'PE', strike: 22300, premium: 70, lots: 1, iv: 14.5 }]);
ok(shortCE.greeks.delta < 0, `engine: short call delta is negative (${shortCE.greeks.delta})`);
ok(shortCE.greeks.theta > 0 && shortPE.greeks.theta > 0, `engine: short options earn theta (CE ${shortCE.greeks.theta}, PE ${shortPE.greeks.theta} ₹/day)`);
ok(shortCE.greeks.vega < 0 && shortPE.greeks.vega < 0, 'engine: short options are short vega');
ok(shortCE.greeks.gamma < 0, 'engine: short option gamma is negative');
ok(shortPE.greeks.delta > 0, 'engine: short put delta is positive');
ok(longCE.greeks.theta < 0 && longCE.greeks.delta > 0, 'engine: long call theta negative, delta positive (label check on a known long)');

// ── 2. short-leg signs: as the page renders them ─────────────────────────────────────────────────
A.set('legs', [{ side: 'SELL', type: 'CE', strike: 22500, premium: 80, lots: 1, iv: 14.5, ivSource: 'feed' }]);
A.set('payoff', shortCE);
A.renderBoard();
const board = strip(els.greekBoard.innerHTML);
ok(/Net Theta \+\d/.test(board), 'board: short call theta shows "+" (seller earns)');
ok(/Net Delta −\d/.test(board), 'board: short call delta shows "−"');
ok(/Net Gamma −0\.\d{4}/.test(board), 'board: gamma keeps 4 decimals and its "−" sign (was capped at 3 by toLocaleString)');
ok(/Net Vega −\d/.test(board), 'board: short vega shows "−"');
ok(/class="g-val pos">\+/.test(els.greekBoard.innerHTML), 'board: positive theta is coloured as gain');
ok(/premium-seller/.test(els.verdict.innerHTML), 'verdict: short call reads as a premium-seller setup');
ok(!/costs \+₹|costs about −₹/.test(els.verdict.innerHTML), 'verdict: a cost is never printed with a "+" sign (was "IV costs +₹8")');

A.set('legs', [{ side: 'SELL', type: 'CE', strike: 22500, premium: 80, lots: 1, iv: 15, ivSource: 'feed' }]);
A.renderBoard();
ok(/ESTIMATED — verdict withheld/.test(els.verdict.innerHTML) && !/premium-seller/.test(els.verdict.innerHTML), 'verdict: an estimated IV (placeholder 15.00) stops the reading (§4.1)');

// ── 3. qty × lot aggregation ─────────────────────────────────────────────────────────────────────
ok(A.legPosGreek(0.3, 'SELL', 2, 65) === -39, 'legPosGreek: per-unit 0.30 × SELL × 2 lots × 65 = −39');
ok(A.legPosGreek(-0.25, 'BUY', 1, 65) === -16.25, 'legPosGreek: long put keeps the put\'s negative delta');
ok(A.legPosGreek(0.3, 'SELL', 2, null) === null && A.legPosGreek(null, 'SELL', 1, 65) === null, 'legPosGreek: unknown lot or Greek → null, never 0');
const two = engine([{ side: 'SELL', type: 'CE', strike: 22500, premium: 80, lots: 2, iv: 14.5 }]);
ok(Math.abs(two.greeks.theta - 2 * shortCE.greeks.theta) <= 1, 'engine: 2 lots = 2 × the 1-lot theta');
const unit = engine([{ side: 'SELL', type: 'CE', strike: 22500, premium: 80, lots: 1, iv: 14.5 }], 1);
ok(Math.abs(shortCE.greeks.vega - 65 * unit.greeks.vega) <= 65, 'engine: lot 65 = 65 × the per-unit vega');
ok(/lotSize:\s*L/.test(code) && /\.\.\.\(L != null \? \{ lotSize: L \} : \{\}\)/.test(code), 'recompute SENDS the registry lot (server used `meta.lotSize || 1` before)');
A.set('payoff', Object.assign({}, shortCE, { lotSize: 1 }));
A.renderBoard();
ok(A.lotMismatch() && /Lot mismatch/.test(els.greekBoard.innerHTML) && !/Net Theta/.test(els.greekBoard.innerHTML), 'engine lot ≠ registry lot → ₹ board withheld');
A.set('chain', { strikes: [{ strike: 22500, ce: { ltp: 80, delta: 0.3, gamma: 0.001, theta: -9, vega: 11, iv: 14.5, ivSource: 'feed' } }] });
A.set('legs', [{ side: 'SELL', type: 'CE', strike: 22500, premium: 80, lots: 2, iv: 14.5, ivSource: 'feed' }]);
A.renderLegs();
ok(/−39\.00/.test(els.legsBody.innerHTML), 'legs table: per-leg position delta of a short call reads −39.00 ₹/pt');

// ── 4. missing premium → "—", never ₹0 ───────────────────────────────────────────────────────────
A.set('legs', []);
A.addLeg(22500, 'CE', 0, 14.5, 'feed');
ok(A.legs[0].premium === null, 'addLeg: chain ltp 0 → premium null (was +0.00)');
A.set('legs', []); A.addLeg(22500, 'CE', null, null, null);
ok(A.legs[0].premium === null && A.legs[0].iv === null, 'addLeg: ltp null → premium null; IV null stays null');
A.set('legs', [{ side: 'SELL', type: 'CE', strike: 22500, premium: null, lots: 1, iv: 14.5, ivSource: 'feed' }]);
const noPremPayoff = engine([{ side: 'SELL', type: 'CE', strike: 22500, premium: 0, lots: 1, iv: 14.5 }]);
A.set('payoff', noPremPayoff);
A.renderLegs(); A.renderBoard(); A.renderScenarios();
ok(/NO PREMIUM/.test(els.legsBody.innerHTML) && !/₹0\.00/.test(els.legsBody.innerHTML), 'legs: missing premium shows — + NO PREMIUM badge');
ok(/Net premium[\s\S]*?class="unknown">—/.test(els.greekBoard.innerHTML) && !/₹0\b/.test(strip(els.greekBoard.innerHTML).replace(/₹0\./g, '')), 'board: net premium "—", not ₹0');
ok(/P&amp;L withheld/.test(els.greekBoard.innerHTML) || /P&amp;L withheld/.test(els.verdict.innerHTML), 'board/verdict: says P&L is withheld');
const lastCells = (els.scTable.innerHTML.match(/<tr><td class="sc-row-lbl">[\s\S]*?<\/tr>/g) || []).map(r => (r.match(/<td[^>]*>[\s\S]*?<\/td>/g) || []).pop());
ok(lastCells.length === 5 && lastCells.every(c => /—/.test(c)), 'scenario: every At-expiry cell is "—" when a premium is missing');
ok(/withheld/.test(els.scReading.innerHTML) && !/turns at|between/.test(els.scReading.innerHTML), 'reading: no breakeven stated without a premium');
ok(A.has(0) && !A.premOk(0) && !A.premOk(null) && A.premOk(0.05), 'premOk: 0 and null are unknown, 0.05 is a price');
ok(!/Number\(p\.premium\)\s*\|\|\s*0/.test(code) && !/Number\(leg\.ltp\)\s*\|\|\s*0/.test(code), 'source: no `Number(p.premium)||0` / `Number(leg.ltp)||0`');
ok(/class="unknown">—/.test(A.rupee(null)) && /—/.test(A.sgnNum(undefined, 2)), 'rupee/sgnNum: null → "—"');

// ── 5. units labelled ────────────────────────────────────────────────────────────────────────────
A.set('legs', [{ side: 'SELL', type: 'CE', strike: 22500, premium: 80, lots: 1, iv: 14.5, ivSource: 'feed' }]);
A.set('payoff', shortCE); A.renderBoard();
const units = els.greekBoard.innerHTML;
ok(/₹ \/ day/.test(units) && /₹ per \+1 index point/.test(units) && /₹ per \+1 vol point/.test(units), 'board units: ₹/day, ₹ per +1 point, ₹ per +1 vol point');
ok(/Premium ₹\/unit/.test(page), 'legs header: premium is per unit');
ok(/per unit \(one share\), for a long\s+option/.test(page) && /\/1\.00vol/.test(page), 'chain: per-unit, long-option convention and /1.00 vol are labelled');
ok(/per-unit Greek × side × lots × lot/.test(page), 'board subtitle states position = per-unit × side × lots × lot');

// ── 6. honesty flags ─────────────────────────────────────────────────────────────────────────────
ok(A.greekUnknown({ ltp: 2589.8, delta: 0, gamma: 0, theta: 0, vega: 0 }), 'all-zero Greeks are unknown even at ltp ₹2,589 (live NIFTY 20050 CE)');
ok(A.greekUnknown({ ltp: 0.4, delta: 0, gamma: 0, theta: 0, vega: 0 }) && !A.greekUnknown({ ltp: 0.4, delta: -0.0016, gamma: 0, theta: -1.6, vega: 0.07 }), 'illiquid all-zero unknown; real small Greeks kept');
ok(A.ivIsEstimated(15, 'feed') && A.ivIsEstimated(18.5, 'bsm') && !A.ivIsEstimated(18.5, 'feed') && A.ivIsEstimated(0, 'feed'), 'IV: placeholder 15 / bsm / 0 are ESTIMATED; feed 18.5 is not');
ok(/NO IV/.test(A.ivBadge(0, 'feed')) && /EST/.test(A.ivBadge(18, 'bsm')), 'ivBadge: IV 0 = NO IV, bsm = EST');
ok(!/[">]/.test(A.ivBadge(18, EVIL).replace(/<span[^>]*title="[^"]*"[^>]*>EST<\/span>/, '')) && !A.ivBadge(18, EVIL).includes('<img'), 'ivBadge: ivSource escaped in the tooltip');
ok(A.popTxt(99.9) === '≥99%' && A.popTxt(100) === '≥99%' && A.popTxt(72.34) === '72.3%' && /—/.test(A.popTxt(null)), 'PoP: never a bare 100%; null "—"');
ok(A.ivBreakeven({ theta: 200, vega: -8 }) === 25 && A.ivBreakeven({ theta: -5, vega: 8 }) === null, 'ivBreakeven: θ ÷ |ν| for a short-vol book, null otherwise');

// ── 7. escaping ──────────────────────────────────────────────────────────────────────────────────
ok(A.esc(EVIL) === '&lt;img src=x onerror=alert(1)&gt;', 'esc escapes HTML');
A.set('payoff', { available: false, reason: EVIL }); A.renderBoard();
ok(!els.greekBoard.innerHTML.includes('<img'), 'engine `reason` is escaped');
A.set('payoff', Object.assign({}, shortCE, { maxLossLabel: EVIL, netType: EVIL })); A.renderBoard();
ok(!els.greekBoard.innerHTML.includes('<img'), 'engine maxLossLabel / netType are escaped');
ok(!/onclick="addLeg\([^)]*ivSource/.test(page) && /onclick="addFromChain\(/.test(page), 'chain button passes only strike + type (no server string in onclick)');

// ── 8. source contract ───────────────────────────────────────────────────────────────────────────
const IDS = ['instSel', 'bookBtn', 'ctxLine', 'legsBody', 'greekBoard', 'verdict', 'scTable', 'scReading', 'scNote',
  'pfSub', 'pfBanner', 'pfCanvas', 'pfTip', 'pfA11y', 'chainScroll', 'chainContent', 'h-pos', 'h-sc', 'h-pf', 'h-ch'];
ok(IDS.every(id => page.includes(`id="${id}"`)), `all ${IDS.length} element IDs kept`);
const EPS = ['/api/strategy/payoff/prefill?inst=', '/api/options/chain?instrument=', '/api/vix?inst=', '/api/pop/status', "'/api/strategy/payoff'"];
ok(EPS.every(e => code.includes(e)), 'endpoints kept: prefill, chain, vix, pop/status, POST strategy/payoff');
const apis = new Set((code.match(/\/api\/[a-z0-9\-/]+/gi) || []).map(s => s.replace(/\/$/, '')));
ok([...apis].every(a => ['/api/strategy/payoff/prefill', '/api/options/chain', '/api/vix', '/api/pop/status', '/api/strategy/payoff'].includes(a)), 'no new endpoint (' + [...apis].join(', ') + ')');
ok(!/\/api\/(nifty|banknifty)\/options\/analytics/.test(code), 'never the hardcoded-delta analytics endpoints');
ok(!/\/api\/pop\/(sell|close)|placeOrder|\/execute/.test(code), 'no order / sell / close / execute action');
ok((code.match(/method:'POST'/g) || []).length === 1, 'exactly one POST — the pure payoff calculation');
ok(!/ivPercentile|ivRank/.test(code) && !/\bGEX\b|gammaWall|dealerGamma/i.test(code.replace(/No GEX[^\n]*/g, '')), 'no ivPercentile/ivRank/GEX in the code');
ok(!/catch\s*\(\s*_?\s*\)\s*\{\s*\}/.test(code) && !/catch\s*\(_\)/.test(code), 'no silent catch (agCatch)');
ok(!/\|\|\s*(75|65|25|15|20|30)\b/.test(code) && !/lotSize\s*=\s*\d/.test(code), 'no literal lot fallback');
ok(/data-fit/.test(page) && /\/js\/fit\.js/.test(page) && /\/js\/rail\.js/.test(page) && /\/js\/ui-kit\.js/.test(page), 'current kit: data-fit, fit.js, rail.js, ui-kit.js');
ok(/MutationObserver\(\(\) => drawPayoff\(\)\)/.test(code), 'canvas redraws when the top-bar theme toggle flips data-theme');

// ── 6. T116: scenarios[] (S1 T74, live since 16:18 2026-10-12). Shape from the SAME engine the POST route runs, on the
//       real 17:09 NIFTY spot — generated locally, never POSTed live (test/fixtures/ui-live-2026-10-12/strategy-payoff.engine.json)
{
  const PF = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-live-2026-10-12', 'strategy-payoff.engine.json'), 'utf8'));
  const grid = A.scenarioGrid();
  ok(grid.length === 30 && grid.length <= 50 && grid.every(g => [-2, -1, 0, 1, 2].includes(g.dSpotPct) && [-2, 0, 2].includes(g.dIvPts) && [0, 1].includes(g.days)), 'the POST asks for MOVES × IVSH × {0,1 day} = 30 scenarios (engine cap 50)');
  ok(/scenarios: scenarioGrid\(\)/.test(code), 'recompute() sends scenarios: scenarioGrid() in the payoff body');
  ok(PF.scenarios.length === 30 && typeof PF.scenarioBasisGap === 'number' && PF.keys.includes('scenarios'), 'engine shape: scenarios[30] rows + scenarioBasisGap');
  const live = engine([{ side: 'SELL', type: 'CE', strike: 22500, premium: 80, lots: 1, iv: 14.5 }, { side: 'SELL', type: 'PE', strike: 22300, premium: 70, lots: 1, iv: 14.5 }]);
  const withSc = payoffEngine.buildPayoff([{ side: 'SELL', type: 'CE', strike: 22500, premium: 80, lots: 1, iv: 14.5 }, { side: 'SELL', type: 'PE', strike: 22300, premium: 70, lots: 1, iv: 14.5 }],
    { spot: 22400, dteDays: 2, lotSize: 65, applyCosts: false, pricing: 'ltp', scenarios: grid });
  A.set('legs', [{ side: 'SELL', type: 'CE', strike: 22500, premium: 80, lots: 1, iv: 14.5, ivSource: 'feed' }, { side: 'SELL', type: 'PE', strike: 22300, premium: 70, lots: 1, iv: 14.5, ivSource: 'feed' }]);
  A.set('payoff', withSc);
  ok(Math.abs(A.repricedPnl(0, 0, 0)) < 1e-9, 'a cell = row.pnl − scenarioBasisGap, so 0% / IV 0 / today is exactly ₹0 change from now');
  const row = withSc.scenarios.find(r => r.dSpotPct === 2 && r.dIvPts === 2 && r.days === 1);
  ok(Math.abs(A.repricedPnl(2, 2, 1) - (row.pnl - withSc.scenarioBasisGap)) < 1e-9, '+2% / IV +2 / +1 day = that engine row\'s pnl − basis gap (' + (row.pnl - withSc.scenarioBasisGap).toFixed(2) + ')');
  A.renderScenarios();
  ok(/>MODEL</.test(els.scTable.innerHTML) && /sc-rep/.test(els.scTable.innerHTML) && /Black-Scholes re-price/.test(els.scNote.innerHTML), 'with scenarios[] the grid is labelled MODEL (re-price), cells marked, note says so');
  A.set('payoff', live); A.renderScenarios();
  ok(A.repricedPnl(0, 0, 0) === null && />EST</.test(els.scTable.innerHTML) && !/sc-rep/.test(els.scTable.innerHTML) && /second-order estimate/.test(els.scNote.innerHTML), 'an engine without scenarios[] → the Taylor estimate, labelled EST, as before');
  A.set('payoff', Object.assign({}, withSc, { scenarios: withSc.scenarios.map(r => Object.assign({}, r, { pnl: null })) }));
  ok(A.repricedPnl(1, 0, 0) === null, 'a row with pnl null (a leg without premium) is not used — Taylor instead, never ₹0');
}

console.log(`\n${pass} passed`);
