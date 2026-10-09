'use strict';
/**
 * PHASE 2 prep — tools/phase2-compare.js (tv.dhan.co export, built vs official 1-min, writing-board units).
 *
 * @test:unit @test:regression @test:failure
 *
 * Offline: synthetic bars only, every file write goes to a temp folder. No network.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const T = require('../tools/phase2-compare.js');
const IND = require('../ema-scanner/indicators.js');
const CFG = require('../ema-scanner/config.js').load();

const IST = 5.5 * 3600e3;
const at = (day, hm) => Date.parse(day + 'T00:00:00Z') - IST + (Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5))) * 60e3;
/* two sessions of 1-min bars 09:15-15:14: a slow wave so the EMAs cross several times */
function synth(days) {
  const out = []; let k = 0;
  for (const d of days) for (let m = 0; m < 360; m++) {
    const t = at(d, '09:15') + m * 60e3, p = 1000 + 8 * Math.sin(k / 37) + 0.01 * k; k++;
    out.push({ t, o: p - 0.2, h: p + 0.6, l: p - 0.6, c: p, v: 100 + (k % 7) });
  }
  return out;
}
const D1 = '2026-10-07', D2 = '2026-10-08';
const bars = synth([D1, D2]);

console.log('\nTV export — the scanner\'s own indicators on closed bars');
{
  const upto = at(D2, '12:00');
  const s = T.seriesFor(bars, 5, CFG, upto);
  ok(s.every((x) => x.end <= upto), 'only bars whose END is at or before the chosen time are exported (closed candles)');
  const closes = s.map((x) => x.c);
  eq(s.map((x) => x.ema9), IND.ema(closes, 9, CFG.indicators.emaSeed), 'EMA9 is ema-scanner/indicators.ema with the configured seed — the same code as the scanner');
  eq(s.map((x) => x.ema21), IND.ema(closes, 21, CFG.indicators.emaSeed), 'EMA21 likewise');
  const crosses = s.filter((x) => x.cross);
  ok(crosses.length > 0 && crosses.every((x) => x.cross === 'UP' || x.cross === 'DOWN'), 'crosses are found and named UP / DOWN');
  ok(crosses.every((x) => typeof x.scannerValid === 'boolean'), 'each cross says whether the scanner would use it (gap ≥ crossMinGapAtr × ATR)');
}
{
  /* no repaint: what is exported at 11:00 is a prefix of what is exported at 15:15 */
  const a = T.symbolRows('X', bars, D2, '11:00', CFG).rows, b = T.symbolRows('X', bars, D2, '15:15', CFG).rows;
  const key = (r) => `${r.tf}|${r.bar_start_ist}`;
  const bm = new Map(b.map((r) => [key(r), r]));
  ok(a.length > 0 && a.every((r) => JSON.stringify(r) === JSON.stringify(bm.get(key(r)))), 'rows decided by 11:00 are byte-identical when exported at 15:15 (no look-ahead, no repaint)');
  ok(a.every((r) => r.day === D2), 'only the chosen day is exported; earlier days are warm-up');
  ok(b.filter((r) => r.tf === 15).length === 24, 'equity 15-min bars of a full session (09:15 … 15:00) = 24');
}
{
  const r = T.symbolRows('NIFTY', bars, D2, '15:15', CFG).rows;
  ok(r.every((x) => x.vwap === null && x.volume === null), 'an index has no VWAP / volume in the export (Dhan index volume is 0 — shown as missing, never 0)');
  const csvNull = T.CSV_COLS.map((k) => (r[0][k] === null ? '' : 'x'));
  ok(csvNull.includes(''), 'a null is written as an empty CSV cell, not 0');
}
{
  /* the 15:15-15:29 tail moves the next morning's EMA: measured, not assumed */
  const tail = []; for (let m = 0; m < 15; m++) { const t = at(D1, '15:15') + m * 60e3; tail.push({ t, o: 1030, h: 1031, l: 1029, c: 1030, v: 50 }); }
  const r = T.symbolRows('X', bars, D2, '10:00', CFG, tail).rows;
  const te = T.tailEffect(r);
  ok(typeof te.maxPct === 'number' && te.maxPct > 0, 'with a far-away tail the EMA_if_tail column differs from the plain EMA');
  ok(te.over >= 1 && /^\d+m \d\d:\d\d$/.test(te.lastOver), 'bars over the 0.05 % tolerance for this reason are counted and the last one named');
}
{
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'p2-'));
  const md = T.checklistMd({ day: D2, at: '15:15', rows: [], symbols: [{ sym: 'SBIN', at: '15:15', index: false, last: {}, crosses: [] }], missing: [], tailEffectPct: {}, seed: 'sma', vwapSource: 'hlc3', supertrend: '10,3', atr: 14, crossMinGapAtr: 0.1 });
  fs.writeFileSync(path.join(TMP, 'c.md'), md);
  ok(/TV OK/.test(md) && /0\.05 %/.test(md) && /same candle/.test(md), 'checklist says the tolerance, the same-candle rule and how to answer "TV OK"');
  ok(/ગુજરાતી/.test(md) && /source \*\*close\*\*/.test(md) && /09:15/.test(md), 'checklist has the Gujarati steps, EMA source close and the 09:15 session');
  ok(/SMA of the first N closes/.test(md), 'checklist records the EMA seed decision');
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log('\nbuilt vs official 1-min');
{
  const off = bars.slice(0, 50).map((b) => ({ ...b }));
  const bot = off.map((b, i) => (i === 3 ? { ...b, c: b.c + 0.05 } : i === 4 ? { ...b, h: b.h + 0.1 } : i === 5 ? { ...b, v: b.v * 1.05 } : { ...b }));
  const r = T.compareBars(bot, off);
  eq([r.both, r.ohlcOk, r.volOk], [50, 49, 49], '1 tick (0.05) is a match, 0.10 is not; volume 5 % off is not');
  ok(Math.abs(r.ohlcPct - 98) < 1e-9 && r.examples.length === 1, 'match % and the first mismatches are reported');
  eq(T.compareBars(bot.slice(0, 10), off.slice(5, 20)).onlyBot, 5, 'minutes present on one side only are counted, not matched');
}
{
  const off = bars.slice(0, 40);
  const samples = off.slice(1).map((b) => ({ t: b.t + 5e3, p: (off[off.indexOf(b) - 1].c), v: null }));
  const r = T.tickPathCheck(samples, off);
  ok(r.insidePct === 100, 'a quote taken 5 s into minute m that carries the last trade of m−1 is inside the official range');
  const bad = [{ t: off[10].t + 5e3, p: off[10].h + 1, v: null }];
  eq(T.tickPathCheck(bad, off).inside, 0, 'a price outside both bars by more than a tick is a mismatch');
  /* volume increments: cumulative day volume with a pre-open offset of 5,000 */
  let cum = 5000; const sv = [];
  for (let i = 0; i < off.length; i++) { if (i > 0) { cum += off[i - 1].v; sv.push({ t: off[i].t, p: off[i].o, v: cum }); } }   // first sample at minute 1: a bar before it exists
  const rv = T.tickPathCheck(sv, off);
  ok(rv.volWindows >= 1 && rv.volOk === rv.volWindows, 'volume is compared as increments: a constant pre-open auction offset does not count as a mismatch');
  ok(rv.preOpenOffset === 5000, 'the pre-open offset is measured and reported');
}

