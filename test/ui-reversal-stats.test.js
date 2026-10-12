/**
 * ui-reversal-stats — T69 REVERSAL STATS view of /iv-oi-ema.html (docs/233 "T69 Reversal stats").
 * Run: node test/ui-reversal-stats.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/reversal-stats.js in node, fed a hand-made object in the live
 * /api/iv-oi-ema/reversal/stats shape —
 *   · n < 30 (or enough:false) → "—", never a number;
 *   · the backend verdict is shown, and no good colour (class "up" / verdict "pass") appears unless that
 *     family's verdict.pass === true;
 *   · the equity curve comes only from stats.paper.trades[] (cumulative R in the backend's order); no list → says so;
 *   · best / worst use only combinations with n ≥ 30; fewer than 2 → "Not enough data";
 *   · every backend string is escaped; no trade-direction word.
 * Source half: the page loads the script and the view wires the stats endpoint without a silent catch.
 * Browser half (1366 / 390, no page scroll, no console errors): headless Edge, reports/ui/2026-10-12/t69-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const V = require(path.join(PUB, 'js', 'reversal-stats.js'));
const page = fs.readFileSync(path.join(PUB, 'iv-oi-ema.html'), 'utf8');
const view = fs.readFileSync(path.join(PUB, 'js', 'iv-oi-ema-view.js'), 'utf8');
const src = fs.readFileSync(path.join(PUB, 'js', 'reversal-stats.js'), 'utf8');
const TRADE_WORDS = /\b(CALL|PUT|BUY|SELL)\b/;

const cell = (n, pct, avgR, pf, extra) => Object.assign({ k: Math.round(n * pct / 100), n, pct, lo: pct - 4, hi: pct + 4, enough: n >= 30, text: Math.round(pct) + '% (n=' + n + ', ' + (pct - 4) + '–' + (pct + 4) + '%)', avgR, pf, totalR: avgR * n, maxDdR: 9.5, adj: { avgR: avgR - 0.07, pf: pf * 0.75 }, stress: { avgR: avgR - 0.13, pf: pf * 0.6 }, medianMaxMult: 1.07 }, extra || {});
const row = (key, n, avgR, pf) => ({ key, n, days: Math.min(n, 40), stock: cell(n, 31, 0.01, 1.0), ATM: cell(n, 5, avgR, pf), OTM1: cell(n, 6, avgR - 0.04, pf - 0.06) });
function make(opts) {
  opts = opts || {};
  const verdict = { pass: !!opts.pass, n: 413, pf: opts.pass ? 1.52 : 0.576, pfAdj: opts.pass ? 1.31 : 0.427, text: opts.pass ? 'PF after costs 1.52 ≥ 1.3 → gate passed' : 'PF after costs 0.576 < 1.3 → no live alerts for this family (spec Phase 4)' };
  const combos = opts.combos || [row('1+2+3+4+8+9+10', 361, opts.pass ? 0.21 : -0.116, opts.pass ? 1.6 : 0.574), row('1+2+3+5+8+9+10', 21, 0.4, 2.1), row('1+3+4+5+8+9+10', 5, 0.9, 3.0)];
  return {
    ok: true,
    stats: {
      ok: true, generatedAt: '2026-10-09T13:30:29.572Z',
      backtest: {
        verdict,
        families: {
          SPEC: { oos: { n: 426, days: 122, stock: cell(426, 31, -0.013, 0.979), ATM: cell(413, 5, opts.pass ? 0.2 : -0.115, opts.pass ? 1.52 : 0.576), OTM1: cell(413, 6, -0.158, 0.516) }, verdict, perFold: [{ fold: 1, test: '2026-04-08→2026-06-08', n: 123, days: 38, stock: cell(123, 29, -0.05, 0.9), ATM: cell(116, 4, -0.09, 0.65), OTM1: cell(116, 6, -0.1, 0.63) }, { fold: 2, test: 'x', n: 12, days: 5, stock: cell(12, 30, 0.1, 1.2), ATM: cell(12, 9, 0.3, 1.9), OTM1: cell(12, 9, 0.3, 1.9) }] },
          TRAINSEL: { oos: { n: 110, days: 59, stock: cell(110, 25, -0.1, 0.83), ATM: cell(102, 5, -0.13, 0.51), OTM1: cell(102, 5, -0.15, 0.5) }, verdict: { pass: false, n: 102, pf: 0.51, text: 'PF after costs 0.51 < 1.3' } }
        },
        breakdowns: { SPEC: { combination: combos, scoreBucket: [row('7', 407, -0.117, 0.571), row('8', 19, 0.5, 2.5)], timeOfDay: [row('09:30–11:00', 200, -0.1, 0.6)], topBottom: [row('TOP', 198, -0.1, 0.6), row('BOTTOM', 228, -0.12, 0.55)], indexVsStock: [row('STOCK', 426, -0.115, 0.576)], timeframe: [], stock: [row('ABB', 7, 1.2, 4)] } },
        realPrices: null
      },
      backtestWhy: null,
      paper: Object.assign({ days: 0, rollingDays: 30, summary: { n: 0, days: 0, stock: null, ATM: null, OTM1: null }, line: 'Stock Not enough data (n=0) | Option Not enough data (n=0)' }, opts.paper || {}),
      definitions: { stock: 'STOCK success = …', option: 'OPTION success = …', nRule: 'n < 30 → "Not enough data (n=…)"; ranges are Wilson 95%.' }
    }
  };
}

console.log('ui-reversal-stats (T69: n<30 rule, verdict shown, no good colour without gate, equity from data, escaping)');

// ── 1. n < 30 → "—" ─────────────────────────────────────────────────────────
{
  const d = make();
  const t = V.breakdownHtml(d.stats, 'SPEC', 'combination', 'ATM');
  const rows = t.split('<tr data-n="').slice(1);
  ok(rows.length === 3, 'combination breakdown: one row per backend row (3)');
  const small = rows.filter((r) => Number(r.split('"')[0]) < 30);
  ok(small.length === 2 && small.every((r) => !/\d+% \(n=/.test(r) && !/[+-]\d\.\d{3}/.test(r) && (r.match(/>—</g) || []).length >= 5), 'rows with n < 30: every metric cell is "—" (no %, no avg R, no PF)');
  ok(small.every((r) => r.includes('n=21 &lt; 30') || r.includes('n=5 &lt; 30')), 'the "—" tooltip says n=… < 30');
  ok(/-0\.116/.test(rows[0]) && /0\.574/.test(rows[0]), 'the n ≥ 30 row shows its avg R and PF');
  ok(!V.enough({ n: 30, enough: false }) && !V.enough({ n: 29 }) && V.enough({ n: 30 }) && !V.enough(null), 'enough(): n ≥ 30 and not enough:false');
  const fold = V.breakdownHtml(d.stats, 'SPEC', 'fold', 'ATM');
  ok(/Fold 1/.test(fold) && /Fold 2/.test(fold) && fold.split('<tr data-n="12"')[1].indexOf('+0.300') < 0, 'walk-forward fold breakdown: the n=12 fold shows "—", not +0.300');
  const cards = V.cardsHtml(make({ paper: {} }).stats, 'SPEC', 'ATM');
  ok(/class="rv-card"/.test(cards) && /426/.test(cards) && /0\.576/.test(cards), 'summary cards: n 426 and PF after costs 0.576');
}

// ── 2. verdict shown; no good colour unless the gate passes ─────────────────
{
  const d = make();
  const all = V.viewHtml(d, { fam: 'SPEC', leg: 'ATM', dim: 'combination' });
  ok(/NO EDGE/.test(all) && all.includes('PF after costs 0.576 &lt; 1.3') && /data-gate="fail"/.test(all), 'failed gate: "NO EDGE" + the backend verdict text, data-gate=fail');
  ok(all.indexOf('rv-verdict') < all.indexOf('rv-card'), 'the verdict comes before the summary cards');
  ok(!/class="[^"]*\bup\b/.test(all) && !/rv-verdict pass/.test(all), 'failed gate: no element carries the good colour (no "up", no verdict "pass")');
  /* a positive row that would look good — still not green while the gate fails */
  const pos = make({ combos: [row('A', 40, 0.3, 1.9), row('B', 50, 0.2, 1.6), row('C', 60, -0.2, 0.5)] });
  const bwFail = V.bestWorstHtml(pos.stats, 'SPEC', 'ATM') + V.breakdownHtml(pos.stats, 'SPEC', 'combination', 'ATM');
  ok(!/class="[^"]*\bup\b/.test(bwFail) && /\+0\.300/.test(bwFail), 'gate failed + a winning row: the +0.300 is shown but not green');
  const passD = make({ pass: true });
  const allPass = V.viewHtml(passD, { fam: 'SPEC', leg: 'ATM', dim: 'combination' });
  ok(/data-gate="pass"/.test(allPass) && /rv-verdict pass/.test(allPass) && /class="[^"]*\bup\b/.test(allPass), 'gate passed (backend pass:true): verdict "pass" and green values allowed');
  ok(V.gatePass(passD.stats, 'SPEC') === true && V.gatePass(d.stats, 'SPEC') === false && V.gatePass(d.stats, 'NOPE') === false, 'gatePass() reads only verdict.pass === true');
  ok(V.tone(0.5, false) === '' && V.tone(0.5, true) === 'up' && V.tone(-0.1, false) === 'dn' && V.tone(0.9, true, 1) === 'dn', 'tone(): green only with the gate, red for a loser');
  ok(!/\bup\b[^"]*"[^>]*>/.test(src.replace(/tone\([^)]*\)|'up' :|\? 'up'/g, '')), 'reversal-stats.js writes the class "up" only through tone()');
}

