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
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const S = require('./dhan-s3.js');
const { ID, pieces, sideOf, joinSides } = require('./fetch-options.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'data-s3', 'e5opt');
const PLAN = path.join(ROOT, 'data-s3', 'e5opt-plan.json');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const STOP_AT = opt('--stop-at', null);
const LIMIT = Number(opt('--limit', 0));   /* 0 = no limit: stop-at / S3_STOP / end of plan govern */
const label = (k) => (k === 0 ? 'ATM' : k > 0 ? `ATM+${k}` : `ATM${k}`);
const fileOf = (t) => path.join(OUT, t.sym, `${t.type}_${t.off}_${t.ym}_c${t.code}.json.gz`);

async function main() {
  const p = JSON.parse(fs.readFileSync(PLAN, 'utf8'));
  S.init('e5opt');
  let st = { tasks: 0, skipped: 0, ok: 0, empty: 0, failed: 0, unfetchable: 0, bars: 0 };
  for (const t of p.tasks) {
    if (!t.fetchable) { st.unfetchable++; continue; }
    st.tasks++;
    const file = fileOf(t);
    if (fs.existsSync(file)) { st.skipped++; continue; }
    if (S.pastStopAt(STOP_AT)) { st.stoppedAt = STOP_AT; console.log(`STOP-AT ${STOP_AT} IST — resumes from stored files next run`); break; }
    const from = t.ym + '-01', to = t.ym + '-31';
    const ask = (a, b) => S.post('/v2/charts/rollingoption', {
      exchangeSegment: t.sym === 'SENSEX' ? 'BSE_FNO' : 'NSE_FNO', interval: '1', securityId: String(ID[t.sym]),
      instrument: 'OPTIDX', expiryFlag: 'MONTH', expiryCode: t.code, strike: label(t.off),
      drvOptionType: t.type === 'CE' ? 'CALL' : 'PUT',
      requiredData: ['open', 'high', 'low', 'close', 'iv', 'volume', 'oi', 'spot', 'strike'],
      fromDate: a, toDate: b,
    }, { key: `s3|e5opt|${t.sym}|${t.type}|${t.off}|${t.ym}|c${t.code}|${a}`, sym: t.sym });
    /* 504 = Dhan's 30 s gateway timeout on a whole month (MEASURED 2026-10-13; MEASURED again 2026-10-22: NIFTY
       CE ATM+2 2020-07 month 504 while its neighbouring 2020-08 months 200 in ~40 s → Dhan's time varies by month).
       Same ladder as fetch-options.js: 3-calendar-day pieces, a piece that still 504s → single days. */
    let r = await ask(from, to), z = null, split = null;
    if (!r.ok && r.status === 504 && pieces(from, to, 3).length > 1) {
      const parts = [], used = [];
      for (const [a, b] of pieces(from, to, 3)) {
        const p = await ask(a, b);
        if (p.ok) { parts.push(sideOf(p.json, t.type)); used.push([a, b]); continue; }
        if (p.status !== 504 || a === b) { r = p; used.length = 0; break; }
        let bad = null;
        for (const [c] of pieces(a, b, 1)) { const q = await ask(c, c); if (!q.ok) { bad = q; break; } parts.push(sideOf(q.json, t.type)); used.push([c, c]); }
        if (bad) { r = bad; used.length = 0; break; }
      }
      if (used.length) { z = parts.reduce((x, y) => joinSides(x, y)); split = used; }
    } else if (r.ok) z = sideOf(r.json, t.type);
    if (!z) {
      st.failed++;
      console.log(`  ${t.sym} ${t.type} ${label(t.off)} ${t.ym} FAILED ${r.status} ${String(r.error).slice(0, 80)}`);
      if (r.status === 429 || r.rate || /805|RATE/i.test(String(r.error))) { await new Promise((w) => setTimeout(w, 60000)); continue; }
      continue;
    }
    if (split) { st.split = (st.split || 0) + 1; console.log(`  ${t.sym} ${t.type} ${label(t.off)} ${t.ym} 504 → ${split.length} pieces OK, ${z.bars} bars`); }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', zlib.gzipSync(JSON.stringify({ ...t, fetchedAt: new Date().toISOString(), ...(split ? { split } : {}), ...z })));
    fs.renameSync(file + '.tmp', file);
    if (z.bars) { st.ok++; st.bars += z.bars; } else st.empty++;
    /* counted = every request SENT this chunk (ok + 504 pieces + empty + failed) — that is what the shared
       counter ledger holds; the resume point is the next NON-FAILED task (a failed task writes no file, so a
       failed task is re-asked at the next run — 400s are expected on absent months, they cost 1 call each) */
    st.sent = st.ok + st.empty + st.failed;
    if (LIMIT) { if (st.sent >= LIMIT) { st.stoppedAt = `LIMIT ${LIMIT}`; console.log(`LIMIT ${LIMIT} sent — resumes next run (failed tasks re-asked)`); break; } }
    if ((st.ok + st.empty) % 25 === 0) console.log(`  progress ${JSON.stringify(st)}`);
  }
  console.log('FINAL', JSON.stringify(st));
}

if (require.main === module) main().catch((e) => {
  if (e && (e.code === 'S3_STOP' || e.code === 'STOP')) { console.log('STOP:', e.message, '— resumes next run'); return; }
  console.error(e); process.exitCode = 1;
});

module.exports = { sideOf, pieces, joinSides };   // the 504 ladder helpers (used by the test, 0 Dhan calls)
