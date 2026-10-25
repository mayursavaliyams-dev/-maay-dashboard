/**
 * ui-money-math — T111 money-math audit of the remaining P&L pages (docs/233-UI-FOLLOWUPS.md "T111 Money-math audit").
 * Run: node test/ui-money-math.test.js
 *
 * @test:regression @test:unit
 *
 * Same bug classes T108 (strategy), T109 (pop) and T110 (greeks) found, now checked on every other page that
 * prices money. Each page's OWN functions are cut out of its inline <script> and run in a vm — no copy of the
 * logic lives here:
 *   payoff.html         short straddle profit capped / loss UNBOUNDED; long call profit UNBOUNDED ▲ (engine sends a
 *                       clipped ₹); wings per side; missing premium → null, never ₹0; PoP ≥99% / ≤1%; no lot 65 guess
 *   trade.html          missing price is not the entry; stale price → EXIT asks, never 0; strangle credit/maxLoss are
 *                       per unit (× qty × lot); naked strangle = UNBOUNDED
 *   dashboard.html      watchlist BUY: no ₹0, no stale quote, no BANKNIFTY → SENSEX book, no fake lots:1; closed-trade
 *                       check: missing field ≠ ✓; null pnl → PARTIAL; failed fetch → UNAVAILABLE; PoP ≥99%
 *   quant.html          null money "₹—"; MIXED UNITS badge when the strangle book is mixed
 *   strangle-monitor    per-unit credit → position ₹; naked = UNBOUNDED; IV pct is a percent; null P&L "₹—"
 *   home.html           today's total names a missing book and says PARTIAL
 *   agents.html         null lastCost does not book the credit as profit; null money "₹—"
 *   pattern-signals     naked SELL leg = UNBOUNDED unless a same-type bought wing
 *   fno-2x.html         multiple from a 0 previous premium is "—X", not InfinityX
 * Static half across public/: no POST body with a 0 price by default; no bare PoP "%" concatenation.
 * Browser half (1366/390, console, page scroll) is a headless Edge run — reports/ui/2026-10-12/t111-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const read = f => fs.readFileSync(path.join(PUB, f), 'utf8');
const inlineOf = html => {
  const out = []; const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi; let m;
  while ((m = re.exec(html))) { const a = m[1] || ''; if (/src=|text\/plain|application\/json/.test(a)) continue; out.push(m[2]); }
  return out.join('\n');
};
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/* Cut `function name(` (brace-matched) or a one-line `const name = …;` out of a script. */
function cutter(src) {
  return function cut(name) {
    let i = src.indexOf('function ' + name + '(');
    if (i < 0) {
      const m = new RegExp('(const|let|var) ' + name + '\\s*=').exec(src);
      if (!m) throw new Error('not found: ' + name);
      i = m.index; const e = src.indexOf(';\n', i); return src.slice(i, e + 1);
    }
    let d = 0, j = src.indexOf('{', src.indexOf(')', i));
    for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}') { d--; if (!d) break; } }
    return src.slice(i, j + 1);
  };
}
function load(file, names, pre, extraCtx) {
  // CRLF checkout (every public/*.html is CRLF): normalize to LF before cutting, same as ui-dash-trade 2b9c00bd.
  // Without this the `;` + LF terminator is never found and the wrong slice is cut (const inr lost -> inr is not defined).
  let src = inlineOf(read(file)); src = src.split("\r\n").join("\n");
  const cut = cutter(src);
  const ctx = Object.assign({ Number, Math, String, Object, Array, isFinite, parseFloat, console, Date, JSON, window: {} }, extraCtx || {});
  vm.createContext(ctx);
  vm.runInContext((pre || '') + '\n' + names.map(cut).join('\n') + '\nthis.api = {' + names.join(',') + '};', ctx);
  return { api: ctx.api, src, code: strip(src), ctx };
}

console.log('ui-money-math (T111: unbounded sides, null premium ≠ ₹0, no 0/guessed price POSTs, per-unit vs position, PARTIAL sums, PoP ≥99%)');

