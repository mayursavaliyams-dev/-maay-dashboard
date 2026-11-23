'use strict';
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
