'use strict';
// read-only: which rule on the tick archive reproduces the NSE official open?  node ... <day>
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const C = require('../../tools/one-side-coverage');
const ROOT = path.join(__dirname, '..', '..'), day = process.argv[2];
const el = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'fo-eligibility', day + '.json'), 'utf8')).symbols);
const map = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'dhan', 'instrument-map.json'), 'utf8')).map;
const idToSym = new Map(el.map((s) => [String(map[s].equity.securityId), s]));
const bhav = C.readBhav(path.join(ROOT, 'bt-data', 'bhav-equity'), day);
const at = (hm) => Date.parse(day + 'T' + hm + ':00+05:30');
const rules = {
  'first r>=09:15': (r) => r.r >= at('09:15'),
  'first vol>0 any time': (r) => r.vol > 0,
  'first vol>0, r>=09:07': (r) => r.vol > 0 && r.r >= at('09:07'),
  'first vol>0, r>=09:15': (r) => r.vol > 0 && r.r >= at('09:15'),
  'first ltq>0 & vol>0, r>=09:15:01': (r) => r.vol > 0 && r.ltq > 0 && r.r >= at('09:15') + 1000,
};
const first = {}; for (const k of Object.keys(rules)) first[k] = new Map();
const seenVol = new Map(), rise = new Map();
for (const f of ['NSE_EQ-08.jsonl.gz', 'NSE_EQ-09.jsonl.gz']) {
  const p = path.join(ROOT, 'data', 'ticks', day, f); if (!fs.existsSync(p)) continue;
  for (const line of zlib.gunzipSync(fs.readFileSync(p)).toString('utf8').split('\n')) {
    if (!line) continue; let r; try { r = JSON.parse(line); } catch (_) { continue; }
    const s = idToSym.get(String(r.id)); if (!s || !(r.ltp > 0)) continue;
    for (const [k, fn] of Object.entries(rules)) if (!first[k].has(s) && fn(r)) first[k].set(s, r);
    // first tick on which cumulative volume ROSE after 09:15 (a real trade in the continuous session)
    if (r.vol != null) { const pv = seenVol.get(s); if (pv != null && r.vol > pv && r.r >= at('09:15') && !rise.has(s)) rise.set(s, r); seenVol.set(s, r.vol); }
  }
}
first['first volume RISE at r>=09:15'] = rise;
for (const [k, m] of Object.entries(first)) {
  let n = 0, tick1 = 0, p1 = 0; const diffs = [];
  for (const s of el) { const r = m.get(s), b = bhav.rows.get(s); if (!r || !b || b.open == null) continue; n++; const d = Math.abs(r.ltp - b.open); if (d <= 0.0501) tick1++; if (d / b.open <= 0.001) p1++; diffs.push(d / b.open * 100); }
  diffs.sort((a, b) => a - b);
  console.log(day, k.padEnd(34), 'n', n, '| equal within 1 tick', tick1, '| within 0.1%', p1, '| median diff %', diffs.length ? diffs[diffs.length >> 1].toFixed(3) : '-', 'p90', diffs.length ? diffs[Math.floor(diffs.length * 0.9)].toFixed(3) : '-');
}
const s0 = 'RELIANCE', id0 = String(map[s0].equity.securityId);
console.log('sample', s0, 'nse open', bhav.rows.get(s0).open, Object.entries(first).map(([k, m]) => k.slice(0, 22) + '=' + (m.get(s0) ? m.get(s0).ltp + '@' + new Date(m.get(s0).r + 19800000).toISOString().slice(11, 19) : '-')).join(' ; '));
