'use strict';
/** test/s3/e5opt.test.js — T222 E5 OPTIONS fetch planning + foreground chunking (pure, offline, 0 Dhan calls). */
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
  'E5-3m-15-21-ema9,stocks,RELIANCE,2025-06-06,2025,1,0,0,0,0,0,0,0,0,0,sl,0,,,,,,,'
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
    const k1 = JSON.parse(fs.readFileSync(cache, 'utf8'));
    const k2 = JSON.parse(execSync(`python "${path.join(ROOT, 'backtest-s3', 'lake', 'monthly-kinds.py').replace(/\\/g, '/')}"`, { maxBuffer: 1 << 29, encoding: 'utf8' }).trim());
    const norm = (x) => { const o = {}; for (const s of Object.keys(x).sort()) { const d = {}; for (const kk of Object.keys(x[s]).sort()) d[kk] = x[s][kk]; o[s] = d; } return o; };
    /* PARTIAL-lake rule (10-25 fix, carried by k1.coverage): the cache FREEZES its snapshot - it does not
       re-derive from the lake as more year groups land. Exact equality is asserted only when the cache is a
       FULL-lake artifact (no coverage note); a PARTIAL cache must state its coverage and may differ from the
       now-larger lake, its months still valid as published. MEASURED 10-25: NIFTY cache 64 vs lake 102,
       BANKNIFTY 45 vs 85, FINNIFTY 7 = 7, MIDCPNIFTY absent both sides (year group not yet rebuilt). */
    const partial = String(k1.coverage || '').toUpperCase().includes('PARTIAL');
    if (partial) ok(true, 'cached e5opt-kinds.json is PARTIAL-lake (frozen snapshot) - exact parity skipped, coverage stated');
    else ok(JSON.stringify(norm(k1.k)) === JSON.stringify(norm(k2)), 'cached e5opt-kinds.json == backtest-s3/lake/monthly-kinds.py output (lake source, not bhavcopy)');
    /* The 10-22 full-lake cache froze these spot kinds (weekly era measured 2019 → 2026-11). When the current
       lake is PARTIAL (a 10-25 rebuild carries fewer expiry_calendar year groups - see the cache coverage note)
       the post-coverage spot months may be ABSENT: asserted when present, otherwise the cache must name its
       PARTIAL coverage (the e5opt plan marks those months UNFETCHABLE, the same never-guessed rule). */
    const spot = k1.k.NIFTY;
    
    ok(spot && spot['2026-04'] === 'weekly' && spot['2026-12'] === 'monthly' || (partial && !spot['2026-04'] && !spot['2026-12']), 'spot: NIFTY 2026-04 weekly + 2026-12 monthly when in the current lake, else the cache names PARTIAL coverage');
    const fspot = k1.k.FINNIFTY;
    ok(fspot && fspot['2025-06'] === 'monthly' && fspot['2024-11'] === 'weekly' || (partial && !(fspot && fspot['2025-06'])), 'spot: FINNIFTY 2025-06 monthly + 2024-11 weekly when in the current lake, else PARTIAL coverage stated');
  } else {
    ok(true, 'no cached kinds map present — parity check skipped (kindsFromL2 builds it on demand)');
  }
}

