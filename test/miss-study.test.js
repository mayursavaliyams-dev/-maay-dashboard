'use strict';
/**
 * T135 — tools/miss-study.js: 2X miss study (class of every missed / late move, lead / lag per rule, observables vs
 * random with precision). Classification maths + a NO-LOOK-AHEAD poison test.
 *
 * @test:unit @test:regression @test:failure
 *
 * Offline fixtures only; 0 broker calls; nothing under data/ is read or written (only pure functions are called).
 */
const assert = require('assert');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const S = require('../tools/miss-study.js');

const IST = 5.5 * 3600e3;
const DAY = '2026-10-12', PREV = '2026-10-09';
const at = (h, m, day = DAY) => Date.parse(day + 'T00:00:00Z') - IST + (h * 60 + m) * 60e3;
const bar = (t, o, h, l, c) => ({ t, o, h, l, c });

console.log('\nPRE-REGISTERED constants are exactly what the report states (no silent re-tuning)');
{
  const P = S.PREREG;
  eq([P.NEWS_N_MIN, P.GAP_X.STOCK, P.GAP_X.INDEX, P.GAP_START_WITHIN_MIN, P.LOTTERY_Z, P.SQUEEZE_SHARE, P.SLOW_Y], [60, 0.015, 0.0075, 30, 5, 0.5, 0.2], 'N 60 min · gap 1.5 % / 0.75 % within 30 min · z Rs 5 · squeeze 50 % · slow 20 %');
  eq(P.CLASS_ORDER, ['NEWS', 'GAP', 'LOTTERY', 'SQUEEZE', 'SLOW', 'OTHER'], 'primary-class precedence fixed');
  ok(Object.isFrozen(P) && Object.isFrozen(P.GAP_X), 'PREREG and GAP_X are frozen');
  eq([P.GATE.minN, P.GATE.liftLowAbove, P.GATE.precisionVsBase], [30, 1, 2], 'forward gate: n ≥ 30, lift Wilson-low > 1, precision ≥ 2 × base');
}

console.log('\nwilson + gap');
{
  const w = S.wilson(10, 100);
  ok(w.p === 0.1 && w.lo > 0.05 && w.lo < 0.06 && w.hi > 0.17 && w.hi < 0.18, `Wilson 10/100 = 0.1 [${w.lo}–${w.hi}]`);
  eq(S.wilson(0, 0), { p: null, lo: null, hi: null }, 'n = 0 → nulls, never 0 %');
  eq(Math.round(S.gapPct(101.5, 100) * 1e6) / 1e6, 0.015, 'gap = open / prevClose − 1');
  eq(S.gapPct(100, 0), null, 'prevClose 0 → null (no divide by zero)');
}

console.log('\nfiveMinPath: contributions sum to ln(peak/start); one dominant bar = squeeze');
{
  /* start 10 at 10:01, drift to 11 by 10:09, jump to 20 in the 10:10 bar, peak 21 at 10:16 */
  const bars = [bar(at(10, 1), 10.5, 10.6, 10, 10.4), bar(at(10, 4), 10.4, 10.8, 10.3, 10.7), bar(at(10, 9), 10.7, 11, 10.7, 11), bar(at(10, 12), 11, 20, 11, 20), bar(at(10, 16), 20, 21, 19.5, 20.5), bar(at(10, 30), 20, 99, 20, 99)];
  const p = S.fiveMinPath(bars, { t: at(10, 1), price: 10 }, { t: at(10, 16), price: 21 });
  const sum = p.contrib.reduce((s, x) => s + x.ln, 0);
  ok(Math.abs(sum - Math.log(21 / 10)) < 1e-12, 'Σ ln contributions === ln(21/10) exactly');
  eq(p.contrib.map((x) => x.bucket), [600, 605, 610, 615], 'clock buckets 10:00 10:05 10:10 10:15 (the 10:30 bar after the peak is ignored)');
  ok(p.maxShare > 0.5, `10:10 bar ln(20/11) carries ${Math.round(p.maxShare * 100)} % of the move`);
  const c = S.classify({ newsHit: false, gap: 0, src: 'STOCK', startMin: 601, startPrice: 10, expiry: '2026-10-27', day: DAY, path: p });
  eq([c.primary, c.shape], ['SQUEEZE', 'SQUEEZE'], 'classified SQUEEZE');
}

