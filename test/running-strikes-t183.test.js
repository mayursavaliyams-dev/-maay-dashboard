'use strict';
/**
 * T183 — running-strikes.js (pure) — the owner's full spec (2026-10-13, docs/255). Run: node test/running-strikes-t183.test.js
 *
 * @test:unit @test:regression
 *
 * Synthetic 1-min option bars only (no network, no disk). Pins: closed 3-min candles only (a forming minute and a
 * forming 3-min candle are never read), continuity (an untraded minute in the last 30 min caps the score), R² 30/60,
 * higher lows, % green, EMA 9/21, VWAP (exchange atp first), flow labels incl. SHORT_COVERING / LONG_UNWINDING,
 * volume vs the 20-candle average, spread ≤ 2.5 % required (wide or unknown caps), runningSinceMinutes,
 * multipleFromDayLow, INFO_ONLY answer shape with the step-1 field names kept for S2.
 */
const assert = require('assert');
const RS = require('../running-strikes.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const CFG = Object.freeze({ enabled: true, tf_min: 3, min_bars: 10, continuity_window_min: 30, r2_short_min: 30, r2_long_min: 60, r2_good: 0.8, r2_ok: 0.6,
  flow_window_min: 30, vol_avg_bars: 20, vol_ratio_min: 1.5, max_spread_pct: 2.5, illiquid_cap: 6, discontinuous_cap: 4, h5_log_score: 7, h5_target_x: 2, h5_stop_pct: 30, h5_min_n: 30 });
const T0 = Date.parse('2026-10-13T09:15:00+05:30');
/* a rising bar: low = open (higher lows), green */
const upBar = (i, c, v = 100) => ({ t: T0 + i * 60e3, state: 'FINAL', o: c - 0.2, h: c + 0.1, l: c - 0.25, c, v });
const series = (len, f, mk = upBar, vol = () => 100) => Array.from({ length: len }, (_, i) => mk(i, f(i), vol(i)));
const at = (min) => T0 + min * 60e3;            // a 3-min boundary when min % 3 === 0

console.log('§1 a clean run');
const up = series(90, (i) => 10 + i * 0.3, upBar, (i) => (i >= 87 ? 800 : 100));       // 10 → 36.7, volume burst in the last candle
const oiUp = Array.from({ length: 40 }, (_, i) => ({ t: at(51 + i), oi: 10000 + i * 100 }));
const m = RS.metricsOf(up, { now: at(90), cfg: CFG, oiSeries: oiUp, bid: 36.6, ask: 36.8, vwap: 25 });
ok(m.ok && m.runScore === 10 && m.direction === 'UP' && m.caps.length === 0, `a continuous, liquid, rising premium with OI up and a volume burst scores +10 (${m.points.map((p) => p.why).join(' · ')})`);
ok(m.continuity.ok && m.continuity.missingMinutes === 0 && m.r2_30m === 1 && m.r2_60m === 1 && m.flow === 'BUYING' && m.volRatio === 8 && m.ema9Above21 === true && m.aboveVwap === true && m.vwapSource === 'exchange-atp',
  'continuity 30/30, R² 30 and 60 = 1, flow BUYING, volume 8× its 20-candle average, EMA 9 > 21, above the exchange VWAP');
ok(m.tf === 3 && m.candleCloseAt === new Date(at(90)).toISOString() && m.higherLows === 19 && m.greenPct === 100 && m.liquidity.ok && m.liquidity.spreadPct === 0.54,
  'closed 3-min candles: last close 10:45, 19 higher lows in 20 candles, 100 % green, spread 0.54 % from bid/ask');
ok(m.multipleFromDayLow === 3.76 && m.runningSinceMinutes === 90 && m.xFromDayLow === m.multipleFromDayLow && m.runningSinceMin === 90 && m.volX === m.volRatio,
  'multipleFromDayLow = close ÷ day low (36.7 / 9.75 = 3.76), runningSinceMinutes from the low bar; the step-1 names carry the same values');

