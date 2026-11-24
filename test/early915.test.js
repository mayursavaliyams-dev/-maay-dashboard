'use strict';
/* early915 — EARLY MOMENTUM 09:15–09:30. Offline: no network, no broker, no AI. */
const test = require('node:test');
const assert = require('node:assert');
const R = require('../early915/rules');
const { Early915, replay } = require('../early915/engine');
const L = require('../early915/levels');
const { optionFromChain } = require('../early915/mount');

const DAY = '2026-11-24';                       // a Tuesday
const at = (day, hh, mm) => R.istMs(day, hh * 60 + mm);
const bar = (t, o, h, l, c, v) => ({ t, o, h, l, c, v });

/* 25 earlier sessions of flat 1-min bars: volume 100/min, close 100 → baseline cum at 09:15 = 100, 09:16 = 200 … */
function history(days = 25, vol = 100, px = 100) {
  const out = [];
  let d = Date.parse(DAY + 'T00:00:00Z');
  let n = 0;
  while (n < days) {
    d -= 86400e3;
    const iso = new Date(d).toISOString().slice(0, 10), wd = new Date(d).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    for (let m = R.OPEN_MIN; m < 15 * 60 + 30; m++) out.push(bar(R.istMs(iso, m), px, px, px, px, vol));
    n++;
  }
  return out;
}

function levelsFor(sym = 'TEST', over = {}) {
  const daily = [];
  for (let i = 30; i >= 1; i--) daily.push({ day: new Date(Date.parse(DAY + 'T00:00:00Z') - i * 86400e3).toISOString().slice(0, 10), high: 101, low: 99, close: 100 });
  return { ...L.stockLevels({ symbol: sym, forDay: DAY, daily, m1: history(), banned: false, ivPrev: 30, expiries: ['2026-12-29', '2027-01-26'], futures: [{ securityId: '1', expiry: '2026-12-29', name: 'TEST DEC FUT' }] }), ...over };
}

/* a strong UP morning: open = low = 100.5, steady climb, 3× normal volume */
function upMorning(n = 15) {
  const bs = [];
  for (let i = 0; i < n; i++) { const c = 100.5 + 0.08 * (i + 1); bs.push(bar(at(DAY, 9, 15 + i), i === 0 ? 100.5 : c - 0.08, c + 0.02, i === 0 ? 100.5 : c - 0.08, c, 300)); }
  return bs;
}

test('standard pivots from previous H/L/C', () => {
  const p = R.pivots(110, 90, 100);
  assert.deepStrictEqual(p, { P: 100, R1: 110, S1: 90, R2: 120, S2: 80 });
  const q = R.pivots(105.5, 98.2, 103.1);
  const P = (105.5 + 98.2 + 103.1) / 3;
  assert.ok(Math.abs(q.R1 - (2 * P - 98.2)) < 1e-3 && Math.abs(q.S2 - (P - 7.3)) < 1e-3);
  assert.strictEqual(R.pivots(90, 110, 100), null);
  assert.strictEqual(R.pivots(null, 1, 1), null);
});

test('RVOL is measured against the same minute-of-day, cumulative, earlier days only', () => {
  const base = R.rvolBaseline(history(25), DAY);
  assert.strictEqual(base.days, 20);
  assert.strictEqual(base.byMinute[R.OPEN_MIN], 100);
  assert.strictEqual(base.byMinute[R.OPEN_MIN + 9], 1000);
  assert.strictEqual(R.rvolAt(1500, R.OPEN_MIN + 9, base), 1.5);
  assert.strictEqual(R.rvolAt(1500, R.OPEN_MIN + 9, { byMinute: {} }), null, 'unknown baseline → null, not 0');
  const withToday = [...history(25), bar(at(DAY, 9, 15), 1, 1, 1, 1, 1e9)];
  assert.strictEqual(R.rvolBaseline(withToday, DAY).byMinute[R.OPEN_MIN], 100, 'today never enters its own baseline');
  assert.strictEqual(R.rvolBaseline(history(5), DAY).byMinute[R.OPEN_MIN], undefined, 'fewer than 10 sessions → unknown');
});

