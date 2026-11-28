'use strict';
// @test:unit @test:regression
/* tools/one-side-coverage.js — offline: fake bot, temp folders, no network, no broker. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const C = require('../tools/one-side-coverage');

const T0 = Date.parse('2026-11-12T10:00:00+05:30');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'osc-'));

function fakeBot(map) {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    const u = new URL(url), hit = map(u);
    if (hit === 'throw') throw new Error('boom');
    return { status: hit.status, json: async () => hit.body };
  };
  return { fetchFn, calls };
}

test('only an http loopback bot may be asked', () => {
  assert.strictEqual(C.assertLoopback('http://127.0.0.1:3000/x'), 'http://127.0.0.1:3000');
  assert.throws(() => C.assertLoopback('https://127.0.0.1:3000'));
  assert.throws(() => C.assertLoopback('http://example.com'));
  assert.throws(() => C.assertLoopback('http://192.168.1.5:3000'));
});

test('trackState names why a stock is not tracked', () => {
  const s = (sc, mv) => C.trackState(sc, mv).state;
  assert.strictEqual(s({ inScanner: true, warm: true }, { status: 'WAIT', lastClosedAt: '2026-11-12T04:33:00Z', reasons: ['Efficiency too low'] }), 'TRACKED');
  assert.strictEqual(s({ inScanner: true, warm: true }, { status: 'DETECTED', lastClosedAt: '2026-11-12T04:33:00Z', reasons: [] }), 'TRACKED');
  assert.strictEqual(s({ inScanner: true, warm: true }, { status: 'WAIT', lastClosedAt: null, reasons: ['Market closed; no current movement detection'] }), 'MARKET_CLOSED');
  assert.strictEqual(s({ inScanner: false }, { status: 'WAIT', lastClosedAt: null, reasons: ['NO FINAL SOURCE'] }), 'NO_CANDLE_SOURCE');
  assert.strictEqual(s({ inScanner: true, warm: false, warmError: 'x' }, { status: 'WAIT', lastClosedAt: null, reasons: ['WARMUP INCOMPLETE'] }), 'WARMING');
  const b = C.trackState({ inScanner: true, warm: true }, { status: 'WAIT', lastClosedAt: null, reasons: ['Stock is in the current F&O ban list'] });
  assert.deepStrictEqual(b, { state: 'BLOCKED', why: 'Stock is in the current F&O ban list' });
  assert.strictEqual(s({ inScanner: true, warm: true }, { error: 'timeout' }), 'UNKNOWN');
  assert.strictEqual(s(null, null), 'UNKNOWN');
});

test('readEligibility: count comes from the file; an older file is flagged stale; none -> null', () => {
  const dir = tmp();
  assert.strictEqual(C.readEligibility(dir, '2026-11-12'), null);
  fs.writeFileSync(path.join(dir, '2026-11-11.json'), JSON.stringify({ day: '2026-11-11', fetchedAt: 'x', symbols: { B: {}, A: {} }, banned: ['A'] }));
  const old = C.readEligibility(dir, '2026-11-12');
  assert.deepStrictEqual([old.stale, old.symbols, old.banned, old.day], [true, ['A', 'B'], ['A'], '2026-11-11']);
  fs.writeFileSync(path.join(dir, '2026-11-12.json'), JSON.stringify({ day: '2026-11-12', symbols: { A: {}, B: {}, C: {} } }));
  const cur = C.readEligibility(dir, '2026-11-12');
  assert.deepStrictEqual([cur.stale, cur.symbols.length, cur.banned], [false, 3, null]);
  fs.writeFileSync(path.join(dir, '2026-11-13.json'), JSON.stringify({ day: '2026-11-13', symbols: {} }));
  assert.strictEqual(C.readEligibility(dir, '2026-11-13'), null, 'an empty list is unknown, not zero stocks');
});

test('collect: asks only the two read routes per stock, keeps missing values null, summarises', async () => {
  const elig = { day: '2026-11-12', fetchedAt: 'f', stale: false, symbols: ['AAA', 'BBB', 'CCC', 'M&M'], banned: ['CCC'], file: 'x.json' };
  const { fetchFn, calls } = fakeBot((u) => {
    if (u.pathname === '/healthz') return { status: 200, body: { status: 'ok', bootId: 7 } };
    if (u.pathname === '/api/stock-paper/universe') return { status: 200, body: { ok: true, symbols: ['AAA', 'BBB', 'CCC', 'ZZZ'] } };
    if (u.pathname.startsWith('/api/ema-scanner/symbol/')) {
      const s = decodeURIComponent(u.pathname.split('/').pop());
      if (s === 'BBB') return { status: 404, body: { ok: false } };
      if (s === 'M&M') return 'throw';
      return { status: 200, body: { ok: true, warm: true, warmError: null, ageSec: 4 } };
    }
    if (u.pathname === '/api/stock-paper/movement') {
      const s = u.searchParams.get('symbol');
      if (s === 'AAA') return { status: 200, body: { status: 'DETECTED', direction: 'UP', studySide: 'CALL', lastClosedAt: '2026-11-12T04:30:00.000Z', closedBars: 300, source: 'FINAL', reasons: [], reasonsGu: [],
        metrics: { movePct: 1.2, efficiency: 0.8, directionalFraction: 1, pullbackPct: 10, extensionAtr: 1 }, supertrendEma: { status: 'SIGNAL', direction: 'UP' } } };
      if (s === 'BBB') return { status: 200, body: { status: 'WAIT', lastClosedAt: null, closedBars: 0, reasons: ['NO FINAL SOURCE'], reasonsGu: ['x'], metrics: {} } };
      if (s === 'CCC') return { status: 200, body: { status: 'WAIT', lastClosedAt: null, reasons: ['Stock is in the current F&O ban list'], metrics: { movePct: null } } };
      return { status: 500, body: null };
    }
    return { status: 404, body: null };
  });
  const snap = await C.collect({ fetch: fetchFn, now: () => T0, eligibility: elig, prices: false });
  assert.ok(calls.every((c) => c.startsWith('http://127.0.0.1:3000/')));
  assert.strictEqual(calls.length, 2 + 4 * 2);
  assert.ok(calls.some((c) => c.includes('symbol=M%26M')), '& is encoded');
  assert.deepStrictEqual(snap.summary.byState, { TRACKED: 1, NO_CANDLE_SOURCE: 1, BLOCKED: 1, UNKNOWN: 1 });
  assert.deepStrictEqual([snap.summary.detected, snap.summary.up, snap.summary.down, snap.summary.inScanner], [1, 1, 0, 2]);
  assert.deepStrictEqual(snap.summary.notInScanner, ['BBB']);
  assert.deepStrictEqual([snap.list.count, snap.list.botUniverseCount, snap.list.missingInBot, snap.list.extraInBot], [4, 4, ['M&M'], ['ZZZ']]);
  const a = snap.rows[0], c = snap.rows[2];
  assert.deepStrictEqual([a.state, a.direction, a.side, a.movePct, a.stEma.status, a.banned], ['TRACKED', 'UP', 'CALL', 1.2, 'SIGNAL', false]);
  assert.deepStrictEqual([c.state, c.movePct, c.efficiency, c.banned, c.stEma], ['BLOCKED', null, null, true, null]);
  assert.strictEqual(snap.source.dhanCalls, 0);
  assert.strictEqual(snap.prices, null);
});

test('collect refuses when the bot is down or the list is unknown', async () => {
  const down = fakeBot(() => 'throw');
  await assert.rejects(C.collect({ fetch: down.fetchFn, now: () => T0, eligibility: { symbols: ['A'], day: 'd' } }), /not answering/);
  await assert.rejects(C.collect({ fetch: down.fetchFn, now: () => T0, eligibilityDir: tmp() }), /stock list is unknown/);
});

test('appendHistory adds each detected FINAL bar once and never rewrites', () => {
  const dir = tmp();
  const snap = { day: '2026-11-12', generatedAt: 'g', rows: [
    { sym: 'AAA', status: 'DETECTED', direction: 'UP', lastClosedAt: 't1' },
    { sym: 'BBB', status: 'WAIT', lastClosedAt: 't1' },
    { sym: 'CCC', status: 'DETECTED', direction: 'DOWN', lastClosedAt: null }] };
  assert.strictEqual(C.appendHistory(snap, dir), 1);
  assert.strictEqual(C.appendHistory(snap, dir), 0);
  snap.rows[0].lastClosedAt = 't2';
  assert.strictEqual(C.appendHistory(snap, dir), 1);
  const lines = fs.readFileSync(path.join(dir, '2026-11-12.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepStrictEqual(lines.map((l) => [l.sym, l.lastClosedAt]), [['AAA', 't1'], ['AAA', 't2']]);
});

test('loop timing: one run 15 s after each closed 3-minute candle, weekdays, ends after 15:33', () => {
  const at = (s) => Date.parse(s + '+05:30'), iso = (ms) => (ms == null ? null : new Date(ms + 19800000).toISOString().slice(0, 19));
  assert.strictEqual(iso(C.nextRunAt(at('2026-11-13T08:00:00'))), '2026-11-13T09:18:15');       // Friday, before open
  assert.strictEqual(iso(C.nextRunAt(at('2026-11-13T09:18:15'))), '2026-11-13T09:21:15');       // strictly after
  assert.strictEqual(iso(C.nextRunAt(at('2026-11-13T12:00:20'))), '2026-11-13T12:03:15');
  assert.strictEqual(iso(C.nextRunAt(at('2026-11-13T15:31:00'))), '2026-11-13T15:33:15');
  assert.strictEqual(C.nextRunAt(at('2026-11-13T15:33:15')), null);
  assert.strictEqual(C.nextRunAt(at('2026-11-14T10:00:00')), null, 'Saturday');
  assert.strictEqual(C.nextRunAt(at('2026-11-15T10:00:00')), null, 'Sunday');
});

test('loop: sleeps to each due time, survives a failed run, holds one lock, archives it at the end', async () => {
  const dir = tmp(), lockFile = path.join(dir, 'loop.lock');
  let clock = Date.parse('2026-11-13T15:25:00+05:30'), n = 0; const slept = [];
  const o = { now: () => clock, sleep: async (ms) => { slept.push(ms); clock += ms; }, lockFile,
    runOnce: async () => { n++; assert.ok(fs.existsSync(lockFile)); if (n === 2) throw new Error('bot down'); clock += 8000; } };
  assert.strictEqual(await C.loop(o), 0);
  assert.strictEqual(n, 3, '15:27, 15:30 and 15:33');
  assert.deepStrictEqual(slept, [135000, 172000, 180000]);
  assert.ok(!fs.existsSync(lockFile) && fs.existsSync(lockFile + '.done'));
  fs.writeFileSync(lockFile, 'x');                                                              // a live lock: second loop does nothing
  clock = Date.parse('2026-11-13T10:00:00+05:30'); fs.utimesSync(lockFile, new Date(clock), new Date(clock));
  let ran = false;
  assert.strictEqual(await C.loop({ ...o, runOnce: async () => { ran = true; } }), 0);
  assert.strictEqual(ran, false);
  assert.ok(fs.existsSync(lockFile));
});

test('price check: bot 1-minute candles vs the NSE daily file', () => {
  const warm = tmp(), bhav = tmp(), day = '2026-11-11';
  const at = (hm) => Date.parse(`${day}T${hm}:00+05:30`);
  const save = (name, key, rows, lastDay = day) => fs.writeFileSync(path.join(warm, name + '.1m.json'), JSON.stringify({ v: 2, key, lastDay, rows }));
  save('AAA', 'AAA', [[at('09:15'), 100, 101, 99.5, 100.5, 10], [at('09:16'), 100.5, 103, 100, 102, 20], [Date.parse('2026-11-10T09:15:00+05:30'), 500, 600, 400, 500, 1]]);
  save('BBB', 'BBB', [[at('09:15'), 50, 51, 49, 50, 5], [at('15:14'), 50, 50.5, 49.5, 50, 5]]);        // official high came after the bot's last minute
  save('CCC', 'CCC', [[at('09:15'), 20, 25, 19, 21, null]]);                                        // bot high above the official high
  save('M_M', 'M&M', [[at('09:15'), 10, 10, 10, 10, 1]]);
  save('EEE', 'OTHER', [[at('09:15'), 1, 1, 1, 1, 1]]);                                              // file belongs to another symbol
  const csv = ['date,sym,open,high,low,close,prevClose,vol', `${day},AAA,100,103,99.5,101.8,99,40`, `${day},BBB,50,53,49,50.2,50,10`, `${day},CCC,20,22,19,21,20,5`,
    `${day},M&M,10.05,10,10,10,10,1`, `${day},EEE,1,1,1,1,1,1`, `${day},FFF,,5,4,4,4,1`].join('\n');
  fs.writeFileSync(path.join(bhav, 'eq-20261111.csv.gz'), zlib.gzipSync(csv));
  const r = C.verifyPrices(['AAA', 'BBB', 'CCC', 'M&M', 'EEE', 'FFF', 'GGG'], { warmDir: warm, bhavDir: bhav });
  assert.strictEqual(r.day, day);
  const v = Object.fromEntries(r.rows.map((x) => [x.sym, x]));
  assert.deepStrictEqual([v.AAA.verdict, v.AAA.bot.bars, v.AAA.bot.open, v.AAA.bot.high, v.AAA.bot.low, v.AAA.volPct], ['MATCH', 2, 100, 103, 99.5, 75]);
  assert.deepStrictEqual([v.BBB.verdict, v.BBB.highOk, v.BBB.dHigh, v.BBB.bot.last], ['PARTIAL', false, -2, '15:14']);
  assert.deepStrictEqual([v.CCC.verdict, v.CCC.dHigh, v.CCC.volPct], ['MISMATCH', 3, null]);
  assert.strictEqual(v['M&M'].verdict, 'MATCH', 'one tick apart on the open still matches; M&M is read from M_M');
  assert.strictEqual(v.EEE.verdict, 'NO_BOT_CANDLES');
  assert.strictEqual(v.FFF.verdict, 'NO_BOT_CANDLES');
  assert.strictEqual(v.GGG.verdict, 'NO_BOT_CANDLES');
  assert.deepStrictEqual(r.summary.byVerdict, { MATCH: 2, PARTIAL: 1, MISMATCH: 1, NO_BOT_CANDLES: 3 });
  const none = C.verifyPrices(['AAA'], { warmDir: warm, bhavDir: tmp() });
  assert.deepStrictEqual([none.day, none.rows.length], [null, 0]);
  assert.match(none.reason, /no NSE daily file/);
  assert.strictEqual(C.priceRow('X', { open: 1, high: 1, low: 1, lastClose: 1, vol: 1 }, { open: null, high: 1, low: 1 }).verdict, 'NO_NSE_ROW');
});

test('strong-start tag: all three conditions on the detector\'s own bars; unknown open -> null, never false', () => {
  const day = '2026-11-13', at = (hm) => Date.parse(`${day}T${hm}:00+05:30`), elig = { banned: null };
  const mv = (o) => ({ status: 'DETECTED', direction: 'UP', studySide: 'CALL', lastClosedAt: new Date(at('09:45')).toISOString(), reasons: [], metrics: { movePct: 0.9, efficiency: 0.8 }, ...o });
  const sc = (o) => ({ inScanner: true, warm: true, ageSec: 1, sessionBars: { day, firstT: at('09:15'), open: 100, lastT: at('09:42'), lastClose: 102.5, ...o } });
  const yes = C.rowOf('A', elig, sc(), mv());
  assert.deepStrictEqual([yes.openPx, yes.lastPx, yes.fromOpenPct, yes.minutesFromOpen, yes.strongStart], [100, 102.5, 2.5, 30, true]);
  assert.strictEqual(C.rowOf('A', elig, sc({ lastClose: 101.5 }), mv()).strongStart, false, 'only 1.5 % from the open');
  assert.strictEqual(C.rowOf('A', elig, sc(), mv({ metrics: { movePct: 0.5 } })).strongStart, false, 'six-candle move too small');
  assert.strictEqual(C.rowOf('A', elig, sc({ lastT: at('10:27') }), mv({ lastClosedAt: new Date(at('10:30')).toISOString() })).strongStart, false, 'after the first 69 minutes');
  const down = C.rowOf('A', elig, sc({ lastClose: 97.5 }), mv({ direction: 'DOWN', metrics: { movePct: -0.9 } }));
  assert.deepStrictEqual([down.fromOpenPct, down.strongStart], [2.5, true]);
  assert.strictEqual(C.rowOf('A', elig, sc({ lastClose: 97.5 }), mv()).strongStart, false, 'price below the open on an UP move');
  for (const bad of [{ inScanner: true, warm: true }, sc({ day: '2026-11-12' }), sc({ firstT: at('09:18') }), sc({ lastT: at('09:39') })]) {
    const r = C.rowOf('A', elig, bad, mv());
    assert.strictEqual(r.strongStart, null);
  }
  assert.strictEqual(C.rowOf('A', elig, sc(), mv({ status: 'WAIT', direction: null })).strongStart, null, 'no detected move, no tag');
  const s = C.summarise([yes, down, C.rowOf('B', elig, { inScanner: true, warm: true }, mv())]);
  assert.deepStrictEqual([s.detected, s.strongStart, s.strongStartUnknown], [3, 2, 1]);
});