console.log('§2 no repaint — closed candles only');
const forming = RS.metricsOf([...up, upBar(90, 500, 99999)], { now: at(90) + 30e3, cfg: CFG, oiSeries: oiUp, bid: 36.6, ask: 36.8, vwap: 25 });
ok(forming.ok && JSON.stringify({ ...forming }) === JSON.stringify({ ...m }), 'a forming minute (10:45:30, price 500) changes nothing — identical answer');
const mid = RS.metricsOf(up, { now: at(89), cfg: CFG, oiSeries: oiUp, bid: 36.6, ask: 36.8, vwap: 25 });
ok(mid.ok && mid.candleCloseAt === new Date(at(87)).toISOString(), 'at 10:44 the 10:42–10:45 candle is still forming: the last candle read is the one closing 10:42');
const later = RS.metricsOf(up.concat(series(30, (i) => 1 + i * 0.01).map((b, i) => ({ ...b, t: at(90 + i) }))), { now: at(90), cfg: CFG, oiSeries: oiUp, bid: 36.6, ask: 36.8, vwap: 25 });
ok(JSON.stringify(later) === JSON.stringify(m), 'replay: bars that arrive AFTER the slot (a collapse) never change the slot\'s answer');

console.log('§3 caps — continuity and liquidity are required');
const gap = up.filter((b, i) => i !== 80);
const g = RS.metricsOf(gap, { now: at(90), cfg: CFG, oiSeries: oiUp, bid: 36.6, ask: 36.8, vwap: 25 });
ok(g.ok && !g.continuity.ok && g.continuity.missingMinutes === 1 && g.runScore === 4 && /not continuous/.test(g.caps[0]), 'one missing minute in the last 30 → not continuous → capped at 4');
const wide = RS.metricsOf(up, { now: at(90), cfg: CFG, oiSeries: oiUp, bid: 35, ask: 37, vwap: 25 });
ok(wide.runScore === 6 && wide.liquidity.ok === false && wide.flags.join() === 'WIDE_SPREAD' && /spread 5.56% > 2.5%/.test(wide.caps[0]), 'spread 5.56 % > 2.5 % → capped at 6, flagged WIDE_SPREAD');
const nob = RS.metricsOf(up, { now: at(90), cfg: CFG, oiSeries: oiUp, vwap: 25 });
ok(nob.runScore === 6 && nob.liquidity.known === false && /spread unknown/.test(nob.caps[0]), 'no bid/ask → spread unknown → capped at 6 (never assumed liquid)');
const early = RS.metricsOf(series(20, (i) => 10 + i * 0.3), { now: at(20), cfg: CFG, bid: 15.6, ask: 15.7 });
ok(early.ok && !early.continuity.ok && Math.abs(early.runScore) <= 4, 'only 20 min since the open: the 30-min continuity window is not complete → capped at 4');

console.log('§4 down runs, flow labels, gaps');
const downBar = (i, c, v = 100) => ({ t: T0 + i * 60e3, state: 'FINAL', o: c + 0.2, h: c + 0.25, l: c - 0.1, c, v });
const dn = RS.metricsOf(series(90, (i) => 40 - i * 0.3, downBar), { now: at(90), cfg: CFG, oiSeries: oiUp, bid: 13, ask: 13.2, vwap: 25 });
ok(dn.ok && dn.runScore <= -7 && dn.direction === 'DOWN' && dn.flow === 'WRITING' && dn.ema9Above21 === false && dn.aboveVwap === false && dn.lowerHighs === 19, `a falling premium with OI up = WRITING, a negative run (${dn.runScore})`);
ok(RS.flowOf(2, -100) === 'SHORT_COVERING' && RS.flowOf(-2, -100) === 'LONG_UNWINDING' && RS.flowOf(-2, 100) === 'WRITING' && RS.flowOf(0, 100) === null && RS.flowOf(2, null) === null,
  'flow: ↑+OI↑ BUYING, ↑+OI↓ SHORT_COVERING, ↓+OI↑ WRITING, ↓+OI↓ LONG_UNWINDING; no move / no OI → null');