test('A1 open == low uses 0-tick tolerance', () => {
  const lv = levelsFor();
  const ok = R.evaluate(upMorning(5), lv);
  assert.strictEqual(ok.up.checks.A1, true);
  const bs = upMorning(5); bs[2].l = 100.45;            // one tick below the open
  assert.strictEqual(R.evaluate(bs, lv).up.checks.A1, false);
  const dn = [bar(at(DAY, 9, 15), 99, 99, 98.8, 98.9, 300)];
  assert.strictEqual(R.evaluate(dn, lv).down.checks.A1, true);
});

test('a clean UP morning is a candidate; DOWN mirror holds', () => {
  const lv = levelsFor();
  const ev = R.evaluate(upMorning(15), lv);
  assert.deepStrictEqual(ev.up.checks, { A1: true, A2: true, A3: true, A4: true, A5: true, A6: true, A7: true });
  assert.ok(ev.up.tabCount >= 2 && ev.up.candidate, JSON.stringify(ev.up));
  const mirror = upMorning(15).map((b) => ({ t: b.t, o: 200 - b.o, h: 200 - b.l, l: 200 - b.h, c: 200 - b.c, v: b.v }));
  const ed = R.evaluate(mirror, lv);
  assert.ok(ed.down.candidate, JSON.stringify(ed.down));
  assert.strictEqual(R.bestSide(ed).side, 'DOWN');
});

test('A4 band and missing data fail closed', () => {
  const lv = levelsFor();
  const big = upMorning(15).map((b) => ({ ...b, o: b.o + 3, h: b.h + 3, l: b.l + 3, c: b.c + 3 }));
  assert.strictEqual(R.evaluate(big, lv).up.checks.A4, false, '> 2.5% is out of band');
  const noLv = R.evaluate(upMorning(5), { ...lv, rvol: { byMinute: {} } });
  assert.strictEqual(noLv.up.checks.A5, false);
  assert.ok(noLv.up.why.some((w) => /A5 RVOL data missing/.test(w)));
  assert.ok(R.evaluate([], lv).up.why[0].includes('09:15'));
});

test('no look-ahead: bars after 09:29 and unfinished 5-min candles are ignored', () => {
  const lv = levelsFor();
  const e = new Early915({ day: DAY, levels: { TEST: lv } });
  const bs = upMorning(15);
  const after = [...bs, bar(at(DAY, 9, 30), 90, 90, 80, 80, 1e7)];
  const a = e.onBars('TEST', bs).ev, b = e.onBars('TEST', after).ev;
  assert.deepStrictEqual(a, b, 'a 09:30 bar must not change the 09:15–09:30 verdict');
  assert.strictEqual(R.fiveMin(bs.slice(0, 7)).length, 1, '09:20 candle with 2 of 5 minutes is not closed');
});

test('futures buildup from price and OI deltas', () => {
  assert.strictEqual(R.buildup(1, 1), 'LONG_BUILDUP');
  assert.strictEqual(R.buildup(-1, 1), 'SHORT_BUILDUP');
  assert.strictEqual(R.buildup(1, -1), 'SHORT_COVERING');
  assert.strictEqual(R.buildup(-1, -1), 'LONG_UNWINDING');
  assert.strictEqual(R.buildup(0, 5), 'NEUTRAL');
  assert.strictEqual(R.buildup(null, 5), 'DATA_MISSING');
  const b = [{ t: 1, c: 100, oi: 10 }, { t: 2, c: 101, oi: 12 }, { t: 3, c: 102, oi: 15 }];
  assert.strictEqual(R.futuresCheck(b, 'UP').pass, true);
  assert.strictEqual(R.futuresCheck(b, 'DOWN').pass, false);
  const weak = [{ t: 1, c: 100, oi: 10 }, { t: 2, c: 101, oi: 12 }, { t: 3, c: 102, oi: 11 }];
  assert.deepStrictEqual(R.futuresCheck(weak, 'UP').intervals, ['LONG_BUILDUP', 'SHORT_COVERING']);
  assert.strictEqual(R.futuresCheck(b.slice(0, 2), 'UP').pass, false);
});