console.log('\nclassify: thresholds and precedence');
{
  const slow = { maxShare: 0.1, maxBarRet: 0.08 }, step = { maxShare: 0.3, maxBarRet: 0.35 };
  const base = { newsHit: false, gap: 0, src: 'STOCK', startMin: 9 * 60 + 40, startPrice: 12, expiry: '2026-10-27', day: DAY, path: slow };
  eq(S.classify(base).primary, 'SLOW', 'no 5-min bar > 20 % → SLOW');
  eq(S.classify({ ...base, path: { maxShare: 0.1, maxBarRet: 0.2 } }).primary, 'SLOW', 'exactly 20 % still SLOW (≤ y)');
  eq(S.classify({ ...base, path: step }).primary, 'OTHER', 'a 35 % bar holding 30 % of the move → OTHER (STEP)');
  eq(S.classify({ ...base, path: step }).shape, 'STEP', 'shape STEP');
  eq(S.classify({ ...base, startPrice: 4.95 }).primary, 'LOTTERY', 'start premium < Rs 5 → LOTTERY');
  eq(S.classify({ ...base, startPrice: 5 }).primary, 'SLOW', 'Rs 5.00 is NOT < 5');
  eq(S.classify({ ...base, expiry: DAY }).primary, 'LOTTERY', 'expiry-day contract → LOTTERY');
  eq(S.classify({ ...base, gap: 0.015 }).primary, 'GAP', 'stock gap 1.5 % + start 09:40 → GAP');
  eq(S.classify({ ...base, gap: -0.02, startMin: 9 * 60 + 46 }).primary, 'SLOW', 'gap but start 09:46 (> 30 min after 09:15) → not GAP');
  eq(S.classify({ ...base, gap: 0.0149 }).primary, 'SLOW', 'stock gap 1.49 % → not GAP');
  eq(S.classify({ ...base, src: 'INDEX', gap: 0.0075 }).primary, 'GAP', 'index gap 0.75 % → GAP');
  const all = S.classify({ ...base, newsHit: true, gap: 0.03, startPrice: 2, path: { maxShare: 0.9, maxBarRet: 2 } });
  eq(all.primary, 'NEWS', 'NEWS wins precedence');
  eq([all.flags.NEWS, all.flags.GAP, all.flags.LOTTERY, all.flags.SQUEEZE, all.flags.SLOW], [true, true, true, true, false], 'but every other flag is still recorded (multi-label)');
}

console.log('\nnewsEffTime: OUR stored time, since the previous close, floored at 09:15');
{
  eq(S.newsEffTime(at(15, 29, PREV), DAY, PREV), null, 'seen before the previous close → ignored (already priced)');
  eq(S.newsEffTime(at(20, 0, PREV), DAY, PREV), at(9, 15), 'seen overnight → observable at 09:15');
  eq(S.newsEffTime(at(11, 3), DAY, PREV), at(11, 3), 'seen intraday → its own time');
  eq(S.newsEffTime(at(15, 30), DAY, PREV), null, 'seen at / after today\'s close → not observable today');
}

console.log('\nearliestBefore: [start − lookback, start), strict');
{
  const st = at(10, 0);
  const ev = [{ t: st }, { t: st - 60 * 60e3 }, { t: st - 60 * 60e3 - 1 }, { t: st - 1 }];
  eq(S.earliestBefore(ev, st, 60).t, st - 60 * 60e3, 'exactly 60 min before is inside; 60 min + 1 ms is outside');
  eq(S.earliestBefore([{ t: st }], st, 60), null, 'an event AT the start is not early');
}

console.log('\nNO LOOK-AHEAD poison test: future data must not change any feature, flag or recall');
{
  const start = { t: at(10, 0), price: 10 }, peak = { t: at(11, 0), price: 22 };
  const mv = { sym: 'ABC', side: 'CE', strike: 100, step: 5, expiry: '2026-10-27', day: DAY, start, peak, t2: at(10, 50), src: 'STOCK' };
  const bars = []; for (let k = 0; k <= 60; k += 5) bars.push(bar(at(10, k), 10 + k / 5, 10 + k / 5 + 0.2, 10 + k / 5 - 0.1, 10 + k / 5 + 0.1));
  const news = [{ t: S.newsEffTime(at(9, 30), DAY, PREV) }];
  const alerts = [{ kind: 'predictive', at: at(9, 40), rule: 'volBurst', sym: 'ABC', side: 'CE', strike: 100, expiry: null, delivery: 'INFO_ONLY' }];
  const universe = new Map([[DAY, [{ cluster: 'ABC|CE', src: 'STOCK' }, { cluster: 'XYZ|CE', src: 'STOCK' }]]]);
  const evs = [{ cluster: 'ABC|CE', sym: 'ABC', side: 'CE', day: DAY, src: 'STOCK', t: at(9, 40) }];
  const feat = (B, N, A, E) => {
    const p = S.fiveMinPath(B, start, peak);
    const c = S.classify({ newsHit: !!S.earliestBefore(N, start.t, 60), gap: 0.001, src: 'STOCK', startMin: 600, startPrice: start.price, expiry: mv.expiry, day: DAY, path: p });
    const off = S.ruleOffsets(mv, A);
    const rec = S.recallOf([mv], E, 60, universe, { iter: 50, seed: 1 });
    return JSON.stringify({ c, maxShare: p.maxShare, off, k: rec.k, recall: rec.recall });
  };
  const clean = feat(bars, news, alerts, evs);
  /* poison: (a) a news item PUBLISHED before the start but STORED by us after it; (b) news at the start minute;
     (c) alerts at the start, after t2 and after the peak; (d) absurd bars after the peak; (e) events at / after start */
  const pNews = news.concat([{ t: S.newsEffTime(at(10, 0), DAY, PREV) }, { t: S.newsEffTime(at(10, 5), DAY, PREV) }]);
  const pAl = alerts.concat([{ ...alerts[0], at: at(10, 55), rule: 'heavyWriting' }, { ...alerts[0], at: at(11, 30), rule: 'emaCross' }]);
  const pBars = bars.concat([bar(at(11, 5), 50, 500, 50, 400), bar(at(12, 0), 1, 1, 0.5, 0.6)]);
  const pEv = evs.concat([{ ...evs[0], t: at(10, 0) }, { ...evs[0], t: at(10, 30) }]);
  eq(feat(pBars, pNews, pAl, pEv), clean, 'features identical with future news / alerts / bars / events added');
  const noPre = feat(bars, [], alerts, evs);
  ok(noPre !== clean, 'sanity: removing the PRE-start news does change the result (the test can fail)');
  const off = S.ruleOffsets(mv, pAl.concat([{ ...alerts[0], at: at(10, 20), rule: 'heavyWriting' }]));
  eq(Object.keys(off).sort(), ['heavyWriting', 'volBurst'], 'ruleOffsets keeps alerts before t2 only (10:55 / 11:30 dropped, 10:20 kept)');
  eq([off.volBurst.off, off.heavyWriting.off], [-20, 20], 'offset = alert − start in minutes: −20 early, +20 late');
}

