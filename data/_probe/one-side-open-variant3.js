'use strict';
// read-only: open = pre-open auction print (volume changed from the first value seen, before 09:15) else first trade from 09:15
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const C = require('../../tools/one-side-coverage');
const ROOT = path.join(__dirname, '..', '..'), day = process.argv[2];
const el = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'fo-eligibility', day + '.json'), 'utf8')).symbols);
const map = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'dhan', 'instrument-map.json'), 'utf8')).map;
const idToSym = new Map(el.map((s) => [String(map[s].equity.securityId), s]));
const bhav = C.readBhav(path.join(ROOT, 'bt-data', 'bhav-equity'), day), open915 = Date.parse(day + 'T09:15:00+05:30');
const st = new Map();
for (const f of ['NSE_EQ-08.jsonl.gz', 'NSE_EQ-09.jsonl.gz']) {
  const p = path.join(ROOT, 'data', 'ticks', day, f); if (!fs.existsSync(p)) continue;
  for (const line of zlib.gunzipSync(fs.readFileSync(p)).toString('utf8').split('\n')) {
    if (!line) continue; let r; try { r = JSON.parse(line); } catch (_) { continue; }
    const s = idToSym.get(String(r.id)); if (!s || !(r.ltp > 0) || r.vol == null) continue;
    let x = st.get(s); if (!x) { x = { v0: r.vol, pre: null, post: null, reset: r.vol === 0 }; st.set(s, x); }
    if (r.vol < x.v0 || r.vol === 0) x.reset = true;
    if (r.r < open915) { if (x.reset && r.vol > 0) x.pre = r; }
    else if (!x.post && r.vol > 0 && (x.reset || r.vol !== x.v0)) x.post = r;
  }
}
let n = 0, t1 = 0, p1 = 0, pre = 0; const bad = [], diffs = [];
for (const s of el) { const x = st.get(s), b = bhav.rows.get(s); if (!x || !b || b.open == null) continue; const r = x.pre || x.post; if (!r) continue; n++; if (x.pre) pre++;
  const d = Math.abs(r.ltp - b.open); if (d <= 0.0501) t1++; else bad.push(s + ' ' + (x.pre ? 'pre' : 'post') + ' ' + r.ltp + ' vs ' + b.open); if (d / b.open <= 0.001) p1++; diffs.push(d / b.open * 100); }
diffs.sort((a, b) => a - b);
console.log(day, 'n', n, 'from pre-open', pre, '| equal within 1 tick', t1, '| within 0.1%', p1, '| p90 diff %', diffs[Math.floor(diffs.length * 0.9)].toFixed(3), 'max', diffs[diffs.length - 1].toFixed(3));
console.log('not equal:', bad.slice(0, 10).join(' | '));