test('spread % and the C2 option check', () => {
  assert.strictEqual(R.spreadPct(99.5, 100.5), 1);
  assert.strictEqual(R.spreadPct(null, 1), null);
  assert.strictEqual(R.spreadPct(2, 1), null);
  assert.strictEqual(R.optionCheck({ ltp: 50, bid: 49.9, ask: 50.1, oi: 200, prevOi: 100, prevClose: 45 }).pass, true);
  assert.match(R.optionCheck({ ltp: 50, bid: 49, ask: 51, oi: 200, prevOi: 100, prevClose: 45 }).why, /spread/);
  assert.match(R.optionCheck({ ltp: 4, bid: 3.99, ask: 4.01, oi: 200, prevOi: 100, prevClose: 3 }).why, /< ₹5/);
  assert.match(R.optionCheck({ ltp: 50, bid: 49.9, ask: 50.1, oi: 90, prevOi: 100, prevClose: 45 }).why, /OI/);
});

test('expiry roll: ≤ 3 trading days → next month (weekends and holidays skipped)', () => {
  assert.strictEqual(R.tradingDaysLeft('2026-11-23', '2026-11-26'), 3);
  const r = R.pickExpiry(['2026-11-26', '2026-12-29'], '2026-11-23');
  assert.strictEqual(r.expiry, '2026-12-29'); assert.strictEqual(r.rolled, true);
  assert.strictEqual(R.pickExpiry(['2026-11-27', '2026-12-29'], '2026-11-23').expiry, '2026-11-27', '4 trading days → keep');
  assert.strictEqual(R.pickExpiry(['2026-11-27', '2026-12-29'], '2026-11-23', (d) => d === '2026-11-25').expiry, '2026-12-29', 'a holiday makes it 3 → roll');
  assert.strictEqual(R.tradingDaysLeft('2026-11-20', '2026-11-23'), 1, 'Fri → Mon is one session');
  assert.strictEqual(R.pickExpiry(['2026-11-24'], '2026-11-23').expiry, null);
  assert.strictEqual(L.futuresFor([{ expiry: '2026-12-28' }, { expiry: '2027-01-25' }], '2026-12-29').expiry, '2026-12-28', 'futures matched by month');
});

test('C3 risk: gap ≥ 3% with IV up, prior same-side move, ban', () => {
  assert.strictEqual(R.riskCheck({ gapPct: 1, ivNow: 40, ivPrev: 30, priorMove: null, dir: 'UP' }).pass, true);
  assert.strictEqual(R.riskCheck({ gapPct: 3.2, ivNow: 40, ivPrev: 30, priorMove: null, dir: 'UP' }).pass, false);
  assert.strictEqual(R.riskCheck({ gapPct: 3.2, ivNow: 25, ivPrev: 30, priorMove: null, dir: 'UP' }).pass, true);
  assert.strictEqual(R.riskCheck({ gapPct: 3.2, ivNow: null, ivPrev: 30, priorMove: null, dir: 'UP' }).pass, false, 'unknown IV change on a big gap → WAIT');
  assert.strictEqual(R.riskCheck({ gapPct: 0.5, priorMove: 'UP', dir: 'UP' }).pass, false);
  assert.strictEqual(R.riskCheck({ gapPct: 0.5, priorMove: 'DOWN', dir: 'UP' }).pass, true);
  assert.strictEqual(R.riskCheck({ gapPct: 0.5, banned: true, dir: 'UP' }).pass, false);
});