console.log('\nprecisionOf: hit = a 2X start in [t, t + 60) on the same cluster; base = every cluster at that bucket');
{
  const moves = [{ sym: 'A', side: 'CE', day: DAY, start: { t: at(10, 30) } }];
  const ix = S.startsIndex(moves);
  const universe = new Map([[DAY, ['A|CE', 'B|CE', 'C|CE', 'D|CE'].map((c) => ({ cluster: c, src: 'STOCK' }))]]);
  const E = S.bucketise([
    { cluster: 'A|CE', day: DAY, src: 'STOCK', t: at(10, 0) },
    { cluster: 'A|CE', day: DAY, src: 'STOCK', t: at(10, 2) },   /* same bucket → deduped */
    { cluster: 'B|CE', day: DAY, src: 'STOCK', t: at(10, 1) },
    { cluster: 'A|CE', day: DAY, src: 'STOCK', t: at(10, 31) },  /* after the start → miss */
  ]);
  eq(E.length, 3, 'bucketise keeps one event per cluster per 5-min bucket');
  const p = S.precisionOf(E, ix, universe, 60);
  eq([p.n, p.hits], [3, 1], '1 of 3 events is followed by a start within 60 min');
  eq(p.base, Number(((1 / 4 + 1 / 4 + 1 / 4) / 3).toFixed(3)), 'base = 1 of 4 clusters per matched bucket');
  eq(p.lift, Math.round((1 / 3) / 0.25 * 100) / 100, 'lift = precision / base');
}

console.log('\nrecallGroups: same draws for every group; deterministic; beats random only above BOTH p95');
{
  const universe = new Map([[DAY, Array.from({ length: 40 }, (_, i) => ({ cluster: `S${i}|CE`, src: 'STOCK' }))]]);
  const moves = Array.from({ length: 10 }, (_, i) => ({ sym: `S${i}`, side: 'CE', day: DAY, start: { t: at(13, 0) } }));
  const E = moves.map((m) => ({ cluster: `${m.sym}|CE`, day: DAY, src: 'STOCK', t: at(12, 50) }));
  const g = { all: moves.map((_, i) => i), half: [0, 1, 2, 3, 4] };
  const r1 = S.recallGroups(moves, E, 60, universe, g, { iter: 200, seed: 7 }), r2 = S.recallGroups(moves, E, 60, universe, g, { iter: 200, seed: 7 });
  eq(r1, r2, 'seeded → identical');
  eq([r1.all.k, r1.all.n, r1.half.k], [10, 10, 5], 'every move had its event 10 min before');
  ok(r1.all.beatsRandom === true && r1.all.timeP95 < 1 && r1.all.clusterP95 < 1, `perfect timing beats time p95 ${r1.all.timeP95} and cluster p95 ${r1.all.clusterP95}`);
  const r0 = S.recallOf(moves, E, 60, universe, { iter: 0 });
  eq(r0.beatsRandom, null, 'no random draws → "beats random" is null, never true');
}

console.log('\ndeliveryOf');
{
  eq(S.deliveryOf({ infoOnly: true, delivered: [] }), 'INFO_ONLY', 'infoOnly flag');
  eq(S.deliveryOf({ delivered: [{ ch: 'inbox', ok: true }] }), 'DELIVERED', 'a channel ok');
  eq(S.deliveryOf({ delivered: [{ ch: 'inbox', ok: false }] }), 'LOGGED', 'no channel ok → logged only');
  eq(S.deliveryOf({}), 'LOGGED', 'no delivery field (older rows) → logged only');
}

console.log(`\nmiss-study: ${n} checks passed`);