// ── 3. equity curve only from backend paper trades ──────────────────────────
{
  const none = V.equityHtml(make().stats, 'SPEC', 'ATM');
  ok(/data-eq="nolist"/.test(none) && !/<svg/.test(none) && /0 of 30 days/.test(none), 'no paper.trades[] → no curve and the reason (0 of 30 days)');
  const trades = [
    { day: '2026-10-13', time: '10:05', opt: { ATM: { outcome: 'success', R: 1.33 } } },
    { day: '2026-10-13', time: '11:20', opt: { ATM: { outcome: 'fail', R: -1 } } },
    { day: '2026-10-14', time: '09:50', opt: { ATM: { outcome: null, R: 5 } } },
    { day: '2026-10-14', time: '10:40', opt: { ATM: { outcome: 'timeout', R: 0.2 } } }
  ];
  const pts = V.equityPoints(trades, 'ATM');
  ok(pts.length === 4 && Math.abs(pts[3] - 0.53) < 1e-9, 'equityPoints: 0 then cumulative R; an unresolved trade (outcome null) is skipped → end +0.53');
  const h = V.equityHtml(make({ paper: { trades, days: 2, summary: { n: 3 } } }).stats, 'SPEC', 'ATM');
  const poly = (h.match(/points="([^"]+)"/) || [])[1] || '';
  ok(/data-eq="drawn"/.test(h) && poly.split(' ').length === 4 && /3 trade\(s\)/.test(h) && /\+0\.53 R/.test(h), 'curve drawn from the 3 resolved trades (4 points incl. start), end +0.53 R');
  ok(!/var\(--green\)/.test(h), 'gate failed: the curve line is never green even when it ends up');
  ok(/data-eq="empty"/.test(V.equityHtml(make({ paper: { trades: [] } }).stats, 'SPEC', 'ATM')), 'empty trades list → "no resolved paper trade"');
}

