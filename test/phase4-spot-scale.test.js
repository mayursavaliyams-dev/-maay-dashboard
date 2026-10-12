'use strict';
/**
 * T13 (2026-10-12) — Phase 4 spot loader: corporate-action scale fix (bt-phase4-data.js spotScaleFix).
 *
 * @test:unit @test:regression @test:failure
 *
 * Offline: synthetic rows only (deps injected), no cache read, no network.
 */
const assert = require('assert');
const D = require('../bt-phase4-data.js');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };

const IST = 330 * 60000;
const ts = (day, hm) => Date.parse(day + 'T00:00:00Z') - IST + (Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5))) * 60e3;
/** one session of 1-min rows 09:15..09:44 at a flat price */
const session = (day, px, vol = 900) => Array.from({ length: 30 }, (_, i) => { const t = ts(day, '09:15') + i * 60e3; return { ts: t, m: 555 + i, open: px, high: px + 1, low: px - 1, close: px, volume: vol }; });
const atmBars = (day, s) => Array.from({ length: 6 }, (_, i) => [ts(day, '09:15') + i * 5 * 60e3, s]);

console.log('\nsplit / bonus fractions');
{
  eq(D.snapFactor(1.4976), 1.5, '1.4976 → 3/2 (bonus 1:2)');
  eq(D.snapFactor(2.0021), 2, '2.0021 → 2 (bonus 1:1)');
  eq(D.snapFactor(9.9856), 10, '9.9856 → 10 (split 1:10)');
  eq(D.snapFactor(2.7), 2.7, 'no fraction p/q (q ≤ 10) within 0.5 % → kept as measured');
}

console.log('\nunaffected sessions stay the very same objects');
{
  const a = session('2026-05-04', 1000), b = session('2026-05-05', 1010);
  const by = new Map([['2026-05-04', a], ['2026-05-05', b]]);
  const fx = D.spotScaleFix('X', by, { traded: (d) => (d === '2026-05-04' ? 1003 : 1012), atm: () => new Map() });
  eq(fx.length, 0, 'within 10 % → no fix');
  ok(by.get('2026-05-04') === a && by.get('2026-05-05') === b, 'row arrays untouched (byte-identical output)');
}

console.log('\nadjusted spot before an ex-date is rescaled to the as-traded scale, point in time');
{
  /* TRENT-like: adjusted spot 2,400 while the option market trades at 3,600 (×1.5) until the ex-date 06-04 */
  const pre = session('2026-06-03', 2400), ex = session('2026-06-04', 2410);
  const by = new Map([['2026-06-03', pre], ['2026-06-04', ex]]);
  const atm = new Map([['2026-06-03', atmBars('2026-06-03', 3600)], ['2026-06-04', atmBars('2026-06-04', 2410)]]);
  const fx = D.spotScaleFix('X', by, { traded: (d) => (d === '2026-06-03' ? 3598 : 2411), atm: () => atm });
  eq(fx.map((f) => f.day), ['2026-06-03'], 'only the pre-ex-date session is fixed');
  eq(fx[0].factor, 1.5, 'factor from the same session ATM s ÷ 1-min close = 1.5');
  const r = by.get('2026-06-03')[0];
  eq([r.open, r.high, r.low, r.close, r.volume, r.scale], [3600, 3601.5, 3598.5, 3600, 600, 1.5], 'prices × 1.5, volume ÷ 1.5, tagged');
  ok(by.get('2026-06-04') === ex, 'the ex-date session itself (already as traded) untouched');
  ok(pre[0].close === 2400, 'the input rows are not mutated');
}

console.log('\nno ATM bar that session → close ratio snapped to a fraction');
{
  const by = new Map([['2025-09-22', session('2025-09-22', 500)]]);
  const fx = D.spotScaleFix('X', by, { traded: () => 1000.6, atm: () => new Map() });
  eq(fx[0].factor, 2, '1000.6 ÷ 500 = 2.0012 → 2');
  ok(/snapped/.test(fx[0].factorSrc), 'source says it was snapped');
}

console.log('\nno NSE close (Budget Sunday) → the session ATM s detects');
{
  const by = new Map([['2026-02-01', session('2026-02-01', 2500)]]);
  const atm = new Map([['2026-02-01', Array.from({ length: 12 }, (_, i) => [ts('2026-02-01', '09:15') + i * 60e3 * 2, 3750])]]);
  const fx = D.spotScaleFix('X', by, { traded: () => null, atm: () => atm });
  eq(fx.length, 1, 'detected without an NSE file');
  eq(fx[0].factor, 1.5, 'factor 3750 ÷ 2500');
  ok(/no NSE file/.test(fx[0].detectSrc), 'source says so');
}
{
  const by = new Map([['2026-02-01', session('2026-02-01', 2500)]]);
  const fx = D.spotScaleFix('X', by, { traded: () => null, atm: () => new Map() });
  eq(fx.length, 0, 'no NSE close and no ATM bar → nothing is guessed');
}

console.log(`\n${n} passed`);
