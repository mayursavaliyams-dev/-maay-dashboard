'use strict';
/* 26-11 docs/ALERT-2940-TIMING-RESEARCH-2026-11-26.md steps 1, 3, 4: alert-context, tick-milestones (shadow),
   alert-timeliness, and the alerts-engine enrichment (eventAt / delaySec / ctx.stock / chainUrl). 0 network. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log('  ✓ ' + m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log('  ✓ ' + m); };
console.log('alert-timing');

const D = '2026-11-27';
const T = (h, m, s = 0) => Date.parse(`${D}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}+05:30`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alert-timing-'));

/* ── alert-context ─────────────────────────────────────────────────────────── */
const CTX = require('../alert-context.js');
{
  const bars = [];
  // 09:15..09:41 (27 bars) → 9 complete 3-min buckets; prices up, up, down, up ...
  const dirs = [1, 1, -1, 1, 0, -1, 1, 1, 1];
  let p = 100;
  for (let b = 0; b < 9; b++) for (let i = 0; i < 3; i++) {
    const o = p; const c = i === 2 ? o + dirs[b] : o; bars.push({ t: T(9, 15 + b * 3 + i), o, h: Math.max(o, c) + 0.1, l: Math.min(o, c) - 0.1, c, v: 100 }); p = c;
  }
  bars.push({ t: T(9, 42), o: p, h: p + 5, l: p, c: p + 5, v: 100 });   // forming bucket (1 bar) must not count
  eq(CTX.path3m(bars), '▲▼▲–▼▲▲▲', 'path3m: last 8 COMPLETE 3-min candles on the 09:15 grid (▲ up, ▼ down, – flat); a 1-bar bucket is ignored');
  const vw = CTX.vwapOf(bars);
  ok(vw > 100 && vw < p + 5, `vwapOf: typical price × volume (${vw.toFixed(2)})`);
  eq(CTX.vwapOf([{ t: 1, h: 1, l: 1, c: 1, v: 0 }]), null, 'vwapOf: no volume → null (never a guess)');
  const row = { symbol: 'ABC', state: 'RUNNING', dir: 1, score: 8.1, moveATR: 1.2, vwapSidePct: 93.3, runningSinceMin: 20, asOf: T(10, 41) };
  const s = CTX.stockContext({ row, bars, optionType: 'CE' });
  eq([s.state, s.dir, s.sinceHHMM, s.score, s.aligned, s.aboveVwap], ['RUNNING', 1, '10:21', 8.1, true, true], 'stockContext: state, dir, since = asOf − runningSinceMin (IST), score, CE with an up move = aligned, last close above VWAP');
  eq(CTX.stockContext({ row, bars: null, optionType: 'PE' }).aligned, false, 'stockContext: PE against an up move = not aligned');
  const n = CTX.stockContext({ row: { state: 'STARTING', dir: 0 }, bars: null, optionType: 'CE' });
  eq([n.aligned, n.sinceHHMM, n.path, n.aboveVwap], [null, null, null, null], 'stockContext: missing inputs stay null');
  eq(CTX.stockContext({}), null, 'stockContext: no row and no bars → null');
  eq([CTX.chainUrl('abc'), CTX.chainUrl('NIFTY'), CTX.chainUrl('')], ['/option-chains.html?q=ABC', '/heatmap.html', null], 'chainUrl: stock → Option Chains page, index → Index Option Chain');
  eq([CTX.delaySec(T(10, 0, 30), T(10, 0)), CTX.delaySec(T(10, 0), null)], [30, null], 'delaySec: whole seconds, null when the event time is unknown');
}