test('decide + score: all pass → WATCH CALL; one failed check → WAIT with its reason', () => {
  const lv = levelsFor();
  const side = R.bestSide(R.evaluate(upMorning(15), lv));
  const C = { C1: { pass: true }, C2: { pass: true }, C3: { pass: true } };
  assert.deepStrictEqual(R.decide(side, C), { result: 'WATCH CALL', failed: [] });
  assert.strictEqual(R.score(side.checks, C), 10);
  const d = R.decide(side, { ...C, C1: { pass: false, why: 'C1 futures SHORT_COVERING' } });
  assert.strictEqual(d.result, 'WAIT'); assert.deepStrictEqual(d.failed, ['C1 futures SHORT_COVERING']);
  assert.strictEqual(R.score(side.checks, { C1: { pass: false } }), 7);
});

test('ban excludes; replay of one recorded day gives the same result twice', () => {
  const levels = { AAA: levelsFor('AAA'), BBB: levelsFor('BBB', { banned: true }), CCC: levelsFor('CCC') };
  const bars = { AAA: upMorning(15), BBB: upMorning(15), CCC: upMorning(15).map((b) => ({ ...b, v: 10 })) };
  const confirms = { AAA: { C1: { pass: true, intervals: ['LONG_BUILDUP', 'LONG_BUILDUP'] }, C2: { pass: true }, C3: { pass: true }, option: { contract: 'AAA DEC 100 CALL' } } };
  const a = replay(DAY, levels, bars, confirms), b = replay(DAY, levels, bars, confirms);
  assert.deepStrictEqual(a, b);
  const by = Object.fromEntries(a.map((r) => [r.symbol, r]));
  assert.strictEqual(by.AAA.result, 'WATCH CALL');
  assert.strictEqual(by.AAA.score, 10);
  assert.strictEqual(by.BBB.result, 'EXCLUDED');
  assert.strictEqual(by.CCC.result, 'WAIT');
  assert.ok(by.CCC.reasons.some((w) => /A5/.test(w)));
});

test('one-side later: agree / disagree with the 09:30 side', () => {
  const e = new Early915({ day: DAY, levels: { AAA: levelsFor('AAA') } });
  e.onBars('AAA', upMorning(15)); e.finalize();
  assert.strictEqual(e.noteOneSide('AAA', 'DOWN', 'x').verdict, 'disagree');
  assert.strictEqual(e.noteOneSide('AAA', 'UP', 'y'), null, 'first detection is kept');
});

test('C2 from a Dhan chain answer: nearest-ATM side contract, spread, IV', () => {
  const side = (ltp, iv, id) => ({ instrument_key: `NSE_FNO|${id}`, market_data: { ltp, bid_price: ltp - 0.1, ask_price: ltp + 0.1, oi: 200, prev_oi: 100, close_price: ltp - 5 }, option_greeks: { iv } });
  const chain = { ok: true, symbol: 'AAA', expiry: '2026-12-29', rows: [
    { strike_price: 95, underlying_spot_price: 101, call_options: side(7, 30, 1), put_options: side(1, 30, 2) },
    { strike_price: 100, underlying_spot_price: 101, call_options: side(20, 32, 3), put_options: side(18, 34, 4) },
  ] };
  const r = optionFromChain(chain, 'UP', 101, '/nonexistent.csv');
  assert.strictEqual(r.option.strike, 100); assert.strictEqual(r.option.type, 'CE'); assert.strictEqual(r.option.securityId, '3');
  assert.strictEqual(r.C2.pass, true); assert.strictEqual(r.ivNow, 33);
  assert.strictEqual(optionFromChain({ ok: false, reason: 'RATE_LIMITED' }, 'UP', 1, 'x').C2.pass, false);
});

