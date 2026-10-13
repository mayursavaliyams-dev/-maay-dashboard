'use strict';
/* @test:unit @test:failure — ema-cross reconcileDay after a restart past 15:35 (T128 finding 2026-10-13).
   Measured: the 17:05 and 18:17 restarts each re-ran the 15:35 reconcile in a process that holds no WebSocket-decided
   bars → DAY_SUMMARY rows with stocks 0 / bars 0 / mismatch 0 / stockAlerts n 0 were appended after the real one
   (213 stocks, 14,697 bars, 5,762 mismatch) and the view's reconcile became all zeros. A literal 0 is not "nothing
   happened": the process cannot see the day. Temp dir only; no Dhan, no network. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const DAY = '2026-10-13';
const REAL = { day: DAY, at: '2026-10-13T10:05:00.466Z', stocks: 213, bars: 14697, match: 8935, mismatch: 5762, unverifiable: 0, alertsChecked: 852, alertsFlagged: 367, alertsOfficial: 21 };

function mount(dir) {
  delete require.cache[require.resolve('../ema-cross.js')];
  const src = { ws: true, finalAt: () => null, reconcile: () => [] };         // a restarted process: no WS-decided bar of the day
  const ex = require('../ema-cross.js')(null, { dir, hist: {}, quoteBatch: null, cfgFile: path.join(dir, 'none.json'), noTimer: true, finalSource: src, wsBars: null });
  ex.S.day = DAY;
  ex.S.items.set('S:AAA', { key: 'S:AAA', kind: 'STOCK', sym: 'AAA', list: '01', past: [], cand: new Map(), liveFrom: null, todayRead: true, ltp: null, prevClose: 100, state: null, decidedT: null, wait: null, provX: null });
  return ex;
}
const lat = (dir) => path.join(dir, `ema-cross-latency-${DAY}.jsonl`);
const rows = (dir) => (fs.existsSync(lat(dir)) ? fs.readFileSync(lat(dir), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

console.log('ema-cross-reconcile-restart-t128\n');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ecr-'));
try {
  /* §1 restart after an earlier process already reconciled the day */
  const d1 = fs.mkdtempSync(path.join(tmp, 'a-'));
  fs.writeFileSync(lat(d1), JSON.stringify({ at: REAL.at, kind: 'DAY_SUMMARY', day: DAY, stockAlerts: { n: 478 }, reconcile: REAL }) + '\n');
  const ex = mount(d1);
  const r = ex.reconcileDay(DAY);
  const L = rows(d1);
  ok(L.length === 1 && L[0].reconcile.stocks === 213, 'no second all-zero DAY_SUMMARY is appended (the latency file keeps the real one only)');
  ok(r.stocks === 213 && r.mismatch === 5762 && r.restored === true && /restart/i.test(r.why), `the view keeps the earlier process's numbers, marked restored + why: "${r.why}"`);
  ok(ex.view().reconcile === r, 'view().reconcile serves that restored summary');
  ok(!fs.existsSync(path.join(d1, `ema-cross-reconcile-${DAY}.jsonl`)), 'no reconcile jsonl rows are written by the empty process');

  /* §2 nothing reconcilable and no earlier summary → unknown, never zeros */
  const d2 = fs.mkdtempSync(path.join(tmp, 'b-'));
  const ex2 = mount(d2);
  const r2 = ex2.reconcileDay(DAY);
  ok(rows(d2).length === 0, 'no DAY_SUMMARY row at all when this process saw no bar');
  ok(r2.stocks === 0 && r2.bars === null && r2.match === null && r2.mismatch === null && r2.alertsFlagged === null, 'counts are null (unknown), not 0');
  ok(typeof r2.why === 'string' && r2.why.length > 10 && r2.restored === false, `why is named: "${r2.why}"`);
  ok(ex2.S.recDay === DAY, 'still marked done for the day (no retry storm on every tick)');

  /* §3 a WebSocket-dead day: this process DID decide (via REST) but has no WS bar → its latency summary is still written */
  const d3 = fs.mkdtempSync(path.join(tmp, 'c-'));
  const ex3 = mount(d3);
  ex3.S.final.decideLatMs = [1650, 1700];
  ex3.reconcileDay(DAY);
  const L3 = rows(d3);
  ok(L3.length === 1 && L3[0].kind === 'DAY_SUMMARY' && L3[0].decisions.n === 2, 'a process that decided bars today keeps writing its DAY_SUMMARY (unchanged behaviour)');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`\n${n} passed`);
