'use strict';
/**
 * PHASE 4 — bt-candidate-hitrate.js: 2X / 5X candidate replay (spec 1B rule via iv-oi-ema.js, alerts-engine rule via
 * alerts-prob.js) and its outcome / trade / statistics helpers.
 *
 * @test:unit @test:regression @test:failure
 *
 * Offline: synthetic price paths only. The study itself is not run here (it reads the recorded days).
 */
const assert = require('assert');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const B = require('../bt-candidate-hitrate.js');
const IOE = require('../iv-oi-ema.js');
const CFG = IOE.loadConfig();

const IST = 5.5 * 3600e3;
const DAY = '2026-10-08';
const at = (hm) => Date.parse(DAY + 'T00:00:00Z') - IST + (Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5))) * 60e3;
/** a path of [ms, price] every minute from `from` with prices from fn(i) */
const path = (from, to, fn) => { const out = []; for (let t = at(from), i = 0; t <= at(to); t += 60e3, i++) out.push([t, fn(i)]); return out; };

console.log('\nimplied vol uses iv-oi-ema bs() (r = 0) — the live module');
{
  const S = 1000, K = 1010, T = 5 / 365, type = 'CE';
  const price = IOE.bs({ S, K, T, iv: 22.5, type }).price;
  ok(Math.abs(B.impliedIv({ S, K, T, type, price }) - 22.5) < 1e-6, 'IV round-trips through iv-oi-ema.bs to 1e-6');
  eq(B.impliedIv({ S, K: 900, T, type, price: 1 }), null, 'a premium below intrinsic has no IV → null, never 0');
  eq(B.impliedIv({ S, K, T: 0, type, price: 5 }), null, 'expired (T = 0) → null');
}
console.log('\nprice at a minute');
{
  const p = [[at('10:00'), 5], [at('10:01'), 6]];
  eq(B.idxAt(p, at('10:03')), 1, 'the newest price within 3 minutes');
  eq(B.idxAt(p, at('10:05')), -1, 'older than 3 minutes is not "the price now"');
}
console.log('\noutcome: next-candle entry, closes only, −30 % first');
{
  const up = path('09:30', '15:29', (i) => (i < 30 ? 10 : i < 60 ? 15 : 21));
  const o = B.outcomeOf(up, at('09:30'), 2, { day: DAY });
  eq([o.entry, o.entryAt === at('09:31'), o.hit2, o.slFirst, o.exitWhy, o.exit], [10, true, true, false, 'target', 21], 'entry = next minute; 2X reached; exit at the first close ≥ target');
  eq(o.min2, 59, 'minutes to 2X counted from the entry');
  const dn = path('09:30', '15:29', (i) => (i < 10 ? 10 : i < 20 ? 6.5 : 25));
  const d = B.outcomeOf(dn, at('09:30'), 2, { day: DAY });
  eq([d.hit2, d.slFirst, d.exitWhy, d.exit], [true, true, 'SL', 6.5], '−30 % before 2X → slFirst, and the trade exits at the SL close even though 2X came later');
  const flat = path('09:30', '15:29', () => 10);
  eq(B.outcomeOf(flat, at('09:30'), 2, { day: DAY }).exitWhy, 'square-off', 'neither → exit at the last close ≤ 15:15');
  eq(B.outcomeOf(path('09:30', '15:00', () => 10), at('09:30'), 2, { day: DAY }), null, 'record stops before 15:20 → outcome unknown (not counted)');
  eq(B.outcomeOf([[at('09:30'), 10], [at('09:40'), 11], [at('15:25'), 12]], at('09:30'), 2, { day: DAY }), null, 'no price within 3 min after the decision → no entry');
  /* no look-ahead: the decision minute's own price is never the entry */
  const jump = path('09:30', '15:29', (i) => (i === 0 ? 1 : 10));
  eq(B.outcomeOf(jump, at('09:30'), 2, { day: DAY }).entry, 10, 'the entry is the NEXT recorded price, not the decision minute\'s');
}
console.log('\ntrade: charges.js + slippage, R = net ÷ 30 %');
{
  const t = B.tradeNet({ entry: 10, exit: 20, lot: 75, slippageTicks: 2 });
  const ch = require('../charges.js').roundTripCharges(10.1, 19.9, 75).total;
  ok(Math.abs(t.netRs - ((19.9 - 10.1) * 75 - ch)) < 1e-9, 'net ₹ = (exit − 2 ticks − entry − 2 ticks) × lot − charges.js round trip');
  ok(Math.abs(t.R - t.netPct / 30) < 1e-12, 'R = net % ÷ 30');
  eq(B.tradeNet({ entry: 10, exit: 20, lot: null }), null, 'lot unknown → no trade result (null, never a guessed lot)');
  eq(B.maxDrawdown([1, -2, 3, -4, 1]), { total: -1, maxDD: 4 }, 'max drawdown in time order');
}
console.log('\nstatistics');
{
  const mk = (i, hit) => ({ cluster: `S${i % 7}|${DAY}`, day: DAY, ts: i, out: { hit2: hit, hit5: false, slFirst: !hit, min2: hit ? 10 : null, min5: null, closeMult: 1, maxMult: hit ? 2 : 1, entryAt: i, exitWhy: hit ? 'target' : 'SL' }, trade: { R: hit ? 3 : -1, netPct: hit ? 90 : -30, netRs: hit ? 1 : -1 } });
  const few = B.summarise(Array.from({ length: 12 }, (_, i) => mk(i, i % 3 === 0)), 2);
  eq(few.reached2x.text, 'Not enough data (n=12)', 'n < 30 → "Not enough data (n=…)"');
  const many = B.summarise(Array.from({ length: 60 }, (_, i) => mk(i, i % 3 === 0)), 2);
  ok(/^33% \(n=60, \d+–\d+%\)$/.test(many.reached2x.text), 'n ≥ 30 → percent with its Wilson 95 % range');
  eq(many.clusters, 7, 'distinct underlying-days are counted beside n');
  eq(many.firstPerUnderlyingDay.n, 7, 'the first event of each underlying-day is the effective-sample view');
  const a = B.clusterRobustness(Array.from({ length: 60 }, (_, i) => mk(i, i % 3 === 0)));
  const b = B.clusterRobustness(Array.from({ length: 60 }, (_, i) => mk(i, i % 3 === 0)));
  eq(a, b, 'the cluster bootstrap is seeded: the same input gives the same interval');
  ok(a.meanR95[0] <= a.meanR95[1] && typeof a.pfWithoutBestDay === 'number', 'robustness gives a mean-R interval and the PF without the best day');
}
console.log('\nrule A calls iv-oi-ema.potentialBucket — one event per bucket and session, no look-ahead');
{
  const expiry = DAY, K = 25000, S = 25000;
  /* an ATM CE on expiry morning, a big expected move: potential ≥ 2 with |delta| ≈ 0.5 */
  const T0 = IOE.yearsToExpiry(at('09:30'), expiry, CFG);
  const p0 = IOE.bs({ S, K, T: T0, iv: 14, type: 'CE' }).price;
  const pts = path('09:30', '15:29', (i) => (i < 300 ? p0 : p0 * 2.2));
  const base = { day: DAY, src: 'INDEX', cluster: `NIFTY|${DAY}`, sym: 'NIFTY', type: 'CE', strike: K, expiry, spotAt: () => S, atr15At: () => 60, atrD: 300, cfg: CFG, lot: 65 };
  const ev = B.ruleAEvents({ ...base, pts });
  ok(ev.length >= 1 && ev.every((e) => ['2X', '5X', 'LOTTERY'].includes(e.bucket)), 'a contract that meets the 1B rule produces a candidate event');
  eq(new Set(ev.map((e) => e.bucket)).size, ev.length, 'at most one event per bucket per contract and session');
  const first = ev[0];
  const px = IOE.potentialX({ spot: S, strike: K, type: 'CE', iv: first.iv, tEnd: IOE.yearsToExpiry(Math.max(first.ts, at(CFG.session.square_off)), expiry, CFG), move: first.em, premium: first.premium });
  ok(Math.abs(px - first.px) < 0.01 && IOE.potentialBucket(px, first.prob, CFG) === first.bucket, 'the event is exactly iv-oi-ema.potentialX + potentialBucket at that minute');
  const pts2 = pts.map(([t, p]) => [t, t > first.ts ? p * 0.1 : p]);
  const ev2 = B.ruleAEvents({ ...base, pts: pts2 });
  eq([ev2[0].ts, ev2[0].bucket, ev2[0].px], [first.ts, first.bucket, first.px], 'changing prices AFTER the decision minute does not change the decision');
  eq(B.ruleAEvents({ ...base, pts, spotAt: () => null }).length, 0, 'no spot → no candidate (missing is not a number)');
  const stale = pts.map(([t, p]) => [t, p, 0]);
  eq(B.ruleAEvents({ ...base, src: 'STOCK', pts: stale }).length, 0, 'a stock leg with day volume 0 (yesterday\'s price) is not a candidate');
}

console.log(`\n${n} assertions passed`);
