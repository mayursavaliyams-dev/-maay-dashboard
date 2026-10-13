'use strict';
/**
 * T156 — characterization FIRST (2026-10-13, market hours, no live code changed).
 * Run: node test/squeeze-final-bar-t156.test.js
 *
 * @test:characterization @test:regression @test:unit @test:boundary
 *
 * Found by T155 (reports/squeeze-breakout-60d-2026-10-13.md): 5 of 14 live squeezeBreakout alerts were decided on a
 * 5-min bar fetched 20–50 s after its close (the /api/chart/candles bar is not final yet), and on 10-12 the 09:15
 * SENSEX alert fired on 10-09's 15:25 bar (the previous session's last bar, evaluated at the next open).
 * alerts-engine.js evSqueeze (line ~1654) treats any bar with start + 5 min <= ctx.t as closed and never looks at
 * the bar's day. The live evSqueeze is CALLED here (not copied) on synthetic 5-min candles.
 *
 * §1 = behaviour that must survive the fix. §2 pinned the bug on unchanged code; the T156 fix (15:3x) flipped each
 * §2 assertion: a bar is final only when the candles were FETCHED >= 90 s after its close, and the deciding bar must
 * be from today's IST session.
 */

const assert = require('assert');
const AE = require('../alerts-engine.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const R = AE.defaultConfig().rules.squeezeBreakout;
const at = (d, hh, mm, ss = 0) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`);
const BAR = 5 * 60e3;

/* two sessions of 75 bars: day 1 noisy, day 2 noisy until 13:00 then quiet, last bar (15:25) jumps up */
function series() {
  const out = [];
  for (const [d, quietFrom] of [['2026-10-08', null], ['2026-10-09', at('2026-10-09', 13, 0)]]) {
    for (let i = 0; i < 75; i++) {
      const t = at(d, 9, 15) + i * BAR;
      const quiet = quietFrom !== null && t >= quietFrom;
      let c = 25000 + (quiet ? (i % 2 ? 0.5 : -0.5) : (i % 2 ? 20 : -20) + (i % 7) * 3);
      if (d === '2026-10-09' && i === 74) c = 25040;                  // 15:25 bar closes far above the narrow band
      out.push([t, c, c + 1, c - 1, c, 1000]);
    }
  }
  return out;
}
const run = (t, candles, fetchedAt) => AE.AlertsEngine.prototype.evSqueeze.call({ cfg: { rules: { squeezeBreakout: R } }, hist: { squeezeBar: {} } },
  { t, candles: { tf5: { SENSEX: { ok: true, candles, ...(fetchedAt ? { fetchedAt } : {}) } } } });

const C = series();
const last = C[C.length - 1][0];                                         // 10-09 15:25 bar start

console.log('§1 must survive the fix');
{
  const a = run(last + BAR + 5 * 60e3, C);                               // 15:35, well after the close (final)
  ok(a.length === 1 && a[0].rule === 'squeezeBreakout' && /UP$/.test(a[0].title) && a[0].onceKey === `squeeze|SENSEX|${last}`,
    'a narrow band then a close far above it fires ONE squeeze UP on that bar once it is long closed');
  const b = run(last + BAR - 1, C);                                      // 1 ms before the close: the bar is still forming
  ok(b.length === 0, 'a bar that has not closed yet is never used (start + 5 min > now)');
  const flat = C.slice(0, -1).concat([[last, 25000.4, 25001, 24999, 25000.4, 1000]]);
  ok(run(last + BAR + 5 * 60e3, flat).length === 0, 'no breakout (close inside the band) → nothing');
}

console.log('§2 FIXED (T156): final bars only, today\'s bar only');
{
  const a = run(last + BAR + 20e3, C);                                   // 15:30:20 — 20 s after the close
  ok(a.length === 0, 'FIXED (T156): 20 s after the close the bar is not final yet → no alert (was: fired)');
  const a2 = run(last + BAR + 90e3, C);                                  // 15:31:30 — 90 s after the close
  ok(a2.length === 1 && a2[0].onceKey === `squeeze|SENSEX|${last}`, 'and 90 s after the close the same bar fires once');
  const a3 = run(last + BAR + 5 * 60e3, C, last + BAR + 20e3);           // evaluated at 15:35 on candles FETCHED at 15:30:20
  ok(a3.length === 0, 'FIXED (T156): the fetch time decides, not the tick time — candles fetched 20 s after the close are not final even when read later');
  const a4 = run(last + BAR + 5 * 60e3, C, last + BAR + 95e3);           // fetched 95 s after the close
  ok(a4.length === 1, 'candles fetched ≥ 90 s after the close are final');
  const a5 = AE.AlertsEngine.prototype.evSqueeze.call({ cfg: { rules: { squeezeBreakout: R } }, hist: { squeezeBar: {} } },
    { t: last + BAR, candles: { tf5: { SENSEX: { ok: true, candles: C, final: true } } } });
  ok(a5.length === 1, 'a candle set marked final:true (official history — the 60-day backtest) is decided at the close, as before');
  const nextOpen = at('2026-10-12', 9, 15, 30);                          // next session 09:15:30, no new bar yet
  const b = run(nextOpen, C);
  ok(b.length === 0,
    'FIXED (T156): at the next open the PREVIOUS session\'s 15:25 bar no longer fires (the 10-12 09:15 SENSEX alert) — the deciding bar must be today\'s');
}
{
  const fs = require('fs');
  const src = fs.readFileSync(require.resolve('../alerts-engine.js'), 'utf8');
  ok(/fetchedAt: t/.test(src), 'collect() stamps the fetch time on the 5-min index candles (fetchedAt: t)');
}

console.log(`\nsqueeze-final-bar-t156: ${n} passed`);