test('levels build caches 1-min history: the next build fetches only the new days', async () => {
  const os = require('os'), fs = require('fs'), path = require('path');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'e915-')), csv = path.join(tmp, 'm.csv');
  fs.writeFileSync(csv, 'EXCH_ID,SEGMENT,SECURITY_ID,ISIN,INSTRUMENT,UNDERLYING_SECURITY_ID,UNDERLYING_SYMBOL,SYMBOL_NAME,DISPLAY_NAME,INSTRUMENT_TYPE,SERIES,LOT_SIZE,SM_EXPIRY_DATE\nNSE,D,9,NA,FUTSTK,1,AAA,AAA-FUT,AAA DEC FUT,FUT,NA,100,2026-12-29\n');
  const all = history(25);
  const asked = [];
  const hist = {
    daily: async () => { const out = []; for (let i = 40; i >= 1; i--) out.push({ day: new Date(Date.parse(DAY + 'T00:00:00Z') - i * 86400e3).toISOString().slice(0, 10), high: 101, low: 99, close: 100 }); return out; },
    intraday: async (_s, { from, to }) => { asked.push([from, to]); return all.filter((b) => { const d = R.istDay(b.t); return d >= from && d <= to; }).map((b) => ({ ts: b.t, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v })); },
    expiries: () => ['2026-12-29'],
  };
  const deps = { hist, expiries: () => ['2026-12-29'], universe: async () => ['AAA'], banList: async () => ({ ok: true, symbols: [] }), ivClose: () => null, scripCsv: csv, cacheDir: path.join(tmp, 'm1') };
  const a = await L.build(DAY, deps);
  assert.strictEqual(a.built, 1); assert.strictEqual(a.rows.AAA.rvol.days, 20);
  assert.strictEqual(a.rows.AAA.futures.securityId, '9');
  const next = '2026-11-25';
  await L.build(next, deps);
  assert.deepStrictEqual(asked[1], ['2026-11-24', '2026-11-24'], 'second build asks only for the day after the newest cached day');
});

test('previous session: a stale Dhan daily is replaced by NSE bhavcopy, else 1-min, else fail closed', () => {
  const daily = [];
  for (let i = 30; i >= 3; i--) daily.push({ day: new Date(Date.parse(DAY + 'T00:00:00Z') - i * 86400e3).toISOString().slice(0, 10), high: 101, low: 99, close: 100 });
  const exp = '2026-11-23';                     // the session before DAY (Tue 24-11): Mon 23-11
  const base = { symbol: 'X', forDay: DAY, daily, m1: history(), expiries: ['2026-12-29'], futures: [], expectedPrev: exp };
  const b = L.stockLevels({ ...base, bhavPrev: { high: 110, low: 90, close: 100 } });
  assert.strictEqual(b.prevDay, exp); assert.strictEqual(b.prevSource, 'nse-bhavcopy'); assert.strictEqual(b.pivots.R1, 110);
  const m = L.stockLevels(base);
  assert.strictEqual(m.prevDay, exp); assert.match(m.prevSource, /1-min/); assert.ok(m.missing.some((x) => /1-min estimate/.test(x)));
  const none = L.stockLevels({ ...base, m1: [] });
  assert.strictEqual(none.pivots, null, 'never pivots from an older session'); assert.strictEqual(none.prevClose, null);
  assert.ok(R.evaluate(upMorning(5), none).up.why[0].includes('levels missing'));
  assert.strictEqual(L.prevTradingDay('2026-11-25', (d) => d === '2026-11-24'), '2026-11-23');
});

