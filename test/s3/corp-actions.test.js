'use strict';
/** test/s3/corp-actions.test.js — T194/T195: corp-actions.js judge, data.js adjustDays / rebaseDaily, price-basis
 *  segments (synthetic rows, offline, 0 Dhan calls). */
const assert = require('assert');
const CA = require('../../backtest-s3/corp-actions.js');
const D = require('../../backtest-s3/data.js');
const PB = require('../../backtest-s3/price-basis.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

/* a strike ladder of one expiry: strikes lo..hi step s, CE+PE, OI oi */
const lad = (lo, hi, s, oi = 1000, expiry = '2024-01-25') => { const r = []; for (let k = lo; k <= hi + 1e-9; k += s) for (const type of ['CE', 'PE']) r.push({ expiry, strike: +k.toFixed(2), type, oi }); return r; };

{ // 1:1 bonus: every old strike halves, OI (shares) doubles → VERIFIED factor 0.5
  const before = lad(1800, 2200, 20), ex = before.map((r) => ({ ...r, strike: r.strike / 2, oi: r.oi * 2 }));
  const j = CA.judge(before, ex, 0.497);
  ok(j.verdict === 'VERIFIED' && j.factor === 0.5, `1:1 bonus → VERIFIED, factor 0.5 (got ${j.verdict} ${j.factor})`);
  ok(j.mF === 1 && j.m1 === 0 && j.oiKeep === 1, 'all ex-date strikes match old × 0.5, none unchanged, OI carried');
}
{ // a 1:2 bonus with a fine ladder: the median of nearest pairs would drift; the best-match factor is exact 2/3
  const before = lad(1500, 1900, 10), ex = before.map((r) => ({ ...r, strike: Math.round((r.strike * 2 / 3) * 20) / 20 }));
  const j = CA.judge(before, ex, 0.6636);
  ok(j.verdict === 'VERIFIED' && Math.abs(j.factor - 2 / 3) < 0.0005, `1:2 bonus fine ladder → factor 0.6667 (got ${j.factor})`);
}
{ // HDFCBANK 2019 shape: old 1980..2400 step 20, new 1000..1210 step 10 (band shifted one step) → usual 0.5, not 0.5046
  const before = lad(1980, 2400, 20), ex = lad(1000, 1210, 10).map((r) => ({ ...r, oi: 2000 }));
  const j = CA.judge(before, ex, 0.5027);
  ok(j.verdict === 'VERIFIED' && j.factor === 0.5 && j.mF >= 0.9, `shifted fine ladder → usual factor 0.5 kept (got ${j.factor}, mF ${j.mF})`);
}
{ // plain −20 % move (FPO / results): same ladder kept, new strikes added below → NOT_ADJUSTED
  const before = lad(90, 110, 1), ex = lad(72, 110, 1);
  ok(CA.judge(before, ex, 0.8).verdict === 'NOT_ADJUSTED', 'price move with the old strikes kept → NOT_ADJUSTED');
}
{ // completely new ladder, nothing near old × ratio → NOT_ADJUSTED (no carried contract)
  ok(CA.judge(lad(100, 120, 5), lad(37, 47, 1), 0.38).verdict === 'NOT_ADJUSTED', 'no strike carried at the gap ratio → NOT_ADJUSTED');
}
ok(CA.judge([], lad(100, 110, 5), 0.5).verdict === 'NO_FO_DATA', 'no F&O rows on one side → NO_FO_DATA');
ok(CA.judge(lad(100, 110, 5, 1000, '2024-01-25'), lad(50, 55, 2.5, 1000, '2024-02-29'), 0.5).verdict === 'UNCLEAR', 'no expiry on both days → UNCLEAR');

/* data.js adjustDays: sessions before exDate × factor, volume ÷ factor; ex-date and later untouched */
{
  const days = new Map([['2024-01-02', [{ t: 1, o: 200, h: 210, l: 190, c: 200, v: 10 }]], ['2024-01-03', [{ t: 2, o: 100, h: 105, l: 95, c: 100, v: 20 }]]]);
  const done = D.adjustDays(days, [{ exDate: '2024-01-03', factor: 0.5 }]);
  const a = days.get('2024-01-02')[0], b = days.get('2024-01-03')[0];
  ok(a.o === 100 && a.h === 105 && a.l === 95 && a.c === 100 && a.v === 20, 'before ex-date: OHLC × 0.5, volume × 2');
  ok(b.c === 100 && b.v === 20 && done[0].sessions === 1, 'ex-date untouched; 1 session adjusted');
  ok(D.adjustDays(new Map(), []).length === 0, 'no action → nothing done');
}

/* data.js rebaseDaily: bhav raw rows moved onto the 1-min basis */
{
  const dates = Array.from({ length: 40 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10));
  const daily = dates.map((date) => ({ date, o: 2000, h: 2020, l: 1980, c: 2000 }));
  // 1-min: first 25 days at half price (Dhan back-adjusted for a later bonus), then raw; day 0 has no 1-min data
  const days = new Map(dates.slice(1).map((d, i) => [d, [{ c: (i + 1) < 25 ? 1000 * (1 + ((i % 3) - 1) * 0.001) : 2000 }]]));
  const rb = D.rebaseDaily(daily, days);
  ok(Math.abs(rb.daily[5].h / 1010 - 1) < 0.002 && Math.abs(rb.daily[5].c / 1000 - 1) < 0.002, 'adjusted era: daily H/C halved to the 1-min basis');
  ok(rb.daily[0].c < 1010, 'day without 1-min data takes the nearest day basis');
  ok(rb.daily[35] === daily[35] && rb.daily[35].c === 2000, 'raw era (basis within 1 %): row unchanged (same object)');
  ok(rb.rebased >= 24 && rb.rebased <= 26, `rebased rows ≈ the 25 half-price days (got ${rb.rebased})`);
  const same = D.rebaseDaily(daily, new Map(dates.map((d) => [d, [{ c: 2004 }]])));
  ok(same.rebased === 0, '1-min within 1 % of bhav → nothing rebased');
  ok(D.rebaseDaily(daily, new Map()).rebased === 0, 'no 1-min data at all → basis 1');
}

/* price-basis.js segments: a new segment when the ratio moves > 2 % */
{
  const s = PB.segments([{ day: 'a', ratio: 0.5 }, { day: 'b', ratio: 0.505 }, { day: 'c', ratio: 1.0 }, { day: 'd', ratio: 0.999 }]);
  ok(s.length === 2 && s[0].from === 'a' && s[0].to === 'b' && s[1].n === 2, 'segments: 0.5→0.505 one segment, 1.0 a second');
}

/* rebase-check.js openInside: open inside [prevL×0.9, prevH×1.1]; the first row and days without 1-min are skipped */
{
  const RC = require('../../backtest-s3/rebase-check.js');
  const daily = [{ date: 'd1', l: 900, h: 1000 }, { date: 'd2', l: 950, h: 1050 }, { date: 'd3', l: 470, h: 520 }, { date: 'd4', l: 480, h: 500 }];
  const days = new Map([['d1', [{ o: 950 }]], ['d2', [{ o: 1099 }]], ['d3', [{ o: 480 }]]]);
  const r = RC.openInside(daily, days);
  ok(r.n === 2 && r.ok === 1, `openInside: d2 inside (≤ 1000×1.1), d3 outside (480 < 950×0.9), d4 has no 1-min (got ${r.ok}/${r.n})`);
}

console.log(`corp-actions.test: ${n} passed`);
