#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e5opt-fetch.js — T222 E5 OPTIONS part, fetch (all calls through the shared counter, 16:00–08:00 IST only).
 * Reads data-s3/e5opt-plan.json (from e5opt-plan.js). One request per task: rollingoption 1-min, MONTH flag
 * (§4 = the nearest monthly), expiryCode task.code (1 = the nearest monthly of the task's month, 2 = the next
 * monthly, the re-centre target), ATM±2 (task.off), CE or PE (task.type). Resume-safe:
 * data-s3/e5opt/<SYM>/<TYPE>_<off>_<ym>_<code>.json.gz — a stored file is skipped. Foreground chunking:
 *   node backtest-s3/e5opt-fetch.js [--stop-at HH:MM] [--limit N]   (stop-at within the night; S3_STOP → resumes next run)
 * 16:00–08:00 IST only, ≤ 20,000 S3 calls per IST day (owner 2026-10-13), every call through the shared
 * counter data/api-calls/<IST day>.json (refusal → S3_STOP, never retried around). A month window that 504s
 * (Dhan's 30 s gateway timeout, MEASURED 2026-10-13 and again 2026-10-22) is re-asked in 3-calendar-day
 * pieces, then single days — the same ladder as fetch-options.js; the stitched answer stores one file.
 * 400s are expected on months before the series existed (MEASURED 2026-10-22: NIFTY PE 2020-11 'bad values')
 * — a failed task writes no file and is re-asked at the next run, 1 call each; the sim marks those unmeasured.
 * MEASURED 2026-10-22 17:5x: the 400s are NOT confined to pre-series months — NIFTY 2021-04/2021-06 and
 * BANKNIFTY 2021-09/2022-06/2024-06 answered 400 'bad values' on the whole month while 2020 months 200.
 * A 400 is treated like a 504: re-asked in 3-day pieces, then single days (an empty piece = 0 bars, dropped
 * from the stitch); only a 400 that survives all 31 single-day re-asks fails the task (re-asked next run,
 * the sim marks it unmeasured). A 200 with 0 bars = the month is empty and is stored (resume-safe, no
 * re-ask). Whole-month answers carry ~45,000 1-min bars (22 MB JSON) → they 504 through Dhan's gateway and
 * the ladder is their normal path (MEASURED 2026-10-22: NIFTY 2020-08 ATM+2 month 504 → 10×3-day pieces OK,
 * 7,875 bars stitched).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const S = require('./dhan-s3.js');
const { ID, pieces, sideOf, joinSides } = require('./fetch-options.js');

const ROOT = path.join(__dirname, '..');
/* OUT / PLAN read the env override first: the stubbed main() check in test/s3/e5opt.test.js §6 points them at a
   scratch dir so a clean run stores its files OUTSIDE the resume-safe data-s3/e5opt (production paths unchanged
   when the env vars are absent). */
const OUT = process.env.S3_E5OPT_OUT || path.join(ROOT, 'data-s3', 'e5opt');
const PLAN = process.env.S3_E5OPT_PLAN || path.join(ROOT, 'data-s3', 'e5opt-plan.json');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const STOP_AT = opt('--stop-at', null);
/* LIMIT reads the env override first (the stubbed test sets S3_E5OPT_LIMIT per run; production uses the flag).
   0 = no limit: stop-at / S3_STOP / end of plan govern. */
const LIMIT = Number(process.env.S3_E5OPT_LIMIT || opt('--limit', 0));
const label = (k) => (k === 0 ? 'ATM' : k > 0 ? `ATM+${k}` : `ATM${k}`);
const fileOf = (t) => path.join(OUT, t.sym, `${t.type}_${t.off}_${t.ym}_c${t.code}.json.gz`);

/**
 * One task's answer, pure w.r.t. the network (the caller passes `ask`, a stub in the test):
 * the whole month first; on a 504 (Dhan's 30 s gateway timeout) or a 400 ('bad values' on the month
 * window) the SAME ladder runs — 3-calendar-day pieces, a failing piece → single days; a piece that
 * answers 200 with 0 bars is empty and is dropped from the stitch (0 bars). Returns
 * { z, split, r }: z = the stitched side (null when the task failed), split = the pieces used,
 * r = the last failing answer (so the caller can log its status).
 */
async function fetchMonth(ask, type, from, to) {
  const r0 = await ask(from, to);
  if (r0.ok) return { z: sideOf(r0.json, type), split: null, r: r0 };
  if ((r0.status !== 504 && r0.status !== 400) || pieces(from, to, 3).length <= 1) return { z: null, split: null, r: r0 };
  const parts = [], used = [];
  for (const [a, b] of pieces(from, to, 3)) {
    const p = await ask(a, b);
    if (p.ok) { parts.push(sideOf(p.json, type)); used.push([a, b]); continue; }
    if ((p.status !== 504 && p.status !== 400) || a === b) return { z: null, split: null, r: p };
    for (const [c] of pieces(a, b, 1)) {
      const q = await ask(c, c);
      if (!q.ok) return { z: null, split: null, r: q };
      parts.push(sideOf(q.json, type)); used.push([c, c]);
    }
  }
  return { z: parts.reduce((x, y) => joinSides(x, y)), split: used, r: r0 };
}

/**
 * @param {object} [o] — test seams only (production callers pass nothing): o.S / o.fs / o.path / o.fsx
 *   point the door, the resume-safe existence check and the LIMIT marker at stubs (test/s3/e5opt.test.js §6,
 *   0 Dhan calls). o.limitOverrides the module LIMIT for one run. */
async function main(o = {}) {
  const Sx = o.S || S;
  const fsx = o.fsx || fs;
  const pathx = o.pathx || path;
  const p = JSON.parse(fs.readFileSync(PLAN, 'utf8'));
  if (!o.S) S.init('e5opt'); // production path: the real Dhan door (shared counter gate, 16:00–08:00 window, ledger)
  let st = { tasks: 0, skipped: 0, ok: 0, empty: 0, failed: 0, unfetchable: 0, bars: 0, sent: 0 };
  const LIMITRUN = o.limitOverrides || LIMIT;
  for (const t of p.tasks) {
    if (!t.fetchable) { st.unfetchable++; continue; }
    st.tasks++;
    const file = o.fileOf ? o.fileOf(t) : fileOf(t);
    if (fsx.existsSync(file)) { st.skipped++; continue; }
    if (Sx.pastStopAt(STOP_AT)) { st.stoppedAt = STOP_AT; console.log(`STOP-AT ${STOP_AT} IST — resumes from stored files next run`); break; }
    if (LIMITRUN && st.sent >= LIMITRUN) { st.stoppedAt = `LIMIT ${LIMITRUN}`; console.log(`LIMIT ${LIMITRUN} sent — resumes next run (failed tasks re-asked)`); break; }
    const from = t.ym + '-01', to = t.ym + '-31';
    /* count = SENDS through the Dhan door, NOT settled tasks: a 504/400 ladder inside one task can send a
       dozen requests, and a chunk cut off mid-ladder must resume at the next non-stored task (MEASURED
       2026-10-23 — the first draft incremented sent only after fetchMonth returned, so the LIMIT break above
       looked at a stale count. The stubbed main() check in test/s3/e5opt.test.js §6 pins the behaviour.) */
    let sentThisTask = 0;
    /* the send door goes through Sx (o.S in the test): the LIMIT marker and the per-send count are the
       only difference; a mid-ladder cut stores no file → the next run re-asks the whole task (frozen rule) */
    const ask = async (a, b) => { sentThisTask++; st.sent++; if (LIMITRUN && st.sent >= LIMITRUN) { st.stoppedAt = `LIMIT ${LIMITRUN}`; return { ok: false, status: 999, error: 'LIMIT' }; } return Sx.post('/v2/charts/rollingoption', {
      exchangeSegment: t.sym === 'SENSEX' ? 'BSE_FNO' : 'NSE_FNO', interval: '1', securityId: String(ID[t.sym]),
      instrument: 'OPTIDX', expiryFlag: 'MONTH', expiryCode: t.code, strike: label(t.off),
      drvOptionType: t.type === 'CE' ? 'CALL' : 'PUT',
      requiredData: ['open', 'high', 'low', 'close', 'iv', 'volume', 'oi', 'spot', 'strike'],
      fromDate: a, toDate: b,
    }, { key: `s3|e5opt|${t.sym}|${t.type}|${t.off}|${t.ym}|c${t.code}|${a}`, sym: t.sym }); };
    /* 504 = Dhan's 30 s gateway timeout on a whole month (MEASURED 2026-10-13; MEASURED again 2026-10-22: NIFTY
       CE ATM+2 2020-07 month 504 while its neighbouring 2020-08 months 200 in ~40 s → Dhan's time varies by
       month). 400 'bad values' = the month window itself is rejected (MEASURED 2026-10-22 17:5x: NIFTY 2021-04
       and BANKNIFTY 2024-06 400 on the whole month while their neighbours 200). Either way the SAME ladder
       runs (fetchMonth, tested with a stubbed ask): 3-calendar-day pieces, a failing piece → single days; a
       piece that answers 200 with 0 bars is empty and is dropped from the stitch (0 bars). */
    const { z, split, r } = await fetchMonth(ask, t.type, from, to);
    if (LIMITRUN && st.stoppedAt === `LIMIT ${LIMITRUN}` && !z) { console.log(`  LIMIT ${LIMITRUN} reached mid-ladder on ${t.sym} ${t.type} ${label(t.off)} ${t.ym} — no file stored, resumes at the next non-stored task`); break; }
    if (!z) {
      st.failed++;
      console.log(`  ${t.sym} ${t.type} ${label(t.off)} ${t.ym} FAILED ${r.status} ${String(r.error).slice(0, 80)}`);
      if (r.status === 429 || r.rate || /805|RATE/i.test(String(r.error))) { await new Promise((w) => setTimeout(w, 60000)); continue; }
      continue;
    }
    if (split) { st.split = (st.split || 0) + 1; console.log(`  ${t.sym} ${t.type} ${label(t.off)} ${t.ym} 504 → ${split.length} pieces OK, ${z.bars} bars`); }
    fsx.mkdirSync(pathx.dirname(file), { recursive: true });
    fsx.writeFileSync(file + '.tmp', zlib.gzipSync(JSON.stringify({ ...t, fetchedAt: new Date().toISOString(), ...(split ? { split } : {}), ...z })));
    fsx.renameSync(file + '.tmp', file);
    if (z.bars) { st.ok++; st.bars += z.bars; } else st.empty++;
    /* st.sent (incremented per send inside ask) is the number the shared counter ledger holds; the resume
       point is the next NON-FAILED task (a failed task writes no file, so it is re-asked at the next run —
       400s are expected on absent months, they cost 1 call each). st.sentThisTask is for the FINAL line. */
    st.sentThisTask = sentThisTask;
    if (LIMITRUN && st.sent >= LIMITRUN && !st.stoppedAt) { st.stoppedAt = `LIMIT ${LIMITRUN}`; console.log(`LIMIT ${LIMITRUN} sent — resumes next run (failed tasks re-asked)`); break; }
    if ((st.ok + st.empty) % 25 === 0) console.log(`  progress ${JSON.stringify(st)}`);
  }
  console.log('FINAL', JSON.stringify(st));
  return st;
}

if (require.main === module) main().catch((e) => {
  if (e && (e.code === 'S3_STOP' || e.code === 'STOP')) { console.log('STOP:', e.message, '— resumes next run'); return; }
  console.error(e); process.exitCode = 1;
});

module.exports = { sideOf, pieces, joinSides, fetchMonth, main };   // the 504/400 ladder helpers + main() (used by the test, 0 Dhan calls — main() is never auto-run on require: guarded by require.main)
