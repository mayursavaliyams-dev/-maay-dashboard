#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/probe-depth.js — S3 STEP 0: how far back does Dhan /v2/charts/rollingoption serve 1-minute
 * EXPIRED-option candles? (docs/184 measured underlying 1-min from mid-2017; rollingoption depth was only
 * ever fetched one year back, never measured.)
 *
 * One request per probe window: NIFTY, ATM CE, WEEK expiryCode 1, interval 1, one week. ~6 calls total.
 * Every call goes through tools/phase4-dhan.js (counted BEFORE it is sent in bt-data/phase4/calls/<day>-s3-probe.jsonl,
 * refuses inside the live window, never mints a token). Result → data-s3/probe-depth-<day>.json. Read only, no orders.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const D = require(path.join(ROOT, 'tools', 'phase4-dhan.js'));

const WINDOWS_ALL = [
  ...(process.argv[2] === 'deep' ? [['2019-10-14', '2019-10-18'], ['2018-10-08', '2018-10-12'], ['2017-10-09', '2017-10-13'], ['2024-10-14', '2024-10-18']] : []),
  ['2025-10-06', '2025-10-10'],   // known good (phase 4 cache) — control
  ['2024-10-07', '2024-10-11'],
  ['2023-10-09', '2023-10-13'],
  ['2022-10-10', '2022-10-14'],
  ['2021-10-11', '2021-10-15'],
  ['2020-10-12', '2020-10-16'],
];
const EDGE = [['2020-01-13', '2020-01-17'], ['2020-04-13', '2020-04-17'], ['2020-07-13', '2020-07-17']];
const WINDOWS = process.argv[2] === 'edge' ? EDGE : process.argv[2] === 'deep' ? WINDOWS_ALL.slice(0, 4) : WINDOWS_ALL;

async function main() {
  if (D.marketWindow()) { console.error('refused: inside the live bot window 08:55-15:35'); process.exitCode = 2; return; }
  D.init({ worker: 's3-probe', gapMs: 1500 });
  const out = [];
  for (const [from, to] of WINDOWS) {
    const body = { exchangeSegment: 'NSE_FNO', interval: '1', securityId: '13', instrument: 'OPTIDX', expiryFlag: 'WEEK', expiryCode: 1,
      strike: 'ATM', drvOptionType: 'CALL', requiredData: ['open', 'high', 'low', 'close', 'iv', 'volume', 'oi', 'spot', 'strike'], fromDate: from, toDate: to };
    let row = { from, to };
    try {
      const r = await D.post('/v2/charts/rollingoption', body, { key: `probe|NIFTY|${from}`, sym: 'NIFTY' });
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${r.error}`);
      const ce = (r.json && r.json.data && r.json.data.ce) || {};
      const t = (ce && ce.timestamp) || [];
      row = { ...row, ok: t.length > 0, bars: t.length, first: t.length ? new Date(t[0] * 1000).toISOString() : null,
        last: t.length ? new Date(t[t.length - 1] * 1000).toISOString() : null,
        sample: t.length ? { close: ce.close[0], strike: ce.strike && ce.strike[0], spot: ce.spot && ce.spot[0], iv: ce.iv && ce.iv[0], oi: ce.oi && ce.oi[0] } : null,
        ms: r.ms };
    } catch (e) { row = { ...row, ok: false, error: String(e && e.message || e).slice(0, 200) }; }
    console.log(JSON.stringify(row));
    out.push(row);
  }
  const dir = path.join(ROOT, 'data-s3'); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `probe-depth-${D.istDay()}${process.argv[2] ? '-' + process.argv[2] : ''}.json`);
  fs.writeFileSync(f, JSON.stringify({ at: new Date().toISOString(), endpoint: '/v2/charts/rollingoption', instrument: 'NIFTY ATM CE WEEK code 1, 1-min', calls: out.length, rows: out }, null, 1));
  console.log('wrote', f);
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