/* ---- mount: finalize waits for late inputs until 09:31:30, then labels them (no stale judgement) ---- */
async function mountScenario({ lastBarMin, futBars, alerts }) {
  const os = require('os'), fs = require('fs'), path = require('path');
  const mountF = require('../early915/mount');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e915m-'));
  const lv = { ...levelsFor('AAA'), prevSource: 'nse-bhavcopy', ivPrev: 30 };
  L.save(dir, { v: 2, forDay: DAY, built: 1, universe: 1, rows: { AAA: lv } });
  const bars = upMorning(15);                               // 09:15..09:29
  let clock = Date.parse(DAY + 'T09:30:25+05:30');
  const door = { finalAt: (sym, tf, t) => { const b = bars.find((x) => x.t === t); return b && R.istMinute(b.t) <= lastBarMin ? { state: 'FINAL', bar: b } : { state: 'WAIT', reason: 'CANDLE NOT FINAL' }; } };
  const side = (ltp, id) => ({ instrument_key: `NSE_FNO|${id}`, market_data: { ltp, bid_price: ltp - 0.05, ask_price: ltp + 0.05, oi: 200, prev_oi: 100, close_price: ltp - 2 }, option_greeks: { iv: 25 } });
  const chain = { getFull: async () => ({ ok: true, symbol: 'AAA', expiry: '2026-12-29', rows: [{ strike_price: 102, underlying_spot_price: 101.7, call_options: side(20, 1), put_options: side(18, 2) }] }) };
  const sent = [];
  const hist = { intraday: async () => futBars.map((b) => ({ ts: R.istMs(DAY, R.OPEN_MIN + b[0]), close: b[1], oi: b[2] })) };
  const st = mountF(null, { dir, noTimer: true, now: () => clock, peek: () => door, hist, chain, scripCsv: '/none.csv', inbox: { send: async (x) => { sent.push(x); return { delivered: true }; } }, noBhavFetch: true, alerts });
  await st.tick();                                            // 09:30:25
  const before = st.state.engine.finalized;
  clock = Date.parse(DAY + 'T09:31:35+05:30');
  await st.tick();
  const row = st.state.engine.rows().find((r) => r.symbol === 'AAA');
  return { before, after: st.state.engine.finalized, row, sent, log: fs.readFileSync(path.join(dir, `${DAY}.jsonl`), 'utf8') };
}

test('mount: all inputs on time → WATCH CALL; alert OFF by default (E14 NO EDGE), one INFO_ONLY alert when opted in', async () => {
  const off = await mountScenario({ lastBarMin: 9 * 60 + 29, futBars: [[0, 100, 10], [5, 101, 12], [10, 102, 15]] });
  assert.strictEqual(off.row.result, 'WATCH CALL'); assert.strictEqual(off.sent.length, 0, 'no phone alert by default');
  const r = await mountScenario({ lastBarMin: 9 * 60 + 29, futBars: [[0, 100, 10], [5, 101, 12], [10, 102, 15]], alerts: true });
  assert.strictEqual(r.before, true, 'finalized at 09:30:25 when nothing is late');
  assert.strictEqual(r.row.result, 'WATCH CALL', JSON.stringify(r.row.reasons));
  assert.strictEqual(r.sent.length, 1); assert.match(r.sent[0].body, /INFO_ONLY/);
});

test('mount: DATA_LATE — the 09:29 bar not final → waits, then WAIT "DATA_LATE" at 09:31:30', async () => {
  const r = await mountScenario({ lastBarMin: 9 * 60 + 28, futBars: [[0, 100, 10], [5, 101, 12], [10, 102, 15]] });
  assert.strictEqual(r.before, false, 'not finalized while the 09:29 bar is late');
  assert.strictEqual(r.after, true);
  assert.strictEqual(r.row.result, 'WAIT'); assert.ok(r.row.flags.includes('DATA_LATE'));
  assert.match(r.row.reasons[0], /^DATA_LATE/); assert.strictEqual(r.sent.length, 0);
  assert.match(r.log, /finalize-wait/);
});

test('mount: C1_LATE — futures 09:25 bar not served → waits, then WAIT "C1_LATE"', async () => {
  const r = await mountScenario({ lastBarMin: 9 * 60 + 29, futBars: [[0, 100, 10], [5, 101, 12]] });
  assert.strictEqual(r.before, false);
  assert.strictEqual(r.row.result, 'WAIT'); assert.ok(r.row.flags.includes('C1_LATE'));
  assert.match(r.row.reasons[0], /^C1_LATE: futures 5-min bars served 2 of 3/);
});