/* ── tick-milestones (shadow) ─────────────────────────────────────────────── */
const TM = require('../tick-milestones.js');
{
  const dir = path.join(tmp, 'tm');
  const contracts = { 'NSE_FNO:1': { key: `ABC|CE|100|2026-12-29` }, 'BSE_FNO:7': { key: `SENSEX|PE|80000|2026-12-04` } };
  const tm = new TM.TickMilestones({ dir, levels: () => [3, 2, 1.5], minLow: () => 1, contractOf: (k) => contracts[k] || null, now: () => T(8, 0) });
  const tick = (k, ltp, t) => tm.onTick(k, { last_price: ltp, at: t, ltt: Math.floor(t / 1000) });
  eq(tick('NSE_FNO:1', 1, T(9, 10)), null, 'pre-open tick (09:10) is not the session low');
  tick('NSE_FNO:1', 10, T(9, 15, 5)); tick('NSE_FNO:1', 8, T(9, 20)); tick('NSE_FNO:1', 11, T(9, 25));
  const e15 = tick('NSE_FNO:1', 12.1, T(9, 30, 7));
  ok(e15 && e15.level === 1.5 && e15.tickAt === T(9, 30, 7) && e15.low === 8, 'first tick at 1.5 × the TICK day-low (8 at 09:20) is recorded with its receive time');
  eq(tick('NSE_FNO:1', 12.5, T(9, 31)), null, 'once per level per day (debounced)');
  const e2 = tick('NSE_FNO:1', 24.5, T(9, 40));
  ok(e2 && e2.level === 3, 'a jump through 2X and 3X in one tick records both levels (returns the highest)');
  eq(tm.lookup('ABC|CE|100|2026-12-29', 2).tickAt, T(9, 40), 'lookup(key, level) → the shadow event');
  eq(tick('NSE_FNO:999', 50, T(9, 40)), null, 'a feed key with no master contract is ignored (counted unknown)');
  eq(tick('NSE_EQ:5', 50, T(9, 40)), null, 'non-option segments are ignored');
  const rows = TM.readEvents(dir, D);
  eq(rows.map((r) => r.level), [1.5, 2, 3], 'events are appended to tick-milestones-<day>.jsonl');
  fs.appendFileSync(path.join(dir, `tick-milestones-${D}.jsonl`), '{"torn":');
  eq(TM.readEvents(dir, D).length, 3, 'a torn last line is skipped');
  ok(rows.every((r) => r.partialDay === false), 'watching from before 09:15 → partialDay false');
  const late = new TM.TickMilestones({ dir: path.join(tmp, 'tm2'), levels: () => [2], contractOf: (k) => contracts[k] || null, now: () => T(11, 0) });
  late.onTick('NSE_FNO:1', { last_price: 5, at: T(11, 1) }); const le = late.onTick('NSE_FNO:1', { last_price: 10, at: T(11, 2) });
  ok(le && le.partialDay === true, 'started after 09:15 (restart mid-session) → partialDay true: the low may not be the true day low');
  const small = new TM.TickMilestones({ dir: path.join(tmp, 'tm3'), levels: () => [2], maxKeys: 1, contractOf: (k) => contracts[k] || null, now: () => T(8, 0) });
  small.onTick('NSE_FNO:1', { last_price: 5, at: T(9, 20) }); small.onTick('BSE_FNO:7', { last_price: 5, at: T(9, 20) });
  eq([small.status().contracts, small.status().dropped], [1, 1], 'memory bounded: maxKeys contracts, extra ones counted as dropped');
  const next = new TM.TickMilestones({ dir: path.join(tmp, 'tm4'), levels: () => [2], contractOf: (k) => contracts[k] || null, now: () => T(8, 0) });
  next.onTick('NSE_FNO:1', { last_price: 5, at: T(9, 20) }); next.onTick('NSE_FNO:1', { last_price: 10, at: Date.parse('2026-11-28T09:20:00+05:30') });
  eq(next.status().events, 0, 'a new IST day resets the low (yesterday\'s low never makes today\'s multiple)');
}

