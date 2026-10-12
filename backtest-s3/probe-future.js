#!/usr/bin/env node
'use strict';
/* backtest-s3/probe-future.js — does Dhan /v2/charts/intraday serve 1-min candles for an EXPIRED index future when
   asked by its NSE token (FinInstrmId from the UDiFF F&O bhavcopy)? One counted call per argument.
   node backtest-s3/probe-future.js <token> <from> <to> [<token> <from> <to> …] */
const S = require('./dhan-s3.js');
(async () => {
  S.init('probe');
  const a = process.argv.slice(2);
  for (let i = 0; i + 2 < a.length + 1 && a[i]; i += 3) {
    const [id, from, to] = a.slice(i, i + 3);
    const r = await S.post('/v2/charts/intraday', { securityId: id, exchangeSegment: 'NSE_FNO', instrument: 'FUTIDX', interval: '1', oi: true, fromDate: from, toDate: to }, { key: `s3|probe-fut|${id}|${from}` });
    const d = r.json && (r.json.data || r.json); const t = (d && d.timestamp) || [];
    console.log(JSON.stringify({ id, from, to, ok: r.ok, status: r.status, bars: t.length, first: t[0] ? new Date(t[0] * 1000).toISOString() : null, last: t.length ? new Date(t[t.length - 1] * 1000).toISOString() : null,
      sample: t.length ? { c: d.close[0], v: d.volume[0], oi: d.open_interest && d.open_interest[0] } : null, err: r.ok ? null : String(r.error).slice(0, 160) }));
  }
})().catch((e) => { console.error(e.message); process.exitCode = 1; });
