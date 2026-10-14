'use strict';
/* @test:characterization @test:regression @test:unit — T244 step 1 (2026-10-15): a late stock alert says WHY it waited.
 *
 * 10-14 13:06 mid-day boot (docs/254 §T226): 41 stock alerts 55-2,242 s late, all candles 13:05-13:50. The cause
 * (the EMA scanner still warming the symbol → ema-cross WAIT "WARMUP INCOMPLETE") could only be Estimated: the
 * latency row (ema-cross-latency-<day>.jsonl STOCK_ALERT) kept latency + src, not the wait reason, and the
 * process's in-memory wait counts died with the 15:42 restart.
 *
 * §1 CHARACTERIZATION (run on unchanged code first, 00:1x): 3 of 4 passed, the 4th failed "lastWait undefined" —
 *    the STOCK_ALERT latency row had no wait field.
 * §2 AFTER: the row carries lastWait {reason, forMs} — the last WAIT reason seen for THAT bucket before FINAL and how
 *    long the bucket had waited in it (null when the bucket never waited). The alert itself is unchanged.
 */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
console.log('ema-cross-wait-reason-t244\n');
const DAY = '2026-10-06'; const at = (h, m, s = 0) => Date.parse(`${DAY}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}+05:30`);
const TF = 300e3, LAG = 5000;
let clock = at(8, 0); const realNow = Date.now; Date.now = () => clock;

const past = []; for (let i = 0; i < 120; i++) past.push({ t: at(9, 15) - (120 - i) * TF, c: 100 - i * 0.1, v: 1000 });
const OFF = new Map(); { let p = 88; for (let t = at(9, 15); t < at(15, 15); t += TF) { p += 1.2; OFF.set(t, { t, o: p, h: p + 0.5, l: p - 0.5, c: p, v: 3000 }); } }
let warm = false;
const src = { finalAt: (sym, tf, b, T) => {
  if (!warm) return { state: 'WAIT', reason: 'WARMUP INCOMPLETE', detail: `the EMA scanner is still warming ${sym}` };
  if (T < b + tf * 60e3 + LAG) return { state: 'WAIT', reason: 'CANDLE NOT FINAL', detail: 'lag' };
  const bar = OFF.get(b); if (!bar) return { state: 'NO_TRADE', bars: [] };
  return { state: 'FINAL', bar, gap: false, bars: past.concat([...OFF.values()].filter((x) => x.t <= b)) };
} };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exwr-'));
const ex = require('../ema-cross.js')(null, { dir, hist: {}, quoteBatch: null, cfgFile: path.join(dir, 'none.json'), noTimer: true, finalSource: src, finalizeLagMs: LAG });
ex.S.day = DAY; ex.S.liveSince = at(8, 0);
const A = { key: 'S:AAA', kind: 'STOCK', sym: 'AAA', list: '01', past: past.map((b) => ({ ...b, day: '2026-10-05' })), cand: new Map(), liveFrom: null, todayRead: true, ltp: null, prevClose: 88, state: null, decidedT: null, wait: null, provX: null };
ex.S.items.set(A.key, A);

/* every 5-min close: the scanner is "warming" until the stock's cross bucket has closed + 2 min, then warm */
const X = require('../ema-cross.js');
const closes = past.map((b) => b.c).concat([...OFF.values()].map((b) => b.c));
const tOff = at(9, 15) + (X.crossings(closes).out[0].i - past.length) * TF;
for (let t = at(9, 15); t <= tOff; t += TF) {
  const o = OFF.get(t);
  clock = t + TF + 1500;
  A.cand.set(t, { t, o: o.c, h: o.c, l: o.c, c: o.c, v: 3000, exact: false, provider: 'dhan' }); A.ltp = o.c;
  ex.evaluate(t, DAY);
  clock = t + TF + LAG + 500;
  ex.decideFinal(DAY, clock);
}
ok(ex.S.stockAlerts.length === 0 && A.wait && A.wait.reason === 'WARMUP INCOMPLETE', 'while the scanner warms: WAIT "WARMUP INCOMPLETE", no alert');
clock = tOff + TF + 120e3; warm = true;                                         // warm 2 min after the cross bucket closed
ex.decideFinal(DAY, clock);
const sa = ex.S.stockAlerts;
ok(sa.length === 1 && sa[0].candleCloseAt === tOff + TF && sa[0].latencyMs >= 120e3, `once warm the cross is alerted, ${Math.round(sa[0].latencyMs / 1000)} s after the close (late)`);
const rows = fs.readFileSync(path.join(dir, `ema-cross-latency-${DAY}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const row = rows.find((r) => r.kind === 'STOCK_ALERT');
ok(row && row.latencyMs === sa[0].latencyMs, 'the STOCK_ALERT latency row is written');
ok(row.lastWait && row.lastWait.reason === 'WARMUP INCOMPLETE' && row.lastWait.forMs >= 120e3,
  `AFTER (T244): the row says why it was late — lastWait ${JSON.stringify(row.lastWait)} (unchanged code: no wait field)`);
ok(!('lastWait' in sa[0]), 'the alert object itself is unchanged (the reason is in the latency log only)');

Date.now = realNow;
console.log(`\n${n} assertions passed`);
