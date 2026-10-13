'use strict';
/**
 * T155 — bt-squeeze-60d.js: index squeeze-breakout 60-day event-level backtest.
 * Rule parity with alerts-engine (the live evSqueeze is CALLED, and a live-shaped call with the still-open bar gives the
 * same alerts), NO LOOK-AHEAD (poisoned future bars change nothing up to the poison time), event chaining, direction
 * outcome, the leg simulator wiring, the gate.
 *
 * @test:unit @test:regression @test:failure
 *
 * Synthetic fixtures + read-only stored files (index 1-min, alerts log) for the live-parity check. 0 broker calls;
 * nothing is written.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };

const ROOT = path.join(__dirname, '..');
const B = require(path.join(ROOT, 'bt-squeeze-60d.js'));
const AE = require(path.join(ROOT, 'alerts-engine.js'));
const SIM = require(path.join(ROOT, 'bt-phase4-sim.js'));
const IST = 330 * 60000;
const at = (day, h, m) => Date.parse(day + 'T00:00:00Z') - IST + (h * 60 + m) * 60e3;

/* a seeded synthetic index: two noisy sessions, then a quiet morning and a jump at 11:00 on day 3 */
function fixtureRows() {
  const rnd = SIM.mulberry32(155);
  const rows = []; let p = 22000;
  const days = ['2026-10-06', '2026-10-07', '2026-10-08'];
  days.forEach((d, di) => {
    for (let m = 555; m < 930; m++) {
      let step = (rnd() - 0.5) * (di < 2 ? 30 : 2);
      if (di === 2 && m === 660) step = 120;                 // 11:00 jump after a quiet morning
      const o = p; p = Math.max(1, p + step);
      rows.push({ ts: at(d, 0, m), m, open: o, high: Math.max(o, p) + 1, low: Math.min(o, p) - 1, close: p });
    }
  });
  return { rows, days };
}

console.log('\nPRE-REGISTERED constants (no silent re-tuning)');
{
  const P = B.PREREG;
  eq([P.sessions, P.endDay, P.windowCalendarDays, P.chainGapMin, P.primaryLeg, P.iter, P.gate.minN, P.gate.minPf], [60, '2026-10-12', 15, 60, 'ATM', 2000, 30, 1.3], '60 sessions to 10-12 · 15-day window · chain gap 60 min · ATM primary · 2,000 draws · gate n ≥ 30, PF ≥ 1.3');
  eq([...P.liveInsts], ['NIFTY', 'BANKNIFTY', 'SENSEX'], 'decision scope = the three indices the live engine runs the rule on');
  ok(Object.isFrozen(P) && Object.isFrozen(P.gate) && Object.isFrozen(P.liveInsts), 'PREREG is frozen');
}

console.log('\nthe rule parameters are the live ones (config/alerts.json + option-system), not copied numbers');
{
  const { R } = B.frozenRule();
  const OC = require(path.join(ROOT, 'option-config.js')).load();
  eq([R.bbLen, R.bbStd, R.pctile], [OC.indicators.bb_period, OC.indicators.bb_sd, OC.indicators.squeeze_pct], 'bbLen / bbStd / pctile = option-system indicators.bb_period / bb_sd / squeeze_pct');
  ok(Number.isFinite(R.history) && R.history >= 20, `history ${R.history} bars from the live config`);
}

console.log('\nrule parity: the replay calls AlertsEngine.prototype.evSqueeze; a live-shaped call agrees');
const { R } = B.frozenRule();
const F = fixtureRows();
const candles = B.routeCandles(F.rows);
const alerts = B.replay('NIFTY', candles, new Set(F.days), R);
{
  ok(candles.length === 3 * 75 && candles[0][0] === at('2026-10-06', 9, 15), '1-min → 75 five-minute bars per session on the 09:15 grid (the /api/chart/candles grid)');
  const jump = alerts.find((a) => a.day === '2026-10-08' && a.barT === at('2026-10-08', 11, 0));
  ok(jump && jump.dir === 'UP' && jump.side === 'CALL', 'the 11:00 jump after a quiet morning fires UP / CALL on the 11:00 bar');
  ok(jump.t === at('2026-10-08', 11, 5), 'evaluated at the bar CLOSE (11:05), never before');
  /* live shape: the route also returns the still-forming bar; the rule must drop it itself */
  let same = true, checked = 0;
  for (let i = 60; i < candles.length; i++) {
    const t = candles[i][0] + 5 * 60e3;
    const forming = i + 1 < candles.length ? [candles[i + 1]] : [];
    const self = { cfg: { rules: { squeezeBreakout: R } }, hist: { squeezeBar: {} } };
    /* T156 (2026-10-13): the live engine decides a chart bar only when it was FETCHED ≥ 90 s after its close →
       the live-shaped call is made (and stamped fetchedAt) 90 s after the close; the replay (final:true) at the close */
    const live = AE.AlertsEngine.prototype.evSqueeze.call(self, { t: t + 90e3, candles: { tf5: { NIFTY: { ok: true, fetchedAt: t + 90e3, candles: [...candles.slice(0, i + 1), ...forming] } } } });
    const mine = alerts.filter((a) => a.t === t);
    if (live.length !== mine.length || (live[0] && (!mine[0] || !live[0].title.endsWith(mine[0].dir)))) same = false;
    checked++;
  }
  ok(same && checked > 100, `${checked} bar closes: the live-shaped call (whole window + the forming bar) and the replay give the same alerts`);
  /* the band formula, recomputed independently for the jump bar */
  const i = candles.findIndex((c) => c[0] === at('2026-10-08', 11, 0));
  const w = candles.slice(i - R.bbLen + 1, i + 1).map((c) => c[4]);
  const m = w.reduce((a, b) => a + b, 0) / w.length, sd = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / w.length);
  ok(candles[i][4] > m + R.bbStd * sd, 'independent check: the 11:00 close is above mean + 2 SD (population SD) of the last 20 closes');
}