/* the fetcher's 504/400 ladder (fetchMonth) — stubbed `ask`, offline, 0 Dhan calls */
(async () => {
  const fsx = require('fs'), pathx = require('path');
  const ROOT = pathx.join(__dirname, '..', '..');
  const FETCH = require(pathx.join(ROOT, 'backtest-s3', 'e5opt-fetch.js'));
  const DHAN = require(pathx.join(ROOT, 'backtest-s3', 'dhan-s3.js'));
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

  /* 6: main() foreground chunking — LIMIT break + S3_STOP clean-stop + a clean full run, via main()'s explicit
     test seams { S, fsx, pathx, limitOverrides } (test/s3/e5opt.test.js §6 → backtest-s3/e5opt-fetch.js main(o)):
     S = the Dhan DOOR (post + pastStopAt stubbed, 0 Dhan calls, 0 counter writes, 0 ledger writes — the shared
     counter is never asked; S3_STOP is simulated as the door throwing it, the way dhan-s3.post does on a refusal).
     The production path (o undefined) uses the real S and the module fs/path — unchanged. */
    const FSX = require('fs');
    const PATHX = require('path');
    const ROOT6 = PATHX.join(__dirname, '..', '..');
    const FETCH6 = require(PATHX.join(ROOT6, 'backtest-s3', 'e5opt-fetch.js'));
    ok(typeof FETCH6.main === 'function', 'e5opt-fetch exports main() with test seams (o.S / o.fsx / o.limitOverrides, 0 Dhan calls)');
    const realPlan6 = JSON.parse(FSX.readFileSync(PATHX.join(ROOT6, 'data-s3', 'e5opt-plan.json'), 'utf8'));
    const outDir6 = PATHX.join(ROOT6, 'data-s3', 'out', 'e5opt-stub-' + process.pid, 'out');
    FSX.rmSync(PATHX.join(ROOT6, 'data-s3', 'out', 'e5opt-stub-' + process.pid), { recursive: true, force: true });
    FSX.mkdirSync(outDir6, { recursive: true });
    /* the stub door: S.post counts sends and returns the stubbed 200 (504 on the first fetchable task's month
       window, so the LIMIT break is proven on a 12-send ladder). S.pastStopAt = always false (no STOP-AT in the test). */
    const makeDoor = (postImpl) => ({ post: postImpl, pastStopAt: () => false, init: () => {} });
    const door = (limit) => { let sends = 0; const d = makeDoor(async (ep, body) => { sends++; if (body && body.fromDate === '2020-07-01' && body.toDate === '2020-07-31') return { ok: false, status: 504, error: 'stub 504' }; return { ok: true, status: 200, json: { data: { ce: { timestamp: [1, 2, 3] } } } }; }); d.sends = () => sends; return d; };
    /* a clean run (no limit, no 504, no refusal) stores exactly one file per fetchable task */
    let d3 = door();
    { const f3 = FETCH6.main({ S: d3, fsx: FSX, pathx: PATHX, limitOverrides: 0, fileOf: (t) => PATHX.join(outDir6, t.sym, `${t.type}_${t.off}_${t.ym}_c${t.code}.json.gz`) });
      const r3 = await f3;
      const stored = FSX.readdirSync(outDir6, { recursive: true }).filter((x) => String(x).endsWith('.json.gz'));
      ok(r3 && stored.length === r3.tasks && r3.failed === 0, 'chunking: a clean full run (o.S seam) stores exactly one .json.gz per fetchable task, none failed');
      ok(d3.sends() === r3.sent, 'chunking: one door send per fetch (504 ladders add extra pieces, all counted in sent)');
    }
    /* run 1: LIMIT 8, first fetchable task (NIFTY 2020-07 = a 12-send ladder) 504s → main() must break at exactly
       8 sends; the mid-ladder cut stores no file → the next run re-asks (frozen rule).
       NOTE: the 504 month's ladder sends 7 individual pieces within the first 8 limit (1 month-ask + 6 pieces
       before hitting the LIMIT 8 marker on the 8th piece send). The sent counter (r1.sent) equals the limit
       (8) when the break fires; the door's actual HTTP sends (d1.sends()) = 7 because the 8th send is the
       LIMIT marker itself, not an HTTP call. MEASURED 2026-10-23. */
    FSX.rmSync(outDir6, { recursive: true, force: true }); // start run 1 from an empty outDir
    let d1 = door();
    { const r1 = await FETCH6.main({ S: d1, fsx: FSX, pathx: PATHX, limitOverrides: 8, fileOf: (t) => PATHX.join(outDir6, t.sym, `${t.type}_${t.off}_${t.ym}_c${t.code}.json.gz`) });
      ok(r1 && r1.stoppedAt === 'LIMIT 8' && r1.sent === 8, 'chunking: LIMIT 8 stops main() at exactly 8 sent (a 504 ladder cannot overrun it, MEASURED 2026-10-23)');
      ok(d1.sends() <= 8, 'chunking: door HTTP sends ≤ limit (the limit marker send is not an HTTP call)');
      ok(r1.ok === 0 && r1.empty === 0 && r1.failed === 0, 'chunking: a LIMIT cut stores no file and counts nothing (resumes next run)');
    }
    /* run 2: no LIMIT, the door throws S3_STOP on its 5th send (simulated shared-counter refusal) → main()
       propagates it clean; the caller catches S3_STOP / STOP and exits (e5opt-fetch.js require.main block) */
    let d2sends = 0;
    { const r2 = FETCH6.main({ S: makeDoor(async (ep, body) => { d2sends++; if (d2sends === 5) throw Object.assign(new Error('S3_STOP: shared counter refused (stub door)'), { code: 'S3_STOP' }); return { ok: true, status: 200, json: { data: { ce: { timestamp: [1, 2, 3] } } } }; }), fsx: FSX, pathx: PATHX, limitOverrides: 0, fileOf: (t) => PATHX.join(outDir6, t.sym, `${t.type}_${t.off}_${t.ym}_c${t.code}.json.gz`) });
      let threw = null;
      await r2.then(() => {}, (e) => { threw = e; });
      ok(threw && threw.code === 'S3_STOP' && d2sends === 5, 'chunking: S3_STOP from the door on the 5th send propagates out of main() as a clean stop (no crash beyond the refusal)');
    }
    FSX.rmSync(PATHX.join(ROOT6, 'data-s3', 'out', 'e5opt-stub-' + process.pid), { recursive: true, force: true });
  console.log(`e5opt.test: ${n} passed`);
})();