console.log('\nwriting board units');
{
  const blast = new Map([['ABC|CE|100|2026-10-27', [{ t: 1, m: 900, p: 2, v: 650000, oi: 1300000 }]], ['S:ABC', [{ t: 1, m: 900, p: 101, v: 1, oi: null }]]]);
  const bhav = new Map([['ABC|CE|100|2026-10-27', { oi: 1300000, chgOi: 0, vol: 1000, lot: 650, close: 2 }]]);
  const r = T.unitsVsBhav(blast, bhav);
  eq([r.length, r[0].oiRatio, r[0].dhanOiOverLot, r[0].dhanVolOverLot], [1, 1, 2000, 1000], 'Dhan OI equal to bhav OPEN_INT (shares) → contracts = OI ÷ lot; volume ÷ lot = bhav contracts');
  const wf = [{ k: 'candle', src: 'STOCK', sym: 'ABC', lot: 650, t: at(D2, '09:20'), close: at(D2, '09:25'), rows: [[100, 'CE', 'CW', 100, 3, -2, 5]] }];
  const bl2 = new Map([['ABC|CE|100|2026-10-27', [{ t: 0, m: 9 * 60 + 18, p: 2, v: 1, oi: 1000000 }, { t: 0, m: 9 * 60 + 23, p: 1.9, v: 1, oi: 1065000 }]]]);
  const w = T.writingRowsCheck(wf, bl2);
  eq([w.length, w[0].rawUnits, w[0].rederived, w[0].storedContracts], [1, 65000, 100, 100], 'a writing-board row re-derived from the raw minute OI: ΔOI 65,000 units ÷ lot 650 = 100 contracts');
}

console.log(`\n${n} assertions passed`);
