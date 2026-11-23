'use strict';
// NSE corporate announcements (official, time-stamped) → <outDir>/<YYYY-MM-DD>.jsonl  {sym,t,title,source:'NSE'}
// node fetch-nse-news.js YYYY-MM-DD YYYY-MM-DD <outDir>
// NSE needs browser-like headers + cookies from the home page; works from a home/office connection,
// usually blocked (403) from cloud servers. UNTESTED from Claude's server for that reason — run on the PC.
const fs = require('fs'), path = require('path'), https = require('https');
const [from, to, out] = process.argv.slice(2);
if (!from || !to || !out) { console.error('usage: fetch-nse-news.js FROM TO OUTDIR'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
let cookie = '';
const H = () => ({ 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
  Accept: 'application/json,text/plain,*/*', 'Accept-Language': 'en-US,en;q=0.9', Referer: 'https://www.nseindia.com/companies-listing/corporate-filings-announcements', Cookie: cookie });
const get = url => new Promise(res => https.get(url, { headers: H() }, r => {
  const sc = r.headers['set-cookie']; if (sc) cookie = [...new Set([...cookie.split('; ').filter(Boolean), ...sc.map(c => c.split(';')[0])])].join('; ');
  const b = []; r.on('data', c => b.push(c)); r.on('end', () => res({ code: r.statusCode, body: Buffer.concat(b).toString('utf8') }));
}).on('error', e => res({ code: 0, body: e.message })));
const ddmmyyyy = d => d.slice(8, 10) + '-' + d.slice(5, 7) + '-' + d.slice(0, 4);
const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
function toMs(x) { // "18-Nov-2026 10:15:32" (IST) or "2026-11-18 10:15:32"
  let m = /^(\d{2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2})/.exec(x || '');
  if (m) return Date.UTC(+m[3], MON[m[2]], +m[1], +m[4], +m[5], +m[6]) - 19800000;
  m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(x || '');
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - 19800000 : null;
}
(async () => {
  await get('https://www.nseindia.com/');
  await get('https://www.nseindia.com/companies-listing/corporate-filings-announcements');
  const sum = { days: 0, items: 0, failed: [] };
  for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.toISOString().slice(0, 10);
    const url = `https://www.nseindia.com/api/corporate-announcements?index=equities&from_date=${ddmmyyyy(day)}&to_date=${ddmmyyyy(day)}`;
    let r = await get(url);
    if (r.code === 401 || r.code === 403) { await get('https://www.nseindia.com/'); r = await get(url); }
    if (r.code !== 200) { sum.failed.push(day + ':' + r.code); continue; }
    let arr; try { arr = JSON.parse(r.body); } catch { sum.failed.push(day + ':json'); continue; }
    if (!Array.isArray(arr)) arr = arr.data || [];
    const lines = arr.map(a => ({ sym: a.symbol, t: toMs(a.sort_date || a.an_dt || a.exchdisstime), title: [a.desc, a.attchmntText].filter(Boolean).join(' — ').slice(0, 300), source: 'NSE', file: a.attchmntFile || null }))
      .filter(x => x.sym && Number.isFinite(x.t));
    fs.writeFileSync(path.join(out, day + '.jsonl'), lines.map(x => JSON.stringify(x)).join('\n') + (lines.length ? '\n' : ''));
    sum.days++; sum.items += lines.length;
    await new Promise(z => setTimeout(z, 1200));
  }
  console.log(JSON.stringify(sum));
})();
