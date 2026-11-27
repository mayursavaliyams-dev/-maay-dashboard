'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
/* oneside — STEP 3 scanner + STEP 3c alert rules + store. Offline, kit fixtures, no network. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const K = require('../vendor/oneside-kit');
const F = require('../vendor/oneside-kit/test/fixtures');
const S = require('../oneside/scanner');
const { Store, normalizeDay } = require('../oneside/store');

const prior = F.priorDays(20);
const ctx = () => S.buildCtx({ priorSessions: prior, daily15: F.dailyFromSessions(prior).slice(-15), sector: 'BANK' });
const at = (day, hh, mm) => Date.parse(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);

test('ctx: ATR from 15 prior daily rows, noise band from 14 sessions; missing → DATA_GAP all day', () => {
  const c = ctx();
  assert.ok(c.atr > 0 && Array.isArray(c.sigma));
  const s = new S.OneSideScanner({ day: '2026-11-10', ctxBy: { A: c, B: S.buildCtx({ priorSessions: prior.slice(0, 5), daily15: [] }) } });
  s.onBars('B', F.makeSession('2026-11-10', 'trendUp', { seed: 1 }));
  const b = s.row('B');
  assert.strictEqual(b.state, 'DATA_GAP'); assert.match(b.why, /ATR/);
  assert.strictEqual(b.score, null, 'never a number for a data gap');
});

test('a trend day reaches RUNNING, a chop day does not; side stays WAIT', () => {
  const s = new S.OneSideScanner({ day: '2026-11-10', ctxBy: { A: ctx(), B: ctx() } });
  const evA = s.onBars('A', F.makeSession('2026-11-10', 'trendUp', { seed: 1 }));
  const evB = s.onBars('B', F.makeSession('2026-11-04', 'chop', { seed: 9 }));   // the kit's own chop-day fixture
  assert.ok(evA.some((e) => e.state === 'RUNNING'), JSON.stringify(evA.map((e) => e.state)));
  assert.ok(!evB.some((e) => e.state === 'RUNNING'));
  assert.ok(s.rows().every((r) => r.side === 'WAIT'));
});

test('incremental (bar by bar, live path) == batch (one call) — exact', () => {
  const bars = F.makeSession('2026-11-10', 'trendUp', { seed: 3 });
  const a = new S.OneSideScanner({ day: '2026-11-10', ctxBy: { A: ctx() } });
  const inc = [];
  for (let i = 1; i <= bars.length; i++) inc.push(...a.onBars('A', bars.slice(0, i)));
  const b = new S.OneSideScanner({ day: '2026-11-10', ctxBy: { A: ctx() } });
  const bat = b.onBars('A', bars);
  assert.deepStrictEqual(inc, bat);
  assert.deepStrictEqual(a.row('A'), b.row('A'));
});

test('replay of a recorded day gives the same result twice', () => {
  const ctxBy = { A: ctx(), B: ctx() };
  const bars = { A: F.makeSession('2026-11-10', 'trendUp', { seed: 4 }), B: F.makeSession('2026-11-10', 'chop', { seed: 5 }) };
  assert.deepStrictEqual(S.replayDay('2026-11-10', ctxBy, bars), S.replayDay('2026-11-10', ctxBy, bars));
});

test('alert lanes: 09:30–10:00 ONE-SIDE (STARTING+RVOL≥1.5 or RUNNING), 10:00–15:00 LATE only with RVOL≥3, none after 15:00', () => {
  const d = '2026-11-25';
  assert.strictEqual(S.laneFor({ state: 'STARTING' }, 1.6, at(d, 9, 45)), 'ONE-SIDE');
  assert.strictEqual(S.laneFor({ state: 'STARTING' }, 1.2, at(d, 9, 45)), null);
  assert.strictEqual(S.laneFor({ state: 'RUNNING' }, null, at(d, 9, 59)), 'ONE-SIDE');
  assert.strictEqual(S.laneFor({ state: 'STARTING' }, 2.9, at(d, 11, 0)), null);
  assert.strictEqual(S.laneFor({ state: 'STARTING' }, 3.1, at(d, 11, 0)), 'LATE ONE-SIDE');
  assert.strictEqual(S.laneFor({ state: 'RUNNING' }, 5, at(d, 11, 0)), null, 'RUNNING after 10:00 = screen only');
  assert.strictEqual(S.laneFor({ state: 'STARTING' }, 5, at(d, 15, 1)), null, 'no phone after 15:00');
  assert.strictEqual(S.laneFor({ state: 'STARTING' }, 5, at(d, 9, 29)), null, 'before 09:30 closes = screen only');
  assert.strictEqual(S.laneFor({ state: 'TIRING' }, 5, at(d, 9, 40)), null);
});

test('news tag: before the alert since prev close 15:30, and NEWS AFTER within 60 min', () => {
  const d = '2026-11-25', alertT = at(d, 9, 40), prevClose = at('2026-11-23', 15, 30);
  const news = [
    { sym: 'A', t: at('2026-11-23', 15, 0), title: 'old', source: 'x' },
    { sym: 'A', t: at(d, 9, 28), title: 'Order win', source: 'NSE' },
    { sym: 'B', t: at(d, 9, 30), title: 'other', source: 'y' },
    { sym: 'A', t: at(d, 10, 5), title: 'Block deal', source: 'ET' },
  ];
  assert.strictEqual(S.newsTag(news, 'A', alertT, prevClose).tag, 'NEWS 12m: Order win (NSE)');
  assert.strictEqual(S.newsTag(news, 'C', alertT, prevClose).tag, 'NO NEWS');
  assert.strictEqual(S.newsTag([news[0]], 'A', alertT, prevClose).tag, 'NO NEWS', 'news before the previous close does not count');
  assert.strictEqual(S.newsAfter(news, 'A', alertT), 'NEWS AFTER 25m: Block deal (ET)');
});

test('store: no-trade minutes inside the served range become v:0 flat bars; the end is never invented; special session not a prior session', () => {
  const day = '2026-11-25', t0 = at(day, 9, 15);
  const bars = [{ t: t0, o: 10, h: 11, l: 9, c: 10.5, v: 5 }, { t: t0 + 3 * 60e3, o: 10.5, h: 11, l: 10, c: 10.8, v: 7 }];
  const n = normalizeDay(bars, day);
  assert.strictEqual(n.length, 4);
  assert.deepStrictEqual(n[1], { t: t0 + 60e3, o: 10.5, h: 10.5, l: 10.5, c: 10.5, v: 0 });
  // T300: a served no-trade tail (v:0 flat at the last close, 11-25 15:15-15:18) is dropped; a traded or null-volume tail is kept
  const tail = [...bars, ...[4, 5, 6].map((k) => ({ t: t0 + k * 60e3, o: 10.8, h: 10.8, l: 10.8, c: 10.8, v: 0 }))];
  assert.strictEqual(normalizeDay(tail, day).length, 4, 'flat v:0 tail after the last traded bar is not a session minute');
  assert.strictEqual(normalizeDay([...bars, { t: t0 + 4 * 60e3, o: 10.8, h: 10.8, l: 10.8, c: 10.8, v: null }], day).length, 5, 'null volume (DATA_GAP) is kept');
  assert.strictEqual(normalizeDay([...bars, { t: t0 + 4 * 60e3, o: 10.8, h: 10.9, l: 10.8, c: 10.9, v: 0 }], day).length, 5, 'a moved bar is kept');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osst-'));
  const st = new Store(dir);
  st.writeDay('A', '2026-11-08', bars.map((b) => ({ ...b, t: b.t - 17 * 86400e3 })));   // short (special) session
  for (const dd of ['2026-11-20', '2026-11-23']) st.writeDay('A', dd, F.makeSession(dd, 'chop', { seed: 1 }));
  assert.strictEqual(st.priorSessions('A', day, 20).length, 2, 'the 4-bar special session is skipped');
  assert.strictEqual(st.priorSessions('A', '2026-11-23', 20).length, 1, 'only days strictly before');
});

test('mount: live path → events, ONE-SIDE alert only in its lane, news recorded, no re-send after a restart, bars stored', async () => {
  const mountF = require('../oneside/mount');
  const day = '2026-11-10';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'osm-'));
  const root = path.join(tmp, 'store'), contDir = path.join(tmp, 'cont'), levelsDir = path.join(tmp, 'lv');
  const st = new Store(root);
  prior.forEach((b, i) => st.writeDay('A', new Date(Date.parse('2026-10-01T00:00:00Z') + i * 86400e3).toISOString().slice(0, 10), b));
  fs.mkdirSync(levelsDir, { recursive: true });
  const daily15 = F.dailyFromSessions(prior).slice(-15).map((x, i) => ({ day: 'd' + i, ...x }));
  fs.writeFileSync(path.join(levelsDir, `levels-${day}.json`), JSON.stringify({ v: 2, rows: { A: { daily15, expiry: null } } }));
  const bars = F.makeSession(day, 'trendUp', { seed: 1 });
  const door = { finalAt: (sym, tf, t) => { const b = sym === 'A' ? bars.find((x) => x.t === t) : null; return b ? { state: 'FINAL', bar: b } : { state: 'WAIT', reason: 'x' }; } };
  const sent = [];
  let clock = Date.parse(`${day}T09:00:30+05:30`);
  const news = { items: [{ key: 'k1', title: 'A wins order', publisher: 'NSE', firstSeenAt: new Date(Date.parse(`${day}T09:20:00+05:30`)).toISOString(), symbols: ['A'] }] };
  const mk = () => mountF(null, { root, contDir, levelsDir, noTimer: true, now: () => clock, peek: () => door, universe: async () => ['A'], sectorOf: () => 'BANK',
    fetchLocal: async () => news, inbox: { send: async (x) => { sent.push(x); return { delivered: true }; } } });
  const m1 = mk();
  for (let mm = 9 * 60; mm <= 15 * 60 + 36; mm++) { clock = Date.parse(`${day}T00:00:00Z`) + mm * 60e3 - 330 * 60e3 + 20e3; await m1.tick(); }
  const S1 = m1.state();
  const evs = fs.readFileSync(path.join(contDir, `${day}.jsonl`), 'utf8');
  assert.match(evs, /"state":"STARTING"/); assert.match(evs, /"state":"RUNNING"/);
  const sentKeys = S1.alerts.filter((a) => a.sent).map((a) => a.lane);
  assert.ok(sentKeys.every((l) => l === 'ONE-SIDE' || l === 'LATE ONE-SIDE'));
  assert.strictEqual(sent.length, S1.alerts.filter((a) => a.sent).length);
  for (const a of S1.alerts) assert.strictEqual(!!a.sent, !!(a.lane && !a.suppressed), `${a.state} ${a.closeHHMM} lane ${a.lane}`);
  assert.ok(S1.alerts.every((a) => a.news === 'NEWS ' + Math.round((a.closeT - Date.parse(`${day}T09:20:00+05:30`)) / 60e3) + 'm: A wins order (NSE)'), 'news tag from the recorded item');
  assert.strictEqual(st.readNews(day).length, 1, 'news recorded once with its RECEIVED time');
  assert.strictEqual(st.readDay('A', day).length, bars.length, 'whole day stored');
  const before = sent.length;
  const m2 = mk();   // restart: same day, same bars
  clock = Date.parse(`${day}T11:00:00+05:30`); await m2.tick();
  assert.strictEqual(sent.length, before, 'no alert is sent twice after a restart');
});

test('T299: after 15:40 the mount writes ema-state for the NEXT trading day (today counts as prior), once; routes mounted', async () => {
  const mountF = require('../oneside/mount');
  const day = '2026-11-13';   // Friday -> next trading day Monday 2026-11-16
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'osme-'));
  const root = path.join(tmp, 'store'), contDir = path.join(tmp, 'cont'), levelsDir = path.join(tmp, 'lv'), emaRoot = path.join(tmp, 'proj');
  const st = new Store(root);
  prior.forEach((b, i) => st.writeDay('A', new Date(Date.parse('2026-10-01T00:00:00Z') + i * 86400e3).toISOString().slice(0, 10), b));
  fs.mkdirSync(levelsDir, { recursive: true });
  const daily15 = F.dailyFromSessions(prior).slice(-15).map((x, i) => ({ day: 'd' + i, ...x }));
  fs.writeFileSync(path.join(levelsDir, `levels-${day}.json`), JSON.stringify({ v: 2, rows: { A: { daily15, expiry: null } } }));
  const bars = F.makeSession(day, 'trendUp', { seed: 2 });
  const door = { finalAt: (sym, tf, t) => { const b = sym === 'A' ? bars.find((x) => x.t === t) : null; return b ? { state: 'FINAL', bar: b } : { state: 'WAIT', reason: 'x' }; } };
  const routes = [];
  const app = { get: (p) => routes.push(p) };
  let clock = 0;
  const m = mountF(app, { root, contDir, levelsDir, emaRoot, noTimer: true, now: () => clock, peek: () => door, universe: async () => ['A'], sectorOf: () => 'BANK',
    fetchLocal: async () => ({ items: [] }), inbox: { send: async () => ({ delivered: true }) } });
  assert.ok(routes.includes('/api/ema/triggers'), 'ema route mounted when emaRoot is given');
  for (let mm = 9 * 60; mm <= 15 * 60 + 41; mm++) { clock = Date.parse(`${day}T00:00:00Z`) + mm * 60e3 - 330 * 60e3 + 20e3; await m.tick(); }
  const f = path.join(emaRoot, 'data', 'ema-state', '2026-11-16.json');
  assert.ok(fs.existsSync(f), 'state for the next trading day written');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.strictEqual(j.day, '2026-11-16');
  assert.ok(j.symbols.A, 'symbol A present');
  const t0 = fs.statSync(f).mtimeMs;
  await m.tick();
  assert.strictEqual(fs.statSync(f).mtimeMs, t0, 'built once per day (no rewrite)');
  assert.match(fs.readFileSync(path.join(contDir, `${day}.jsonl`), 'utf8'), /"type":"ema-state"/);
  const sf = path.join(emaRoot, 'data', 'ema-stage', `${day}.json`);
  assert.ok(fs.existsSync(sf), 'evening stage report for today written');
  const sr = JSON.parse(fs.readFileSync(sf, 'utf8'));
  assert.strictEqual(sr.day, day);
  assert.strictEqual(sr.infoOnly, true);
  assert.match(sr.verified, /NOT_COMPUTED/);
  assert.match(fs.readFileSync(path.join(contDir, `${day}.jsonl`), 'utf8'), /"type":"ema-stage"/);
  const cf = path.join(emaRoot, 'data', 'combos', `${day}.jsonl`);
  assert.ok(fs.existsSync(cf), 'evening combos file for today written');
  const cl = fs.readFileSync(cf, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.strictEqual(cl[0].type, 'inPlayTop');
  assert.ok(cl.every((r) => r.infoOnly === true), 'combos rows INFO_ONLY');
  assert.ok(cl.some((r) => r.type === 'C3' && r.status === 'NOT_COMPUTED'));
  const c0 = fs.statSync(cf).mtimeMs;
  await m.tick();
  assert.strictEqual(fs.statSync(cf).mtimeMs, c0, 'combos written once per day (no rewrite)');
  assert.match(fs.readFileSync(path.join(contDir, `${day}.jsonl`), 'utf8'), /"type":"combos"/);
  const noEma = []; mountF({ get: (p) => noEma.push(p) }, { root, contDir, levelsDir, noTimer: true, universe: async () => [], sectorOf: () => null });
  assert.ok(!noEma.includes('/api/ema/triggers'), 'no ema route in test wiring without emaRoot');
});

test('phone cap: 15 same-minute ONE-SIDE alerts → 10 sent (best score, then RVOL) + 1 summary; restart keeps the count', async () => {
  const mountF = require('../oneside/mount');
  const day = '2026-11-10';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oscap-'));
  const root = path.join(tmp, 'store'), contDir = path.join(tmp, 'cont'), levelsDir = path.join(tmp, 'lv');
  const syms = Array.from({ length: 15 }, (_, i) => 'S' + String(i).padStart(2, '0'));
  const st = new Store(root);
  fs.mkdirSync(levelsDir, { recursive: true });
  const daily15 = F.dailyFromSessions(prior).slice(-15).map((x, i) => ({ day: 'd' + i, ...x }));
  const rows = {};
  for (const s of syms) { prior.forEach((b, i) => st.writeDay(s, new Date(Date.parse('2026-10-01T00:00:00Z') + i * 86400e3).toISOString().slice(0, 10), b)); rows[s] = { daily15 }; }
  fs.writeFileSync(path.join(levelsDir, `levels-${day}.json`), JSON.stringify({ v: 2, rows }));
  const bars = F.makeSession(day, 'trendUp', { seed: 1 });   // every stock moves the same way at the same minute
  const door = { finalAt: (sym, tf, t) => { const b = bars.find((x) => x.t === t); return b ? { state: 'FINAL', bar: b } : { state: 'WAIT', reason: 'x' }; } };
  const sent = [];
  let clock = 0;
  const mk = () => mountF(null, { root, contDir, levelsDir, noTimer: true, now: () => clock, peek: () => door, universe: async () => syms,
    inbox: { send: async (x) => { sent.push(x); return { delivered: true }; } } });
  const m = mk();
  for (let mm = 9 * 60; mm <= 10 * 60 + 5; mm++) { clock = Date.parse(`${day}T00:00:00Z`) + mm * 60e3 - 330 * 60e3 + 20e3; await m.tick(); }
  const S1 = m.state();
  const lane = S1.alerts.filter((a) => a.lane === 'ONE-SIDE');
  assert.ok(lane.length >= 15, 'every stock produced a ONE-SIDE signal: ' + lane.length);
  assert.strictEqual(lane.filter((a) => a.sent).length, 10);
  assert.strictEqual(lane.filter((a) => a.capped).length, lane.length - 10, 'the rest are logged, not sent');
  const summary = sent.filter((x) => /broad move/.test(x.title));
  assert.strictEqual(summary.length, 1); assert.match(summary[0].title, /^15 stocks moving/);
  assert.strictEqual(sent.length, 11);
  const m2 = mk();
  clock = Date.parse(`${day}T10:10:00+05:30`); await m2.tick();
  assert.strictEqual(sent.length, 11, 'restart: no new phone alert, no second summary');
});

test('opt1m: ticks → minute bars (OHLC, v from cumulative volume, last OI); gaps v:0; no bars before the stream started', () => {
  const O = require('../oneside/opt1m');
  const day = '2026-11-25', m = (hh, mm, s = 0) => Date.parse(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(s).padStart(2, '0')}+05:30`);
  const r0 = m(9, 20, 1);
  const ticks = [
    { t: m(9, 16, 5), r: r0, ltp: 9, vol: 100, oi: 10 },          // trade time before the bot listened → dropped
    { t: m(9, 20, 2), r: r0, ltp: 10, vol: 500, oi: 50 },
    { t: m(9, 20, 40), r: r0 + 38e3, ltp: 12, vol: 700, oi: 55 },
    { t: m(9, 23, 1), r: m(9, 23, 2), ltp: 11, vol: 900, oi: 60 },
  ];
  const b = O.barsFromTicks(ticks, day);
  assert.strictEqual(b.length, 4, '09:20, 09:21 (v0), 09:22 (v0), 09:23');
  assert.deepStrictEqual(b[0], { t: m(9, 20), o: 10, h: 12, l: 10, c: 12, v: 700, oi: 55, firstFromCum: true });
  assert.deepStrictEqual(b[1], { t: m(9, 21), o: 12, h: 12, l: 12, c: 12, v: 0, oi: 55 });
  assert.deepStrictEqual(b[3], { t: m(9, 23), o: 11, h: 11, l: 11, c: 11, v: 200, oi: 60 });
});

test('GET /api/oneside/report: bad date 400, missing 404, saved report served as markdown', async () => {
  const mountF = require('../oneside/mount');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'osr-'));
  const routes = {};
  const app = { get: (p, h) => { routes[p] = h; } };
  mountF(app, { root: path.join(tmp, 's'), contDir: path.join(tmp, 'c'), levelsDir: path.join(tmp, 'l'), noTimer: true, universe: async () => [], sectorOf: () => null });
  const call = (q) => { const o = { code: 200 }; const res = { status: (c) => { o.code = c; return res; }, json: (b) => { o.body = b; } }; routes['/api/oneside/report']({ query: q }, res); return o; };
  assert.strictEqual(call({ date: 'x' }).code, 400);
  assert.strictEqual(call({ date: '1999-01-01' }).code, 404);
  const rp = path.join(__dirname, '..', 'reports', 'oneside', '2026-11-23.md');
  if (fs.existsSync(rp)) { const o = call({ date: '2026-11-23' }); assert.strictEqual(o.code, 200); assert.strictEqual(o.body.ok, true); assert.ok(o.body.markdown.length > 0); }
});

test('GET /api/continuous/sectors: full sector map with 0 counts when nothing is recording (not [])', async () => {
  const mountF = require('../oneside/mount');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oss-'));
  const routes = {};
  const app = { get: (p, h) => { routes[p] = h; } };
  const sec = { A: 'BANK', B: 'BANK', C: 'IT' };
  mountF(app, { root: path.join(tmp, 's'), contDir: path.join(tmp, 'c'), levelsDir: path.join(tmp, 'l'), noTimer: true, universe: async () => ['A', 'B', 'C', 'D'], sectorOf: (s) => sec[s] || null });
  let body; await routes['/api/continuous/sectors']({ query: {} }, { json: (b) => { body = b; } });
  assert.deepStrictEqual(body.map((x) => x.sector).sort(), ['BANK', 'IT']);
  assert.ok(body.every((x) => x.runningUp === 0 && x.runningDown === 0 && x.total === 0));
});

test('news tag: BACKLOG items (received before the day poll start) never tag an alert', () => {
  const d = '2026-11-25', alertT = at(d, 9, 40), prevClose = at('2026-11-23', 15, 30);
  const news = [{ sym: 'A', t: at(d, 9, 28), title: 'Late-fed old story', source: 'RSS', backlog: true }];
  assert.strictEqual(S.newsTag(news, 'A', alertT, prevClose).tag, 'NO NEWS');
  assert.strictEqual(S.newsTag([{ ...news[0], backlog: false }], 'A', alertT, prevClose).tag, 'NEWS 12m: Late-fed old story (RSS)');
});
