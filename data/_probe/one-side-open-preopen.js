'use strict';
// read-only: NSE pre-open IEP (data/hypotheses/preopen/<day>.json) vs NSE daily-file open
const fs = require('fs'), path = require('path');
const C = require('../../tools/one-side-coverage');
const ROOT = path.join(__dirname, '..', '..');
for (const day of process.argv.slice(2)) {
  const el = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'fo-eligibility', day + '.json'), 'utf8')).symbols);
  const p = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'hypotheses', 'preopen', day + '.json'), 'utf8'));
  const iep = new Map(p.rows.map((r) => [String(r.sym).toUpperCase(), r]));
  const bhav = C.readBhav(path.join(ROOT, 'bt-data', 'bhav-equity'), day);
  let n = 0, t1 = 0, p1 = 0, miss = 0; const bad = [], d = [];
  for (const s of el) { const r = iep.get(s), b = bhav.rows.get(s); if (!r || !(r.iep > 0)) { miss++; continue; } if (!b || b.open == null) continue; n++;
    const x = Math.abs(r.iep - b.open); if (x <= 0.0501) t1++; else bad.push(s + ' ' + r.iep + ' vs ' + b.open + ' @' + String(r.lastUpdate).slice(12)); if (x / b.open <= 0.001) p1++; d.push(x / b.open * 100); }
  d.sort((a, b) => a - b);
  console.log(day, 'fetched', p.fetchedHms, 'rows', p.rows.length, '| listed with IEP', n, 'missing', miss, '| equal within 1 tick', t1, '| within 0.1%', p1, '| max diff %', d.length ? d[d.length - 1].toFixed(3) : '-');
  console.log('   not equal:', bad.slice(0, 8).join(' | '));
}