/* ───────────────────────── payoff.html ───────────────────────── */
{
  const P = load('payoff.html', ['inr', 'premOf', 'popTxt', 'sideNet', 'shape', 'maxProfitCell', 'maxLossCell', 'chainQuote', 'fillOf', 'unpricedLegs'],
    "let PRICING = 'ltp'; let PREFILL = { strikes: [ { strike: 22400, ce: { ltp: 79.3, bid: 79.3, ask: 79.5, iv: 15.7 }, pe: { ltp: null, bid: null, ask: null, iv: null } } ] };");
  const A = P.api;
  const L = (side, type, strike, lots) => ({ side, type, strike, lots: lots || 1 });
  // engine replies measured live 2026-10-12 13:1x (POST /api/strategy/payoff, NIFTY lot 65)
  const straddle = { maxProfit: 8386.95, maxProfitLabel: 'limited (rises with drop)', maxLoss: -499074.55, unbounded: { upside: true, downside: true } };
  const longCall = { maxProfit: 502695.47, maxProfitLabel: 502695.47, maxLoss: -5211.28, unbounded: { upside: false, downside: false } };
  const condor = { maxProfit: 4000, maxProfitLabel: 4000, maxLoss: -9000, unbounded: { upside: false, downside: false } };
  const legsStraddle = [L('SELL', 'CE', 22400), L('SELL', 'PE', 22400)];
  ok(A.maxProfitCell(straddle, legsStraddle).txt === '₹8,387', 'payoff: short straddle max PROFIT is the capped credit ₹8,387, not "Unbounded"');
  ok(A.maxLossCell(straddle, legsStraddle).txt === 'UNBOUNDED', 'payoff: short straddle max LOSS is UNBOUNDED');
  ok(A.maxProfitCell(longCall, [L('BUY', 'CE', 22400)]).txt === 'UNBOUNDED ▲', 'payoff: MATH long call profit is UNBOUNDED ▲ (engine sent a clipped ₹5,02,695 with unbounded.upside=false)');
  const wrongWings = [L('SELL', 'CE', 22600), L('SELL', 'PE', 22200), L('BUY', 'PE', 22000), L('BUY', 'PE', 21900)];
  ok(A.maxLossCell({ maxLoss: -1000, unbounded: { upside: false, downside: false } }, wrongWings).txt === 'UNBOUNDED', 'payoff: wings PER SIDE — 2 bought puts do not cover the short call (even if the engine said bounded)');
  const ic = [L('SELL', 'CE', 22600), L('SELL', 'PE', 22200), L('BUY', 'CE', 22800), L('BUY', 'PE', 22000)];
  ok(A.maxLossCell(condor, ic).txt === '-₹9,000' && !A.maxLossCell(condor, ic).naked, 'payoff: real iron condor shows the engine max loss −₹9,000');
  ok(A.maxLossCell({ maxLoss: -504172, unbounded: { upside: false, downside: true } }, [L('SELL', 'PE', 22400)]).txt === 'UNBOUNDED', 'payoff: naked short put max loss is UNBOUNDED, not the −35 % curve edge');
  ok(A.maxProfitCell({ maxProfit: 466798, unbounded: {} }, wrongWings).txt.startsWith('≥ '), 'payoff: net long puts — profit shown as "≥ ₹X" (grows to index 0), not an exact max');
  ok(A.popTxt(100) === '≥99%' && A.popTxt(99.4) === '≥99%' && A.popTxt(0) === '≤1%' && A.popTxt(null) === '—' && A.popTxt(65.3) === '65.3%', 'payoff: PoP never a bare 100 % / 0 %; null is "—"');
  const q = A.chainQuote(22400, 'PE');
  ok(q.premium === null, 'payoff: MATH missing LTP → premium null (was `leg.ltp || 0` = a free ₹0 leg)');
  ok(A.fillOf({ side: 'SELL', premium: null, bid: null, ask: null }).fill === null, 'payoff: a leg with no premium and no book has fill null, not 0');
  ok(A.unpricedLegs([{ side: 'SELL', type: 'CE', strike: 22400, premium: 79.3 }, { side: 'SELL', type: 'PE', strike: 22400, premium: null }]).length === 1, 'payoff: compute() sees the unpriced leg and refuses');
  ok(A.premOf('') === null && A.premOf('0') === null && A.premOf('12.5') === 12.5, 'payoff: a typed blank / 0 premium is unknown, never ₹0');
  ok(!/lotSize:\s*65/.test(P.code) && /lotSize: null/.test(P.code), 'payoff: prefill failure no longer guesses lot 65 (null → nothing priced)');
  ok(/renderWithheld\(why\)/.test(P.code) && /a missing number is not ₹0/.test(P.src), 'payoff: withheld state is said in words');
  ok(!/catch\s*\(\s*_?\s*\)\s*\{\s*\}/.test(P.code), 'payoff: no silent catch');
}