console.log('\nNO LOOK-AHEAD: poisoning every bar after 10:30 on day 3 changes no alert up to 10:30');
{
  const cut = at('2026-10-08', 10, 30);
  const poisoned = candles.map((c) => (c[0] >= cut ? [c[0], c[1] * 3, c[2] * 3, c[3] * 0.2, c[4] * 0.2] : c));
  const a2 = B.replay('NIFTY', poisoned, new Set(F.days), R);
  const key = (x) => `${x.barT}|${x.dir}|${x.text}`;
  eq(a2.filter((x) => x.t <= cut).map(key), alerts.filter((x) => x.t <= cut).map(key), 'alerts with t ≤ 10:30 identical after poisoning later bars');
  ok(a2.some((x) => x.t > cut && x.dir === 'DOWN'), 'the poison itself is seen after the cut (the test can fail)');
}

console.log('\nevents: one per index per squeeze (chain gap < 60 min, same session)');
{
  const A = (inst, day, h, m, dir) => ({ inst, day, t: at(day, h, m), barT: at(day, h, m - 5), dir, close: 1, rank: 90, text: '' });
  const D = '2026-10-08';
  const ev = B.toEvents([A('NIFTY', D, 10, 0, 'UP'), A('NIFTY', D, 10, 30, 'UP'), A('NIFTY', D, 11, 29, 'DOWN'), A('NIFTY', D, 12, 29, 'UP'), A('NIFTY', '2026-10-09', 9, 20, 'UP'), A('SENSEX', D, 10, 0, 'UP')]);
  const nifty = ev.filter((e) => e.inst === 'NIFTY');
  eq(nifty.map((e) => [e.day, e.alerts, e.flips, e.dir]), [[D, 3, 1, 'UP'], [D, 1, 0, 'UP'], ['2026-10-09', 1, 0, 'UP']], 'gap 30 / 59 min chain (3 alerts, 1 flip); gap 60 min starts a new event; a new session starts a new event');
  ok(ev.filter((e) => e.inst === 'SENSEX').length === 1, 'another index is its own event at the same minute');
  ok(nifty[0].t === at(D, 10, 0) && nifty[0].dir === 'UP', 'event time and side = its FIRST alert');
}

console.log('\ndirection outcome: signed move to the 15:15 close and to +30 min');
{
  const D = '2026-10-08';
  const rows = []; for (let m = 555; m < 930; m++) rows.push({ ts: at(D, 0, m), m, open: 100, high: 100, low: 100, close: m < 680 ? 100 : m <= 914 ? 101 : 50 });
  const o = B.dirOutcome(rows, at(D, 11, 0), 100, 'DOWN', 915);
  eq([o.sq, o.closeSq], [-1, 101], 'DOWN signal, index 100 → 101 at 15:15 = −1 % (a miss); the 15:15+ prints are not read');
  eq(B.dirOutcome(rows, at(D, 11, 0), 100, 'UP', 915).m30, 1, '+30 min close read from the minute ending at 11:30');
}

