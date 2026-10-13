#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/probe-504.js — is a rollingoption 504 a window-size problem? (≤ 3 Dhan calls, counted, worker s3-probe504)
 * The night chain's 2025–2026 WEEK windows (one calendar month, 1-min, ATM±1) fail with 504 (166 tasks by 21:30
 * 2026-10-13, none recovered yet). This asks ONE failed task again as the full month, then as its two halves, and
 * writes status / bars / ms to data-s3/probe-504-<day>.json. It writes nothing into data-s3/ro1 (the chain's files).
 *   node backtest-s3/probe-504.js [--sym NIFTY --type CE --off 0 --from 2026-03-01 --to 2026-03-31] [--windows a:b,c:d]
 */
const fs = require('fs');
const path = require('path');
const S = require('./dhan-s3.js');
const FO = require('./fetch-options.js');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const label = (k) => (k === 0 ? 'ATM' : k > 0 ? `ATM+${k}` : `ATM${k}`);
const { halves } = FO;

async function main() {
  const t = { sym: opt('--sym', 'NIFTY'), type: opt('--type', 'CE'), off: Number(opt('--off', 0)), from: opt('--from', '2026-03-01'), to: opt('--to', '2026-03-31'), flag: opt('--flag', 'WEEK') };
  S.init('probe504');
  const rows = [];
  /* --windows a:b,c:d (23:3x follow-up) asks exactly those windows instead of the month + its halves */
  const W = opt('--windows', null) ? opt('--windows').split(',').map((x) => x.split(':')) : [[t.from, t.to], ...halves(t.from, t.to)];
  for (const [a, b] of W) {
    const body = { exchangeSegment: t.sym === 'SENSEX' ? 'BSE_FNO' : 'NSE_FNO', interval: '1', securityId: String(FO.ID[t.sym]), instrument: 'OPTIDX', expiryFlag: t.flag, expiryCode: 1,
      strike: label(t.off), drvOptionType: t.type === 'CE' ? 'CALL' : 'PUT', requiredData: ['open', 'high', 'low', 'close', 'iv', 'volume', 'oi', 'spot', 'strike'], fromDate: a, toDate: b };
    const t0 = Date.now();
    const r = await S.post('/v2/charts/rollingoption', body, { key: `s3|probe504|${t.sym}|${t.type}|${t.off}|${a}`, sym: t.sym });
    const d = r.ok && r.json && r.json.data && (t.type === 'CE' ? r.json.data.ce : r.json.data.pe);
    const row = { from: a, to: b, status: r.status, ok: !!r.ok, bars: d && d.timestamp ? d.timestamp.length : 0, ms: Date.now() - t0, error: r.ok ? null : String(r.error).slice(0, 80) };
    rows.push(row); console.log(JSON.stringify(row));
  }
  const day = new Date(Date.now() + 19800e3).toISOString().slice(0, 10);
  const out = path.join(__dirname, '..', 'data-s3', `probe-504-${day}.json`);
  const prev = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : [];
  prev.push({ at: new Date().toISOString(), task: t, rows });
  fs.writeFileSync(out, JSON.stringify(prev, null, 1));
  console.log('wrote', out);
}
if (require.main === module) main().catch((e) => {
  if (e && (e.code === 'S3_STOP' || e.code === 'STOP')) { console.log('STOP:', e.message); return; }
  console.error(e); process.exitCode = 1;
});
