'use strict';
/** test/s3/e5opt.test.js — T222 E5 OPTIONS fetch planning (pure, offline, 0 Dhan calls). */
const assert = require('assert');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

const P = require('../../backtest-s3/e5opt-plan.js');

/* codesOf on a synthetic kind map: the month kind decides the codes (§4 nearest-monthly + last-days re-centre) */
{
  const g = (ym) => ({ '2024-03': 'weekly', '2024-04': 'monthly', '2024-05': 'monthly', '2024-06': 'weekly', '2024-07': 'weekly' }[ym] || null);
  ok(P.codesOf('2024-03', g).codes.join(',') === '1', 'WEEKLY month + next MONTHLY → code 1 only (the nearest monthly)');
  ok(P.codesOf('2024-04', g).codes.join(',') === '1,2', 'MONTHLY month + next MONTHLY → codes 1 + 2 (last-days re-centre)');
  ok(P.codesOf('2024-06', g).codes.join(',') === '1', 'WEEKLY + WEEKLY + MONTHLY → code 1 only (the list starts at the 2024-07 monthly)');
  const g2 = (ym) => ({ '2020-01': 'monthly', '2020-02': 'monthly' }[ym] || null);
  ok(P.codesOf('2019-12', g2).codes.join(',') === '1', 'pre-horizon month, next measured MONTHLY → code 1 (nearest monthly)');
  ok(P.codesOf('2020-01', g2).codes.join(',') === '1,2', 'both measured MONTHLY → codes 1 + 2');
  const g3 = (ym) => null;
  ok(P.codesOf('2024-03', g3).codes.length === 0, 'no measured kind of the month OR the next → UNFETCHABLE, no guessed code');
  ok(P.addYm('2024-12', 1) === '2025-01' && P.addYm('2025-01', 12) === '2026-01', 'addYm rolls years');
}

/* a trades.csv: NIFTY 2024-03 (weekly month, two trades) + FINNIFTY 2025-06 (monthly month) + a stock row (excluded) */
const csv = [
  'variant,group,sym,date,year,dir,sigM,entryM,entry,sl,tgt,R,slAtr,exitM,exit,why,rNet,trend,strength,vol,era,e21x',
  'E5-3m-15-21-ema9,index,NIFTY,2024-03-05,2024,1,0,0,0,0,0,0,0,0,0,sl,0,,,,,,',
  'E5-3m-15-21-ema9,index,NIFTY,2024-03-08,2024,1,0,0,0,0,0,0,0,0,0,sl,0,,,,,,',
  'E5-3m-15-21-ema9,index,FINNIFTY,2025-06-06,2025,1,0,0,0,0,0,0,0,0,0,sl,0,,,,,,',
  'E5-3m-15-21-ema9,stocks,RELIANCE,2025-06-06,2025,1,0,0,0,0,0,0,0,0,0,sl,0,,,,,,'
].join('\n');
/* the kind map the same months carry in the MEASURED L2 table (2024-03 NIFTY weekly; 2025-06/07 FINNIFTY monthly) */
const kinds = { NIFTY: { '2024-03': 'weekly', '2024-04': 'monthly' }, FINNIFTY: { '2025-06': 'monthly', '2025-07': 'monthly' } };
const p = P.plan(csv, kinds);
ok(p.units === 2, 'units: the stock row is excluded (Dhan has no rolling stock-option series)');
const nifty = p.tasks.filter((t) => t.sym === 'NIFTY' && t.ym === '2024-03');
const finn = p.tasks.filter((t) => t.sym === 'FINNIFTY' && t.ym === '2025-06');
ok(nifty.length === 10 && nifty.every((t) => t.fetchable && t.code === 1 && /WEEKLY month/.test(t.why)), 'weekly month: 10 tasks, code 1 only');
ok(finn.length === 20 && finn.every((t) => t.fetchable), 'monthly month + next monthly: 20 tasks (codes 1 + 2)');
ok(finn.filter((t) => t.code === 1).length === 10 && finn.filter((t) => t.code === 2).length === 10, 'the 20 = 10 code-1 + 10 code-2');
ok(p.totals.fetchable === 30 && p.totals.unfetchable === 0 && p.totals.units === 2, 'totals split fetchable / unfetchable');
ok(JSON.stringify(P.STRIKES) === '[-2,-1,0,1,2]', 'strike offsets ATM−2 … ATM+2');
ok(JSON.stringify(P.INDEX4) === '["NIFTY","BANKNIFTY","FINNIFTY","MIDCPNIFTY"]', 'index-only instruments per the frozen §4');
ok(P.EXP_FROM.NIFTY === '2020-07' && P.EXP_FROM.MIDCPNIFTY === '2021-12', 'EXP_FROM = the measured index option starts (never signal months before them)');

