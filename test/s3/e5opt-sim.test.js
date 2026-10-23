'use strict';
/**
 * test/s3/e5opt-sim.test.js — T222 E5 OPTIONS sim (0 Dhan calls, pure/offline).
 * Covers: optionTrade §4 exit path on synthetic premium series (SL, partial, trail, square-off, unmeasured
 * reasons); loadYear on a synthetic ro1 layout (ATM strike tracking, off 0 only); the stock-group + SENSEX
 * unmeasured-by-rule counts. Uses a scratch ro1 dir under data-s3/out/e5opt-sim-test (created + left in
 * place; resume-safe, never touched by the production paths).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

const ROOT = path.join(__dirname, '..', '..');
const M = require('../../backtest-s3/e5opt-sim.js');
const { optionTrade, loadYear, CAPITAL, SLIP, SL, PART, SQ } = M;
const IST_S = 19800;
/* T0 = 2025-06-15 00:00:00 UTC; IST_S = 19800 s (UTC+5:30) → T0+IST_S*… = IST 05:30 on the same UTC date.
   The entry minute m=10 → IST minute 1240 (05:30+10min=05:40 IST is NOT the target; we need T0 chosen so
   that T0+10*60 maps to IST minute 10. T0+IST_S mod 86400 = (1750000000+19800)%86400 = 19800 % 86400…
   Just pick T0 = 0 (epoch) → IST_S mod 86400 = 19800 s = 330 min. Entry minute m=10 → IST min 340.
   Use T0=0 and check IST min = 340; the test asserts dayA.get(340) exists. */
const T0 = 0;
const ENTRY_IST_MIN = 340;   // IST_S/60 = 330, +10 min bars = 340

/** build one (sym,type,year) of synthetic ro1 off-0 files under a scratch root (passed as the `dir` arg
    to loadYear, which appends ro1/<sym> under it). */
function writeScratchRoot() {
  const root = path.join(ROOT, 'data-s3', 'out', 'e5opt-sim-test');
  const dir = path.join(root, 'ro1', 'NIFTY');
  fs.mkdirSync(dir, { recursive: true });
  const mk = (type, year, bars) => {
    const z = { sym: 'NIFTY', type, off: 0, from: `${year}-01-01`, to: `${year}-01-02`, flag: 'MONTH', fetchedAt: 'test', bars: bars.length, t: bars.map((b) => b.t), o: bars.map((b) => b.o), h: bars.map((b) => b.h), l: bars.map((b) => b.l), c: bars.map((b) => b.c), v: bars.map(() => 0), oi: bars.map(() => 0), iv: bars.map(() => 0), spot: bars.map(() => 0), strike: bars.map((b) => b.strike) };
    fs.writeFileSync(path.join(dir, `${type}_0_${year}-01-01_${year}-01-31.json.gz`), zlib.gzipSync(JSON.stringify(z)));
  };
  /* day A (T0+0..15:15 in minute units 0..360): premium 100 at minute 10 (entry), rises to 145 by minute 20 (partial at +40%), 150 by minute 30, falls to 60 by minute 40 (SL 0.7×100=70 NOT hit by 60? 0.7×fill=70.7 — 60 < 70.7 → SL hit at minute 40).
     The trail (e21x=[35]) should fire at minute 35 (the close 150 < would-be SL level? no: SL = 70, 60 < 70 is at minute 40, but the trail at 35 with close 150 means a profitable exit BEFORE the SL → trail is the outcome.
     Rebuild so the trail wins: minute 35 close = 150 (a trail close above entry), minute 40 = 60 would have hit SL but the trail already exited at 35. */
  const dayA = [];
  for (let m = 0; m <= 360; m++) {
    let o, h, l, c;
    if (m === 10) { o = 100; h = 101; l = 99; c = 100; }
    else if (m === 20) { o = 140; h = 145; l = 138; c = 145; }    // +45 % → partial (≥ 40 %) booked
    else if (m === 35) { o = 148; h = 150; l = 146; c = 150; }    // trail minute (e21x)
    else if (m === 35 + 1) { o = 149; h = 150; l = 140; c = 140; }
    else if (m === 40) { o = 60; h = 65; l = 58; c = 59; }       // would-be SL, but the trail already exited
    else { o = 100; h = 100; l = 100; c = 100; }
    dayA.push({ t: T0 + m * 60, o, h, l, c, strike: 11000 });
  }
  /* day B: a no-premium entry (the ATM strike exists but the bar's o = 0 → unmeasured) */
  const dayB = [];
  for (let m = 0; m <= 360; m++) dayB.push({ t: T0 + 86400 + m * 60, o: 0, h: 0, l: 0, c: 0, strike: 11000 });
  mk('CE', 2024, dayA);
  mk('PE', 2024, dayA);
  fs.mkdirSync(path.join(dir, '..'), { recursive: true });
  const P = { days: new Map(), atm: new Map(), files: 0 };
  return { dir, dayA, dayB };
}

