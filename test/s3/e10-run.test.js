'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const E10 = require('../../backtest-s3/e10-run');

// 09:15 IST on a given UTC day = 03:45 UTC
function mkDay(dayIdx, closes) {
  const base = Date.UTC(2026, 0, 1 + dayIdx, 3, 45);
  return closes.map((c, i) => ({ t: base + i * 60000, o: c, h: c, l: c, c, v: 100 }));
}
function mkStore(nDays, lastCloses) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e10-'));
  fs.mkdirSync(path.join(dir, 'AAA'));
  const days = [];
  for (let d = 0; d < nDays; d++) {
    const day = new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10);
    days.push(day);
    const closes = d === nDays - 1 ? lastCloses : Array.from({ length: 375 }, (_, i) => 100 - i * 0.01);
    fs.writeFileSync(path.join(dir, 'AAA', day + '.json'), JSON.stringify(mkDay(d, closes)));
  }
  return { dir, days };
}

test('sessionBars keeps 09:15-15:29 IST only, sorted', () => {
  const b = mkDay(0, [1, 2, 3]);
  const pre = { t: b[0].t - 60000, c: 9 };
  const out = E10.sessionBars([b[2], pre, b[0], b[1]]);
  assert.deepStrictEqual(out.map((x) => x.c), [1, 2, 3]);
});

test('no warm-up (< 20 prior sessions) -> null, not filled', () => {
  const { dir, days } = mkStore(5, Array.from({ length: 375 }, () => 100));
  assert.strictEqual(E10.v0StockDay(dir, 'AAA', days[4], days), null);
  const r = E10.runDay(days[4], dir);
  assert.strictEqual(r.noWarm, 1);
  assert.strictEqual(r.events, 0);
});

test('downtrend warm-up then strong rally -> one long V0 cross with entry = bucket close', () => {
  const rally = Array.from({ length: 375 }, (_, i) => 96 + i * 0.05);
  const { dir, days } = mkStore(22, rally);
  const ev = E10.v0StockDay(dir, 'AAA', days[21], days);
  assert.ok(ev.length >= 1);
  assert.strictEqual(ev[0].dir, 1);
  assert.ok(ev[0].entry > 96);
  const r = E10.runDay(days[21], dir);
  assert.strictEqual(r.variant, 'V0');
  assert.strictEqual(r.noWarm, 0);
  assert.strictEqual(r.events, ev.length);
});

test('index folders (NIFTY) are excluded - F&O stocks only', () => {
  const rally = Array.from({ length: 375 }, (_, i) => 96 + i * 0.05);
  const { dir, days } = mkStore(22, rally);
  fs.cpSync(path.join(dir, 'AAA'), path.join(dir, 'NIFTY'), { recursive: true });
  const r = E10.runDay(days[21], dir);
  assert.strictEqual(r.stocks, 1);
  assert.ok(r.rows.every((x) => x.symbol === 'AAA'));
});

test('V1 intrabar trigger: fires at a 1m close on the trigger side, not later than the V0 cross, no look-ahead', () => {
  const up = Array.from({ length: 375 }, (_, i) => (i < 60 ? 100 - i * 0.01 : 99.4 + (i - 60) * 0.05));
  const { dir, days } = mkStore(22, up);
  const d = days[21];
  const v0 = E10.v0StockDay(dir, 'AAA', d, days);
  const v1 = E10.v1StockDay(dir, 'AAA', d, days);
  assert.ok(v0.length >= 1 && v1.length >= 1);
  const firstUp0 = v0.find((e) => e.dir === 1), firstUp1 = v1.find((e) => e.dir === 1);
  assert.ok(firstUp1.t <= firstUp0.t);
  for (const e of v1) {
    if (e.dir === 1) assert.ok(e.entry >= e.trigger); else assert.ok(e.entry <= e.trigger);
    const bar = JSON.parse(fs.readFileSync(path.join(dir, 'AAA', d + '.json'), 'utf8')).find((b) => b.t === e.t);
    assert.ok(bar && bar.c === e.entry);
  }
  // look-ahead guard: truncating the day right after the first V1 event keeps that event identical
  const bars = E10.sessionBars(JSON.parse(fs.readFileSync(path.join(dir, 'AAA', d + '.json'), 'utf8')));
  const prior = days.slice(1, 21).map((x) => E10.sessionBars(JSON.parse(fs.readFileSync(path.join(dir, 'AAA', x + '.json'), 'utf8'))));
  const cut = bars.filter((b) => b.t <= v1[0].t);
  assert.deepStrictEqual(E10.v1Cross5m(prior, cut)[0], E10.v1Cross5m(prior, bars)[0]);
  assert.strictEqual(E10.runDay(d, dir, 'V1').variant, 'V1');
});