/* ── alerts-engine enrichment ─────────────────────────────────────────────── */
require('../contract-name.js')._useFiles({ master: path.join(__dirname, 'fixtures', 'contract-master.sample.csv') });
const { AlertsEngine } = require('../alerts-engine.js');
{
  const dir = fs.mkdtempSync(path.join(tmp, 'eng-'));
  const bars = []; for (let i = 0; i < 30; i++) bars.push({ t: T(9, 15 + i), o: 100 + i, h: 101 + i, l: 99 + i, c: 100.5 + i, v: 100 });
  const src = { row: (s) => (s === 'ABC' ? { symbol: 'ABC', state: 'RUNNING', dir: -1, score: 7.4, moveATR: 0.9, vwapSidePct: 80, runningSinceMin: 12, asOf: T(10, 0) } : null), bars: (s) => (s === 'ABC' ? bars : null) };
  const E = new AlertsEngine({ now: () => T(10, 0), dir, configFile: path.join(dir, 'alerts.json'), noBuild: true, stockSource: src, inbox: { send: async () => ({ delivered: true }) },   // never the live inbox
    dirs: { optCandles: tmp, blastMin: tmp, emaCards: tmp, newsPanel: tmp, boardMeetings: path.join(tmp, 'bm.json'), ledgers: [], stockOptions: tmp } });
  E.tickMs = { lookup: (k, lv) => (k === `ABC|CE|100|2026-12-29` && lv === 2 ? { tickAt: T(9, 58, 50), low: 3.01 } : null) };
  const c = { rule: 'milestone', level: 2, title: '2X from day low', contract: { sym: 'ABC', type: 'CE', strike: 100, expiry: '2026-12-29' }, price: 6.1,
    eventAt: T(9, 59), eventSource: 'minute-sample', levelX: 2, lowSampled: 3, fields: { side: 'CALL', premium: 6.1 } };
  const a = E.emit(c, T(10, 0, 20));
  ok(a && a.eventAt === T(9, 58, 50) && a.eventSource === 'tick' && a.delaySec === 90, 'milestone: the shadow TICK event wins when its low agrees with the rule\'s low (≤ 1 %): eventAt 09:58:50, delay 90 s');
  ok(a.tickEventAt === T(9, 58, 50) && a.levelX === 2, 'tickEventAt + levelX kept on the record');
  ok(a.ctx && a.ctx.stock && a.ctx.stock.state === 'RUNNING' && a.ctx.stock.aligned === false && a.ctx.stock.sinceHHMM === '09:48' && a.ctx.stock.aboveVwap === true && typeof a.ctx.stock.path === 'string',
    'ctx.stock from the in-process one-side view: RUNNING ▼ since 09:48, CE against the move → aligned false, above VWAP, path');
  eq(a.chainUrl, '/option-chains.html?q=ABC', 'chainUrl to the strike page');
  ok(/2X from day low/.test(a.text) && !/delay/i.test(a.text), 'the message text is unchanged (fields are additive)');
  E.tickMs = { lookup: () => ({ tickAt: T(9, 50), low: 2 }) };   // tick low far from the rule's low (restart mid-day)
  const b = E.emit({ ...c, contract: { ...c.contract, strike: 110 }, onceKey: 'x2' }, T(10, 0, 40));
  ok(b.eventSource === 'minute-sample' && b.eventAt === T(9, 59) && b.tickEventAt === T(9, 50), 'tick low disagrees (> 1 %) → the rule\'s own minute stays the event; the tick time is still recorded');
  E.tickMs = null;
  const n = E.emit({ rule: 'cand2x', contract: { sym: 'NIFTY', type: 'PE', strike: 25000, expiry: '2026-12-02' }, title: '2X candidate', fields: {} }, T(10, 1));
  ok(n && n.eventAt === null && n.delaySec === null && n.ctx.stock === null && n.chainUrl === '/heatmap.html', 'no event time from the rule → null (never guessed); an index has no stock track, chain → Index Option Chain');
  const st = E.emit({ rule: 'silentBuildup', subject: 'ABC', title: 'Silent build-up', fields: {}, tag: 'STOCK' }, T(10, 2));
  ok(st && st.chainUrl === '/option-chains.html?q=ABC' && st.ctx.stock && st.ctx.stock.state === 'RUNNING', 'a STOCK alert without a contract: the subject\'s board stock gets the track + chain link');
}