console.log('\nleg simulator wiring (bt-phase4-sim unchanged): signal candle ends at t, traded, path strictly after');
{
  const D = '2026-10-08';
  const cfg = { slPct: 30, targetPct: 60, partialPct: 40, partialQtyPct: 50, squareOffMin: 915 };
  const bar = (h, m, o, hi, lo, c, v = 10) => ({ t: at(D, h, m), m: h * 60 + m, o, h: hi, l: lo, c, v });
  const base = { tf: 5, t: at(D, 11, 5), type: 'CE', spreadPct: 0, lot: 10, capital: 25000, cfg, trail: () => false, tick: 0.05, slipTicks: 0, stale: 3 };
  const up = B.legTrade({ ...base, bars: [bar(10, 55, 90, 90, 90, 90), bar(11, 0, 100, 100, 100, 100), bar(11, 5, 100, 170, 100, 165), bar(11, 10, 165, 166, 160, 160)] });
  ok(up.measured && up.fill === 100 && up.exitWhy === 'target' && up.netRs > 0 && up.ref === 100, 'ref = close of the candle ending at 11:05 (₹100); the 11:05 candle hits +60 % → target, net > 0 after costs');
  const stale = B.legTrade({ ...base, bars: [bar(11, 0, 100, 100, 100, 100, 0), bar(11, 5, 100, 170, 100, 165)] });
  ok(!stale.measured && /not traded/.test(stale.why), 'signal candle with volume 0 → unmeasured (a forward-filled price nobody could buy)');
  const none = B.legTrade({ ...base, bars: [] });
  ok(!none.measured && /not in the cache/.test(none.why), 'no contract → unmeasured with the reason (never invented)');
  const miss = B.legTrade({ ...base, bars: [bar(10, 50, 100, 100, 100, 100), bar(11, 5, 100, 170, 100, 165)] });
  ok(!miss.measured && /ending at the signal/.test(miss.why), 'no candle ending exactly at the signal → unmeasured (no neighbour candle substituted)');
  const sl = B.legTrade({ ...base, bars: [bar(11, 0, 100, 100, 100, 100), bar(11, 5, 100, 165, 60, 62)] });
  ok(sl.measured && sl.exitWhy === 'SL' && sl.netRs < 0, 'SL is checked first when one candle touches both (owner rule)');
}

console.log('\nthe gate');
{
  const s = (paired, pf, beats) => ({ paired, pf, b0: { beats, p95: 1 } });
  eq(B.gateOf(s(40, 1.5, true)).decision, 'QUALIFIES_FOR_PAPER', 'n 40, PF 1.5, beats p95 → qualifies for PAPER');
  eq(B.gateOf(s(29, 1.5, true)).decision, 'INFO_ONLY', 'n 29 → INFO_ONLY');
  eq(B.gateOf(s(40, 1.29, true)).decision, 'INFO_ONLY', 'PF 1.29 → INFO_ONLY');
  eq(B.gateOf(s(40, 1.5, false)).decision, 'INFO_ONLY', 'does not beat B0 p95 → INFO_ONLY');
  const ev = (own, b0) => ({ t: 0, legs: { ATM: { own: { measured: true, netRs: own, exitWhy: 'x', maxMult: 1 }, b0: { measured: true, netRs: b0 } } } });
  const st = B.legStats([ev(100, -50), ev(-50, 100), ev(200, -10)], 'ATM');
  ok(st.paired === 3 && st.pf === 6 && st.b0 && st.b0.iter === 2000, 'legStats: PF over paired events (300 ÷ 50 = 6), B0 bootstrap 2,000 draws');
  eq(B.todBucket(555), 'a <09:30', 'time-of-day buckets');
}

console.log('\nlive parity on stored days (read only): every live squeeze alert is reproduced on the same bar and side');
{
  const DATA = require(path.join(ROOT, 'bt-phase4-data.js'));
  let liveRows = [];
  for (const d of ['2026-10-09', '2026-10-12']) {
    const f = path.join(ROOT, 'data', 'alerts-engine', `alerts-${d}.jsonl`);
    if (fs.existsSync(f)) liveRows.push(...fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.includes('"squeezeBreakout"')).map((l) => JSON.parse(l)));
  }
  if (!liveRows.length) { console.log('  · skipped: no stored live squeeze alerts'); }
  else {
    let found = 0;
    for (const inst of ['NIFTY', 'BANKNIFTY', 'SENSEX']) {
      const sp = DATA.loadSpot1m(inst); const rows = []; for (const d of [...sp.keys()].sort()) if (d >= '2026-09-20' && d <= '2026-10-12') rows.push(...sp.get(d));
      const rep = B.replay(inst, B.routeCandles(rows), new Set(['2026-10-09', '2026-10-12']), R);
      const keys = new Set(rep.map((a) => `${a.barT}|${a.dir}`));
      for (const a of liveRows.filter((x) => x.subject === inst)) if (keys.has(`${String(a.onceKey).split('|')[2]}|${/UP$/.test(a.title) ? 'UP' : 'DOWN'}`)) found++;
    }
    ok(found === liveRows.length, `${found} / ${liveRows.length} live squeezeBreakout alerts (10-09, 10-12) reproduced on official bars (same index, bar, side)`);
  }
}

console.log(`\n${n} checks passed`);