/* ───────────────────────── trade.html ───────────────────────── */
{
  const T = load('trade.html', ['pos', 'num', 'inrS', 'priceState', 'exitBody', 'strangleRisk']);
  const A = T.api;
  ok(A.priceState({ currentPrice: null }, { entryPrice: 100, currentPrice: null }).ltp === null, 'trade: MATH no current price → null (was the ENTRY price → a confident +0.0 % / ₹0)');
  ok(A.priceState({ currentPrice: 90, stale: true, staleReason: 'x' }, {}).stale === true, 'trade: server stale:true is carried to the card');
  const fresh = A.exitBody({ ltp: 90, stale: false });
  ok(JSON.stringify(fresh) === '{"reason":"MANUAL"}', 'trade: fresh price → EXIT sends no price (server books its just-read LTP)');
  ok(A.exitBody({ ltp: 90, stale: true }, '') === null && A.exitBody({ ltp: null, stale: true }, '0') === null && A.exitBody({ ltp: null, stale: true }, null) === null, 'trade: MATH stale/unknown price + blank or 0 → nothing sent (never exitPrice 0)');
  ok(A.exitBody({ ltp: null, stale: true }, '55.5').exitPrice === 55.5, 'trade: stale price → the typed exit premium is sent');
  // live /api/strangle/status 2026-10-12: BANKNIFTY condor credit 124.9/unit, maxLoss 75.1/unit, qty 1, lot 30
  const condor = { structure: 'CONDOR', credit: 124.9, maxLoss: 75.1, qty: 1, lot: 30, ceWing: { strike: 56400 }, peWing: { strike: 54400 } };
  const k = A.strangleRisk(condor);
  ok(/credit ₹3,747/.test(k.credTxt) && /₹124\.9\/unit/.test(k.credTxt), 'trade: MATH condor credit is ₹3,747 for the position (₹124.9/unit × 1 × 30), not "₹124.9"');
  ok(/max loss ₹2,253/.test(k.lossTxt), 'trade: condor max loss ₹2,253 (75.1/unit × 30)');
  ok(A.strangleRisk({ structure: 'STRANGLE', credit: 150, maxLoss: null, qty: 1, lot: 65 }).lossTxt === 'max loss UNBOUNDED (naked short)', 'trade: naked strangle says UNBOUNDED (used to print no risk at all)');
  ok(!A.strangleRisk({ structure: 'CONDOR', credit: 100, maxLoss: 50, qty: 1, lot: 65, peWing: { strike: 1 } }).defined, 'trade: a condor missing its call wing is not defined risk (per side)');
  ok(/credit ₹150\/unit \(lot not sent/.test(A.strangleRisk({ structure: 'STRANGLE', credit: 150, qty: 1 }).credTxt), 'trade: lot missing → per-unit only, position ₹ unknown (no guess)');
  ok(A.inrS(null) === '₹—' && A.inrS(-893.3) === '−₹893', 'trade: null P&L is "₹—", not ₹0');
  ok(!/\?\?\s*p\.entryPrice\)/.test(T.code) && !/entry\s*\*\s*2\.5/.test(T.code), 'trade: no entry-price fallback for LTP, no guessed ×2.5 target');
  ok(!/catch\s*\(\s*_?\s*\)\s*\{\s*\}/.test(T.code), 'trade: no silent catch');
}

