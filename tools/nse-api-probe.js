#!/usr/bin/env node
/* One-shot read-only probe: which NSE endpoints answer from THIS machine right
   now? Prints HTTP status + latency only. 0 cookies written, 0 data saved.
   Usage: node tools/nse-api-probe.js */
const https = require('https');

function get(url, headers) {
  return new Promise((res) => {
    const u = new URL(url);
    const req = https.request({
      hostname: u.hostname, port: 443, path: u.pathname + u.search, method: 'GET',
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36', 'Accept': 'text/html,application/json', 'Accept-Language': 'en-US,en;q=0.9', ...headers },
      timeout: 25000,
    }, (r) => {
      let n = 0;
      r.on('data', (c) => { n += c.length; if (n > 400000) r.destroy(); });
      r.on('end', () => res({ code: r.statusCode, bytes: n, ms: Math.round(process.hrtime.bigint() ? 0 : 0) }));
      r.on('error', (e) => res({ code: 'ERR ' + e.code, bytes: 0 }));
    });
    req.on('timeout', () => { req.destroy(); res({ code: 'TIMEOUT', bytes: 0 }); });
    req.on('error', (e) => res({ code: 'ERR ' + e.code, bytes: 0 }));
    req.end();
  });
}

(async () => {
  const t0 = Date.now();
  const home = await get('https://www.nseindia.com/');
  console.log('home: ' + home.code + ' (' + home.bytes + ' bytes, ' + ((Date.now() - t0) / 1000).toFixed(1) + 's)');
  const t1 = Date.now();
  const api = await get('https://www.nseindia.com/api/corporate-board-meetings?index=equities&from_date=01-10-2024&to_date=31-10-2024');
  console.log('board-meetings API (no cookie): ' + api.code + ' (' + api.bytes + ' bytes, ' + ((Date.now() - t1) / 1000).toFixed(1) + 's)');
  const t2 = Date.now();
  const arch = await get('https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_20241001_F_0000.csv.zip');
  console.log('nsearchives F&O 2024-10-01: ' + arch.code + ' (' + arch.bytes + ' bytes, ' + ((Date.now() - t2) / 1000).toFixed(1) + 's)');
})();