const flat = RS.metricsOf(series(60, () => 20), { now: at(60), cfg: CFG, bid: 19.9, ask: 20.1 });
ok(flat.ok && flat.runScore === 0 && flat.direction === 'FLAT' && flat.runningSinceMinutes === null, 'a flat premium scores 0 (no direction)');
const few = RS.metricsOf([...series(9, (i) => 10 + i), { t: at(9), untraded: true }], { now: at(12), cfg: CFG });
ok(!few.ok && /9 traded closed 1-min bars \(< 10\)/.test(few.why), 'untraded minutes do not count; fewer than 10 traded bars → no score, with the reason');
const noVol = RS.metricsOf(series(90, (i) => 10 + i * 0.3, upBar, () => null), { now: at(90), cfg: CFG, bid: 36.6, ask: 36.8 });
ok(noVol.ok && noVol.vwap === null && noVol.vwapSource === null && noVol.volRatio === null && noVol.flow === null, 'no volume and no atp → VWAP and volume ratio null (0 points for those lines, never guessed); no OI → flow null');
assert.throws(() => RS.metricsOf(up, { now: at(90) }), /cfg/); n++; console.log('  ✓ no cfg → throws (no hidden defaults; the numbers live in config/option-system.json "running")');

console.log('§5 answer shape');
const out = RS.build([
  { key: 'NIFTY|CE|25000', contractName: 'NIFTY 19 OCT 2026 CE 25000.00', securityId: '111', underlying: 'NIFTY', expiry: '2026-10-19', strike: 25000, optionType: 'CE', segment: 'INDEX', bars: series(60, () => 20), bid: 19.9, ask: 20.1, src: 'ws-trades' },
  { key: 'ABC|CE|100|2026-10-27', contractName: 'ABC 27 OCT 2026 CE 100.00', securityId: '222', underlying: 'ABC', expiry: '2026-10-27', strike: 100, optionType: 'CE', segment: 'STOCK', bars: up, oiSeries: oiUp, bid: 36.6, ask: 36.8, vwap: 25, src: 'ws-trades' },
  { key: 'ABC|PE|100|2026-10-27', contractName: 'ABC 27 OCT 2026 PE 100.00', bars: series(5, () => 3), src: 'ws-trades' },
], { now: at(90), cfg: CFG });
ok(out.ok && out.info === 'INFO_ONLY' && /not backtested/.test(out.rule) && /2\.5 %/.test(out.rule) && out.n === 2 && out.rows[0].contractName === 'ABC 27 OCT 2026 CE 100.00' && out.rows[0].runScore === 10,
  'build: INFO_ONLY + the rule text generated from the config numbers; rows sorted by |runScore|');
ok(out.skipped.length === 1 && out.skipped[0].key === 'ABC|PE|100|2026-10-27' && /< 10/.test(out.skipped[0].why), 'a contract with too few bars is in skipped[] with the reason, never a 0 row');
const need = ['key', 'contractName', 'securityId', 'underlying', 'expiry', 'strike', 'optionType', 'segment', 'runScore', 'direction', 'runningSinceMinutes', 'multipleFromDayLow', 'continuity', 'r2_30m', 'r2_60m', 'higherLows', 'greenPct', 'ema9Above21', 'aboveVwap', 'flow', 'volRatio', 'liquidity', 'points', 'caps', 'close', 'candleCloseAt', 'runningSinceMin', 'xFromDayLow', 'volX', 'spreadPct', 'flags', 'barsUsed', 'bars', 'info'];
ok(need.every((k) => k in out.rows[0]) && out.rows[0].bars === 'ws-trades' && out.rows[0].info === 'INFO_ONLY', 'row carries every owner output + the step-1 names S2 T182 reads');

console.log(`\nrunning-strikes-t183: ${n} passed`);