/* ───────────────────────── dashboard.html ───────────────────────── */
{
  const D = load('dashboard.html', ['inr', 'inrN', 'popPct', 'MQ_MAX_AGE_MS', 'MQ_BOOK', 'mqPrice', 'mqBuyPlan', 'tradeCheck', 'reconcileTrades']);
  const A = D.api, now = 1e12;
  ok(!A.mqBuyPlan('BANKNIFTY', 54600, 'PE', 300, now, now).ok, 'dashboard: MATH BANKNIFTY BUY refused (used to POST to the SENSEX book /api/position/enter)');
  ok(!A.mqBuyPlan('NIFTY', 22400, 'CE', 0, now, now).ok && !A.mqBuyPlan('NIFTY', 22400, 'CE', null, now, now).ok, 'dashboard: MATH no LTP → not sent (was `parseFloat(r.ltp)||0` → BUY @ ₹0)');
  ok(!A.mqBuyPlan('NIFTY', 22400, 'CE', 80, now - 60000, now).ok, 'dashboard: a 60 s old quote is refused, not sent as the entry price');
  const plan = A.mqBuyPlan('NIFTY', 22400, 'CE', 80, now - 2000, now);
  ok(plan.ok && plan.body.entryPrice === 80 && !('lots' in plan.body) && plan.url === '/api/nifty/position/enter', 'dashboard: fresh NIFTY BUY sends entryPrice 80, no fake lots:1, NIFTY route');
  ok(A.mqBuyPlan('SENSEX', 81000, 'PE', 120, now - 1000, now).url === '/api/position/enter', 'dashboard: SENSEX goes to the SENSEX book');
  const empty = A.tradeCheck({ inst: 'NIFTY' });
  ok(empty.complete === false && empty.mathOk === null && empty.reGross === null, 'dashboard: MATH a trade with nothing recorded is "incomplete", not ₹0 = ₹0 ✓');
  const good = A.tradeCheck({ lot: 65, qty: 2, entry: 100, exit: 110, charges: 40, pnl: 1260 });
  ok(good.complete && good.mathOk === true && good.contracts === 130, 'dashboard: complete trade re-checks (10 × 130 − 40 = 1,260 ✓)');
  ok(A.tradeCheck({ lot: null, qty: 2, entry: 100, exit: 110, charges: 40, pnl: 1260 }).mathOk === null, 'dashboard: missing lot is not defaulted to 1');
  ok(A.reconcileTrades(null, -20000).state === 'UNAVAILABLE', 'dashboard: failed /api/agents/trades → UNAVAILABLE (was 0 trades, ₹0, MISMATCH)');
  const R = A.reconcileTrades([{ lot: 65, qty: 1, entry: 100, exit: 90, charges: 40, pnl: -690 }, { lot: 65, qty: 1, entry: 50, exit: 60, charges: 40, pnl: null }], -690);
  ok(R.state === 'PARTIAL' && R.missing === 1 && R.sumNet === -690 && R.reconciles === null, 'dashboard: a null pnl makes the total PARTIAL (not counted as ₹0, not "reconciles")');
  ok(A.tradeCheck({ kind: 'CONDOR', credit: 136.1, exitCost: 199.1, lot: 20, qty: 1, charges: 100, pnl: -1360 }).mathOk === true, 'dashboard: a condor row re-checks as a SHORT credit ((136.1 − 199.1) × 20 − 100 = −1,360)');
  const capped = A.reconcileTrades([{ lot: 65, qty: 1, entry: 100, exit: 90, charges: 40, pnl: -690 }], -690, 131);
  ok(capped.state === 'PARTIAL' && capped.reconciles === null && capped.countGap, 'dashboard: a list of 1 trade against a 131-trade headline is PARTIAL, never "reconciles"');
  ok(A.popPct(99.96, 1) === '≥99%' && A.popPct(0, 0) === '≤1%' && A.popPct(null) === '—', 'dashboard: watchlist PoP never a bare 100 % / 0 %');
  ok(A.inrN(null) === '₹—' && A.inrN(undefined) === '₹—' && A.inrN(-893) === '-₹893', 'dashboard: null paper P&L is "₹—", not ₹0');
  ok(!/MQ_LOT = j\.lotSize \|\| 1/.test(D.code) && !/lots: 1, source:'watchlist'/.test(D.code), 'dashboard: no lotSize||1, no lots:1 in the BUY body');
}

