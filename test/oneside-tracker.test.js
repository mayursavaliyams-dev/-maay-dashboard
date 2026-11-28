'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
/* MVP-2 live paper tracker: entry next bar, stop 0.5 daily ATR, exit 15:15, cost, one trade per symbol, option from
   opt1m, random baseline, StrategyRow labels via K.stats.strategyLabel. 0 network. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const T = require('../oneside/tracker');

const DAY = '2026-11-25';
const ms = (h, m) => Date.parse(`${DAY}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`);
const CFG = { exitHHMM: 1515, stopDailyATR: 0.5, costPct: 0.06, optionCostPct: 1, randomSims: 20, randomSeed: 7 };
function dayBars(start, step) { const x = []; let p = start; for (let m = 9 * 60 + 15; m <= 15 * 60 + 29; m++) { const o = p; p += step; x.push({ t: ms(Math.floor(m / 60), m % 60), o, h: Math.max(o, p) + 0.05, l: Math.min(o, p) - 0.05, c: p, v: 100 }); } return x; }

test('simulate: entry = open of the first bar at/after the signal; TIME exit at the 15:14 bar close; net of cost', () => {
  const b = dayBars(100, 0.01);
  const r = T.simulate(b, { dir: 1, entryT: ms(9, 31), atr: 4, cfg: CFG });
  assert.strictEqual(r.entryT, ms(9, 31)); assert.strictEqual(r.why, 'TIME'); assert.strictEqual(r.exitT, ms(15, 14));
  const gross = ((r.exit - r.entry) / r.entry) * 100;
  assert.ok(Math.abs(r.pnlPct - (gross - 0.06)) < 1e-3);
  assert.ok(r.R > 0);
});

test('simulate: STOP at entry − 0.5 ATR (long) / + 0.5 ATR (short); gap through the stop exits at the bar open', () => {
  const b = dayBars(100, -0.02);   // falling
  const L = T.simulate(b, { dir: 1, entryT: ms(9, 30), atr: 2, cfg: CFG });
  assert.strictEqual(L.why, 'STOP'); assert.ok(Math.abs(L.stop - (L.entry - 1)) < 1e-6); assert.ok(L.pnlPct < 0);
  const S = T.simulate(b, { dir: -1, entryT: ms(9, 30), atr: 2, cfg: CFG });
  assert.strictEqual(S.why, 'TIME'); assert.ok(S.pnlPct > 0);
  const g = dayBars(100, 0); g[20] = { ...g[20], o: 95, h: 95.1, l: 94.9, c: 95 };
  const G = T.simulate(g, { dir: 1, entryT: ms(9, 30), atr: 2, cfg: CFG });
  assert.strictEqual(G.why, 'STOP'); assert.strictEqual(G.exit, 95, 'gap through → the bar open, not the stop');
  assert.strictEqual(T.simulate(b, { dir: 1, entryT: ms(15, 20), atr: 2, cfg: CFG }), null, 'no entry after 15:15');
  assert.strictEqual(T.simulate(b, { dir: 1, entryT: ms(9, 30), atr: null, cfg: CFG }), null, 'no ATR → no trade (not guessed)');
});

function fixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trk-'));
  const P = { configFile: path.join(__dirname, '..', 'config', 'strategies.json'), contDir: path.join(tmp, 'cont'), early915Dir: path.join(tmp, 'e915'),
    combosDir: path.join(tmp, 'combos'), storeRoot: path.join(tmp, 'store'), outDir: path.join(tmp, 'out') };
  for (const d of [P.contDir, P.early915Dir]) fs.mkdirSync(d, { recursive: true });
  const daily15 = []; for (let i = 0; i < 16; i++) daily15.push({ day: `2026-11-${String(i + 1).padStart(2, '0')}`, h: 102, l: 98, c: 100 });
  fs.writeFileSync(path.join(P.early915Dir, `levels-${DAY}.json`), JSON.stringify({ v: 2, forDay: DAY, rows: { AAA: { daily15, expiry: '2026-12-29' }, BBB: { daily15, expiry: '2026-12-29' }, CCC: { daily15: [], expiry: null } } }));
  for (const [s, step] of [['AAA', 0.01], ['BBB', -0.01], ['CCC', 0.01]]) { const d = path.join(P.storeRoot, 'bars1m', s); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, `${DAY}.json`), JSON.stringify(dayBars(100, step))); }
  const al = [
    { type: 'alert', symbol: 'AAA', dir: 1, lane: 'ONE-SIDE', closeT: ms(9, 33), sent: true },
    { type: 'alert', symbol: 'AAA', dir: 1, lane: 'ONE-SIDE', closeT: ms(9, 50), sent: false, capped: true },
    { type: 'alert', symbol: 'BBB', dir: -1, lane: 'ONE-SIDE', closeT: ms(9, 40), sent: false, capped: true },
    { type: 'alert', symbol: 'CCC', dir: 1, lane: 'ONE-SIDE', closeT: ms(9, 40) },
    { type: 'alert', symbol: 'BBB', dir: -1, lane: 'LATE ONE-SIDE', closeT: ms(11, 0) },
    { type: 'alert', symbol: 'AAA', state: 'STARTING', relVolume: 3.5, closeHHMM: 1130, dir: 1, lane: null, closeT: ms(11, 30) },
    { type: 'alert', symbol: 'CCC', state: 'STARTING', relVolume: 2.0, closeHHMM: 1130, dir: 1, lane: null, closeT: ms(11, 30) },
    { type: 'alert', symbol: 'BBB', state: 'RUNNING', relVolume: 4, closeHHMM: 1130, dir: -1, lane: null, closeT: ms(11, 30) },
    { type: 'cap-summary', lane: 'ONE-SIDE' }];
  fs.writeFileSync(path.join(P.contDir, `${DAY}-alerts.jsonl`), al.map((x) => JSON.stringify(x)).join('\n') + '\n');
  fs.writeFileSync(path.join(P.early915Dir, `${DAY}.jsonl`), JSON.stringify({ type: 'result', rows: [{ symbol: 'BBB', result: 'WATCH PUT' }, { symbol: 'AAA', result: 'WAIT' }] }) + '\n');
  const od = path.join(P.storeRoot, 'opt1m', DAY); fs.mkdirSync(od, { recursive: true });
  const ob = []; for (let m = 9 * 60 + 15; m <= 15 * 60 + 29; m++) ob.push({ t: ms(Math.floor(m / 60), m % 60), o: 5 + (m - 555) * 0.01, h: 6, l: 4, c: 5 + (m - 555) * 0.01 + 0.01, v: 10, oi: 1 });
  fs.writeFileSync(path.join(od, 'AAA26DEC100CE.json'), JSON.stringify(ob));
  fs.writeFileSync(path.join(od, 'AAA26DEC110CE.json'), JSON.stringify(ob));
  return P;
}

test('signals: ledger lane incl. capped (delivery cap ≠ signal), first per symbol; EARLY 9:15 WATCH at 09:30; combos absent → 0', () => {
  const P = fixture(); const cfg = T.loadConfig(P.configFile);
  const st = (id) => cfg.strategies.find((s) => s.id === id);
  const one = T.signalsFor(DAY, st('ONE-SIDE'), P);
  assert.deepStrictEqual(one.map((x) => x.symbol), ['AAA', 'BBB', 'CCC']);
  assert.strictEqual(one[0].closeT, ms(9, 33));
  assert.deepStrictEqual(T.signalsFor(DAY, st('LATE ONE-SIDE'), P).map((x) => x.symbol), ['BBB']);
  assert.deepStrictEqual(T.signalsFor(DAY, st('LATE11'), P).map((x) => x.symbol), ['AAA']);
  const e = T.signalsFor(DAY, st('EARLY 9:15'), P);
  assert.deepStrictEqual(e, [{ symbol: 'BBB', dir: -1, closeT: ms(9, 30) }]);
  assert.deepStrictEqual(T.signalsFor(DAY, st('C1'), P), []);
});

test('buildDay + summary: trades, missing ATR named, option from opt1m (ATM of the expiry month), labels never manual', () => {
  const P = fixture();
  const o = T.buildDay(DAY, P); T.saveDay(P, o);
  const one = o.strategies['ONE-SIDE'];
  assert.strictEqual(one.trades.length, 2);
  assert.deepStrictEqual(one.missing, [{ symbol: 'CCC', why: 'daily ATR missing (levels)' }]);
  const a = one.trades.find((t) => t.symbol === 'AAA');
  assert.ok(a.option && a.option.name === 'AAA26DEC100CE' && a.option.source === 'opt1m', JSON.stringify(a.option));
  assert.strictEqual(one.trades.find((t) => t.symbol === 'BBB').option, null, 'PE not streamed → null');
  assert.strictEqual(one.sims.length, T.loadConfig(P.configFile).trade.randomSims);
  const rows = T.summary(P);
  const r = rows.find((x) => x.id === 'ONE-SIDE');
  assert.strictEqual(r.live.today.n, 2); assert.strictEqual(r.live.d20.n, 2);
  assert.strictEqual(r.live.today.option.n, 1);
  assert.ok(typeof r.live.d20.randomPct === 'number');
  assert.strictEqual(r.label, 'HOT-UNPROVEN', 'n < 30 with PF ≥ 1.3 → HOT-UNPROVEN, never WORKING');
  const c1 = rows.find((x) => x.id === 'C1');
  assert.strictEqual(c1.label, 'OFF'); assert.deepStrictEqual([c1.live.d20.n, c1.live.d20.pfAfterCosts], [0, null]);
  assert.strictEqual(rows.find((x) => x.id === 'EARLY 9:15').info, true);
});

test('summary with no tracked days → every row OFF with n 0 and null stats', () => {
  const P = fixture(); P.outDir = path.join(P.outDir, 'none');
  for (const r of T.summary(P)) { assert.strictEqual(r.label, 'OFF'); assert.strictEqual(r.live.d20.n, 0); assert.strictEqual(r.live.d5.winPct, null); assert.strictEqual(r.asOf, null); }
});

test('WORKING needs BOTH >= 20 live trading days AND n >= 30, PF >= 1.3, random >= 95, S3 PROMISING (ORDER-1715 b)', () => {
  const mk = (nDays) => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trkw-'));
    for (let i = 0; i < nDays; i++) {
      const day = new Date(Date.parse('2026-12-01T00:00:00Z') + i * 864e5).toISOString().slice(0, 10);
      const trades = [{ pnlPct: 1, R: 1, option: null }, { pnlPct: 0.8, R: 0.8, option: null }, { pnlPct: -0.2, R: -0.2, option: null }];
      const sims = Array.from({ length: 50 }, () => [-0.5, -0.4, 0.1]);
      fs.writeFileSync(path.join(outDir, `${day}.json`), JSON.stringify({ day, builtAt: day + 'T10:10:00Z', strategies: { X: { trades, sims } } }));
    }
    return outDir;
  };
  const cfg = { trade: CFG, strategies: [{ id: 'X', description: 'x', s3Status: 'PROMISING' }] };
  assert.strictEqual(T.MIN_LIVE_DAYS, 20);
  const r19 = T.summary({ outDir: mk(19) }, cfg)[0];
  assert.ok(r19.live.d20.n >= 30 && r19.live.d20.pfAfterCosts >= 1.3 && r19.live.d20.randomPct >= 95, JSON.stringify(r19.live.d20));
  assert.strictEqual(r19.label, 'HOT-UNPROVEN', '19 live days → not WORKING even with n, PF and random met');
  assert.match(r19.why, /≥ 20 live days \[19\]/);
  assert.strictEqual(T.summary({ outDir: mk(20) }, cfg)[0].label, 'WORKING');
  assert.strictEqual(T.summary({ outDir: mk(20) }, { ...cfg, strategies: [{ ...cfg.strategies[0], s3Status: 'NO EDGE' }] })[0].label, 'HOT-UNPROVEN', 'S3 not PROMISING → never WORKING');
});

test('scoreboard: per strategy n / win % / avg R / PF / UP-DOWN split over the newest N day files; writes data/scoreboard/<day>.json', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-'));
  const outDir = path.join(tmp, 'tr'), sbDir = path.join(tmp, 'sb');
  fs.mkdirSync(outDir);
  const tr = [{ dir: 1, pnlPct: 1, R: 1 }, { dir: -1, pnlPct: -0.5, R: -0.5 }, { dir: 1, pnlPct: 0.5, R: 0.5 }];
  fs.writeFileSync(path.join(outDir, '2026-11-24.json'), JSON.stringify({ day: '2026-11-24', builtAt: 'x', strategies: { X: { trades: [tr[0]], sims: [] } } }));
  fs.writeFileSync(path.join(outDir, '2026-11-25.json'), JSON.stringify({ day: '2026-11-25', builtAt: 'y', strategies: { X: { trades: tr, sims: [[-0.1], [0.1]] } } }));
  const cfg = { trade: CFG, strategies: [{ id: 'X', description: 'x', s3Status: 'NO EDGE' }, { id: 'Y', description: 'y', s3Status: 'NOT TESTED' }] };
  const one = T.scoreboard({ outDir, scoreboardDir: sbDir }, cfg, 1);
  assert.strictEqual(one.days, 1); assert.deepStrictEqual(one.dayList, ['2026-11-25']);
  const x = one.rows.find((r) => r.id === 'X');
  assert.strictEqual(x.n, 3); assert.strictEqual(x.up, 2); assert.strictEqual(x.down, 1);
  assert.strictEqual(x.winPct, 66.7); assert.strictEqual(x.pf, 3); assert.ok(Math.abs(x.avgR - 0.33) < 1e-9);
  const y = one.rows.find((r) => r.id === 'Y');
  assert.strictEqual(y.n, 0); assert.strictEqual(y.winPct, null); assert.strictEqual(y.pf, null);
  const twenty = T.scoreboard({ outDir }, cfg, 20);
  assert.deepStrictEqual(twenty.dayList, ['2026-11-24', '2026-11-25']); assert.strictEqual(twenty.rows[0].n, 4);
  assert.ok(fs.existsSync(path.join(sbDir, '2026-11-25.json')), 'day file written when scoreboardDir is set');
});

test('RANDOM source: seeded, deterministic, one entry per stock inside the window, side +-1', () => {
  const lv = { rows: { AAA: {}, BBB: {}, CCC: {} } };
  const st = { id: 'RANDOM', signal: { source: 'random', seed: 11, hhmmFrom: 930, hhmmTo: 1100 } };
  const a = T.signalsFor(DAY, st, {}, lv), b = T.signalsFor(DAY, st, {}, lv);
  assert.deepStrictEqual(a, b); assert.strictEqual(a.length, 3);
  for (const x of a) { assert.ok(x.closeT >= ms(9, 30) && x.closeT < ms(11, 0)); assert.ok(x.dir === 1 || x.dir === -1); }
  assert.deepStrictEqual(T.signalsFor(DAY, st, {}, null), []);
});

test('nifty-sign source (E20_NIFTY): NIFTY open->09:45 sign picks the side for every stock at 15:00; flat/missing NIFTY -> no signals', () => {
  const P = fixture();
  const lv = { rows: { AAA: {}, BBB: {}, CCC: {} } };
  const st = { id: 'E20_NIFTY', signal: { source: 'nifty-sign', hhmmFrom: 1500 } };
  const put = (step) => { const d = path.join(P.storeRoot, 'bars1m', 'NIFTY'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, `${DAY}.json`), JSON.stringify(dayBars(100, step))); };
  put(0.01);
  const up = T.signalsFor(DAY, st, P, lv);
  assert.strictEqual(up.length, 3); for (const x of up) { assert.strictEqual(x.dir, 1); assert.strictEqual(x.closeT, ms(15, 0)); }
  put(-0.01);
  assert.ok(T.signalsFor(DAY, st, P, lv).every((x) => x.dir === -1));
  put(0);
  assert.deepStrictEqual(T.signalsFor(DAY, st, P, lv), [], 'flat NIFTY -> no side, no trade');
  fs.rmSync(path.join(P.storeRoot, 'bars1m', 'NIFTY'), { recursive: true });
  assert.deepStrictEqual(T.signalsFor(DAY, st, P, lv), [], 'NIFTY bars missing -> no signals (not guessed)');
});

test('orb source (E18_ORB): top rv5 stock breaks the 09:15-09:19 range -> entry after that bar; thin history -> no signal', () => {
  const P = fixture();
  const lv = { rows: { AAA: {}, BBB: {} } };
  const put = (sym, day, bars) => { const d = path.join(P.storeRoot, 'bars1m', sym); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, `${day}.json`), JSON.stringify(bars)); };
  const mk = (day, step, v) => { const t0 = Date.parse(`${day}T09:15:00+05:30`); return Array.from({ length: 375 }, (_, i) => { const o = 100 + (i < 5 ? 0 : (i - 4) * step); return { t: t0 + i * 60e3, o, h: o + 0.1, l: o - 0.1, c: o + (i < 5 ? 0 : step), v }; }); };
  const days = ['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16', '2026-11-17'];
  for (const d of days) { put('AAA', d, mk(d, 0.01, 100)); put('BBB', d, mk(d, 0.01, 100)); }
  put('AAA', DAY, mk(DAY, 0.3, 500)); put('BBB', DAY, mk(DAY, 0.01, 100));
  const r = T.signalsFor(DAY, { id: 'E18_ORB', signal: { source: 'orb', top: 1 } }, P, lv);
  assert.strictEqual(r.length, 1); assert.strictEqual(r[0].symbol, 'AAA'); assert.strictEqual(r[0].dir, 1); assert.ok(r[0].closeT > ms(9, 19) && r[0].closeT <= ms(10, 30));
  for (const d of days.slice(2)) fs.rmSync(path.join(P.storeRoot, 'bars1m', 'AAA', `${d}.json`));
  const r2 = T.signalsFor(DAY, { id: 'E18_ORB', signal: { source: 'orb', top: 5 } }, P, lv);
  assert.ok(!r2.some((x) => x.symbol === 'AAA'), 'fewer than 5 prior sessions -> no signal');
});

test('noise source (E19_NOISE): first close outside the 14-session band after 09:45; flat day -> none', () => {
  const P = fixture();
  const lv = { rows: { AAA: {}, BBB: {} } };
  const put = (sym, day, bars) => { const d = path.join(P.storeRoot, 'bars1m', sym); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, `${day}.json`), JSON.stringify(bars)); };
  const mk = (day, step) => { const t0 = Date.parse(`${day}T09:15:00+05:30`); return Array.from({ length: 375 }, (_, i) => { const o = 100 + i * step; return { t: t0 + i * 60e3, o, h: o + 0.05, l: o - 0.05, c: o + step, v: 100 }; }); };
  for (const d of ['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16', '2026-11-17']) { put('AAA', d, mk(d, 0.005)); put('BBB', d, mk(d, 0.005)); }
  put('AAA', DAY, mk(DAY, -0.05)); put('BBB', DAY, mk(DAY, 0.005));
  const r = T.signalsFor(DAY, { id: 'E19_NOISE', signal: { source: 'noise' } }, P, lv);
  assert.strictEqual(r.length, 1); assert.strictEqual(r[0].symbol, 'AAA'); assert.strictEqual(r[0].dir, -1); assert.ok(r[0].closeT >= ms(9, 46));
});
