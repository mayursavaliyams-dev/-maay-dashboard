#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e5opt-fetch.js — T222 E5 OPTIONS part, fetch (all calls through the shared counter, 16:00–08:00 IST only).
 * Reads data-s3/e5opt-plan.json (from e5opt-plan.js). One request per task: rollingoption 1-min, MONTH flag
 * (§4 = the nearest monthly), expiryCode task.code (1 = the nearest monthly of the task's month, 2 = the next
 * monthly, the re-centre target), ATM±2 (task.off), CE or PE (task.type). Resume-safe:
 * data-s3/e5opt/<SYM>/<TYPE>_<off>_<ym>_<code>.json.gz — a stored file is skipped. Foreground chunking:
 *   node backtest-s3/e5opt-fetch.js [--stop-at HH:MM]   (stop-at within the night; S3_STOP → resumes next run)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const S = require('./dhan-s3.js');
const { ID } = require('./fetch-options.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'data-s3', 'e5opt');
const PLAN = path.join(ROOT, 'data-s3', 'e5opt-plan.json');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const STOP_AT = opt('--stop-at', null);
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
    const r = await S.post('/v2/charts/rollingoption', {
      exchangeSegment: t.sym === 'SENSEX' ? 'BSE_FNO' : 'NSE_FNO', interval: '1', securityId: String(ID[t.sym]),
      instrument: 'OPTIDX', expiryFlag: 'MONTH', expiryCode: t.code, strike: label(t.off),
      drvOptionType: t.type === 'CE' ? 'CALL' : 'PUT',
      requiredData: ['open', 'high', 'low', 'close', 'iv', 'volume', 'oi', 'spot', 'strike'],
      fromDate: from, toDate: to,
    }, { key: `s3|e5opt|${t.sym}|${t.type}|${t.off}|${t.ym}|c${t.code}`, sym: t.sym });
    const sideOf = require('./fetch-options.js').sideOf;
    const z = r.ok ? sideOf(r.json, t.type) : null;
    if (!z) {
      st.failed++;
      console.log(`  ${t.sym} ${t.type} ${label(t.off)} ${t.ym} FAILED ${r.status} ${String(r.error).slice(0, 80)}`);
      if (r.status === 429 || r.rate || /805|RATE/i.test(String(r.error))) { await new Promise((w) => setTimeout(w, 60000)); continue; }
      continue;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', zlib.gzipSync(JSON.stringify({ ...t, fetchedAt: new Date().toISOString(), ...z })));
    fs.renameSync(file + '.tmp', file);
    if (z.bars) { st.ok++; st.bars += z.bars; } else st.empty++;
    if ((st.ok + st.empty) % 25 === 0) console.log(`  progress ${JSON.stringify(st)}`);
  }
  console.log('FINAL', JSON.stringify(st));
}

main().catch((e) => {
  if (e && (e.code === 'S3_STOP' || e.code === 'STOP')) { console.log('STOP:', e.message, '— resumes next run'); return; }
  console.error(e); process.exitCode = 1;
});