// ── 4. best / worst only with n ≥ 30 ────────────────────────────────────────
{
  const one = V.bestWorstHtml(make().stats, 'SPEC', 'ATM');
  ok(/data-bw="none"/.test(one) && /Not enough data — 1 signal combination/.test(one), 'one combo with n ≥ 30 → "Not enough data" (the n=21 / n=5 rows never rank)');
  const many = make({ combos: [row('A', 40, 0.3, 1.9), row('B', 50, 0.2, 1.6), row('C', 60, -0.2, 0.5), row('D', 70, -0.1, 0.7), row('E', 10, 9, 9)] });
  const bw = V.bestWorst(many.stats, 'SPEC', 'ATM');
  ok(bw.enough && bw.qualified === 4 && bw.best[0].key === 'A' && bw.worst[0].key === 'C' && !bw.best.concat(bw.worst).some((r) => r.key === 'E'), 'ranked by avg R after costs; E (n=10, avg R 9) never appears');
  const lose = make({ combos: [row('A', 40, -0.05, 0.9), row('B', 50, -0.2, 0.6)] });
  ok(/Even the best setup loses after costs/.test(V.bestWorstHtml(lose.stats, 'SPEC', 'ATM')), 'all qualifying setups lose → "Even the best setup loses after costs"');
  ok(/PF 0\.510/.test(V.bestWorstHtml(many.stats, 'SPEC', 'ATM')), 'selection-bias note quotes the backend TRAINSEL out-of-sample PF');
}

