'use strict';
// read-only: summary of the latest study results by event type (clean windows only)
const path = require('path');
const dbm = require(path.join(__dirname, '..', '..', 'event-db', 'db'));
const db = dbm.open(undefined, { readOnly: true });
const calc = db.prepare('SELECT MAX(calc_id) c FROM study_result').get().c;
const rows = db.prepare(`SELECT e.event_type t, e.verification v, r.status st, r.ret3, r.ret5, r.side3, r.side5, r.strict3, r.strict5, r.anchor_rule a
  FROM study_result r JOIN event e ON e.event_id = r.event_id WHERE r.calc_id = ?`).all(calc);
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (x) => (x == null ? '—' : x.toFixed(2) + '%');
const tally = (arr, fn) => { const m = {}; for (const r of arr) { const k = String(fn(r)); m[k] = (m[k] || 0) + 1; } return m; };
console.log('calc', JSON.stringify(db.prepare('SELECT * FROM calc_version WHERE calc_id = ?').get(calc)).slice(0, 400));
console.log('status', JSON.stringify(tally(rows, (r) => r.st)), 'anchor', JSON.stringify(tally(rows, (r) => r.a)));
console.log('status x verification', JSON.stringify(tally(rows, (r) => r.v + '/' + r.st)));
const clean = rows.filter((r) => r.st === 'COMPLETE_5' || r.st === 'COMPLETE_3');
console.log('clean', clean.length, 'ret magnitudes sane?', 'max|ret3|', pct(Math.max(...clean.map((r) => Math.abs(r.ret3)))), 'max|ret5|', pct(Math.max(...clean.filter((r) => r.ret5 != null).map((r) => Math.abs(r.ret5)))));
console.log('side3', JSON.stringify(tally(clean, (r) => r.side3)), 'strict3', JSON.stringify(tally(clean, (r) => r.strict3)), 'side5', JSON.stringify(tally(clean, (r) => r.side5)), 'strict5', JSON.stringify(tally(clean, (r) => r.strict5)));
console.log('\ntype | clean n | median 3d | median 5d | 3d up share');
const types = [...new Set(rows.map((r) => r.t))].sort();
for (const t of types) {
  const c = clean.filter((r) => r.t === t); const all = rows.filter((r) => r.t === t).length;
  const r3 = c.map((r) => r.ret3).filter((x) => x != null), r5 = c.map((r) => r.ret5).filter((x) => x != null);
  console.log(`${t} | ${c.length} of ${all} | ${pct(med(r3))} | ${pct(med(r5))} (n=${r5.length}) | ${r3.length ? Math.round(100 * r3.filter((x) => x > 0).length / r3.length) + '%' : '—'}`);
}
const a3 = clean.map((r) => r.ret3), a5 = clean.map((r) => r.ret5).filter((x) => x != null);
console.log(`ALL | ${clean.length} of ${rows.length} | ${pct(med(a3))} | ${pct(med(a5))} (n=${a5.length}) | ${Math.round(100 * a3.filter((x) => x > 0).length / a3.length)}%`);
db.close();
