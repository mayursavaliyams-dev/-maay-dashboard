'use strict';
/* @test:unit — alert report (owner 29-11): backtest engine pieces, verdict logic, route validation,
   Improvement Task merge. Offline: synthetic bars + temp dirs; 0 network, 0 broker calls. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const BT = require('../tools/alert-backtest.js');
const R = require('../public/js/alert-rules.js');
const mount = require('../alert-report/mount.js');
const MT = require('../master-task.js');
let n = 0;
function ok(name, fn) { n++; try { fn(); console.log('  ok ' + n + '  ' + name); } catch (e) { console.error('FAIL', name, '\n   ', e && e.message); process.exitCode = 1; } }

const IST = 5.5 * 3600e3;
const at = (day, hm) => Date.parse(day + 'T' + hm + ':00Z') - IST;
function minuteBars(day, fn) {   // 09:15..15:14, close = fn(i)
  const out = []; for (let i = 0; i < 360; i++) { const c = fn(i), t = at(day, '09:15') + i * 60e3; out.push({ t, o: c, h: c + 0.05, l: c - 0.05, c, v: 100 }); } return out;
}

ok('aggregate: 3-min candles anchored at 09:15, OHLC kept, nothing after 15:30', () => {
  const b = minuteBars('2026-11-02', (i) => 100 + i);
  const c = BT.aggregate(b, 3);
  assert.strictEqual(c.length, 120);
  assert.strictEqual(c[0].st, at('2026-11-02', '09:15'));
  assert.strictEqual(c[0].o, 100); assert.strictEqual(c[0].c, 102);
  assert.strictEqual(c[0].h, 102.05); assert.strictEqual(c[0].l, 99.95);
});
ok('aggregate: a missing candle stays missing (gaps are not filled); a 15-min candle needs 9 of 15 minutes', () => {
  const b = minuteBars('2026-11-02', (i) => 100).filter((_, i) => i < 3 || i > 5);   // 09:18 candle has no minutes
  const c = BT.aggregate(b, 3);
  assert.strictEqual(c.length, 119);
  assert.ok(!c.some((x) => x.st === at('2026-11-02', '09:18')));
  const c15 = BT.aggregate(minuteBars('2026-11-02', () => 100).filter((_, i) => i < 8 || i >= 15), 15);
  assert.ok(!c15.some((x) => x.st === at('2026-11-02', '09:15')), '8 of 15 minutes → dropped');
});
ok('ema: sma seed then smoothing; null before n values', () => {
  const e = BT.ema([1, 2, 3, 4, 5], 3, 'sma');
  assert.strictEqual(e[1], null); assert.strictEqual(e[2], 2); assert.strictEqual(e[3], 3); assert.strictEqual(e[4], 4);
});
ok('signalsOf ema3: a fall then a rise gives one CALL cross inside 09:30–15:00, with the live config', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'ema-scanner.json'), 'utf8'));
  const days = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-11-02'];
  let bars = []; days.slice(0, 5).forEach((d) => { bars = bars.concat(minuteBars(d, () => 100 + Math.sin(d.charCodeAt(9)) * 0.01)); });
  bars = bars.concat(minuteBars('2026-11-02', (i) => (i < 120 ? 100 - i * 0.02 : 97.6 + (i - 120) * 0.05)));
  const s = BT.signalsOf('TEST', bars, 'ema3', cfg, '2026-11-02', '2026-11-02');
  const calls = s.filter((x) => x.dir > 0);
  assert.ok(calls.length >= 1, 'a CALL cross');
  assert.ok(s.every((x) => x.day === '2026-11-02'), 'only days inside from..to');
  const hm = (t) => new Date(t + IST).toISOString().slice(11, 16);
  assert.ok(s.every((x) => hm(x.at) >= '09:30' && hm(x.at) <= '15:00'), 'inside the alert window');
});
ok('summarize: right / wrong / unclear %, edge and z per horizon; CALL / PUT split; month / hour / stock tables', () => {
  const mk = (dir, oc, sym) => ({ symbol: sym, day: '2026-11-02', hm: '10:05', at: 0, dir, side: dir > 0 ? 'CALL' : 'PUT', h: { '15': { outcome: oc, pct: oc === 'CORRECT' ? 0.5 : -0.5 }, close: { outcome: oc, pct: 0 } }, opt: { h: { close: oc === 'CORRECT' ? 20 : -10 } } });
  const t = [mk(1, 'CORRECT', 'A'), mk(1, 'CORRECT', 'A'), mk(1, 'WRONG', 'B'), mk(-1, 'BREAKEVEN', 'B')];
  const s = BT.summarize(t, ['15', 'close']);
  assert.strictEqual(s.all.n, 4);
  assert.strictEqual(s.all.h['15'].correctPct, 50); assert.strictEqual(s.all.h['15'].wrongPct, 25); assert.strictEqual(s.all.h['15'].breakevenPct, 25);
  assert.strictEqual(s.all.h['15'].edge, 25);
  assert.strictEqual(s.side.CALL.n, 3); assert.strictEqual(s.side.PUT.n, 1);
  assert.strictEqual(s.all.h.close.optN, 4); assert.strictEqual(s.all.h.close.optUpPct, 50);
  assert.ok(s.month['2026-11'] && s.hour['10:00'] && s.symbol.A.n === 2);
});
ok('run: unknown rule and bad dates are refused before any file is read', () => {
  assert.throws(() => BT.run({ rule: 'nope', from: '2026-11-01', to: '2026-11-02' }), /unknown rule/);
  assert.throws(() => BT.run({ rule: 'ema3', from: '2026-11-05', to: '2026-11-02' }), /from/);
  assert.throws(() => BT.run({ rule: 'ema3', from: '1-1-2026', to: '2026-11-02' }), /from/);
});

ok('verdict: TOO FEW under 30 decisive; WORKS / WRONG WAY / WEAK / NO EDGE thresholds', () => {
  const h = (c, w, b) => ({ '60': { CORRECT: c, WRONG: w, BREAKEVEN: b }, close: { CORRECT: c, WRONG: w, BREAKEVEN: b } });
  assert.strictEqual(R.verdict(h(10, 5, 0)).code, 'TOO_FEW');
  assert.strictEqual(R.verdict(h(80, 40, 0)).code, 'WORKS');
  assert.strictEqual(R.verdict(h(40, 80, 0)).code, 'WRONG_WAY');
  assert.strictEqual(R.verdict(h(1100, 1000, 20000)).code, 'WEAK');
  assert.strictEqual(R.verdict(h(1000, 1100, 20000)).code, 'WEAK_WRONG');
  assert.strictEqual(R.verdict(h(50, 50, 10)).code, 'NO_EDGE');
  assert.strictEqual(R.verdict({}).code, 'NOT_SCORED');
});
ok('stat: edge = right − wrong of scored, z treats right vs wrong as a fair coin', () => {
  const s = R.stat({ CORRECT: 60, WRONG: 40, BREAKEVEN: 100 });
  assert.strictEqual(s.scored, 200); assert.strictEqual(s.edge, 10); assert.strictEqual(s.z, 2);
});
ok('catalog: every backtestable rule names a real engine rule; every page exists', () => {
  const pub = path.join(__dirname, '..', 'public');
  for (const r of R.RULES) {
    if (r.bt) assert.ok(BT.RULES[r.bt], r.source + ' → ' + r.bt);
    assert.ok(fs.existsSync(path.join(pub, r.page.split('?')[0])), r.page);
  }
});

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alert-report-'));
fs.mkdirSync(path.join(root, 'data', 'scorecard'), { recursive: true });
fs.writeFileSync(path.join(root, 'data', 'scorecard', '2026-11-27.json'), JSON.stringify({ rows: [
  { source: 'ONE-SIDE', symbol: 'TCS', dir: 1, at: 2, isFirst: true, h: { close: { outcome: 'CORRECT' } } },
  { source: 'ONE-SIDE', symbol: 'INFY', dir: -1, at: 1, isFirst: false, h: { close: { outcome: 'WRONG' } } },
  { source: 'EMA 9/21 3m', symbol: 'TCS', dir: 1, at: 3, isFirst: true, h: { close: { outcome: 'BREAKEVEN' } } },
] }));
const routes = {}; const app = { get: (p, f) => { routes['GET ' + p] = f; }, post: (p, f) => { routes['POST ' + p] = f; } };
const api = mount(app, { root });
function call(k, req) { let code = 200, body = null; const res = { status: (c) => { code = c; return res; }, json: (x) => { body = x; return res; } }; routes[k](Object.assign({ query: {}, params: {}, body: {} }, req), res); return { code, body }; }

ok('routes: all nine registered', () => {
  ['GET /api/alert-report/range', 'POST /api/alert-report/backtest', 'GET /api/alert-report/backtest/:id', 'GET /api/alert-report/backtest/:id/trades', 'GET /api/alert-report/jobs',
    'GET /api/alert-report/live', 'GET /api/alert-report/live-days', 'GET /api/alert-report/improve', 'POST /api/alert-report/research'].forEach((k) => assert.ok(routes[k], k));
});
ok('backtest start: bad rule / bad dates / from > to → 400, nothing spawned', () => {
  assert.strictEqual(api.start({ rule: 'x', from: '2026-11-01', to: '2026-11-02' }).code, 400);
  assert.strictEqual(api.start({ rule: 'ema3', from: '2026/11/01', to: '2026-11-02' }).code, 400);
  assert.strictEqual(api.start({ rule: 'ema3', from: '2026-11-05', to: '2026-11-02' }).code, 400);
  assert.ok(!fs.existsSync(path.join(root, 'data', 'alert-report', 'bt')));
});
ok('job ids: only bt<base36> is read (no path tricks)', () => {
  assert.strictEqual(api.status('../../etc'), null);
  assert.strictEqual(call('GET /api/alert-report/backtest/:id', { params: { id: '..%2Fx' } }).code, 404);
});
ok('result + trades: summary without the trade list; trades paged and filtered by side / outcome / stock', () => {
  const dir = path.join(root, 'data', 'alert-report', 'bt'); fs.mkdirSync(dir, { recursive: true });
  const tr = (s, side, oc) => ({ symbol: s, day: '2026-11-02', side, h: { close: { outcome: oc } } });
  fs.writeFileSync(path.join(dir, 'btabc.json'), JSON.stringify({ rule: 'ema3', summary: {}, trades: [tr('TCS', 'CALL', 'CORRECT'), tr('INFY', 'PUT', 'WRONG'), tr('TCS', 'PUT', 'CORRECT')] }));
  const s = api.status('btabc'); assert.strictEqual(s.status, 'DONE'); assert.strictEqual(s.tradeCount, 3); assert.ok(!s.trades);
  assert.strictEqual(api.trades('btabc', { side: 'PUT' }).total, 2);
  assert.strictEqual(api.trades('btabc', { outcome: 'CORRECT', h: 'close' }).total, 2);
  assert.strictEqual(api.trades('btabc', { q: 'tcs' }).total, 2);
  const p = api.trades('btabc', { offset: '1', limit: '1' }); assert.strictEqual(p.rows.length, 1); assert.strictEqual(p.offset, 1);
});
ok('live: every row of the day file, sorted by time, filtered by source / side / result / first', () => {
  assert.strictEqual(call('GET /api/alert-report/live', { query: { day: 'x' } }).code, 400);
  assert.strictEqual(call('GET /api/alert-report/live', { query: { day: '2026-11-26' } }).code, 404);
  const all = call('GET /api/alert-report/live', { query: { day: '2026-11-27' } }).body;
  assert.strictEqual(all.total, 3); assert.deepStrictEqual(all.rows.map((r) => r.at), [1, 2, 3]);
  assert.deepStrictEqual(all.sources, ['EMA 9/21 3m', 'ONE-SIDE']);
  assert.strictEqual(call('GET /api/alert-report/live', { query: { day: '2026-11-27', source: 'ONE-SIDE', side: 'PUT' } }).body.total, 1);
  assert.strictEqual(call('GET /api/alert-report/live', { query: { day: '2026-11-27', outcome: 'CORRECT' } }).body.total, 1);
  assert.strictEqual(call('GET /api/alert-report/live', { query: { day: '2026-11-27', first: '1' } }).body.total, 2);
  assert.deepStrictEqual(call('GET /api/alert-report/live-days').body.days, ['2026-11-27']);
});
ok('improve: no research yet → empty list, not an error', () => {
  const r = call('GET /api/alert-report/improve').body; assert.strictEqual(r.ok, true); assert.deepStrictEqual(r.tasks, []);
});

ok('Improvement Task: research tasks lead the list (group "improve"), can be ticked; unknown id still refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-imp-'));
  fs.writeFileSync(path.join(dir, 'improve.json'), JSON.stringify({ builtAt: '2026-11-29T10:00:00Z', tasks: [{ id: 'imp-x-0', p: 1, title: 'Fix X', verdict: 'NO EDGE', evidence: '10 alerts' }] }));
  const M = MT.create({ dir, improveFile: path.join(dir, 'improve.json'), now: () => Date.parse('2026-11-29T12:00:00+05:30') });
  const v = M.view();
  assert.strictEqual(v.tasks.length, MT.TASKS.length + 1);
  const t = v.tasks.find((x) => x.id === 'imp-x-0'); assert.ok(t && t.group === 'improve' && t.p === 1);
  assert.strictEqual(MT.GROUPS[0][0], 'improve');
  M.set('imp-x-0', { done: true }); assert.ok(M.view().tasks.find((x) => x.id === 'imp-x-0').done);
  assert.throws(() => M.set('imp-nope', { done: true }));
});
ok('pages: Alert Report in the rail as the main Signal Accuracy page; Master Task renamed Improvement Task', () => {
  const rail = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'rail.js'), 'utf8');
  assert.ok(/h: '\/alert-report\.html'[^\n]*hub: 'accuracy'/.test(rail));
  assert.ok(/order: \['\/alert-report\.html'/.test(rail));
  assert.ok(/t: 'Improvement Task'/.test(rail));
  assert.ok(/<h1>Improvement Task<\/h1>/.test(fs.readFileSync(path.join(__dirname, '..', 'public', 'master-task.html'), 'utf8')));
});
ok('filters (P2, 30-11): keep a signal only when the context agrees with its side; unknown context is not kept', () => {
  const F = BT.FILTERS, t = (dir, ctx) => ({ dir, ctx });
  assert.ok(F.none.keep(t(1, null)));
  assert.ok(F.ema50.keep(t(1, { e50: 1 })) && !F.ema50.keep(t(-1, { e50: 1 })) && !F.ema50.keep(t(1, { e50: null })));
  assert.ok(F.day.keep(t(-1, { dayPct: -0.4 })) && !F.day.keep(t(1, { dayPct: -0.4 })));
  assert.ok(F.trend.keep(t(1, { trend: 1 })) && !F.trend.keep(t(1, { trend: null })));
  assert.ok(F.breadth.keep(t(1, { breadth: 55 })) && !F.breadth.keep(t(1, { breadth: 54.9 })) && F.breadth.keep(t(-1, { breadth: 45 })) && !F.breadth.keep(t(-1, { breadth: null })));
  assert.ok(F['breadth+day'].keep(t(1, { breadth: 60, dayPct: 0.2 })) && !F['breadth+day'].keep(t(1, { breadth: 60, dayPct: -0.2 })));
  assert.throws(() => BT.run({ rule: 'ema3', from: '2026-11-02', to: '2026-11-02', symbols: ['NOSUCHSYM'], filter: 'bogus' }), /unknown filter/);
});
ok('signals carry context (EMA50 side, day move, 20-day trend) without changing which signals fire', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'ema-scanner.json'), 'utf8'));
  const days = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-11-02'];
  let bars = []; days.slice(0, 5).forEach((d) => { bars = bars.concat(minuteBars(d, () => 100)); });
  bars = bars.concat(minuteBars('2026-11-02', (i) => (i < 120 ? 100 - i * 0.02 : 97.6 + (i - 120) * 0.05)));
  const s = BT.signalsOf('TEST', bars, 'ema3', cfg, '2026-11-02', '2026-11-02');
  assert.ok(s.length && s.every((x) => x.ctx && 'e50' in x.ctx && isFinite(x.ctx.dayPct) && 'trend' in x.ctx));
  assert.strictEqual(s[0].ctx.trend, null, 'fewer than 22 days → no 20-day trend');
});
ok('route: a bad filter is refused (400); the filter study answers before it has run', () => {
  assert.strictEqual(api.start({ rule: 'ema3', from: '2026-11-01', to: '2026-11-02', filter: 'x' }).code, 400);
  const r = call('GET /api/alert-report/filter-study').body; assert.strictEqual(r.ok, true); assert.deepStrictEqual(r.rules, []);
});
ok('Improvement tab (30-11): status, fix + live proof from the day log, how-to-check, IST time pass through', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-imp2-')), logs = path.join(dir, 'log');
  fs.mkdirSync(logs); fs.writeFileSync(path.join(logs, '2026-11-30.jsonl'), '{"id":"a"}\n{"id":"b"}\n');
  fs.writeFileSync(path.join(dir, 'improve.json'), JSON.stringify({ builtAt: '2026-11-30T10:00:00Z', tasks: [
    { id: 'imp-x-live-incomplete', p: 1, title: 'X: Live record incomplete', status: 'FIXED_WAITING', how: 'check here', fix: { at: '2026-11-30', commit: 'abc', what: 'day log', check: 'stEmaDayLog' } },
    { id: 'imp-x-filter', p: 2, title: 'X: add filter', status: 'NEW', ruleName: 'X' }] }));
  const M = MT.create({ dir, improveFile: path.join(dir, 'improve.json'), stLogDir: logs });
  const t = M.view().tasks.filter((x) => x.group === 'improve');
  assert.strictEqual(t[0].status, 'FIXED_WAITING'); assert.strictEqual(t[0].by, 'bot'); assert.strictEqual(t[0].how, 'check here');
  assert.ok(t[0].live && t[0].live.s === 'OK' && /2 alerts written/.test(t[0].live.t));
  assert.strictEqual(t[0].researchAt, '2026-11-30 15:30 IST');
  assert.strictEqual(t[1].status, 'NEW'); assert.strictEqual(t[1].live, null);
  const A = require('../public/js/alert-rules.js');
  const acts = A.actions('EMA 9/21 3m', { '60': { CORRECT: 50, WRONG: 50, BREAKEVEN: 10 }, close: { CORRECT: 50, WRONG: 50, BREAKEVEN: 10 } }, {}).actions;
  assert.ok(acts.every((x) => x.k && A.HOW[x.k]), 'every action has a stable key and a how-to-check line');
});
ok('pullback rule (research): fires on the break of the pullback candle, not on the cross; first-only variant fires less', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'ema-scanner.json'), 'utf8'));
  const days = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-11-02'];
  let bars = []; days.slice(0, 5).forEach((d) => { bars = bars.concat(minuteBars(d, () => 100)); });
  /* up-trend with repeated dips: rise 0.06/min, every 30 min a 9-minute dip of 0.12/min */
  let px = 100; bars = bars.concat(minuteBars('2026-11-02', (i) => { px += (i % 30) < 21 ? 0.06 : -0.1; return px; }));
  const all = BT.signalsOf('TEST', bars, 'ema3-pb', cfg, '2026-11-02', '2026-11-02'), first = BT.signalsOf('TEST', bars, 'ema3-pb1', cfg, '2026-11-02', '2026-11-02');
  assert.ok(all.length >= 1 && all.every((x) => x.dir === 1 && /Pullback to EMA9/.test(x.detail)), 'CALL pullback signals in an up-trend');
  assert.ok(first.length <= all.length, 'first-only never fires more (a pullback before 09:30 also uses up the leg)');
  assert.ok(all.every((x) => x.ctx && 'vwap' in x.ctx && 'adx' in x.ctx && 'rsi' in x.ctx && 'rvol' in x.ctx), 'indicator context present');
});
ok('indicators: RSI 100 on a straight rise, ADX high on a straight trend', () => {
  const cl = Array.from({ length: 40 }, (_, i) => 100 + i); const r = BT.rsi(cl, 14); assert.strictEqual(r[39], 100);
  const c = cl.map((x) => ({ o: x - 0.5, h: x + 0.2, l: x - 0.6, c: x })); const a = BT.adx(c, 14); assert.ok(a[39] > 50, 'adx ' + a[39]);
});
ok('no order code in the new files', () => {
  for (const f of ['tools/alert-backtest.js', 'tools/improve-research.js', 'tools/alert-filter-study.js', 'alert-report/mount.js', 'public/js/alert-rules.js', 'public/alert-report.html'])
    assert.ok(!/placeOrder|\/v2\/orders|super\/orders/i.test(fs.readFileSync(path.join(__dirname, '..', f), 'utf8')), f);
});
console.log('\n' + n + ' checks');
