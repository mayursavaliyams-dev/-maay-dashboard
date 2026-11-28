'use strict';
// Download NSE F&O bhavcopy (UDiFF) for a date range — public file, no login, no API key.
// node fetch-bhav.js YYYY-MM-DD YYYY-MM-DD <outDir>    (weekends skipped; 404 = holiday, skipped)
const fs = require('fs'), path = require('path'), https = require('https');
const [from, to, out] = process.argv.slice(2);
if (!from || !to || !out) { console.error('usage: fetch-bhav.js FROM TO OUTDIR'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
const get = url => new Promise(res => https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' } }, r => {
  const b = []; r.on('data', c => b.push(c)); r.on('end', () => res({ code: r.statusCode, body: Buffer.concat(b) }));
}).on('error', e => res({ code: 0, err: e.message })));
(async () => {
  const sum = { saved: 0, skipped: 0, holiday: 0, failed: [] };
  for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
    const w = d.getUTCDay(); if (w === 0 || w === 6) continue;
    const k = d.toISOString().slice(0, 10).replace(/-/g, ''); const name = `BhavCopy_NSE_FO_0_0_0_${k}_F_0000.csv.zip`;
    const f = path.join(out, name); if (fs.existsSync(f) && fs.statSync(f).size > 1000) { sum.skipped++; continue; }
    const r = await get('https://nsearchives.nseindia.com/content/fo/' + name);
    if (r.code === 200 && r.body.length > 1000) { fs.writeFileSync(f, r.body); sum.saved++; }
    else if (r.code === 404) sum.holiday++; else sum.failed.push(k + ':' + (r.code || r.err));
    await new Promise(z => setTimeout(z, 400));
  }
  console.log(JSON.stringify(sum));
})();