test('trailMinutes: only 5-min closes after entry that close beyond EMA21 against the trade', () => {
  const prior = [mkDay(0, Array.from({ length: 375 }, () => 100))];
  // flat 100 then a drop to 95 from the 60th minute (10:15 IST) on
  const closes = Array.from({ length: 375 }, (_, i) => (i < 60 ? 100 : 95));
  const day = mkDay(1, closes);
  const entryT = day[20].t; // 09:35 IST
  const longM = E10.trailMinutes(prior, day, 1, entryT);
  assert.ok(longM.length > 0);
  assert.ok(longM.every((m) => m >= 10 * 60 + 15 && m <= 15 * 60 + 29), 'only after the drop');
  assert.strictEqual(longM[0], 10 * 60 + 19, 'first = last 1m of the 10:15 bucket');
  const shortM = E10.trailMinutes(prior, day, -1, entryT);
  assert.strictEqual(shortM.length, 0, 'a SHORT is never trailed out by a drop');
  // no look-ahead: truncating the day after 10:19 keeps the same first value
  const cut = E10.trailMinutes(prior, day.slice(0, 65), 1, entryT);
  assert.deepStrictEqual(cut, [10 * 60 + 19]);
  // nothing at or before entry
  assert.ok(E10.trailMinutes(prior, day, 1, day[200].t).every((m) => m > 9 * 60 + 15 + 200));
});

test('loadOptionDay: columnar ATM file -> minute -> strike map; missing / non-DATA -> null', () => {
  const zlib = require('zlib');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'e10opt-'));
  fs.mkdirSync(path.join(root, 'AAA', '2026'), { recursive: true });
  const t0 = Date.UTC(2026, 6, 28, 3, 45) / 1000; // 09:15 IST
  const j = { status: 'DATA', t: [t0, t0 + 60], o: [10, 11], h: [12, 13], l: [9, 10], c: [11, 12], strike: [100, 105] };
  fs.writeFileSync(path.join(root, 'AAA', '2026', 'AAA_CE_ATM_2026-07-28_2026-07-28.json.gz'), zlib.gzipSync(JSON.stringify(j)));
  const D = E10.loadOptionDay('AAA', 'CE', '2026-07-28', root);
  assert.deepStrictEqual(D.get(555).get(100), { o: 10, h: 12, l: 9, c: 11 });
  assert.deepStrictEqual(D.get(556).get(105), { o: 11, h: 13, l: 10, c: 12 });
  assert.strictEqual(D.get(556).has(100), false);
  assert.strictEqual(E10.loadOptionDay('AAA', 'PE', '2026-07-28', root), null);
  fs.writeFileSync(path.join(root, 'AAA', '2026', 'AAA_PE_ATM_2026-07-28_2026-07-28.json.gz'), zlib.gzipSync(JSON.stringify({ status: 'EMPTY' })));
  assert.strictEqual(E10.loadOptionDay('AAA', 'PE', '2026-07-28', root), null);
});

test('eventOptionTrade: next-minute fill, CE for LONG, SL -30 % hit, unmeasured without file', () => {
  const zlib = require('zlib');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'e10ev-'));
  fs.mkdirSync(path.join(root, 'AAA', '2026'), { recursive: true });
  const t0 = Date.UTC(2026, 6, 28, 3, 45) / 1000; // 09:15 IST
  const n = 30, t = [], o = [], h = [], l = [], c = [], strike = [];
  for (let i = 0; i < n; i++) { t.push(t0 + i * 60); const p = i < 12 ? 10 : 6; o.push(p); h.push(p); l.push(p); c.push(p); strike.push(100); }
  fs.writeFileSync(path.join(root, 'AAA', '2026', 'AAA_CE_ATM_2026-07-28_2026-07-28.json.gz'), zlib.gzipSync(JSON.stringify({ status: 'DATA', t, o, h, l, c, strike })));
  const ev = { symbol: 'AAA', dir: 1, t: t0 * 1000 + 5 * 60000 }; // 09:20 bar -> fill 09:21 open
  const r = E10.eventOptionTrade(ev, [], [], '2026-07-28', root);
  assert.strictEqual(r.fill, 10 * 1.01);
  assert.strictEqual(r.K, 100);
  assert.ok(r.why.startsWith('sl'), r.why);
  assert.ok(r.pnlRs < 0);
  assert.ok(E10.eventOptionTrade({ ...ev, dir: -1 }, [], [], '2026-07-28', root).unmeasured, 'no PE file -> unmeasured');
});