/* ───────────────────────── quant.html ───────────────────────── */
{
  const Q = load('quant.html', ['known', 'inr', 'inrPlain', 'popTxt', 'mixedBadge']);
  const A = Q.api;
  ok(A.inr(null) === '₹—' && A.inr(undefined) === '₹—' && A.inr(-29630) === '-₹29,630', 'quant: null money "₹—" (was "+₹0" / "+₹NaN")');
  ok(A.mixedBadge({ allTime: { calc: { mixed: true, legacy: { trades: 7 } } } }).txt === 'MIXED UNITS', 'quant: MATH total that includes the mixed-unit strangle book is not "PAPER-VERIFIED"');
  ok(A.mixedBadge(null).txt === 'UNVERIFIED' && A.mixedBadge({ allTime: { calc: { mixed: false } } }).txt === 'PAPER-VERIFIED', 'quant: unknown → UNVERIFIED; clean → PAPER-VERIFIED');
  ok(A.popTxt(100) === '≥99%', 'quant: signal probability never a bare 100 %');
  ok(/All-time net \(all engines\)/.test(read('quant.html')), 'quant: the all-time total is no longer labelled as the biggest win\'s "Net P&L"');
  ok(!/unrealizedPnl \|\| 0/.test(Q.code) && !/catch \(_\) \{ return; \}/.test(Q.code), 'quant: no `unrealizedPnl || 0`, no silent load catch');
}

