/**
 * ui-null-zero — a missing number shows "—", never 0 (T245, docs/233 §T245; S2-LOOP UI rule "null shows —, never 0").
 * Run: node test/ui-null-zero.test.js
 *
 * @test:unit
 *
 * Found 2026-10-15 by a static scan: `(x||0).toFixed(…)`, `(x||0).toLocaleString(…)` and `Number(x || 0).toFixed(…)`
 * turned an absent value into "+0.00%", "₹0", "0.0%" or "0%" on agents.html (stock price + change),
 * strangle-monitor.html (config table + live IV) and signal-heatmap.html (Day BT win rate; whole strip when the
 * backtest call fails). The guard below keeps the pattern out of every live page and shared script;
 * retired pages (data-retired, e.g. command.html) are skipped.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('ui-null-zero (missing number → "—", never 0)');

const PUB = path.join(__dirname, '..', 'public');
const read = (rel) => fs.readFileSync(path.join(PUB, rel), 'utf8');

// ── 1. static guard: no "(x || 0).toFixed / .toLocaleString" on a live page or shared script ──
const BAD = new RegExp([
  /(\|\||\?\?)\s*0\s*\)\s*\)?\s*\.(toFixed|toLocaleString)\s*\(/.source,           // (x || 0).toFixed(…)
  /\b(fmt\w*|inr\w*|money|rupee\w*|pct)\(\s*(Math\.abs\()?[^()]*(\|\||\?\?)\s*0\s*\)/.source, // fmtN(x || 0), inr(Math.abs(x || 0))
  /(\|\||\?\?)\s*0\s*\}\s*%/.source,                                                   // `${x ?? 0}%` (T246)
].join('|'));
const files = [
  ...fs.readdirSync(PUB).filter((f) => f.endsWith('.html')),
  ...fs.readdirSync(path.join(PUB, 'js')).filter((f) => f.endsWith('.js')).map((f) => 'js/' + f),
];
const hits = [];
let scanned = 0;
for (const rel of files) {
  const src = read(rel);
  if (/<html[^>]*data-retired=/.test(src)) continue;
  scanned++;
  // "null-zero-ok: <why>" on the line = the 0 is not a shown number (e.g. an empty bar width)
  src.split('\n').forEach((l, i) => { if (BAD.test(l) && !/null-zero-ok: \S/.test(l)) hits.push(rel + ':' + (i + 1)); });
}
ok(scanned > 50, `scanned ${scanned} live pages + shared scripts`);
ok(hits.length === 0, 'no (x || 0).toFixed / .toLocaleString on a live page' + (hits.length ? ' — ' + hits.join(', ') : ''));
ok(BAD.test("(qt.changePct||0).toFixed(2)") && BAD.test("Number(sum.winRate || 0).toFixed(0)")
  && BAD.test("(cfg.capital || 0).toLocaleString('en-IN')") && !BAD.test("(n || 10).toFixed(2)"),
  'the guard catches the three shapes found on 2026-10-15 (and not other defaults)');
ok(BAD.test('${fmtN(c.returned||0)}') && BAD.test('${inr(c.buyAmount || 0)}') && BAD.test('${inr(Math.abs(c.netDebit || 0))}')
  && !BAD.test('${fmtN(c.returned)}') && !BAD.test("(c.netDebit||0) >= 0 ? '' : 'pos'"),
  'the guard catches a formatter handed x || 0 (capture / payoff shape), not a sign test');

// ── 2. agents.html helpers ──
const agents = read('agents.html');
const helperSrc = ['_num', '_px', '_chg', '_chgCls'].map((n) => {
  const l = agents.split('\n').find((x) => x.startsWith('function ' + n + '('));
  ok(!!l, 'agents.html defines ' + n);
  return l;
}).join('\n');
// eslint-disable-next-line no-new-func
const A = new Function(helperSrc + '\nreturn { _px, _chg, _chgCls };')();
for (const v of [null, undefined, '', 'abc', NaN]) {
  ok(A._px(v) === '—' && A._chg(v) === '—' && A._chgCls(v) === 'flat', `agents: ${String(v)} price/change → "—", grey`);
}
ok(A._px(0) === '₹0', 'agents: a real 0 price stays ₹0');
ok(A._chg(0) === '+0.00%' && A._chgCls(0) === 'up', 'agents: a real 0 change stays +0.00%');
ok(A._chg(-1.234) === '-1.23%' && A._chgCls(-1.234) === 'dn', 'agents: −1.234 → -1.23%, red');
ok(A._chg('2.5') === '+2.50%', 'agents: a numeric string is a number');
ok(A._px(1234.5) === '₹' + (1234.5).toLocaleString('en-IN'), 'agents: price keeps the en-IN format');
ok((agents.match(/\$\{_px\(qt\.price\)\}/g) || []).length === 2 && (agents.match(/\$\{_chg\(qt\.changePct\)\}/g) || []).length === 2,
  'agents: both stock cards (Ask + hedge pair) use the helpers');

// ── 3. strangle-monitor.html config table + IV ──
const sm = read('strangle-monitor.html');
for (const id of ['cap', 'otm', 'stop', 'tp', 'wing']) {
  ok(new RegExp('id="' + id + '">—</td>').test(sm), `strangle-monitor: #${id} starts as "—" (not 0 before the first answer)`);
}
const cfgLines = sm.split('\n').filter((l) => /const cfg(Num|Txt) = /.test(l)).map((l) => l.trim()).join('\n');
// eslint-disable-next-line no-new-func
const cfgTxt = new Function(cfgLines + '\nreturn cfgTxt;')();
ok(cfgTxt(null, (n) => n.toFixed(1) + '%') === '—' && cfgTxt(undefined, String) === '—', 'strangle-monitor: missing config value → "—"');
ok(cfgTxt(0, String) === '0' && cfgTxt(1.5, (n) => n.toFixed(1) + 'x') === '1.5x', 'strangle-monitor: real values (0 included) as sent');
ok(/iv\.iv == null \|\| !Number\.isFinite\(Number\(iv\.iv\)\) \? '—'/.test(sm), 'strangle-monitor: missing live IV → "—"');

// ── 4. signal-heatmap.html Day BT strip ──
let sh = read('signal-heatmap.html');
// CRLF-normalize so the LF-only regexes below match this checkout's CRLF files
sh = sh.split("\r\n").join("\n");
for (const id of ['btMode', 'btSignals', 'btTrades', 'btClosed', 'btPoints', 'btWin', 'btOpen']) {
  ok(new RegExp('id="' + id + '">—</div>').test(sh), `signal-heatmap: #${id} starts as "—"`);
}
ok(/if \(!amiBacktest\) \{\s*\/\/[^\n]*\n\s*for \(const id of \['btMode', 'btSignals', 'btTrades', 'btClosed', 'btPoints', 'btWin', 'btOpen'\]\) setBtText\(id, '—'\);/.test(sh),
  'signal-heatmap: no backtest answer → every Day BT cell "—"');
ok(/winRate == null \? '—'/.test(sh), 'signal-heatmap: no win rate → "—", not 0%');
{
  const m = sh.match(/\nfunction renderBacktest\(\) \{[\s\S]*?\n\}\n/);
  ok(!!m, 'signal-heatmap: renderBacktest found');
  const run = (bt) => {
    const cells = {};
    // eslint-disable-next-line no-new-func
    new Function('amiBacktest', 'setBtText', m[0] + '\nrenderBacktest();')(bt, (id, v) => { cells[id] = v; });
    return cells;
  };
  ok(run(null).btWin === '—' && run(null).btSignals === '—' && run(null).btPoints === '—', 'signal-heatmap: failed call → "—" cells');
  // live 2026-10-15 00:4x GET /api/amibroker/backtest?inst=NIFTY: 0 signals, 0 closed, summary.winRate 0
  const live0 = { mode: 'spot_points', signalCount: 0, tradeCount: 0, closedTrades: 0, trades: [],
    summary: { totalPoints: 0, totalValue: 0, wins: 0, losses: 0, winRate: 0, avgPoints: 0 } };
  const c0 = run(live0);
  ok(c0.btWin === '—', 'signal-heatmap: 0 closed trades → win rate "—" (server sends 0)');
  ok(c0.btSignals === '0' && c0.btTrades === '0' && c0.btClosed === '0' && c0.btPoints === '0.00', 'signal-heatmap: real 0 counts stay 0');
  const c1 = run({ ...live0, closedTrades: 4, tradeCount: 4, summary: { totalPoints: 12.5, wins: 3, losses: 1, winRate: 75 } });
  ok(c1.btWin === '75%' && c1.btPoints === '12.50', 'signal-heatmap: 4 closed, 3 wins → 75%, points as sent');
  const c2 = run({ ...live0, closedTrades: 2, tradeCount: 2, summary: { totalPoints: -4, wins: 0, losses: 2, winRate: 0 } });
  ok(c2.btWin === '0%', 'signal-heatmap: a real 0% (2 closed, 0 wins) stays 0%');
}

// ── 5. option-system.html WS breakdown line ──
const os = read('option-system.html');
const fLine = os.split('\n').find((l) => /function wsBreak\(e\)/.test(l) ? false : /var f = function \(v\) \{ return v == null/.test(l));
ok(!!fLine, 'option-system: wsBreak number format knows null');
// eslint-disable-next-line no-new-func
const f = new Function(fLine.trim().replace(/^var f = function \(v\) \{ (.*?) \}, sl = .*$/, 'return function (v) { $1 };'))();
ok(f(null) === '—' && f(undefined) === '—', 'option-system: missing breakdown count → "—", not "0 stock prices"');
ok(f(0) === '0' && f(2979) === (2979).toLocaleString('en-IN'), 'option-system: real counts (0 included) as sent');

// ── 6. capture.html counts + payoff.html cost card ──
const cap = read('capture.html');
const fmtLine = cap.split('\n').find((l) => l.startsWith('const fmtN = '));
// eslint-disable-next-line no-new-func
const fmtN = new Function('return ' + fmtLine.replace(/^const fmtN = /, '').replace(/;\s*(\/\/.*)?$/, ''))();
ok(fmtN(null) === '—' && fmtN(undefined) === '—' && fmtN('') === '—' && fmtN(NaN) === '—', 'capture: missing count → "—", not "0 strikes"');
ok(fmtN(0) === '0' && fmtN(1234) === (1234).toLocaleString('en-IN'), 'capture: real counts (0 included) as sent');
ok(!/fmtN\(c\.\w+\s*\|\|\s*0\)/.test(cap), 'capture: counts line passes the raw value (no || 0)');
const pay = read('payoff.html');
ok(/\$\{inrOr\(c\.buyAmount\)\}/.test(pay) && /inrOr\(c\.netDebit == null \? null : Math\.abs\(c\.netDebit\)\)/.test(pay),
  'payoff: missing buy amount / net debit → "—" via inrOr');
const orLines = pay.split('\n').filter((l) => /^const (inr|inr2|inrOr|inr2Or) = /.test(l)).map((l) => l.replace(/\s*\/\/.*$/, '')).join('\n');
// eslint-disable-next-line no-new-func
const P = new Function(orLines + '\nreturn { inrOr, inr2Or };')();
ok(P.inr2Or(null) === '—' && P.inr2Or(undefined) === '—' && P.inrOr(null) === '—', 'payoff: inr2Or / inrOr missing → "—"');
ok(P.inr2Or(0) === '₹' + (0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) && P.inr2Or(-12.5).startsWith('-₹'),
  'payoff: real 0 / negative costs as before');
for (const k of ['buyAmount', 'entrySpread', 'charges', 'heldToExpiry', 'exitAtMarket']) {
  ok(new RegExp('\\$\\{inr2Or\\(c\\.' + k + '\\)\\}').test(pay), `payoff: cost table ${k} → "—" when missing`);
}

// ── 7a. T278 (10-24): fo-lots-display.html lot cells — a missing lot shows "—", never 0 ──
const flo = read('fo-lots-display.html');
{
  const m = flo.match(/function lot\(v\) \{[\s\S]*?\n    \}/);
  ok(!!m, 'fo-lots-display: lot() helper present');
  // eslint-disable-next-line no-new-func
  const lot = new Function('return (' + m[0] + ')')();
  ok(lot(null) === '—' && lot(undefined) === '—' && lot('') === '—' && lot(NaN) === '—', 'fo-lots-display: missing lot value → "—"');
  ok(lot(0) === '—', 'fo-lots-display: a 0 lot (wrong source) → "—"');
  ok(lot(675) === '675' && lot(125) === '125', 'fo-lots-display: real lot sizes as sent');
}

// ── 7. T246: orb-scanner X9 result tooltip, agents bias, dashboard health + gamma-blast cards ──
ok(BAD.test('best ${o.maxPct ?? 0}% · last') && BAD.test('${b.confidence || 0}%') && !BAD.test('${o.maxPct ?? 0} pts'),
  'the guard catches a template "${x ?? 0}%" (orb-scanner X9 tooltip shape)');
const orb = read('orb-scanner.html');
{
  const l = orb.split('\n').find((x) => /const x9Pct = \(v\) =>/.test(x));
  ok(!!l, 'orb-scanner: X9 tooltip has a percent helper');
  // eslint-disable-next-line no-new-func
  const pc = new Function(l.trim().replace(/;\s*\/\/.*$/, '').replace(/;$/, '') + '\nreturn x9Pct;')();
  ok(pc(null) === '—' && pc(undefined) === '—' && pc(0) === '0%' && pc(12.5) === '12.5%', 'orb-scanner: missing best/last move → "—", a real 0 stays 0%');
  ok(/\$\{o\.candles \?\? '—'\} candles/.test(orb), 'orb-scanner: missing candle count → "—"');
}
ok(!/\?\?\s*0\b/.test((agents.match(/news bias[^\n]*/) || [''])[0]) && /b\[x\]\?\?'—'/.test(agents), 'agents: missing news bias / index bias → "—", not 0');
const dash = read('dashboard.html');
ok(/\$\{rec\.n \?\? cal\.total \?\? '—'\}/.test(dash) && /\$\{t\.trades \?\? '—'\}/.test(dash), 'dashboard: missing Samples / gamma-blast Trades → "—"');
ok(!/c\.(tpPct|slPct|trailAtPct|trailGiveback)\s*\+\s*'%'/.test(dash), 'dashboard: gamma-blast config pills never build "undefined%"');
{
  const l = dash.split('\n').find((x) => x.startsWith('const gbPct = '));
  // eslint-disable-next-line no-new-func
  const gbPct = new Function('return ' + l.replace(/^const gbPct = /, '').replace(/;\s*(\/\/.*)?$/, ''))();
  ok(gbPct(undefined) === null && gbPct(null) === null && gbPct(0) === '0%' && gbPct(40) === '40%', 'dashboard: gbPct missing → null (pill "—"), real values as sent');
}

console.log(`\nui-null-zero: ${pass} passed`);