test('minutesEarlier: first same-stock same-dir V0 event within 30 min, else null', () => {
  const t = 1e12;
  const v0 = [
    { symbol: 'AAA', dir: 1, t: t + 20 * 60e3 },
    { symbol: 'AAA', dir: 1, t: t + 10 * 60e3 },
    { symbol: 'AAA', dir: -1, t: t + 5 * 60e3 },
    { symbol: 'BBB', dir: 1, t: t + 1 * 60e3 },
  ];
  assert.strictEqual(E10.minutesEarlier({ symbol: 'AAA', dir: 1, t }, v0), 10);
  assert.strictEqual(E10.minutesEarlier({ symbol: 'AAA', dir: 1, t: t + 10 * 60e3 }, v0), 0);
  assert.strictEqual(E10.minutesEarlier({ symbol: 'AAA', dir: 1, t: t - 31 * 60e3 }, v0), null, 'beyond 30 min');
  assert.strictEqual(E10.minutesEarlier({ symbol: 'AAA', dir: 1, t: t + 21 * 60e3 }, v0), null, 'V0 before event');
});

test('underlyingOutcome: +0.5 ATR target first -> 1, stop first -> 0, later bars only', () => {
  const day0 = Date.UTC(2026, 0, 1, 3, 45);
  const sess = (d) => Array.from({ length: 30 }, (_, i) => ({ t: day0 + d * 864e5 + i * 60e3, o: 100, h: 101, l: 99, c: 100, v: 1000 }));
  const prior = Array.from({ length: 20 }, (_, d) => sess(d));
  const base = day0 + 25 * 864e5;
  const up = [{ t: base, o: 100, h: 100, l: 100, c: 100 }, { t: base + 60e3, o: 100, h: 102, l: 99.9, c: 101.5 }];
  const dn = [{ t: base, o: 100, h: 100, l: 100, c: 100 }, { t: base + 60e3, o: 100, h: 100.1, l: 98, c: 98.5 }];
  assert.strictEqual(E10.underlyingOutcome({ t: base, dir: 1 }, prior, up), 1);
  assert.strictEqual(E10.underlyingOutcome({ t: base, dir: 1 }, prior, dn), 0);
  assert.strictEqual(E10.underlyingOutcome({ t: base, dir: -1 }, prior, dn), 1);
  assert.strictEqual(E10.underlyingOutcome({ t: base, dir: 1 }, prior, up.slice(0, 1)), null, 'no later bar');
  assert.strictEqual(E10.underlyingOutcome({ t: base + 5, dir: 1 }, prior, up), null, 'event bar not found');
});

test('outcomesDay: joins checkpoint events to underlying outcome, minutesEarlier and unmeasured option', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'e10out-'));
  const store = path.join(root, 'bars1m'), outDir = path.join(root, 'e10'), cache = path.join(root, 'cache');
  fs.mkdirSync(path.join(store, 'AAA'), { recursive: true }); fs.mkdirSync(outDir); fs.mkdirSync(cache);
  const day = (d) => new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10);
  for (let d = 0; d < 21; d++) {
    const t0 = Date.UTC(2026, 0, 1 + d, 3, 45);
    const bars = Array.from({ length: 30 }, (_, i) => ({ t: t0 + i * 60e3, o: 100, h: 101, l: 99, c: 100, v: 1000 }));
    if (d === 20) { bars[1] = { t: t0 + 60e3, o: 100, h: 100, l: 100, c: 100, v: 1 }; bars[2] = { t: t0 + 120e3, o: 100, h: 103, l: 99.9, c: 102, v: 1 }; }
    fs.writeFileSync(path.join(store, 'AAA', day(d) + '.json'), JSON.stringify(bars));
  }
  const D = day(20), t1 = Date.UTC(2026, 0, 21, 3, 46);
  fs.writeFileSync(path.join(outDir, 'v1-' + D + '.json'), JSON.stringify({ rows: [{ symbol: 'AAA', t: t1, hhmm: 916, dir: 1 }] }));
  fs.writeFileSync(path.join(outDir, 'v0-' + D + '.json'), JSON.stringify({ rows: [{ symbol: 'AAA', t: t1 + 5 * 60e3, dir: 1 }] }));
  const r = E10.outcomesDay(D, 'V1', store, outDir, cache);
  assert.strictEqual(r.events, 1);
  assert.strictEqual(r.rows[0].out, 1);
  assert.strictEqual(r.rows[0].minEarlier, 5);
  assert.ok(r.rows[0].opt.unmeasured);
});