// ── 5. escaping, wording, missing data ──────────────────────────────────────
{
  const evil = '<img src=x onerror=alert(1)>"\'';
  const d = make({ combos: [row(evil, 40, -0.1, 0.6), row('B', 50, -0.2, 0.5)] });
  d.stats.backtest.verdict.text = evil; d.stats.backtest.families.SPEC.verdict = d.stats.backtest.verdict;
  d.stats.definitions.stock = evil;
  const h = V.viewHtml(d, {});
  ok(!h.includes('<img') && h.includes('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;'), 'combo key, verdict text and definitions are escaped');
  ok(!TRADE_WORDS.test(V.viewHtml(make(), {})) && !TRADE_WORDS.test(V.viewHtml(make({ pass: true }), {})), 'no CALL / PUT / BUY / SELL word in the view');
  ok(/INFO ONLY/.test(V.viewHtml(make(), {})) && /paper/.test(V.viewHtml(make(), {})), 'INFO ONLY / paper wording');
  ok(/not available/.test(V.viewHtml({ ok: false, error: 'x' })) && /bt missing/.test(V.viewHtml({ ok: true, stats: { backtest: null, backtestWhy: 'bt missing' } })), 'API down / no backtest → a plain reason, no throw');
}

// ── 6. source wiring ────────────────────────────────────────────────────────
{
  ok(page.indexOf('/js/reversal-stats.js') > 0 && page.indexOf('/js/reversal-stats.js') < page.indexOf('/js/iv-oi-ema-view.js'), 'page loads reversal-stats.js before the view script');
  ok(/<div id="rvStats" class="rv" hidden><\/div>/.test(page), 'page has the hidden stats pane inside the data-fit region');
  ok(view.includes("'/api/iv-oi-ema/reversal/stats'") && /RVStats\.viewHtml\(RVDATA, RV\)/.test(view), 'view fetches /api/iv-oi-ema/reversal/stats and renders through RVStats');
  ok(/agCatch\('iv-oi-ema\.rv-stats', e\)/.test(view) && !/catch \(e\) \{\s*\}/.test(src), 'stats fetch failure goes through agCatch; reversal-stats.js has no catch at all');
  ok(/P\.get\('view'\) === 'stats'/.test(view), 'deep link ?tab=reversal&view=stats opens the stats view');
  ok(!/try\s*\{/.test(src), 'reversal-stats.js is pure (no try/catch to hide failures)');
}

// ── T116: the REAL GET /api/iv-oi-ema/reversal/stats after S1's 16:18 restart: paper.trades[] exists but is empty ──
{
  const LIVE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-live-2026-10-12', 'iv-oi-ema-reversal-stats.json'), 'utf8')).stats;
  ok(Array.isArray(LIVE.paper.trades) && LIVE.paper.trades.length === 0 && LIVE.paper.summary.n === 0, 'live shape: paper.trades is an array (S1 T70), empty on 2026-10-12');
  const eq = V.equityHtml(LIVE, 'SPEC', 'ATM');
  ok(/data-eq="empty"/.test(eq) && !/data-eq="nolist"/.test(eq) && !/<svg/.test(eq), 'live: empty list → "No resolved paper trade for ATM yet", no curve, no "list requested" text');
  const withT = Object.assign({}, LIVE, { paper: Object.assign({}, LIVE.paper, { trades: [
    { id: 'a', day: '2026-10-13', opt: { ATM: { outcome: 'SUCCESS', R: 1.2 }, OTM1: null } },
    { id: 'b', day: '2026-10-13', opt: { ATM: { outcome: null, R: null }, OTM1: null } },
    { id: 'c', day: '2026-10-14', opt: { ATM: { outcome: 'FAIL', R: -1 }, OTM1: null } }] }) });
  ok(V.equityPoints(withT.paper.trades, 'ATM').join() === '0,1.2,0.19999999999999996' && /2 trade\(s\)/.test(V.equityHtml(withT, 'SPEC', 'ATM')), 'the backend trade shape {opt:{ATM:{outcome,R}}} draws a curve; an unresolved leg (outcome null) is skipped');
  ok(!/var\(--green\)/.test(V.equityHtml(withT, 'SPEC', 'ATM')) && V.gatePass(LIVE, 'SPEC') === false, 'live verdict NO EDGE → the curve is never green');
}

console.log(`\n${pass} checks passed`);