/* ── alert-timeliness ─────────────────────────────────────────────────────── */
const AT = require('../alert-timeliness.js');
{
  const dir = path.join(tmp, 'at'); fs.mkdirSync(dir, { recursive: true });
  const rows = [
    { rule: 'milestone', at: T(10, 2), title: '2X from day low', contract: { sym: 'ABC', type: 'CE', strike: 100, expiry: '2026-12-29' }, bars: 'ws-trades', delivered: [{ ch: 'inbox' }], eventAt: T(10, 0) },
    { rule: 'milestone', at: T(11, 0), title: '3X from day low', contract: { sym: 'ABC', type: 'CE', strike: 100, expiry: '2026-12-29' }, bars: 'sampled', delivered: [] },
    { rule: 'cand2x', at: T(10, 5), contract: { sym: 'X', type: 'PE', strike: 1, expiry: '2026-12-29' }, bars: 'sampled', delivered: [{ ch: 'inbox' }] },
  ];
  fs.writeFileSync(path.join(dir, `alerts-${D}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n{"bad"\n');
  fs.writeFileSync(path.join(dir, `tick-milestones-${D}.jsonl`), [
    { key: 'ABC|CE|100|2026-12-29', level: 2, tickAt: T(9, 59, 30), low: 3 }, { key: 'ABC|CE|100|2026-12-29', level: 3, tickAt: T(10, 30), low: 3 }, { key: 'Q|CE|1|2026-12-29', level: 2, tickAt: T(10, 30), low: 3 },
  ].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const r = AT.report({ dir, day: D });
  const m = r.rules.find((x) => x.rule === 'milestone');
  eq([m.n, m.sent, m.wsShare, m.eventDelay.n, m.eventDelay.p50, m.tickDelay.n, m.tickDelay.max], [2, 1, 50, 1, 120, 2, 1800], 'per rule: n, sent, WebSocket share, delay vs eventAt, delay vs the shadow tick (matched by contract + level)');
  eq([r.shadow.events, r.shadow.matchedToAlert, r.shadow.unalerted], [3, 2, 1], 'shadow events never alerted are counted');
  eq(AT.report({ dir, day: '2026-01-01' }).error, 'NO_ALERT_LOG', 'no log → NO_ALERT_LOG, not zeros');
}

/* ── the mount route (no timers) ──────────────────────────────────────────── */
{
  const routes = {}; const app = { get: (p, fn) => { routes[p] = fn; }, post: () => {}, use: () => {} };
  const dir = path.join(tmp, 'at');
  const E = require('../alerts-engine.mount.js').mount(app, { engine: { dir, status: () => ({}), subscribe: () => () => {}, settings: () => ({}), muteView: () => ({}), muteChanges: () => ({}), feed: () => ({}), ensureTable: () => {}, cfg: {} }, noTimer: true, noBuild: true, configGuard: false, tokenSources: false, outlookGrade: false, restartNote: false });
  ok(E && typeof routes['/api/alerts-engine/timeliness'] === 'function', 'GET /api/alerts-engine/timeliness is mounted by alerts-engine.mount (no server.js change)');
  let out = null, code = 200; routes['/api/alerts-engine/timeliness']({ query: { day: D } }, { status: (c) => { code = c; return { json: (j) => { out = j; } }; }, json: (j) => { out = j; } });
  ok(code === 200 && out.ok && out.rules.length === 2 && out.tickMilestones.enabled === false, 'route answers the report (tick milestones off when the mount has no timers)');
}

console.log(`\nalert-timing: ${pass} passed`);