/* cached kinds map parity: the committed cache equals the committed lake helper's output (order-insensitive) —
   the cache is what a later fetch run reads, so the two sources must agree (0 Dhan, DuckDB read only) */
{
  const fs = require('fs'), path = require('path');
  const { execSync } = require('child_process');
  const ROOT = path.join(__dirname, '..', '..');
  const cache = path.join(ROOT, 'data-s3', 'e5opt-kinds.json');
  if (fs.existsSync(cache)) {
    const k1 = JSON.parse(fs.readFileSync(cache, 'utf8')).k;
    const k2 = JSON.parse(execSync(`python "${path.join(ROOT, 'backtest-s3', 'lake', 'monthly-kinds.py').replace(/\\/g, '/')}"`, { maxBuffer: 1 << 29, encoding: 'utf8' }).trim());
    const norm = (x) => { const o = {}; for (const s of Object.keys(x).sort()) { const d = {}; for (const kk of Object.keys(x[s]).sort()) d[kk] = x[s][kk]; o[s] = d; } return o; };
    ok(JSON.stringify(norm(k1)) === JSON.stringify(norm(k2)), 'cached e5opt-kinds.json == backtest-s3/lake/monthly-kinds.py output (lake source, not bhavcopy)');
    const spot = k1.NIFTY;
    ok(spot && spot['2024-03'] === 'weekly' && spot['2026-04'] === 'weekly' && spot['2026-12'] === 'monthly', 'spot: NIFTY 2024-03 + 2026-04 WEEKLY months, 2026-12 MONTHLY (weekly era measured 2019 → 2026-11)');
    const fspot = k1.FINNIFTY;
    ok(fspot && fspot['2025-06'] === 'monthly' && fspot['2024-12'] === 'monthly' && fspot['2024-11'] === 'weekly', 'spot: FINNIFTY all-monthly from 2024-12 (2024-11 still weekly)');
  } else {
    ok(true, 'no cached kinds map present — parity check skipped (kindsFromL2 builds it on demand)');
  }
}

/* the fetcher's 504/400 ladder (fetchMonth) — stubbed `ask`, offline, 0 Dhan calls */
(async () => {
  const FETCH = require('../../backtest-s3/e5opt-fetch.js');
  ok(typeof FETCH.sideOf === 'function' && typeof FETCH.pieces === 'function' && typeof FETCH.joinSides === 'function', 'e5opt-fetch shares the fetch-options 504 piece ladder (pieces/joinSides), not a re-implementation');
  let clock = 0;
  const okJ = (bars) => { const ts = Array.from({ length: bars }, () => ++clock); return { ok: true, status: 200, json: { data: { ce: { timestamp: ts } } } }; };
  const fail = (status) => ({ ok: false, status, error: 'stub' });

  /* 1: the whole month 200s → one file, no pieces */
  let calls = [];
  const m1 = await FETCH.fetchMonth(async (a, b) => { calls.push([a, b]); return okJ(5); }, 'CE', '2020-08-01', '2020-08-31');
  ok(m1.z && m1.z.bars === 5 && m1.split === null && calls.length === 1, 'ladder: 200 whole month → no split, 1 ask');

  /* 2: month 504s → 3-day pieces 200 (stitched), the first piece empty (0 bars) drops out */
  calls = [];
  let i = 0;
  const m2 = await FETCH.fetchMonth(async (a, b) => {
    i++; calls.push([a, b]);
    if (i === 1) return fail(504);
    if (a === '2020-08-01' && b === '2020-08-03') return okJ(0);  /* empty piece */
    return okJ(2);
  }, 'CE', '2020-08-01', '2020-08-31');
  ok(m2.z && m2.z.bars === 20 && m2.split && m2.split.length === 11, 'ladder: 504 month → 11 × 3-day pieces stitched, the empty piece contributes 0 bars');

  /* 3: month 400s ('bad values', MEASURED 2026-10-22: NIFTY 2021-04) → the SAME ladder, not a task failure */
  calls = [];
  i = 0;
  const m3 = await FETCH.fetchMonth(async (a, b) => {
    i++; calls.push([a, b]);
    if (i === 1) return fail(400);
    if (a === '2021-04-01' && b === '2021-04-03') return okJ(0);
    return okJ(2);
  }, 'CE', '2021-04-01', '2021-04-30');
  ok(m3.z && m3.z.bars === 18 && m3.split && m3.split.length === 10, 'ladder: 400 month → the same 3-day piece path (April = 10 pieces)');

  /* 4: a 400 that survives to single days → task fails, r.status = 400, z null (re-asked next run) */
  const m4 = await FETCH.fetchMonth(async () => fail(400), 'CE', '2021-04-01', '2021-04-03');
  ok(m4.z === null && m4.r.status === 400, 'ladder: 400 surviving to single days → task fails, next run re-asks (never guessed)');

  /* 5: a 404 (absent offer) does NOT enter the ladder → immediate task failure, 1 ask only */
  let asks = 0;
  const m5 = await FETCH.fetchMonth(async () => { asks++; return fail(404); }, 'CE', '2021-04-01', '2021-04-03');
  ok(m5.z === null && m5.r.status === 404 && asks === 1, 'ladder: 404 → no pieces, 1 ask total (unmeasured month)');
  console.log(`e5opt.test: ${n} passed`);
})();