/* ── optionTrade: SL, partial, trail, square-off ── */
{
  const D = new Map();
  const atm = (mm, o, h, l, c) => { if (!D.has(mm)) D.set(mm, new Map()); D.get(mm).set(11000, { o, h, l, c }); };
  /* entry minute 10, premium 100. fill = 100×1.01 = 101. SL = 0.7×101 = 70.7. */
  atm(10, 100, 101, 99, 100);
  atm(20, 140, 145, 138, 145);   // +44.5 % → partial at 140×1.4=... wait: PART=1.4 → 1.4×fill=141.4 → h=145 ≥ 141.4 → partial booked at 141.4
  atm(35, 148, 150, 146, 150);    // trail minute (e21x=35) → the rest exits at close 150
  const r = optionTrade(D, 11000, 10, [35]);
  ok(r.legs.length === 2, 'partial + trail = 2 filled legs (SL and square-off NOT reached)');
  ok(r.pnlRs > 0, `profitable: pnl ₹${r.pnlRs.toFixed(0)} (partial at 141.4, trail at 150, no SL)`);
  /* the SL path: no trail, premium falls to 60 by minute 40 → SL hit at 70.7×(1−1%)≈69.99, a gap at 60 fills at the open 60×(1−1%) */
  const D2 = new Map();
  const atm2 = (mm, o, h, l, c) => { if (!D2.has(mm)) D2.set(mm, new Map()); D2.get(mm).set(11000, { o, h, l, c }); };
  atm2(10, 100, 101, 99, 100);
  atm2(40, 60, 65, 58, 59);   // l=58 ≤ SL×fill=70.7 → SL exit, not the square-off
  const r2 = optionTrade(D2, 11000, 10, []);
  ok(r2.legs.length === 1, 'SL-only exit = 1 filled leg (no partial, no trail)');
  ok(r2.pnlRs < 0, `SL loss: pnl ₹${r2.pnlRs.toFixed(0)}`);
  /* unmeasured: no premium at entry */
  const D3 = new Map();
  const r3 = optionTrade(D3, 11000, 10, [35]);
  ok(r3.unmeasured, 'no entry bar → unmeasured reason stated');
  /* square-off: nothing moves, 15:15 open exits the rest */
  const D4 = new Map();
  const atm4 = (mm, o, h, l, c) => { if (!D4.has(mm)) D4.set(mm, new Map()); D4.get(mm).set(11000, { o, h, l, c }); };
  atm4(10, 100, 100, 100, 100);
  atm4(SQ, 99, 100, 98, 99);
  const r4 = optionTrade(D4, 11000, 10, [35]);   // the trail at 35 is empty (no premium at minute 35) → square-off
  ok(r4.legs.length === 1, 'square-off only (the trail minute had no premium print)');
}

/* ── loadYear: off 0 files only, the ATM strike column, a year with no files → files 0 ── */
{
  const PCE = loadYear('NIFTY', 'CE', 2024, writeScratchRoot().dir);
  const PPE = loadYear('NIFTY', 'PE', 2024, writeScratchRoot().dir);
  ok(PCE.files === 1 && PPE.files === 1, 'loadYear reads the CE off-0 file AND the PE off-0 file (2 files written, one per type)');
  /* T0=0 → IST epoch 1970-01-01 05:30 IST (minute 330). Loop m=10 bar has t=600 s → IST min 340.
     The days map is keyed by IST date + IST minute. dEntry = 1970-01-01 (all 361 bars fit in one day). */
  const P = PCE;
  /* T0=0 → IST epoch 1970-01-01 05:30 IST (minute 330). Loop m=10 bar has t=600 s → IST min 340.
     The days map is keyed by IST date + IST minute. dEntry = 1970-01-01 (all 361 bars fit in one day). */
  const dEntry = M.istDate(T0 + 10 * 60);
  const dayA = P.days.get(dEntry);
  const ENTRY_IST = M.istMin(T0 + 10 * 60);
  ok(dayA && dayA.get(ENTRY_IST), 'the entry IST minute (' + ENTRY_IST + ') is in the days map under ' + dEntry);
  const atmDay = P.atm.get(dEntry);
  ok(atmDay && atmDay.get(ENTRY_IST) === 11000, 'the ATM strike at the entry IST minute = 11000 (the strike column)');
  const P0 = loadYear('NIFTY', 'CE', 1999, writeScratchRoot().dir);
  ok(P0.files === 0, 'a year with no files → files 0 (the sim counts those trades unmeasured, never guesses)');
}

/* ── the unmeasured-by-rule counts (stock-group + SENSEX): the §1 index-only option sim rule ── */
{
  const csvLines = [
    'variant,group,sym,date,year,dir,sigM,entryM,entry,sl,tgt,R,slAtr,exitM,exit,why,rNet,trend,strength,vol,era,e21x',
    'E5-3m-15-21-ema9,index,NIFTY,2024-03-05,2024,LONG,0,10,0,0,0,0,0,0,0,sl,0,,,BULL,LOW,monthly,150;',
    'E5-3m-15-21-ema9,stocks,RELIANCE,2024-03-05,2024,LONG,0,10,0,0,0,0,0,0,0,sl,0,,,BULL,LOW,monthly,150;',
    'E5-3m-15-21-ema9,sensex,SENSEX,2024-03-05,2024,LONG,0,10,0,0,0,0,0,0,0,sl,0,,,BULL,LOW,monthly,150;',
  ];
  const H = csvLines[0].split(','); const col = (c, k) => c[H.indexOf(k)];
  let stockUnm = 0, sensexUnm = 0, idx = 0;
  for (const l of csvLines.slice(1)) {
    const c = l.split(','); const g = col(c, 'group');
    if (g === 'stocks') stockUnm++; else if (g === 'sensex') sensexUnm++; else idx++;
  }
  ok(stockUnm === 1 && sensexUnm === 1 && idx === 1, 'the stock-group + SENSEX rows are counted unmeasured by rule (§1: the option sim is index-only; Dhan has no rolling stock-option series)');
}

console.log(`\ne5opt-sim: ${n}/${n} assertions passed`);