/* ───────────────────────── strangle-monitor.html ───────────────────────── */
{
  const S = load('strangle-monitor.html', ['smNum', 'smPos', 'smInr', 'smRisk', 'smIvPct', 'smLegacy']);
  const A = S.api;
  const k = A.smRisk({ structure: 'CONDOR', credit: 124.9, maxLoss: 75.1, qty: 1, lot: 30, ceWing: { strike: 56400 }, peWing: { strike: 54400 } });
  ok(Math.round(k.creditRs) === 3747 && Math.round(k.lossRs) === 2253 && k.defined, 'strangle-monitor: MATH per-unit credit/maxLoss → position ₹3,747 / ₹2,253');
  ok(!A.smRisk({ structure: 'STRANGLE', credit: 150, qty: 1, lot: 65 }).defined, 'strangle-monitor: naked strangle is not defined → UNBOUNDED row');
  ok(A.smIvPct(98) === 98 && A.smIvPct(0.98) === 98 && A.smIvPct(null) === null, 'strangle-monitor: IV percentile 98 is 98 % (page used to show 9800 %)');
  ok(A.smInr(null) === '₹—', 'strangle-monitor: null P&L "₹—" (was `netPnl || 0`)');
  ok(A.smLegacy({}) === true && A.smLegacy({ calcVersion: 2 }) === false, 'strangle-monitor: legacy (no lot) trades are flagged');
  ok(/UNBOUNDED <small>\(naked short/.test(S.src) && !/pos\.credit \|\| 0/.test(S.code) && !/marginRequired/.test(S.code), 'strangle-monitor: UNBOUNDED row present; no `credit || 0`; no non-existent marginRequired');
}

/* ───────────────────────── home.html ───────────────────────── */
{
  const H = load('home.html', ['todayTotal']);
  const A = H.api;
  const t = A.todayTotal(null, -893, 0);
  ok(t.partial && t.total === -893 && /signal paper/.test(t.miss.join()), 'home: MATH a null book is named and the total says PARTIAL (was silently added as 0)');
  ok(A.todayTotal(100, -50, 2).partial, 'home: signal-paper trades with no pnl make the total PARTIAL');
  ok(A.todayTotal(null, null, 0).total === null && !A.todayTotal(100, -50, 0).partial, 'home: both missing → null; both present → whole');
  ok(!/Number\(t\.pnl\) \|\| 0/.test(H.code) && !/\(spToday \|\| 0\) \+ \(riskToday \|\| 0\)/.test(H.code), 'home: no `pnl || 0`, no `(a||0)+(b||0)` sum');
}

/* ───────────────────────── agents.html ───────────────────────── */
{
  const G = load('agents.html', ['knownN', 'inr', 'condorUpnl', 'buyUpnl']);
  const A = G.api;
  ok(A.condorUpnl({ credit: 120, lastCost: null, qty: 1, lot: 65 }) === null, 'agents: MATH null current cost does not book the whole credit as profit');
  ok(A.condorUpnl({ credit: 120, lastCost: 100, qty: 1, lot: 65 }) === 1300, 'agents: condor uP&L = (120 − 100) × 1 × 65 = ₹1,300');
  ok(A.buyUpnl({ entry: 100, last: 0, qty: 1, lot: 65 }) === null && A.buyUpnl({ entry: 100, last: 110, qty: 1, lot: null }) === null, 'agents: no LTP / no lot → no P&L');
  ok(A.inr(null) === '₹—' && A.inr(NaN) === '₹—', 'agents: null / NaN money "₹—" (was "+₹0" / "+₹NaN")');
  ok(!/dayPnl \|\| 0/.test(G.code) && !/netPnl\|\|0/.test(G.code) && !/catch\(e\)\{ return; \}/.test(G.code), 'agents: no `|| 0` on money, no silent load catch');
}

/* ───────────────────────── pattern-signals.html / fno-2x.html ───────────────────────── */
{
  const PS = load('pattern-signals.html', ['shortRisk']);
  ok(PS.api.shortRisk({ action: 'SELL', type: 'CE', strike: 22600 }).txt === 'UNBOUNDED', 'pattern-signals: naked SELL CE shows max loss UNBOUNDED');
  ok(PS.api.shortRisk({ action: 'SELL', type: 'CE', pair: { action: 'SELL', type: 'PE' } }).txt === 'UNBOUNDED', 'pattern-signals: short strangle pair is still UNBOUNDED (per side)');
  ok(/^defined/.test(PS.api.shortRisk({ action: 'SELL', type: 'PE', pair: { action: 'BUY', type: 'PE', strike: 22000 } }).txt), 'pattern-signals: SELL PE + BUY PE wing is defined');
  ok(PS.api.shortRisk({ action: 'BUY', type: 'CE' }) === null, 'pattern-signals: a BUY leg has no short-risk row');
  const F = load('fno-2x.html', ['mx']);
  ok(F.api.mx({ multiple: Infinity, prev: 0 }) === '—X' && F.api.mx({ multiple: null, prev: 1 }) === '—X' && F.api.mx({ multiple: 3.2, prev: 0.8 }) === '3.2X', 'fno-2x: a multiple from a 0 / missing prev is "—X", not InfinityX');
}

/* ───────────────────────── static, all of public/ ───────────────────────── */
{
  const files = fs.readdirSync(PUB).filter(f => f.endsWith('.html')).concat(fs.readdirSync(path.join(PUB, 'js')).filter(f => f.endsWith('.js') && !/lightweight|highcharts|\.min\./.test(f)).map(f => 'js/' + f));
  const zeroPrice = [], barePop = [];
  for (const f of files) {
    const html = read(f); const code = strip(f.endsWith('.js') ? html : inlineOf(html));
    if (/(exitPrice|exitPremium|entryPrice|premium)\s*:\s*0\b/.test(code)) zeroPrice.push(f);
    // A bare PoP concatenation: `x.pop + '%'`, `${…pop…}%`, `${probabilityOfProfit}%`. Guarded formatters (≥99%) pass.
    const re = /(\.pop|\bpop|probabilityOfProfit|PoP)\)?\s*\+\s*['"]%|\$\{[^}]*(\.pop\b|probabilityOfProfit)[^}]*\}%/g; let m;
    while ((m = re.exec(code))) {
      if (f === 'capture.html' && /bouncePoP/.test(code.slice(Math.max(0, m.index - 12), m.index + m[0].length))) continue;   // server clamps bouncePoP to 5–85 (server.js _setupQualityForLowLeg input), cannot be 100
      barePop.push(f + ': ' + m[0]);
    }
  }
  ok(!zeroPrice.length, 'static: no page sends exitPrice / exitPremium / entryPrice / premium 0 by default' + (zeroPrice.length ? ' — ' + zeroPrice.join(', ') : ''));
  ok(!barePop.length, 'static: no page prints a bare PoP "%" (100 % possible)' + (barePop.length ? ' — ' + barePop.join(' | ') : ''));
}

console.log(`\nui-money-math: ${pass} passed`);
